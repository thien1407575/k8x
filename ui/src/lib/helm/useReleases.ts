/**
 * CS-33 slice 33-3a — release list hook. One `list` call per (clusterId,
 * namespace); a late answer for a previous namespace or an unmounted hook is
 * dropped. An `unavailable` result is DATA (reason + static hint), never the
 * error state — `error` is only an IPC boundary failure (rejected promise).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { HelmUnavailableReason } from "../api";
import type { ReleaseSummary } from "../bindings";
import { ipcErrorCopy } from "../ipcErrorCopy";
import { defaultHelmApi, type HelmApi } from "./helm";

export type ReleasesState =
  | { state: "loading" }
  | { state: "available"; releases: ReleaseSummary[] }
  | { state: "unavailable"; reason: HelmUnavailableReason; hint: string }
  | { state: "error"; message: string };

export interface UseReleasesOptions {
  clusterId: string;
  /** `null` = all namespaces. */
  namespace: string | null;
  api?: Pick<HelmApi, "list">;
}

export function useReleases({ clusterId, namespace, api = defaultHelmApi }: UseReleasesOptions): {
  result: ReleasesState;
  refresh: () => void;
} {
  const [result, setResult] = useState<ReleasesState>({ state: "loading" });
  const [nonce, setNonce] = useState(0);
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    let alive = true;
    setResult({ state: "loading" });
    apiRef.current.list(clusterId, namespace).then(
      (res) => {
        if (!alive) return;
        setResult(
          res.state === "available"
            ? { state: "available", releases: res.releases }
            : { state: "unavailable", reason: res.reason, hint: res.hint },
        );
      },
      (err: unknown) => {
        if (!alive) return;
        setResult({ state: "error", message: ipcErrorCopy(err, "helm") });
      },
    );
    return () => {
      alive = false;
    };
  }, [clusterId, namespace, nonce]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { result, refresh };
}
