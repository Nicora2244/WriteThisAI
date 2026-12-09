// Cloudflare Worker: a tiny, private intermediary between WriteThisAI (a static
// page) and the DeepL API.
//
// Why it exists: DeepL does not allow browser pages to call its API directly
// (its CORS preflight carries no Access-Control-Allow-* headers), and the page's
// code is public, so the DeepL key can't live there. The key lives here, as a
// Worker secret, and only requests carrying APP_TOKEN get through.
//
// Privacy: nothing is logged or stored. Text goes browser -> this Worker -> DeepL
// and the translation comes back the same way. (Keep `observability` disabled in
// wrangler.toml so Cloudflare doesn't log request details either.)

export interface Env {
  /** DeepL API key (secret). Keys ending in ":fx" are DeepL API Free keys. */
  DEEPL_KEY?: string;
  /** Passphrase the page must send as "Authorization: Bearer <token>" (secret). */
  APP_TOKEN?: string;
  /** Comma-separated list of page origins allowed to call this Worker. */
  ALLOWED_ORIGINS?: string;
}

export const MAX_CHARS = 3000;
/** English targets use the "EN-US" variant; bare "EN" is not guaranteed as a target. */
export const TARGETS = ['ES', 'EN-US'] as const;
export type Target = (typeof TARGETS)[number];

export type ErrorCode =
  | 'unauthorized'
  | 'forbidden_origin'
  | 'not_configured'
  | 'bad_request'
  | 'quota' // DeepL: 456, monthly character limit reached
  | 'rate' // DeepL: 429 / 529
  | 'auth' // DeepL rejected our key (403)
  | 'upstream'
  | 'not_found';

export function deeplHost(key: string): string {
  return key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
}

/** Compares two strings without leaking where they differ through timing. */
function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function allowedOrigin(origin: string | null, env: Env): boolean {
  if (!origin) return true; // not a browser request (curl, server): token still required
  const list = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes(origin);
}

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const h: Record<string, string> = { Vary: 'Origin' };
  if (origin && allowedOrigin(origin, env)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'authorization, content-type';
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function reply(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors },
  });
}

const fail = (error: ErrorCode, status: number, cors: Record<string, string>) => reply({ error }, status, cors);

async function translate(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  let body: { text?: unknown; target?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail('bad_request', 400, cors);
  }
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const target = body.target as Target;
  if (!text || text.length > MAX_CHARS || !TARGETS.includes(target)) return fail('bad_request', 400, cors);

  const key = env.DEEPL_KEY!;
  let res: Response;
  try {
    res = await fetch(`${deeplHost(key)}/v2/translate`, {
      method: 'POST',
      headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: [text],
        target_lang: target,
        // Spanish for patients: "usted". "prefer_more" falls back instead of failing
        // if a language doesn't support formality.
        ...(target === 'ES' ? { formality: 'prefer_more' } : {}),
      }),
    });
  } catch {
    return fail('upstream', 502, cors);
  }

  if (res.status === 456) return fail('quota', 402, cors);
  if (res.status === 429 || res.status === 529) return fail('rate', 429, cors);
  if (res.status === 403) return fail('auth', 502, cors);
  if (!res.ok) return fail('upstream', 502, cors);

  const data = (await res.json()) as { translations?: { text: string; detected_source_language?: string }[] };
  const t = data.translations?.[0];
  if (!t) return fail('upstream', 502, cors);
  return reply({ text: t.text, detected: t.detected_source_language ?? null }, 200, cors);
}

async function usage(env: Env, cors: Record<string, string>): Promise<Response> {
  const key = env.DEEPL_KEY!;
  let res: Response;
  try {
    res = await fetch(`${deeplHost(key)}/v2/usage`, { headers: { Authorization: `DeepL-Auth-Key ${key}` } });
  } catch {
    return fail('upstream', 502, cors);
  }
  if (res.status === 403) return fail('auth', 502, cors);
  if (!res.ok) return fail('upstream', 502, cors);
  const d = (await res.json()) as { character_count?: number; character_limit?: number };
  return reply({ used: d.character_count ?? 0, limit: d.character_limit ?? 0 }, 200, cors);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get('Origin');
    const cors = corsHeaders(origin, env);

    if (!allowedOrigin(origin, env)) return fail('forbidden_origin', 403, cors);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (!env.DEEPL_KEY || !env.APP_TOKEN) return fail('not_configured', 500, cors);
    const auth = req.headers.get('Authorization') ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!safeEqual(token, env.APP_TOKEN)) return fail('unauthorized', 401, cors);

    const { pathname } = new URL(req.url);
    if (pathname === '/translate' && req.method === 'POST') return translate(req, env, cors);
    if (pathname === '/usage' && req.method === 'GET') return usage(env, cors);
    return fail('not_found', 404, cors);
  },
};
