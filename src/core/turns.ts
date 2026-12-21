// Groups transcribed segments into speaker turns.
//
// A "turn" is what one person says in a row. Segments arrive cut by pauses, so a
// single sentence often comes in several pieces, and speakers often stumble:
// they start, stop after one or two words, and then say the whole sentence.
// This module (pure logic, no DOM) decides, for each new segment, whether it
// continues the current turn, replaces a false start, or opens a new turn.

import { isNumberFragment, joinNumberFragments } from './text.ts';

export type Lang = 'en' | 'es';

/** A pause longer than this ends a turn (milliseconds between end and next start). */
export const TURN_GAP_MS = 2500;

export interface SegIn {
  id: number;
  startMs: number;
  endMs: number;
  lang: Lang;
  text: string;
  /** Only a hesitation sound ("Um…"): carries no content. */
  filler: boolean;
}

export interface TurnSeg {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
}

export interface Turn {
  id: number;
  lang: Lang;
  startMs: number;
  endMs: number;
  segs: TurnSeg[];
  /** Id of an earlier turn this one repeats almost word for word (e.g. a requested repetition). */
  repeatOf: number | null;
}

export type AddResult =
  | { kind: 'dropped' } // a filler inside an active turn: nothing to show
  | { kind: 'standalone' } // a filler on its own: shown dimmed, not part of any turn
  | { kind: 'new'; turn: Turn; seg: TurnSeg }
  | { kind: 'append'; turn: Turn; seg: TurnSeg }
  | { kind: 'replace'; turn: Turn; seg: TurnSeg; previous: TurnSeg };

// ---------- Text helpers ----------

const words = (t: string): string[] =>
  t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

const HESITATIONS = new Set(['um', 'uh', 'eh', 'ehh', 'mm', 'hmm', 'ah', 'oh', 'este', 'pues']);

/** Small words people stumble over ("the the", "de de"). Never "no"/"sí"/"yes": those are emphasis. */
const FUNCTION_WORDS = new Set([
  ...['the', 'a', 'an', 'i', 'we', 'you', 'he', 'she', 'it', 'they', 'to', 'of', 'in', 'on', 'at', 'for', 'and', 'but'],
  ...['so', 'is', 'are', 'was', 'that', 'this', 'my', 'your', 'with', 'if', 'or', 'do', 'have', "i'm", "it's"],
  ...['el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'en', 'y', 'que', 'se', 'me', 'mi', 'su', 'a', 'por', 'con'],
  ...['lo', 'le', 'es', 'o', 'pero', 'como', 'si', 'te', 'tu', 'yo', 'él', 'ella', 'nos', 'al'],
]);

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/** Same word, allowing one letter of difference in words of 4+ letters (ASR variants: "medication"/"medications"). */
const sameWord = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && editDistance(a, b) <= 1);

/**
 * Is `next` the same sentence as `prev`, but longer? ("I think" → "I think that you should")
 * Strict on purpose: the start of `next` must match all of `prev`, word for word. Two different
 * questions that share a stem ("Do you take any medications" / "Do you take any vitamins") are not
 * a restart, and replacing a real sentence would silently lose content.
 */
export function isRestart(prevText: string, nextText: string): boolean {
  const dehesitate = (w: string[]) => {
    let i = 0;
    while (i < w.length && HESITATIONS.has(w[i])) i++;
    return w.slice(i);
  };
  const p = dehesitate(words(prevText));
  const n = dehesitate(words(nextText));
  if (p.length === 0 || n.length <= p.length) return false;
  for (let i = 0; i < p.length; i++) {
    const last = i === p.length - 1;
    // The cut can land inside the last word ("can you tell me yo" → "…your name").
    const partial = last && p.length >= 3 && p[i].length >= 2 && n[i].startsWith(p[i]);
    if (!sameWord(p[i], n[i]) && !partial) return false;
  }
  return true;
}

/**
 * Removes stumbles inside one segment: a function word said twice ("the the"), or a phrase of
 * 2–3 words said twice in a row ("I think I think that…"). Keeps emphasis ("no, no") and
 * anything with digits (a repeated digit is information, not a stumble).
 */
