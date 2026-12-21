// What the app learns from use, without keeping what was said.
//
// During a call the app only counts things in memory (how many phrases were doubtful, which
// advice was opened or dismissed, which known medical terms came up). When the capture stops,
// those counts are merged into a small store in this browser and the call stays only on screen,
// as before. No sentence, name, number or any other text from a call is ever written here.
//
// The only free text kept is what the user types on purpose: word corrections and notes about
// what failed or is missing.

export interface RuleStat {
  fired: number;
  opened: number;
  dismissed: number;
}

export interface SessionStats {
  segs: number;
  doubtful: number;
  looped: number;
  langFixed: number;
  latencySum: number;
  /** Audio time heard, ms. */
  audioMs: number;
  rules: Record<string, RuleStat>;
  /** Known glossary terms that came up (term -> times). */
  terms: Record<string, number>;
}

export interface SessionSummary {
  day: string;
  minutes: number;
  segs: number;
  doubtfulPct: number;
  loopedPct: number;
  langFixedPct: number;
  avgLatencyMs: number;
}

export interface Fix {
  /** What the app wrote. */
  from: string;
  /** What it should have written. */
  to: string;
  lang: 'en' | 'es';
}

export type NoteKind = 'falta' | 'fallo' | 'idea';
export interface Note {
  id: string;
  at: string;
  kind: NoteKind;
  text: string;
  done: boolean;
}

export interface LearnStore {
  v: 1;
  sessions: SessionSummary[];
  rules: Record<string, RuleStat>;
  terms: Record<string, number>;
  fixes: Fix[];
  notes: Note[];
  /** Rule ids the user turned off. */
  muted: string[];
}

export const KEY = 'writethisai.learn';
const MAX_SESSIONS = 60;
const MAX_TERMS = 300;
const MAX_TEXT = 600;

export const emptyStore = (): LearnStore => ({ v: 1, sessions: [], rules: {}, terms: {}, fixes: [], notes: [], muted: [] });
export const newSession = (): SessionStats => ({ segs: 0, doubtful: 0, looped: 0, langFixed: 0, latencySum: 0, audioMs: 0, rules: {}, terms: {} });

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);

/** Reads what was saved, ignoring anything malformed (the store is only a convenience). */
export function parseStore(raw: unknown): LearnStore {
  const s = emptyStore();
  if (!isObj(raw)) return s;
  if (Array.isArray(raw.sessions)) {
    for (const x of raw.sessions) {
      if (isObj(x) && typeof x.day === 'string') {
        s.sessions.push({ day: x.day, minutes: num(x.minutes), segs: num(x.segs), doubtfulPct: num(x.doubtfulPct), loopedPct: num(x.loopedPct), langFixedPct: num(x.langFixedPct), avgLatencyMs: num(x.avgLatencyMs) });
      }
    }
  }
  if (isObj(raw.rules)) {
    for (const [k, v] of Object.entries(raw.rules)) if (isObj(v)) s.rules[k] = { fired: num(v.fired), opened: num(v.opened), dismissed: num(v.dismissed) };
  }
  if (isObj(raw.terms)) for (const [k, v] of Object.entries(raw.terms)) if (num(v)) s.terms[k] = num(v);
  if (Array.isArray(raw.fixes)) {
    for (const x of raw.fixes) {
      if (isObj(x) && typeof x.from === 'string' && typeof x.to === 'string' && (x.lang === 'en' || x.lang === 'es')) s.fixes.push({ from: x.from, to: x.to, lang: x.lang });
    }
  }
  if (Array.isArray(raw.notes)) {
    for (const x of raw.notes) {
      if (isObj(x) && typeof x.text === 'string' && typeof x.id === 'string') {
        s.notes.push({ id: x.id, at: typeof x.at === 'string' ? x.at : '', kind: x.kind === 'falta' || x.kind === 'idea' ? x.kind : 'fallo', text: x.text.slice(0, MAX_TEXT), done: x.done === true });
      }
    }
  }
  if (Array.isArray(raw.muted)) s.muted = raw.muted.filter((x): x is string => typeof x === 'string');
  return s;
}

