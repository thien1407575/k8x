/**
 * Bounded wait for pending watch closes (CS-06b-2c-1 — cs-06b-2b security
 * review Info: "the `closingRef` wait has no timeout").
 *
 * Contract (openspec/changes/cs-06b-2c-columns-autocomplete/design.md
 * §closeWait — frozen; test `closeWait.test.ts`):
 * - `awaitPendingCloses(pending, isCurrent, timeoutMs)` waits until `pending`
 *   is empty — re-reading the set after every settle, so a close added WHILE
 *   waiting is awaited too — and resolves `"settled"` (immediately when the
 *   set is already empty, without awaiting a timer);
 * - after every awaited round (and after the deadline fires) it checks
 *   `isCurrent()` FIRST, before re-reading the set; `false` → resolves
 *   `"superseded"` at once (the set is left as is);
 * - the deadline is `timeoutMs` from the CALL (total, not per round). When
 *   it passes with closes still pending, every still-pending promise is
 *   DELETED from `pending` (abandoned — a hung `unwatch` never blocks a
 *   later run again) and it resolves `"timedOut"`;
 * - a rejected close counts as settled; the timer is always cleared; never
 *   throws.
 */

/** Longest a run waits for closes started outside a run before it proceeds. */
export const CLOSE_WAIT_TIMEOUT_MS = 5_000;

export type CloseWaitResult = "settled" | "timedOut" | "superseded";

export async function awaitPendingCloses(
  pending: Set<Promise<void>>,
  isCurrent: () => boolean,
  timeoutMs: number = CLOSE_WAIT_TIMEOUT_MS,
): Promise<CloseWaitResult> {
  // Nothing pending → settled at once, without arming a timer.
  if (pending.size === 0) return "settled";

  // ONE deadline for the whole wait (from the call, not per round). A
  // setTimeout race — not a clock read — so callers can fake timers only.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"deadline">((resolve) => {
    timer = setTimeout(() => resolve("deadline"), timeoutMs);
  });

  try {
    while (pending.size > 0) {
      // Await this round's closes; a rejection counts as settled.
      const round = Promise.allSettled([...pending]).then(() => "round" as const);
      const outcome = await Promise.race([round, deadline]);
      // After every awaited round (and after the deadline fires) the run's
      // currency is checked FIRST — before re-reading the set.
      if (!isCurrent()) return "superseded"; // set left as is
      if (outcome === "deadline") {
        // Abandon every still-pending close: a hung `unwatch` must never
        // block a later run again.
        pending.clear();
        return "timedOut";
      }
      // Re-read the set: a close added WHILE waiting is awaited too.
    }
    return "settled";
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
