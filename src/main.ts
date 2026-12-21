import { AudioCapture, type SourceKind } from './audio/capture.ts';
import { Segmenter } from './core/segmenter.ts';
import { highlight, isQuestion, type Span } from './core/highlight.ts';
import { isFiller } from './core/text.ts';
import { pieces, Turns, turnText as turnPlainText, type Turn, type TurnSeg } from './core/turns.ts';
import {
  clearTranslationCache,
  isConfigured,
  loadSettings,
  loadUsage,
  normalizeUrl,
  saveSettings,
  saveUsage,
  sessionChars,
  targetFor,
  translate,
  usage,
  usageLevel,
  usagePercent,
  type Lang,
  type Settings,
  type UsageSnapshot,
} from './translate/client.ts';
import '@fontsource-variable/manrope';
import '@fontsource/jetbrains-mono/500.css';
import { icon, mountIcons } from './ui/icons.ts';
import { copyText, flashCopied } from './ui/clipboard.ts';
import { applyPalette, initTheme, isPalette } from './ui/theme.ts';
import { initDock } from './ui/dock.ts';
import { Coach } from './coach/engine.ts';
import { initAvisos } from './coach/view.ts';
import { RULE_SECTION } from './coach/sections.ts';
import { RULE_NODE } from './ruta/graph.ts';
import { setProfile } from './profile.ts';
import { Learner } from './learn/learner.ts';
import { initImprove } from './ui/improve.ts';
import { loadPack } from './knowledge/store.ts';
import { validatePack, type KnowledgePack } from './knowledge/pack.ts';
import type { WorkerIn, WorkerOut } from './asr/worker.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  status: $('status'),
  retry: $<HTMLButtonElement>('retry'),
  idleControls: $('idleControls'),
  liveControls: $('liveControls'),
  srcTab: $<HTMLButtonElement>('srcTab'),
  srcMic: $<HTMLButtonElement>('srcMic'),
  srcFile: $<HTMLInputElement>('srcFile'),
  srcFileLabel: $('srcFileLabel'),
  stop: $<HTMLButtonElement>('stop'),
  clear: $<HTMLButtonElement>('clear'),
  copy: $<HTMLButtonElement>('copy'),
  level: $('level'),
  activity: $('activity'),
  transcript: $<HTMLOListElement>('transcript'),
  empty: $('empty'),
  toBottom: $<HTMLButtonElement>('toBottom'),
  facts: $<HTMLUListElement>('facts'),
  questions: $<HTMLUListElement>('questions'),
};
mountIcons();
initTheme($('paletteBtn'));

// ---------- Knowledge pack (the user's own file, kept in this browser) ----------
let pack: KnowledgePack | null = null;
const dock = initDock((p) => {
  pack = p;
  learner.setPack(p);
});
void loadPack().then((p) => {
  if (p) {
    pack = p;
    learner.setPack(p);
    dock.setPack(p);
  }
});

// ---------- Coach: suggestions heard in the call ----------
// Time base: the call clock while capturing; otherwise the audio position of the last segment.
let lastEndMs = 0;
const coachNow = () => callElapsedMs() || lastEndMs;
const coach = new Coach();
// What the app learns from use: counts only, written when a capture ends (see learn/store.ts).
const learner = new Learner();
coach.tuning = learner.tuning;
initImprove(learner);
const avisos = initAvisos({
  host: $('avisos'),
  coach,
  getPack: () => pack,
  now: coachNow,
  insertNote: (t) => dock.insertNote(t),
  openManual: (sec) => dock.showManual(sec),
  onUse: (ruleId, what) => learner.used(ruleId, what),
  onChange: () => {
    const ids = [...new Set(coach.active().reverse().map((a) => RULE_SECTION[a.ruleId]).filter((x): x is string => !!x))].slice(0, 3);
    dock.setSuggested(ids);
    dock.setRutaSuggested([...new Set(coach.active().reverse().map((a) => RULE_NODE[a.ruleId]).filter((x): x is string => !!x))].slice(0, 3));
  },
});
setInterval(() => {
  if (callElapsedMs()) {
    const fresh = coach.tick(callElapsedMs());
    fresh.forEach((a) => learner.fired(a.ruleId));
    avisos.add(fresh);
  }
  avisos.paintTimers();
}, 1000);
function resetCoach() {
  dock.rutaReset();
  coach.reset();
  avisos.clear();
  lastEndMs = 0;
}

const setLabel = (btn: HTMLElement, text: string) => (btn.querySelector<HTMLElement>('.lbl')!.textContent = text);

