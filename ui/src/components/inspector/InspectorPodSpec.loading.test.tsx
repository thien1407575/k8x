/**
 * CS-08b-2 acceptance tests — `InspectorPodSpec` load lifecycle: the CS-H1 §5
 * in-flight cap and the CS-H1c L3 StrictMode rule apply to every Inspector
 * section (openspec/changes/cs-08b-2-pod-spec/design.md §InspectorPodSpec).
 *
 * Contract: at most ONE `loadPodSpec` in flight; Refresh (reloadToken change)
 * while pending coalesces into exactly one follow-up after it settles; under
 * React StrictMode the mount still settles (≤ 2 calls for the double mount).
 */
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import InspectorPodSpec, { type LoadPodSpec } from "./InspectorPodSpec";
import type { PodSpecDescribe } from "../../lib/api";
import { EMPTY_POD_SPEC, MOCK_POD_SPEC } from "../../lib/inspect/podSpec.fixtures";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const SPEC = MOCK_POD_SPEC[NAME];
/** Fail (not hang) when the section never leaves the loading state. */
const FIND = { timeout: 1500 };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function section(loadPodSpec: LoadPodSpec, reloadToken: number, strict: boolean) {
  const node = (
    <InspectorPodSpec
      clusterId="prod-eu-west"
      namespace="checkout"
      pod={NAME}
      loadPodSpec={loadPodSpec}
      reloadToken={reloadToken}
    />
  );
  return strict ? <StrictMode>{node}</StrictMode> : node;
}

describe.each([false, true])("InspectorPodSpec lifecycle (StrictMode: %s)", (strict) => {
  it("the first load is shown (no stuck 'Loading pod spec…')", async () => {
    const loadPodSpec = vi.fn<LoadPodSpec>(async () => structuredClone(SPEC));
    render(section(loadPodSpec, 0, strict));
    await screen.findByTestId("inspector-volumes", undefined, FIND);
    expect(screen.queryByTestId("inspector-podspec-loading")).toBeNull();
    expect(loadPodSpec.mock.calls.length).toBeLessThanOrEqual(strict ? 2 : 1);
  });

  it("Refresh after the load settled reloads immediately", async () => {
    const loadPodSpec = vi.fn<LoadPodSpec>(async () => structuredClone(SPEC));
    const { rerender } = render(section(loadPodSpec, 0, strict));
    await screen.findByTestId("inspector-volumes", undefined, FIND);
    const before = loadPodSpec.mock.calls.length;
    rerender(section(loadPodSpec, 1, strict));
    await vi.waitFor(() => expect(loadPodSpec.mock.calls.length).toBe(before + 1), FIND);
  });

  it("in-flight cap: Refresh while pending coalesces into one follow-up", async () => {
    const pending: Array<ReturnType<typeof deferred<PodSpecDescribe>>> = [];
    const loadPodSpec = vi.fn<LoadPodSpec>(() => {
      const d = deferred<PodSpecDescribe>();
      pending.push(d);
      return d.promise;
    });
    const { rerender } = render(section(loadPodSpec, 0, strict));
    const mountCalls = loadPodSpec.mock.calls.length;
    expect(mountCalls).toBeGreaterThanOrEqual(1);
    expect(mountCalls).toBeLessThanOrEqual(strict ? 2 : 1);

    rerender(section(loadPodSpec, 1, strict));
    rerender(section(loadPodSpec, 2, strict));
    rerender(section(loadPodSpec, 3, strict));
    expect(loadPodSpec.mock.calls.length, "no stacking while a load is pending").toBe(mountCalls);

    await act(async () => {
      for (const d of pending.splice(0)) d.resolve(structuredClone(EMPTY_POD_SPEC));
    });
    await vi.waitFor(() => expect(loadPodSpec.mock.calls.length).toBe(mountCalls + 1), FIND);

    await act(async () => {
      for (const d of pending.splice(0)) d.resolve(structuredClone(SPEC));
    });
    await screen.findByTestId("inspector-volumes", undefined, FIND);
    expect(loadPodSpec.mock.calls.length).toBe(mountCalls + 1);
  });
});
