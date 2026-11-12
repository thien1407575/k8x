/**
 * CS-18b acceptance tests — auth-wait helpers
 * (openspec/changes/cs-18b-auth-wait/design.md §TypeScript).
 */
import { describe, expect, it } from "vitest";
import { AUTH_WAIT_GRACE_MS, formatCountdown } from "./authWait";

describe("authWait helpers", () => {
  it("grace period is 800 ms", () => {
    expect(AUTH_WAIT_GRACE_MS).toBe(800);
  });

  it("formats m:ss with seconds rounded up", () => {
    expect(formatCountdown(120_000)).toBe("2:00");
    expect(formatCountdown(119_200)).toBe("2:00");
    expect(formatCountdown(119_000)).toBe("1:59");
    expect(formatCountdown(61_000)).toBe("1:01");
    expect(formatCountdown(59_000)).toBe("0:59");
    expect(formatCountdown(1)).toBe("0:01");
  });

  it("clamps zero, negative and NaN to 0:00", () => {
    expect(formatCountdown(0)).toBe("0:00");
    expect(formatCountdown(-5_000)).toBe("0:00");
    expect(formatCountdown(Number.NaN)).toBe("0:00");
  });
});
