/** CS-35 S2 acceptance: status tone mapping (ui-ux section 4). RED until 35-2. */
import { describe, expect, it } from "vitest";
import { TONE_RANK, toneOfReady, toneOfStatus } from "./statusTone";

describe("toneOfStatus", () => {
  it.each([
    ["Running", "ok"],
    ["Succeeded", "ok"],
    ["Complete", "ok"],
    ["Bound", "ok"],
    ["Active", "ok"],
    ["Ready", "ok"],
    ["Available", "ok"],
    ["Normal", "ok"],
    ["Pending", "warn"],
    ["ContainerCreating", "warn"],
    ["PodInitializing", "warn"],
    ["Init:1/2", "warn"],
    ["Terminating", "warn"],
    ["Suspended", "warn"],
    ["Ready,SchedulingDisabled", "warn"],
    ["Warning", "warn"],
    ["Released", "warn"],
    ["Failed", "err"],
    ["Error", "err"],
    ["CrashLoopBackOff", "err"],
    ["ImagePullBackOff", "err"],
    ["ErrImagePull", "err"],
    ["CreateContainerError", "err"],
    ["OOMKilled", "err"],
    ["Evicted", "err"],
    ["NotReady", "err"],
    ["Init:Error", "err"],
    ["Lost", "err"],
    ["Scaling", "info"],
    ["Updating", "info"],
    ["Whatever", "neutral"],
    ["", "neutral"],
  ] as const)("%s -> %s", (word, tone) => {
    expect(toneOfStatus(word)).toBe(tone);
  });

  it("null is neutral and never throws", () => {
    expect(toneOfStatus(null)).toBe("neutral");
  });
});

describe("toneOfReady (P1: Deployment 0/3 must not look healthy)", () => {
  it.each([
    ["3/3", "ok"],
    ["1/1", "ok"],
    ["2/3", "warn"],
    ["0/3", "err"],
    ["0/1", "err"],
    ["0/0", "neutral"],
    ["", "neutral"],
    ["n/a", "neutral"],
    ["3/x", "neutral"],
  ] as const)("%s -> %s", (cell, tone) => {
    expect(toneOfReady(cell)).toBe(tone);
  });
  it("null is neutral", () => {
    expect(toneOfReady(null)).toBe("neutral");
  });
});

describe("TONE_RANK", () => {
  it("orders worst first", () => {
    expect(TONE_RANK.err).toBeLessThan(TONE_RANK.warn);
    expect(TONE_RANK.warn).toBeLessThan(TONE_RANK.info);
    expect(TONE_RANK.info).toBeLessThan(TONE_RANK.ok);
    expect(TONE_RANK.ok).toBeLessThan(TONE_RANK.neutral);
  });
});
