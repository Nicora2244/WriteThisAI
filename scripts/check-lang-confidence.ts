// Silent check (no playback): for short phrases, compare the model's confidence
// (mean token log-prob) when decoding in the right vs the wrong language.
// Usage: node scripts/check-lang-confidence.ts [base|small]

import { readFileSync } from 'node:fs';
import { MODELS, WhisperTranscriber, type Lang } from '../src/asr/whisper.ts';

const wav = readFileSync('test-audio/dialogo-simulado-1.wav');
const pcm = new Float32Array((wav.length - 44) / 2);
for (let i = 0; i < pcm.length; i++) pcm[i] = wav.readInt16LE(44 + i * 2) / 32768;
const at = (s: number) => Math.round(s * 16000);

const asr = await WhisperTranscriber.load(MODELS[process.argv[2] ?? 'base'], 'cpu');
const cases: [string, number, number, Lang][] = [
  ['Good morning.', 0.0, 0.9, 'en'],
  ['Okay.', 13.7, 14.4, 'en'],
  ['Thank you.', 27.7, 28.6, 'en'],
  ['Buenos días, doctor.', 4.9, 6.8, 'es'],
  ['Está bien.', 38.7, 39.7, 'es'],
  ['¿Y si el dolor no se me quita?', 40.2, 42.0, 'es'],
];
for (const [label, a, b, truth] of cases) {
  const audio = pcm.slice(at(a), at(b));
  const auto = await asr.transcribe(audio);
  const right = await asr.transcribe(audio, { forceLang: truth });
  const wrong = await asr.transcribe(audio, { forceLang: truth === 'en' ? 'es' : 'en' });
  console.log(
    `${label.padEnd(32)} auto=${auto.lang} (${(auto.langConfidence * 100).toFixed(0)}%)` +
      `  right=${right.avgLogprob.toFixed(2)}  wrong=${wrong.avgLogprob.toFixed(2)} "${wrong.text}"`,
  );
}
