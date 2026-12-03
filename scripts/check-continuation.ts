// Silent check (no playback): cut one sentence in two and transcribe the second
// half with and without the first half as context.
// Usage: node scripts/check-continuation.ts [base|small|turbo]

import { readFileSync } from 'node:fs';
import { MODELS, WhisperTranscriber } from '../src/asr/whisper.ts';

const wav = readFileSync('test-audio/dialogo-simulado-1.wav');
const pcm = new Float32Array((wav.length - 44) / 2);
for (let i = 0; i < pcm.length; i++) pcm[i] = wav.readInt16LE(44 + i * 2) / 32768;
const at = (s: number) => Math.round(s * 16000);

const asr = await WhisperTranscriber.load(MODELS[process.argv[2] ?? 'base'], 'cpu');
// "I am going to prescribe omeprazole, twenty milligrams, | once a day before breakfast, for fourteen days."
const first = await asr.transcribe(pcm.slice(at(29.1), at(32.6)));
console.log('1st half            :', first.lang, first.text);
const plain = await asr.transcribe(pcm.slice(at(32.6), at(36.7)));
console.log('2nd half, no context:', plain.lang, plain.text);
const ctx = await asr.transcribe(pcm.slice(at(32.6), at(36.7)), { continuation: { text: first.text, lang: first.lang } });
console.log('2nd half, context   :', ctx.lang, ctx.text);
