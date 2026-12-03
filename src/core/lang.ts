// Second opinion on the language from the transcribed text itself.
// Whisper's language guess is weak on short or mixed phrases ("No, porque…"
// came out labelled EN in a real call). When the model is unsure, the words
// it actually wrote are a better signal.

import type { Lang } from '../asr/whisper.ts';

const ES_WORDS = new Set(
  ('que de el la los las y en es por para con una un no se lo le me mi su sus está están estoy tiene tengo hay pero ' +
    'como muy bien sí ya qué cómo cuándo dónde porque también este esta eso esto ella él usted ustedes nosotros ' +
    'del al más menos dolor doctor bebé días años veces ahora entonces bueno vamos voy puede quiero').split(' '),
);
const EN_WORDS = new Set(
  ('the and is are you to of in it that this we have has he she they with for what do does did can will would ' +
    'your my his her be been was were not no yes so okay ok right just how when where why there here about ' +
    'pain doctor baby days years times now then well going want need any').split(' '),
);
export function scoreText(text: string): { es: number; en: number } {
  const words = text.toLowerCase().match(/[a-záéíóúüñ']+/g) ?? [];
  let es = 0;
  let en = 0;
  for (const w of words) {
    const inEs = ES_WORDS.has(w);
    const inEn = EN_WORDS.has(w);
    if (inEs && inEn) continue; // shared words ("no", "doctor") say nothing
    if (inEs) es++;
    if (inEn) en++;
  }
  es += (text.match(/[áéíóúñ¿¡]/gi) ?? []).length * 0.5;
  return { es, en };
}

/**
 * Keeps Whisper's language unless it was unsure and the text clearly says
 * otherwise. Mixed sentences (both languages present) keep Whisper's choice.
 */
export function reconcileLang(detected: Lang, confidence: number, text: string): Lang {
  if (confidence >= 0.8) return detected;
  const { es, en } = scoreText(text);
  if (es >= 1 && en === 0) return 'es';
  if (en >= 1 && es === 0) return 'en';
  if (es >= 2 * en + 2) return 'es';
  if (en >= 2 * es + 2) return 'en';
  return detected;
}
