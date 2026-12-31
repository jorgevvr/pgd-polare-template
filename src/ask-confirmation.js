import { fetchDailyIssueTasks } from './github-issues.js';
import { checkSkipToday, getFixedTasksForToday, getTodayRecife, loadDotEnv, loadYaml } from './utils.js';

loadDotEnv();

async function main() {
  const config = loadYaml('config.yml');
  const tarefasFixasYaml = loadYaml('tarefas-fixas.yml');

  if (config.issues?.modo_confirmacao !== 'confirmar') {
    console.log('[Confirmacao] modo_confirmacao não está em "confirmar". Pulando pergunta.');
    return;
  }

  const skipCheck = await checkSkipToday(config.ausencias);
  if (skipCheck.skip) {
    console.log(`[Confirmacao] Pulando hoje: ${skipCheck.reason}`);
    return;
  }

  const repoEnv = process.env.GITHUB_REPOSITORY || '';
  const token = process.env.GITHUB_TOKEN || '';
  if (!repoEnv || !token) {
    throw new Error('GITHUB_REPOSITORY e GITHUB_TOKEN são obrigatórios.');
  }

  const { issue, adHocTasks, skipRequested } = await fetchDailyIssueTasks(config.issues);
  if (!issue || skipRequested) {
    console.log('[Confirmacao] Nenhuma Issue aberta ou /pular já enviado.');
    return;
  }

  const [owner, repo] = repoEnv.split('/');
  const mentionUser = (config.issues?.usuario_notificacao || owner).replace(/^@/, '');
  const today = getTodayRecife();
  const fixedTasks = getFixedTasksForToday(tarefasFixasYaml);
  const diasPresenciais = (config.polare?.dias_presenciais || []).map((d) => String(d).toLowerCase().trim());
  const isPresencial = diasPresenciais.includes(today.weekdayCode);

  const resumoItens = [
    ...(isPresencial ? ['- 🏢 **Trabalho Presencial PGD** (cadastro + finalização)'] : []),
    ...fixedTasks.map((t) => `- 📌 **Fixa:** ${t.titulo || t.texto_bruto}`),
    ...adHocTasks.map((a) => `- 📝 **Avulsa (IA):** ${a.rawText.slice(0, 100)}`),
  ];

  const body = [
    `🔔 @${mentionUser}, tudo pronto para registrar as entregas de hoje (${today.brDate}) no Polare:`,
    '',
    ...(resumoItens.length ? resumoItens : ['- *(Nenhuma tarefa na fila)*']),
    '',
    'Responda aqui com:',
    '- **`/ok`** (ou **`/sim`**) → registra tudo agora no Polare',
    '- **`/pular`** → não registra hoje e fecha esta Issue',
    '',
    '<!-- pgd-automacao-bot -->',
  ].join('\n');

  const resp = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues/${issue.number}/comments`, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ body }),
  });

  if (!resp.ok) {
    throw new Error(`Erro ao comentar pedido de confirmação: HTTP ${resp.status}`);
  }
  console.log(`[Confirmacao] Pedido enviado na Issue #${issue.number} marcando @${mentionUser}.`);
}

main().catch((err) => {
  console.error('[Confirmacao] Erro:', err);
  process.exit(1);
});
