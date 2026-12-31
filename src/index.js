import fs from 'node:fs';
import { generateTitleAndSummary } from './ai.js';
import { closeSkippedDailyIssue, fetchDailyIssueTasks, reportAndCloseDailyIssue } from './github-issues.js';
import { submitDeliveriesToPolare } from './polare.js';
import { checkSkipToday, getFixedTasksForToday, getTodayRecife, loadDotEnv, loadYaml, replaceKeywords } from './utils.js';

loadDotEnv();

function parseArgs() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run') || process.env.DRY_RUN === 'true';
  const headed = args.includes('--headed');
  const localFileIdx = args.indexOf('--local-file');
  const localFile = localFileIdx !== -1 ? args[localFileIdx + 1] : null;
  return { dryRun, headed, localFile };
}

async function main() {
  const { dryRun, headed, localFile } = parseArgs();
  const today = getTodayRecife();
  console.log(`=== PGD Automação | ${today.brDate} (${today.weekdayCode}) | dryRun=${dryRun} ===`);

  const config = loadYaml('config.yml');
  const tarefasFixasYaml = loadYaml('tarefas-fixas.yml');

  // 0. Verificar feriado nacional, férias ou pausa manual
  const skipCheck = await checkSkipToday(config.ausencias);
  if (skipCheck.skip) {
    console.log(`[PGD] Execução pulada hoje: ${skipCheck.reason}`);
    return;
  }

  // Se disparado pelo agendamento (cron) mas o modo estiver em "confirmar",
  // não registra automaticamente — aguarda o usuário responder /ok na Issue.
  if (process.env.GITHUB_EVENT_NAME === 'schedule' && config.issues?.modo_confirmacao === 'confirmar') {
    console.log('[PGD] Modo de confirmação ativo (modo_confirmacao: "confirmar"). Aguardando resposta /ok na Issue.');
    return;
  }

  const deliveries = [];

  // 0.5. Se hoje for dia presencial configurado, adiciona entrega "Trabalho Presencial PGD"
  const diasPresenciais = (config.polare?.dias_presenciais || []).map((d) => String(d).toLowerCase().trim());
  if (diasPresenciais.includes(today.weekdayCode)) {
    console.log(`[Presencial] Hoje (${today.weekdayCode}) é dia presencial. Adicionando "${config.polare.processo_presencial || 'Trabalho Presencial PGD'}".`);
    deliveries.push({
      origem: 'Presencial',
      tipo: 'presencial',
      titulo: config.polare.processo_presencial || 'Trabalho Presencial PGD',
      resumo: 'Preenchido automaticamente pelo Polare e finalizado em seguida.',
      processo: config.polare.processo_presencial || 'Trabalho Presencial PGD',
    });
  }

  // 1. Carregar tarefas fixas do dia
  const fixedTasks = getFixedTasksForToday(tarefasFixasYaml);
  console.log(`[Fixas] ${fixedTasks.length} tarefa(s) fixa(s) agendada(s) para hoje.`);

  for (const task of fixedTasks) {
    if (task.texto_bruto) {
      const generated = await generateTitleAndSummary(task.texto_bruto, config.ia);
      deliveries.push({
        origem: 'Fixa (IA)',
        titulo: generated.titulo,
        resumo: generated.resumo,
        processo: task.processo,
        atividade: task.atividade,
      });
    } else {
      deliveries.push({
        origem: 'Fixa',
        titulo: replaceKeywords(task.titulo),
        resumo: replaceKeywords(task.resumo),
        processo: task.processo,
        atividade: task.atividade,
      });
    }
  }

  // 2. Carregar tarefas avulsas (de arquivo local de teste OU da Issue diária do GitHub)
  let dailyIssue = null;
  let adHocRawTasks = [];

  if (localFile && fs.existsSync(localFile)) {
    console.log(`[Local] Lendo tarefas avulsas de ${localFile}...`);
    const lines = fs
      .readFileSync(localFile, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    adHocRawTasks = lines.map((rawText) => ({ source: 'local-file', rawText }));
  } else {
    const res = await fetchDailyIssueTasks(config.issues);
    dailyIssue = res.issue;
    adHocRawTasks = res.adHocTasks;
    if (res.skipRequested) {
      console.log('[PGD] Pausa solicitada via comentário na Issue (/pular ou /folga). Encerrando sem registrar.');
      if (!dryRun && dailyIssue) {
        await closeSkippedDailyIssue(dailyIssue, 'Comando `/pular` ou `/folga` enviado na Issue.');
      }
      return;
    }
  }

  // 3. Gerar título e resumo via IA para cada tarefa avulsa
  for (const rawTask of adHocRawTasks) {
    console.log(`[Avulsa] Processando: "${rawTask.rawText.slice(0, 80)}..."`);
    const generated = await generateTitleAndSummary(rawTask.rawText, config.ia);
    console.log(`   -> Título: ${generated.titulo}`);
    console.log(`   -> Resumo: ${generated.resumo}`);
    deliveries.push({
      origem: 'Avulsa (IA)',
      titulo: generated.titulo,
      resumo: generated.resumo,
      processo: rawTask.processo,
      atividade: rawTask.atividade,
    });
  }

  if (deliveries.length === 0) {
    console.log('[PGD] Nenhuma tarefa fixa ou avulsa para registrar hoje. Encerrando.');
    return;
  }

  console.log(`\n[PGD] Total de entregas a registrar hoje: ${deliveries.length}`);

  // 4. Registrar entregas no Polare via Playwright
  const results = await submitDeliveriesToPolare(deliveries, config.polare, { dryRun, headed });

  // 5. Reportar resumo na Issue diária e fechar se tudo deu certo
  if (dailyIssue) {
    await reportAndCloseDailyIssue(dailyIssue, results, config.issues, dryRun);
  }

  const failures = results.filter((r) => !r.success);
  if (failures.length > 0) {
    console.error(`[PGD] Finalizado com ${failures.length} falha(s).`);
    process.exitCode = 1;
  } else {
    console.log('[PGD] Todas as entregas processadas com sucesso!');
  }
}

main().catch((err) => {
  console.error('[PGD] Erro fatal:', err);
  process.exit(1);
});
