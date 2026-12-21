// The "Ruta" tab: a map of the call that you follow step by step. It shows where you are, what
// to do and say there, and the branches that can come next. The path you took stays visible
// above, so you can step back. Words come from the knowledge file (see ruta/graph.ts).

import { icon } from './icons.ts';
import { copyText, flashCopied } from './clipboard.ts';
import { noteById, scriptById, type KnowledgePack } from '../knowledge/pack.ts';
import { getProfile, onProfileChange, personalize } from '../profile.ts';
import { HUB, NODES, NODE_BY_ID, NODE_MANUAL, ROOT, type FlowNode } from '../ruta/graph.ts';
import type { Action } from '../coach/types.ts';

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

export interface Ruta {
  setPack(pack: KnowledgePack | null): void;
  /** Nodes to offer as shortcuts (what the coach is hearing about). */
  setSuggested(ids: string[]): void;
  /** Back to the start (a new call). */
  reset(): void;
  goto(id: string): void;
}

export interface RutaDeps {
  insertNote: (text: string) => void;
  /** Opens a manual section (fallback when a screen has no phrases). */
  openManual: (sec: string) => void;
  /** Opens the file chooser to (re)import the knowledge file. */
  importPack: () => void;
  /** Called when the set of suggestions changes (to mark the tab). */
  onSuggestions?: (n: number) => void;
}

const MAX_PAST = 5;

/** How many scripts or notes the route asks for that the knowledge file does not have. */
function missingTexts(pack: KnowledgePack | null): number {
  if (!pack) return 0;
  const scripts = new Set(pack.scripts.map((s) => s.id));
  const notes = new Set(pack.notes.map((n) => n.id));
  const ids = new Set<string>();
  for (const n of NODES) for (const s of n.sections ?? []) for (const a of s.actions) if (a.type !== 'text' && !(a.type === 'script' ? scripts : notes).has(a.id)) ids.add(a.type + a.id);
  return ids.size;
}

