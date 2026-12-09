import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { deeplHost, type Env } from './deepl-proxy.ts';

const ORIGIN = 'https://nicora2244.github.io';
const env: Env = {
  DEEPL_KEY: 'abc123:fx',
  APP_TOKEN: 'secret-passphrase',
  ALLOWED_ORIGINS: `${ORIGIN},http://localhost:5173`,
};

const req = (path: string, init: RequestInit & { origin?: string | null; token?: string | null } = {}) => {
  const { origin = ORIGIN, token = env.APP_TOKEN, ...rest } = init;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (origin) headers.Origin = origin;
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request(`https://proxy.example${path}`, { ...rest, headers });
};
const post = (body: unknown, init = {}) => req('/translate', { method: 'POST', body: JSON.stringify(body), ...init });

const deepl = (status: number, body: unknown = {}) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe('deeplHost', () => {
  it('uses the Free host for :fx keys and Pro otherwise', () => {
    expect(deeplHost('k:fx')).toBe('https://api-free.deepl.com');
    expect(deeplHost('k')).toBe('https://api.deepl.com');
  });
});

describe('access control', () => {
  it('rejects a wrong or missing token', async () => {
    expect((await worker.fetch(post({ text: 'hi', target: 'ES' }, { token: 'nope' }), env)).status).toBe(401);
    expect((await worker.fetch(post({ text: 'hi', target: 'ES' }, { token: null }), env)).status).toBe(401);
  });
  it('rejects other websites even with the right token', async () => {
    const r = await worker.fetch(post({ text: 'hi', target: 'ES' }, { origin: 'https://evil.example' }), env);
    expect(r.status).toBe(403);
    expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
  it('answers the browser preflight for an allowed origin only', async () => {
    const ok = await worker.fetch(req('/translate', { method: 'OPTIONS' }), env);
    expect(ok.status).toBe(204);
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(ok.headers.get('Access-Control-Allow-Headers')).toContain('authorization');
    const bad = await worker.fetch(req('/translate', { method: 'OPTIONS', origin: 'https://evil.example' }), env);
    expect(bad.status).toBe(403);
  });
  it('says so when secrets are missing', async () => {
    const r = await worker.fetch(post({ text: 'hi', target: 'ES' }), { ALLOWED_ORIGINS: ORIGIN });
    expect(r.status).toBe(500);
    expect(((await r.json()) as { error: string }).error).toBe('not_configured');
  });
  it('404s unknown routes', async () => {
    expect((await worker.fetch(req('/other'), env)).status).toBe(404);
  });
});

describe('POST /translate', () => {
  it('forwards to DeepL Free with the key in the header and formal Spanish', async () => {
    const f = deepl(200, { translations: [{ detected_source_language: 'EN', text: '¿Está tomando algún medicamento?' }] });
    vi.stubGlobal('fetch', f);
    const r = await worker.fetch(post({ text: 'Are you taking any medication?', target: 'ES' }), env);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ text: '¿Está tomando algún medicamento?', detected: 'EN' });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api-free.deepl.com/v2/translate');
    expect((init.headers as Record<string, string>).Authorization).toBe('DeepL-Auth-Key abc123:fx');
    expect(JSON.parse(init.body as string)).toEqual({
      text: ['Are you taking any medication?'],
      target_lang: 'ES',
      formality: 'prefer_more',
    });
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });
  it('does not send formality for English targets', async () => {
    const f = deepl(200, { translations: [{ text: 'My knee hurts.' }] });
    vi.stubGlobal('fetch', f);
    await worker.fetch(post({ text: 'Me duele la rodilla.', target: 'EN-US' }), env);
    expect(JSON.parse((f.mock.calls[0] as [string, RequestInit])[1].body as string)).toEqual({
      text: ['Me duele la rodilla.'],
      target_lang: 'EN-US',
    });
  });
  it('validates input before spending characters', async () => {
    const f = deepl(200);
    vi.stubGlobal('fetch', f);
    for (const body of [{ text: '', target: 'ES' }, { text: 'x'.repeat(3001), target: 'ES' }, { text: 'hi', target: 'FR' }, { target: 'ES' }]) {
      expect((await worker.fetch(post(body), env)).status).toBe(400);
    }
    expect((await worker.fetch(req('/translate', { method: 'POST', body: 'not json' }), env)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it.each([
    [456, 402, 'quota'],
    [429, 429, 'rate'],
    [529, 429, 'rate'],
    [403, 502, 'auth'],
    [500, 502, 'upstream'],
  ])('maps DeepL %i to %i %s', async (deeplStatus, status, code) => {
    vi.stubGlobal('fetch', deepl(deeplStatus));
    const r = await worker.fetch(post({ text: 'hi', target: 'ES' }), env);
    expect(r.status).toBe(status);
    expect(((await r.json()) as { error: string }).error).toBe(code);
  });
  it('reports a network failure to DeepL as upstream', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    expect((await worker.fetch(post({ text: 'hi', target: 'ES' }), env)).status).toBe(502);
  });
});

describe('GET /usage', () => {
  it('returns used and limit', async () => {
    const f = deepl(200, { character_count: 1234, character_limit: 500000 });
    vi.stubGlobal('fetch', f);
    const r = await worker.fetch(req('/usage'), env);
    expect(await r.json()).toEqual({ used: 1234, limit: 500000 });
    expect((f.mock.calls[0] as [string])[0]).toBe('https://api-free.deepl.com/v2/usage');
  });
});
