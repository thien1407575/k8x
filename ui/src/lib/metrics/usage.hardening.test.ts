/**
 * CS-H1 item 5 (CS-17 L4) acceptance tests — `RefreshGate` must never lose
 * its floor to a non-finite constructor argument
 * (openspec/changes/cs-h1-response-hardening/design.md §5).
 *
 * `Math.max(NaN, 15000)` is `NaN` and `t - last < NaN` is always false, so a
 * NaN floor silently disables throttling; `Infinity` would stop automatic
 * refresh for good. Non-finite floors fall back to `USAGE_REFRESH_FLOOR_MS`.
 */
import { describe, expect, it } from "vitest";
import { MANUAL_REFRESH_MIN_MS, RefreshGate, USAGE_REFRESH_FLOOR_MS } from "./usage";

function clock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe("RefreshGate — non-finite floors", () => {
  for (const floor of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    it(`treats a floor of ${String(floor)} as the default floor`, () => {
      const c = clock();
      const gate = new RefreshGate(floor, c.now);
      expect(gate.tryStart()).toBe(true);
      gate.finish();
      c.advance(1_000);
      expect(gate.tryStart(), "automatic refresh 1 s later must be throttled").toBe(false);
      c.advance(USAGE_REFRESH_FLOOR_MS - 1_001);
      expect(gate.tryStart(), "still inside the floor").toBe(false);
      c.advance(1);
      expect(gate.tryStart(), "exactly the default floor later").toBe(true);
      gate.finish();
      c.advance(MANUAL_REFRESH_MIN_MS);
      expect(gate.tryStart(true), "manual refresh keeps its own guard").toBe(true);
    });
  }
});
