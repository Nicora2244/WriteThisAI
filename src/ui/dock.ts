// The side column (wide window) / bottom dock (split screen): Notas, Manual, Datos.
// - Notas: a free pad plus one-click notes for the call system (from the knowledge pack).
// - Manual: searchable scripts and manual items (from the knowledge pack).
// - Datos: the key facts and questions heard in the call (filled by main.ts).

import { icon } from './icons.ts';
import { copyText, flashCopied } from './clipboard.ts';
import { initManual } from './manual.ts';
import { initRuta } from './ruta.ts';
import { clearPack, savePack } from '../knowledge/store.ts';
import { MAX_PACK_BYTES, validatePack, type KnowledgePack } from '../knowledge/pack.ts';

export type Tab = 'notes' | 'ruta' | 'manual' | 'data' | 'improve';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface Dock {
  setPack(pack: KnowledgePack | null): void;
  /** Adds a line to the pad and shows it. */
  insertNote(text: string): void;
  notes(): string;
  clearNotes(): void;
  setDataCount(n: number): void;
  show(tab: Tab): void;
  /** Route nodes to offer as shortcuts. */
  setRutaSuggested(ids: string[]): void;
  /** Moves the route to a node. */
  rutaGoto(id: string): void;
  /** Starts the route again (new call). */
  rutaReset(): void;
  /** Sections the manual shows first on its home screen. */
  setSuggested(ids: string[]): void;
  /** Opens the Manual tab on a section (id from the knowledge file). */
  showManual(sec: string): void;
  /** Opens the Manual tab on one item. */
  showManualItem(id: string): void;
}

