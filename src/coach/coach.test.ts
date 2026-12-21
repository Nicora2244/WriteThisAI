import { describe, expect, it } from 'vitest';
import { Coach, HOLD_LIMIT_MS } from './engine.ts';
import { findMeds } from './rules.ts';
import type { Lang, SegmentInput } from './types.ts';

let t = 0;
const seg = (text: string, lang: Lang = 'en', extra: Partial<SegmentInput> = {}): SegmentInput => {
  t += 4000;
  return { text, lang, turnId: 1, startMs: t - 3000, endMs: t, turnMs: 3000, lowConfidence: false, looped: false, ...extra };
};
const ids = (c: Coach, text: string, lang: Lang = 'en', extra: Partial<SegmentInput> = {}) => c.feed(seg(text, lang, extra)).map((a) => a.ruleId);

describe('coach rules', () => {
  it('detects a hold and starts a 10-minute timer', () => {
    const c = new Coach();
    const out = c.feed(seg("Okay, hold on a second, I'll be right back."));
    expect(out.map((a) => a.ruleId)).toContain('hold');
    expect(out[0].timer?.limitMs).toBe(HOLD_LIMIT_MS);
  });

  it('does not repeat the same hold inside its cooldown', () => {
    const c = new Coach();
    expect(ids(c, 'Hold on a second.')).toContain('hold');
    expect(ids(c, 'One moment please.')).not.toContain('hold');
  });

  it('flags a request for a female interpreter', () => {
    expect(ids(new Coach(), 'She would like a female interpreter please.')).toContain('transfer-gender');
  });

  it('flags a wrong language, with the language name', () => {
    const c = new Coach();
    const out = c.feed(seg('The patient only speaks Portuguese.'));
    const hit = out.find((a) => a.ruleId === 'transfer-language');
    expect(hit?.title).toContain('Portuguese');
  });

  it('flags "no hablo español"', () => {
    expect(ids(new Coach(), 'No hablo español.', 'es')).toContain('transfer-language');
  });

  it('flags a request not to interpret', () => {
    expect(ids(new Coach(), "You don't need to interpret that.")).toContain('no-interpret');
  });

  it('asks for spelling of a surname said by the provider', () => {
    const c = new Coach();
    const out = c.feed(seg('The last name is Hernandez.'));
    expect(out.find((a) => a.ruleId === 'spell-name')?.title).toContain('Hernandez');
  });

  it('ignores ordinary sentences that mention a name word', () => {
    expect(ids(new Coach(), 'What is your name?')).not.toContain('spell-name');
  });

  it('finds medicines by name and by typical ending', () => {
    expect(findMeds('She takes metformin and amoxicillin, and lisinopril.')).toEqual(expect.arrayContaining(['metformin', 'amoxicillin', 'lisinopril']));
    expect(findMeds('We will go home.')).toEqual([]);
  });

  it('warns when a medicine is of the same family as a stated allergy', () => {
    const c = new Coach();
    c.feed(seg('She is allergic to penicillin.'));
    const out = c.feed(seg("I'm going to prescribe amoxicillin twice a day."));
    const conflict = out.find((a) => a.ruleId === 'allergy-conflict');
    expect(conflict?.severity).toBe('alert');
    expect(conflict?.title).toContain('amoxicillin');
  });

  it('does not warn for an unrelated medicine', () => {
    const c = new Coach();
    c.feed(seg('She is allergic to penicillin.'));
    expect(ids(c, 'Take metformin with meals.')).not.toContain('allergy-conflict');
  });

  it('does not treat "allergic to anything" as an allergen', () => {
    expect(ids(new Coach(), 'Is she allergic to anything?')).not.toContain('allergy');
  });

  it('notes a serious topic from the patient with an alert level', () => {
    const c = new Coach();
    const out = c.feed(seg('Mi esposo me pega cuando toma.', 'es'));
    expect(out.find((a) => a.ruleId === 'violence')?.severity).toBe('alert');
  });

  it('notices someone talking to the interpreter', () => {
    expect(ids(new Coach(), 'Interpreter, what do you think she should do?')).toContain('addressed-to-interpreter');
    expect(ids(new Coach(), 'Thank you, interpreter.')).not.toContain('addressed-to-interpreter');
  });

  it('flags another patient', () => {
    expect(ids(new Coach(), 'The other patient in the next room is worse.')).toContain('other-patient');
  });

  it('flags children under seven, not older ones', () => {
    expect(ids(new Coach(), 'He is a 4-year-old boy.')).toContain('child');
    expect(ids(new Coach(), 'She is a 12-year-old girl.')).not.toContain('child');
    expect(ids(new Coach(), 'Mi hija tiene tres años.', 'es')).toContain('child');
  });

  it('suggests the closing when the call seems to end', () => {
    expect(ids(new Coach(), "That's all, thank you for your help.")).toContain('closing');
  });

  it('flags long speeches only past the limit', () => {
    expect(ids(new Coach(), 'And then it started.', 'en', { turnMs: 10_000 })).not.toContain('long-speech');
    expect(ids(new Coach(), 'And then it started.', 'en', { turnMs: 30_000 })).toContain('long-speech');
  });

  it('flags a dial-out request', () => {
    expect(ids(new Coach(), 'We need to call the mother to get consent.')).toContain('dial-out');
  });

  it('flags an emergency', () => {
    expect(ids(new Coach(), "We're calling 911, he's not breathing.")).toContain('emergency');
  });
});

describe('coach engine', () => {
  it('detects difficult audio from several doubtful segments', () => {
    const c = new Coach();
    for (let i = 0; i < 3; i++) c.feed(seg('mm the', 'en', { lowConfidence: true }));
    const out = c.feed(seg('uh', 'en', { lowConfidence: true }));
    expect([...out, ...c.list].some((a) => a.ruleId === 'audio')).toBe(true);
  });

  it('detects people talking over each other', () => {
    const c = new Coach();
    const flip = (lang: Lang) => c.feed({ text: 'x', lang, turnId: 1, startMs: t, endMs: t + 800, turnMs: 800, lowConfidence: false, looped: false });
    const langs: Lang[] = ['en', 'es', 'en', 'es', 'en'];
    for (const l of langs) {
      flip(l);
      t += 900;
    }
    expect(c.list.some((a) => a.ruleId === 'overlap')).toBe(true);
  });

  it('reminds at 75 and 90 minutes, once each', () => {
    const c = new Coach();
    expect(c.tick(74 * 60_000)).toHaveLength(0);
    expect(c.tick(75 * 60_000)).toHaveLength(1);
    expect(c.tick(76 * 60_000)).toHaveLength(0);
    expect(c.tick(90 * 60_000)).toHaveLength(1);
  });

  it('lets the user dismiss and end a hold', () => {
    const c = new Coach();
    const [a] = c.feed(seg('Hold on please.'));
    c.endHold(a.id, 5000);
    expect(c.list[0].timer?.endedAt).toBe(5000);
    c.dismiss(a.id);
    expect(c.active()).toHaveLength(0);
  });

  it('reset starts a clean call', () => {
    const c = new Coach();
    c.feed(seg('Hold on please.'));
    c.reset();
    expect(c.list).toHaveLength(0);
    expect(ids(c, 'Hold on please.')).toContain('hold');
  });
});
