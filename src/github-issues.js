import { getTodayRecife } from './utils.js';

const BOT_MARKER = '<!-- pgd-automacao-bot -->';

function getRepoInfo() {
  const repoEnv = process.env.GITHUB_REPOSITORY || '';
  const token = process.env.GITHUB_TOKEN || '';
  if (!repoEnv || !repoEnv.includes('/') || !token) {
    return null;
  }
  const [owner, repo] = repoEnv.split('/');
  return { owner, repo, token };
}

async function ghRequest(path, token, options = {}) {
  const url = `https://api.github.com${path}`;
  const resp = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`GitHub API ${options.method || 'GET'} ${path} falhou (${resp.status}): ${text.slice(0, 250)}`);
  }
  if (resp.status === 204) return null;
  return resp.json();
}

export async function ensureLabel(owner, repo, token, labelName) {
  try {
    await ghRequest(`/repos/${owner}/${repo}/labels/${encodeURIComponent(labelName)}`, token);
  } catch {
    await ghRequest(`/repos/${owner}/${repo}/labels`, token, {
      method: 'POST',
      body: JSON.stringify({
        name: labelName,
        color: '1d76db',
        description: 'Issue diária para registro automático de tarefas no PGD',
      }),
    });
  }
}

/**
 * Cria a Issue diária (ex: "PGD - 31/12/2026") se ainda não existir uma aberta para hoje.
 */
export async function createDailyIssue(issuesConfig = {}) {
  const repoInfo = getRepoInfo();
  if (!repoInfo) {
    throw new Error('GITHUB_REPOSITORY e GITHUB_TOKEN são obrigatórios para criar Issues.');
  }

  const { owner, repo, token } = repoInfo;
  const label = issuesConfig.label || 'pgd-diario';
  const prefix = issuesConfig.titulo_prefixo || 'PGD -';
  const { brDate } = getTodayRecife();
  const title = `${prefix} ${brDate}`;

  await ensureLabel(owner, repo, token, label);

  const openIssues = await ghRequest(
    `/repos/${owner}/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=20`,
    token
  );

  const existing = openIssues.find((i) => i.title.trim() === title);
  if (existing) {
    console.log(`[Issues] Issue de hoje já existe: #${existing.number} (${existing.title})`);
    return existing;
  }

  const body = [
    `Adicione **um comentário para cada tarefa avulsa** realizada hoje (${brDate}) em texto corrido.`,
    '',
    'No fim do expediente, o robô vai:',
    '1. Gerar título e resumo profissional para cada comentário.',
    '2. Registrar suas tarefas fixas + as avulsas no Polare.',
    '3. Comentar o resumo aqui e fechar esta Issue automaticamente.',
    '',
    BOT_MARKER,
  ].join('\n');

  const created = await ghRequest(`/repos/${owner}/${repo}/issues`, token, {
    method: 'POST',
    body: JSON.stringify({ title, body, labels: [label] }),
  });

  console.log(`[Issues] Issue diária criada: #${created.number} (${created.title})`);
  return created;
}

/**
 * Busca a Issue diária aberta (priorizando a de hoje) e extrai os comentários do usuário como tarefas avulsas.
 */