/** Changes a toolbar button's text for a moment (the label is hidden in narrow windows unless 'armed'). */
function flashLabel(btn: HTMLElement, text: string, ms = 1500) {
  const lbl = btn.querySelector<HTMLElement>('.lbl')!;
  const prev = lbl.textContent;
  lbl.textContent = text;
  btn.classList.add('armed');
  setTimeout(() => {
    lbl.textContent = prev;
    btn.classList.remove('armed');
  }, ms);
}

// ---------- Model ----------
// Always Small: measured as the best balance of speed and accuracy on the target GPU.
const MODEL_KEY = 'small';

const worker = new Worker(new URL('./asr/worker.ts', import.meta.url), { type: 'module' });
const post = (m: WorkerIn, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
let ready = false;
const fileProgress = new Map<string, { loaded: number; total: number }>();

function setStatus(text: string, cls: '' | 'ok' | 'warn' = '') {
  ui.status.textContent = text;
  ui.status.className = `pill ${cls}`;
}

function setSourcesEnabled(on: boolean) {
  ui.srcTab.disabled = ui.srcMic.disabled = ui.srcFile.disabled = !on;
  ui.srcFileLabel.setAttribute('aria-disabled', String(!on));
}

/** Idle: show the capture buttons. Capturing: show the level meter and Detener. */
function syncControls() {
  ui.idleControls.hidden = capture.active;
  ui.liveControls.hidden = !capture.active;
  setSourcesEnabled(ready && !capture.active);
}

function loadModel() {
  ready = false;
  fileProgress.clear();
  setSourcesEnabled(false);
  ui.retry.hidden = true;
  ui.status.title = '';
  setStatus('Preparando modelo…');
  // Dev-only benchmarking: ?enc=fp16&dec=q4 overrides the weight precision.
  const q = new URLSearchParams(location.search);
  const dtype: Record<string, string> = {};
  if (import.meta.env.DEV && q.get('enc')) dtype.encoder_model = q.get('enc')!;
  if (import.meta.env.DEV && q.get('dec')) dtype.decoder_model_merged = q.get('dec')!;
  post({ type: 'load', modelKey: MODEL_KEY, dtype });
}
ui.retry.onclick = loadModel;

// ---------- Transcript state (memory only) ----------
interface Pending {
  li: HTMLLIElement;
  emittedAt: number;
  clock: string;
  startMs: number;
  endMs: number;
}
const pending = new Map<number, Pending>();
let nextId = 1;
let stickToBottom = true;

const clock = () => new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** Position inside a practice file, e.g. 01:23. */
const filePos = (ms: number) => {
  const t = Math.floor(ms / 1000);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
let sourceKind: SourceKind | null = null;

/** Plain-text copy of everything transcribed so far (kept only in this page). */
const lines: { id: number; time: string; lang: string; text: string }[] = [];

function renderSpans(el: HTMLElement, spans: Span[]) {
  el.replaceChildren(
    ...spans.map((s) => {
      if (s.kind === 'text') return document.createTextNode(s.text);
      const m = document.createElement('mark');
      m.className = s.kind;
      m.textContent = s.text;
      return m;
    }),
  );
}

function scrollIfNeeded() {
  if (stickToBottom) ui.transcript.scrollTop = ui.transcript.scrollHeight;
}

ui.transcript.addEventListener('scroll', () => {
  const t = ui.transcript;
  stickToBottom = t.scrollHeight - t.scrollTop - t.clientHeight < 40;
  ui.toBottom.hidden = stickToBottom;
});
ui.toBottom.onclick = () => {
  stickToBottom = true;
  ui.toBottom.hidden = true;
  scrollIfNeeded();
};

function addPending(c: string, startMs: number, endMs: number): number {
  const id = nextId++;
  const li = document.createElement('li');
  li.className = 'utt pending';
  li.innerHTML = `<div class="meta"><span>${c}</span><span>transcribiendo…</span></div><div class="text">…</div>`;
  ui.transcript.append(li);
  ui.empty.hidden = true;
  pending.set(id, { li, emittedAt: performance.now(), clock: c, startMs, endMs });
  scrollIfNeeded();
  updateActivity();
  return id;
}

function addSideItem(list: HTMLUListElement, time: string, lang: string, spans: Span[]): HTMLLIElement {
  const li = document.createElement('li');
  li.title = 'Clic para copiar';
  const t = document.createElement('span');
  t.className = 't';
  t.textContent = `${time} ${lang.toUpperCase()}`;
  const body = document.createElement('span');
  body.className = 'body';
  renderSpans(body, spans);
  li.append(t, body);
  list.append(li);
  list.scrollTop = list.scrollHeight;
  return li;
}

/** Facts panel entry: the highlighted pieces of a phrase, joined with " · ". */
function factSpans(spans: Span[]): Span[] {
  return spans
    .filter((s) => s.kind !== 'text')
    .flatMap((s, i) => (i ? [{ text: ' · ', kind: 'text' as const }, s] : [s]));
}

// ---------- Turns: one card per speaker turn ----------
// Segments arrive cut by pauses; core/turns.ts decides whether each one continues the current
// turn, replaces a false start, or opens a new turn. Here we only draw the result.

let turns = new Turns();
/** turn id -> its card */
const cards = new Map<number, HTMLLIElement>();

interface SegInfo {
  clock: string;
  latency: number;
  ms: number;
  lowConfidence: boolean;
  langFixed: boolean;
  langConfidence: number;
  looped: boolean;
  question: boolean;
  factLi: HTMLLIElement | null;
  qLi: HTMLLIElement | null;
}
/** segment id -> what we know about it (flags, side-panel entries) */
const segInfo = new Map<number, SegInfo>();

function dropSegSide(id: number) {
  const i = segInfo.get(id);
  i?.factLi?.remove();
  i?.qLi?.remove();
  segInfo.delete(id);
}

function resetTurns() {
  turns = new Turns();
  cards.clear();
  segInfo.clear();
}

const mk = (className: string, textContent: string, title = '') =>
  Object.assign(document.createElement('span'), { className, textContent, title });

function renderTurn(turn: Turn, li: HTMLLIElement) {
  const infos = turn.segs.map((sg) => segInfo.get(sg.id)!);
  const first = infos[0];
  const last = infos[infos.length - 1];
  li.className = `utt turn ${turn.lang}`;

  const meta = li.querySelector('.meta')!;
  meta.replaceChildren(
    mk('tag', turn.lang === 'en' ? 'Proveedor · EN' : 'Paciente · ES'),
    mk('', first.clock),
    mk('', `${(last.latency / 1000).toFixed(1)} s`, `Modelo: ${last.ms} ms · total desde el fin de la frase: ${last.latency} ms`),
  );
  const flag = (text: string, title: string) => meta.append(mk('flag', text, title));
  if (infos.some((i) => i.langFixed)) flag('idioma corregido', 'Whisper dudó del idioma; se corrigió');
  else if (infos.some((i) => i.langConfidence < 0.7)) flag('idioma dudoso', 'Whisper no estaba seguro del idioma');
  if (infos.some((i) => i.lowConfidence)) flag('texto dudoso', 'El modelo no está seguro de estas palabras: verifica antes de usarlas');
  if (infos.some((i) => i.looped)) flag('repetición recortada', 'El modelo repitió una frase varias veces; se dejó una sola vez');
  if (turn.repeatOf !== null) meta.append(mk('', 'repetición', 'Repite casi palabra por palabra algo que esta persona ya dijo'));
  if (infos.some((i) => i.question)) meta.append(mk('', 'pregunta'));
  meta.append(copyButtons());

  // One span per piece, so only the doubtful part of a long turn is underlined.
  const body = li.querySelector('.text') as HTMLElement;
  body.replaceChildren(
    ...pieces(turn).flatMap((pc, k) => {
      const span = document.createElement('span');
      span.className = 'seg' + (pc.segIds.some((id) => segInfo.get(id)?.lowConfidence) ? ' doubtful' : '');
      renderSpans(span, highlight(pc.text));
      return k ? [document.createTextNode(' '), span] : [span];
    }),
  );

  // "Copiar todo": one line per turn, kept current as the turn grows.
  const text = turnPlainText(turn);
  const line = lines.find((l) => l.id === turn.id);
  if (line) line.text = text;
  else {
    lines.push({ id: turn.id, time: first.clock, lang: turn.lang.toUpperCase(), text });
    lines.sort((a, b) => a.id - b.id);
  }

  // A translation made before the turn grew no longer matches it.
  const tr = li.querySelector<HTMLElement>('.tr');
  if (tr) tr.classList.toggle('stale', tr.dataset.src !== text);
}

/** Number of key facts and questions heard (shown on the Datos tab). */
function refreshDataCount() {
  dock.setDataCount(ui.facts.children.length + ui.questions.children.length);
}

function onResult(r: Extract<WorkerOut, { type: 'result' }>) {
  const p = pending.get(r.id);
  if (!p) return; // cleared meanwhile
  pending.delete(r.id);
  updateActivity();
  if (import.meta.env.DEV) dbg.results.push(`${r.id} ${r.ms}ms ${r.dropped ? 'DROPPED' : ''} ${r.text.length}ch`);
  if (r.dropped) {
    p.li.remove();
    return;
  }

  // Corrections the user taught the app (a wrong word that always comes out the same).
  r = { ...r, text: learner.fixText(r.text, r.lang) };

  const res = turns.add({
    id: r.id,
    startMs: p.startMs,
    endMs: p.endMs,
    lang: r.lang,
    text: r.text,
    filler: isFiller(r.text),
  });
  if (res.kind === 'dropped') {
    p.li.remove(); // a hesitation in the middle of a turn: nothing to show
    return;
  }
  if (res.kind === 'standalone') {
    p.li.className = `utt ${r.lang} filler`;
    (p.li.querySelector('.text') as HTMLElement).textContent = r.text;
    scrollIfNeeded();
    return;
  }

  const seg: TurnSeg = res.seg;
  if (res.kind === 'replace') dropSegSide(res.previous.id);
  const q = isQuestion(seg.text);
  const facts = factSpans(highlight(seg.text));
  segInfo.set(seg.id, {
    clock: p.clock,
    latency: Math.round(performance.now() - p.emittedAt),
    ms: r.ms,
    lowConfidence: r.lowConfidence,
    langFixed: r.langFixed,
    langConfidence: r.langConfidence,
    looped: r.looped,
    question: q,
    factLi: facts.length ? addSideItem(ui.facts, p.clock, res.turn.lang, facts) : null,
    qLi: q ? addSideItem(ui.questions, p.clock, res.turn.lang, [{ text: seg.text, kind: 'text' }]) : null,
  });

  let li: HTMLLIElement;
  if (res.kind === 'new') {
    li = p.li; // the "transcribiendo…" placeholder becomes the turn's card
    li.innerHTML = '<div class="meta"></div><div class="text"></div>';
    cards.set(res.turn.id, li);
  } else {
    li = cards.get(res.turn.id)!; // append / replace: grow the existing card
    p.li.remove();
  }
  renderTurn(res.turn, li);
  refreshDataCount();
  scrollIfNeeded();

  // The coach never gets to break the transcript: any failure there is only logged.
  try {
    lastEndMs = Math.max(lastEndMs, p.endMs);
    learner.segment({
      text: seg.text,
      lang: res.turn.lang,
      doubtful: r.lowConfidence,
      looped: r.looped,
      langFixed: r.langFixed,
      latencyMs: Math.round(performance.now() - p.emittedAt),
      audioMs: Math.max(0, seg.endMs - seg.startMs),
    });
    const fresh = coach.feed(
      {
        text: seg.text,
        lang: res.turn.lang,
        turnId: res.turn.id,
        startMs: seg.startMs,
        endMs: seg.endMs,
        turnMs: res.turn.endMs - res.turn.startMs,
        lowConfidence: r.lowConfidence,
        looped: r.looped,
      },
      coachNow(),
    );
    fresh.forEach((a) => learner.fired(a.ruleId));
    avisos.add(fresh);
  } catch (err) {
    console.error('coach', err);
  }
}

worker.onmessage = (e: MessageEvent<WorkerOut>) => {
  const m = e.data;
  if (m.type === 'progress') {
    fileProgress.set(m.file, { loaded: m.loaded, total: m.total });
    let loaded = 0;
    let total = 0;
    fileProgress.forEach((f) => ((loaded += f.loaded), (total += f.total)));
    setStatus(`Preparando modelo · ${Math.min(99, Math.floor((100 * loaded) / total))} %`);
  } else if (m.type === 'ready') {
    ready = true;
    syncControls();
    const gpu = m.device === 'webgpu';
    setStatus(gpu ? 'Listo' : 'Listo · sin GPU (lento)', gpu ? 'ok' : 'warn');
  } else if (m.type === 'result') {
    onResult(m);
  } else if (m.type === 'error') {
    if (m.id !== undefined) {
      pending.get(m.id)?.li.remove();
      pending.delete(m.id);
      updateActivity();
      setStatus(`Error: ${m.message}`, 'warn');
    } else {
      ui.retry.hidden = false;
      ui.status.title = m.message;
      setStatus('No se pudo preparar el modelo', 'warn');
    }
    console.error(m.message);
  }
};

// ---------- Call clock ----------
let callStartedAt = 0;
let clockTimer = 0;
const mmss = (ms: number) => {
  const t = Math.floor(ms / 1000);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m).padStart(2, '0')) + `:${String(t % 60).padStart(2, '0')}`;
};
/** Milliseconds since the capture started (0 when not capturing). */
const callElapsedMs = () => (callStartedAt ? Date.now() - callStartedAt : 0);
function startClock() {
  callStartedAt = Date.now();
  $('callClock').hidden = false;
  const tick = () => ($('callClockT').textContent = mmss(callElapsedMs()));
  tick();
  clearInterval(clockTimer);
  clockTimer = window.setInterval(tick, 1000);
}
function stopClock() {
  clearInterval(clockTimer);
  callStartedAt = 0;
  $('callClock').hidden = true;
}

