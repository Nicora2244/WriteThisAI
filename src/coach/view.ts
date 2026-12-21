// Draws the advisories: one compact row each, expandable, newest first. Texts for scripts and
// Notes come from the knowledge pack; if the pack lacks one, that button is simply not shown.

import { icon } from '../ui/icons.ts';
import { copyText, flashCopied } from '../ui/clipboard.ts';
import { noteById, scriptById, type KnowledgePack } from '../knowledge/pack.ts';
import type { Coach } from './engine.ts';
import { RULE_SECTION } from './sections.ts';
import { getProfile, personalize } from '../profile.ts';
import type { Action, Advisory, AdvisoryKind } from './types.ts';

const KIND: Record<AdvisoryKind, string> = {
  notes: 'Notes',
  help: 'Ayuda',
  term: 'Término',
  safety: 'Seguridad',
  hipaa: 'Privacidad',
  flow: 'Llamada',
};

const mmss = (ms: number) => {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

export interface AvisosDeps {
  host: HTMLElement;
  coach: Coach;
  getPack: () => KnowledgePack | null;
  /** Call clock in ms. */
  now: () => number;
  /** Puts a text in the notes pad. */
  insertNote: (text: string) => void;
  /** Opens a manual section. */
  openManual?: (sec: string) => void;
  /** The list of active advisories changed. */
  onChange?: () => void;
  /** The user opened or closed an advisory (counted, never the text). */
  onUse?: (ruleId: string, what: 'opened' | 'dismissed') => void;
}

interface Resolved {
  label: string;
  text: string;
  /** Notes lines can also be inserted in the pad. */
  insertable: boolean;
}

export function resolveAction(a: Action, pack: KnowledgePack | null): Resolved | null {
  if (a.type === 'text') return { label: a.label, text: a.text, insertable: a.label.toLowerCase().includes('notas') };
  if (a.type === 'script') {
    const s = scriptById(pack, a.id);
    return s ? { label: a.label ?? s.title, text: personalize(s.text, getProfile()), insertable: false } : null;
  }
  const n = noteById(pack, a.id);
  if (!n) return null;
  const text = n.text.replace(/\{(\w+)\}/g, (m, k: string) => a.fill?.[k] ?? m);
  return { label: a.label ?? n.label, text, insertable: true };
}

export function initAvisos(deps: AvisosDeps) {
  const { host, coach } = deps;
  const open = new Set<string>();
  const rows = new Map<string, HTMLElement>();

  function chip(r: Resolved) {
    const wrap = document.createElement('span');
    wrap.className = 'group tight';
    const main = Object.assign(document.createElement('button'), { className: 'chip', title: r.text });
    main.textContent = r.label;
    main.onclick = async (e) => {
      e.stopPropagation();
      if (await copyText(r.text)) flashCopied(main);
    };
    wrap.append(main);
    if (r.insertable) {
      const plus = Object.assign(document.createElement('button'), { className: 'chip', title: 'Insertar en el bloc de notas' });
      plus.append(icon('insert'));
      plus.onclick = (e) => {
        e.stopPropagation();
        deps.insertNote(r.text);
      };
      wrap.append(plus);
    }
    return wrap;
  }

  function build(a: Advisory): HTMLElement {
    const el = document.createElement('article');
    el.className = `aviso ${a.kind} ${a.severity}`;
    el.dataset.id = a.id;
    el.classList.toggle('open', open.has(a.id));

    const row = document.createElement('div');
    row.className = 'aviso-row';
    const kind = Object.assign(document.createElement('span'), { className: 'kind', textContent: KIND[a.kind] });
    const h = Object.assign(document.createElement('h4'), { textContent: a.title });
    const tm = Object.assign(document.createElement('span'), { className: 'tm', textContent: mmss(a.atMs) });
    tm.dataset.role = 'tm';
    const x = Object.assign(document.createElement('button'), { className: 'x', title: 'Cerrar este aviso' });
    x.append(icon('close'));
    x.onclick = (e) => {
      e.stopPropagation();
      coach.dismiss(a.id);
      deps.onUse?.(a.ruleId, 'dismissed');
      open.delete(a.id);
      rows.get(a.id)?.remove();
      rows.delete(a.id);
      deps.onChange?.();
    };
    row.append(kind, h, tm, x);
    let counted = false;
    row.onclick = () => {
      const now = el.classList.toggle('open');
      if (now) {
        open.add(a.id);
        if (!counted) {
          counted = true;
          deps.onUse?.(a.ruleId, 'opened');
        }
      } else open.delete(a.id);
    };

    const more = document.createElement('div');
    more.className = 'more';
    if (a.detail) more.append(Object.assign(document.createElement('p'), { textContent: a.detail }));
    if (a.timer) {
      const track = document.createElement('div');
      track.className = 'track';
      track.append(document.createElement('i'));
      track.dataset.role = 'track';
      more.append(track);
    }
    const acts = document.createElement('div');
    acts.className = 'acts';
    more.append(acts);
    // Buttons are resolved every time the row opens, so a knowledge file imported meanwhile is used.
    const fillActs = () => {
      acts.replaceChildren();
      if (a.timer) {
        const end = Object.assign(document.createElement('button'), { className: 'chip', textContent: 'Terminó el hold' });
        end.onclick = (e) => {
          e.stopPropagation();
          coach.endHold(a.id, deps.now());
          end.remove();
          paintTimers();
        };
        end.dataset.role = 'end';
        if (a.timer.endedAt === undefined) acts.append(end);
      }
      const pack = deps.getPack();
      for (const act of a.actions) {
        const r = resolveAction(act, pack);
        if (r) acts.append(chip(r));
      }
      const sec = RULE_SECTION[a.ruleId];
      if (sec && deps.openManual && pack?.sections.some((s) => s.id === sec)) {
        const go = Object.assign(document.createElement('button'), { className: 'chip', textContent: 'Ver en el manual ›' });
        go.onclick = (e) => {
          e.stopPropagation();
          deps.openManual!(sec);
        };
        acts.append(go);
      }
    };
    fillActs();
    row.addEventListener('click', () => el.classList.contains('open') && fillActs());
    el.append(row, more);
    return el;
  }

  /** Adds new advisories at the top. */
  function add(list: Advisory[]) {
    for (const a of list) {
      const el = build(a);
      rows.set(a.id, el);
      host.prepend(el);
      // Serious ones open by themselves so they are not missed.
      if (a.severity === 'alert') {
        open.add(a.id);
        el.classList.add('open');
      }
    }
    paintTimers();
    if (list.length) deps.onChange?.();
  }

  /** Updates hold timers (call once a second). */
  function paintTimers() {
    const now = deps.now();
    for (const a of coach.list) {
      if (!a.timer) continue;
      const el = rows.get(a.id);
      if (!el) continue;
      const end = a.timer.endedAt ?? now;
      const spent = Math.max(0, end - a.timer.startedAt);
      const over = spent >= a.timer.limitMs;
      const tm = el.querySelector<HTMLElement>('[data-role=tm]')!;
      tm.textContent = a.timer.endedAt !== undefined ? `hold ${mmss(spent)}` : `hold ${mmss(spent)} / ${mmss(a.timer.limitMs)}`;
      el.classList.toggle('alert', over && a.timer.endedAt === undefined);
      const bar = el.querySelector<HTMLElement>('[data-role=track] i');
      if (bar) bar.style.width = `${Math.min(100, (100 * spent) / a.timer.limitMs)}%`;
      if (a.timer.endedAt !== undefined) el.querySelector('[data-role=end]')?.remove();
    }
  }

  function clear() {
    open.clear();
    rows.clear();
    host.replaceChildren();
    deps.onChange?.();
  }

  return { add, paintTimers, clear };
}
