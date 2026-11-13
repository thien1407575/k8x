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
  return {
    clusterId: watch.clusterId,
    // Rust rejects `allNamespaces` together with a namespace — never send both.
    namespace: watch.allNamespaces ? null : (watch.namespace ?? null),
    allNamespaces: watch.allNamespaces,
    // An empty selector is "no selector" (the adapter never sends "").
    labelSelector: watch.labelSelector || null,
  };
}

export function usageScopeKey(args: PodUsageListArgs): string {
  // JSON array encoding: every field takes part in the identity, and quoting
  // makes it separator-safe — a `\0` (or any character) inside a value can
  // never collide with the structure or with another field's content.
  return JSON.stringify([args.clusterId, args.namespace, args.allNamespaces, args.labelSelector]);
}
