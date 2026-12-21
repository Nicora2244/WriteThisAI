import { describe, expect, it } from 'vitest';
import { collapseStutter, isRestart, pieces, similarity, TURN_GAP_MS, turnText, Turns, type SegIn } from './turns.ts';

let id = 0;
const seg = (lang: 'en' | 'es', text: string, startMs: number, endMs = startMs + 1500, filler = false): SegIn => ({
  id: ++id,
  startMs,
  endMs,
  lang,
  text,
  filler,
});

describe('isRestart (false starts)', () => {
  it('detects a fragment that is then said in full', () => {
    expect(isRestart('I think', 'I think that you should')).toBe(true);
    expect(isRestart('Can you tell me', 'Can you tell me your date of birth?')).toBe(true);
    expect(isRestart('Yes.', 'Yes, doctor, I have a headache.')).toBe(true);
    expect(isRestart('Pues fíjese', 'Pues fíjese que me duele la rodilla')).toBe(true);
  });
  it('tolerates a cut inside the last word, a leading hesitation, and a one-letter ASR variant', () => {
    expect(isRestart('Can you tell me yo', 'Can you tell me your name')).toBe(true);
    expect(isRestart('I think', 'Um, I think that you should')).toBe(true);
    expect(isRestart('Do you take any medication', 'Do you take any medications daily?')).toBe(true);
  });
  it('does NOT replace a different sentence that shares a stem', () => {
    expect(isRestart('Do you take any medications', 'Do you take any vitamins, supplements, or herbs?')).toBe(false);
    expect(isRestart('Is there a history of diabetes', 'Is there a history of cancer in the family')).toBe(false);
  });
  it('needs the next text to be longer', () => {
    expect(isRestart('I think that you should', 'I think')).toBe(false);
    expect(isRestart('Thank you', 'Thank you')).toBe(false);
  });
});

describe('collapseStutter', () => {
  it('removes doubled function words and doubled short phrases', () => {
    expect(collapseStutter('I want the the results')).toBe('I want the results');
    expect(collapseStutter('Yo creo que que me duele')).toBe('Yo creo que me duele');
    expect(collapseStutter('I think I think that you should')).toBe('I think that you should');
    expect(collapseStutter('Tengo que tengo que ir al baño')).toBe('Tengo que ir al baño');
    expect(collapseStutter('I think, I think that you should.')).toBe('I think that you should.');
  });
  it('keeps emphasis and digits', () => {
    expect(collapseStutter('No, no, no tengo ninguna')).toBe('No, no, no tengo ninguna');
    expect(collapseStutter('Yes yes')).toBe('Yes yes');
    expect(collapseStutter('Mi número es 3 3 3 3')).toBe('Mi número es 3 3 3 3');
    expect(collapseStutter('2 5 2 5')).toBe('2 5 2 5');
  });
});

describe('similarity', () => {
  it('is high for the same sentence and low for different ones', () => {
    expect(similarity('Are you taking any medications right now?', 'are you taking any medications right now')).toBe(1);
    expect(similarity('Are you taking any medications', 'Do you smoke or drink alcohol')).toBeLessThan(0.4);
  });
});

describe('Turns', () => {
  it('joins consecutive segments of the same speaker into one turn', () => {
    const t = new Turns();
    const a = t.add(seg('en', 'You are not to drink or eat any solid food.', 0));
    const b = t.add(seg('en', 'This includes candy, mints, or chewing gum.', 3000)); // 1.5 s pause
    expect(a.kind).toBe('new');
    expect(b.kind).toBe('append');
    expect(t.turns).toHaveLength(1);
    expect(turnText(t.turns[0])).toBe('You are not to drink or eat any solid food. This includes candy, mints, or chewing gum.');
  });
  it('starts a new turn when the language changes or the pause is long', () => {
    const t = new Turns();
    t.add(seg('en', 'What is your name?', 0));
    expect(t.add(seg('es', 'Me llamo Ana.', 2000)).kind).toBe('new');
    expect(t.add(seg('es', 'Y tengo cuarenta años.', 2000 + 1500 + TURN_GAP_MS + 500)).kind).toBe('new');
    expect(t.turns).toHaveLength(3);
  });
  it('replaces a false start with the full sentence', () => {
    const t = new Turns();
    t.add(seg('en', 'Can you tell me', 0));
    const r = t.add(seg('en', 'Can you tell me your date of birth?', 2200));
    expect(r.kind).toBe('replace');
    expect(t.turns).toHaveLength(1);
    expect(turnText(t.turns[0])).toBe('Can you tell me your date of birth?');
  });
  it('drops a filler inside a turn and keeps one that stands alone', () => {
    const t = new Turns();
    t.add(seg('en', 'So the next step is', 0));
    expect(t.add(seg('en', 'Um...', 1800, 2300, true)).kind).toBe('dropped');
    const lone = new Turns();
    expect(lone.add(seg('en', 'Um...', 0, 500, true)).kind).toBe('standalone');
  });
  it('lets dictated digits inherit the speaker and joins their fragments', () => {
    const t = new Turns();
    t.add(seg('es', 'Mi número es', 0));
    t.add(seg('en', '200-845-', 2000)); // digits mislabelled as English
    t.add(seg('en', '6', 3700));
    expect(t.turns).toHaveLength(1);
    expect(t.turns[0].lang).toBe('es');
    expect(turnText(t.turns[0])).toBe('Mi número es 200-845-6');
    expect(pieces(t.turns[0]).map((p) => p.segIds.length)).toEqual([1, 2]);
  });
  it('marks a nearly identical repeat of what the same person just said', () => {
    const t = new Turns();
    t.add(seg('en', 'You might have a twisted ankle and both knees look fine.', 0));
    t.add(seg('es', 'Este es el intérprete, voy a pedir una repetición.', 8000));
    const r = t.add(seg('en', 'you might have a twisted ankle and both knees look fine', 16000));
    expect(r.kind).toBe('new');
    expect(t.turns.at(-1)!.repeatOf).toBe(t.turns[0].id);
  });
  it('does not flag short or different turns as repeats', () => {
    const t = new Turns();
    t.add(seg('en', 'Okay.', 0));
    t.add(seg('es', 'Sí.', 4000));
    t.add(seg('en', 'Okay.', 8000));
    expect(t.turns.every((x) => x.repeatOf === null)).toBe(true);
  });
  it('applies stutter cleanup to what it stores', () => {
    const t = new Turns();
    t.add(seg('en', 'We need to we need to check the the results', 0));
    expect(turnText(t.turns[0])).toBe('We need to check the results');
  });
});
