// Collects, in memory only, the counts that feed the learning store, and writes them out when
// a capture ends. It never receives a sentence it could keep: the only text it reads is to look
// for known glossary terms, and only the term itself is counted.

import type { KnowledgePack } from '../knowledge/pack.ts';
import type { Tuning } from '../coach/engine.ts';
import {
  applyFixes,
  clearLearn,
  cleanFix,
  cooldownScale,
  isMuted,
  loadLearn,
  mergeSession,
  newSession,
  saveLearn,
  type Fix,
  type LearnStore,
  type NoteKind,
} from './store.ts';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface TermIndex {
  en: RegExp | null;
  es: RegExp | null;
  acr: RegExp | null;
  /** lower-case term -> label to count under */
  label: Map<string, string>;
}

function buildTerms(pack: KnowledgePack | null): TermIndex {
  const idx: TermIndex = { en: null, es: null, acr: null, label: new Map() };
  if (!pack) return idx;
  const en: string[] = [];
  const es: string[] = [];
  for (const g of pack.glossary) {
    const label = g.en.toLowerCase();
    for (const [lang, term] of [['en', g.en], ['es', g.es]] as const) {
      const t = term.toLowerCase().trim();
      if (t.length < 4 || /[()/]/.test(t)) continue;
      idx.label.set(t, label);
      (lang === 'en' ? en : es).push(t);
    }
  }
  const make = (list: string[]) =>
    list.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${[...new Set(list)].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  idx.en = make(en);
  idx.es = make(es);
  const acr = pack.acronyms.map((a) => a.abbr).filter((a) => a.length >= 2);
  idx.acr = acr.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${[...new Set(acr)].map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'gu') : null;
  return idx;
}

export interface SegmentFacts {
  text: string;
  lang: 'en' | 'es';
  doubtful: boolean;
  looped: boolean;
  langFixed: boolean;
  latencyMs: number;
  audioMs: number;
}

export class Learner {
  store: LearnStore = loadLearn();
  private session = newSession();
  private terms: TermIndex = buildTerms(null);
  private listeners = new Set<() => void>();

  /** Advice tuning used by the coach engine. */
  readonly tuning: Tuning = {
    muted: (id) => isMuted(this.store, id),
    scale: (id) => cooldownScale(this.store, id),
  };

  setPack(pack: KnowledgePack | null) {
    this.terms = buildTerms(pack);
  }

  onChange(fn: () => void) {
    this.listeners.add(fn);
  }
  private changed() {
    this.listeners.forEach((f) => f());
  }
  private persist() {
    saveLearn(this.store);
    this.changed();
  }

  // ---------- Counting during a call (memory only) ----------
  segment(f: SegmentFacts) {
    const s = this.session;
    s.segs++;
    if (f.doubtful) s.doubtful++;
    if (f.looped) s.looped++;
    if (f.langFixed) s.langFixed++;
    s.latencySum += f.latencyMs;
    s.audioMs += f.audioMs;
    const seen = new Set<string>();
    const idx = this.terms;
    const re = f.lang === 'en' ? idx.en : idx.es;
    if (re) for (const m of f.text.matchAll(re)) seen.add(idx.label.get(m[1].toLowerCase()) ?? m[1].toLowerCase());
    if (idx.acr) for (const m of f.text.matchAll(idx.acr)) seen.add(m[1]);
    for (const t of seen) s.terms[t] = (s.terms[t] ?? 0) + 1;
  }

  private rule(id: string) {
    return (this.session.rules[id] ??= { fired: 0, opened: 0, dismissed: 0 });
  }
  fired(ruleId: string) {
    this.rule(ruleId).fired++;
  }
  used(ruleId: string, what: 'opened' | 'dismissed') {
    this.rule(ruleId)[what]++;
  }

  /** Writes the session's counts into the store and starts a fresh session. */
  flush() {
    const had = mergeSession(this.store, this.session);
    this.session = newSession();
    if (had) this.persist();
  }

  // ---------- What the user adds on purpose ----------
  addNote(kind: NoteKind, text: string): boolean {
    const t = text.trim().slice(0, 600);
    if (!t) return false;
    this.store.notes.unshift({ id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, at: new Date().toISOString().slice(0, 10), kind, text: t, done: false });
    this.persist();
    return true;
  }
  toggleNote(id: string) {
    const n = this.store.notes.find((x) => x.id === id);
    if (n) n.done = !n.done;
    this.persist();
  }
  removeNote(id: string) {
    this.store.notes = this.store.notes.filter((x) => x.id !== id);
    this.persist();
  }

  addFix(from: string, to: string, lang: 'en' | 'es'): boolean {
    const f = cleanFix(from, to, lang);
    if (!f) return false;
    this.store.fixes = this.store.fixes.filter((x) => !(x.lang === f.lang && x.from.toLowerCase() === f.from.toLowerCase()));
    this.store.fixes.push(f);
    this.persist();
    return true;
  }
  removeFix(from: string, lang: 'en' | 'es') {
    this.store.fixes = this.store.fixes.filter((x) => !(x.from === from && x.lang === lang));
    this.persist();
  }
  fixText(text: string, lang: 'en' | 'es'): string {
    return this.store.fixes.length ? applyFixes(text, lang, this.store.fixes) : text;
  }
  get fixes(): Fix[] {
    return this.store.fixes;
  }

  toggleMute(ruleId: string) {
    const m = this.store.muted;
    const i = m.indexOf(ruleId);
    if (i >= 0) m.splice(i, 1);
    else m.push(ruleId);
    this.persist();
  }

  /** Forgets everything learned, including notes and corrections. */
  wipe() {
    this.store = loadEmpty();
    this.session = newSession();
    clearLearn();
    this.changed();
  }
}

function loadEmpty(): LearnStore {
  return { v: 1, sessions: [], rules: {}, terms: {}, fixes: [], notes: [], muted: [] };
}
