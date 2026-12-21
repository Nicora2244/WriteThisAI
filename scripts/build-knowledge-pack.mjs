// Builds the knowledge pack (the user's own job material) from the two HTML pages saved from
// "Manual del intérprete" and "Biblioteca del intérprete médico".
//
//   node scripts/build-knowledge-pack.mjs <manual.html> <biblioteca.html> [out.json]
//
// The output goes to private/ (gitignored): the content comes from EQUITI protocols and class
// material that must not be published in the public repository. The app imports the file from
// the "Manual" tab and keeps it only in the browser (IndexedDB).

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';

const [manualPath, libraryPath, outArg] = process.argv.slice(2);
if (!manualPath || !libraryPath) {
  console.error('Uso: node scripts/build-knowledge-pack.mjs <manual.html> <biblioteca.html> [salida.json]');
  process.exit(1);
}
const outPath = resolve(outArg ?? 'private/knowledge-pack.json');

const text = (el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const read = (p) => readFileSync(p, 'utf8');

// ---------------------------------------------------------------------------------------------
// Manual: sections -> items (HTML) ; blockquotes -> candidates for the quick scripts
// ---------------------------------------------------------------------------------------------
const { document: manual } = parseHTML(read(manualPath));

const sections = [];
const items = [];
/** every blockquote of the manual, with the section and the heading above it */
const quotes = [];

for (const sec of manual.querySelectorAll('section.sec')) {
  const id = sec.getAttribute('id');
  if (!id || id === 'ruta') continue; // the quick-route cards are navigation, not content
  const title = text(sec.querySelector('h2'));
  sections.push({ id, title, lead: text(sec.querySelector('.sub') ?? { textContent: '' }) || undefined });

  let n = 0;
  for (const it of sec.querySelectorAll('.item')) {
    n++;
    const h3 = it.querySelector('h3');
    const itemTitle = h3 ? text(h3) : title;
    const clone = it.cloneNode(true);
    clone.querySelector('h3')?.remove();
    // blanks become visible placeholders so copied phrases show what to fill in
    clone.querySelectorAll('.blank').forEach((b) => (b.textContent = `[${text(b)}]`));
    items.push({
      id: `m-${id}-${n}`,
      section: id,
      title: itemTitle,
      tags: `${it.getAttribute('data-k') ?? ''} ${title}`.trim(),
      src: 'Manual del intérprete',
      html: clone.innerHTML.replace(/\s+/g, ' ').trim(),
    });
  }
  for (const bq of sec.querySelectorAll('blockquote')) {
    const c = bq.cloneNode(true);
    c.querySelectorAll('.blank').forEach((b) => (b.textContent = `[${text(b)}]`));
    c.querySelectorAll('button').forEach((b) => b.remove());
    quotes.push({ section: id, lang: bq.classList.contains('es') ? 'es' : 'en', text: text(c) });
  }
}

// ---------------------------------------------------------------------------------------------
// Quick scripts: the ids the coach asks for, each found by the start of its text in the manual.
// If a phrase is not found the build fails: a silent gap would show up in the middle of a call.
// ---------------------------------------------------------------------------------------------
const norm = (s) => s.replace(/\s+/g, ' ').trim();
/** [id, section, title, lang, how to find it in the manual, optional hint] */
const SCRIPT_TABLE = [
  ['hold-provider', 'hold', 'Hold · al proveedor', 'en', 'This is the interpreter speaking, I can wait up to 10 minutes'],
  ['hold-patient', 'hold', 'Hold · al paciente', 'es', 'Este es el intérprete hablando. Tengo un tiempo de espera de 10 minutos. Apagaré'],
  ['close-vri-provider', 'cierre', 'Cierre · video (VRI) · al proveedor', 'en', 'Is there anything else the interpreter can help you with? Thank you for calling. Please remember'],
  ['close-opi-provider', 'cierre', 'Cierre · audio (OPI) · al proveedor', 'en', 'Is there anything else the interpreter can help you with? Interpreter'],
  ['close-patient', 'cierre', 'Despedida · al paciente', 'es', '¡Se despide su intérprete!'],
  ['provider-obligation', 'proveedor', 'Obligación de interpretar todo · al proveedor', 'en', 'This is the interpreter speaking. In my role as interpreter'],
  ['side-health-patient', 'laterales', 'Conversación lateral de salud · al paciente', 'es', 'Este es el intérprete hablando. Le quiero hacer saber que el doctor está hablando con su colega acerca de su tratamiento'],
  ['side-health-provider', 'laterales', 'Resumen de la conversación lateral · al proveedor', 'en', 'This is the interpreter speaking. I interpreted a summary'],
  ['shadow-ask', 'shadowing', 'Shadowing · ¿necesitan interpretación?', 'en', 'This is the interpreter speaking. Do you recognize that you are able to understand each other'],
  ['dialout-intro-q', 'dialout', 'Dial-out · ¿presento o marcamos?', 'en', 'May I introduce myself to the patient, or are we going to place a dial-out'],
  ['dialout-name', 'dialout', 'Dial-out · nombre', 'en', 'What is the first name of the person we\'re calling'],
  ['dialout-phone', 'dialout', 'Dial-out · verificar teléfono', 'en', 'Just to verify, the phone number is'],
  ['dialout-voicemail', 'dialout', 'Dial-out · contestadora', 'en', 'If we get an answering machine'],
  ['dialout-callback', 'dialout', 'Dial-out · callback', 'en', 'Is there a callback number?'],
  ['dialout-introduce', 'dialout', 'Dial-out · cómo presentarlo', 'en', 'Once the person is on the line, how would you like to be introduced'],
  ['help-spell-patient-pre', 'ayuda', 'Deletreo · primero al proveedor', 'en', 'The interpreter will request a spelling.'],
  ['help-spell-patient', 'ayuda', 'Deletreo · luego al paciente', 'es', 'Este es el intérprete, ¿me podría deletrear'],
  ['help-spell-provider-pre', 'ayuda', 'Deletreo · primero al paciente', 'es', 'El intérprete pedirá un deletreo.'],
  ['help-spell-provider', 'ayuda', 'Deletreo · luego al proveedor', 'en', 'This is the interpreter, could you please spell'],
  ['help-spell-surname', 'ayuda', 'Deletreo fonético del apellido · al proveedor', 'en', 'Could you please phonetically spell the last name'],
  ['help-short-provider-pre', 'ayuda', 'Frases cortas · primero al paciente', 'es', 'Este es el intérprete, le recordaré al proveedor utilizar frases más cortas.'],
  ['help-short-provider', 'ayuda', 'Frases cortas · luego al proveedor', 'en', 'This is the interpreter, I do apologize but in order to ensure accurate interpretation'],
  ['help-short-patient-pre', 'ayuda', 'Frases cortas · primero al proveedor', 'en', 'This is the interpreter speaking, I will ask the other party to use shorter segments'],
  ['help-short-patient', 'ayuda', 'Frases cortas · luego al paciente', 'es', 'Este es el intérprete, ¿me lo podría repetir utilizando frases cortas'],
  ['help-turns-patient', 'ayuda', 'Turnos de habla · al paciente', 'es', 'Habla el intérprete, me gustaría pedirle si podemos tomarnos turnos'],
  ['help-turns-provider', 'ayuda', 'Turnos de habla · al proveedor', 'en', 'I would like to ask if we could take turns when speaking'],
  ['audio-patient', 'audio', 'Audio · al paciente', 'es', 'El intérprete pide una repetición.'],
  ['audio-provider', 'audio', 'Audio · al proveedor', 'en', 'This is the interpreter speaking. I\'m sorry, just to remind you that the audio is cutting off'],
  // Used by the call route (Ruta tab).
  ['intro-provider', 'presentacion', 'Presentación · al proveedor', 'en', 'Hello. Thank you for calling. My name is'],
  ['intro-ask-present', 'presentacion', '¿Está el paciente presente? · al proveedor', 'en', 'May I introduce myself to the other party'],
  ['intro-recommended', 'presentacion', 'Turnos y frases cortas · al proveedor', 'en', 'Please address each other directly'],
  ['intro-patient', 'presentacion', 'Presentación · al paciente', 'es', 'Hola, mi nombre es'],
  ['help-repeat-provider-pre', 'ayuda', 'Repetición · primero al paciente', 'es', 'El intérprete pedirá repetición.'],
  ['help-repeat-provider', 'ayuda', 'Repetición · luego al proveedor', 'en', 'This is the interpreter, could you please repeat'],
  ['help-repeat-patient-pre', 'ayuda', 'Repetición · primero al proveedor', 'en', 'The interpreter will request repetition.'],
  ['help-repeat-patient', 'ayuda', 'Repetición · luego al paciente', 'es', 'Este es el intérprete, ¿me puede repetir'],
  ['help-clarify-provider-pre', 'ayuda', 'Aclaración · primero al paciente', 'es', 'El intérprete va a aclarar un término.'],
  ['help-clarify-provider', 'ayuda', 'Aclaración · luego al proveedor', 'en', 'This is the interpreter, could you please clarify what you mean by'],
  ['help-clarify-patient-pre', 'ayuda', 'Aclaración · primero al proveedor', 'en', 'The interpreter will request clarification.'],
  ['help-clarify-patient', 'ayuda', 'Aclaración · luego al paciente', 'es', 'Este es el intérprete, ¿me puede aclarar a qué se refiere con'],
  ['help-verify-provider-pre', 'ayuda', 'Verificar · primero al paciente', 'es', 'El intérprete verificará.'],
  ['help-verify-provider', 'ayuda', 'Verificar · luego al proveedor', 'en', 'This is the interpreter, just to verify'],
  ['help-verify-patient-pre', 'ayuda', 'Verificar · primero al proveedor', 'en', 'The interpreter will verify.'],
  ['help-verify-patient', 'ayuda', 'Verificar · luego al paciente', 'es', 'Este es el intérprete, solo para verificar'],
  ['help-lookup-patient', 'ayuda', 'Buscar un término · al paciente', 'es', 'El intérprete necesita un momento para buscar un término.'],
  ['help-lookup-provider', 'ayuda', 'Buscar un término · al proveedor', 'en', 'The interpreter needs a moment to look up a term.'],
  ['hold-end-patient', 'hold', 'Se acabó la espera · al paciente', 'es', 'Este es el intérprete hablando, mi tiempo de espera ha terminado'],
  ['dialout-verify', 'dialout', 'Dial-out · verificar quién contesta', 'es', 'Buenos días, ¿estoy hablando con'],
  ['dialout-intro-es', 'dialout', 'Dial-out · presentarte a la persona', 'es', 'Mi nombre es [nombre] y soy su intérprete de inglés'],
  ['dialout-ready-provider', 'dialout', 'Dial-out · avisar al proveedor', 'en', 'This is the interpreter speaking. We have'],
  ['dialout-other-person', 'dialout', 'Dial-out · contestó otra persona', 'es', 'Un momento, por favor.'],
  ['dialout-voicemail-es', 'dialout', 'Dial-out · mensaje en la contestadora', 'es', 'y soy intérprete de inglés. [mensaje en primera persona]'],
  ['dialout-no-answer', 'dialout', 'Dial-out · no contestó', 'en', "This is the interpreter speaking. The person didn't answer the call"],
  ['dialout-more', 'dialout', 'Dial-out · ¿más interpretación?', 'en', 'This is the interpreter speaking. Do you require further interpretation?'],
  // Not in the manual page: the exact wording comes from the library (module on direct speech).
  ['direct-speech', 'ayuda', 'Hablar directo · al proveedor', 'en', null, "This is the interpreter speaking. I just want to remind you that you can speak directly to your patient. I'm interpreting everything in first person."],
];

const scripts = SCRIPT_TABLE.map(([id, section, title, lang, find, literal]) => {
  let body = literal;
  if (!body) {
    const q = quotes.find((x) => x.lang === lang && norm(x.text).includes(norm(find)));
    if (!q) throw new Error(`No encontré en el manual la frase de "${id}" (${find}).`);
    // the heading "EN · DECIR" is drawn by CSS, so it is not in the text
    body = q.text;
  }
  return { id, section, title, lang, text: body };
});

// ---------------------------------------------------------------------------------------------
// Notes lines (exactly what goes in the "Notes" field of the call system)
// ---------------------------------------------------------------------------------------------
const noteCells = new Map(); // text -> found
for (const el of manual.querySelectorAll('.notes-text')) noteCells.set(text(el), true);
const noteText = (find) => {
  const t = [...noteCells.keys()].find((k) => k.startsWith(find));
  if (!t) throw new Error(`No encontré en el manual la nota que empieza con "${find}".`);
  return t;
};
const langNote = noteText('Transferring, wrong language').replace(/French/g, '{lang}');
const notes = [
  { id: 'n-transfer-it', label: 'Transferir · IT', text: noteText('Transferring, IT issues') },
  { id: 'n-transfer-lang', label: 'Transferir · idioma', text: langNote },
  { id: 'n-transfer-long', label: 'Transferir · +90 min', text: noteText('Transferring, long call') },
  { id: 'n-transfer-conflict', label: 'Transferir · conflicto', text: noteText('Transferring, conflict') },
  { id: 'n-transfer-gender', label: 'Transferir · otro intérprete', text: noteText('Transferring, provider requests') },
  { id: 'n-shadowing', label: 'Shadowing', text: noteText('Shadowing, LEP') },
  { id: 'n-side-conversations', label: 'Conversaciones laterales', text: noteText('Provider is not letting me interpret') },
  { id: 'n-tools', label: 'No me dejan usar mis herramientas', text: noteText('Provider did not let me use my tools') },
  { id: 'n-second-patient', label: 'Segundo paciente', text: noteText('Second patient').toLowerCase() },
];
// `{lang}` in the wrong-language note must stay a placeholder: the coach fills it in.

// ---------------------------------------------------------------------------------------------
// Library: sections, items, exam questions, glossary
// ---------------------------------------------------------------------------------------------
const libHtml = read(libraryPath);
const start = libHtml.indexOf('const SECTIONS = [');
const end = libHtml.indexOf('/* ===================== LÓGICA');
if (start < 0 || end < 0) throw new Error('La Biblioteca no tiene el formato esperado.');
const lib = vm.runInNewContext(`${libHtml.slice(start, end)}\n({SECTIONS, ITEMS, EXAM, GLOS_RAW, G})`, {}, { timeout: 5000 });

const libSections = lib.SECTIONS.map((s) => ({ id: `b-${s.id}`, title: s.title, lead: s.lead }));
libSections.push({ id: 'b-examen', title: 'Preguntas de examen', lead: 'Preguntas y respuestas de repaso de la Biblioteca.' });

const libItems = lib.ITEMS.map((it) => ({
  id: `b-${it.sec}-${it.id}`,
  section: `b-${it.sec}`,
  title: it.title,
  tags: it.tags ?? '',
  src: it.src,
  html: String(it.body).replace(/\s+/g, ' ').trim(),
}));
const escHtml = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
lib.EXAM.forEach(([sec, q, a, key, date], i) => {
  libItems.push({
    id: `b-examen-${i + 1}`,
    section: 'b-examen',
    title: q,
    tags: `examen pregunta ${sec} ${key}`,
    src: date,
    html: `<p>${escHtml(a)}</p>`,
  });
});

const glossary = lib.GLOS_RAW.split(';').map((r) => {
  const [sys, en, es] = r.split('|');
  return { en: en.trim(), es: es.trim(), sys };
});

const EXPAND = {
  CAD: 'coronary artery disease', CBC: 'complete blood count', COPD: 'chronic obstructive pulmonary disease',
  CPR: 'cardiopulmonary resuscitation', DNA: 'deoxyribonucleic acid', EKG: 'electrocardiogram', HIV: 'human immunodeficiency virus',
  TB: 'tuberculosis', STDs: 'sexually transmitted diseases', UTI: 'urinary tract infection', IUD: 'intrauterine device',
  OGTT: 'oral glucose tolerance test', ADHD: 'attention-deficit/hyperactivity disorder', BMI: 'body mass index',
  CTS: 'carpal tunnel syndrome', EMG: 'electromyography', MRI: 'magnetic resonance imaging', PTSD: 'post-traumatic stress disorder',
  IBS: 'irritable bowel syndrome', ENT: 'ear, nose and throat', 'OB-GYN': 'obstetrician-gynecologist', ALS: 'amyotrophic lateral sclerosis',
  MS: 'multiple sclerosis', CSF: 'cerebrospinal fluid', CNS: 'central nervous system', SAH: 'subarachnoid hemorrhage', HPV: 'human papillomavirus',
};
const acronyms = [];
const seen = new Set();
for (const g of glossary) {
  let abbr = null;
  let en = g.en;
  let es = g.es;
  if (/^[A-Z][A-Z0-9.-]{1,7}s?$/.test(g.en)) {
    abbr = g.en;
  } else {
    // "Multiple sclerosis (MS)" -> abbr MS, English "Multiple sclerosis"
    const m = g.en.match(/^(.*?)\s*\(([A-Z]{2,6})\)$/);
    if (m) {
      abbr = m[2];
      en = m[1];
      es = g.es.replace(/\s*\([A-Z]{2,6}\)\s*$/, '');
    }
  }
  if (!abbr || seen.has(abbr)) continue;
  seen.add(abbr);
  acronyms.push({ abbr, en: abbr === g.en ? (EXPAND[abbr] ?? '') : en, es });
}

// ---------------------------------------------------------------------------------------------
// Check: every id the coach asks for exists in the pack
// ---------------------------------------------------------------------------------------------
const rulesSrc = read(resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../src/coach/rules.ts'));
const { NODES } = await import(new URL('../src/ruta/graph.ts', import.meta.url).href);
const fromGraph = NODES.flatMap((n) => (n.sections ?? []).flatMap((sec) => sec.actions.map((x) => [x.type, x.id])));
const asked = [...[...rulesSrc.matchAll(/type: '(script|note)', id: '([^']+)'/g)].map((m) => [m[1], m[2]]), ...fromGraph];
const have = { script: new Set(scripts.map((s) => s.id)), note: new Set(notes.map((n) => n.id)) };
const missing = asked.filter(([t, id]) => !have[t].has(id));
if (missing.length) {
  console.error('Faltan en el archivo estos textos que el coach pide:\n' + missing.map(([t, id]) => `  ${t} ${id}`).join('\n'));
  process.exit(1);
}

// Step lists of the call route (protocol details): read from a private file, never from the repository.
let flowSteps = {};
try {
  flowSteps = JSON.parse(read(resolve(dirname(outPath), 'flow-steps.json')));
} catch {
  console.warn('Aviso: no hay private/flow-steps.json; la ruta no mostrará listas de pasos.');
}

const pack = {
  format: 'writethisai-knowledge',
  version: 1,
  name: 'Manual y Biblioteca del intérprete',
  builtAt: new Date().toISOString(),
  scripts,
  notes,
  glossary,
  acronyms,
  sections: [...sections, ...libSections],
  manual: [...items, ...libItems],
  flowSteps,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(pack));
const kb = (Buffer.byteLength(JSON.stringify(pack)) / 1024).toFixed(0);
console.log(
  `Listo: ${outPath} (${kb} KB)\n` +
    `  ${scripts.length} frases, ${notes.length} notas, ${glossary.length} términos, ${acronyms.length} siglas,\n` +
    `  ${pack.sections.length} secciones, ${pack.manual.length} apartados. El coach pide ${asked.length} textos: todos presentes.`,
);
