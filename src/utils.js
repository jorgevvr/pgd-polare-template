import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';

export const TIMEZONE = 'America/Recife';

const WEEKDAY_MAP = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

/**
 * Carrega variáveis de um arquivo .env local se existir (sem sobrescrever env já definidas).
 */
export function loadDotEnv(rootDir = process.cwd()) {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

/**
 * Retorna a data atual no fuso America/Recife como { year, month, day, dayOfWeek, brDate }.
 */
export function getTodayRecife() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = Number(parts.find((p) => p.type === 'year').value);
  const month = Number(parts.find((p) => p.type === 'month').value);
  const day = Number(parts.find((p) => p.type === 'day').value);

  const localDate = new Date(year, month - 1, day);
  const dayOfWeek = localDate.getDay(); // 0=dom .. 6=sab
  const brDate = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;

  return {
    year,
    month,
    day,
    dayOfWeek,
    weekdayCode: WEEKDAY_MAP[dayOfWeek],
    brDate,
    localDate,
  };
}

/**
 * Substitui keywords /hoje e /semana no texto (compatível com a extensão).
 */
export function replaceKeywords(text) {
  if (!text) return text;
  let processed = String(text);
  const { brDate, localDate, dayOfWeek } = getTodayRecife();

  if (processed.includes('/hoje')) {
    processed = processed.replace(/\/hoje/g, brDate);
  }

  if (processed.includes('/semana')) {
    const monday = new Date(localDate);
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    monday.setDate(localDate.getDate() + diffToMonday);

    const friday = new Date(monday);
    friday.setDate(monday.getDate() + 4);

    const fmt = (d) =>
      `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    processed = processed.replace(/\/semana/g, `${fmt(monday)}-${fmt(friday)}`);
  }

  return processed;
}

/**
 * Carrega um arquivo YAML relativo ao diretório de configuração (CONFIG_DIR ou raiz do projeto).
 */
export function loadYaml(filename, rootDir = process.env.CONFIG_DIR || process.cwd()) {
  const fullPath = path.join(rootDir, filename);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Arquivo não encontrado: ${fullPath}`);
  }
  return yaml.load(fs.readFileSync(fullPath, 'utf8'));
}

/**
 * Filtra tarefas fixas ativas para o dia da semana atual.
 */
export function getFixedTasksForToday(tarefasFixasConfig) {
  const list = tarefasFixasConfig?.tarefas_fixas || [];
  const { weekdayCode, dayOfWeek } = getTodayRecife();
  const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 5;

  return list.filter((task) => {
    if (task.ativa === false) return false;
    const dias = task.dias;
    if (!dias || dias === 'todos') return isWeekday;
    if (Array.isArray(dias)) {
      return dias.map((d) => String(d).toLowerCase().trim()).includes(weekdayCode);
    }
    return false;
  });
}

/**
 * Normaliza texto para comparação tolerante a acentos e maiúsculas.
 */
export function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function parseBrDateToNumber(brDateStr) {
  const m = String(brDateStr || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  return Number(`${m[3]}${m[2]}${m[1]}`); // YYYYMMDD para comparação segura
}

/**
 * Verifica se hoje deve ser pulado por pausa geral, férias, data bloqueada ou feriado nacional.
 * Retorna { skip: boolean, reason: string | null }.
 */
export async function checkSkipToday(ausenciasConfig = {}) {
  if (ausenciasConfig.pausar_tudo === true) {
    return { skip: true, reason: 'Automação pausada manualmente (ausencias.pausar_tudo = true).' };
  }

  const { year, month, day, brDate } = getTodayRecife();
  const todayNum = Number(`${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`);

  // 1. Datas avulsas configuradas
  const datas = Array.isArray(ausenciasConfig.datas) ? ausenciasConfig.datas : [];
  for (const d of datas) {
    if (String(d).trim() === brDate) {
      return { skip: true, reason: `Data ${brDate} listada em ausencias.datas.` };
    }
  }

  // 2. Períodos (férias, recesso, licença)
  const periodos = Array.isArray(ausenciasConfig.periodos) ? ausenciasConfig.periodos : [];
  for (const p of periodos) {
    const startNum = parseBrDateToNumber(p.inicio);
    const endNum = parseBrDateToNumber(p.fim);
    if (startNum && endNum && todayNum >= startNum && todayNum <= endNum) {
      const motivo = p.motivo ? ` (${p.motivo})` : '';
      return { skip: true, reason: `Hoje (${brDate}) está no período de ausência ${p.inicio} a ${p.fim}${motivo}.` };
    }
  }

  // 3. Feriados nacionais brasileiros (via BrasilAPI)
  if (ausenciasConfig.pular_feriados_nacionais !== false) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(`https://brasilapi.com.br/api/feriados/v1/${year}`, { signal: controller.signal });
      clearTimeout(timeout);

      if (resp.ok) {
        const feriados = await resp.json();
        const isoToday = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const match = Array.isArray(feriados) ? feriados.find((f) => f.date === isoToday) : null;
        if (match) {
          return { skip: true, reason: `Feriado nacional (${match.name}).` };
        }
      }
    } catch (err) {
      console.warn(`[Ausencias] Não foi possível consultar feriados nacionais (seguindo normalmente): ${err.message}`);
    }
  }

  return { skip: false, reason: null };
}
