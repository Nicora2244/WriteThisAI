// Splits a continuous 16 kHz mono stream into speech segments using an
// energy-based voice activity detector with an adaptive noise floor.
// Pure logic (no browser APIs) so it can be unit-tested.

export const SAMPLE_RATE = 16000;

export interface SegmenterOptions {
  /** Silence that closes a segment. Lower = faster, but may cut mid-sentence. */
  minSilenceMs: number;
  /** Force a cut so long monologues still show up quickly. */
  maxSegmentMs: number;
  /** Segments with less speech than this are dropped (coughs, clicks). */
  minSpeechMs: number;
  /** Audio kept before speech onset so the first syllable isn't clipped. */
  preRollMs: number;
  /** Absolute floor in dBFS below which nothing counts as speech. */
  minDb: number;
  /** How far above the noise floor (dB) a frame must be to count as speech. */
  marginDb: number;
}

export const DEFAULT_OPTIONS: SegmenterOptions = {
  minSilenceMs: 650,
  maxSegmentMs: 12000,
  minSpeechMs: 350,
  preRollMs: 300,
  minDb: -50,
  marginDb: 10,
};

export interface Segment {
  audio: Float32Array;
  /** Position in the stream, ms since start. */
  startMs: number;
  endMs: number;
  /** True if the segment was cut by maxSegmentMs (speaker still talking). */
  forced: boolean;
}

const FRAME = 480; // 30 ms at 16 kHz
const FRAME_MS = (FRAME / SAMPLE_RATE) * 1000;
/** Shortest pause that can close a long phrase (see requiredSilenceMs). */
const SHORTEST_PAUSE_MS = 240;

export class Segmenter {
  private opts: SegmenterOptions;
  private pending = new Float32Array(0);
  private preRoll: Float32Array[] = [];
  private preRollDb: number[] = [];
  private preRollSpeech: boolean[] = [];
  private current: Float32Array[] = [];
  private currentDb: number[] = [];
  private currentSpeech: boolean[] = [];
  private inSpeech = false;
  private speechFrames = 0;
  private silenceFrames = 0;
  private onsetFrames = 0;
  private framesSeen = 0;
  private segStartFrame = 0;
  private noiseDb = -60;

  /** Called for each finished segment. */
  onSegment: (s: Segment) => void = () => {};
  /** Called every frame with the level (dBFS) and whether speech is active. */
  onLevel: (db: number, speaking: boolean) => void = () => {};

