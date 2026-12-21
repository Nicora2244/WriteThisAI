// The Manual tab as a drill-down: groups in the order things happen in a call -> a section ->
// one item. One screen at a time, always with a visible way back, so nothing has to be hunted
// for in a long scrolling list. Searching shows a flat list of results instead.

import { icon } from './icons.ts';
import { copyText, flashCopied } from './clipboard.ts';
import { htmlToText, sanitizeHtml } from '../knowledge/sanitize.ts';
import type { KnowledgePack, PackItem, PackScript } from '../knowledge/pack.ts';
import { getProfile, hasProfile, personalize, setProfile } from '../profile.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Most immediate first, particular cases after. Sections the pack has but this list does not know go last. */
const GROUPS: { title: string; hint: string; ids: string[] }[] = [
  {
    title: 'Lo de cada llamada',
    hint: 'Lo más inmediato',
    ids: ['presentacion', 'cierre', 'ayuda', 'hold', 'audio', 'propio'],
  },
  {
    title: 'Casos particulares',
    hint: 'Cuando se presentan',
    ids: ['dialout', 'transferencias', 'laterales', 'shadowing', 'ingles', 'proveedor', 'notes'],
  },
  {
    title: 'Estudio y referencia',
    hint: 'Para repasar fuera de la llamada',
    ids: ['b-rol', 'b-llamada', 'b-term', 'b-sist', 'b-normas', 'b-examen', 'leyes', 'pendientes'],
  },
];

