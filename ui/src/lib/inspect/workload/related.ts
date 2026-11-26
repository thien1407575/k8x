/**
 * CS-47 — owned / related objects without new IPC (FROZEN interface, design.md §5).
 * Slice 47-1 replaces the bodies only. The list Table carries no ownerReferences, so ownership of
 * children is derived from selectors and kubernetes naming (open question 1).
 * Names are compared as strings; `new RegExp` is never built from cluster input.
 */
import type { WarningSummary, WorkloadKind } from "./health";

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null;
}

/** Kube label key / value alphabet (plus the optional `prefix/`). Anything else makes the selector unusable. */
const LABEL_KEY = /^[A-Za-z0-9._/-]+$/;
const LABEL_VALUE = /^[A-Za-z0-9._-]*$/;

/** `spec.selector` of the document as a kube label-selector string (matchLabels `k=v` and
 *  matchExpressions `k in (a,b)` / `k notin (a)` / `k` / `!k`), sorted, joined by `,`.
 *  `null` when there is no usable selector (so the UI shows no children rather than every pod). */
export function podSelectorOf(doc: Record<string, unknown>): string | null {
  const sel = obj(obj(obj(doc)?.spec)?.selector);
  if (sel === null) return null;
  const parts: string[] = [];

  const labels = obj(sel.matchLabels);
  if (labels !== null) {
    for (const k of Object.keys(labels).sort()) {
      const v = labels[k];
      if (typeof v !== "string" || !LABEL_KEY.test(k) || !LABEL_VALUE.test(v)) return null;
      parts.push(`${k}=${v}`);
    }
  } else if (sel.matchLabels !== undefined && sel.matchLabels !== null) {
    return null;
  }

  const exprs = sel.matchExpressions;
  if (Array.isArray(exprs)) {
    for (const raw of exprs) {
      const e = obj(raw);
      if (e === null || typeof e.key !== "string" || !LABEL_KEY.test(e.key)) return null;
      const op = e.operator;
      if (op === "Exists") parts.push(e.key);
      else if (op === "DoesNotExist") parts.push(`!${e.key}`);
      else if (op === "In" || op === "NotIn") {
        const values = e.values;
        if (!Array.isArray(values) || values.length === 0) return null;
        for (const v of values) if (typeof v !== "string" || v === "" || !LABEL_VALUE.test(v)) return null;
        parts.push(`${e.key} ${op === "In" ? "in" : "notin"} (${(values as string[]).join(",")})`);
      } else {
        return null;
      }
    }
  } else if (exprs !== undefined && exprs !== null) {
    return null;
  }

  return parts.length === 0 ? null : parts.join(",");
}

export type ChildKind = "Pod" | "ReplicaSet" | "Job";

const ID5 = /^[a-z0-9]{5}$/;
const HASH = /^[a-z0-9]{6,10}$/;
const HASH_ID = /^[a-z0-9]{6,10}-[a-z0-9]{5}$/;
const DIGITS = /^[0-9]+$/;
const DIGITS_ID = /^[0-9]+-[a-z0-9]{5}$/;

/** Does `childName` of `childKind` belong to `parent` by controller naming?
 *  Deployment → ReplicaSet `<d>-<hash>`, Pod `<d>-<hash>-<id>`;
 *  StatefulSet Pod `<s>-<ordinal>`, DaemonSet Pod `<d>-<id>`, Job Pod `<j>-<id>`;
 *  CronJob → Job `<c>-<digits>`, Pod `<c>-<digits>-<id>`. `<id>` = 5 chars [a-z0-9],
 *  `<hash>` = 6–10 chars [a-z0-9]. `web` must not own `web-api-7d9f6-abcde`. */