export function initDock(onPackChange: (pack: KnowledgePack | null) => void = () => {}): Dock {
  const side = $('side');
  const tabs = [...side.querySelectorAll<HTMLElement>('.tab')];
  const panels = [...side.querySelectorAll<HTMLElement>('.panel')];
  const wide = window.matchMedia('(min-width: 900px)');
  const pad = $<HTMLTextAreaElement>('pad');

  // ---------- Tabs ----------
  let current: Tab | null = null;
  function select(tab: Tab | null) {
    current = tab;
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
    panels.forEach((p) => (p.hidden = p.dataset.panel !== tab));
    side.classList.toggle('closed', tab === null);
  }
  tabs.forEach((t) =>
    t.addEventListener('click', () => {
      const tab = t.dataset.tab as Tab;
      // Inside a manual section the tab is a shortcut back to the start.
      if (tab === 'manual' && current === 'manual' && !manual.atHome()) return manual.home();
      // In a wide window one panel is always open; in the dock a second click closes it.
      select(current === tab && !wide.matches ? null : tab);
    }),
  );

  // Wider column (or taller dock) for comfortable reading.
  const grow = $('sideGrow');
  grow.onclick = () => {
    const on = side.classList.toggle('expanded');
    grow.setAttribute('aria-pressed', String(on));
    grow.title = on ? 'Reducir esta columna' : 'Ampliar esta columna';
    if (!wide.matches) applyDockH(on ? window.innerHeight * 0.8 : savedH);
  };

  // ---------- Dock height: drag the line above it (split screen) ----------
  const handle = $('sideResize');
  const DOCK_KEY = 'writethisai.dockH';
  const MIN_H = 52;
  const clampH = (px: number) => Math.max(MIN_H, Math.min(px, window.innerHeight - 170));
  let savedH: number | null = null;
  try {
    const v = Number(localStorage.getItem(DOCK_KEY));
    if (v > 0) savedH = v;
  } catch {
    /* storage unavailable */
  }
  function applyDockH(px: number | null) {
    if (px === null || wide.matches) {
      side.style.height = '';
      side.classList.remove('sized');
      return;
    }
    side.style.height = clampH(px) + 'px';
    side.classList.add('sized');
  }
  function keepH(px: number | null) {
    savedH = px;
    try {
      if (px === null) localStorage.removeItem(DOCK_KEY);
      else localStorage.setItem(DOCK_KEY, String(Math.round(px)));
    } catch {
      /* ignore */
    }
  }
  applyDockH(savedH);
  handle.addEventListener('pointerdown', (e) => {
    if (wide.matches) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    if (current === null) select('notes');
    const startY = e.clientY;
    const startH = side.getBoundingClientRect().height;
    side.classList.add('dragging');
    const move = (ev: PointerEvent) => applyDockH(startH + (startY - ev.clientY));
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      side.classList.remove('dragging');
      keepH(side.getBoundingClientRect().height);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
  // Double click puts it back to the default height; arrow keys nudge it.
  handle.addEventListener('dblclick', () => {
    applyDockH(null);
    keepH(null);
  });
  handle.addEventListener('keydown', (e) => {
    if (wide.matches || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const h = side.getBoundingClientRect().height + (e.key === 'ArrowUp' ? 28 : -28);
    applyDockH(h);
    keepH(side.getBoundingClientRect().height);
  });
  wide.addEventListener('change', () => applyDockH(savedH));
  window.addEventListener('resize', () => side.classList.contains('sized') && applyDockH(side.getBoundingClientRect().height));
  // Esc steps back inside the manual.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && current === 'manual' && !(e.target instanceof HTMLInputElement && e.target.value)) {
      if (manual.back()) e.preventDefault();
    }
  });
  const syncWidth = () => {
    if (wide.matches && current === null) select('notes');
  };
  wide.addEventListener('change', syncWidth);
  syncWidth();

  // ---------- Notes ----------
  const insert = (text: string) => {
    pad.value = (pad.value && !pad.value.endsWith('\n') ? pad.value + '\n' : pad.value) + text;
    pad.scrollTop = pad.scrollHeight;
  };
  $('padCopy').onclick = async () => {
    if (await copyText(pad.value)) flashCopied($('padCopy'), true);
  };
  $('padClear').onclick = () => (pad.value = '');

  let pack: KnowledgePack | null = null;

  function renderQuickNotes() {
    const box = $('quickNotes');
    box.replaceChildren();
    if (!pack?.notes.length) {
      box.append(Object.assign(document.createElement('span'), { className: 'small muted', textContent: 'Aparecen cuando importas tu archivo de conocimiento.' }));
      return;
    }
    for (const n of pack.notes) {
      const row = document.createElement('div');
      row.className = 'qnote';
      const txt = document.createElement('div');
      txt.className = 'qnote-t';
      txt.append(Object.assign(document.createElement('strong'), { textContent: n.label }), Object.assign(document.createElement('code'), { textContent: n.text }));
      const copy = Object.assign(document.createElement('button'), { className: 'chip', title: 'Copiar' });
      copy.append(icon('copy'), 'Copiar');
      copy.onclick = async () => {
        if (await copyText(n.text)) flashCopied(copy, true);
      };
      const plus = Object.assign(document.createElement('button'), { className: 'chip', title: 'Insertar en el bloc de notas' });
      plus.append(icon('insert'), 'Insertar');
      plus.onclick = () => insert(n.text);
      row.append(txt, copy, plus);
      box.append(row);
    }
  }

  // ---------- Manual (drill-down, see manual.ts) ----------
  const manual = initManual();
  const rutaTab = tabs.find((t) => t.dataset.tab === 'ruta');
  const ruta = initRuta({
    insertNote: (t) => insert(t),
    importPack: () => $<HTMLInputElement>('packFile').click(),
    openManual: (sec) => {
      select('manual');
      manual.open(sec);
    },
    onSuggestions: (n) => rutaTab?.classList.toggle('has-sug', n > 0),
  });

  // ---------- Importing the pack ----------
  function packMessage(text: string, isError = false) {
    let el = document.getElementById('packMsg');
    if (!el) {
      el = Object.assign(document.createElement('p'), { id: 'packMsg', className: 'small' });
      $('packBox').append(el);
    }
    el.textContent = text;
    el.style.color = isError ? 'var(--danger)' : 'var(--es)';
  }

  $<HTMLInputElement>('packFile').addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_PACK_BYTES) throw new Error('El archivo es demasiado grande para ser un archivo de conocimiento.');
      const next = validatePack(JSON.parse(await file.text()));
      const stored = await savePack(next);
      api.setPack(next);
      onPackChange(next);
      packMessage(stored ? 'Archivo importado y guardado en este navegador.' : 'Archivo cargado, pero este navegador no lo guardará: tendrás que importarlo otra vez.', !stored);
    } catch (err) {
      packMessage(err instanceof SyntaxError ? 'El archivo no es un JSON válido.' : err instanceof Error ? err.message : String(err), true);
    }
  });

  $('packRemove').onclick = async () => {
    await clearPack();
    api.setPack(null);
    onPackChange(null);
  };

  const api: Dock = {
    setPack(p) {
      pack = p;
      $('packBox').hidden = !!p;
      $('manualBox').hidden = !p;
      if (p) {
        $('packInfo').textContent = `${p.name} · ${p.scripts.length} frases, ${p.manual.length} apartados, ${p.glossary.length} términos, ${p.acronyms.length} siglas.`;
      }
      manual.setPack(p);
      ruta.setPack(p);
      renderQuickNotes();
    },
    insertNote(text) {
      insert(text);
      select('notes');
      pad.focus();
    },
    notes: () => pad.value,
    clearNotes: () => (pad.value = ''),
    setDataCount(n) {
      const el = $('dataCount');
      el.textContent = String(n);
      el.hidden = n === 0;
    },
    show: (tab) => select(tab),
    setSuggested: (ids) => manual.setSuggested(ids),
    setRutaSuggested: (ids) => ruta.setSuggested(ids),
    rutaReset: () => ruta.reset(),
    rutaGoto: (id) => ruta.goto(id),
    showManualItem(id) {
      select('manual');
      manual.openItem(id);
    },
    showManual(sec) {
      select('manual');
      manual.open(sec);
    },
  };
  api.setPack(null);
  return api;
}
