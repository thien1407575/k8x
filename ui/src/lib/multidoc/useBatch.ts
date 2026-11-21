/**
 * CS-33 slice 33-3c - batch dry-run / apply state machine (design section 3,
 * A8). The batch ticket is single-use: `apply()` sends exactly
 * `{clusterId, confirmId}` once and the ticket is gone afterwards, whatever the
 * outcome. Editing the text after a result clears it (stale) and drops any
 * in-flight answer; an answer after unmount is dropped.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { manifestDocsApply, manifestDocsDryRun } from "../api";
import type { BatchApply, BatchDryRun, MultiDocApplyRequest, MultiDocDryRunRequest } from "../bindings";

export interface BatchApi {
  dryRun(req: MultiDocDryRunRequest): Promise<BatchDryRun>;
  apply(req: MultiDocApplyRequest): Promise<BatchApply>;
}

export const defaultBatchApi: BatchApi = {
  dryRun: manifestDocsDryRun,
  apply: manifestDocsApply,
};

export type BatchState =
  | { phase: "idle" }
  | { phase: "stale" }
  | { phase: "dryRunning" }
  | { phase: "ready"; dry: BatchDryRun }
  | { phase: "applying" }
  | { phase: "done"; result: BatchApply }
  | { phase: "error"; message: string };

export interface UseBatchOptions {
  clusterId: string;
  defaultNamespace: string;
  initialText?: string;
  api?: BatchApi;
}

function errorText(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const m = (err as { message?: unknown }).message;
    if (typeof m === "string" && m !== "") return m;
  }
  return "Request failed";
}

export function useBatch(opts: UseBatchOptions): {
  text: string;
  setText: (t: string) => void;
  state: BatchState;
  dryRun: (force?: boolean) => void;
  apply: () => void;
  canApply: boolean;
} {
  const [text, setTextState] = useState(opts.initialText ?? "");
  const [state, setStateRaw] = useState<BatchState>({ phase: "idle" });
  const stateRef = useRef<BatchState>(state);
  const textRef = useRef(text);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  /** Bumped on every edit / run / unmount: an answer for an older value is dropped. */
  const gen = useRef(0);

  const setState = useCallback((s: BatchState) => {
    stateRef.current = s;
    setStateRaw(s);
  }, []);

  useEffect(
    () => () => {
      gen.current += 1;
    },
    [],
  );

  const setText = useCallback(
    (t: string) => {
      // G2-33-3 MED-1: an edit while applying would drop the apply result.
      if (stateRef.current.phase === "applying") return;
      textRef.current = t;
      setTextState(t);
      gen.current += 1;
      if (stateRef.current.phase !== "idle") setState({ phase: "stale" });
    },
    [setState],
  );

  const dryRun = useCallback(
    (force = false) => {
      const phase = stateRef.current.phase;
      if (phase === "dryRunning" || phase === "applying") return;
      const body = textRef.current;
      if (body.trim() === "") return;
      const my = ++gen.current;
      setState({ phase: "dryRunning" });
      const { api = defaultBatchApi, clusterId, defaultNamespace } = optsRef.current;
      api.dryRun({ clusterId, text: body, defaultNamespace, force }).then(
        (dry) => {
          if (gen.current === my) setState({ phase: "ready", dry });
        },
        (err: unknown) => {
          if (gen.current === my) setState({ phase: "error", message: errorText(err) });
        },
      );
    },
    [setState],
  );

  const apply = useCallback(() => {
    const s = stateRef.current;
    if (s.phase !== "ready" || !s.dry.canApply) return;
    const confirmId = s.dry.confirmId ?? null;
    if (confirmId === null) return;
    const my = ++gen.current;
    // The ticket is consumed from here on, whatever happens.
    setState({ phase: "applying" });
    const { api = defaultBatchApi, clusterId } = optsRef.current;
    api.apply({ clusterId, confirmId }).then(
      (result) => {
        if (gen.current === my) setState({ phase: "done", result });
      },
      (err: unknown) => {
        if (gen.current === my) setState({ phase: "error", message: errorText(err) });
      },
    );
  }, [setState]);

  const canApply = state.phase === "ready" && state.dry.canApply && (state.dry.confirmId ?? null) !== null;
  return { text, setText, state, dryRun, apply, canApply };
}
