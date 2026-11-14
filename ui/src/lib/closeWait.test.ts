/**
 * CS-06b-2c-1 acceptance tests — bounded wait for pending watch closes
 * (cs-06b-2b security review Info; openspec/changes/
 * cs-06b-2c-columns-autocomplete/design.md §closeWait).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSE_WAIT_TIMEOUT_MS, awaitPendingCloses, type CloseWaitResult } from "./closeWait";

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Track the wait's result without awaiting it. */
function track(p: Promise<CloseWaitResult>) {
  const box: { result: CloseWaitResult | null } = { result: null };
  void p.then((r) => {
    box.result = r;
  });
  return box;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("awaitPendingCloses", () => {
  it("waits for every pending close, including one added while waiting", async () => {
    const a = deferred();
    const b = deferred();
    const pending = new Set<Promise<void>>([a.promise]);
    const box = track(awaitPendingCloses(pending, () => true));
    await vi.advanceTimersByTimeAsync(10);
    expect(box.result).toBeNull();
    pending.add(b.promise);
    a.resolve();
    pending.delete(a.promise);
    await vi.advanceTimersByTimeAsync(10);
    expect(box.result).toBeNull(); // b still pending
    b.resolve();
    pending.delete(b.promise);
    await vi.advanceTimersByTimeAsync(10);
    expect(box.result).toBe("settled");
  });

  it("a hung close times out after CLOSE_WAIT_TIMEOUT_MS and is abandoned", async () => {
    expect(CLOSE_WAIT_TIMEOUT_MS).toBe(5_000);
    const hung = deferred();
    const pending = new Set<Promise<void>>([hung.promise]);
    const box = track(awaitPendingCloses(pending, () => true));
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_TIMEOUT_MS - 1);
    expect(box.result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(box.result).toBe("timedOut");
    expect(pending.size).toBe(0);
  });

  it("a superseded run stops waiting as soon as a close settles", async () => {
    const a = deferred();
    const b = deferred();
    const pending = new Set<Promise<void>>([a.promise, b.promise]);
    let current = true;
    const box = track(awaitPendingCloses(pending, () => current, 1_000));
    current = false;
    a.resolve();
    pending.delete(a.promise);
    b.resolve();
    pending.delete(b.promise);
    await vi.advanceTimersByTimeAsync(0);
    expect(box.result).toBe("superseded");
  });

  it("nothing pending → settled without waiting for a timer (guard)", async () => {
    await expect(awaitPendingCloses(new Set(), () => true)).resolves.toBe("settled");
  });
});