// ---------- Audio -> segments ----------
const capture = new AudioCapture();
const segmenter = new Segmenter();
let lastLevel = 0;
/** The previous segment was cut while the speaker was still talking. */
let prevSegmentForced = false;
let speaking = false;

// Dev-only counters for debugging from the console (never stores content).
const dbg = { chunks: 0, segments: [] as string[], results: [] as string[] };
if (import.meta.env.DEV) {
  (window as any).__dbg = dbg;
  // __bench(file, runs): decode an audio file to 16 kHz and time the model alone.
  (window as any).__bench = async (file: File, runs = 5) => {
    const ctx = new OfflineAudioContext(1, 1, 16000);
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const audio = buf.getChannelData(0).slice(0, 16000 * 8); // first 8 s
    return new Promise((resolve) => {
      const prev = worker.onmessage;
      worker.onmessage = (e: MessageEvent<WorkerOut>) => {
        if (e.data.type === 'bench' || e.data.type === 'error') {
          worker.onmessage = prev;
          resolve(e.data);
        }
      };
      post({ type: 'bench', audio, runs });
    });
  };
}

capture.onChunk = (c) => {
  dbg.chunks++;
  segmenter.push(c);
};
segmenter.onLevel = (db, s) => {
  lastLevel = db;
  speaking = s;
};
segmenter.onSegment = (s) => {
  dbg.segments.push(`${s.startMs}-${s.endMs}${s.forced ? ' forced' : ''}`);
  if (!ready) return;
  const id = addPending(sourceKind === 'file' ? filePos(s.startMs) : clock(), s.startMs, s.endMs);
  post({ type: 'transcribe', id, audio: s.audio, continues: prevSegmentForced }, [s.audio.buffer]);
  prevSegmentForced = s.forced;
};

