// Web Worker: loads Whisper on WebGPU (or WASM fallback) and transcribes
// segments one at a time, so the page never freezes.

import { MODELS, WhisperTranscriber, isHallucination, type Lang } from './whisper.ts';
import { reconcileLang } from '../core/lang.ts';
import { collapseRepeats } from '../core/text.ts';

export type WorkerIn =
  | { type: 'load'; modelKey: string; dtype?: Record<string, string> }
  /** `continues`: the previous segment was cut mid-speech; this one is the same speaker. */
  | { type: 'transcribe'; id: number; audio: Float32Array; continues?: boolean }
  /** Dev-only: time the model alone on the same audio, `runs` times. */
  | { type: 'bench'; audio: Float32Array; runs: number };

export type WorkerOut =
  | { type: 'progress'; file: string; loaded: number; total: number }
  | { type: 'ready'; device: string; loadMs: number }
  | {
      type: 'result';
      id: number;
      text: string;
      lang: Lang;
      langConfidence: number;
      ms: number;
      dropped: boolean;
      /** Whisper got stuck repeating itself; the repeats were removed. */
      looped: boolean;
      /** The language was corrected (re-decoded in the other language, or from the text). */
      langFixed: boolean;
      avgLogprob: number;
      /** The model was unsure of the words themselves (mean log-prob < -1). */
      lowConfidence: boolean;
    }
  | { type: 'bench'; ms: number[]; text: string }
  | { type: 'error'; id?: number; message: string };

let asr: WhisperTranscriber | null = null;
/** Last kept result, used as context when the next segment continues it. */
let last: { text: string; lang: Lang } | null = null;
const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

/** 'none' = no WebGPU; 'f16' = WebGPU with half-precision shaders (faster). */
async function gpuSupport(): Promise<'none' | 'f32' | 'f16'> {
  try {
    const adapter = await (navigator as any).gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return 'none';
    return adapter.features.has('shader-f16') ? 'f16' : 'f32';
  } catch {
    return 'none';
  }
}

// Messages are handled strictly one at a time: running two generate() calls
// concurrently on the same GPU model slows both down and mixes their state.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<WorkerIn>) => {
  queue = queue.then(() => handle(e.data));
};

async function handle(msg: WorkerIn) {
  try {
    if (msg.type === 'load') {
      const t0 = performance.now();
      const gpu = await gpuSupport();
      const device = gpu === 'none' ? 'wasm' : 'webgpu';
      const base = MODELS[msg.modelKey];
      // Without f16 shaders, fp16 weights won't run on the GPU: use fp32.
      const dtype = { ...base.dtype, ...(gpu !== 'f16' ? { encoder_model: 'fp32' } : {}), ...msg.dtype };
      asr = await WhisperTranscriber.load({ ...base, dtype }, device, (p: any) => {
        if (p.status === 'progress' && p.total) {
          post({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total });
        }
      });
      await asr.warmup();
      post({ type: 'ready', device, loadMs: Math.round(performance.now() - t0) });
    } else if (msg.type === 'transcribe') {
      if (!asr) throw new Error('Modelo no cargado');
      const continuation = msg.continues && last ? last : undefined;
      let r = await asr.transcribe(msg.audio, { continuation });
      // Short phrases are where the language guess fails: a Spanish "No doctor,
      // para nada" came out as English gibberish ("Nodog, not a roe"). When a
      // short phrase looks doubtful, decode it again in the other language and
      // keep whichever version the model is clearly more confident about.
      let langSwapped = false;
      const seconds = msg.audio.length / 16000;
      if (!continuation && seconds < 4 && (r.langConfidence < 0.9 || r.avgLogprob < -0.6)) {
        const alt = await asr.transcribe(msg.audio, { forceLang: r.lang === 'en' ? 'es' : 'en' });
        if (alt.text && alt.avgLogprob > r.avgLogprob + 0.2) {
          r = { ...alt, langConfidence: 1 - r.langConfidence, ms: r.ms + alt.ms };
          langSwapped = true;
        } else {
          r = { ...r, ms: r.ms + alt.ms };
        }
      }
      const { text, looped } = collapseRepeats(r.text);
      const lang = continuation ? continuation.lang : reconcileLang(r.lang, langSwapped ? 1 : r.langConfidence, text);
      const dropped = !text || isHallucination(text);
      last = dropped ? null : { text, lang };
      post({
        type: 'result',
        id: msg.id,
        ...r,
        text,
        lang,
        dropped,
        looped,
        langFixed: langSwapped || lang !== r.lang,
        lowConfidence: r.avgLogprob < -1,
      });
    } else if (msg.type === 'bench') {
      if (!asr) throw new Error('Modelo no cargado');
      const ms: number[] = [];
      let text = '';
      for (let i = 0; i < msg.runs; i++) {
        const r = await asr.transcribe(msg.audio);
        ms.push(r.ms);
        text = r.text;
      }
      post({ type: 'bench', ms, text });
    }
  } catch (err) {
    post({ type: 'error', id: (msg as any).id, message: err instanceof Error ? err.message : String(err) });
  }
}
