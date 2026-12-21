// The "Mejoras" tab: where the user tells the app what is missing or failed, corrects words,
// and sees what the app has learned (only counts). See learn/store.ts for what is kept.

import { copyText, flashCopied } from './clipboard.ts';
import { PROTECTED_RULES } from '../coach/engine.ts';
import { buildReport, type NoteKind } from '../learn/store.ts';
import type { Learner } from '../learn/learner.ts';

const RULE_LABEL: Record<string, string> = {
  hold: 'Hold',
  'transfer-gender': 'Piden otro intérprete',
  'transfer-language': 'Idioma equivocado',
  'no-interpret': 'Te piden no interpretar',
  'side-conversation': 'Conversación lateral',
  shadowing: 'Shadowing',
  'dial-out': 'Dial-out',
  'spell-name': 'Deletrear apellido',
  'spell-med': 'Deletrear medicamento',
  'long-speech': 'Frases largas',
  overlap: 'Hablan encima',
  audio: 'Audio difícil',
  closing: 'Cierre',
  'long-call': 'Llamada larga',
  allergy: 'Alergia mencionada',
  'allergy-conflict': 'Alergia y fármaco',
  violence: 'Tema grave',
  'other-patient': 'Otro paciente',
  'addressed-to-interpreter': 'Te hablan a ti',
  'sight-translation': 'Traducir documento',
  'consent-witness': 'Formulario o firma',
  emergency: 'Emergencia',
  child: 'Menor de 7 años',
};

const KINDS: { id: NoteKind; label: string; ph: string }[] = [
  { id: 'falta', label: 'Falta algo', ph: 'Ej.: falta un aviso para cuando piden un testigo.' },
  { id: 'fallo', label: 'Algo falló', ph: 'Ej.: no detectó que pidieron otro intérprete.' },
  { id: 'idea', label: 'Idea', ph: 'Ej.: un botón para marcar el momento del hold.' },
];

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