export async function fetchDailyIssueTasks(issuesConfig = {}) {
  const repoInfo = getRepoInfo();
  if (!repoInfo) {
    console.log('[Issues] GITHUB_REPOSITORY/GITHUB_TOKEN não configurados. Pulando leitura de Issues.');
    return { issue: null, adHocTasks: [] };
  }

  const { owner, repo, token } = repoInfo;
  const label = issuesConfig.label || 'pgd-diario';
  const prefix = issuesConfig.titulo_prefixo || 'PGD -';
  const { brDate } = getTodayRecife();
  const expectedTitle = `${prefix} ${brDate}`;

  const openIssues = await ghRequest(
    `/repos/${owner}/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=20`,
    token
  );

  if (!openIssues.length) {
    console.log(`[Issues] Nenhuma Issue aberta com a label "${label}".`);
    return { issue: null, adHocTasks: [] };
  }

  // Prioriza a Issue de hoje; caso contrário, pega a mais recente aberta com a label
  const issue = openIssues.find((i) => i.title.trim() === expectedTitle) || openIssues[0];
  console.log(`[Issues] Usando Issue #${issue.number}: "${issue.title}"`);

  const comments = await ghRequest(
    `/repos/${owner}/${repo}/issues/${issue.number}/comments?per_page=100`,
    token
  );

  const adHocTasks = [];
  let skipRequested = false;

  for (const comment of comments) {
    const body = (comment.body || '').trim();
    if (!body) continue;
    // Ignorar comentários postados pelo próprio robô
    if (body.includes(BOT_MARKER) || comment.user?.type === 'Bot') continue;

    // Comando rápido pelo celular para pular o dia (ex: "/pular", "/folga", "/feriado")
    if (/^\/(pular|folga|feriado|ferias|férias)\b/i.test(body)) {
      skipRequested = true;
      continue;
    }

    // Ignorar comandos de confirmação (para não virarem tarefas avulsas)
    if (/^\/(ok|sim|confirmar|registrar)\b/i.test(body)) {
      continue;
    }

    // Suporte opcional a override de processo/atividade no comentário:
    // Ex: "[atividade: hardware] Troquei a fonte do PC"
    // Ex: "[processo: atendimento | atividade: suporte] Atendi chamado X"
    let rawText = body;
    let processo;
    let atividade;

    const tagMatch = rawText.match(/^\[([^\]]+)\]\s*([\s\S]*)$/);
    if (tagMatch) {
      const meta = tagMatch[1];
      const rest = tagMatch[2].trim();
      const procMatch = meta.match(/processo\s*:\s*([^|;]+)/i);
      const ativMatch = meta.match(/atividade\s*:\s*([^|;]+)/i);
      if (procMatch || ativMatch) {
        if (procMatch) processo = procMatch[1].trim();
        if (ativMatch) atividade = ativMatch[1].trim();
        rawText = rest || body;
      }
    }

    adHocTasks.push({
      source: 'issue-comment',
      commentId: comment.id,
      rawText,
      processo,
      atividade,
    });
  }

  if (skipRequested) {
    console.log(`[Issues] Comando de pausa (/pular ou /folga) detectado na Issue #${issue.number}.`);
  } else {
    console.log(`[Issues] ${adHocTasks.length} tarefa(s) avulsa(s) encontrada(s) nos comentários.`);
  }
  return { issue, adHocTasks, skipRequested };
}

/**
 * Comenta na Issue que o dia foi pulado e fecha a Issue.
 */
export async function closeSkippedDailyIssue(issue, reason) {
  const repoInfo = getRepoInfo();
  if (!repoInfo || !issue) return;

  const { owner, repo, token } = repoInfo;
  await ghRequest(`/repos/${owner}/${repo}/issues/${issue.number}/comments`, token, {
    method: 'POST',
    body: JSON.stringify({
      body: `⏭️ **Execução pulada hoje:** ${reason}\n\nNenhuma entrega foi registrada no Polare.\n\n${BOT_MARKER}`,
    }),
  });
  await ghRequest(`/repos/${owner}/${repo}/issues/${issue.number}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ state: 'closed' }),
  });
}

/**
 * Posta o resumo das entregas registradas na Issue e fecha a Issue se configurado e sem falhas.
 */
export async function reportAndCloseDailyIssue(issue, results, issuesConfig = {}, isDryRun = false) {
  const repoInfo = getRepoInfo();
  if (!repoInfo || !issue) return;

  const { owner, repo, token } = repoInfo;
  const okCount = results.filter((r) => r.success).length;
  const failCount = results.length - okCount;

  const lines = [
    isDryRun
      ? `### 🧪 Simulação (Dry-Run) concluída — nenhuma entrega foi salva no Polare`
      : failCount === 0
        ? `### ✅ Entregas registradas no Polare (${okCount}/${results.length})`
        : `### ⚠️ Registro finalizado com avisos (${okCount} OK, ${failCount} com erro)`,
    '',
    '| Tipo | Título | Resumo | Status |',
    '| :--- | :--- | :--- | :--- |',
    ...results.map((r) => {
      const status = r.success ? (isDryRun ? '🧪 Simulado' : '✅ Salvo') : `❌ ${r.error || 'Erro'}`;
      const safeTitle = String(r.titulo || '').replace(/\|/g, '\\|');
      const safeSummary = String(r.resumo || '').replace(/\|/g, '\\|');
      return `| ${r.origem} | ${safeTitle} | ${safeSummary} | ${status} |`;
    }),
    '',
    BOT_MARKER,
  ];

  await ghRequest(`/repos/${owner}/${repo}/issues/${issue.number}/comments`, token, {
    method: 'POST',
    body: JSON.stringify({ body: lines.join('\n') }),
  });

  const shouldClose = !isDryRun && failCount === 0 && issuesConfig.fechar_ao_concluir !== false;
  if (shouldClose) {
    await ghRequest(`/repos/${owner}/${repo}/issues/${issue.number}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ state: 'closed' }),
    });
    console.log(`[Issues] Issue #${issue.number} fechada com sucesso.`);
  }
}