function drawMeter() {
  const pct = Math.max(0, Math.min(100, ((lastLevel + 60) / 50) * 100));
  ui.level.style.width = capture.active ? `${pct}%` : '0';
  ui.level.classList.toggle('speaking', speaking && capture.active);
  requestAnimationFrame(drawMeter);
}
requestAnimationFrame(drawMeter);

function updateActivity() {
  const n = pending.size;
  ui.activity.textContent = !capture.active
    ? n ? `Procesando ${n}…` : ''
    : n > 1 ? `Escuchando · ${n} frases en cola` : 'Escuchando';
}

async function startSource(kind: SourceKind, file?: File) {
  try {
    segmenter.reset();
    prevSegmentForced = false;
    resetTurns(); // a new capture restarts the audio clock
    resetCoach();
    sourceKind = kind;
    await capture.start(kind, file, { silent: true });
    startClock();
    syncControls();
    updateActivity();
  } catch (err) {
    await capture.stop();
    syncControls();
    const msg = err instanceof Error ? err.message : String(err);
    // Cancelling Chrome's share dialog is not an error worth shouting about.
    if (!/Permission denied|NotAllowedError|AbortError/i.test(msg)) setStatus(msg, 'warn');
  }
}

async function stopSource() {
  stopClock();
  await capture.stop();
  segmenter.flush();
  syncControls();
  updateActivity();
  // Late results of this capture still count; they are written with the next flush or on closing.
  learner.flush();
}