interface State {
  sec: string | null;
  item: string | null;
  query: string;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

export interface Manual {
  setPack(pack: KnowledgePack | null): void;
  /** Jumps straight to one item. */
  openItem(id: string): void;
  /** Jumps straight to a section. */
  open(sec: string): void;
  /** Sections to show first on the home screen (what the coach is hearing about right now). */
  setSuggested(ids: string[]): void;
  /** Back to the list of groups. */
  home(): void;
  atHome(): boolean;
  /** One step back. Returns false when already at the top (nothing to go back to). */
  back(): boolean;
}

export function initManual(): Manual {
  const view = $('manualView');
  const search = $<HTMLInputElement>('manualSearch');
  let pack: KnowledgePack | null = null;
  let suggested: string[] = [];
  const st: State = { sec: null, item: null, query: '' };
  const hay = new WeakMap<object, string>();
  const haystack = (o: object, make: () => string) => {
    let t = hay.get(o);
    if (t === undefined) hay.set(o, (t = norm(make())));
    return t;
  };

  const scrollTop = () => (view.closest('.panels') as HTMLElement | null)?.scrollTo({ top: 0 });

  // ---------- Pieces ----------
  function sayRow(s: PackScript) {
    const row = h('div', `say ${s.lang}`);
    const top = h('div', 'say-h');
    top.append(h('span', 'lang', s.lang === 'en' ? 'EN · decir' : 'ES · decir'));
    if (s.title) top.append(h('small', '', s.hint ? `${s.title} · ${s.hint}` : s.title));
    const text = personalize(s.text, getProfile());
    const btn = Object.assign(h('button', 'copy-btn q-copy'), { title: 'Copiar' });
    btn.append(icon('copy'), 'Copiar');
    btn.onclick = async () => {
      if (await copyText(text)) flashCopied(btn, true);
    };
    row.append(top, h('p', '', text), btn);
    return row;
  }

  function navRow(title: string, lead: string, count: string, onOpen: () => void) {
    const b = h('button', 'nav-row');
    const main = h('span', 'nav-main');
    main.append(h('strong', '', title));
    if (lead) main.append(h('small', '', lead));
    b.append(main, h('span', 'nav-n', count), h('span', 'nav-go', '›'));
    b.onclick = onOpen;
    return b;
  }

  function head(backLabel: string, title: string, lead?: string) {
    const box = h('div', 'view-head');
    const back = h('button', 'back');
    back.append('←', h('span', '', backLabel));
    back.onclick = () => api.back();
    box.append(back);
    box.append(h('h3', '', title));
    if (lead) box.append(h('p', 'small muted', lead));
    return box;
  }

  const sectionOf = (id: string) => pack?.sections.find((s) => s.id === id);
  const itemsOf = (sec: string) => pack?.manual.filter((m) => m.section === sec) ?? [];
  const scriptsOf = (sec: string) => pack?.scripts.filter((s) => s.section === sec) ?? [];

  // ---------- Screens ----------
  // The interpreter's own name and ID, filled into the scripts that ask for them.
  let editingProfile = false;
  function profileCard() {
    const p = getProfile();
    const box = h('section', 'me');
    if (hasProfile(p) && !editingProfile) {
      const line = h('div', 'me-line');
      line.append(h('b', '', 'Mis datos'), h('span', '', [p.name, p.id && `ID ${p.id}`].filter(Boolean).join(' · ')));
      const edit = h('button', 'chip', 'Editar');
      edit.onclick = () => {
        editingProfile = true;
        render();
      };
      line.append(edit);
      box.append(line);
      return box;
    }
    box.append(h('b', 'me-h', 'Mis datos'), h('p', 'small muted', 'Se escriben solos en las frases que piden tu nombre y tu ID. Se guardan solo en este navegador.'));
    const grid = h('div', 'me-grid');
    const field = (label: string, key: 'name' | 'id', ph: string) => {
      const l = h('label', '', label);
      const i = Object.assign(h('input'), { type: 'text', placeholder: ph, value: p[key], autocomplete: 'off', spellcheck: false, maxLength: key === 'name' ? 80 : 40 });
      i.addEventListener('input', () => setProfile({ ...getProfile(), [key]: i.value }));
      l.append(i);
      return l;
    };
    grid.append(field('Mi nombre', 'name', 'Como te presentas'), field('Mi ID de intérprete', 'id', 'Ej. 12345'));
    const done = h('button', 'chip', 'Listo');
    done.onclick = () => {
      editingProfile = false;
      render();
    };
    box.append(grid, done);
    return box;
  }

  function renderHome() {
    if (!pack) return;
    view.append(profileCard());
    const sug = suggested.map(sectionOf).filter((s): s is NonNullable<typeof s> => !!s);
    if (sug.length) {
      const box = h('section', 'nav-group suggested');
      const gh = h('div', 'nav-group-h');
      gh.append(h('b', '', 'Sugerido ahora'), h('span', '', 'Según lo que se está hablando'));
      box.append(gh);
      for (const s of sug) box.append(navRow(s.title, s.lead ?? '', '', () => open(s.id)));
      view.append(box);
    }
    const known = new Set(GROUPS.flatMap((g) => g.ids));
    const groups = GROUPS.map((g) => ({ ...g }));
    const rest = pack.sections.filter((s) => !known.has(s.id)).map((s) => s.id);
    if (rest.length) groups.push({ title: 'Más material', hint: '', ids: rest });
    for (const g of groups) {
      const secs = g.ids.map(sectionOf).filter((s): s is NonNullable<typeof s> => !!s);
      if (!secs.length) continue;
      const box = h('section', 'nav-group');
      const gh = h('div', 'nav-group-h');
      gh.append(h('b', '', g.title));
      if (g.hint) gh.append(h('span', '', g.hint));
      box.append(gh);
      for (const s of secs) {
        const n = scriptsOf(s.id).length + itemsOf(s.id).length;
        box.append(navRow(s.title, s.lead ?? '', String(n), () => open(s.id)));
      }
      view.append(box);
    }
  }

  function renderSection(secId: string) {
    const sec = sectionOf(secId);
    if (!sec) return;
    view.append(head('Manual', sec.title, sec.lead));
    const scripts = scriptsOf(secId);
    if (scripts.length) {
      view.append(h('p', 'sugg-h', 'Frases listas para copiar'));
      scripts.forEach((s) => view.append(sayRow(s)));
    }
    const items = itemsOf(secId);
    if (items.length) {
      view.append(h('p', 'sugg-h', scripts.length ? 'Más en esta sección' : 'En esta sección'));
      items.forEach((it) => view.append(navRow(it.title, '', '', () => openItem(it.id))));
    }
  }

  function renderItem(it: PackItem) {
    const secTitle = sectionOf(it.section)?.title ?? 'Manual';
    view.append(head(st.query ? 'Resultados' : secTitle, it.title, st.query ? secTitle : undefined));
    // Each sub-heading starts its own card, so the parts of a topic are clearly separate.
    const body = h('div', 'html reader');
    let cur: HTMLElement | null = null;
    for (const node of [...sanitizeHtml(personalize(it.html, getProfile(), true)).childNodes]) {
      if (!cur && node.nodeType === 3 && !(node.textContent ?? '').trim()) continue;
      if (!cur || (node instanceof Element && node.tagName === 'H4')) {
        cur = h('section', 'block');
        body.append(cur);
      }
      cur.append(node);
    }
    // Scripts inside manual items come as blockquotes: give each a copy button.
    body.querySelectorAll('blockquote').forEach((q) => {
      const b = Object.assign(h('button', 'copy-btn q-copy'), { title: 'Copiar esta frase' });
      b.append(icon('copy'), 'Copiar');
      const phrase = (q.textContent ?? '').replace(/\s+/g, ' ').trim();
      b.onclick = async () => {
        if (await copyText(phrase)) flashCopied(b, true);
      };
      q.append(b);
    });
    view.append(body);
    if (it.src) view.append(h('p', 'small muted', `Fuente: ${it.src}`));
  }

  function renderResults() {
    if (!pack) return;
    const q = norm(st.query.trim());
    const title = new Map(pack.sections.map((s) => [s.id, s.title]));
    const scripts = pack.scripts.filter((s) => haystack(s, () => `${s.title} ${s.text} ${s.hint ?? ''} ${title.get(s.section) ?? ''}`).includes(q));
    const items = pack.manual.filter((m) => haystack(m, () => `${m.title} ${m.tags} ${htmlToText(m.html)} ${title.get(m.section) ?? ''}`).includes(q));
    const MAX = 40;
    const total = scripts.length + items.length;
    view.append(h('p', 'sugg-h', total ? `${total} resultado${total === 1 ? '' : 's'}` : 'Sin resultados'));
    if (!total) {
      view.append(h('p', 'small muted', 'Prueba otra palabra, por ejemplo "hold", "deletrear" o "transferir".'));
      return;
    }
    let shown = 0;
    for (const s of scripts) if (shown < MAX) (view.append(sayRow(s)), shown++);
    for (const m of items) if (shown < MAX) (view.append(navRow(m.title, title.get(m.section) ?? '', '', () => openItem(m.id))), shown++);
    if (total > shown) view.append(h('p', 'small muted', `Hay ${total - shown} más: afina la búsqueda.`));
  }

  function render() {
    view.replaceChildren();
    if (!pack) return;
    const it = st.item ? pack.manual.find((m) => m.id === st.item) : null;
    if (it) renderItem(it);
    else if (st.query.trim()) renderResults();
    else if (st.sec) renderSection(st.sec);
    else renderHome();
    scrollTop();
  }

  function open(sec: string) {
    st.sec = sec;
    st.item = null;
    render();
  }
  function openItem(id: string) {
    st.item = id;
    render();
  }

  search.addEventListener('input', () => {
    st.query = search.value;
    st.item = null;
    render();
  });

  const api: Manual = {
    setPack(p) {
      pack = p;
      st.sec = st.item = null;
      st.query = '';
      search.value = '';
      render();
    },
    setSuggested(ids) {
      if (ids.join() === suggested.join()) return;
      suggested = ids;
      if (api.atHome()) render();
    },
    openItem(id) {
      const it = pack?.manual.find((x) => x.id === id);
      if (!it) return;
      st.query = '';
      search.value = '';
      st.sec = it.section;
      openItem(id);
    },
    open(sec) {
      st.query = '';
      search.value = '';
      open(sec);
    },
    home() {
      st.sec = st.item = null;
      st.query = '';
      search.value = '';
      render();
    },
    atHome: () => !st.sec && !st.item && !st.query.trim(),
    back() {
      if (st.item) {
        st.item = null;
      } else if (st.query.trim()) {
        st.query = '';
        search.value = '';
      } else if (st.sec) {
        st.sec = null;
      } else return false;
      render();
      return true;
    },
  };
  return api;
}
