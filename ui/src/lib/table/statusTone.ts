/**
 * CS-35 S2 (35-2): shared status tone for every kind (P1, P16).
 * Frozen interface: openspec/changes/cs-35-resource-list-ux/design.md section 2.
 * STUB: the implementer fills the bodies; tests: statusTone.test.ts.
 */
export type Tone = "ok" | "warn" | "err" | "info" | "neutral";

/** Severity rank for sorting: err 0, warn 1, info 2, ok 3, neutral 4. */
export const TONE_RANK: Readonly<Record<Tone, number>> = { err: 0, warn: 1, info: 2, ok: 3, neutral: 4 };

/** Status word (pod phase, node condition, job state, event type...) to tone. Unknown or empty = neutral. */
export function toneOfStatus(_word: string | null): Tone {
  throw new Error("cs-35: not implemented");
}

/** "x/y" ready cell: x == y > 0 ok; 0 < x < y warn; 0/y (y > 0) err; 0/0 or unparsable neutral. */
export function toneOfReady(_cell: string | null): Tone {
  throw new Error("cs-35: not implemented");
}