ui.srcTab.onclick = () => startSource('tab');
ui.srcMic.onclick = () => startSource('mic');
ui.srcFile.onchange = () => {
  const f = ui.srcFile.files?.[0];
  ui.srcFile.value = '';
  if (f) startSource('file', f);
};
ui.stop.onclick = stopSource;
capture.onEnded = stopSource;

// ---------- Clear (two clicks, no dialogs) ----------
let armTimer = 0;
ui.clear.onclick = () => {
  if (!armTimer) {
    setLabel(ui.clear, '¿Seguro? Otro clic');
    ui.clear.classList.add('armed');
    armTimer = window.setTimeout(() => {
      armTimer = 0;
      setLabel(ui.clear, 'Borrar');
      ui.clear.classList.remove('armed');
    }, 3000);
    return;
  }
  clearTimeout(armTimer);
  armTimer = 0;
  setLabel(ui.clear, 'Borrar');
  ui.clear.classList.remove('armed');
  learner.flush();
  pending.clear();
  lines.length = 0;
  resetTurns();
  resetCoach();
  ui.transcript.replaceChildren();
  ui.facts.replaceChildren();
  ui.questions.replaceChildren();
  dock.clearNotes();
  refreshDataCount();
  ui.empty.hidden = false;
  updateActivity();
};

// Closing the tab also writes the counts (never the call itself).
window.addEventListener('pagehide', () => learner.flush());

