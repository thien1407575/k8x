/** CS-35 S5a acceptance: generic lists refresh on an interval and go stale on failure. RED until 35-5a. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POLL_INTERVAL_MS, startPoll, type PollStatus } from "./poll";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("startPoll", () => {
  it("defaults to a 10 s interval", () => {
    expect(POLL_INTERVAL_MS).toBe(10_000);
  });

  it("does not fetch at start; fetches once per interval", async () => {
    const fetch = vi.fn(async () => {});
    const handle = startPoll({ fetch, onStatus: () => {} });
    expect(fetch).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1);
    expect(fetch).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    expect(fetch).toHaveBeenCalledTimes(3);
    handle.stop();
  });

  it("honours a custom intervalMs", async () => {
    const fetch = vi.fn(async () => {});
    const handle = startPoll({ fetch, onStatus: () => {}, intervalMs: 500 });
    await vi.advanceTimersByTimeAsync(1500);
    expect(fetch).toHaveBeenCalledTimes(3);
    handle.stop();
  });

  it("reports live with lastOkMs after a success", async () => {
    const statuses: PollStatus[] = [];
    let t = 1_000;
    const handle = startPoll({
      fetch: async () => {},
      onStatus: (s) => statuses.push(s),
      now: () => t,
      intervalMs: 100,
    });
    t = 5_000;
    await vi.advanceTimersByTimeAsync(100);
    expect(statuses.at(-1)).toEqual({ kind: "live", lastOkMs: 5_000, failures: 0 });
    handle.stop();
  });

  it("goes stale on failure, keeps lastOkMs, counts failures, then recovers", async () => {
    const statuses: PollStatus[] = [];
    let t = 0;
    let fail = false;
    const handle = startPoll({
      fetch: async () => {
        if (fail) throw new Error("boom");
      },
      onStatus: (s) => statuses.push(s),
      now: () => t,
      intervalMs: 100,
    });
    t = 100;
    await vi.advanceTimersByTimeAsync(100); // ok at 100
    fail = true;
    t = 200;
    await vi.advanceTimersByTimeAsync(100);
    expect(statuses.at(-1)).toEqual({ kind: "stale", lastOkMs: 100, failures: 1 });
    t = 300;
    await vi.advanceTimersByTimeAsync(100);
    expect(statuses.at(-1)).toEqual({ kind: "stale", lastOkMs: 100, failures: 2 });
    fail = false;
    t = 400;
    await vi.advanceTimersByTimeAsync(100);
    expect(statuses.at(-1)).toEqual({ kind: "live", lastOkMs: 400, failures: 0 });
    handle.stop();
  });

  it("seeds lastOkMs from startedOkMs, so the first failure shows the initial load time", async () => {
    const statuses: PollStatus[] = [];
    const handle = startPoll({
      fetch: async () => {
        throw new Error("down");
      },
      onStatus: (s) => statuses.push(s),
      startedOkMs: 42,
      intervalMs: 100,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(statuses.at(-1)).toEqual({ kind: "stale", lastOkMs: 42, failures: 1 });
    handle.stop();
  });

  it("never runs two fetches at once: a tick while one is pending is skipped", async () => {
    const pending = deferred();
    const fetch = vi.fn(() => pending.promise);
    const handle = startPoll({ fetch, onStatus: () => {}, intervalMs: 100 });
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch).toHaveBeenCalledTimes(1);
    pending.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(fetch).toHaveBeenCalledTimes(2);
    handle.stop();
  });

  it("stop() clears the timer and silences a late result", async () => {
    const pending = deferred();
    const statuses: PollStatus[] = [];
    const fetch = vi.fn(() => pending.promise);
    const handle = startPoll({ fetch, onStatus: (s) => statuses.push(s), intervalMs: 100 });
    await vi.advanceTimersByTimeAsync(100);
    expect(fetch).toHaveBeenCalledTimes(1);
    handle.stop();
    pending.reject(new Error("late"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual([]);
  });

  it("refreshNow() fetches immediately and obeys the in-flight guard", async () => {
    const pending = deferred();
    const fetch = vi.fn(() => pending.promise);
    const handle = startPoll({ fetch, onStatus: () => {}, intervalMs: 10_000 });
    handle.refreshNow();
    handle.refreshNow();
    expect(fetch).toHaveBeenCalledTimes(1);
    pending.resolve();
    await vi.advanceTimersByTimeAsync(0);
    handle.refreshNow();
    expect(fetch).toHaveBeenCalledTimes(2);
    handle.stop();
  });
});
