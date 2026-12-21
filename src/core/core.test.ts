import { describe, expect, it } from 'vitest';
import { highlight, isQuestion } from './highlight.ts';
import { DEFAULT_OPTIONS, Segmenter, SAMPLE_RATE, type Segment } from './segmenter.ts';
import { isHallucination } from '../asr/whisper.ts';
import { reconcileLang } from './lang.ts';
import { collapseRepeats, isFiller, isNumberFragment, joinNumberFragments } from './text.ts';

describe('isFiller', () => {
  it('detects hesitation-only phrases from real sessions', () => {
    for (const t of ['um', 'Um...', 'Ehh...', 'Hmm.', 'And...', 'So.', 'uh', 'Mm-hmm.', 'Eh...', 'And.']) expect(isFiller(t)).toBe(true);
  });
  it('keeps real content', () => {
    for (const t of ['Okay.', 'Yes.', 'No.', 'And... poco.', 'So, use a protocol.', 'Thank you.']) expect(isFiller(t)).toBe(false);
  });
});

describe('collapseRepeats', () => {
  it('collapses a repetition loop (real case)', () => {
    const r = collapseRepeats('Yes, please. Yes, please. Yes, please. Yes, please. Yes, please. Yes, please. Yes, please.');
    expect(r).toEqual({ text: 'Yes, please. Yes, please.', looped: true });
  });
  it('keeps normal double words and sentences', () => {
    expect(collapseRepeats('Okay. Okay. Good.')).toEqual({ text: 'Okay. Okay. Good.', looped: false });
    expect(collapseRepeats('No, no, no tengo ninguna pregunta.').looped).toBe(true);
    expect(collapseRepeats('Sure. So we already did an EEG, an MRI, and a CAT scan.').looped).toBe(false);
  });
});

describe('number fragments', () => {
  it('detects dictated pieces', () => {
    expect(isNumberFragment('2-0-0')).toBe(true);
    expect(isNumberFragment('5017.')).toBe(true);
    expect(isNumberFragment('51 años.')).toBe(false);
    expect(isNumberFragment('Thank you.')).toBe(false);
  });
  it('joins them', () => {
    expect(joinNumberFragments('200-845-', '6')).toBe('200-845-6');
    expect(joinNumberFragments('2-0-0', '8456')).toBe('2-0-0 8456');
    expect(joinNumberFragments('8456.', '5017.')).toBe('8456 5017.');
  });
});

describe('reconcileLang', () => {
  it('fixes a short Spanish phrase labelled EN when Whisper was unsure', () => {
    expect(reconcileLang('en', 0.55, 'No, porque...')).toBe('es');
  });
  it('trusts Whisper when it is confident', () => {
    expect(reconcileLang('en', 0.95, 'No, porque...')).toBe('en');
  });
  it('keeps the choice on mixed phrases', () => {
    expect(reconcileLang('es', 0.6, 'No. No. That\'s right. So, ¿Qué dijo el papá del bebé aquí?')).toBe('es');
  });
  it('fixes clear English labelled ES', () => {
    expect(reconcileLang('es', 0.6, 'This is the interpreter speaking.')).toBe('en');
  });
});

const kinds = (t: string) => highlight(t).filter((s) => s.kind !== 'text').map((s) => `${s.kind}:${s.text}`);

describe('highlight', () => {
  it('marks doses and frequencies', () => {
    expect(kinds('I am going to prescribe omeprazole, 20 milligrams, once a day before breakfast, for 14 days.')).toEqual([
      'data:20 milligrams',
      'data:once a day',
      'data:before breakfast',
      'data:14 days',
    ]);
    expect(kinds('tomo metformina de 500 miligramos dos veces al día')).toEqual([
      'data:500 miligramos',
      'data:dos veces al día',
    ]);
  });
  it('marks number words only when a unit or a time follows', () => {
    expect(kinds('Tengo una medicina y voy a pedir una repetición')).toEqual([]);
    expect(kinds('hace tres meses no me viene la menstruación')).toEqual(['data:tres meses']);
    expect(kinds('take twenty milligrams for fourteen days')).toEqual(['data:twenty milligrams', 'data:fourteen days']);
    expect(kinds('una vez al día')).toEqual(['data:una vez al día']);
  });
  it('marks allergies and red flags', () => {
    expect(kinds('soy alérgica a la penicilina')).toEqual(['alert:alérgica']);
    expect(kinds('please go to the emergency room')).toEqual(['alert:emergency room']);
  });
  it('keeps the full text intact', () => {
    const t = 'Fever above 101 degrees, alergia a la penicilina.';
    expect(highlight(t).map((s) => s.text).join('')).toBe(t);
  });
  it('detects questions', () => {
    expect(isQuestion('What brings you in today?')).toBe(true);
    expect(isQuestion('¿Y si el dolor no se me quita')).toBe(true);
    expect(isQuestion('Está bien.')).toBe(false);
  });
});

