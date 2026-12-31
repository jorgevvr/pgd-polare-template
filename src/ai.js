import { replaceKeywords } from './utils.js';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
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

async function callOpenAICompatible({ url, token, model, systemPrompt, userPrompt, extraHeaders = {}, jsonMode = false }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    const body = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
    };
    if (jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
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

async function discoverGeminiModels(apiKey) {
  try {
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
    if (!resp.ok) return [];
    const json = await resp.json();
    const list = Array.isArray(json.models) ? json.models : [];

    const candidates = list
      .filter((m) => {
        const name = String(m.name || '').replace(/^models\//i, '').toLowerCase();
        const methods = m.supportedGenerationMethods || [];
        if (!methods.includes('generateContent')) return false;
        if (!name.includes('gemini')) return false;
        if (/embedding|aqa|imagen|tts|whisper|robotics|veo|lyria/i.test(name)) return false;
        return true;
      })
      .map((m) => {
        const name = String(m.name || '').replace(/^models\//i, '');
        const lower = name.toLowerCase();
        const verMatch = lower.match(/gemini-(\d+(?:\.\d+)?)/);
        const ver = verMatch ? parseFloat(verMatch[1]) : 1.0;
        let score = Math.round(ver * 100);
        if (lower.includes('flash') && !lower.includes('lite')) score += 50;
        else if (lower.includes('flash-lite')) score += 45;
        else if (lower.includes('pro')) score += 30;
        if (/preview|exp|experimental/i.test(lower)) score -= 20;
        return { name, score };
      })
      .sort((a, b) => b.score - a.score)
      .map((x) => x.name);

    return candidates;
  } catch {
    return [];
  }
}

async function callGeminiFallback({ apiKey, systemPrompt, userPrompt }) {
  const discovered = await discoverGeminiModels(apiKey);
  const staticFallback = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'];
  const models = Array.from(new Set([...discovered.slice(0, 5), ...staticFallback]));
  let lastErr = null;

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    try {
      console.log(`[IA] Tentando Gemini (${model})...`);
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
      console.warn(`[IA] Gemini (${model}) falhou: ${err.message}`);
    }
  }
  throw lastErr || new Error('Gemini fallback falhou');
}

/**
 * Gera { titulo, resumo } a partir de texto corrido.
 * Ordem de tentativa (usa todas as chaves que estiverem configuradas):
 *   1. Groq (GROQ_API_KEY) — grátis, muito rápido e estável
 *   2. OpenRouter :free (OPENROUTER_API_KEY) — grátis
 *   3. Gemini (GEMINI_API_KEY) — grátis
 */
export async function generateTitleAndSummary(rawDescription, iaConfig = {}) {
  const { systemPrompt, userPrompt, maxChars } = buildPrompts(rawDescription, iaConfig);
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  const openRouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();

  if (!groqKey && !openRouterKey && !geminiKey) {
    throw new Error(
      'Nenhuma chave de IA configurada. Adicione GROQ_API_KEY (recomendado, grátis em console.groq.com), OPENROUTER_API_KEY ou GEMINI_API_KEY nos Secrets do GitHub.'
    );
  }

  const errors = [];
  let parsed = null;

  // 1. Groq (rápido, estável e gratuito)
  if (groqKey) {
    const models = iaConfig?.modelos_groq?.length
      ? iaConfig.modelos_groq
      : ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];

    for (const model of models) {
      try {
        console.log(`[IA] Gerando via Groq (${model})...`);
        parsed = await callOpenAICompatible({
          url: GROQ_URL,
          token: groqKey,
          model,
          systemPrompt,
          userPrompt,
          jsonMode: true,
        });
        if (parsed?.titulo && parsed?.resumo) break;
      } catch (err) {
        console.warn(`[IA] Groq (${model}) falhou: ${err.message}`);
        errors.push(`Groq (${model}): ${err.message}`);
      }
    }
  }

  // 2. OpenRouter (:free)
  if (!parsed && openRouterKey) {
    const models = iaConfig?.modelos_openrouter?.length
      ? iaConfig.modelos_openrouter
      : ['google/gemma-4-31b-it:free', 'meta-llama/llama-3.3-70b-instruct:free', 'openrouter/free'];

    for (const model of models) {
      try {
        console.log(`[IA] Gerando via OpenRouter (${model})...`);
        parsed = await callOpenAICompatible({
          url: OPENROUTER_URL,
          token: openRouterKey,
          model,
          systemPrompt,
          userPrompt,
          extraHeaders: {
            'HTTP-Referer': 'https://github.com/pgd-automacao',
            'X-Title': 'PGD Automacao',
          },
        });
        if (parsed?.titulo && parsed?.resumo) break;
      } catch (err) {
        console.warn(`[IA] OpenRouter (${model}) falhou: ${err.message}`);
        errors.push(`OpenRouter (${model}): ${err.message}`);
      }
    }
  }

  // 3. Gemini API
  if (!parsed && geminiKey) {
    try {
      console.log('[IA] Gerando via Gemini...');
      parsed = await callGeminiFallback({ apiKey: geminiKey, systemPrompt, userPrompt });
    } catch (err) {
      errors.push(`Gemini: ${err.message}`);
    }
  }

  if (!parsed?.titulo || !parsed?.resumo) {
    throw new Error(`Não foi possível gerar título/resumo com IA. Erros: ${errors.join(' | ')}`);
  }

  let titulo = replaceKeywords(String(parsed.titulo).trim());
  let resumo = replaceKeywords(String(parsed.resumo).trim());

  // Garantir limite estrito de caracteres no resumo
  if (resumo.length > maxChars) {
    resumo = resumo.slice(0, maxChars - 3).trimEnd() + '...';
  }

  return { titulo, resumo };
}
