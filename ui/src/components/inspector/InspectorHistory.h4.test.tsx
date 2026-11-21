/**
 * CS-H4 H4-14 acceptance — `InspectorHistory.copyQuery` must not set state
 * after unmount (pass-2 planner, READ-ONLY for implementers).
 *
 * React 19 no longer logs a warning for a state update after unmount, so the
 * defect is not observable at runtime. The intended red is therefore a SOURCE
 * lint (precedent: `TopologyPanel.test.tsx` `?raw`): the component keeps a
 * mounted ref (`useRef(true)`), clears it in the unmount effect, and both
 * `copyQuery` callbacks check it before `setCopyStatus`. The behavioural tests
 * pin that a late copy settle after unmount is harmless (they pass today and
 * must stay green).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import InspectorHistory, { type InspectorHistoryProps } from "./InspectorHistory";
import inspectorHistorySource from "./InspectorHistory.tsx?raw";
import type { LoadHistory } from "../../lib/metrics/useHistory";
import { resetTargets, setTarget } from "../../lib/metrics/promTarget";
import { PROM_HISTORY_CPU, PROM_TARGET_SPEC } from "../../lib/metrics/fixtures";

const CLUSTER = "prod-eu-west";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function mount(copy: (t: string) => Promise<void>) {
  setTarget(CLUSTER, PROM_TARGET_SPEC);
  const loadHistory = vi.fn<LoadHistory>(async () => structuredClone(PROM_HISTORY_CPU));
  const props: InspectorHistoryProps = {
    clusterId: CLUSTER,
    namespace: "checkout",
    pod: "checkout-api-7d9f8b6c4-x2k9p",
    containers: [{ name: "api", cpuLimitMillis: 500 }],
    reloadToken: 0,
    loadHistory,
    copy,
  };
  return render(<InspectorHistory {...props} />);
}

beforeEach(() => {
  resetTargets();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-21T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("InspectorHistory — H4-14 behaviour (stays green)", () => {
  it("a copy that resolves after unmount is harmless", async () => {
    const d = deferred<void>();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = mount(() => d.promise);
    await flush();
    fireEvent.click(screen.getByTestId("history-copy-promql"));
    unmount();
    await act(async () => d.resolve());
    expect(errors).not.toHaveBeenCalled();
  });

  it("a copy that rejects after unmount is harmless", async () => {
    const d = deferred<void>();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = mount(() => d.promise);
    await flush();
    fireEvent.click(screen.getByTestId("history-copy-promql"));
    unmount();
    await act(async () => d.reject(new Error("denied")));
    expect(errors).not.toHaveBeenCalled();
  });

  it("while mounted the status still follows the copy result", async () => {
    const d = deferred<void>();
    mount(() => d.promise);
    await flush();
    fireEvent.click(screen.getByTestId("history-copy-promql"));
    await act(async () => d.resolve());
    expect(screen.getByTestId("history-copy-status").textContent).toBe("Copied");
  });
});

describe("InspectorHistory — H4-14 source lint (red until fixed)", () => {
  const src = inspectorHistorySource
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  const copyQuery = src.slice(src.indexOf("const copyQuery"), src.indexOf("const picker"));

  it("keeps a mounted ref that starts true", () => {
    expect(src).toMatch(/useRef\(\s*true\s*\)/);
  });

  it("clears the mounted ref when the component unmounts", () => {
    expect(src).toMatch(/\w+\.current\s*=\s*false/);
  });

  it("copyQuery exists and still reports both outcomes", () => {
    expect(copyQuery.length).toBeGreaterThan(0);
    expect(copyQuery).toContain('setCopyStatus("Copied")');
    expect(copyQuery).toContain('setCopyStatus("Copy failed")');
  });

  it("the success callback checks a ref before setCopyStatus", () => {
    expect(copyQuery).toMatch(/\w+\.current[\s\S]{0,60}?setCopyStatus\("Copied"\)/);
  });

  it("the failure callback checks a ref before setCopyStatus", () => {
    expect(copyQuery).toMatch(/\w+\.current[\s\S]{0,60}?setCopyStatus\("Copy failed"\)/);
  });
});
