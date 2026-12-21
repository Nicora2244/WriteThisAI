// The side column (wide window) / bottom dock (split screen): Notas, Manual, Datos.
// - Notas: a free pad plus one-click notes for the call system (from the knowledge pack).
// - Manual: searchable scripts and manual items (from the knowledge pack).
// - Datos: the key facts and questions heard in the call (filled by main.ts).

import { icon } from './icons.ts';
import { copyText, flashCopied } from './clipboard.ts';
import { sanitizeHtml, htmlToText } from '../knowledge/sanitize.ts';
import { clearPack, savePack } from '../knowledge/store.ts';
import { MAX_PACK_BYTES, validatePack, type KnowledgePack } from '../knowledge/pack.ts';

export type Tab = 'notes' | 'manual' | 'data';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export interface Dock {
  setPack(pack: KnowledgePack | null): void;
  /** Adds a line to the pad and shows it. */
  insertNote(text: string): void;
  notes(): string;
  clearNotes(): void;
  setDataCount(n: number): void;
  show(tab: Tab): void;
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
      // In a wide window one panel is always open; in the dock a second click closes it.
      select(current === tab && !wide.matches ? null : tab);
    }),
  );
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
      const wrap = document.createElement('span');
      wrap.className = 'group tight';
      const main = Object.assign(document.createElement('button'), { className: 'chip', title: n.text });
      main.textContent = n.label;
      main.onclick = async () => {
        if (await copyText(n.text)) flashCopied(main);
      };
      const plus = Object.assign(document.createElement('button'), { className: 'chip', title: 'Insertar en el bloc de notas' });
      plus.append(icon('insert'));
      plus.onclick = () => insert(n.text);
      wrap.append(main, plus);
      box.append(wrap);
    }
  }

  // ---------- Manual ----------
  let query = '';
  let cat = '';
  const MAX_ROWS = 60;

  function renderCats() {
    const box = $('manualCats');
    box.replaceChildren();
    const mk = (id: string, label: string) => {
      const b = Object.assign(document.createElement('button'), { className: 'chip', textContent: label });
      b.setAttribute('aria-pressed', String(cat === id));
      b.onclick = () => {
        cat = id;
        renderCats();
        renderManual();
      };
      box.append(b);
    };
    mk('', 'Todo');
    pack?.sections.forEach((s) => mk(s.id, s.title));
  }

  function sayRow(s: KnowledgePack['scripts'][number]) {
    const row = document.createElement('div');
    row.className = `say ${s.lang}`;
    const p = document.createElement('p');
    p.textContent = s.text;
    if (s.hint || s.title) {
      const sm = document.createElement('small');
      sm.textContent = s.hint ? `${s.title} · ${s.hint}` : s.title;
      p.append(sm);
    }
    const btn = Object.assign(document.createElement('button'), { className: 'copy-btn', title: 'Copiar' });
    btn.append(icon('copy'), 'Copiar');
    btn.onclick = async () => {
      if (await copyText(s.text)) flashCopied(btn, true);
    };
    row.append(Object.assign(document.createElement('span'), { className: 'lang', textContent: s.lang.toUpperCase() }), p, btn);
    return row;
  }

  function itemRow(it: KnowledgePack['manual'][number]) {
    const d = document.createElement('details');
    d.className = 'item';
    const sum = document.createElement('summary');
    sum.textContent = it.title;
    sum.style.cssText = 'cursor:pointer;font-weight:700;font-size:14px';
    const body = Object.assign(document.createElement('div'), { className: 'html' });
    d.append(sum, body);
    // The HTML is sanitized only when the item is opened.
    d.addEventListener('toggle', () => {
      if (d.open && !body.hasChildNodes()) {
        body.append(sanitizeHtml(it.html));
        // Scripts inside manual items come as blockquotes: give each a copy button.
        body.querySelectorAll('blockquote').forEach((q) => {
          const b = Object.assign(document.createElement('button'), { className: 'copy-btn', title: 'Copiar esta frase' });
          b.append(icon('copy'), 'Copiar');
          b.onclick = async () => {
            if (await copyText((q.textContent ?? '').replace(/\s+/g, ' ').trim())) flashCopied(b, true);
          };
          q.append(' ', b);
        });
      }
    });
    return d;
  }

  const textCache = new WeakMap<object, string>();
  const haystack = (o: object, make: () => string) => {
    let t = textCache.get(o);
    if (t === undefined) textCache.set(o, (t = norm(make())));
    return t;
  };

  function renderManual() {
    const list = $('manualList');
    list.replaceChildren();
    if (!pack) return;
    const q = norm(query.trim());
    const sectionTitle = new Map(pack.sections.map((s) => [s.id, s.title]));
    const scripts = pack.scripts.filter(
      (s) => (!cat || s.section === cat) && (!q || haystack(s, () => `${s.title} ${s.text} ${s.hint ?? ''} ${sectionTitle.get(s.section) ?? ''}`).includes(q)),
    );
    const items = pack.manual.filter(
      (m) => (!cat || m.section === cat) && (!q || haystack(m, () => `${m.title} ${m.tags} ${htmlToText(m.html)} ${sectionTitle.get(m.section) ?? ''}`).includes(q)),
    );
    let shown = 0;
    const room = () => shown < MAX_ROWS;
    for (const s of scripts) if (room()) (list.append(sayRow(s)), shown++);
    for (const m of items) if (room()) (list.append(itemRow(m)), shown++);
    const total = scripts.length + items.length;
    if (!total) list.append(Object.assign(document.createElement('p'), { className: 'small muted', textContent: 'No hay resultados. Prueba otra palabra, por ejemplo "hold", "deletrear" o "transferir".' }));
    else if (total > shown) list.append(Object.assign(document.createElement('p'), { className: 'small muted', textContent: `Hay ${total - shown} más: afina la búsqueda.` }));
  }

  $('manualSearch').addEventListener('input', (e) => {
    query = (e.target as HTMLInputElement).value;
    renderManual();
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
        cat = '';
        renderCats();
        renderManual();
      }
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
  };
  api.setPack(null);
  return api;
}
