/**
 * `useHistory` (CS-32 slice 32-3) — loads one Prometheus history query.
 *
 * Contract — test `useHistory.test.tsx`:
 * - `args === null` -> idle: no call.
 * - Scope = (clusterId, target, request) by CONTENT. Mount / scope change:
 *   previous result is dropped (`history: null`), ONE load starts immediately
 *   (a window / metric / target change is a user action — no floor), a result
 *   of the superseded scope is ignored.
 * - NO automatic polling (24 h charts are expensive).
 * - Manual refresh = every `refreshToken` change after mount: dropped while a
 *   load is in flight (never queued); dropped within `HISTORY_REFRESH_FLOOR_MS`
 *   of the previous START when the last result was `available`; within 1 s
 *   when the last result was unavailable / rejected (so Retry works). The
 *   previous history stays visible while a manual reload runs.
 * - Rejection -> `history` = synthetic `unavailable` / `error` with
 *   `HISTORY_ERROR_HINT` (the error text never reaches the view).
 * - Unmount disposes; a late result is dropped (no state update).
 */
import { useEffect, useRef, useState } from "react";
import type { HistoryRequest } from "../bindings";
import { podHistory, type PromHistory } from "../api";
import { HISTORY_REFRESH_FLOOR_MS } from "./history";

export type LoadHistory = (clusterId: string, target: string, request: HistoryRequest) => Promise<PromHistory>;

export type HistoryArgs = { clusterId: string; target: string; request: HistoryRequest };

export type HistoryView = {
  loading: boolean;
  history: PromHistory | null;
  /** `Date.now()` when the last result (or rejection) of this scope arrived. */
  receivedAt: number | null;
  /** `Date.now()` of the last load START of this scope (cool-down anchor for the UI). */
  startedAt: number | null;
};

export const HISTORY_ERROR_HINT = "history request failed — check the cluster connection and retry";

export const IDLE_HISTORY_VIEW: HistoryView = { loading: false, history: null, receivedAt: null, startedAt: null };

/** Retry after an unavailable / rejected result: key-repeat guard only. */
const RETRY_FLOOR_MS = 1_000;

type Tagged = { key: string | null; view: HistoryView };

function failedHistory(request: HistoryRequest): PromHistory {
  return {
    source: "prometheus",
    state: { state: "unavailable", reason: "error", hint: HISTORY_ERROR_HINT },
    metric: request.metric,
    window: request.window,
    start: null,
    end: null,
    stepSecs: 0,
    rateWindow: null,
    promql: "",
    series: [],
    truncated: false,
  };
}

export function useHistory(args: HistoryArgs | null, refreshToken: number, load: LoadHistory = podHistory): HistoryView {
  const key = args === null ? null : JSON.stringify([args.clusterId, args.target, args.request]);
  const [tagged, setTagged] = useState<Tagged>({ key: null, view: IDLE_HISTORY_VIEW });

  const argsRef = useRef(args);
  const loadRef = useRef(load);
  argsRef.current = args;
  loadRef.current = load;

  const epochRef = useRef(0);
  const inFlightRef = useRef(false);
  const lastStartRef = useRef<number | null>(null);
  const lastAvailableRef = useRef(false);
  const seenTokenRef = useRef(refreshToken);

  const start = (a: HistoryArgs, scopeKey: string, fresh: boolean) => {
    const epoch = ++epochRef.current;
    const startedAt = Date.now();
    inFlightRef.current = true;
    lastStartRef.current = startedAt;
    setTagged((prev) => {
      const keep = !fresh && prev.key === scopeKey ? prev.view : null;
      return {
        key: scopeKey,
        view: { loading: true, history: keep?.history ?? null, receivedAt: keep?.receivedAt ?? null, startedAt },
      };
    });
    const finish = (history: PromHistory) => {
      if (epochRef.current !== epoch) return;
      inFlightRef.current = false;
      lastAvailableRef.current = history.state.state === "available";
      setTagged({ key: scopeKey, view: { loading: false, history, receivedAt: Date.now(), startedAt } });
    };
    let pending: Promise<PromHistory>;
    try {
      pending = loadRef.current(a.clusterId, a.target, a.request);
    } catch {
      pending = Promise.reject(new Error("history load failed"));
    }
    pending.then(finish, () => finish(failedHistory(a.request)));
  };

  // Scope change (by content): drop the old result, load once, dispose on cleanup.
  useEffect(() => {
    const a = argsRef.current;
    if (key === null || a === null) {
      inFlightRef.current = false;
      lastStartRef.current = null;
      setTagged({ key: null, view: IDLE_HISTORY_VIEW });
      return undefined;
    }
    lastAvailableRef.current = false;
    start(a, key, true);
    return () => {
      epochRef.current += 1;
      inFlightRef.current = false;
    };
    // `start` only touches refs and the stable state setter.
  }, [key]);

  // Manual refresh: every token change after mount; never queued, floored.
  useEffect(() => {
    if (seenTokenRef.current === refreshToken) return;
    seenTokenRef.current = refreshToken;
    const a = argsRef.current;
    if (a === null || key === null || inFlightRef.current) return;
    const floor = lastAvailableRef.current ? HISTORY_REFRESH_FLOOR_MS : RETRY_FLOOR_MS;
    if (lastStartRef.current !== null && Date.now() - lastStartRef.current < floor) return;
    start(a, key, false);
  }, [refreshToken]);

  if (key === null) return IDLE_HISTORY_VIEW;
  if (tagged.key !== key) return { ...IDLE_HISTORY_VIEW, loading: true };
  return tagged.view;
}
