// Talks to the private DeepL intermediary (see worker/deepl-proxy.ts).
// Only the phrase you choose to translate is sent; nothing is sent automatically.

export type Lang = 'en' | 'es';
export type Target = 'ES' | 'EN-US';

/** A transcribed English phrase is translated to Spanish, and vice versa. */
export const targetFor = (lang: Lang): Target => (lang === 'en' ? 'ES' : 'EN-US');

export interface Settings {
  /** Address of the Worker, e.g. https://writethisai-deepl.<account>.workers.dev */
  url: string;
  /** Passphrase (APP_TOKEN). Kept in memory unless `remember` is set. */
  token: string;
  remember: boolean;
}

const STORE = 'writethisai.deepl';

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Partial<Settings> | null;
    if (raw) return { url: raw.url ?? '', token: raw.remember ? (raw.token ?? '') : '', remember: !!raw.remember };
  } catch {
    /* storage unavailable: fine, start empty */
  }
  return { url: '', token: '', remember: false };
}

export function saveSettings(s: Settings) {
  try {
    // The address isn't secret; the passphrase is only written if the user asks.
    localStorage.setItem(STORE, JSON.stringify({ url: s.url, token: s.remember ? s.token : '', remember: s.remember }));
  } catch {
    /* ignore */
  }
}

/** Returns a clean base URL, or null if it isn't a safe address (https, or localhost). */
export function normalizeUrl(input: string): string | null {
  try {
    const u = new URL(input.trim());
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export const isConfigured = (s: Settings) => !!normalizeUrl(s.url) && !!s.token;

export class TranslateError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const MESSAGES: Record<string, string> = {
  unauthorized: 'Clave de acceso incorrecta.',
  forbidden_origin: 'Esta página no está autorizada en el intermediario (revisa ALLOWED_ORIGINS).',
  not_configured: 'El intermediario no tiene las claves configuradas todavía.',
  bad_request: 'La frase está vacía o es demasiado larga (máximo 3000 caracteres).',
  quota: 'Se acabó el cupo mensual de DeepL.',
  rate: 'DeepL está recibiendo demasiadas peticiones; espera un momento.',
  auth: 'DeepL rechazó la clave de API (revisa DEEPL_KEY).',
  upstream: 'No se pudo hablar con DeepL; intenta de nuevo.',
  not_found: 'Dirección incorrecta: no es el intermediario de WriteThisAI.',
  network: 'No se pudo conectar con el intermediario (¿dirección correcta y con internet?).',
};

async function call(s: Settings, path: string, init: RequestInit = {}): Promise<unknown> {
  const base = normalizeUrl(s.url);
  if (!base || !s.token) throw new TranslateError('not_configured', 'Falta configurar DeepL (🌐).');
  let res: Response;
  try {
    res = await fetch(base + path, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json' },
    });
  } catch {
    throw new TranslateError('network', MESSAGES.network);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    const code = data.error ?? 'upstream';
    throw new TranslateError(code, MESSAGES[code] ?? MESSAGES.upstream);
  }
  return data;
}

// Same phrase + same direction = same translation: don't spend characters twice.
const cache = new Map<string, string>();

/** Characters actually sent to DeepL in this page session (cache hits are free). */
let sent = 0;
export const sessionChars = () => sent;

export async function translate(s: Settings, text: string, target: Target): Promise<string> {
  const key = `${target}|${text}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const data = (await call(s, '/translate', { method: 'POST', body: JSON.stringify({ text, target }) })) as {
    text: string;
  };
  cache.set(key, data.text);
  sent += [...text.trim()].length; // DeepL bills characters, whitespace included
  return data.text;
}

export async function usage(s: Settings): Promise<{ used: number; limit: number }> {
  return (await call(s, '/usage')) as { used: number; limit: number };
}

export const clearTranslationCache = () => cache.clear();

// ---------- Monthly usage ----------

export type UsageLevel = 'ok' | 'warn' | 'high' | 'full';

/** ok < 80 % <= warn < 95 % <= high < 100 % <= full */
export function usageLevel(used: number, limit: number): UsageLevel {
  if (limit <= 0) return 'ok';
  const f = used / limit;
  return f >= 1 ? 'full' : f >= 0.95 ? 'high' : f >= 0.8 ? 'warn' : 'ok';
}

export const usagePercent = (used: number, limit: number) => (limit > 0 ? Math.min(100, (100 * used) / limit) : 0);

export interface UsageSnapshot {
  used: number;
  limit: number;
  /** When DeepL reported it (ms since epoch). */
  at: number;
}

const USAGE_STORE = 'writethisai.deepl.usage';

/** Last known reading (numbers only, no text), so something shows before the first refresh. */
export function loadUsage(): UsageSnapshot | null {
  try {
    const u = JSON.parse(localStorage.getItem(USAGE_STORE) ?? 'null') as Partial<UsageSnapshot> | null;
    if (u && Number.isFinite(u.used) && Number.isFinite(u.limit) && Number.isFinite(u.at)) return u as UsageSnapshot;
  } catch {
    /* storage unavailable */
  }
  return null;
}

export function saveUsage(u: UsageSnapshot) {
  try {
    localStorage.setItem(USAGE_STORE, JSON.stringify(u));
  } catch {
    /* ignore */
  }
}
