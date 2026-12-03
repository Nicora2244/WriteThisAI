// Offline check of the pipeline: WAV (16 kHz mono 16-bit) -> segmenter -> Whisper.
// Usage: node scripts/transcribe-file.ts <file.wav> [base|small|turbo]
// Runs on CPU in Node; the browser app uses WebGPU and is much faster.

import { readFileSync } from 'node:fs';
import { Segmenter, SAMPLE_RATE, type Segment } from '../src/core/segmenter.ts';
import { MODELS, WhisperTranscriber, isHallucination } from '../src/asr/whisper.ts';

function readWav16kMono(path: string): Float32Array {
  const buf = readFileSync(path);
  let off = 12;
  let fmt: { channels: number; rate: number; bits: number } | null = null;
  while (off < buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      fmt = { channels: buf.readUInt16LE(off + 10), rate: buf.readUInt32LE(off + 12), bits: buf.readUInt16LE(off + 22) };
    } else if (id === 'data') {
      if (!fmt || fmt.channels !== 1 || fmt.rate !== SAMPLE_RATE || fmt.bits !== 16) {
        throw new Error(`Expected 16 kHz mono 16-bit WAV, got ${JSON.stringify(fmt)}`);
      }
      const n = size / 2;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(off + 8 + i * 2) / 32768;
      return out;
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('No data chunk');
}

const [file, modelKey = 'base'] = process.argv.slice(2);
if (!file) {
  console.error('Usage: node scripts/transcribe-file.ts <file.wav> [base|small|turbo]');
  process.exit(1);
}

const audio = readWav16kMono(file);
console.log(`Audio: ${(audio.length / SAMPLE_RATE).toFixed(1)} s — loading ${MODELS[modelKey].id} on CPU…`);
const asr = await WhisperTranscriber.load(MODELS[modelKey], 'cpu');
await asr.warmup();

const segments: Segment[] = [];
const seg = new Segmenter();
seg.onSegment = (s) => segments.push(s);
for (let i = 0; i < audio.length; i += 1600) seg.push(audio.subarray(i, i + 1600)); // 100 ms chunks
seg.flush();

console.log(`${segments.length} segments\n`);
for (const s of segments) {
  const r = await asr.transcribe(s.audio);
  const flag = isHallucination(r.text) ? ' [descartado: alucinación]' : '';
  console.log(
    `[${r.lang.toUpperCase()} ${(r.langConfidence * 100).toFixed(0)}%] ` +
      `${(s.startMs / 1000).toFixed(1)}–${(s.endMs / 1000).toFixed(1)} s, ${r.ms} ms: ${r.text}${flag}`,
  );
}
