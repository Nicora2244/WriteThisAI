// Whisper transcription with EN/ES language detection, shared by the browser
// worker and the Node test script.
//
// transformers.js does not auto-detect the language (it silently defaults to
// English, which makes Whisper *translate* Spanish audio). We instead let the
// decoder pick the language token itself, restricted to <|en|> / <|es|>, then
// force <|transcribe|> and <|notimestamps|>. One encoder pass, no translation.

import {
  AutoProcessor,
  AutoTokenizer,
  LogitsProcessor,
  LogitsProcessorList,
  WhisperForConditionalGeneration,
  type Tensor,
} from '@huggingface/transformers';

export type Lang = 'en' | 'es';

export interface ModelOption {
  id: string;
  label: string;
  dtype: Record<string, string>;
}

export const MODELS: Record<string, ModelOption> = {
  base: {
    id: 'onnx-community/whisper-base',
    label: 'Base — muy rápido, menos preciso (~150 MB)',
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
  },
  small: {
    id: 'onnx-community/whisper-small',
    label: 'Small — equilibrado (~500 MB)',
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
  },
  turbo: {
    id: 'onnx-community/whisper-large-v3-turbo',
    // Measured on the RTX 3050 (2026-12-02): ~2x slower than small (p50 1.8 s vs
    // 0.9 s per phrase) and it dropped "twenty milligrams" from a prescription,
    // with both q4 and fp16 decoders. Small stays the recommended model.
    label: 'Large v3 Turbo — más lento, no recomendado (~1 GB)',
    dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' },
  },
};

export interface TranscribeResult {
  text: string;
  lang: Lang;
  /** Probability of the chosen language among {en, es}. */
  langConfidence: number;
  /** Mean log-probability of the text tokens (-Infinity if no text). < -1 ≈ unreliable. */
  avgLogprob: number;
  ms: number;
}

export interface TranscribeOptions {
  /**
   * The previous segment was force-cut mid-sentence: its text is given to
   * Whisper as context (so the sentence continues coherently) and its
   * language is kept. Only for same-speaker continuations: a prompt in the
   * other language would bias detection on a normal turn change.
   */
  continuation?: { text: string; lang: Lang };
  /** Transcribe as this language instead of detecting it. */
  forceLang?: Lang;
}

/** Restricts the language token to en/es, then forces transcribe + notimestamps. */
class LangRestrictProcessor extends LogitsProcessor {
  allowedLangs: number[];
  transcribeId: number;
  noTimestampsId: number;
  /** Softmax over the allowed languages from the last decoding run. */
  langProbs: Map<number, number> = new Map();
  /** Tokens before <|startoftranscript|> (a context prompt), set per run. */
  promptLen = 0;
  /** If set, the language is forced (continuation of the same speaker). */
  forcedLang: number | null = null;

  constructor(allowedLangs: number[], transcribeId: number, noTimestampsId: number) {
    super();
    this.allowedLangs = allowedLangs;
    this.transcribeId = transcribeId;
    this.noTimestampsId = noTimestampsId;
  }

  private forceOnly(data: Float32Array, keep: number[]) {
    const kept = keep.map((id) => data[id]);
    data.fill(-Infinity);
    keep.forEach((id, i) => (data[id] = kept[i]));
  }

  _call(input_ids: bigint[][], logits: Tensor) {
    for (let i = 0; i < input_ids.length; i++) {
      const data = (logits as any)[i].data as Float32Array;
      // 1 = only <|startoftranscript|> so far (after any context prompt)
      const step = input_ids[i].length - this.promptLen;
      if (step === 1) {
        const vals = this.allowedLangs.map((id) => data[id]);
        const max = Math.max(...vals);
        const exps = vals.map((v) => Math.exp(v - max));
        const sum = exps.reduce((a, b) => a + b, 0);
        this.langProbs = new Map(this.allowedLangs.map((id, k) => [id, exps[k] / sum]));
        if (this.forcedLang !== null) {
          this.forceOnly(data, [this.forcedLang]);
          data[this.forcedLang] = 0;
        } else {
          this.forceOnly(data, this.allowedLangs);
        }
      } else if (step === 2) {
        this.forceOnly(data, [this.transcribeId]);
        data[this.transcribeId] = 0;
      } else if (step === 3) {
        this.forceOnly(data, [this.noTimestampsId]);
        data[this.noTimestampsId] = 0;
      } else if (i === 0) {
        // Text tokens. The token picked at the previous step is now the last
        // input id: add its log-probability, then remember this step's.
        if (this.prevLogp && step > 4) {
          this.sumLogp += this.prevLogp[Number(input_ids[0].at(-1))];
          this.nTok++;
        }
        this.prevLogp = logSoftmax(data);
      }
    }
    return logits;
  }

  /** Log-probabilities of the previous step (for scoring the chosen text tokens). */
  private prevLogp: Float32Array | null = null;
  private sumLogp = 0;
  private nTok = 0;

  resetScore() {
    this.prevLogp = null;
    this.sumLogp = 0;
    this.nTok = 0;
  }

