/**
 * CS-35 S2 (35-2): shared status tone for every kind (P1, P16).
 * Frozen interface: openspec/changes/cs-35-resource-list-ux/design.md section 2.
 * Tests: statusTone.test.ts. Tone is never shown alone: the cell renders
 * icon + text + colour (ui-ux section 4).
 */
export type Tone = "ok" | "warn" | "err" | "info" | "neutral";

/** Severity rank for sorting: err 0, warn 1, info 2, ok 3, neutral 4. */
export const TONE_RANK: Readonly<Record<Tone, number>> = { err: 0, warn: 1, info: 2, ok: 3, neutral: 4 };

const WORD_TONE: Readonly<Record<string, Tone>> = {
  Running: "ok",
  Succeeded: "ok",
  Complete: "ok",
  Bound: "ok",
  Active: "ok",
  Ready: "ok",
  Available: "ok",
  Normal: "ok",
  Pending: "warn",
  ContainerCreating: "warn",
  PodInitializing: "warn",
  Terminating: "warn",
  Suspended: "warn",
  SchedulingDisabled: "warn",
  Progressing: "warn",
  Warning: "warn",
  Unknown: "warn",
  Released: "warn",
  Retry: "warn",
  Failed: "err",
  Error: "err",
  CrashLoopBackOff: "err",
  BackOff: "err",
  ImagePullBackOff: "err",
  ErrImagePull: "err",
  CreateContainerError: "err",
  OOMKilled: "err",
  Evicted: "err",
  NotReady: "err",
  Lost: "err",
  Unschedulable: "err",
  Scaling: "info",
  Updating: "info",
};

function toneOfWord(word: string): Tone {
  if (word.startsWith("Init:")) {
    const rest = word.slice("Init:".length);
    if (/^\d+\/\d+$/.test(rest)) return "warn";
    const inner = toneOfWord(rest);
    return inner === "neutral" ? "warn" : inner;
  }
  return Object.prototype.hasOwnProperty.call(WORD_TONE, word) ? WORD_TONE[word] : "neutral";
}

/** Status word (pod phase, node condition, job state, event type...) to tone. Unknown or empty = neutral. */
export function toneOfStatus(word: string | null): Tone {
  if (word === null) return "neutral";
  const trimmed = word.trim();
  if (trimmed === "") return "neutral";
  // Node conditions join with a comma ("Ready,SchedulingDisabled"): worst part wins.
  let worst: Tone = "neutral";
  for (const part of trimmed.split(",")) {
    const tone = toneOfWord(part.trim());
    if (TONE_RANK[tone] < TONE_RANK[worst]) worst = tone;
  }
  return worst;
}

/** "x/y" ready cell: x == y > 0 ok; 0 < x < y warn; 0/y (y > 0) err; 0/0 or unparsable neutral. */
export function toneOfReady(cell: string | null): Tone {
  if (cell === null) return "neutral";
  const m = /^(\d+)\/(\d+)$/.exec(cell.trim());
  if (m === null) return "neutral";
  const x = Number(m[1]);
  const y = Number(m[2]);
  if (y === 0) return "neutral";
  if (x === 0) return "err";
  return x >= y ? "ok" : "warn";
}