export function collapseStutter(text: string): string {
  let current = text;
  for (let pass = 0; pass < 3; pass++) {
    const next = collapseStutterOnce(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

const TRAILING = /[.,;:!?…]+$/;

function collapseStutterOnce(text: string): string {
  const toks = text.split(/\s+/).filter(Boolean);
  const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}'-]/gu, '');
  const out: string[] = [];
  let i = 0;
  while (i < toks.length) {
    let n = 0; // size of the unit that repeats right after position i
    for (const size of [3, 2]) {
      if (i + 2 * size > toks.length) continue;
      const a = toks.slice(i, i + size).map(norm);
      const b = toks.slice(i + size, i + 2 * size).map(norm);
      if (a.every((w, k) => w && w === b[k]) && !a.some((w) => /\d/.test(w))) {
        n = size;
        break;
      }
    }
    if (!n && i + 1 < toks.length) {
      const a = norm(toks[i]);
      if (a && a === norm(toks[i + 1]) && FUNCTION_WORDS.has(a)) n = 1;
    }
    if (!n) {
      out.push(toks[i++]);
      continue;
    }
    // Keep the first copy (it carries the capital letter) but end it with the second copy's punctuation.
    const first = toks.slice(i, i + n);
    const closing = toks[i + 2 * n - 1].match(TRAILING)?.[0] ?? '';
    first[n - 1] = first[n - 1].replace(TRAILING, '') + closing;
    out.push(...first);
    i += 2 * n;
  }
  return out.join(' ');
}

/** Word-level similarity 0..1 (longest common subsequence over the longer text). */
export function similarity(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return 0;
  const dp = Array.from({ length: x.length + 1 }, () => Array(y.length + 1).fill(0));
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      dp[i][j] = x[i - 1] === y[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[x.length][y.length] / Math.max(x.length, y.length);
}

/**
 * What to draw for a turn: consecutive number fragments ("200-845-" + "6") become one piece.
 * Each piece lists the segment ids it came from.
 */
export function pieces(t: Turn): { text: string; segIds: number[] }[] {
  const out: { text: string; segIds: number[] }[] = [];
  for (const s of t.segs) {
    const last = out[out.length - 1];
    if (last && isNumberFragment(last.text) && isNumberFragment(s.text)) {
      last.text = joinNumberFragments(last.text, s.text);
      last.segIds.push(s.id);
    } else {
      out.push({ text: s.text, segIds: [s.id] });
    }
  }
  return out;
}

/** The whole turn as plain text. */
export const turnText = (t: Turn) =>
  pieces(t)
    .map((p) => p.text)
    .join(' ');

// ---------- The turn builder ----------

export class Turns {
  readonly turns: Turn[] = [];
  private nextTurn = 1;

  add(input: SegIn): AddResult {
    const last = this.turns.at(-1);
    const recent = !!last && input.startMs - last.endMs <= TURN_GAP_MS;

    if (input.filler) return recent ? { kind: 'dropped' } : { kind: 'standalone' };

    // Dictated digits have no language of their own: they belong to whoever was talking.
    const numeric = isNumberFragment(input.text);
    const lang = numeric && recent ? last.lang : input.lang;
    const text = numeric ? input.text.trim() : collapseStutter(input.text).trim();
    const seg: TurnSeg = { id: input.id, startMs: input.startMs, endMs: input.endMs, text };

    if (last && recent && last.lang === lang) {
      const lastSeg = last.segs[last.segs.length - 1];
      last.endMs = Math.max(last.endMs, input.endMs);
      if (isRestart(lastSeg.text, text)) {
        last.segs[last.segs.length - 1] = seg;
        return { kind: 'replace', turn: last, seg, previous: lastSeg };
      }
      last.segs.push(seg);
      return { kind: 'append', turn: last, seg };
    }

    const turn: Turn = { id: this.nextTurn++, lang, startMs: input.startMs, endMs: input.endMs, segs: [seg], repeatOf: null };
    turn.repeatOf = this.findRepeat(turn, text);
    this.turns.push(turn);
    return { kind: 'new', turn, seg };
  }

  /** A new turn that says, nearly word for word, something the same person said a moment ago. */
  private findRepeat(turn: Turn, text: string): number | null {
    if (words(text).length < 5) return null;
    for (const prev of this.turns.slice(-4).reverse()) {
      if (prev.lang !== turn.lang) continue;
      if (prev.segs.some((s) => similarity(s.text, text) >= 0.85)) return prev.id;
    }
    return null;
  }
}