export function initRuta(deps: RutaDeps): Ruta {
  const root = document.getElementById('rutaView')!;
  let pack: KnowledgePack | null = null;
  let trail: string[] = [ROOT];
  let suggested: string[] = [];
  /** steps ticked off, per visit: "trailIndex:stepIndex" */
  const ticked = new Set<string>();

  const current = () => trail[trail.length - 1];

  // ---------- Pieces ----------
  function scriptCard(a: Extract<Action, { type: 'script' }>) {
    const s = scriptById(pack, a.id);
    if (!s) return null;
    const text = personalize(s.text, getProfile());
    const card = h('div', `say ${s.lang}`);
    const top = h('div', 'say-h');
    top.append(h('span', 'lang', s.lang === 'en' ? 'EN · decir' : 'ES · decir'));
    if (a.label) top.append(h('small', '', a.label));
    const btn = Object.assign(h('button', 'copy-btn q-copy'), { title: 'Copiar' });
    btn.append(icon('copy'), 'Copiar');
    btn.onclick = async () => {
      if (await copyText(text)) flashCopied(btn, true);
    };
    card.append(top, h('p', '', text), btn);
    return card;
  }

  function noteCard(a: Extract<Action, { type: 'note' }>) {
    const n = noteById(pack, a.id);
    if (!n) return null;
    const text = n.text.replace(/\{(\w+)\}/g, (m, k: string) => a.fill?.[k] ?? m);
    const row = h('div', 'qnote');
    const t = h('div', 'qnote-t');
    t.append(h('strong', '', a.label ?? n.label), h('code', '', text));
    const copy = Object.assign(h('button', 'chip'), { title: 'Copiar' });
    copy.append(icon('copy'), 'Copiar');
    copy.onclick = async () => {
      if (await copyText(text)) flashCopied(copy, true);
    };
    const plus = Object.assign(h('button', 'chip'), { title: 'Insertar en el bloc de notas' });
    plus.append(icon('insert'), 'Insertar');
    plus.onclick = () => deps.insertNote(text);
    row.append(t, copy, plus);
    return row;
  }

  function nodeCard(node: FlowNode, depth: number) {
    const card = h('div', 'flow-card');
    card.append(h('h3', '', node.title));
    if (node.lead) card.append(h('p', 'small muted', node.lead));

    const steps = pack?.flowSteps?.[node.id];
    if (steps?.length) {
      const ol = h('ol', 'flow-steps');
      steps.forEach((s, i) => {
        const key = `${depth}:${node.id}:${i}`;
        const li = h('li', ticked.has(key) ? 'done' : '', s);
        li.onclick = () => {
          if (ticked.has(key)) ticked.delete(key);
          else ticked.add(key);
          li.classList.toggle('done');
        };
        ol.append(li);
      });
      card.append(ol);
    }

    let shown = 0;
    for (const sec of node.sections ?? []) {
      const cards = sec.actions
        .map((a) => (a.type === 'script' ? scriptCard(a) : a.type === 'note' ? noteCard(a) : null))
        .filter((x): x is HTMLDivElement => !!x);
      if (!cards.length) continue;
      shown += cards.length;
      card.append(h('p', 'sugg-h', sec.title), ...cards);
    }
    if ((node.sections?.length ?? 0) && !shown) {
      card.append(h('p', 'small muted', pack ? 'Tu archivo de conocimiento no trae las frases de esta pantalla.' : 'Todavía no hay archivo de conocimiento.'));
      const sec = NODE_MANUAL[node.id];
      if (pack && sec) {
        const b = h('button', 'primary', 'Ver estas frases en el Manual ›');
        b.onclick = () => deps.openManual(sec);
        card.append(b, h('p', 'small muted', ' '));
      }
    }
    return card;
  }

  // ---------- Screen ----------
  function render(scroll = true) {
    root.replaceChildren();

    // Top controls
    const bar = h('div', 'ruta-bar');
    const back = h('button', 'back');
    back.append('←', h('span', '', 'Atrás'));
    back.disabled = trail.length <= 1;
    back.onclick = () => {
      if (trail.length > 1) {
        trail.pop();
        render();
      }
    };
    const home = h('button', 'chip', 'Inicio');
    home.onclick = () => api.reset();
    bar.append(back, home);
    root.append(bar);

    // An outdated or missing knowledge file leaves screens empty: say so, with a way to fix it.
    const missing = missingTexts(pack);
    if (!pack || missing > 0 || !Object.keys(pack.flowSteps ?? {}).length) {
      const warn = h('div', 'ruta-warn');
      warn.append(
        h('p', '', !pack ? 'Falta tu archivo de conocimiento: sin él la Ruta no tiene frases.' : `Tu archivo de conocimiento es de una versión anterior (faltan ${missing} frases de la Ruta). Impórtalo de nuevo para completarlo.`),
      );
      const b = h('button', 'primary', !pack ? 'Importar archivo' : 'Actualizar archivo');
      b.onclick = () => deps.importPack();
      warn.append(b);
      root.append(warn);
    }

    // Suggestions from what the coach hears
    const sug = suggested.filter((id) => id !== current() && NODE_BY_ID.has(id));
    if (sug.length) {
      const box = h('div', 'ruta-sug');
      box.append(h('b', '', 'Sugerido ahora'));
      for (const id of sug) {
        const b = h('button', 'chip', `${NODE_BY_ID.get(id)!.title} ›`);
        b.onclick = () => api.goto(id);
        box.append(b);
      }
      root.append(box);
    }

    // The path: past steps as a vertical map, current step as a card
    const flow = h('div', 'flow');
    const past = trail.slice(0, -1);
    const hidden = Math.max(0, past.length - MAX_PAST);
    if (hidden) flow.append(h('div', 'flow-more', `… ${hidden} pasos antes`));
    past.forEach((id, i) => {
      if (i < hidden) return;
      const step = h('div', 'flow-step past');
      const b = h('button', 'flow-chip', NODE_BY_ID.get(id)?.title ?? id);
      b.title = 'Volver a este paso';
      b.onclick = () => {
        trail = trail.slice(0, i + 1);
        render();
      };
      step.append(h('span', 'flow-dot'), b);
      flow.append(step);
    });
    const node = NODE_BY_ID.get(current())!;
    const cur = h('div', 'flow-step current');
    cur.append(h('span', 'flow-dot'), nodeCard(node, trail.length - 1));
    flow.append(cur);

    // What can come next
    if (node.next.length) {
      const next = h('div', 'flow-step next');
      next.append(h('span', 'flow-dot hollow'));
      const box = h('div', 'flow-next');
      box.append(h('p', 'sugg-h', '¿Qué pasa ahora?'));
      for (const l of node.next) {
        const b = h('button', 'nav-row');
        const main = h('span', 'nav-main');
        main.append(h('strong', '', l.label));
        if (l.hint) main.append(h('small', '', l.hint));
        b.append(main, h('span', 'nav-go', '›'));
        b.onclick = () => api.goto(l.to);
        box.append(b);
      }
      next.append(box);
      flow.append(next);
    }
    root.append(flow);

    // Always available: return to the main branch
    if (current() !== HUB && current() !== ROOT) {
      const ret = h('button', 'ruta-return', '↩ Volver a la llamada');
      ret.onclick = () => api.goto(HUB);
      root.append(ret);
    }
    if (scroll) (root.closest('.panels') as HTMLElement | null)?.scrollTo({ top: 0 });
  }

  const api: Ruta = {
    setPack(p) {
      pack = p;
      render();
    },
    setSuggested(ids) {
      const next = [...new Set(ids)].filter((id) => NODE_BY_ID.has(id));
      if (next.join() === suggested.join()) return;
      suggested = next;
      deps.onSuggestions?.(next.filter((id) => id !== current()).length);
      render(false);
    },
    reset() {
      trail = [ROOT];
      ticked.clear();
      suggested = [];
      deps.onSuggestions?.(0);
      render();
    },
    goto(id) {
      if (!NODE_BY_ID.has(id) || id === current()) return;
      // Going back to a node already on the path folds the path back to it.
      const at = trail.indexOf(id);
      if (at >= 0) trail = trail.slice(0, at + 1);
      else trail.push(id);
      deps.onSuggestions?.(suggested.filter((s) => s !== current()).length);
      render();
    },
  };
  // Phrases carry the interpreter's name and ID: redraw when they change.
  onProfileChange(() => render(false));
  render();
  return api;
}
