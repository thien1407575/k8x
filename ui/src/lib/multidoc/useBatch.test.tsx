/**
 * CS-33 slice 33-3c acceptance - `lib/multidoc/useBatch.ts` (design.md section 3 / A8: single-use
 * batch ticket). Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export interface BatchApi {
 *     dryRun(req: MultiDocDryRunRequest): Promise<BatchDryRun>;
 *     apply(req: MultiDocApplyRequest): Promise<BatchApply>;
 *   }
 *   export const defaultBatchApi: BatchApi;                  // wraps api.ts manifestDocsDryRun / manifestDocsApply
 *   export type BatchState =
 *     | { phase: "idle" }                                    // nothing run for the current text
 *     | { phase: "stale" }                                   // text edited after a result ("Text changed")
 *     | { phase: "dryRunning" }
 *     | { phase: "ready"; dry: BatchDryRun }
 *     | { phase: "applying" }
 *     | { phase: "done"; result: BatchApply }
 *     | { phase: "error"; message: string };
 *   export function useBatch(opts: { clusterId: string; defaultNamespace: string; initialText?: string; api?: BatchApi }): {
 *     text: string; setText(t: string): void; state: BatchState;
 *     dryRun(force?: boolean): void; apply(): void; canApply: boolean;
 *   };
 * Rules: blank text never calls the API; apply() only works in `ready` with dry.canApply and a confirmId, sends exactly
 * `{clusterId, confirmId}` once (the ticket is consumed even on rejection -> error, dry-run again); editing after a
 * result clears it (stale) and drops any in-flight answer; an answer after unmount is dropped.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { defaultBatchApi, useBatch, type BatchApi } from "./useBatch";
import { APPLY_ALL_OK, DRY_BLOCKED, DRY_OK, TEXT, deferred } from "./fixtures";
import type { BatchApply, BatchDryRun } from "../bindings";

function apiOf(over: Partial<BatchApi> = {}) {
  return {
    dryRun: vi.fn(async (): Promise<BatchDryRun> => DRY_OK),
    apply: vi.fn(async (): Promise<BatchApply> => APPLY_ALL_OK),
    ...over,
  };
}
const setup = (api = apiOf(), initialText: string | undefined = TEXT) =>
  renderHook(() => useBatch({ clusterId: "c1", defaultNamespace: "shop", initialText, api }));

describe("useBatch - dry-run", () => {
  it("starts idle with the initial text; blank text never calls the API", () => {
    const api = apiOf();
    const { result } = setup(api, "   \n");
    expect(result.current.state).toEqual({ phase: "idle" });
    act(() => result.current.dryRun());
    expect(api.dryRun).not.toHaveBeenCalled();
    expect(result.current.canApply).toBe(false);
  });

  it("dry-run sends text, default namespace and force=false; ready exposes canApply", async () => {
    const api = apiOf();
    const { result } = setup(api);
    act(() => result.current.dryRun());
    expect(result.current.state.phase).toBe("dryRunning");
    await waitFor(() => expect(result.current.state.phase).toBe("ready"));
    expect(api.dryRun).toHaveBeenCalledWith({ clusterId: "c1", text: TEXT, defaultNamespace: "shop", force: false });
    expect(result.current.canApply).toBe(true);
  });

  it("force=true is forwarded only when asked", async () => {
    const api = apiOf();
    const { result } = setup(api);
    act(() => result.current.dryRun(true));
    await waitFor(() => expect(result.current.state.phase).toBe("ready"));
    expect(api.dryRun).toHaveBeenCalledWith(expect.objectContaining({ force: true }));
  });

  it("a blocked batch is ready but cannot apply and apply() is a no-op", async () => {
    const api = apiOf({ dryRun: vi.fn(async () => DRY_BLOCKED) });
    const { result } = setup(api);
    act(() => result.current.dryRun());
    await waitFor(() => expect(result.current.state.phase).toBe("ready"));
    expect(result.current.canApply).toBe(false);
    act(() => result.current.apply());
    expect(api.apply).not.toHaveBeenCalled();
  });

  it("a rejected dry-run becomes an error with the message", async () => {
    const api = apiOf({ dryRun: vi.fn(async () => Promise.reject({ kind: "invalidArgument", message: "text too large" })) });
    const { result } = setup(api);
    act(() => result.current.dryRun());
    await waitFor(() => expect(result.current.state.phase).toBe("error"));
    if (result.current.state.phase === "error") {
      expect(result.current.state.message).toBe("Request failed.");
      expect(result.current.state.message).not.toContain("text too large");
    }
  });
});

describe("useBatch - apply (single-use ticket)", () => {
  async function ready(api = apiOf()) {
    const h = setup(api);
    act(() => h.result.current.dryRun());
    await waitFor(() => expect(h.result.current.state.phase).toBe("ready"));
    return h;
  }

  it("apply sends exactly clusterId + confirmId once and ends done", async () => {
    const api = apiOf();
    const { result } = await ready(api);
    act(() => result.current.apply());
    expect(result.current.state.phase).toBe("applying");
    act(() => result.current.apply()); // double click
    await waitFor(() => expect(result.current.state.phase).toBe("done"));
    expect(api.apply).toHaveBeenCalledTimes(1);
    expect(api.apply).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "b-1" });
    if (result.current.state.phase === "done") expect(result.current.state.result).toEqual(APPLY_ALL_OK);
    expect(result.current.canApply).toBe(false);
    act(() => result.current.apply());
    expect(api.apply).toHaveBeenCalledTimes(1);
  });

  it("a rejected apply consumes the ticket: error, and apply() cannot be repeated", async () => {
    const api = apiOf({ apply: vi.fn(async () => Promise.reject({ kind: "invalidArgument", message: "confirmation expired" })) });
    const { result } = await ready(api);
    act(() => result.current.apply());
    await waitFor(() => expect(result.current.state.phase).toBe("error"));
    act(() => result.current.apply());
    expect(api.apply).toHaveBeenCalledTimes(1);
    expect(result.current.canApply).toBe(false);
  });

  it("editing the text after a dry-run clears the ticket (stale) and blocks apply", async () => {
    const api = apiOf();
    const { result } = await ready(api);
    act(() => result.current.setText(TEXT + "# x"));
    expect(result.current.state).toEqual({ phase: "stale" });
    expect(result.current.canApply).toBe(false);
    act(() => result.current.apply());
    expect(api.apply).not.toHaveBeenCalled();
  });

  it("editing after done is stale too; a new dry-run starts from scratch", async () => {
    const api = apiOf();
    const { result } = await ready(api);
    act(() => result.current.apply());
    await waitFor(() => expect(result.current.state.phase).toBe("done"));
    act(() => result.current.setText("kind: Namespace\nmetadata:\n  name: other\n"));
    expect(result.current.state.phase).toBe("stale");
    act(() => result.current.dryRun());
    await waitFor(() => expect(result.current.state.phase).toBe("ready"));
    expect(api.dryRun).toHaveBeenCalledTimes(2);
  });

  it("a dry-run answer that arrives after an edit is dropped", async () => {
    const d = deferred<BatchDryRun>();
    const api = apiOf({ dryRun: vi.fn(() => d.promise) });
    const { result } = setup(api);
    act(() => result.current.dryRun());
    act(() => result.current.setText(TEXT + "# y"));
    await act(async () => d.resolve(DRY_OK));
    expect(result.current.state.phase).toBe("stale");
    expect(result.current.canApply).toBe(false);
  });

  it("an answer after unmount is dropped silently", async () => {
    const d = deferred<BatchDryRun>();
    const api = apiOf({ dryRun: vi.fn(() => d.promise) });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, unmount } = setup(api);
    act(() => result.current.dryRun());
    unmount();
    await act(async () => d.resolve(DRY_OK));
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("defaultBatchApi", () => {
  it("fixture mode: dry-run offers no ticket, apply applies nothing", async () => {
    const dryRes = await defaultBatchApi.dryRun({ clusterId: "c1", text: TEXT, defaultNamespace: "shop", force: false });
    expect(dryRes.canApply).toBe(false);
    expect(dryRes.confirmId ?? null).toBeNull();
    expect(await defaultBatchApi.apply({ clusterId: "c1", confirmId: "x" })).toMatchObject({ applied: 0, failed: 0 });
  });
});
