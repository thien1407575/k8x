/** CS-37 37-3a: per-window safe cluster store (pure; no Tauri). */
import { describe, expect, it, vi } from "vitest";
import { createSafeClusterStore, isContextSafe, safeStateFor } from "./state";
import type { SafeClusterList } from "./types";

function list(partial: Partial<SafeClusterList> = {}): SafeClusterList {
  return {
    autoDetect: true,
    configInvalid: false,
    entries: [
      { contextName: "dev-local", kubeCluster: null, state: { safe: false, source: { kind: "notFlagged" } } },
      {
        contextName: "eks-PRD",
        kubeCluster: null,
        state: { safe: true, source: { kind: "auto", matched: { source: "context", token: "prd" } } },
      },
    ],
    ...partial,
  };
}

const NO_EVENTS = (): Promise<() => void> => Promise.resolve(() => undefined);

describe("safeStateFor / isContextSafe", () => {
  it("reads the row for the context", () => {
    expect(isContextSafe(list(), "eks-PRD")).toBe(true);
    expect(isContextSafe(list(), "dev-local")).toBe(false);
  });
  it("unknown context or no list is not safe in the UI (the backend still guards)", () => {
    expect(isContextSafe(list(), "other")).toBe(false);
    expect(isContextSafe(null, "eks-PRD")).toBe(false);
    expect(isContextSafe(list(), null)).toBe(false);
  });
  it("an invalid config is safe for a context that has no row", () => {
    const invalid = list({ configInvalid: true });
    expect(safeStateFor(invalid, "other")).toEqual({ safe: true, source: { kind: "configInvalid" } });
  });
});

describe("createSafeClusterStore", () => {
  it("refresh publishes the list and notifies subscribers", async () => {
    const store = createSafeClusterStore({ list: () => Promise.resolve(list()), onChanged: NO_EVENTS });
    const seen = vi.fn();
    store.subscribe(seen);
    expect(store.getSnapshot().list).toBeNull();
    await store.refresh();
    expect(store.getSnapshot().list?.entries).toHaveLength(2);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("a failed read keeps the last good snapshot", async () => {
    let fail = false;
    const store = createSafeClusterStore({
      list: () => (fail ? Promise.reject(new Error("boom")) : Promise.resolve(list())),
      onChanged: NO_EVENTS,
    });
    await store.refresh();
    fail = true;
    await store.refresh();
    expect(store.getSnapshot().list?.entries).toHaveLength(2);
  });

  it("re-reads on the change event and unlistens on dispose", async () => {
    let fire: () => void = () => undefined;
    const unlisten = vi.fn();
    const reads = vi.fn(() => Promise.resolve(list()));
    const store = createSafeClusterStore({
      list: reads,
      onChanged: (listener) => {
        fire = listener;
        return Promise.resolve(unlisten);
      },
    });
    const dispose = store.start();
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
    fire();
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
    dispose();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("the newest read wins over a slower older one", async () => {
    let release: (value: SafeClusterList) => void = () => undefined;
    const slowFirst = new Promise<SafeClusterList>((resolve) => {
      release = resolve;
    });
    const calls: Array<Promise<SafeClusterList>> = [slowFirst, Promise.resolve(list({ autoDetect: false }))];
    const store = createSafeClusterStore({
      list: () => calls.shift() ?? Promise.reject(new Error("no more")),
      onChanged: NO_EVENTS,
    });
    const slow = store.refresh();
    await store.refresh();
    release(list({ autoDetect: true }));
    await slow;
    expect(store.getSnapshot().list?.autoDetect).toBe(false);
  });
});