  /** Mean log-probability of the text tokens; Whisper treats < -1 as unreliable. */
  get avgLogprob(): number {
    return this.nTok ? this.sumLogp / this.nTok : -Infinity;
  }
}

function logSoftmax(x: Float32Array): Float32Array {
  let max = -Infinity;
  for (let i = 0; i < x.length; i++) if (x[i] > max) max = x[i];
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += Math.exp(x[i] - max);
  const logZ = max + Math.log(sum);
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] - logZ;
  return out;
}

// Whisper's classic hallucinations on silence/noise (mostly from subtitle data).
// A bare "Thank you." / "Gracias." is NOT here: it's common real speech in a
// consultation. The segmenter already keeps pure silence away from the model.
const HALLUCINATIONS = [
  /subt[ií]tulos (realizados|por)/i,
  /amara\.org/i,
  /gracias por ver/i,
  // A lone "you" and "Music" are what Whisper writes over near-silence or
  // background noise (7× "you" in one real session).
  /^\s*you\.?\s*$/i,
  /^\s*[[(]?\s*(music|música|musica|applause|aplausos)\s*[\])]?\.?\s*$/i,
  /thanks? (you )?for watching/i,
  /suscr[ií]bete/i,
  /^\s*[.…♪\-\s]*$/,
];

export function isHallucination(text: string): boolean {
  return HALLUCINATIONS.some((re) => re.test(text));
}

export class WhisperTranscriber {
  private model!: WhisperForConditionalGeneration;
  private processor: any;
  private tokenizer: any;
  private langProc!: LangRestrictProcessor;
  private langById = new Map<number, Lang>();
  private sotId!: number;

  static async load(
    option: ModelOption,
    device: 'webgpu' | 'wasm' | 'cpu',
    onProgress?: (p: any) => void,
  ): Promise<WhisperTranscriber> {
    const t = new WhisperTranscriber();
    const opts = { progress_callback: onProgress };
    [t.tokenizer, t.processor, t.model] = await Promise.all([
      AutoTokenizer.from_pretrained(option.id, opts),
      AutoProcessor.from_pretrained(option.id, opts),
      WhisperForConditionalGeneration.from_pretrained(option.id, {
        ...opts,
        // CPU/WASM can't run fp16 well; fall back to fp32 encoder there.
        dtype: device === 'webgpu' ? option.dtype : { ...option.dtype, encoder_model: 'fp32' },
        device,
      } as any) as Promise<WhisperForConditionalGeneration>,
    ]);

    const gc = (t.model as any).generation_config;
    const en = gc.lang_to_id['<|en|>'];
    const es = gc.lang_to_id['<|es|>'];
    t.langById.set(en, 'en').set(es, 'es');
    t.sotId = gc.decoder_start_token_id;
    t.langProc = new LangRestrictProcessor([en, es], gc.task_to_id.transcribe, gc.no_timestamps_token_id);
    return t;
  }

  /** Runs the model once on silence so the first real segment isn't slow. */
  async warmup() {
    await this.transcribe(new Float32Array(16000));
  }

  /** @param audio 16 kHz mono PCM, at most 30 s. */
  async transcribe(audio: Float32Array, opts: TranscribeOptions = {}): Promise<TranscribeResult> {
    const t0 = performance.now();
    const { input_features } = await this.processor(audio);
    const procs = new LogitsProcessorList();
    procs.push(this.langProc);

    const { continuation } = opts;
    const prefix: number[] = [];
    if (continuation?.text) {
      const prev = this.tokenizer.convert_tokens_to_ids('<|startofprev|>');
      const toks: number[] = this.tokenizer.encode(' ' + continuation.text.trim(), { add_special_tokens: false });
      prefix.push(prev, ...toks.slice(-64));
    }
    const forced = opts.forceLang ?? continuation?.lang;
    this.langProc.promptLen = prefix.length;
    this.langProc.forcedLang = forced ? [...this.langById].find(([, l]) => l === forced)![0] : null;
    this.langProc.resetScore();

    const out = (await this.model.generate({
      inputs: input_features,
      decoder_input_ids: [[...prefix, this.sotId]],
      logits_processor: procs,
      // Fast Spanish speech is ~6–7 tokens per second. Capping by the audio
      // length stops a repetition loop early (and saves its latency).
      max_new_tokens: Math.min(220, 20 + Math.ceil((audio.length / 16000) * 9)),
      no_repeat_ngram_size: 0,
    } as any)) as Tensor;

    // Drop the context prompt: keep <|startoftranscript|> onwards.
    const ids: bigint[] = Array.from((out as any).tolist()[0] as bigint[]).slice(prefix.length);
    const langId = Number(ids[1]);
    const lang = this.langById.get(langId) ?? 'en';
    const text = this.tokenizer.decode(ids, { skip_special_tokens: true }).trim();
    return {
      text,
      lang,
      langConfidence: this.langProc.langProbs.get(langId) ?? 0,
      avgLogprob: this.langProc.avgLogprob,
      ms: Math.round(performance.now() - t0),
    };
  }
}