export function loadLearn(): LearnStore {
  try {
    return parseStore(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return emptyStore();
  }
}

export function saveLearn(s: LearnStore): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

export function clearLearn() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : 0);
const today = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/** Merges one finished session into the store. Returns false when the session had nothing to say. */
export function mergeSession(store: LearnStore, s: SessionStats, now: Date = new Date()): boolean {
  const ruleIds = Object.keys(s.rules);
  if (!s.segs && !ruleIds.length) return false;
  if (s.segs) {
    store.sessions.push({
      day: today(now),
      minutes: Math.round(s.audioMs / 6000) / 10,
      segs: s.segs,
      doubtfulPct: pct(s.doubtful, s.segs),
      loopedPct: pct(s.looped, s.segs),
      langFixedPct: pct(s.langFixed, s.segs),
      avgLatencyMs: Math.round(s.latencySum / s.segs),
    });
    if (store.sessions.length > MAX_SESSIONS) store.sessions.splice(0, store.sessions.length - MAX_SESSIONS);
  }
  for (const id of ruleIds) {
    const t = (store.rules[id] ??= { fired: 0, opened: 0, dismissed: 0 });
    t.fired += s.rules[id].fired;
    t.opened += s.rules[id].opened;
    t.dismissed += s.rules[id].dismissed;
  }
  for (const [term, n] of Object.entries(s.terms)) store.terms[term] = (store.terms[term] ?? 0) + n;
  const keys = Object.keys(store.terms);
  if (keys.length > MAX_TERMS) {
    keys.sort((a, b) => store.terms[b] - store.terms[a]);
    for (const k of keys.slice(MAX_TERMS)) delete store.terms[k];
  }
  return true;
}

/**
 * How much longer an advisory should wait before it appears again. Advice the user keeps
 * closing without opening is shown less often; it never disappears unless the user mutes it.
 */
export function cooldownScale(store: LearnStore, ruleId: string): number {
  const r = store.rules[ruleId];
  if (!r || r.dismissed < 3) return 1;
  if (r.opened === 0) return 3;
  return r.opened * 3 < r.dismissed ? 2 : 1;
}

export const isMuted = (store: LearnStore, ruleId: string) => store.muted.includes(ruleId);

// ---------- Word corrections ----------

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Cleans what the user typed for a correction. Returns null when it is not usable. */
export function cleanFix(from: string, to: string, lang: 'en' | 'es'): Fix | null {
  const f = from.replace(/\s+/g, ' ').trim();
  const t = to.replace(/\s+/g, ' ').trim();
  if (!f || !t || f.toLowerCase() === t.toLowerCase() || f.length > 40 || t.length > 40) return null;
  return { from: f, to: t, lang };
}

/** Applies the user's corrections to a transcribed text (whole words only, keeping a leading capital). */
export function applyFixes(text: string, lang: 'en' | 'es', fixes: Fix[]): string {
  let out = text;
  for (const f of fixes) {
    if (f.lang !== lang) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(f.from)}(?![\\p{L}\\p{N}])`, 'giu');
    out = out.replace(re, (m) => (m[0] !== m[0].toLowerCase() && f.to[0] === f.to[0].toLowerCase() ? f.to[0].toUpperCase() + f.to.slice(1) : f.to));
  }
  return out;
}

// ---------- Report to take to the developer ----------

const KIND_LABEL: Record<NoteKind, string> = { falta: 'FALTA', fallo: 'FALLÓ', idea: 'IDEA' };

/** A plain-text summary the user can paste into a conversation: only counts and the user's own notes. */
export function buildReport(store: LearnStore, now: Date = new Date()): string {
  const out: string[] = [`Informe de mejora de WriteThisAI · ${today(now)}`, ''];
  const open = store.notes.filter((n) => !n.done);
  out.push(`Notas pendientes (${open.length}):`);
  if (!open.length) out.push('  (ninguna)');
  for (const n of open) out.push(`  - [${KIND_LABEL[n.kind]}] ${n.text}`);
  out.push('', `Correcciones de palabras (${store.fixes.length}):`);
  if (!store.fixes.length) out.push('  (ninguna)');
  for (const f of store.fixes) out.push(`  - ${f.lang.toUpperCase()}: "${f.from}" → "${f.to}"`);
  out.push('', 'Avisos (mostrados / abiertos / cerrados sin abrir):');
  const ids = Object.keys(store.rules).sort();
  if (!ids.length) out.push('  (sin datos)');
  for (const id of ids) {
    const r = store.rules[id];
    out.push(`  - ${id}${isMuted(store, id) ? ' [silenciado]' : ''}: ${r.fired} / ${r.opened} / ${r.dismissed}`);
  }
  out.push('', 'Últimas sesiones (min · frases · dudosas % · repetidas % · idioma corregido % · latencia ms):');
  if (!store.sessions.length) out.push('  (sin datos)');
  for (const s of store.sessions.slice(-10)) out.push(`  - ${s.day}: ${s.minutes} · ${s.segs} · ${s.doubtfulPct} · ${s.loopedPct} · ${s.langFixedPct} · ${s.avgLatencyMs}`);
  const top = Object.entries(store.terms).sort((a, b) => b[1] - a[1]).slice(0, 15);
  out.push('', 'Términos del glosario que más salieron:');
  out.push(top.length ? '  ' + top.map(([t, n]) => `${t} (${n})`).join(', ') : '  (sin datos)');
  out.push('', 'Este informe no contiene frases ni datos de pacientes: solo conteos y lo que escribiste a propósito.');
  return out.join('\n');
}
