// Marks the details an interpreter must not get wrong: numbers, doses,
// frequencies, durations, and allergy mentions. Returns plain spans (no HTML)
// so the UI can render them safely with textContent.

export type SpanKind = 'text' | 'data' | 'alert';
export interface Span {
  text: string;
  kind: SpanKind;
}

const NUM_WORDS_EN =
  'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|half';
const NUM_WORDS_ES =
  'una?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|diecis[ée]is|diecisiete|dieciocho|diecinueve|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|doscientos|quinientos|mil|media|medio';
const UNITS =
  'mg|mcg|µg|ml|mL|cc|g|kg|lbs?|%|°[FC]?|units?|unidades|milligrams?|miligramos?|micrograms?|microgramos?|milliliters?|mililitros?|grams?|gramos?|pounds?|libras?|kilos?|degrees?|grados?|puffs?|inhalaciones|tablets?|pills?|pastillas?|tabletas?|capsules?|c[áa]psulas?|drops?|gotas|units?';
const TIME =
  'times? (a|per) (day|week)|veces al d[íi]a|veces (a|por) la semana|once a day|twice a day|daily|al d[íi]a|diari[ao]s?|every \\d+ hours?|cada \\d+ horas?|hours?|horas?|days?|d[íi]as?|weeks?|semanas?|months?|meses|years?|a[ñn]os?';

const DIGITS = '\\d+(?:[.,:]\\d+)?';
const WORD_NUMBER = `(?:${NUM_WORDS_EN}|${NUM_WORDS_ES})(?:[ -](?:${NUM_WORDS_EN}|${NUM_WORDS_ES}|and|y))*`;
// Fixed phrases go first so "once a day" wins over Spanish "once" (eleven).
// Digits are always data. A number *word* only counts when a unit or a time follows it
// ("twenty milligrams", "tres días"): on its own, "una" is just an article ("una medicina").
const DATA_RE = new RegExp(
  `\\b(?:once a day|twice a day|daily|every other day|as needed|before (?:breakfast|meals|bed)|dos veces al d[íi]a|una vez al d[íi]a|cada \\d+ horas|en ayunas|antes de (?:comer|desayunar|dormir))\\b` +
    `|\\b${DIGITS}\\b(?:\\s*(?:${UNITS}))?(?:\\s+(?:${TIME}))?` +
    `|\\b${WORD_NUMBER}\\s+(?:(?:${UNITS})(?:\\s+(?:${TIME}))?|(?:${TIME}))\\b`,
  'gi',
);
const ALERT_RE =
  /\b(allerg(?:y|ies|ic)|al[ée]rgic[oa]s?|alergias?|pregnan(?:t|cy)|embarazad[ao]|embarazo|chest pain|dolor (?:de|en el) pecho|shortness of breath|falta de aire|suicid\w*|bleeding|sangrado|emergency room|sala de emergencias|urgencias)\b/gi;

export function highlight(text: string): Span[] {
  type M = { start: number; end: number; kind: SpanKind };
  const marks: M[] = [];
  for (const [re, kind] of [
    [ALERT_RE, 'alert'],
    [DATA_RE, 'data'],
  ] as const) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (!m[0].trim()) continue;
      const start = m.index!;
      const end = start + m[0].length;
      if (!marks.some((x) => start < x.end && end > x.start)) marks.push({ start, end, kind });
    }
  }
  marks.sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  let pos = 0;
  for (const m of marks) {
    if (m.start > pos) out.push({ text: text.slice(pos, m.start), kind: 'text' });
    out.push({ text: text.slice(m.start, m.end), kind: m.kind });
    pos = m.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), kind: 'text' });
  return out;
}

export function isQuestion(text: string): boolean {
  return /\?\s*$/.test(text) || /^\s*¿/.test(text);
}
