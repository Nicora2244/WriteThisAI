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
  ms: number;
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
      }
    }
    return logits;
  }
}

// Whisper's classic hallucinations on silence/noise (mostly from subtitle data).
// A bare "Thank you." / "Gracias." is NOT here: it's common real speech in a
// consultation. The segmenter already keeps pure silence away from the model.
const HALLUCINATIONS = [
  /subt[ií]tulos (realizados|por)/i,
  /amara\.org/i,
  /gracias por ver/i,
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

  /**
   * @param audio 16 kHz mono PCM, at most 30 s.
   * @param continuation When the previous segment was force-cut mid-sentence,
   *   its text and language: the text is given to Whisper as context (so the
   *   sentence continues coherently) and the language is kept. Only used for
   *   same-speaker continuations, because a prompt in the other language would
   *   bias the language detection on a normal turn change.
   */
  async transcribe(audio: Float32Array, continuation?: { text: string; lang: Lang }): Promise<TranscribeResult> {
    const t0 = performance.now();
    const { input_features } = await this.processor(audio);
    const procs = new LogitsProcessorList();
    procs.push(this.langProc);

    const prefix: number[] = [];
    if (continuation?.text) {
      const prev = this.tokenizer.convert_tokens_to_ids('<|startofprev|>');
      const toks: number[] = this.tokenizer.encode(' ' + continuation.text.trim(), { add_special_tokens: false });
      prefix.push(prev, ...toks.slice(-64));
    }
    this.langProc.promptLen = prefix.length;
    this.langProc.forcedLang = continuation
      ? [...this.langById].find(([, l]) => l === continuation.lang)![0]
      : null;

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
      ms: Math.round(performance.now() - t0),
    };
  }
}