  constructor(opts: Partial<SegmenterOptions> = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...opts };
  }

  setOptions(opts: Partial<SegmenterOptions>) {
    this.opts = { ...this.opts, ...opts };
  }

  push(chunk: Float32Array) {
    const buf = new Float32Array(this.pending.length + chunk.length);
    buf.set(this.pending);
    buf.set(chunk, this.pending.length);
    let off = 0;
    for (; off + FRAME <= buf.length; off += FRAME) {
      this.processFrame(buf.slice(off, off + FRAME));
    }
    this.pending = buf.slice(off);
  }

  /** Emit whatever is in progress (e.g. when the user stops capture). */
  flush() {
    if (this.inSpeech) this.emit(false);
    this.reset();
  }

  /** Clears all state; positions (startMs/endMs) restart from 0. */
  reset() {
    this.framesSeen = 0;
    this.pending = new Float32Array(0);
    this.preRoll = [];
    this.preRollDb = [];
    this.preRollSpeech = [];
    this.current = [];
    this.currentDb = [];
    this.currentSpeech = [];
    this.inSpeech = false;
    this.speechFrames = this.silenceFrames = this.onsetFrames = 0;
  }

  private processFrame(frame: Float32Array) {
    this.framesSeen++;
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const db = 10 * Math.log10(sum / frame.length + 1e-12);

    const isSpeech = db > Math.max(this.opts.minDb, this.noiseDb + this.opts.marginDb);
    // Adapt the noise floor: fall quickly, rise slowly, and only outside speech.
    if (!isSpeech) {
      const rate = db < this.noiseDb ? 0.2 : 0.01;
      this.noiseDb += (db - this.noiseDb) * rate;
    }
    this.onLevel(db, this.inSpeech);

    const o = this.opts;
    if (!this.inSpeech) {
      this.preRoll.push(frame);
      this.preRollDb.push(db);
      this.preRollSpeech.push(isSpeech);
      const maxPre = Math.ceil(o.preRollMs / FRAME_MS);
      while (this.preRoll.length > maxPre) {
        this.preRoll.shift();
        this.preRollDb.shift();
        this.preRollSpeech.shift();
      }
      this.onsetFrames = isSpeech ? this.onsetFrames + 1 : 0;
      if (this.onsetFrames >= 3) {
        this.inSpeech = true;
        this.current = this.preRoll;
        this.currentDb = this.preRollDb;
        this.currentSpeech = this.preRollSpeech;
        this.segStartFrame = this.framesSeen - this.preRoll.length;
        this.preRoll = [];
        this.preRollDb = [];
        this.preRollSpeech = [];
        this.speechFrames = this.onsetFrames;
        this.silenceFrames = 0;
      }
      return;
    }

    this.current.push(frame);
    this.currentDb.push(db);
    this.currentSpeech.push(isSpeech);
    if (isSpeech) {
      this.speechFrames++;
      this.silenceFrames = 0;
    } else {
      this.silenceFrames++;
    }

    const lenMs = this.current.length * FRAME_MS;
    if (this.silenceFrames * FRAME_MS >= this.requiredSilenceMs(lenMs)) {
      this.emit(false);
    } else if (lenMs >= o.maxSegmentMs) {
      this.cutAtQuietestPoint();
    }
  }

  /**
   * The longer the phrase, the shorter the pause needed to close it: a short
   * breath after 8 s of talking is a good place to cut, while at the start of
   * a phrase we wait for a real pause.
   */
  private requiredSilenceMs(lenMs: number): number {
    const { minSilenceMs, maxSegmentMs } = this.opts;
    // From 40% of the max length the required pause shrinks, reaching the
    // shortest (a normal breath) at 85%.
    const rampStart = maxSegmentMs * 0.4;
    const rampEnd = maxSegmentMs * 0.85;
    if (lenMs <= rampStart) return minSilenceMs;
    const t = Math.min(1, (lenMs - rampStart) / (rampEnd - rampStart));
    return Math.max(SHORTEST_PAUSE_MS, minSilenceMs - t * (minSilenceMs - SHORTEST_PAUSE_MS));
  }

  /** Speaker never paused: cut where the last 3 s are quietest, carry the rest over. */
  private cutAtQuietestPoint() {
    const n = this.current.length;
    const search = Math.min(n - 1, Math.round(3000 / FRAME_MS));
    let best = n;
    let bestDb = Infinity;
    for (let i = n - search; i < n; i++) {
      // Average 3 frames (~90 ms) so a single quiet frame inside a word doesn't win.
      const avg = (this.currentDb[i - 1] + this.currentDb[i] + (this.currentDb[i + 1] ?? this.currentDb[i])) / 3;
      // `<=`: on ties prefer the latest point, so segments stay as long as allowed.
      if (avg <= bestDb) {
        bestDb = avg;
        best = i;
      }
    }
    const carryFrames = this.current.slice(best);
    const carryDb = this.currentDb.slice(best);
    const carrySpeech = this.currentSpeech.slice(best);
    this.current = this.current.slice(0, best);
    this.emit(true);
    // Speaker is still talking: the next segment starts at the cut point.
    this.inSpeech = true;
    this.segStartFrame += best;
    this.current = carryFrames;
    this.currentDb = carryDb;
    this.currentSpeech = carrySpeech;
    this.speechFrames = carrySpeech.filter(Boolean).length;
    this.silenceFrames = 0;
  }

  private emit(forced: boolean) {
    const frames = this.current;
    const speechFrames = forced ? this.currentSpeech.slice(0, frames.length).filter(Boolean).length : this.speechFrames;
    this.current = [];
    this.currentDb = [];
    this.currentSpeech = [];
    this.inSpeech = forced; // stays "in speech" only on a forced cut
    if (speechFrames * FRAME_MS < this.opts.minSpeechMs) return;
    // Trim trailing silence (keep ~150 ms) to save model time.
    const keepTail = Math.ceil(150 / FRAME_MS);
    const trimmed = forced ? frames : frames.slice(0, Math.max(1, frames.length - this.silenceFrames + keepTail));
    const audio = new Float32Array(trimmed.length * FRAME);
    trimmed.forEach((f, i) => audio.set(f, i * FRAME));
    this.onSegment({
      audio,
      startMs: Math.round(this.segStartFrame * FRAME_MS),
      endMs: Math.round((this.segStartFrame + trimmed.length) * FRAME_MS),
      forced,
    });
  }
}
