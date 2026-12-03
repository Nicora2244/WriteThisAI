// Text clean-up for Whisper output.

/**
 * Whisper sometimes gets stuck repeating a phrase ("Yes, please. Yes, please.
 * Yes, please. …" ×7 in a real call). Collapses any phrase of 1–8 words that
 * repeats 3+ times in a row down to two copies (people do say "Okay. Okay.").
 */
export function collapseRepeats(text: string): { text: string; looped: boolean } {
  const words = text.split(/\s+/).filter(Boolean);
  const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  let looped = false;
  const out: string[] = [];
  let i = 0;
  while (i < words.length) {
    let collapsed = false;
    for (let n = 1; n <= 8 && i + n * 3 <= words.length; n++) {
      const unit = words.slice(i, i + n).map(norm).join(' ');
      if (!unit) continue;
      let reps = 1;
      while (
        i + (reps + 1) * n <= words.length &&
        words.slice(i + reps * n, i + (reps + 1) * n).map(norm).join(' ') === unit
      ) {
        reps++;
      }
      if (reps >= 3) {
        out.push(...words.slice(i, i + 2 * n));
        i += reps * n;
        looped = true;
        collapsed = true;
        break;
      }
    }
    if (!collapsed) out.push(words[i++]);
  }
  return { text: out.join(' '), looped };
}

/** True if the text is just a number fragment, e.g. "2-0-0", "8456", "5017.", "200-845-". */
export function isNumberFragment(text: string): boolean {
  const t = text.trim();
  return /\d/.test(t) && /^[\d\s.,\-–/()+]+$/.test(t);
}

/** Joins dictated number pieces: "200-845-" + "6" → "200-845-6"; "8456" + "5017." → "8456 5017." */
export function joinNumberFragments(a: string, b: string): string {
  const left = a.trim().replace(/\.$/, '');
  const right = b.trim();
  return /[-–/]$/.test(left) ? left + right : `${left} ${right}`;
}

/**
 * Phrases that are only hesitation sounds ("Um…", "Eh…", "Hmm.", "And…").
 * Shown dimmed so they don't compete with real content. "Mm-hmm"/"Uh-huh"
 * (assent) count too: they're dimmed, not removed.
 */
export function isFiller(text: string): boolean {
  return /^\s*((u+m+|u+h+|e+h+|e+m+|h+m+|m+|a+h+|o+h+|mm-?hmm|uh-?huh|and|so|e|y|este|pues|like)[\s.,…!?-]*)+$/i.test(text);
}
