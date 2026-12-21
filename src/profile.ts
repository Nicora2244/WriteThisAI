// The interpreter's own name and ID: they never change, so they are filled into the scripts
// that ask for them ("My name is ___", "Interpreter ID ___"). Kept only in this browser
// (localStorage), like the colour theme; nothing about the call is ever stored.

export interface Profile {
  name: string;
  id: string;
}

const KEY = 'writethisai.profile';

export function loadProfile(): Profile {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (raw && typeof raw.name === 'string' && typeof raw.id === 'string') return { name: raw.name.slice(0, 80), id: raw.id.slice(0, 40) };
  } catch {
    /* storage unavailable or corrupt */
  }
  return { name: '', id: '' };
}

export function saveProfile(p: Profile) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ name: p.name.trim(), id: p.id.trim() }));
  } catch {
    /* ignore */
  }
}

/** A blank in a script: "[Name]", "[ID #]" or "___", optionally wrapped in <span class="blank">. */
const BLANK = String.raw`(?:<span class="blank">)?(?:\[[^\]<]*\]|_{2,})(?:</span>)?`;

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * Fills the interpreter's name and ID into the blanks that ask for them. Only the exact
 * phrases that mean "the interpreter" are touched ("my name is ___", "interpreter ID ___"),
 * never the blanks for the patient's or provider's names. Works on plain text and on HTML.
 */
export function personalize(text: string, p: Profile, html = false): string {
  const name = p.name.trim();
  const id = p.id.trim();
  const put = (s: string) => (html ? `<b>${escapeHtml(s)}</b>` : s);
  let out = text;
  if (name) out = out.replace(new RegExp(String.raw`((?:my name is|mi nombre es)\s+)` + BLANK, 'gi'), (_m, lead: string) => lead + put(name));
  if (id) {
    out = out
      .replace(new RegExp(String.raw`(interpreter ID is\s+)` + BLANK, 'gi'), (_m, lead: string) => lead + put(id))
      .replace(new RegExp(String.raw`(interpreter\s+)` + BLANK + String.raw`(\s+will sign off)`, 'gi'), (_m, a: string, b: string) => a + put(id) + b)
      .replace(new RegExp(String.raw`(?:<span class="blank">)?\[ID #\](?:</span>)?`, 'g'), put(id));
  }
  return out;
}

let current: Profile | null = null;
/** The saved profile (read once, then kept in memory). */
export function getProfile(): Profile {
  return (current ??= loadProfile());
}
const listeners = new Set<() => void>();
/** Runs `fn` whenever the name or ID changes, so open screens can redraw their phrases. */
export function onProfileChange(fn: () => void) {
  listeners.add(fn);
}
export function setProfile(p: Profile) {
  current = { name: p.name, id: p.id };
  saveProfile(current);
  listeners.forEach((f) => f());
}
export const hasProfile = (p: Profile = getProfile()) => !!(p.name.trim() || p.id.trim());
