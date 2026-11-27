/**
 * CS-35 S5a (35-5a): interval refresh + stale tracking for generic lists (no watch).
 * STUB; tests: poll.test.ts. Frozen behaviour (the test file is the contract):
 * - first `fetch` happens one `intervalMs` after `startPoll` (the component does the first load);
 * - never two fetches in flight: a tick while one is pending is skipped;
 * - `fetch` resolves -> status `live`, `lastOkMs = now()`, `failures = 0`;
 * - `fetch` rejects -> status `stale`, `lastOkMs` kept, `failures + 1`; polling continues;
 * - `stop()` clears the timer and silences later results; `refreshNow()` fetches at once (same guards).
 */
export const POLL_INTERVAL_MS = 10_000;

export type PollStatus = {
  kind: "live" | "stale";
  /** Epoch ms of the last successful fetch (seeded by `startedOkMs`); null when none yet. */
  lastOkMs: number | null;
  failures: number;
};

export type PollOptions = {
  fetch: () => Promise<void>;
  onStatus: (status: PollStatus) => void;
  intervalMs?: number;
  now?: () => number;
  /** Epoch ms of the initial successful load, if any (seeds `lastOkMs`). */
  startedOkMs?: number | null;
};

export type PollHandle = { stop: () => void; refreshNow: () => void };

export function startPoll(o: PollOptions): PollHandle {
  const intervalMs = o.intervalMs ?? POLL_INTERVAL_MS;
  const now = o.now ?? Date.now;
  let lastOkMs: number | null = o.startedOkMs ?? null;
  let failures = 0;
  let inFlight = false;
  let stopped = false;

  const run = () => {
    if (stopped || inFlight) return;
    inFlight = true;
    o.fetch().then(
      () => {
        inFlight = false;
        if (stopped) return;
        lastOkMs = now();
        failures = 0;
        o.onStatus({ kind: "live", lastOkMs, failures });
      },
      () => {
        inFlight = false;
        if (stopped) return;
        failures += 1;
        o.onStatus({ kind: "stale", lastOkMs, failures });
      },
    );
  };

  const timer = setInterval(run, intervalMs);
  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
    refreshNow: run,
  };
}
