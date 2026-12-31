import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { getTodayRecife, normalizeText } from './utils.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Realiza login no Polare via SSO UFRPE e navega até "Minhas Entregas".
 */
async function loginAndGoToEntregas(page, polareConfig, username, password) {
  const loginUrl = polareConfig.url_login || 'https://polare.ufrpe.br/polare/login';
  console.log(`[Polare] Acessando ${loginUrl}...`);
  await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });

  console.log('[Polare] Clicando em "Usar as credenciais da UFRPE"...');
  await page.getByRole('link', { name: /Usar as credenciais da UFRPE/i }).click();

  console.log('[Polare] Preenchendo credenciais no SSO...');
  const userBox = page.getByRole('textbox', { name: /Nome de usuário/i });
  await userBox.waitFor({ state: 'visible', timeout: 30000 });
  await userBox.fill(username);
  await page.getByRole('textbox', { name: /Senha/i }).fill(password);
  await page.getByRole('button', { name: /ENTRAR/i }).click();

  // Aguarda redirecionamento de volta ao Polare
  await page.waitForURL(/polare\.ufrpe\.br/i, { timeout: 45000 });
  await page.waitForLoadState('networkidle').catch(() => {});

  // Fecha aviso "Ciente" caso apareça
  const btnCiente = page.getByRole('button', { name: /Ciente/i });
  if (await btnCiente.isVisible({ timeout: 4000 }).catch(() => false)) {
    console.log('[Polare] Fechando aviso "Ciente"...');
    await btnCiente.click();
    await sleep(500);
  }

  // Só tenta selecionar vínculo se ainda NÃO estiver na tela com "Minhas Entregas"
  // (servidores com vínculo único caem direto na tela principal)
  const minhasEntregasLink = page.getByRole('link', { name: /Minhas Entregas/i }).first();
  const alreadyOnDashboard = await minhasEntregasLink.isVisible({ timeout: 2500 }).catch(() => false);

  if (!alreadyOnDashboard) {
    const vinculoFiltro = normalizeText(polareConfig.vinculo_filtro || 'servidor');
    const allLinks = page.locator('a');
    const count = await allLinks.count();

    let targetLink = null;
    for (let i = 0; i < count; i++) {
      const link = allLinks.nth(i);
      if (!(await link.isVisible().catch(() => false))) continue;
      const text = normalizeText(await link.textContent());
      // Sempre prioriza vínculo de servidor e evita vínculos de chefia/gestor
      if (text.includes(vinculoFiltro) && !text.includes('chefia')) {
        // Prioridade máxima para o padrão "servidor | matricula"
        if (text.includes('matricula')) {
          targetLink = link;
          break;
        }
        if (!targetLink) targetLink = link;
      }
    }

    if (targetLink) {
      const chosenText = (await targetLink.textContent()).trim();
      console.log(`[Polare] Selecionando vínculo: "${chosenText}"...`);
      await targetLink.click();
      await page.waitForLoadState('networkidle').catch(() => {});
    }
  } else {
    console.log('[Polare] Vínculo único detectado (tela principal já carregada).');
  }

  // Fecha aviso "Ciente" novamente caso apareça após escolher o vínculo
  if (await btnCiente.isVisible({ timeout: 2000 }).catch(() => false)) {
    await btnCiente.click();
    await sleep(400);
  }

  console.log('[Polare] Abrindo "Minhas Entregas"...');
  await minhasEntregasLink.waitFor({ state: 'visible', timeout: 20000 });
  await minhasEntregasLink.click();
  await page.waitForLoadState('networkidle').catch(() => {});
}

/**
 * Seleciona o Processo no combo customizado do Polare (e aguarda reload da página se ocorrer).
 */
