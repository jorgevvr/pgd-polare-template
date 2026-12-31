import { replaceKeywords } from './utils.js';

const GITHUB_MODELS_URL = 'https://models.github.ai/inference/chat/completions';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

function parseJsonFromLLM(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error(`Resposta da IA não contém JSON válido: ${cleaned.slice(0, 150)}`);
  }
}

function buildPrompts(rawDescription, iaConfig) {
  const maxWords = iaConfig?.max_palavras_titulo || 7;
  const maxChars = iaConfig?.max_caracteres_resumo || 200;
  const systemPrompt =
    iaConfig?.system_prompt ||
    'Você é um assistente eficiente para preenchimento de relatórios de trabalho no sistema PGD. Sua tarefa é criar textos claros, profissionais e concisos.';

  const userPrompt = `A partir da seguinte tarefa, gere um título curto e profissional (máximo ${maxWords} palavras) e um resumo um pouco mais detalhado para um relatório de trabalho. A tarefa é: "${rawDescription}". IMPORTANTE: o campo 'resumo' deve conter no máximo ${maxChars} caracteres. Retorne APENAS um objeto JSON válido com as chaves "titulo" e "resumo", sem markdown ou textos extras.`;

  return { systemPrompt, userPrompt, maxChars };
}

async function callOpenAICompatible({ url, token, model, systemPrompt, userPrompt, extraHeaders = {} }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.3,
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 300)}`);
    }

    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new Error('Resposta vazia da IA');
    return parseJsonFromLLM(content);
  } finally {
    clearTimeout(timeout);
  }
}

async function callGeminiFallback({ apiKey, systemPrompt, userPrompt }) {
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];
  let lastErr = null;

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: userPrompt }] }],
          systemInstruction: { parts: [{ text: systemPrompt }] },
          generationConfig: { responseMimeType: 'application/json' },
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text().catch(() => '');
        throw new Error(`Gemini ${model} HTTP ${resp.status}: ${txt.slice(0, 200)}`);
      }
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error('Resposta vazia do Gemini');
      return parseJsonFromLLM(text);
    } catch (err) {
      lastErr = err;
      console.warn(`[IA] Fallback Gemini (${model}) falhou: ${err.message}`);
    }
  }
  throw lastErr || new Error('Gemini fallback falhou');
}

/**
 * Gera { titulo, resumo } a partir de texto corrido usando GitHub Models
 * (com fallback automático entre modelos e provedores opcionais).
 */
export async function generateTitleAndSummary(rawDescription, iaConfig = {}) {
  const { systemPrompt, userPrompt, maxChars } = buildPrompts(rawDescription, iaConfig);
  const githubToken = process.env.GITHUB_TOKEN || '';
  const openRouterKey = process.env.OPENROUTER_API_KEY || '';
  const geminiKey = process.env.GEMINI_API_KEY || '';

  const errors = [];
  let parsed = null;

  // 1. Tentativa principal: GitHub Models (grátis com GITHUB_TOKEN)
  if (githubToken) {
    const models = iaConfig?.modelos_github?.length
      ? iaConfig.modelos_github
      : ['openai/gpt-4o-mini', 'openai/gpt-4.1-mini', 'meta/llama-3.3-70b-instruct'];

    for (const model of models) {
      try {
        console.log(`[IA] Gerando via GitHub Models (${model})...`);
        parsed = await callOpenAICompatible({
          url: GITHUB_MODELS_URL,
          token: githubToken,
          model,
          systemPrompt,
          userPrompt,
          extraHeaders: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
          },
        });
        if (parsed?.titulo && parsed?.resumo) break;
      } catch (err) {
        console.warn(`[IA] GitHub Models (${model}) falhou: ${err.message}`);
        errors.push(`GitHub Models (${model}): ${err.message}`);
      }
    }
  }

  // 2. Fallback opcional: OpenRouter (:free)
  if (!parsed && openRouterKey) {
    try {
      console.log('[IA] Tentando fallback OpenRouter (openrouter/free)...');
      parsed = await callOpenAICompatible({
        url: OPENROUTER_URL,
        token: openRouterKey,
        model: 'openrouter/free',
        systemPrompt,
        userPrompt,
        extraHeaders: {
          'HTTP-Referer': 'https://github.com/pgd-automacao',
          'X-Title': 'PGD Automacao',
        },
      });
    } catch (err) {
      console.warn(`[IA] OpenRouter falhou: ${err.message}`);
      errors.push(`OpenRouter: ${err.message}`);
    }
  }

  // 3. Fallback opcional: Gemini API
  if (!parsed && geminiKey) {
    try {
      console.log('[IA] Tentando fallback Gemini...');
      parsed = await callGeminiFallback({ apiKey: geminiKey, systemPrompt, userPrompt });
    } catch (err) {
      errors.push(`Gemini: ${err.message}`);
    }
  }

  if (!parsed?.titulo || !parsed?.resumo) {
    throw new Error(
      `Não foi possível gerar título/resumo com IA. Configure GITHUB_TOKEN (ou fallback). Erros: ${errors.join(' | ')}`
    );
  }

  let titulo = replaceKeywords(String(parsed.titulo).trim());
  let resumo = replaceKeywords(String(parsed.resumo).trim());

  // Garantir limite estrito de caracteres no resumo
  if (resumo.length > maxChars) {
    resumo = resumo.slice(0, maxChars - 3).trimEnd() + '...';
  }

  return { titulo, resumo };
}