describe('isHallucination', () => {
  it('drops subtitle artifacts but keeps real thanks', () => {
    expect(isHallucination('Subtítulos realizados por la comunidad de Amara.org')).toBe(true);
    expect(isHallucination('Thanks for watching!')).toBe(true);
    expect(isHallucination('Thank you.')).toBe(false);
    expect(isHallucination('Gracias.')).toBe(false);
    expect(isHallucination('you')).toBe(true);
    expect(isHallucination('Music')).toBe(true);
    expect(isHallucination('[Música]')).toBe(true);
    expect(isHallucination('Are you there?')).toBe(false);
  });
});

function tone(ms: number, amp = 0.3) {
  const n = (ms / 1000) * SAMPLE_RATE;
  return Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE));
}
const silence = (ms: number) => new Float32Array((ms / 1000) * SAMPLE_RATE);

function run(parts: Float32Array[], opts = {}) {
  const segs: Segment[] = [];
  const s = new Segmenter(opts);
  s.onSegment = (x) => segs.push(x);
  for (const p of parts) for (let i = 0; i < p.length; i += 1600) s.push(p.subarray(i, i + 1600));
  s.flush();
  return segs;
}

describe('Segmenter', () => {
  it('closes a phrase after 0.85 s of silence (the value chosen after real calls)', () => {
    expect(DEFAULT_OPTIONS.minSilenceMs).toBe(850);
    // 0.7 s of silence is not enough to close the phrase, 0.9 s is.
    expect(run([silence(500), tone(1000), silence(700), tone(1000), silence(1200)])).toHaveLength(1);
    expect(run([silence(500), tone(1000), silence(900), tone(1000), silence(1200)])).toHaveLength(2);
  });
  it('splits utterances separated by silence', () => {
    const segs = run([silence(1000), tone(1500), silence(1000), tone(2000), silence(1000)]);
    expect(segs).toHaveLength(2);
    expect(segs[0].startMs).toBeGreaterThan(600);
    expect(segs[0].startMs).toBeLessThan(1000);
    expect(segs[1].endMs).toBeGreaterThan(4400);
  });
  it('ignores very short noises', () => {
    expect(run([silence(1000), tone(150), silence(1000)])).toHaveLength(0);
  });
  it('force-cuts long monologues', () => {
    const segs = run([silence(500), tone(25000), silence(1000)], { maxSegmentMs: 10000 });
    expect(segs.length).toBe(3);
    expect(segs[0].forced).toBe(true);
    expect(segs[2].forced).toBe(false);
  });
  it('restarts positions from 0 after reset', () => {
    const segs: Segment[] = [];
    const s = new Segmenter();
    s.onSegment = (x) => segs.push(x);
    const feed = (p: Float32Array) => {
      for (let i = 0; i < p.length; i += 1600) s.push(p.subarray(i, i + 1600));
    };
    feed(silence(5000));
    s.reset();
    feed(silence(1000));
    feed(tone(1000));
    feed(silence(1000));
    expect(segs).toHaveLength(1);
    expect(segs[0].startMs).toBeLessThan(1000);
  });
  it('closes a long phrase on a short breath instead of force-cutting it', () => {
    // 10 s of talking, a 300 ms breath, then more: early on that pause is too short,
    // but after 10 s it is enough to close the phrase naturally.
    expect(run([silence(500), tone(2000), silence(300), tone(2000), silence(1000)])).toHaveLength(1);
    const segs = run([silence(500), tone(10000), silence(300), tone(4000), silence(1000)]);
    expect(segs).toHaveLength(2);
    expect(segs.every((s) => !s.forced)).toBe(true);
  });
  it('force-cuts at the quietest point of the last seconds', () => {
    // 11 s of loud speech with a quieter dip at ~9.5 s and no real pause.
    const segs = run([silence(500), tone(9000), tone(150, 0.02), tone(4000), silence(1000)], { maxSegmentMs: 10500 });
    expect(segs[0].forced).toBe(true);
    expect(segs[0].endMs).toBeGreaterThan(9300);
    expect(segs[0].endMs).toBeLessThan(9800);
  });
  it('does not split on short pauses', () => {
    expect(run([silence(500), tone(1000), silence(300), tone(1000), silence(1000)])).toHaveLength(1);
  });
});