// ---------- Font size (not stored) ----------
let font = 18;
const setFont = (px: number) => {
  font = Math.max(14, Math.min(30, px));
  document.documentElement.style.setProperty('--font', `${font}px`);
};
$('fontUp').onclick = () => setFont(font + 2);
$('fontDown').onclick = () => setFont(font - 2);

// ---------- Copy transcript (clipboard only; nothing is saved) ----------
ui.copy.onclick = async () => {
  const text = lines.map((l) => `[${l.time}] ${l.lang}: ${l.text}`).join('\n');
  if (!text) return;
  flashLabel(ui.copy, (await copyText(text)) ? 'Copiado' : 'No se pudo copiar');
};

// ---------- Copy a phrase, a turn, or a side-panel item ----------
// Meant for pasting into DeepL: one click, plain text, nothing else.

/** A small icon button on a card: `attr` picks the handler (data-copy or data-tr). */
function actionButton(attr: 'copy' | 'tr', value: string, kind: 'copy' | 'translate', title: string, label?: string) {
  const b = document.createElement('button');
  b.className = 'copy-btn';
  b.title = title;
  b.dataset[attr] = value;
  b.append(icon(kind));
  if (label) b.append(label);
  return b;
}

function copyButtons(): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'copy-actions';
  wrap.append(
    actionButton('copy', 'line', 'copy', 'Copiar este turno', 'Copiar'),
    actionButton('tr', 'line', 'translate', 'Traducir este turno con DeepL', 'Traducir'),
  );
  return wrap;
}

const cardText = (li: Element) => (li.querySelector('.text') as HTMLElement | null)?.innerText.trim() ?? '';
// Fillers ("Um…") don't break a turn: they belong to whoever is talking around them.
const cardLang = (li: Element): string | null =>
  li.classList.contains('en') ? 'en' : li.classList.contains('es') ? 'es' : null;

ui.transcript.addEventListener('click', async (e) => {
  const trBtn = (e.target as Element).closest<HTMLButtonElement>('button[data-tr]');
  if (trBtn) {
    const card = trBtn.closest('li.utt');
    if (card) void translateCard(card as HTMLElement);
    return;
  }
  const btn = (e.target as Element).closest<HTMLButtonElement>('button[data-copy]');
  const li = btn?.closest('li.utt');
  if (!btn || !li) return;
  const text =
    btn.dataset.copy === 'tr'
      ? (btn.closest('.tr')?.querySelector<HTMLElement>('.tr-text')?.innerText.trim() ?? '')
      : cardText(li);
  if (await copyText(text)) flashCopied(btn, true);
});

for (const list of [ui.facts, ui.questions]) {
  list.addEventListener('click', async (e) => {
    const li = (e.target as Element).closest('li');
    const body = li?.querySelector<HTMLElement>('.body');
    if (li && body && (await copyText(body.innerText.trim()))) flashCopied(li);
  });
}

// ---------- DeepL (optional) ----------
// Only the phrase (or turn) you ask to translate is sent, via your private intermediary.

const dl = {
  btn: $('deeplBtn'),
  panel: $('deeplPanel'),
  url: $<HTMLInputElement>('deeplUrl'),
  token: $<HTMLInputElement>('deeplToken'),
  remember: $<HTMLInputElement>('deeplRemember'),
  save: $<HTMLButtonElement>('deeplSave'),
  close: $<HTMLButtonElement>('deeplClose'),
  msg: $('deeplMsg'),
  foot: $('foot'),
};
const FOOT_LOCAL =
  'Todo se procesa en este computador; de la llamada no se guarda nada. Solo se recuerdan en este navegador tu apariencia, tus datos y lo que aprende la app (conteos y tus notas).';
const FOOT_DEEPL =
  'La transcripción se hace en este computador y no se guarda; solo se envían a DeepL las frases que traduzcas. Se recuerdan tu apariencia, tus datos, lo que aprende la app (conteos y tus notas) y la conexión con DeepL.';

let deepl: Settings = loadSettings();
const refreshDeepl = () => {
  $('deeplDot').classList.toggle('on', isConfigured(deepl));
  dl.foot.textContent = isConfigured(deepl) ? FOOT_DEEPL : FOOT_LOCAL;
};
refreshDeepl();

// ---------- DeepL usage meter ----------
// DeepL's own counter is the source of truth (/usage costs no characters). It is
// re-read after each translation, when the tab becomes visible again, every
// 5 minutes, and whenever the panel opens. Only the numbers are remembered.
let usageNow: UsageSnapshot | null = loadUsage();
let usageStale = true; // true until a fresh reading arrives in this session
let usageBusy = false;
const fmtCompact = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 });
const fmtFull = new Intl.NumberFormat('es');

