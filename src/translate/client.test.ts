import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearTranslationCache,
  isConfigured,
  loadUsage,
  normalizeUrl,
  sessionChars,
  targetFor,
  translate,
  TranslateError,
  usage,
  usageLevel,
  usagePercent,
} from './client.ts';

const s = { url: 'https://proxy.example/', token: 'tok', remember: false };
const json = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => clearTranslationCache());
afterEach(() => vi.unstubAllGlobals());

describe('targetFor', () => {
  it('translates English to Spanish and Spanish to English', () => {
    expect(targetFor('en')).toBe('ES');
    expect(targetFor('es')).toBe('EN-US');
  });
});

describe('normalizeUrl', () => {
  it('accepts https and localhost, strips the path', () => {
    expect(normalizeUrl('https://proxy.example/anything?x=1')).toBe('https://proxy.example');
    expect(normalizeUrl('http://localhost:8787')).toBe('http://localhost:8787');
  });
  it('rejects plain http to the internet and garbage', () => {
    expect(normalizeUrl('http://proxy.example')).toBeNull();
    expect(normalizeUrl('hola')).toBeNull();
    expect(normalizeUrl('')).toBeNull();
  });
});

describe('isConfigured', () => {
  it('needs a valid address and a token', () => {
    expect(isConfigured(s)).toBe(true);
    expect(isConfigured({ ...s, token: '' })).toBe(false);
    expect(isConfigured({ ...s, url: 'nope' })).toBe(false);
  });
});

describe('translate', () => {
  it('sends text, target and the bearer token, then returns the translation', async () => {
    const f = json(200, { text: 'My knee hurts.' });
    vi.stubGlobal('fetch', f);
    expect(await translate(s, 'Me duele la rodilla.', 'EN-US')).toBe('My knee hurts.');
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://proxy.example/translate');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body as string)).toEqual({ text: 'Me duele la rodilla.', target: 'EN-US' });
  });
  it('does not spend characters twice on the same phrase', async () => {
    const f = json(200, { text: 'Hola' });
    vi.stubGlobal('fetch', f);
    await translate(s, 'Hello', 'ES');
    await translate(s, 'Hello', 'ES');
    expect(f).toHaveBeenCalledTimes(1);
    await translate(s, 'Hello', 'EN-US'); // other direction is a different request
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('turns server errors into Spanish messages', async () => {
    vi.stubGlobal('fetch', json(402, { error: 'quota' }));
    await expect(translate(s, 'x', 'ES')).rejects.toMatchObject({ code: 'quota', message: expect.stringContaining('cupo') });
  });
  it('reports a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('failed')));
    await expect(translate(s, 'x', 'ES')).rejects.toMatchObject({ code: 'network' });
  });
  it('refuses to call without configuration', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    await expect(translate({ ...s, token: '' }, 'x', 'ES')).rejects.toBeInstanceOf(TranslateError);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('usage', () => {
  it('returns used and limit', async () => {
    vi.stubGlobal('fetch', json(200, { used: 10, limit: 500000 }));
    expect(await usage(s)).toEqual({ used: 10, limit: 500000 });
  });
});

describe('usageLevel / usagePercent', () => {
  it('warns from 80 %, alarms from 95 %, and reports full at 100 %', () => {
    expect(usageLevel(0, 1_000_000)).toBe('ok');
    expect(usageLevel(799_999, 1_000_000)).toBe('ok');
    expect(usageLevel(800_000, 1_000_000)).toBe('warn');
    expect(usageLevel(950_000, 1_000_000)).toBe('high');
    expect(usageLevel(1_000_000, 1_000_000)).toBe('full');
    expect(usageLevel(5, 0)).toBe('ok'); // unknown limit: don't cry wolf
  });
  it('computes a bounded percentage', () => {
    expect(usagePercent(250_000, 1_000_000)).toBe(25);
    expect(usagePercent(2_000_000, 1_000_000)).toBe(100);
    expect(usagePercent(1, 0)).toBe(0);
  });
});

describe('session counter and stored usage', () => {
  it('counts characters actually sent, not cache hits', async () => {
    vi.stubGlobal('fetch', json(200, { text: 'Hola' }));
    const before = sessionChars();
    await translate(s, 'Hello there', 'ES');
    expect(sessionChars() - before).toBe('Hello there'.length);
    await translate(s, 'Hello there', 'ES'); // cached: free
    expect(sessionChars() - before).toBe('Hello there'.length);
  });
  it('does not count a failed translation', async () => {
    vi.stubGlobal('fetch', json(402, { error: 'quota' }));
    const before = sessionChars();
    await expect(translate(s, 'Another phrase', 'ES')).rejects.toBeInstanceOf(TranslateError);
    expect(sessionChars()).toBe(before);
  });
  it('survives unavailable storage', () => {
    expect(loadUsage()).toBeNull(); // no localStorage in this test environment
  });
});
