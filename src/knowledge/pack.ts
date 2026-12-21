// The "knowledge pack": the user's own job material (scripts, glossary, manual).
// It lives in a file the user imports into this browser. It is never part of the public
// repository or the published page, because the source material (EQUITI protocols, a
// LanguageLine-confidential acronym list) is not ours to publish.

export type PackLang = 'en' | 'es';

export interface PackScript {
  id: string;
  /** Id of a manual section: scripts and manual items are filtered together. */
  section: string;
  title: string;
  lang: PackLang;
  text: string;
  hint?: string;
}
export interface PackNote {
  id: string;
  label: string;
  /** Exactly what goes in the Notes field of the call system. */
  text: string;
}
export interface PackTerm {
  en: string;
  es: string;
  /** Body system code from the study glossary (C, E, M, S, G). */
  sys?: string;
}
export interface PackAcronym {
  abbr: string;
  en: string;
  es: string;
}
export interface PackSection {
  id: string;
  title: string;
  lead?: string;
}
export interface PackItem {
  id: string;
  section: string;
  title: string;
  tags: string;
  src?: string;
  /** Limited HTML (see sanitize.ts). */
  html: string;
}

export interface KnowledgePack {
  format: 'writethisai-knowledge';
  version: 1;
  name: string;
  builtAt: string;
  scripts: PackScript[];
  notes: PackNote[];
  glossary: PackTerm[];
  acronyms: PackAcronym[];
  sections: PackSection[];
  manual: PackItem[];
  /** Step lists of the call route, by node id (protocol details live here, not in the code). */
  flowSteps?: Record<string, string[]>;
}

export const PACK_FORMAT = 'writethisai-knowledge';
export const MAX_PACK_BYTES = 12 * 1024 * 1024;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown) => typeof x === 'string';

function list<T>(x: unknown, what: string, ok: (o: Record<string, unknown>) => boolean): T[] {
  if (x === undefined) return [];
  if (!Array.isArray(x)) throw new Error(`"${what}" debe ser una lista.`);
  x.forEach((o, i) => {
    if (!isObj(o) || !ok(o)) throw new Error(`"${what}" tiene un elemento mal formado (posición ${i + 1}).`);
  });
  return x as T[];
}

function steps(x: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!isObj(x)) return out;
  for (const [k, v] of Object.entries(x)) if (Array.isArray(v)) out[k] = v.filter(str) as string[];
  return out;
}

/** Checks the shape of an imported file. Throws an Error with a message meant for the user. */
export function validatePack(x: unknown): KnowledgePack {
  if (!isObj(x) || x.format !== PACK_FORMAT) throw new Error('Este archivo no es un archivo de conocimiento de WriteThisAI.');
  if (x.version !== 1) throw new Error('La versión de este archivo no es compatible con esta página.');
  const lang = (v: unknown) => v === 'en' || v === 'es';
  return {
    format: PACK_FORMAT,
    version: 1,
    name: str(x.name) ? (x.name as string) : 'Conocimiento',
    builtAt: str(x.builtAt) ? (x.builtAt as string) : '',
    scripts: list<PackScript>(x.scripts, 'scripts', (o) => str(o.id) && str(o.section) && str(o.title) && lang(o.lang) && str(o.text)),
    notes: list<PackNote>(x.notes, 'notes', (o) => str(o.id) && str(o.label) && str(o.text)),
    glossary: list<PackTerm>(x.glossary, 'glossary', (o) => str(o.en) && str(o.es)),
    acronyms: list<PackAcronym>(x.acronyms, 'acronyms', (o) => str(o.abbr) && str(o.en) && str(o.es)),
    sections: list<PackSection>(x.sections, 'sections', (o) => str(o.id) && str(o.title)),
    flowSteps: steps(x.flowSteps),
    manual: list<PackItem>(x.manual, 'manual', (o) => str(o.id) && str(o.section) && str(o.title) && str(o.tags) && str(o.html)),
  };
}

/** Finds a script by id (undefined if the pack does not have it). */
export const scriptById = (pack: KnowledgePack | null, id: string) => pack?.scripts.find((s) => s.id === id);
export const noteById = (pack: KnowledgePack | null, id: string) => pack?.notes.find((n) => n.id === id);
