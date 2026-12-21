// The coach engine: feeds segments to the rules, removes repeats, remembers what happened in the
// call (allergies, holds) and produces time-based reminders. It holds no text of its own beyond
// what the rules write, and nothing leaves memory.

import {
  SEGMENT_RULES,
  WINDOW_RULES,
  allergyConflictHit,
  allergyHit,
  findAllergies,
  findMeds,
  familyOf,
  type RecentSeg,
} from './rules.ts';
import type { Advisory, Hit, SegmentInput } from './types.ts';

const MIN = 60_000;
export const HOLD_LIMIT_MS = 10 * MIN;
/** Advice about safety or privacy is never silenced or made rarer, whatever the user does. */
export const PROTECTED_RULES = new Set(['allergy', 'allergy-conflict', 'violence', 'other-patient', 'addressed-to-interpreter', 'consent-witness', 'sight-translation', 'emergency']);

/** What the app has learned about which advice the user finds useful. */
export interface Tuning {
  muted(ruleId: string): boolean;
  scale(ruleId: string): number;
}

export const LONG_CALL_MS = [75 * MIN, 90 * MIN] as const;

export class Coach {
  private seq = 0;
  private fired = new Map<string, number>();
  private recent: RecentSeg[] = [];
  private allergies: { allergen: string; family: string | null }[] = [];
  private longCallDone = new Set<number>();
  readonly list: Advisory[] = [];
  tuning: Tuning = { muted: () => false, scale: () => 1 };

  /** Clears everything (a new call). */
  reset() {
    this.seq = 0;
    this.fired.clear();
    this.recent = [];
    this.allergies = [];
    this.longCallDone.clear();
    this.list.length = 0;
  }

  /** Processes one segment; returns the advisories that are new. */
  feed(seg: SegmentInput, nowMs: number = seg.endMs): Advisory[] {
    const hits: Hit[] = [];

    for (const rule of SEGMENT_RULES) {
      const r = rule(seg);
      if (!r) continue;
      if (Array.isArray(r)) hits.push(...r);
      else hits.push(r);
    }

    // Allergies: remember them, and compare every medicine named afterwards.
    for (const a of findAllergies(seg)) {
      if (!this.allergies.some((x) => x.allergen === a.allergen)) {
        this.allergies.push(a);
        hits.push(allergyHit(a));
      }
    }
    for (const med of findMeds(seg.text)) {
      const fam = familyOf(med);
      for (const a of this.allergies) {
        const same = fam && a.family === fam;
        const named = a.allergen.split(' ').includes(med);
        // A medicine that is itself the allergen being described is not a conflict.
        if ((same || named) && !seg.text.toLowerCase().includes(`allergic to ${med}`) && !seg.text.toLowerCase().includes(`alérgic`)) {
          hits.push(allergyConflictHit(med, a.allergen, a.family ?? med));
        }
      }
    }

    this.recent.push({ lang: seg.lang, startMs: seg.startMs, endMs: seg.endMs, lowConfidence: seg.lowConfidence, looped: seg.looped });
    if (this.recent.length > 20) this.recent.shift();
    for (const rule of WINDOW_RULES) {
      const r = rule(this.recent);
      if (r) hits.push(r);
    }

    return this.accept(hits, nowMs);
  }

  /** Time-based reminders (long call). Call it about once a second or minute. */
  tick(nowMs: number): Advisory[] {
    const hits: Hit[] = [];
    LONG_CALL_MS.forEach((limit, i) => {
      if (nowMs >= limit && !this.longCallDone.has(i)) {
        this.longCallDone.add(i);
        const min = Math.round(limit / MIN);
        hits.push({
          ruleId: 'long-call',
          kind: 'flow',
          severity: i === 0 ? 'info' : 'warn',
          title: `La llamada lleva ${min} minutos`,
          detail:
            i === 0
              ? 'En llamadas largas pregunta si necesitan un descanso para ti. Si pasan de 90 minutos, avisa al proveedor: la fatiga baja la exactitud y puedes pedir una transferencia o un relevo.'
              : 'Con 90 minutos o más, avisa al proveedor de que la fatiga afecta la exactitud y pide una pausa o un relevo. Deja la nota si transfieres.',
          actions: [],
          key: `long-call-${min}`,
        });
      }
    });
    return this.accept(hits, nowMs);
  }

  /** Marks a hold as ended (the user pressed the button, or speech resumed). */
  endHold(id: string, nowMs: number) {
    const a = this.list.find((x) => x.id === id);
    if (a?.timer && a.timer.endedAt === undefined) a.timer.endedAt = nowMs;
  }

  dismiss(id: string) {
    const a = this.list.find((x) => x.id === id);
    if (a) a.dismissed = true;
  }

  active(): Advisory[] {
    return this.list.filter((a) => !a.dismissed);
  }

  private accept(hits: Hit[], nowMs: number): Advisory[] {
    const out: Advisory[] = [];
    for (const h of hits) {
      const protectedRule = PROTECTED_RULES.has(h.ruleId);
      if (!protectedRule && this.tuning.muted(h.ruleId)) continue;
      const k = `${h.ruleId}|${h.key ?? ''}`;
      const last = this.fired.get(k);
      const cooldown = h.cooldownMs === undefined ? undefined : h.cooldownMs * (protectedRule ? 1 : this.tuning.scale(h.ruleId));
      if (last !== undefined && (cooldown === undefined || nowMs - last < cooldown)) continue;
      this.fired.set(k, nowMs);
      const a: Advisory = {
        id: `a${++this.seq}`,
        ruleId: h.ruleId,
        kind: h.kind,
        severity: h.severity,
        title: h.title,
        detail: h.detail,
        trigger: h.trigger,
        atMs: nowMs,
        actions: h.actions,
      };
      if (h.ruleId === 'hold') a.timer = { startedAt: nowMs, limitMs: HOLD_LIMIT_MS };
      this.list.push(a);
      out.push(a);
    }
    return out;
  }
}
