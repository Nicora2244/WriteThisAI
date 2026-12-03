// Audio sources -> 16 kHz mono Float32 chunks (~100 ms).
// Nothing is recorded or stored: chunks go straight to the segmenter in memory.

import { SAMPLE_RATE } from '../core/segmenter.ts';

export type SourceKind = 'tab' | 'mic' | 'file';

// Forwards raw samples from the audio thread in ~100 ms batches.
const WORKLET = `
class Forwarder extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1600); this.n = 0; }
  process(inputs) {
    const ch = inputs[0];
    if (ch && ch.length) {
      const frames = ch[0].length;
      for (let i = 0; i < frames; i++) {
        let v = 0;
        for (let c = 0; c < ch.length; c++) v += ch[c][i];
        this.buf[this.n++] = v / ch.length;
        if (this.n === this.buf.length) { this.port.postMessage(this.buf); this.buf = new Float32Array(1600); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('forwarder', Forwarder);
`;

export class AudioCapture {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private media: HTMLAudioElement | null = null;
  private node: AudioWorkletNode | null = null;

  onChunk: (c: Float32Array) => void = () => {};
  /** Fired when the source ends on its own (sharing stopped, file finished). */
  onEnded: () => void = () => {};

  get active() {
    return this.ctx !== null;
  }

  private feedRun = 0;

  /** Decodes a file to 16 kHz mono and pushes it in 100 ms chunks without playing it. */
  private async feedSilently(ctx: AudioContext, file: File) {
    const run = ++this.feedRun;
    const buf = await ctx.decodeAudioData(await file.arrayBuffer()); // resampled to ctx rate
    const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
    const mono = new Float32Array(buf.length);
    for (const ch of chans) for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / chans.length;
    // Fire and forget: yield to the page every ~2 s of audio so the UI stays responsive.
    void (async () => {
      for (let i = 0; i < mono.length; i += 1600) {
        if (run !== this.feedRun) return; // stopped or restarted
        this.onChunk(mono.slice(i, i + 1600));
        if ((i / 1600) % 20 === 19) await new Promise((r) => setTimeout(r, 0));
      }
      // A little trailing silence so the last phrase closes naturally.
      this.onChunk(new Float32Array(16000));
      if (run === this.feedRun) this.onEnded();
    })();
  }

  async start(kind: SourceKind, file?: File, opts: { silent?: boolean } = {}) {
    await this.stop();
    // A 16 kHz context makes Chrome resample the source for us.
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    this.ctx = ctx;
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const node = new AudioWorkletNode(ctx, 'forwarder');
    node.port.onmessage = (e) => this.onChunk(e.data as Float32Array);
    this.node = node;

    const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    let source: AudioNode;

    if (kind === 'tab') {
      // The user picks the call's tab in Chrome's dialog and ticks "Share tab audio".
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { ...raw, suppressLocalAudioPlayback: false } as MediaTrackConstraints,
        preferCurrentTab: false,
        selfBrowserSurface: 'exclude',
        systemAudio: 'exclude',
        surfaceSwitching: 'include',
      } as any);
      stream.getVideoTracks().forEach((t) => t.stop()); // we only need the audio
      if (stream.getAudioTracks().length === 0) {
        await this.stop();
        throw new Error('No llegó audio. Al compartir, elige la pestaña de la llamada y marca "Compartir audio de la pestaña".');
      }
      this.stream = stream;
      source = ctx.createMediaStreamSource(stream);
    } else if (kind === 'mic') {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: raw });
      this.stream = stream;
      source = ctx.createMediaStreamSource(stream);
    } else {
      if (!file) throw new Error('Falta el archivo');
      if (opts.silent) {
        // No speakers: decode the whole file and feed it straight in, faster than real time.
        await this.feedSilently(ctx, file);
        return;
      }
      const media = new Audio(URL.createObjectURL(file));
      this.media = media;
      source = ctx.createMediaElementSource(media);
      source.connect(ctx.destination); // so you can hear the practice file
      // Let the last ~second drain through the audio graph before stopping.
      media.onended = () => setTimeout(() => this.onEnded(), 1500);
      await media.play();
    }

    this.stream?.getAudioTracks().forEach((t) => (t.onended = () => this.onEnded()));
    source.connect(node);
  }

  async stop() {
    this.feedRun++; // cancels a silent file feed in progress
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.media) {
      this.media.pause();
      URL.revokeObjectURL(this.media.src);
    }
    this.node?.port.close();
    if (this.ctx) await this.ctx.close();
    this.ctx = null;
    this.stream = null;
    this.media = null;
    this.node = null;
  }
}
