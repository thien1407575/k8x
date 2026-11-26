/**
 * CS-47 — CronJob next run (FROZEN interface, design.md §4). Slice 47-1 replaces the body only.
 * No dependency (#36): a small 5-field evaluator. UTC / absent timeZone only; any other zone is
 * reported as `unsupported` (open question 2), never guessed.
 */
export type NextRun =
  | { kind: "at"; at: Date }
  | { kind: "invalid" }
  | { kind: "unsupported"; reason: string };

/** First instant strictly after `from` that matches `schedule`, in UTC.
 *  Supports `*`, `a`, `a-b`, step `/n` (`*` or `a-b` base), comma lists, month/day names, and the
 *  @hourly @daily @midnight @weekly @monthly @yearly @annually macros. When both day-of-month and
 *  day-of-week are restricted, either matching is enough (Vixie cron). Search horizon 8 years (Feb 29). */
export function nextRunOf(_schedule: string, _from: Date, _timeZone?: string | null): NextRun {
  throw new Error("not implemented (CS-47 slice 47-1)");
}
