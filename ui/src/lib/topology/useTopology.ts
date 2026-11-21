/**
 * CS-33 slice 33-3b - topology hook. One `get` per (clusterId, namespace,
 * root.kind, root.name); a stale answer (older root) or one after unmount is
 * dropped. A result with `unavailable` kinds is still `available` (a partial
 * graph is data); `error` is only an IPC boundary failure.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { topologyGet, type TopoKind, type TopologyResult, type TopologyRoot } from "../api";
import type { Topology } from "../bindings";

export type TopologyState =
  | { state: "loading" }
  | { state: "available"; topology: Topology; unavailable: TopoKind[] }
  | { state: "error"; message: string };

export interface TopologyApi {
  get(clusterId: string, namespace: string, root: TopologyRoot): Promise<TopologyResult>;
}

export const defaultTopologyApi: TopologyApi = {
  get: (clusterId, namespace, root) => topologyGet(clusterId, namespace, root),
};

export interface UseTopologyOptions {
  clusterId: string;
  namespace: string;
  /** `null` = nothing to load yet. */
  root: TopologyRoot | null;
  api?: TopologyApi;
}

/** `k8s` errors -> `reason - hint` (static tokens); everything else -> `message`; else a static text. */
export function topologyErrorText(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const e = err as { kind?: unknown; reason?: unknown; hint?: unknown; message?: unknown };
    if (e.kind === "k8s") {
      const reason = typeof e.reason === "string" ? e.reason : "Error";
      const hint = typeof e.hint === "string" ? e.hint : "";
      return hint === "" ? reason : `${reason} — ${hint}`;
    }
    if (typeof e.message === "string" && e.message !== "") return e.message;
  }
  return "Topology request failed";
}

export function useTopology({ clusterId, namespace, root, api = defaultTopologyApi }: UseTopologyOptions): {
  result: TopologyState | null;
  refresh: () => void;
} {
  const kind = root?.kind ?? null;
  const name = root?.name ?? null;
  const [result, setResult] = useState<TopologyState | null>(kind === null ? null : { state: "loading" });
  const [nonce, setNonce] = useState(0);
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    if (kind === null || name === null) {
      setResult(null);
      return;
    }
    let alive = true;
    setResult({ state: "loading" });
    apiRef.current.get(clusterId, namespace, { kind, name }).then(
      (res) => {
        if (!alive) return;
        setResult({ state: "available", topology: res.topology, unavailable: res.unavailable });
      },
      (err: unknown) => {
        if (!alive) return;
        setResult({ state: "error", message: topologyErrorText(err) });
      },
    );
    return () => {
      alive = false;
    };
  }, [clusterId, namespace, kind, name, nonce]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { result, refresh };
}
