// Detection rules. Each rule reads one transcribed segment and may return suggestions.
// They are deliberately conservative: a suggestion can be dismissed, but a missed one is
// silent, so patterns lean on explicit phrases rather than on guesses.

import type { Hit, Lang, SegmentInput } from './types.ts';

const MIN = 60_000;

// ---------- Helpers ----------

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The matched words, trimmed to something that fits in a row. */
const quote = (m: RegExpMatchArray | null) => (m ? clean(m[0]).slice(0, 70) : undefined);

// ---------- Hold ----------

const HOLD_EN =
  /\b(hold on|hold please|one (moment|second|sec|minute|min)|just a (moment|second|sec|minute|min)|give me a (moment|second|sec|minute|min)|bear with me|hang on|hang tight|be right back|(i'?ll|i will) be (right )?back|let me (step out|go check|go get|go find|check on|grab|run)|stepping out|step out|excuse me for a (moment|second|minute)|stay on the line|don'?t hang up)\b/i;
const HOLD_ES = /\b(un momento|un momentito|un segundito|no cuelgue|ahorita (vengo|regreso)|ya vengo|permítame un momento|espéreme)\b/i;

export function holdRule(s: SegmentInput): Hit | null {
  const m = s.text.match(s.lang === 'en' ? HOLD_EN : HOLD_ES);
  if (!m) return null;
  return {
    ruleId: 'hold',
    kind: 'notes',
    severity: 'info',
    title: `Posible hold: «${quote(m)}»`,
    detail:
      'Si se aleja del teléfono, dices el script de espera, apagas tu cámara y audio, y anotas en Notes la hora de inicio y la de fin. ' +
      'Esperas hasta 10 minutos (15 en emergencias); si piden más, deben refrescar la llamada cada 10 minutos.',
    trigger: quote(m),
    actions: [
      { type: 'script', id: 'hold-patient', label: 'Script de espera · al paciente' },
      { type: 'script', id: 'hold-provider', label: 'Script de espera · al proveedor' },
    ],
    key: 'hold',
    cooldownMs: 3 * MIN,
  };
}

// ---------- Transfers ----------

const GENDER_EN =
  /\b((female|male|woman|man|women|men|lady|guy) interpreter|interpreter (who is|that is|that'?s) (a )?(female|male|woman|man)|prefer(s)? (a )?(female|male|woman|man)\b|(get|have|find) (me )?(a )?(female|male|woman|man) (interpreter|translator))/i;
const GENDER_ES = /\b(int[ée]rprete (mujer|hombre|femenin[oa]|masculin[oa])|(quiero|prefiero|necesito) (una )?(mujer|hombre) (de|como) int[ée]rprete)\b/i;

export function transferGenderRule(s: SegmentInput): Hit | null {
  const m = s.text.match(s.lang === 'en' ? GENDER_EN : GENDER_ES);
  if (!m) return null;
  return {
    ruleId: 'transfer-gender',
    kind: 'notes',
    severity: 'warn',
    title: 'Piden otro intérprete (mujer u hombre)',
    detail:
      'Es uno de los 5 casos en que se transfiere. Escribe la nota, despide a ambas partes en ambos idiomas, elige Operator (audio si es OPI), pulsa Transfer y, cuando aparezca el operador, End Call. ' +
      'No lo tomes como algo personal: pasa mucho en agresión sexual, violencia doméstica y ginecología.',
    trigger: quote(m),
    actions: [
      { type: 'note', id: 'n-transfer-gender', label: 'Nota para Martti' },
      { type: 'script', id: 'close-patient', label: 'Despedida · al paciente' },
    ],
    key: 'transfer-gender',
  };
}

/** Language names the provider or patient may mention, in English and Spanish. */
const LANGS: [RegExp, string][] = [
  [/\bfrench\b|\bfranc[ée]s\b/i, 'French'],
  [/\bportuguese\b|\bportugu[ée]s\b/i, 'Portuguese'],
  [/\bhaitian creole\b|\bcreole\b|\bcriollo\b/i, 'Haitian Creole'],
  [/\bitalian\b|\bitaliano\b/i, 'Italian'],
  [/\bgerman\b|\balem[áa]n\b/i, 'German'],
  [/\brussian\b|\bruso\b/i, 'Russian'],
  [/\bmandarin\b|\bmandar[ií]n\b/i, 'Mandarin'],
  [/\bcantonese\b|\bcanton[ée]s\b/i, 'Cantonese'],
  [/\bchinese\b|\bchino\b/i, 'Chinese'],
  [/\bvietnamese\b|\bvietnamita\b/i, 'Vietnamese'],
  [/\barabic\b|\b[áa]rabe\b/i, 'Arabic'],
  [/\bkorean\b|\bcoreano\b/i, 'Korean'],
  [/\bjapanese\b|\bjapon[ée]s\b/i, 'Japanese'],
  [/\btagalog\b|\btagalo\b/i, 'Tagalog'],
  [/\bhindi\b/i, 'Hindi'],
  [/\bpolish\b|\bpolaco\b/i, 'Polish'],
  [/\bfarsi\b|\bpersian\b|\bpersa\b/i, 'Farsi'],
  [/\bhmong\b/i, 'Hmong'],
  [/\bsomali\b|\bsomal[ií]\b/i, 'Somali'],
  [/\bamharic\b|\bam[áa]rico\b/i, 'Amharic'],
  [/\bswahili\b|\bsuajili\b/i, 'Swahili'],
  [/\bnepali\b|\bnepal[ií]\b/i, 'Nepali'],
  [/\bturkish\b|\bturco\b/i, 'Turkish'],
  [/\bukrainian\b|\bucraniano\b/i, 'Ukrainian'],
  [/\bbengali\b|\bbengal[ií]\b/i, 'Bengali'],
  [/\burdu\b/i, 'Urdu'],
  [/\bpunjabi\b|\bpanyab[ií]\b/i, 'Punjabi'],
];
const SPEAKS_EN = /\b(speaks?|speaking|only speaks?|is speaking|primary language is|language is|needs? an?|need an?|this is|that'?s|that is|it'?s|it is)\b/i;
const SPEAKS_ES = /\b(hablo|habla|hablamos|mi idioma es|su idioma es|idioma|lengua)\b/i;
const NO_SPANISH = /\b(no hablo espa[ñn]ol|no entiendo espa[ñn]ol|i don'?t speak spanish|doesn'?t speak spanish|does not speak spanish|not spanish|wrong language)\b/i;

export function transferLanguageRule(s: SegmentInput): Hit | null {
  const hasSpeaks = (s.lang === 'en' ? SPEAKS_EN : SPEAKS_ES).test(s.text) || NO_SPANISH.test(s.text);
  if (!hasSpeaks) return null;
  const found = LANGS.find(([re]) => re.test(s.text));
  const noSpanish = NO_SPANISH.test(s.text);
  if (!found && !noSpanish) return null;
  const language = found ? found[1] : 'X';
  return {
    ruleId: 'transfer-language',
    kind: 'notes',
    severity: 'warn',
    title: found ? `Posible idioma equivocado: ${language}` : 'El paciente dice que no habla español',
    detail:
      'Si el paciente no habla español hay que transferir, aunque tú hables ese idioma: no fuiste contratado ni entrenado para él. ' +
      'Con portugués y algo de español, igual se transfiere (autonomía comunicativa). ' +
      (found ? '' : 'Pon el idioma real en la nota antes de transferir.'),
    trigger: quote(s.text.match(NO_SPANISH) ?? s.text.match(found ? found[0] : /./)),
    actions: [{ type: 'note', id: 'n-transfer-lang', label: 'Nota para Martti', fill: { lang: language } }],
    key: `transfer-language-${language}`,
  };
}

// ---------- Provider will not let you work ----------

const NO_INTERPRET =
  /\b((don'?t|do not|no need to|stop|you (don'?t|do not) (need|have) to|there'?s no need to|no tienes que|no hace falta) (interpret|translate|interpretar|traducir)|(no|not) (interpretes|traduzcas)|don'?t translate (that|this)|skip (that|this))\b/i;

export function noInterpretRule(s: SegmentInput): Hit | null {
  const m = s.text.match(NO_INTERPRET);
  if (!m) return null;
  return {
    ruleId: 'no-interpret',
    kind: 'notes',
    severity: 'warn',
    title: 'Te piden no interpretar algo',
    detail:
      'Recuérdale con respeto que tu trabajo es interpretar todo lo que se dice. Dile lo mismo al paciente en español (transparencia). ' +
      'Si insiste: nota en Notes, avisa a tu supervisor y reporta la llamada en el Call Issue Tracker.',
    trigger: quote(m),
    actions: [
      { type: 'script', id: 'provider-obligation', label: 'Qué decir · al proveedor' },
      { type: 'note', id: 'n-side-conversations', label: 'Nota: conversaciones laterales' },
      { type: 'note', id: 'n-tools', label: 'Nota: no me dejan usar mis herramientas' },
    ],
    key: 'no-interpret',
    cooldownMs: 5 * MIN,
  };
}

// ---------- Side conversation ----------

const SIDE_HEALTH = /\bthe patient (is|has|was|came|presents|states|reports|complains|denies|says|had|will|needs|got)\b/i;

export function sideConversationRule(s: SegmentInput): Hit | null {
  if (s.lang !== 'en') return null;
  const m = s.text.match(SIDE_HEALTH);
  if (!m) return null;
  return {
    ruleId: 'side-conversation',
    kind: 'flow',
    severity: 'info',
    title: 'Posible conversación lateral sobre la salud del paciente',
    detail:
      'Si el proveedor habla con un colega, se interpreta (transparencia). No hay tiempo de hacerlo todo: da un resumen de los puntos clave a ambas partes. ' +
      'Nunca preguntes "¿quiere que interprete esto?". Al terminar, avisa al proveedor de que interpretaste un resumen.',
    trigger: quote(m),
    actions: [
      { type: 'script', id: 'side-health-patient', label: 'Aviso · al paciente' },
      { type: 'script', id: 'side-health-provider', label: 'Aviso · al proveedor' },
      { type: 'note', id: 'n-side-conversations', label: 'Si no te dejan: nota' },
    ],
    key: 'side-conversation',
    cooldownMs: 4 * MIN,
  };
}

// ---------- "Do you understand each other?" (shadowing) ----------

const UNDERSTAND_EN =
  /\b(do you|can you|did you) (speak|understand) (any |some |a little |a bit of )?english\b|\b(she|he|they|patient)('s| is| are)? (understand|speak)s? (some |a little |a bit of |good |pretty good )?english\b|\b(don'?t|do not) need (the |an? )?interpreter\b|\bno need for (the |an? )?interpreter\b/i;
const UNDERSTAND_ES = /\b(hablo|entiendo) (un poco de |algo de |bien el )?ingl[ée]s\b|\bno necesito (el |un )?int[ée]rprete\b/i;

export function shadowingRule(s: SegmentInput): Hit | null {
  const m = s.text.match(s.lang === 'en' ? UNDERSTAND_EN : UNDERSTAND_ES);
  if (!m) return null;
  return {
    ruleId: 'shadowing',
    kind: 'flow',
    severity: 'info',
    title: 'Parece que se entienden sin ti: ¿shadowing?',
    detail:
      'Pregúntales si necesitan interpretación. Si dicen que no: cierre en los dos idiomas y te desconectas. Si te piden quedarte: anota el motivo y toma notas todo el tiempo. ' +
      'No hagas shadowing si: el paciente habla inglés pero viene con un acompañante LEP; un acompañante que habla inglés le habla directo al proveedor delante del paciente; hay señales de malentendido; o un familiar interpreta mal.',
    trigger: quote(m),
    actions: [
      { type: 'script', id: 'shadow-ask', label: 'Qué preguntar' },
      { type: 'note', id: 'n-shadowing', label: 'Nota para Martti' },
    ],
    key: 'shadowing',
    cooldownMs: 10 * MIN,
  };
}

// ---------- Dial-out ----------

const DIAL_EN =
  /\bdial[- ]?out\b|\b(call|phone|dial|ring|reach|contact)\b[^.?!]{0,40}\b(the patient|her|him|them|mom|mother|dad|father|husband|wife|son|daughter|parents?|guardian|family|caregiver|relative|sister|brother|pharmacy)\b|\b(we need to|i need (you )?to|let'?s|can you|could you|going to|gonna) (call|dial)\b/i;

export function dialOutRule(s: SegmentInput): Hit | null {
  if (s.lang !== 'en') return null;
  const m = s.text.match(DIAL_EN);
  if (!m) return null;
  return {
    ruleId: 'dial-out',
    kind: 'flow',
    severity: 'info',
    title: 'Posible dial-out: antes de marcar, pregunta esto',
    detail:
      'Pide el nombre (el apellido, deletreado fonético), el teléfono (verificado), qué decir si contesta una contestadora, el número de callback y cómo presentar al proveedor. ' +
      'En el sistema: Call Handling → Third party → Add to Call una sola vez. Nunca pongas a nadie en hold físico. Si es otro paciente, escribe en Notes "second patient" solo si el sistema pide la información.',
    trigger: quote(m),
    actions: [
      { type: 'script', id: 'dialout-intro-q', label: '¿Presento o hacemos dial-out?' },
      { type: 'script', id: 'dialout-name', label: 'Nombre' },
      { type: 'script', id: 'dialout-phone', label: 'Teléfono' },
      { type: 'script', id: 'dialout-voicemail', label: 'Contestadora' },
      { type: 'script', id: 'dialout-callback', label: 'Callback' },
      { type: 'script', id: 'dialout-introduce', label: 'Cómo presentarlo' },
      { type: 'note', id: 'n-second-patient', label: 'Nota: segundo paciente' },
    ],
    key: 'dial-out',
    cooldownMs: 6 * MIN,
  };
}

// ---------- Names and medications: ask to spell ----------

const NAME_WORD = "[A-ZÁÉÍÓÚÑ][\\p{L}'’-]+";
const NAME_EN = new RegExp(`\\b(?:last name|surname|family name|first name|patient'?s name|my name|his name|her name|name)\\s+(?:is|are)\\s+(${NAME_WORD}(?:\\s+${NAME_WORD}){0,2})`, 'u');
const NAME_ES = new RegExp(`\\b(?:me llamo|mi nombre es|mi apellido es|el apellido es|su apellido es|se apellida|se llama|el nombre es)\\s+(${NAME_WORD}(?:\\s+${NAME_WORD}){0,2})`, 'u');
const NOT_NAMES = new Set(['The', 'This', 'That', 'Yes', 'No', 'Okay', 'Sí', 'Si', 'El', 'La', 'Un', 'Una', 'Mi', 'Su']);

export function spellNameRule(s: SegmentInput): Hit | null {
  const m = s.text.match(s.lang === 'en' ? NAME_EN : NAME_ES);
  if (!m) return null;
  const name = clean(m[1]);
  if (NOT_NAMES.has(name)) return null;
  const toProvider = s.lang === 'es'; // the patient said it: you ask the patient (the provider waits)
  return {
    ruleId: 'spell-name',
    kind: 'help',
    severity: 'info',
    title: `Nombre dicho: «${name}». Pide el deletreo`,
    detail: 'Para apellidos, pide el deletreo fonético (S as in Silver, I as in Injection…). Habla primero con quien va a esperar y luego pide a la otra parte.',
    trigger: name,
    actions: toProvider
      ? [
          { type: 'script', id: 'help-spell-patient-pre', label: 'Primero · al proveedor' },
          { type: 'script', id: 'help-spell-patient', label: 'Luego · al paciente' },
        ]
      : [
          { type: 'script', id: 'help-spell-provider-pre', label: 'Primero · al paciente' },
          { type: 'script', id: 'help-spell-surname', label: 'Luego · al proveedor (fonético)' },
        ],
    key: `name-${name.toLowerCase()}`,
    cooldownMs: 2 * MIN,
  };
}

/** Common medicines (English and Spanish) plus endings typical of drug names. */
const MED_NAMES =
  'acetaminophen|paracetamol|acetaminof[eé]n|aspirin|aspirina|ibuprofen|ibuprofeno|naproxen|naproxeno|metformin|metformina|insulin|insulina|lisinopril|losartan|losart[aá]n|amlodipine|amlodipino|atorvastatin|atorvastatina|simvastatin|simvastatina|omeprazole|omeprazol|levothyroxine|levotiroxina|warfarin|warfarina|clopidogrel|prednisone|prednisona|gabapentin|gabapentina|tramadol|morphine|morfina|codeine|code[ií]na|oxycodone|oxicodona|hydrocodone|hidrocodona|albuterol|salbutamol|furosemide|furosemida|metoprolol|carvedilol|sertraline|sertralina|fluoxetine|fluoxetina|alprazolam|lorazepam|diazepam|zolpidem|ondansetron|ondansetr[oó]n|tylenol|advil|motrin|aleve|zoloft|lipitor|xanax|ativan|zofran|augmentin|keflex|bactrim|ozempic|eliquis|xarelto|plavix|coumadin';
const MED_ENDINGS = '[a-z]{3,}(?:cillin|cilina|mycin|micina|floxacin|floxacino|cycline|ciclina|pril|sartan|sart[aá]n|olol|dipine|dipino|statin|statina|prazole|prazol|tidine|tidina|formin|formina|gliptin|zepam|zolam|triptan|setron|profen|profeno|coxib|parin|xaban|gatran)';
const MED_RE = new RegExp(`\\b(${MED_NAMES}|${MED_ENDINGS})\\b`, 'gi');

/** Every medicine named in a text (lower-case, no repeats). */
export function findMeds(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(MED_RE)) out.add(m[1].toLowerCase());
  return [...out];
}

export function spellMedRule(s: SegmentInput): Hit[] {
  return findMeds(s.text).map((med): Hit => {
    const patient = s.lang === 'es';
    return {
      ruleId: 'spell-med',
      kind: 'help',
      severity: 'info',
      title: `Medicamento: «${med}». Si dudas, pide el deletreo`,
      detail: 'Con los medicamentos pide deletreo, no repetición: al repetir lo dicen más rápido. Verifica también la dosis y la frecuencia.',
      trigger: med,
      actions: patient
        ? [
            { type: 'script', id: 'help-spell-patient-pre', label: 'Primero · al proveedor' },
            { type: 'script', id: 'help-spell-patient', label: 'Luego · al paciente' },
          ]
        : [
            { type: 'script', id: 'help-spell-provider-pre', label: 'Primero · al paciente' },
            { type: 'script', id: 'help-spell-provider', label: 'Luego · al proveedor' },
          ],
      key: `med-${med}`,
    };
  });
}

// ---------- Long speech, overlap, audio ----------

export const LONG_TURN_MS = 25_000;

export function longSpeechRule(s: SegmentInput): Hit | null {
  if (s.turnMs < LONG_TURN_MS) return null;
  const provider = s.lang === 'en';
  return {
    ruleId: 'long-speech',
    kind: 'help',
    severity: 'info',
    title: `${provider ? 'El proveedor' : 'El paciente'} lleva ${Math.round(s.turnMs / 1000)} s seguidos: pide frases más cortas`,
    detail: 'Si no puedes retener el mensaje, interrumpe con el proceso de siempre: identifícate, habla primero con quien va a esperar y reanuda enseguida.',
    actions: provider
      ? [
          { type: 'script', id: 'help-short-provider-pre', label: 'Primero · al paciente' },
          { type: 'script', id: 'help-short-provider', label: 'Luego · al proveedor' },
        ]
      : [
          { type: 'script', id: 'help-short-patient-pre', label: 'Primero · al proveedor' },
          { type: 'script', id: 'help-short-patient', label: 'Luego · al paciente' },
        ],
    key: `long-${provider ? 'p' : 'l'}`,
    cooldownMs: 3 * MIN,
  };
}

/** Rules that look at a short window of recent segments rather than a single one. */
export interface RecentSeg {
  lang: Lang;
  startMs: number;
  endMs: number;
  lowConfidence: boolean;
  looped: boolean;
}

export function overlapRule(recent: RecentSeg[]): Hit | null {
  const w = recent.filter((r) => r.endMs >= recent[recent.length - 1].endMs - 12_000);
  let flips = 0;
  for (let i = 1; i < w.length; i++) if (w[i].lang !== w[i - 1].lang && w[i].startMs - w[i - 1].endMs < 1500) flips++;
  if (flips < 3) return null;
  return {
    ruleId: 'overlap',
    kind: 'help',
    severity: 'info',
    title: 'Se están hablando encima: recuérdales los turnos',
    detail: 'Explica con cortesía que deben tomar turnos para que no se pierda nada. Si te interrumpen mientras interpretas, guarda silencio, deja que terminen, sigue anotando y luego interpreta.',
    actions: [
      { type: 'script', id: 'help-turns-patient', label: 'Al paciente' },
      { type: 'script', id: 'help-turns-provider', label: 'Al proveedor' },
    ],
    key: 'overlap',
    cooldownMs: 4 * MIN,
  };
}

export function audioRule(recent: RecentSeg[]): Hit | null {
  const last = recent.slice(-6);
  if (last.length < 4) return null;
  const bad = last.filter((r) => r.lowConfidence || r.looped).length;
  if (bad < 3) return null;
  return {
    ruleId: 'audio',
    kind: 'help',
    severity: 'warn',
    title: 'El audio parece difícil: avisa y propón una solución',
    detail:
      'Avisa a las dos partes qué esperar (más pausas, verificaciones, repeticiones). Soluciones: subir el volumen, poner o quitar el altavoz, que hablen más fuerte o se muevan a un lugar silencioso, acercar el dispositivo, ' +
      'o de tu lado apagar la cámara, salir y volver a entrar o reconectar los audífonos. Si nada funciona: permiso del supervisor y transferir (nota de IT).',
    actions: [
      { type: 'script', id: 'audio-patient', label: 'Al paciente' },
      { type: 'script', id: 'audio-provider', label: 'Al proveedor' },
      { type: 'note', id: 'n-transfer-it', label: 'Si transfieres: nota' },
    ],
    key: 'audio',
    cooldownMs: 5 * MIN,
  };
}

// ---------- Care and privacy ----------

const ALLERGY_EN = /\ballerg(?:ic|y|ies)\s+(?:to\s+)?([a-z][\p{L}'-]+(?:\s+[a-z][\p{L}'-]+){0,1})/iu;
const ALLERGY_ES = /\bal[ée]rgic[oa]s?\s+(?:a\s+(?:la\s+|las\s+|el\s+|los\s+)?|al\s+)([\p{L}'-]+(?:\s+[\p{L}'-]+)?)/iu;
const NOT_ALLERGENS = new Set(['anything', 'something', 'any', 'nothing', 'everything', 'food', 'foods', 'medications', 'medication', 'medicines', 'medicine', 'drugs', 'algo', 'nada', 'todo', 'medicamentos', 'medicamento', 'medicinas', 'alimentos']);

/** Drug families, so an allergy to one member warns about the others. */
const FAMILIES: Record<string, { label: string; members: string[] }> = {
  penicillin: { label: 'penicilina', members: ['penicillin', 'penicilina', 'amoxicillin', 'amoxicilina', 'ampicillin', 'ampicilina', 'augmentin', 'dicloxacillin', 'piperacillin', 'penicillins'] },
  sulfa: { label: 'sulfas', members: ['sulfa', 'sulfonamide', 'sulfonamides', 'sulfonamidas', 'bactrim', 'sulfamethoxazole', 'trimethoprim', 'sulfas'] },
  nsaid: { label: 'antiinflamatorios (AINE)', members: ['nsaid', 'nsaids', 'aine', 'ibuprofen', 'ibuprofeno', 'naproxen', 'naproxeno', 'aspirin', 'aspirina', 'advil', 'motrin', 'aleve', 'diclofenac', 'diclofenaco', 'ketorolac'] },
  cephalosporin: { label: 'cefalosporinas', members: ['cephalexin', 'cefalexina', 'keflex', 'ceftriaxone', 'ceftriaxona', 'cefuroxime', 'cefazolin', 'cefdinir', 'cephalosporin', 'cefalosporinas'] },
  opioid: { label: 'opioides', members: ['codeine', 'codeína', 'codeina', 'morphine', 'morfina', 'hydrocodone', 'hidrocodona', 'oxycodone', 'oxicodona', 'tramadol', 'fentanyl', 'fentanilo', 'percocet', 'vicodin', 'opioids', 'opioides'] },
  latex: { label: 'látex', members: ['latex', 'látex'] },
  iodine: { label: 'yodo o contraste', members: ['iodine', 'yodo', 'contrast', 'contraste'] },
};

export function familyOf(word: string): string | null {
  const w = word.toLowerCase();
  for (const [id, f] of Object.entries(FAMILIES)) if (f.members.includes(w)) return id;
  return null;
}
export const familyLabel = (id: string) => FAMILIES[id]?.label ?? id;

export interface AllergyHit {
  allergen: string;
  family: string | null;
}

/** Allergies stated in a segment (the allergen word and its family, if known). */
export function findAllergies(s: SegmentInput): AllergyHit[] {
  const m = s.text.match(s.lang === 'en' ? ALLERGY_EN : ALLERGY_ES);
  if (!m) return [];
  const words = clean(m[1]).split(' ');
  const first = words[0].toLowerCase();
  if (NOT_ALLERGENS.has(first)) return [];
  const family = words.map(familyOf).find(Boolean) ?? null;
  return [{ allergen: words.join(' ').toLowerCase(), family }];
}

export function allergyHit(a: AllergyHit): Hit {
  return {
    ruleId: 'allergy',
    kind: 'safety',
    severity: 'info',
    title: `Alergia mencionada: ${a.allergen}`,
    detail: 'Si luego recetan algo de la misma familia, avísales: recordar una alergia al proveedor es el caso más común en que se justifica abogar por el paciente.',
    trigger: a.allergen,
    actions: [{ type: 'text', label: 'Insertar en notas', text: `Alergia: ${a.allergen}` }],
    key: `allergy-${a.allergen}`,
  };
}

export function allergyConflictHit(med: string, allergen: string, family: string): Hit {
  const label = familyLabel(family);
  return {
    ruleId: 'allergy-conflict',
    kind: 'safety',
    severity: 'alert',
    title: `Posible conflicto: «${med}» y la alergia a ${allergen}`,
    detail:
      `Antes se mencionó una alergia a ${allergen} y «${med}» es de la misma familia (${label}). ` +
      'Si el proveedor no lo notó, es el caso en que se justifica intervenir: informa primero al paciente y luego al proveedor (transparencia) y deja constancia si corresponde.',
    trigger: med,
    actions: [
      { type: 'text', label: 'Al paciente (ES)', lang: 'es', text: `Habla el intérprete. Antes se mencionó una alergia a ${allergen}.` },
      { type: 'text', label: 'Al proveedor (EN)', lang: 'en', text: `This is the interpreter speaking. An allergy to ${allergen} was mentioned earlier.` },
    ],
    key: `allergy-conflict-${med}-${allergen}`,
  };
}

const VIOLENCE_EN =
  /\b(abus(e|ed|es|ing|ive)|domestic violence|hit(s|ting)? (me|her|him|us)|beat(s|ing)? (me|her|him)|beaten|threaten(s|ed|ing)|rape[d]?|sexual(ly)? assault(ed)?|kill (myself|herself|himself)|suicid\w*|want(s)? to die|hurt(ing)? (myself|herself|himself)|self[- ]harm)\b/i;
const VIOLENCE_ES =
  /\b(me pega|me golpea|me golpe[oó]|me maltrata|violencia dom[ée]stica|abuso|abus[oó]|me amenaza|me amenaz[oó]|me viol[oó]|violaci[oó]n|quiero morir|me quiero morir|quitarme la vida|suicid\w*|hacerme da[ñn]o|lastimarme)\b/i;

export function violenceRule(s: SegmentInput): Hit | null {
  const m = s.text.match(s.lang === 'en' ? VIOLENCE_EN : VIOLENCE_ES);
  if (!m) return null;
  const patient = s.lang === 'es';
  return {
    ruleId: 'violence',
    kind: 'safety',
    severity: patient ? 'alert' : 'warn',
    title: patient ? `El paciente menciona un tema grave: «${quote(m)}»` : `Tema sensible en la conversación: «${quote(m)}»`,
    detail:
      'Interpreta fiel y sin suavizar (autonomía comunicativa). Si la seguridad, la salud o la vida de alguien está en riesgo inminente, informa a la otra parte. ' +
      'Si la llamada se corta, avisa de inmediato al supervisor y reporta en el Call Issue Tracker. Una pregunta de tamizaje del proveedor es normal: solo es una alerta de que viene un tema delicado.',
    trigger: quote(m),
    actions: [],
    key: `violence-${s.lang}`,
    cooldownMs: 10 * MIN,
  };
}

const OTHER_PATIENT = /\b(another|other|the next|the last|a different) patient\b|\bpatient in (room|bed) \w+\b|\b(otro|otra) paciente\b/i;

export function otherPatientRule(s: SegmentInput): Hit | null {
  const m = s.text.match(OTHER_PATIENT);
  if (!m) return null;
  return {
    ruleId: 'other-patient',
    kind: 'hipaa',
    severity: 'warn',
    title: 'Mencionan a otro paciente',
    detail:
      'Si hablan de otro paciente, no lo interpretes y avisa al paciente (transparencia). Si ya empezaste, sé transparente y documenta. ' +
      'Excepción: un dial-out o un segundo paciente que el proveedor te pidió atender.',
    trigger: quote(m),
    actions: [],
    key: 'other-patient',
    cooldownMs: 5 * MIN,
  };
}

const TO_INTERPRETER_EN = /\binterpreter\b/i;
const ADDRESS_EN = /\b(your|you'?re|do you|are you|can you|could you|would you|what do you|where are you|tell me)\b/i;
const NOT_ADDRESS = /\b(thank(s| you)|can you (hear|see) me|are you there|are you ready)\b/i;
const TO_INTERPRETER_ES = /\bint[ée]rprete\b/i;
const ADDRESS_ES = /\b(usted|t[uú]|tu|su nombre|¿(puedes|puede)|¿(eres|es) usted)\b/i;

export function addressedToInterpreterRule(s: SegmentInput): Hit | null {
  const sentences = s.text.split(/(?<=[.?!])\s+/);
  for (const sent of sentences) {
    const en = s.lang === 'en';
    if (!(en ? TO_INTERPRETER_EN : TO_INTERPRETER_ES).test(sent)) continue;
    if (!(en ? ADDRESS_EN : ADDRESS_ES).test(sent) || NOT_ADDRESS.test(sent)) continue;
    const personal = /\b(last name|surname|located|location|where|phone|number|email|facebook|instagram|whatsapp|city|country|apellido|ubicad|dónde|teléfono|correo)\b/i.test(sent);
    const opinion = /\b(think|opinion|recommend|advice|should|opina|recomienda|aconseja|haría)\b/i.test(sent);
    return {
      ruleId: 'addressed-to-interpreter',
      kind: 'hipaa',
      severity: 'warn',
      title: 'Parece que te hablan a ti, el intérprete',
      detail: personal
        ? 'No conversas con ellos (imparcialidad). Con datos personales: solo tu nombre y tu ID; nunca tu apellido ni tu ubicación.'
        : opinion
          ? 'No opines ni aconsejes: pide con respeto que se dirijan entre ellos. Es una de las razones para intervenir.'
          : 'No conversas con ellos (imparcialidad): recuérdales que se dirijan directamente el uno al otro.',
      trigger: quote([clean(sent)] as unknown as RegExpMatchArray),
      actions: [{ type: 'script', id: 'direct-speech', label: 'Qué decir · al proveedor' }],
      key: 'addressed',
      cooldownMs: 4 * MIN,
    };
  }
  return null;
}

const WITNESS = /\b(witness|consent form|sign (here|below|the form|as a witness)|signature)\b|\b(testigo|consentimiento|firme aqu[ií]|firma aqu[ií])\b/i;
const SIGHT = /\b(read|translate|interpret) (this|the|that) (form|document|paper|letter|consent|instructions|sheet)\b|\b(lea|leer|traduzca|traducir) (este|el|esta|la) (formulario|documento|papel|carta|hoja)\b/i;

export function documentsRule(s: SegmentInput): Hit | null {
  const sight = s.text.match(SIGHT);
  if (sight) {
    return {
      ruleId: 'sight-translation',
      kind: 'flow',
      severity: 'info',
      title: 'Piden leer o traducir un documento',
      detail:
        'Por video no se traduce a la vista un documento Complejo, con terminología Avanzada, Legal o Larga (más de 2 páginas: modelo CALL). Pide que el proveedor lo resuma, lo explique o lo lea en frases cortas.',
      trigger: quote(sight),
      actions: [],
      key: 'sight',
      cooldownMs: 5 * MIN,
    };
  }
  const w = s.text.match(WITNESS);
  if (!w) return null;
  return {
    ruleId: 'consent-witness',
    kind: 'hipaa',
    severity: 'info',
    title: 'Formulario o firma: no puedes ser testigo',
    detail: 'En un formulario de consentimiento nunca des tu apellido ni tu ubicación (solo nombre e ID) y no puedes ser testigo: trabajamos con memoria a corto plazo.',
    trigger: quote(w),
    actions: [],
    key: 'witness',
    cooldownMs: 5 * MIN,
  };
}

const EMERGENCY_EN = /\b(911|ambulance|code blue|not breathing|can'?t breathe|unresponsive|overdose|cardiac arrest|heart attack|stroke|seizure|chest pain|emergency)\b/i;
const EMERGENCY_ES = /\b(emergencia|ambulancia|no respira|no puedo respirar|dolor de pecho|sobredosis|convulsi[oó]n|infarto|derrame)\b/i;

export function emergencyRule(s: SegmentInput): Hit | null {
  const m = s.text.match(s.lang === 'en' ? EMERGENCY_EN : EMERGENCY_ES);
  if (!m) return null;
  return {
    ruleId: 'emergency',
    kind: 'flow',
    severity: 'info',
    title: `Posible emergencia: «${quote(m)}»`,
    detail:
      'En emergencias el hold puede durar hasta 15 minutos, y se permiten el modo simultáneo o el resumen (último recurso) y la tercera persona si el paciente está confundido. Si usas alguno, deja una nota.',
    trigger: quote(m),
    actions: [],
    key: 'emergency',
    cooldownMs: 15 * MIN,
  };
}

const AGE_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };
const CHILD_EN = /\b(\d{1,2}|one|two|three|four|five|six)[- ]year[- ]old\b|\b(?:is|are|am) (\d{1,2}|one|two|three|four|five|six) years? old\b/i;
const CHILD_ES = /\b(?:tiene|tengo|de|cumple|cumpli[oó])\s+(\d{1,2}|un|una|dos|tres|cuatro|cinco|seis)\s+a[ñn]os?\b/i;

export function childRule(s: SegmentInput): Hit | null {
  const m = s.text.match(s.lang === 'en' ? CHILD_EN : CHILD_ES);
  if (!m) return null;
  const raw = (m[1] ?? m[2] ?? '').toLowerCase();
  const age = /^\d+$/.test(raw) ? Number(raw) : AGE_WORDS[raw];
  if (age === undefined || age < 1 || age > 6) return null;
  return {
    ruleId: 'child',
    kind: 'flow',
    severity: 'info',
    title: `Paciente de ${age} ${age === 1 ? 'año' : 'años'}: menor de 7`,
    detail: 'Con menores de 7 años se permite la tercera persona ("El doctor quiere saber cuántos años tienes"). En pediatría también se permite el resumen como último recurso, con nota.',
    trigger: quote(m),
    actions: [],
    key: 'child',
    cooldownMs: 30 * MIN,
  };
}

// ---------- Closing ----------

const CLOSING =
  /\b(that'?s (all|it)|that will be all|that'?ll be all|nothing else|we'?re (all )?done|you can (go ahead and )?(disconnect|end the call|hang up)|thank you for (your help|calling)|have a (good|great|nice) (day|one|evening|night))\b/i;

export function closingRule(s: SegmentInput): Hit | null {
  if (s.lang !== 'en') return null;
  const m = s.text.match(CLOSING);
  if (!m) return null;
  return {
    ruleId: 'closing',
    kind: 'flow',
    severity: 'info',
    title: 'Parece que cierran la llamada: haz tu cierre',
    detail:
      'Pregunta si necesitan más interpretación (salvo que ya te hayan despedido), agradece, en video pide que califiquen la llamada y en audio repite tu ID, despídete del paciente y cierra. ' +
      'Documenta en Notes lo que corresponda (hold, transferencia, shadowing) antes de cerrar.',
    trigger: quote(m),
    actions: [
      { type: 'script', id: 'close-vri-provider', label: 'Cierre · video (VRI)' },
      { type: 'script', id: 'close-opi-provider', label: 'Cierre · audio (OPI)' },
      { type: 'script', id: 'close-patient', label: 'Despedida · paciente' },
    ],
    key: 'closing',
    cooldownMs: 5 * MIN,
  };
}

/** Every rule that looks at one segment. */
export const SEGMENT_RULES: ((s: SegmentInput) => Hit | Hit[] | null)[] = [
  holdRule,
  transferGenderRule,
  transferLanguageRule,
  noInterpretRule,
  sideConversationRule,
  shadowingRule,
  dialOutRule,
  spellNameRule,
  spellMedRule,
  longSpeechRule,
  violenceRule,
  otherPatientRule,
  addressedToInterpreterRule,
  documentsRule,
  emergencyRule,
  childRule,
  closingRule,
];

/** Rules that look at the recent window. */
export const WINDOW_RULES: ((recent: RecentSeg[]) => Hit | null)[] = [overlapRule, audioRule];

export { cap };
