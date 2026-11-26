/**
 * CS-44 (44-2, design.md section 8): Warning events per pod for the Pods "Warning" column.
 * Read-only: one `listResourceTable` call on `v1/events` with `type=Warning` (all namespaces
 * in subset mode / `-A`), on mount, on scope change, when `refreshKey` changes, then every
 * `POD_WARNINGS_REFRESH_MS` while `enabled`. Events are decoration: any error gives an empty map.
 * No logging, no storage; unmount or a new scope cancels the in-flight result.
 */
import { useEffect, useState } from "react";
import { listResourceTable } from "./api";
import { podWarnings, type WarningEvent } from "./table/podWarnings";

/** Re-fetch period while the Warning column is visible (no setting). */
export const POD_WARNINGS_REFRESH_MS = 60_000;

const EMPTY: ReadonlyMap<string, WarningEvent> = new Map();

export type UsePodWarningsArgs = {
  /** Live pods view, a cluster is pinned and the Warning column is visible. */
  enabled: boolean;
  clusterId: string | null;
  /** Single-namespace scope; ignored when `allNamespaces`. */
  namespace: string | null;
  allNamespaces: boolean;
  /** Changes whenever the user refreshes the Pods view. */
  refreshKey: number;
};

export function usePodWarnings({
  enabled,
  clusterId,
  namespace,
  allNamespaces,
  refreshKey,
}: UsePodWarningsArgs): ReadonlyMap<string, WarningEvent> {
  const [map, setMap] = useState<ReadonlyMap<string, WarningEvent>>(EMPTY);

  useEffect(() => {
    if (!enabled || clusterId === null) return;
    let cancelled = false;
    const load = (): void => {
      listResourceTable({
        clusterId,
        group: "",
        version: "v1",
        resource: "events",
        namespace: allNamespaces ? null : namespace,
        allNamespaces,
        labelSelector: null,
        fieldSelector: "type=Warning",
        limit: 500,
        continueToken: null,
      })
        .then((page) => {
          if (!cancelled) setMap(podWarnings(page.columns, page.rows));
        })
        .catch(() => {
          if (!cancelled) setMap(EMPTY);
        });
    };
    load();
    const timer = window.setInterval(load, POD_WARNINGS_REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled, clusterId, namespace, allNamespaces, refreshKey]);

  return enabled ? map : EMPTY;
}
