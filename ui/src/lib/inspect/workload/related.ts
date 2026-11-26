/**
 * CS-47 — owned / related objects without new IPC (FROZEN interface, design.md §5).
 * Slice 47-1 replaces the bodies only. The list Table carries no ownerReferences, so ownership of
 * children is derived from selectors and kubernetes naming (open question 1).
 */
import type { WarningSummary, WorkloadKind } from "./health";

/** `spec.selector` of the document as a kube label-selector string (matchLabels `k=v` and
 *  matchExpressions `k in (a,b)` / `k notin (a)` / `k` / `!k`), sorted, joined by `,`.
 *  `null` when there is no usable selector (so the UI shows no children rather than every pod). */
export function podSelectorOf(_doc: Record<string, unknown>): string | null {
  throw new Error("not implemented (CS-47 slice 47-1)");
}

export type ChildKind = "Pod" | "ReplicaSet" | "Job";

/** Does `childName` of `childKind` belong to `parent` by controller naming?
 *  Deployment → ReplicaSet `<d>-<hash>`, Pod `<d>-<hash>-<id>`;
 *  StatefulSet Pod `<s>-<ordinal>`, DaemonSet Pod `<d>-<id>`, Job Pod `<j>-<id>`;
 *  CronJob → Job `<c>-<digits>`, Pod `<c>-<digits>-<id>`. `<id>` = 5 chars [a-z0-9],
 *  `<hash>` = 6–10 chars [a-z0-9]. `web` must not own `web-api-7d9f6-abcde`. */
export function ownsChild(_parent: { kind: WorkloadKind; name: string }, _childKind: ChildKind, _childName: string): boolean {
  throw new Error("not implemented (CS-47 slice 47-1)");
}

export type ClaimGroup = { template: string; claims: string[] };

/** StatefulSet `volumeClaimTemplates` → expected PVC names `<template>-<sts>-<ordinal>` for ordinals
 *  0..replicas-1 (replicas default 1; capped at 100). Templates without a string name are skipped. */
export function claimGroupsOf(_doc: Record<string, unknown>, _statefulSetName: string): ClaimGroup[] {
  throw new Error("not implemented (CS-47 slice 47-1)");
}

export type EventTableRow = { namespace?: string | null; cells: (string | null)[] };

/** One request for the Warning events of a namespace scope: `v1/events`, fieldSelector `type=Warning`. */
export const WARNING_EVENTS_FIELD_SELECTOR = "type=Warning";

/** Warnings that concern `parent` or a child it owns (`ownsChild`). Columns are matched by name
 *  (`Reason`, `Object`; case-insensitive); `Object` reads `kind/name` (kind case-insensitive). The list is
 *  already filtered to Warning by the fieldSelector, so a `Type` column is not required. Rows of another
 *  namespace are ignored when `parent.namespace` is set. `null` when none. `reason` = Reason of the first
 *  matching row (newest first, as listed). */
export function warningsFor(
  _columns: readonly string[],
  _rows: readonly EventTableRow[],
  _parent: { kind: WorkloadKind; name: string; namespace: string | null },
): WarningSummary | null {
  throw new Error("not implemented (CS-47 slice 47-1)");
}
