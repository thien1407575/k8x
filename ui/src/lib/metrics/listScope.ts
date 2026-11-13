/**
 * Pods-table usage scope (CS-17 Step B — pure, no React, no Tauri).
 *
 * Contract (openspec/changes/cs-17-pod-metrics/design.md §"Bước B" —
 * frozen; test `listScope.test.ts`):
 * - `usageListArgsOf(watch)` maps the live pods subscription args to the
 *   `podUsageList` args of the SAME scope: `clusterId` as is;
 *   `allNamespaces` as is; `namespace` = `watch.namespace ?? null`, but
 *   always `null` when `allNamespaces` (Rust rejects both); `labelSelector`
 *   = `watch.labelSelector ?? null` (an empty string → `null`).
 *   `fieldSelector` / `allowLarge` are dropped (metrics.k8s.io has no field
 *   selector; extra list items are harmless — the table indexes by key).
 * - `usageScopeKey(args)` is a stable string identity of the four fields
 *   (equal content → equal key; any field change → a different key). The
 *   poller restarts (dispose + fresh `RefreshGate`) when it changes.
 */
import type { PodUsageListArgs, WatchPodsArgs } from "../api";

export function usageListArgsOf(watch: WatchPodsArgs): PodUsageListArgs {
  void watch;
  throw new Error("not implemented (CS-17 Step B)");
}

export function usageScopeKey(args: PodUsageListArgs): string {
  void args;
  throw new Error("not implemented (CS-17 Step B)");
}
