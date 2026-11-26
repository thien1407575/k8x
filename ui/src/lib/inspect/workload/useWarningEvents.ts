/**
 * CS-47 — Warning events of one scope (design.md §6). One `listResourceTable` of `v1/events` with
 * `WARNING_EVENTS_FIELD_SELECTOR`, limit 500 (`allNamespaces` when `namespace` is null). Consumers of the
 * same scope share one in-flight call; a new `tick` starts a fresh one; a failure is `status "error"` with no
 * rows (consumers behave as "no warnings" — no banner, no toast, nothing thrown); an answer for a scope
 * that is no longer current is dropped. Uses the window's own cluster only (#34); nothing is cached or logged.
 */
import { useEffect, useState } from "react";
import { listResourceTable, type ResourceTablePage } from "../../api";
import { WARNING_EVENTS_FIELD_SELECTOR, type EventTableRow } from "./related";

export type WarningEventsStatus = "idle" | "loading" | "ready" | "error";

export type WarningEvents = {
  columns: string[];
  rows: EventTableRow[];
  status: WarningEventsStatus;
};

export type UseWarningEventsOptions = {
  clusterId: string;
  /** `null` = all namespaces. */
  namespace: string | null;
  /** The owning view's refresh tick; a change refetches. */
  tick?: number;
  /** `false` (e.g. a non-workload list) makes no call and stays `idle`. Default true. */
  enabled?: boolean;
};

const EMPTY: WarningEvents = { columns: [], rows: [], status: "idle" };
const LOADING: WarningEvents = { columns: [], rows: [], status: "loading" };

const inflight = new Map<string, Promise<ResourceTablePage>>();

function scopeKey(clusterId: string, namespace: string | null): string {
  return `${clusterId}\u0000${namespace === null ? "*" : `ns:${namespace}`}`;
}

function fetchScope(clusterId: string, namespace: string | null, fresh: boolean): Promise<ResourceTablePage> {
  const key = scopeKey(clusterId, namespace);
  const existing = inflight.get(key);
  if (existing !== undefined && !fresh) return existing;
  const p = listResourceTable({
    clusterId,
    group: "",
    version: "v1",
    resource: "events",
    namespace,
    allNamespaces: namespace === null,
    labelSelector: null,
    fieldSelector: WARNING_EVENTS_FIELD_SELECTOR,
    limit: 500,
    continueToken: null,
  });
  inflight.set(key, p);
  const clear = () => {
    if (inflight.get(key) === p) inflight.delete(key);
  };
  p.then(clear, clear);
  return p;
}

export function useWarningEvents({ clusterId, namespace, tick = 0, enabled = true }: UseWarningEventsOptions): WarningEvents {
  const key = scopeKey(clusterId, namespace);
  const [state, setState] = useState<{ key: string; data: WarningEvents } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    // A refetch of the same scope keeps the previous rows until the new answer arrives.
    setState((prev) => (prev !== null && prev.key === key ? prev : { key, data: LOADING }));
    // tick 0 is the mount fetch and may join an in-flight call; any later tick must start its own.
    fetchScope(clusterId, namespace, tick > 0).then(
      (page) => {
        if (!alive) return;
        setState({
          key,
          data: { status: "ready", columns: page.columns.map((c) => c.name), rows: page.rows.map((r) => ({ namespace: r.namespace, cells: r.cells })) },
        });
      },
      () => {
        if (!alive) return;
        setState({ key, data: { columns: [], rows: [], status: "error" } });
      },
    );
    return () => {
      alive = false;
    };
  }, [clusterId, namespace, tick, enabled, key]);

  if (!enabled) return EMPTY;
  return state !== null && state.key === key ? state.data : LOADING;
}