async function selectProcessIfNeeded(page, targetProcessText) {
  const targetNorm = normalizeText(targetProcessText || 'tecnologia da inform');
  const btnProc = page.locator('#select-processos-custom');

  try {
    await btnProc.waitFor({ state: 'visible', timeout: 10000 });
  } catch {
    console.warn('[Polare] Combo #select-processos-custom não apareceu a tempo; seguindo.');
    return;
  }

  const currentText = normalizeText(await btnProc.textContent());
  if (currentText.includes(targetNorm)) {
    return;
  }

  console.log(`[Polare] Selecionando processo "${targetProcessText}"...`);
  await btnProc.click();
  await sleep(400);

  const options = page.locator('#select-processos-custom-listbox .combo-option, #select-processos-custom-listbox [role="option"]');
  const count = await options.count();
  let clicked = false;

  for (let i = 0; i < count; i++) {
    const opt = options.nth(i);
    const txt = normalizeText(await opt.textContent());
    if (txt.includes(targetNorm)) {
      // Ao selecionar o processo, o Polare recarrega a página para carregar as atividades do processo
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {}),
        opt.click(),
      ]);
      clicked = true;
      break;
    }
  }

  if (!clicked) {
    console.warn(`[Polare] Opção de processo "${targetProcessText}" não encontrada entre ${count} opções.`);
    return;
  }

  await page.waitForLoadState('networkidle').catch(() => {});
  await page.locator('#select-atividade-custom').waitFor({ state: 'visible', timeout: 15000 });
  await sleep(400);
}

/**
 * Seleciona a Atividade no combo customizado do Polare.
 */
async function selectActivity(page, primaryText, fallbackText) {
  const primaryNorm = normalizeText(primaryText || 'servicos digitais');
  const fallbackNorm = normalizeText(fallbackText || '');

  for (let attempt = 1; attempt <= 6; attempt++) {
    const btnAtiv = page.locator('#select-atividade-custom');
    if (!(await btnAtiv.isVisible({ timeout: 2000 }).catch(() => false))) {
      await sleep(350);
      continue;
    }

    const expanded = await btnAtiv.getAttribute('aria-expanded');
    if (expanded !== 'true') {
      await btnAtiv.click();
      await sleep(300);
    }

    const options = page.locator('#select-atividade-custom-listbox .combo-option, #select-atividade-custom-listbox [role="option"]');
    const count = await options.count();
    if (count === 0) {
      await sleep(350);
      continue;
    }

    let chosenIndex = -1;
    for (let i = 0; i < count; i++) {
      const txt = normalizeText(await options.nth(i).textContent());
      if (txt.includes(primaryNorm)) {
        chosenIndex = i;
        break;
      }
    }

    if (chosenIndex === -1 && fallbackNorm) {
      for (let i = 0; i < count; i++) {
        const txt = normalizeText(await options.nth(i).textContent());
        if (txt.includes(fallbackNorm)) {
          chosenIndex = i;
          break;
        }
      }
    }

    if (chosenIndex !== -1) {
      const chosenOpt = options.nth(chosenIndex);
      const chosenText = (await chosenOpt.textContent()).trim();
      console.log(`[Polare] Selecionando atividade: ${chosenText}`);
      await chosenOpt.click();
      await sleep(250);

      // Sincronizar inputs nativos ocultos (igual à extensão)
      await page.evaluate((targetLabel) => {
        const norm = (s) =>
          String(s || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
        const selectAtiv = document.getElementById('select-atividade');
        const inputAtiv = document.getElementById('input-atividade-entrega');
        if (selectAtiv && selectAtiv.options) {
          const match = Array.from(selectAtiv.options).find(
            (o) => norm(o.textContent).includes(norm(targetLabel)) || norm(targetLabel).includes(norm(o.textContent))
          );
          if (match) {
            selectAtiv.value = match.value;
            if (inputAtiv) {
              inputAtiv.value = match.value;
              inputAtiv.dispatchEvent(new Event('input', { bubbles: true }));
              inputAtiv.dispatchEvent(new Event('change', { bubbles: true }));
            }
          }
        }
      }, chosenText);

      return true;
    }

    await sleep(350);
  }

  throw new Error(`Atividade "${primaryText}" não encontrada no formulário do Polare.`);
}

/**
 * Localiza a entrega presencial recém-cadastrada em "Minhas Entregas" e clica no botão de Finalizar.
 */
async function finalizePresencialDelivery(page, titleText) {
  console.log(`[Polare] Procurando botão de finalizar para "${titleText}" em Minhas Entregas...`);
  await sleep(600);

  const searchTitle = titleText || 'Presencialidade';
  // Tenta localizar o container/card da entrega pelo título e achar o botão Finalizar dentro dele
  const card = page
    .locator('tr, .card, .list-group-item, [class*="entrega"], div')
    .filter({ hasText: searchTitle })
    .filter({ has: page.locator('button, a').filter({ hasText: /Finalizar/i }) })
    .last();

  let btnFinalizar = card.locator('button, a').filter({ hasText: /Finalizar/i }).first();

  if (!(await btnFinalizar.isVisible({ timeout: 4000 }).catch(() => false))) {
    // Fallback: botão com title/aria-label "Finalizar" na primeira linha correspondente
    btnFinalizar = page
      .locator('button[title*="Finalizar" i], a[title*="Finalizar" i], button[aria-label*="Finalizar" i], button:has-text("Finalizar"), a:has-text("Finalizar")')
      .first();
  }

  if (await btnFinalizar.isVisible({ timeout: 4000 }).catch(() => false)) {
    await btnFinalizar.click();
    await sleep(500);

    // Se abrir modal de confirmação ("Sim, finalizar"), confirma automaticamente
    const btnConfirmar = page.getByRole('button', { name: /Sim,\s*finalizar/i }).first();
    if (await btnConfirmar.isVisible({ timeout: 3000 }).catch(() => false)) {
      console.log('[Polare] Confirmando finalização no modal ("Sim, finalizar")...');
      await Promise.all([
        page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}),
        btnConfirmar.click(),
      ]);
      await sleep(500);
    }
    console.log('[Polare] Entrega presencial marcada como Finalizada!');
  } else {
    console.warn(`[Polare] Botão de finalizar não encontrado para "${searchTitle}". Verifique manualmente em Minhas Entregas.`);
  }
}