function renderUsage() {
  const u = usageNow;
  const level = u ? usageLevel(u.used, u.limit) : 'ok';
  const pct = u ? usagePercent(u.used, u.limit) : 0;
  const mins = u ? Math.max(0, Math.round((Date.now() - u.at) / 60_000)) : 0;
  const age = usageStale ? `dato guardado de hace ${mins} min` : mins < 1 ? 'actualizado ahora' : `actualizado hace ${mins} min`;
  // A Pro account with no cost control reports a limit of 10^12: show "sin tope", not a silly number.
  const unlimited = !!u && u.limit >= 1e9;
  dl.btn.dataset.level = level;
  $('deeplUse').textContent = !u ? '' : unlimited ? `${fmtCompact.format(u.used)} · sin tope` : `${fmtCompact.format(u.used)} / ${fmtCompact.format(u.limit)}`;
  dl.btn.title = !u
    ? 'Configurar la traducción con DeepL'
    : unlimited
      ? `DeepL: ${fmtFull.format(u.used)} caracteres este mes, sin tope mensual (${age})`
      : `DeepL: ${fmtFull.format(u.used)} de ${fmtFull.format(u.limit)} caracteres este mes (${age})`;
  const bar = $('deeplBar');
  bar.style.width = `${pct}%`;
  bar.dataset.level = level;
  $('deeplStats').textContent = !u
    ? 'Todavía no hay datos de uso.'
    : (unlimited
        ? `Este mes: ${fmtFull.format(u.used)} caracteres, sin tope mensual · `
        : `Este mes: ${fmtFull.format(u.used)} de ${fmtFull.format(u.limit)} (${pct.toFixed(1).replace('.', ',')} %) · `) +
      `Esta sesión: ${fmtFull.format(sessionChars())} · ${age}`;
}

async function refreshUsage() {
  if (!isConfigured(deepl) || usageBusy) return;
  usageBusy = true;
  try {
    const u = await usage(deepl);
    usageNow = { used: u.used, limit: u.limit, at: Date.now() };
    usageStale = false;
    saveUsage(usageNow);
  } catch {
    /* keep the last reading; it stays marked as saved/stale */
  } finally {
    usageBusy = false;
    renderUsage();
  }
}

let usageTimer = 0;
const scheduleUsageRefresh = () => {
  clearTimeout(usageTimer);
  usageTimer = window.setTimeout(() => void refreshUsage(), 1200);
};
setInterval(renderUsage, 60_000); // keeps "hace N min" honest
setInterval(() => void refreshUsage(), 5 * 60_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refreshUsage();
});

const openPanel = () => {
  renderUsage();
  void refreshUsage();
  dl.url.value = deepl.url;
  dl.token.value = deepl.token;
  dl.remember.checked = deepl.remember;
  dl.panel.hidden = false;
  (deepl.url ? dl.token : dl.url).focus();
};
dl.btn.onclick = () => (dl.panel.hidden ? openPanel() : (dl.panel.hidden = true));
dl.close.onclick = () => (dl.panel.hidden = true);
// Popover behaviour: Escape or a click elsewhere closes it.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') dl.panel.hidden = true;
});
document.addEventListener('click', (e) => {
  const t = e.target as Node;
  if (!dl.panel.hidden && !dl.panel.contains(t) && !dl.btn.contains(t)) dl.panel.hidden = true;
});

dl.save.onclick = async () => {
  const url = normalizeUrl(dl.url.value);
  if (!url) {
    dl.msg.textContent = 'La dirección debe empezar con https://';
    return;
  }
  deepl = { url, token: dl.token.value.trim(), remember: dl.remember.checked };
  saveSettings(deepl);
  clearTranslationCache();
  dl.msg.textContent = 'Probando…';
  try {
    const u = await usage(deepl);
    usageNow = { used: u.used, limit: u.limit, at: Date.now() };
    usageStale = false;
    saveUsage(usageNow);
    renderUsage();
    dl.msg.textContent = '✓ Conectado';
    setTimeout(() => (dl.panel.hidden = true), 1800); // connected: get out of the way
  } catch (err) {
    dl.msg.textContent = `✗ ${err instanceof Error ? err.message : String(err)}`;
  }
  refreshDeepl();
};

