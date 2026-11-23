/**
 * CS-33 slice 33-3a — release detail hook (G2-33-2b NIT-9). The per-window
 * helm read cap is 2, so the detail view never fires history + values +
 * manifest together: only the ACTIVE tab is fetched, a visited tab is cached,
 * and at most ONE helm call is in flight per hook. `unavailable{busy}` is
 * retried once after `BUSY_RETRY_MS`, then surfaced as-is (no retry loop).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { HelmUnavailableReason, ReleaseRef } from "../api";
import type { MaskedManifest, RevisionRow } from "../bindings";
import { ipcErrorCopy } from "../ipcErrorCopy";
import { defaultHelmApi, type HelmApi } from "./helm";

export type DetailTab = "values" | "manifest" | "history";

export type Slot<T> =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "available"; data: T }
  | { state: "unavailable"; reason: HelmUnavailableReason; hint: string }
  | { state: "error"; message: string };

export const BUSY_RETRY_MS = 500;

type AnySlot = Slot<unknown>;
type Slots = Record<DetailTab, AnySlot>;
type Outcome = { ok: true; data: unknown } | { ok: false; reason: HelmUnavailableReason; hint: string };

const IDLE: Slots = { values: { state: "idle" }, manifest: { state: "idle" }, history: { state: "idle" } };
const TABS: readonly DetailTab[] = ["values", "manifest", "history"];

export interface UseReleaseDetailOptions {
  clusterId: string;
  release: ReleaseRef;
  /** `null` = current. */
  revision: number | null;
  /** Active tab; only this tab is fetched. */
  tab: DetailTab;
  api?: Pick<HelmApi, "history" | "values" | "manifest">;
}

async function call(
  api: Pick<HelmApi, "history" | "values" | "manifest">,
  tab: DetailTab,
  clusterId: string,
  release: ReleaseRef,
  revision: number | null,
): Promise<Outcome> {
  if (tab === "values") {
    const r = await api.values(clusterId, release, revision);
    return r.state === "available" ? { ok: true, data: r.values } : { ok: false, reason: r.reason, hint: r.hint };
  }
  if (tab === "manifest") {
    const r = await api.manifest(clusterId, release, revision);
    return r.state === "available" ? { ok: true, data: r.manifest } : { ok: false, reason: r.reason, hint: r.hint };
  }
  const r = await api.history(clusterId, release);
  return r.state === "available" ? { ok: true, data: r.revisions } : { ok: false, reason: r.reason, hint: r.hint };
}

export function useReleaseDetail({ clusterId, release, revision, tab, api = defaultHelmApi }: UseReleaseDetailOptions): {
  values: Slot<string>;
  manifest: Slot<MaskedManifest>;
  history: Slot<RevisionRow[]>;
  retry: (tab: DetailTab) => void;
} {
  const [slots, setSlots] = useState<Slots>(IDLE);
  const slotsRef = useRef<Slots>(IDLE);
  const flight = useRef<DetailTab | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generation = useRef(0);
  const tabRef = useRef(tab);
  const argsRef = useRef({ api, clusterId, release, revision });
  tabRef.current = tab;
  argsRef.current = { api, clusterId, release, revision };

  const put = useCallback((t: DetailTab, slot: AnySlot) => {
    slotsRef.current = { ...slotsRef.current, [t]: slot };
    setSlots(slotsRef.current);
  }, []);

  // Start the next queued ("loading") tab if no call is in flight; the active
  // tab goes first.
  const pump = useCallback((): void => {
    if (flight.current !== null) return;
    const next =
      slotsRef.current[tabRef.current].state === "loading"
        ? tabRef.current
        : TABS.find((t) => slotsRef.current[t].state === "loading");
    if (next === undefined) return;
    const gen = generation.current;
    flight.current = next;
    const finish = (slot: AnySlot): void => {
      flight.current = null;
      // Async completion only (never inside an effect): flush so the result is
      // visible as soon as the helm call settles, with or without `act`.
      if (gen === generation.current) flushSync(() => put(next, slot));
      pump();
    };
    const attempt = (n: number): void => {
      const a = argsRef.current;
      call(a.api, next, a.clusterId, a.release, a.revision).then(
        (out) => {
          if (gen !== generation.current) return finish({ state: "idle" });
          if (out.ok) return finish({ state: "available", data: out.data });
          if (out.reason === "busy" && n === 0) {
            timer.current = setTimeout(() => {
              timer.current = null;
              if (gen !== generation.current) return finish({ state: "idle" });
              attempt(1);
            }, BUSY_RETRY_MS);
            return;
          }
          finish({ state: "unavailable", reason: out.reason, hint: out.hint });
        },
        (err: unknown) => {
          finish({ state: "error", message: ipcErrorCopy(err, "helm") });
        },
      );
    };
    attempt(0);
  }, [put]);

  // A different release / revision clears the cache.
  const key = `${clusterId}\u0000${release.namespace}\u0000${release.name}\u0000${revision ?? ""}`;
  useEffect(() => {
    generation.current += 1;
    slotsRef.current = IDLE;
    setSlots(IDLE);
    return () => {
      // Unmount / key change: drop late results and any pending busy retry.
      generation.current += 1;
      slotsRef.current = IDLE;
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
        flight.current = null;
      }
    };
  }, [key]);

  // Request the active tab (lazy; cached once visited).
  useEffect(() => {
    if (slotsRef.current[tab].state === "idle") put(tab, { state: "loading" });
    pump();
  }, [tab, key, put, pump]);

  const retry = useCallback(
    (t: DetailTab) => {
      put(t, { state: "loading" });
      pump();
    },
    [put, pump],
  );

  return {
    values: slots.values as Slot<string>,
    manifest: slots.manifest as Slot<MaskedManifest>,
    history: slots.history as Slot<RevisionRow[]>,
    retry,
  };
}
