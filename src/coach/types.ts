// Shared types for the coach: the part of the app that listens to the conversation and
// suggests what to write in Notes, what to say, and what to watch out for.
//
// Detection logic is generic and lives in this repository. The *texts* (scripts and the exact
// Notes lines of the call system) come from the user's knowledge pack, so an action only names
// them by id and the pack resolves it when it is drawn.

export type Lang = 'en' | 'es';

/** notes: for the Notes field · help: when to ask for help · term: terminology · safety/hipaa: care and privacy · flow: how the call runs */
export type AdvisoryKind = 'notes' | 'help' | 'term' | 'safety' | 'hipaa' | 'flow';
export type Severity = 'info' | 'warn' | 'alert';

export type Action =
  /** A script from the pack (by id). */
  | { type: 'script'; id: string; label?: string }
  /** A Notes line from the pack (by id); `{key}` placeholders are filled from `fill`. */
  | { type: 'note'; id: string; label?: string; fill?: Record<string, string> }
  /** A text written in code (generic, not taken from the job material). */
  | { type: 'text'; label: string; text: string; lang?: Lang };

export interface Advisory {
  id: string;
  ruleId: string;
  kind: AdvisoryKind;
  severity: Severity;
  title: string;
  /** Explanation shown when the row is expanded. */
  detail?: string;
  /** The words from the call that triggered it. */
  trigger?: string;
  /** Call clock when it appeared (ms). */
  atMs: number;
  actions: Action[];
  /** A count-up timer with a limit (hold). */
  timer?: { startedAt: number; limitMs: number; endedAt?: number };
  /** The user closed it. */
  dismissed?: boolean;
}

export interface SegmentInput {
  text: string;
  lang: Lang;
  turnId: number;
  /** Audio position (ms) where the segment ended. */
  endMs: number;
  startMs: number;
  /** How long the current turn has lasted (ms). */
  turnMs: number;
  lowConfidence: boolean;
  looped: boolean;
}

/** What a rule returns when it matches. The engine adds ids, time and de-duplication. */
export interface Hit {
  ruleId: string;
  kind: AdvisoryKind;
  severity: Severity;
  title: string;
  detail?: string;
  trigger?: string;
  actions: Action[];
  /** Same key = same situation: shown once per call (or per cooldown). */
  key?: string;
  /** Minimum time before the same rule+key can fire again (ms). Default: once per call. */
  cooldownMs?: number;
}