async function translateCard(li: HTMLElement) {
  if (!isConfigured(deepl)) {
    openPanel();
    return;
  }
  const lang = cardLang(li) as Lang | null;
  const text = cardText(li);
  if (!lang || !text) return;

  let out = li.querySelector<HTMLElement>('.tr');
  if (!out) {
    out = document.createElement('div');
    li.append(out);
  }
  out.className = 'tr loading';
  out.textContent = 'Traduciendo…';
  try {
    const translated = await translate(deepl, text, targetFor(lang));
    out.className = 'tr';
    out.dataset.src = text; // to notice if the turn grows afterwards
    const body = Object.assign(document.createElement('span'), { className: 'tr-text', textContent: translated });
    out.replaceChildren(body, actionButton('copy', 'tr', 'copy', 'Copiar la traducción'));
  } catch (err) {
    out.className = 'tr error';
    out.textContent = err instanceof Error ? err.message : String(err);
  }
  scheduleUsageRefresh();
  scrollIfNeeded();
}

// ---------- Dev-only demo (?demo): a scripted conversation, no model and no audio ----------
// Lets the card layout be checked (and screenshotted) with the hard cases. Stripped from production builds.
const demo = import.meta.env.DEV && new URLSearchParams(location.search).has('demo');
if (demo) {
  type R = Extract<WorkerOut, { type: 'result' }>;
  const feed = (lang: 'en' | 'es', text: string, startMs: number, extra: Partial<R> = {}) => {
    const id = addPending(`10:${String(Math.floor(startMs / 1000 / 60)).padStart(2, '0')}:${String(Math.floor(startMs / 1000) % 60).padStart(2, '0')}`, startMs, startMs + 1500);
    onResult({
      type: 'result', id, text, lang, langConfidence: 0.99, avgLogprob: -0.3, ms: 900, dropped: false,
      looped: false, langFixed: false, lowConfidence: false, ...extra,
    });
  };
  const run = () => {
  feed('en', 'Do you have any chronic', 0);
  feed('en', 'Do you have any chronic medical conditions like asthma, diabetes, or heart disease?', 2200); // false start
  feed('es', 'No, ninguna, solo me han diagnosticado con prediabetes', 7000);
  feed('es', 'Um...', 9000, { text: 'Um...' }); // hesitation inside the turn
  feed('es', 'pero estoy cuidando mi dieta que que hago ejercicio y tomo una medicina.', 10500, { lowConfidence: true });
  feed('en', 'What is your best contact number?', 16000);
  feed('es', 'Mi número es', 19500);
  feed('en', '200-845-', 21500); // digits mislabelled as English
  feed('en', '6', 23200);
  feed('en', 'Do you smoke or drink alcohol, and have you ever been tested for tuberculosis?', 30000);
  feed('es', 'Este es el intérprete, voy a pedir una repetición.', 36000);
  feed('en', 'Do you smoke or drink alcohol, and have you ever been tested for tuberculosis?', 42000); // requested repeat
  feed('en', 'Um...', 60000, { text: 'Um...' }); // stand-alone hesitation
  feed('es', 'Soy alérgica a la penicilina.', 66000);
  feed('en', "I'm going to prescribe amoxicillin. Hold on a second, I'll be right back.", 72000);
  feed('en', 'The last name is Hernandez.', 80000);
  const tab = new URLSearchParams(location.search).get('tab');
  if (tab === 'notes' || tab === 'ruta' || tab === 'manual' || tab === 'data' || tab === 'improve') dock.show(tab);
  const secParam = new URLSearchParams(location.search).get('sec');
  if (secParam) dock.showManual(secParam);
  const palParam = new URLSearchParams(location.search).get('pal');
  if (isPalette(palParam)) applyPalette(palParam);
  const meParam = new URLSearchParams(location.search).get('me');
  if (meParam) {
    setProfile({ name: meParam.split(',')[0] ?? '', id: meParam.split(',')[1] ?? '' });
    dock.setPack(pack);
  }
  for (const id of (new URLSearchParams(location.search).get('path') ?? '').split(',').filter(Boolean)) dock.rutaGoto(id);
  const itemParam = new URLSearchParams(location.search).get('item');
  if (itemParam) dock.showManualItem(itemParam);
  };
  // Dev only: use the local knowledge file if it was built (private/ is never published).
  void fetch(new URLSearchParams(location.search).has('nopack') ? '/missing.json' : '/private/knowledge-pack.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (!j) return;
      pack = validatePack(j);
      if (new URLSearchParams(location.search).has('oldpack')) {
        // Simulates a knowledge file from before the call route existed.
        pack.scripts = pack.scripts.filter((s) => !/^(help-(repeat|clarify|verify|lookup)|intro-|hold-end|dialout-(verify|intro-es|ready|other|voicemail-es|no-answer|more))/.test(s.id));
        pack.flowSteps = {};
      }
      learner.setPack(pack);
      dock.setPack(pack);
    })
    .catch(() => {})
    .finally(run);
}

// ---------- Start ----------
renderUsage();
void refreshUsage();
syncControls();
if (!demo) loadModel();