export function initImprove(learner: Learner) {
  const root = document.getElementById('improveView')!;
  let kind: NoteKind = 'falta';

  // ---------- Intro ----------
  const intro = h('p', 'small muted', 'La app no guarda lo que se dice en las llamadas. Solo cuenta cosas (frases dudosas, avisos que abres o cierras, términos del glosario) y guarda lo que tú escribes aquí.');

  // ---------- Notes ----------
  const noteBox = h('section', 'imp-block');
  noteBox.append(h('h4', '', 'Dime qué falta o qué falló'));
  const kinds = h('div', 'imp-kinds');
  const area = Object.assign(h('textarea', 'pad'), { rows: 3, maxLength: 600 }) as HTMLTextAreaElement;
  const kindBtns = KINDS.map((k) => {
    const b = h('button', 'chip', k.label);
    b.onclick = () => {
      kind = k.id;
      area.placeholder = k.ph;
      kindBtns.forEach((x, i) => x.setAttribute('aria-pressed', String(KINDS[i].id === kind)));
    };
    kinds.append(b);
    return b;
  });
  kindBtns[0].click();
  const save = h('button', 'primary', 'Guardar nota');
  save.onclick = () => {
    if (learner.addNote(kind, area.value)) {
      area.value = '';
      flashCopied(save, false);
    }
  };
  noteBox.append(kinds, area, h('p', 'small muted', 'No escribas nombres ni datos de pacientes.'), save);
  const notesList = h('div', 'imp-list');
  noteBox.append(notesList);

  // ---------- Word corrections ----------
  const fixBox = h('section', 'imp-block');
  fixBox.append(h('h4', '', 'Corregir una palabra'));
  fixBox.append(h('p', 'small muted', 'Si la app escribe mal una palabra siempre igual, dime cómo debería salir. Desde ese momento la cambia sola.'));
  const row = h('div', 'imp-fix');
  const from = Object.assign(h('input'), { type: 'text', placeholder: 'La app escribió…', maxLength: 40, autocomplete: 'off', spellcheck: false });
  const to = Object.assign(h('input'), { type: 'text', placeholder: 'Debía decir…', maxLength: 40, autocomplete: 'off', spellcheck: false });
  const lang = h('select');
  lang.append(Object.assign(h('option'), { value: 'es', textContent: 'Español' }), Object.assign(h('option'), { value: 'en', textContent: 'Inglés' }));
  const add = h('button', 'chip', 'Agregar');
  add.onclick = () => {
    if (learner.addFix(from.value, to.value, lang.value as 'en' | 'es')) from.value = to.value = '';
  };
  row.append(from, to, lang, add);
  fixBox.append(row);
  const fixList = h('div', 'imp-list');
  fixBox.append(fixList);

  // ---------- What it learned ----------
  const statsBox = h('section', 'imp-block');
  const statsBody = h('div');
  statsBox.append(h('h4', '', 'Lo que ha aprendido'), statsBody);

  // ---------- Actions ----------
  const actBox = h('section', 'imp-block');
  const copy = h('button', 'chip', 'Copiar informe para Claude');
  copy.onclick = async () => {
    if (await copyText(buildReport(learner.store))) flashCopied(copy, true);
  };
  const wipe = h('button', 'chip danger', 'Borrar todo lo aprendido');
  let armed = 0;
  wipe.onclick = () => {
    if (!armed) {
      wipe.textContent = '¿Seguro? Otro clic';
      armed = window.setTimeout(() => {
        armed = 0;
        wipe.textContent = 'Borrar todo lo aprendido';
      }, 3000);
      return;
    }
    clearTimeout(armed);
    armed = 0;
    wipe.textContent = 'Borrar todo lo aprendido';
    learner.wipe();
  };
  actBox.append(h('p', 'small muted', 'El informe tiene solo conteos y tus notas: pégalo en una conversación con Claude para que ajuste la app.'), h('div', 'sugg'));
  actBox.lastElementChild!.append(copy, wipe);

  root.append(intro, noteBox, fixBox, statsBox, actBox);

  // ---------- Lists ----------
  function renderNotes() {
    notesList.replaceChildren();
    const notes = [...learner.store.notes].sort((a, b) => Number(a.done) - Number(b.done));
    if (!notes.length) return;
    for (const n of notes) {
      const r = h('div', `imp-item${n.done ? ' done' : ''}`);
      const k = KINDS.find((x) => x.id === n.kind)!;
      const t = h('div', 'imp-t');
      t.append(h('span', `imp-kind ${n.kind}`, k.label), h('p', '', n.text), h('small', 'muted', n.at));
      const ok = h('button', 'chip', n.done ? 'Reabrir' : 'Hecho');
      ok.onclick = () => learner.toggleNote(n.id);
      const del = h('button', 'chip', 'Quitar');
      del.onclick = () => learner.removeNote(n.id);
      r.append(t, ok, del);
      notesList.append(r);
    }
  }

  function renderFixes() {
    fixList.replaceChildren();
    for (const f of learner.fixes) {
      const r = h('div', 'imp-item');
      const t = h('div', 'imp-t');
      t.append(h('p', '', `${f.lang === 'es' ? 'ES' : 'EN'} · “${f.from}” → “${f.to}”`));
      const del = h('button', 'chip', 'Quitar');
      del.onclick = () => learner.removeFix(f.from, f.lang);
      r.append(t, del);
      fixList.append(r);
    }
  }

  function renderStats() {
    const s = learner.store;
    statsBody.replaceChildren();
    if (!s.sessions.length && !Object.keys(s.rules).length) {
      statsBody.append(h('p', 'small muted', 'Todavía no hay datos. Se llenan solos al terminar cada captura.'));
      return;
    }
    if (s.sessions.length) {
      const last = s.sessions[s.sessions.length - 1];
      const tiles = h('div', 'imp-tiles');
      for (const [label, value] of [['Min · última sesión', String(last.minutes)], ['Frases', String(last.segs)], ['Dudosas', `${last.doubtfulPct} %`]]) {
        const t = h('div', 'imp-tile');
        t.append(h('small', '', label), h('b', '', value));
        tiles.append(t);
      }
      statsBody.append(tiles);
      statsBody.append(h('p', 'sugg-h', 'Últimas sesiones'));
      const t = h('table', 'imp-table');
      t.innerHTML = '<thead><tr><th>Día</th><th>Min</th><th>Frases</th><th>Dudosas</th></tr></thead>';
      const tb = h('tbody');
      for (const x of s.sessions.slice(-5).reverse()) {
        const tr = h('tr');
        for (const c of [x.day, String(x.minutes), String(x.segs), `${x.doubtfulPct} %`]) tr.append(h('td', '', c));
        tb.append(tr);
      }
      t.append(tb);
      statsBody.append(t);
    }
    const ids = Object.keys(s.rules).sort((a, b) => s.rules[b].fired - s.rules[a].fired);
    if (ids.length) {
      statsBody.append(h('p', 'sugg-h', 'Avisos: mostrados · abiertos · cerrados sin abrir'));
      for (const id of ids) {
        const r = s.rules[id];
        const line = h('div', 'imp-item');
        const t = h('div', 'imp-t');
        t.append(h('p', '', RULE_LABEL[id] ?? id), h('small', 'muted', `${r.fired} · ${r.opened} · ${r.dismissed}`));
        line.append(t);
        if (PROTECTED_RULES.has(id)) line.append(h('small', 'muted', 'siempre activo'));
        else {
          const muted = s.muted.includes(id);
          const b = h('button', 'chip', muted ? 'Reactivar' : 'Silenciar');
          b.onclick = () => learner.toggleMute(id);
          line.append(b);
        }
        statsBody.append(line);
      }
    }
    const top = Object.entries(s.terms).sort((a, b) => b[1] - a[1]).slice(0, 12);
    if (top.length) {
      statsBody.append(h('p', 'sugg-h', 'Términos del glosario que más salieron'));
      const box = h('div', 'sugg');
      for (const [term, n] of top) box.append(h('span', 'chip', `${term} · ${n}`));
      statsBody.append(box);
    }
  }

  function renderAll() {
    renderNotes();
    renderFixes();
    renderStats();
  }
  learner.onChange(renderAll);
  renderAll();
}