/**
 * Localiza o botão de envio do formulário de entrega.
 */
async function findSubmitButton(page) {
  const candidates = [
    page.locator('button.adiciona-entrega').first(),
    page.getByRole('button', { name: /^(Adicionar entrega|Salvar|Cadastrar|Registrar|Confirmar)/i }).first(),
  ];

  for (const loc of candidates) {
    try {
      await loc.waitFor({ state: 'visible', timeout: 2500 });
      return loc;
    } catch {
      // tenta o próximo
    }
  }
  return null;
}

/**
 * Registra uma lista de entregas no Polare usando Playwright.
 */
export async function submitDeliveriesToPolare(deliveries, polareConfig, options = {}) {
  const { dryRun = false, headed = false } = options;
  const username = process.env.POLARE_USER;
  const password = process.env.POLARE_PASS;

  if (!username || !password) {
    throw new Error('POLARE_USER e POLARE_PASS não configurados.');
  }

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();

  const results = [];
  const { brDate } = getTodayRecife();

  try {
    await loginAndGoToEntregas(page, polareConfig, username, password);

    for (let i = 0; i < deliveries.length; i++) {
      const item = deliveries[i];
      console.log(`\n[Polare] (${i + 1}/${deliveries.length}) Cadastrando: "${item.titulo}"`);

      try {
        // Abre formulário "+ Cadastrar entrega" (a menos que já estejamos nele via "Cadastrar outra")
        const alreadyOnForm = await page.locator('#tituloEntrega').isVisible().catch(() => false);
        if (!alreadyOnForm) {
          const btnNova = page.getByRole('link', { name: /\+?\s*Cadastrar entrega/i }).first();
          try {
            await btnNova.waitFor({ state: 'visible', timeout: 5000 });
          } catch {
            await page.getByRole('link', { name: /Minhas Entregas/i }).first().click();
            await page.waitForLoadState('networkidle').catch(() => {});
            await btnNova.waitFor({ state: 'visible', timeout: 15000 });
          }
          await btnNova.click();
          await page.locator('#tituloEntrega, #select-processos-custom').first().waitFor({ state: 'visible', timeout: 20000 });
        }

        // 1. Processo (pode recarregar a página)
        await selectProcessIfNeeded(page, item.processo || polareConfig.processo);

        if (item.tipo === 'presencial') {
          // No processo "Trabalho Presencial PGD", o Polare já preenche título/atividade/descrição automaticamente
          await sleep(600);
          const autoTitle = await page.locator('#tituloEntrega').inputValue().catch(() => '');
          if (autoTitle) item.titulo = autoTitle.trim();
          const autoDesc = await page.locator('#descricaoEntrega').inputValue().catch(() => '');
          if (autoDesc) item.resumo = autoDesc.trim();
          console.log(`[Polare] Entrega presencial preenchida automaticamente: "${item.titulo}"`);
        } else {
          // 2. Título
          await page.locator('#tituloEntrega').fill(item.titulo);

          // 3. Descrição / Resumo
          await page.locator('#descricaoEntrega').fill(item.resumo);

          // 4. Atividade (selecionar antes da data/status porque pode resetar campos do formulário)
          await selectActivity(
            page,
            item.atividade || polareConfig.atividade,
            polareConfig.atividade_fallback
          );

          // 5. Data Fim (hoje) — usa nativeSet (igual à extensão) para não conflitar com a máscara do datepicker
          const elDate = page.locator('#dataFim');
          try {
            await elDate.waitFor({ state: 'visible', timeout: 3000 });
            await page.evaluate((dateStr) => {
              const el = document.getElementById('dataFim');
              if (!el) return;
              const proto = Object.getPrototypeOf(el);
              const desc = Object.getOwnPropertyDescriptor(proto, 'value');
              if (desc && desc.set) desc.set.call(el, dateStr);
              else el.value = dateStr;
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
            }, brDate);
          } catch {
            // campo opcional se não estiver visível
          }

          // 6. Status Finalizada (#status3)
          if (polareConfig.marcar_finalizada !== false) {
            const status3 = page.locator('#status3');
            if (await status3.count()) {
              await status3.check({ force: true });
            }
          }
        }

        const submitBtn = await findSubmitButton(page);
        const submitLabel = submitBtn ? ((await submitBtn.textContent()) || (await submitBtn.getAttribute('value')) || 'submit').trim() : 'NÃO ENCONTRADO';

        if (dryRun) {
          const dir = path.join(process.cwd(), 'screenshots');
          fs.mkdirSync(dir, { recursive: true });
          const shotPath = path.join(dir, `entrega-${i + 1}.png`);
          await page.screenshot({ path: shotPath, fullPage: true });
          console.log(`[Polare] [DRY-RUN] Formulário preenchido! Botão submit detectado: "${submitLabel}". Screenshot: ${shotPath}`);

          // Volta para Minhas Entregas para testar a próxima sem salvar
          await page.getByRole('link', { name: /Minhas Entregas/i }).first().click().catch(() => {});
          await page.waitForLoadState('networkidle').catch(() => {});
          results.push({ ...item, success: true });
        } else {
          if (!submitBtn) {
            throw new Error('Botão de Salvar/Cadastrar entrega não encontrado na página.');
          }
          console.log(`[Polare] Clicando em "${submitLabel}"...`);
          await Promise.all([
            page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {}),
            submitBtn.click(),
          ]);
          await sleep(1000);

          // Pós-cadastro: Polare mostra dois botões ("Cadastrar outra" ou "Voltar para entregas")
          const hasMore = i < deliveries.length - 1;
          const btnOutra = page.getByRole('link', { name: /Cadastrar outra|Nova entrega/i })
            .or(page.getByRole('button', { name: /Cadastrar outra|Nova entrega/i }))
            .first();
          const btnVoltar = page.getByRole('link', { name: /Voltar para.*entrega/i })
            .or(page.getByRole('button', { name: /Voltar para.*entrega/i }))
            .first();

          if (item.tipo === 'presencial') {
            // Entrega presencial fica como "Prevista" -> voltar para Minhas Entregas e clicar em Finalizar
            if (await btnVoltar.isVisible().catch(() => false)) {
              await btnVoltar.click();
            } else {
              await page.getByRole('link', { name: /Minhas Entregas/i }).first().click();
            }
            await page.waitForLoadState('networkidle').catch(() => {});
            await finalizePresencialDelivery(page, item.titulo);
          } else if (hasMore && (await btnOutra.isVisible().catch(() => false))) {
            console.log('[Polare] Clicando em "Cadastrar outra" para a próxima entrega...');
            await btnOutra.click();
            await page.waitForLoadState('networkidle').catch(() => {});
          } else if (await btnVoltar.isVisible().catch(() => false)) {
            console.log('[Polare] Clicando em "Voltar para entregas"...');
            await btnVoltar.click();
            await page.waitForLoadState('networkidle').catch(() => {});
          }

          results.push({ ...item, success: true });
          console.log(`[Polare] Entrega "${item.titulo}" registrada!`);
        }
      } catch (err) {
        console.error(`[Polare] Erro na entrega "${item.titulo}":`, err.message);
        const dir = path.join(process.cwd(), 'screenshots');
        fs.mkdirSync(dir, { recursive: true });
        await page.screenshot({ path: path.join(dir, `erro-entrega-${i + 1}.png`), fullPage: true }).catch(() => {});
        results.push({ ...item, success: false, error: err.message });
      }
    }
  } finally {
    await browser.close();
  }

  return results;
}