export function ownsChild(parent: { kind: WorkloadKind; name: string }, childKind: ChildKind, childName: string): boolean {
  if (parent.name === "") return false;
  const prefix = `${parent.name}-`;
  if (!childName.startsWith(prefix)) return false;
  const rest = childName.slice(prefix.length);
  switch (parent.kind) {
    case "Deployment":
      return childKind === "ReplicaSet" ? HASH.test(rest) : childKind === "Pod" ? HASH_ID.test(rest) : false;
    case "StatefulSet":
      return childKind === "Pod" && DIGITS.test(rest);
    case "DaemonSet":
    case "Job":
      return childKind === "Pod" && ID5.test(rest);
    case "CronJob":
      return childKind === "Job" ? DIGITS.test(rest) : childKind === "Pod" ? DIGITS_ID.test(rest) : false;
  }
}

export type ClaimGroup = { template: string; claims: string[] };

const MAX_CLAIM_REPLICAS = 100;

/** StatefulSet `volumeClaimTemplates` → expected PVC names `<template>-<sts>-<ordinal>` for ordinals
 *  0..replicas-1 (replicas default 1; capped at 100). Templates without a string name are skipped. */
export function claimGroupsOf(doc: Record<string, unknown>, statefulSetName: string): ClaimGroup[] {
  const spec = obj(obj(doc)?.spec);
  const templates = spec?.volumeClaimTemplates;
  if (!Array.isArray(templates)) return [];
  const rawReplicas = spec?.replicas;
  const replicas =
    typeof rawReplicas === "number" && Number.isFinite(rawReplicas) ? Math.min(Math.max(Math.floor(rawReplicas), 0), MAX_CLAIM_REPLICAS) : 1;
  const groups: ClaimGroup[] = [];
  for (const t of templates) {
    const name = obj(obj(t)?.metadata)?.name;
    if (typeof name !== "string" || name === "") continue;
    const claims: string[] = [];
    for (let i = 0; i < replicas; i++) claims.push(`${name}-${statefulSetName}-${i}`);
    groups.push({ template: name, claims });
  }
  return groups;
}

export type EventTableRow = { namespace?: string | null; cells: (string | null)[] };

/** One request for the Warning events of a namespace scope: `v1/events`, fieldSelector `type=Warning`. */
export const WARNING_EVENTS_FIELD_SELECTOR = "type=Warning";

function columnIndex(columns: readonly string[], name: string): number {
  const want = name.toLowerCase();
  return columns.findIndex((c) => typeof c === "string" && c.toLowerCase() === want);
}

/** Warnings that concern `parent` or a child it owns (`ownsChild`). Columns are matched by name
 *  (`Reason`, `Object`; case-insensitive); `Object` reads `kind/name` (kind case-insensitive). The list is
 *  already filtered to Warning by the fieldSelector, so a `Type` column is not required. Rows of another
 *  namespace are ignored when `parent.namespace` is set. `null` when none. `reason` = Reason of the first
 *  matching row (newest first, as listed). */
export function warningsFor(
  columns: readonly string[],
  rows: readonly EventTableRow[],
  parent: { kind: WorkloadKind; name: string; namespace: string | null },
): WarningSummary | null {
  const objectAt = columnIndex(columns, "Object");
  if (objectAt < 0) return null;
  const reasonAt = columnIndex(columns, "Reason");
  const parentKind = parent.kind.toLowerCase();
  let count = 0;
  let reason: string | null = null;
  for (const row of rows) {
    if (parent.namespace !== null && row.namespace !== parent.namespace) continue;
    const cell = row.cells[objectAt];
    if (typeof cell !== "string") continue;
    const slash = cell.indexOf("/");
    if (slash <= 0) continue;
    const kind = cell.slice(0, slash).toLowerCase().split(".")[0];
    const name = cell.slice(slash + 1);
    const concerns = kind === parentKind ? name === parent.name : kind === "pod" && ownsChild(parent, "Pod", name);
    if (!concerns) continue;
    if (count === 0) {
      const r = reasonAt >= 0 ? row.cells[reasonAt] : null;
      reason = typeof r === "string" ? r : null;
    }
    count++;
  }
  return count === 0 ? null : { count, reason };
}
