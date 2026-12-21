import { describe, expect, it } from 'vitest';
import { applyFixes, buildReport, cleanFix, cooldownScale, emptyStore, mergeSession, newSession, parseStore } from './store.ts';

describe('learn store', () => {
  it('merges a session into summaries and totals, nothing else', () => {
    const store = emptyStore();
    const s = newSession();
    s.segs = 40;
    s.doubtful = 4;
    s.looped = 1;
    s.latencySum = 40 * 1500;
    s.audioMs = 20 * 60_000;
    s.rules.hold = { fired: 2, opened: 1, dismissed: 1 };
    s.terms['diabetes'] = 3;
    expect(mergeSession(store, s, new Date(2026, 11, 22))).toBe(true);
    expect(store.sessions[0]).toMatchObject({ day: '2026-12-22', minutes: 20, segs: 40, doubtfulPct: 10, loopedPct: 2.5, avgLatencyMs: 1500 });
    expect(store.rules.hold).toEqual({ fired: 2, opened: 1, dismissed: 1 });
    expect(store.terms.diabetes).toBe(3);
    // The serialized store has no free text from the call.
    expect(JSON.stringify(store)).not.toMatch(/prescribe|penicillin/);
  });

  it('ignores an empty session', () => {
    expect(mergeSession(emptyStore(), newSession())).toBe(false);
  });

  it('shows advice less often when it is always closed without opening', () => {
    const store = emptyStore();
    store.rules.audio = { fired: 6, opened: 0, dismissed: 4 };
    store.rules.hold = { fired: 6, opened: 5, dismissed: 4 };
    store.rules.new = { fired: 1, opened: 0, dismissed: 1 };
    expect(cooldownScale(store, 'audio')).toBe(3);
    expect(cooldownScale(store, 'hold')).toBe(1);
    expect(cooldownScale(store, 'new')).toBe(1);
    expect(cooldownScale(store, 'unknown')).toBe(1);
  });

  it('applies word corrections to whole words and keeps the capital', () => {
    const fixes = [{ from: 'calva', to: 'calma', lang: 'es' as const }];
    expect(applyFixes('Calva, por favor. Es una calva grande, calvario.', 'es', fixes)).toBe('Calma, por favor. Es una calma grande, calvario.');
    expect(applyFixes('calva', 'en', fixes)).toBe('calva');
  });

  it('works with corrections that contain symbols', () => {
    const fixes = [{ from: 'a.m.', to: 'AM', lang: 'en' as const }];
    expect(applyFixes('at 9 a.m. today', 'en', fixes)).toBe('at 9 AM today');
  });

  it('rejects unusable corrections', () => {
    expect(cleanFix('', 'x', 'es')).toBeNull();
    expect(cleanFix('Calma', 'calma', 'es')).toBeNull();
    expect(cleanFix('  calva ', ' calma ', 'es')).toEqual({ from: 'calva', to: 'calma', lang: 'es' });
  });

  it('ignores a malformed saved store', () => {
    expect(parseStore('hello')).toEqual(emptyStore());
    expect(parseStore({ notes: [{ id: 1 }], fixes: [{ from: 1 }], sessions: [7] })).toEqual(emptyStore());
  });

  it('builds a report with only counts and the user\'s own notes', () => {
    const store = emptyStore();
    store.notes.push({ id: 'n1', at: '2026-12-22', kind: 'falta', text: 'Falta un aviso para consentimiento', done: false });
    store.fixes.push({ from: 'calva', to: 'calma', lang: 'es' });
    const r = buildReport(store, new Date(2026, 11, 22));
    expect(r).toContain('[FALTA] Falta un aviso para consentimiento');
    expect(r).toContain('ES: "calva" → "calma"');
  });
});

import { Learner } from './learner.ts';
import type { KnowledgePack } from '../knowledge/pack.ts';

describe('learner', () => {
  const pack = {
    format: 'writethisai-knowledge', version: 1, name: 't', builtAt: '', scripts: [], notes: [], sections: [], manual: [],
    glossary: [{ en: 'Diabetes', es: 'diabetes' }, { en: 'Hysterectomy', es: 'Histerectomía' }],
    acronyms: [{ abbr: 'MRI', en: 'magnetic resonance imaging', es: 'Resonancia magnética' }],
  } as KnowledgePack;

  it('counts glossary terms and never keeps the sentence', () => {
    const l = new Learner();
    l.setPack(pack);
    l.segment({ text: 'Maria Lopez has diabetes and needs an MRI on 12/3.', lang: 'en', doubtful: false, looped: false, langFixed: false, latencyMs: 1000, audioMs: 4000 });
    l.segment({ text: 'Tiene diabetes y le hicieron una histerectomía.', lang: 'es', doubtful: true, looped: false, langFixed: false, latencyMs: 2000, audioMs: 3000 });
    l.flush();
    expect(l.store.terms).toMatchObject({ diabetes: 2, MRI: 1, hysterectomy: 1 });
    expect(l.store.sessions[0]).toMatchObject({ segs: 2, doubtfulPct: 50 });
    expect(JSON.stringify(l.store)).not.toMatch(/Maria|Lopez|12\/3/);
  });

  it('lets the user correct and silence', () => {
    const l = new Learner();
    expect(l.addFix('calva', 'calma', 'es')).toBe(true);
    expect(l.fixText('Calva por favor', 'es')).toBe('Calma por favor');
    l.toggleMute('hold');
    expect(l.tuning.muted('hold')).toBe(true);
    l.toggleMute('hold');
    expect(l.tuning.muted('hold')).toBe(false);
  });
});
