/**
 * CS-21-2a generic object Inspector model (openspec/changes/cs-21-nav-inspector/
 * design.md section 21-2a). Pure; frozen by `object.test.ts`.
 *
 * A generic inspector activity (`kind: "inspector"`, zone `right`) addresses
 * ONE object of any kind:
 * - `activity.target` = `obj/<gvrKey>@<name>` (`@` cannot occur in a gvr key,
 *   so the split is unambiguous; names may contain `:` e.g. `system:node`);
 *   the existing pod inspector keeps `pod/<name>` (`inspectorTarget`).
 * - `activity.namespace` = the object's namespace, or `"*"` (ALL_NAMESPACES)
 *   for a cluster-scoped object (ui-shell section 13.9).
 */
import type { ResourceRef } from "../bindings";
import { ALL_NAMESPACES, type Activity } from "../shell/activity";
import type { TableColumn, TableRow } from "../api";
import { parseGvrKey } from "../discovery/kinds";
import { sanitizeLogText } from "../logs/text";

export const OBJECT_TARGET_PREFIX = "obj/";

/** `obj/<gvr>@<name>`. Does not validate. */
export function objectInspectorTarget(gvr: string, name: string): string {
  return `${OBJECT_TARGET_PREFIX}${gvr}@${name}`;
}

/** Forbidden in an object name: path/separator chars and C0/DEL/C1 controls
 *  (same class as `OBJECT_NAME_PATTERN` in the command schema). `:` is legal
 *  (RBAC names like `system:node`). Code-unit loop, no regex (eslint
 *  `no-control-regex` — same convention as `lib/filter/parse.ts`). */
function hasForbiddenNameChar(name: string): boolean {
  for (let i = 0; i < name.length; i++) {
    const ch = name[i];
    if (ch === "/" || ch === "@") return true;
    const code = name.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/** Inverse; `null` unless the gvr parses (`parseGvrKey`) and the name is
 *  non-empty, <= 253 chars, with no `/`, `@`, or control characters. */
export function parseObjectTarget(target: string): { gvr: string; name: string } | null {
  if (!target.startsWith(OBJECT_TARGET_PREFIX)) return null;
  const rest = target.slice(OBJECT_TARGET_PREFIX.length);
  // The FIRST `@` splits: a gvr key can never contain `@` (DNS labels), so
  // any further `@` belongs to the name and is rejected below.
  const at = rest.indexOf("@");
  if (at < 0) return null;
  const gvr = rest.slice(0, at);
  const name = rest.slice(at + 1);
  if (name === "" || name.length > 253 || hasForbiddenNameChar(name)) return null;
  if (parseGvrKey(gvr) === null) return null;
  return { gvr, name };
}

/** `ResourceRef` of a generic inspector activity (`namespace: null` for `"*"`),
 *  or `null` when the target is not a valid `obj/...` target. */
export function objectRefOf(activity: Pick<Activity, "namespace" | "target">): ResourceRef | null {
  const parsed = parseObjectTarget(activity.target);
  if (parsed === null) return null;
  const gvr = parseGvrKey(parsed.gvr);
  if (gvr === null) return null;
  return {
    group: gvr.group,
    version: gvr.version,
    resource: gvr.resource,
    namespace: activity.namespace === ALL_NAMESPACES ? null : activity.namespace,
    name: parsed.name,
  };
}

/**
 * Overview rows from a table row snapshot: one `{label, value}` per column that
 * has a non-null cell, in column order, label = `column.name`, value =
 * `sanitizeLogText(cell)` capped at `OVERVIEW_VALUE_MAX` chars (suffix `...`
 * when cut). The `Name` column (`format === "name"`) is skipped (it is the
 * panel title). `columns`/`cells` length mismatch: pair up to the shorter.
 */
export const OVERVIEW_VALUE_MAX = 512;
export function overviewRows(
  columns: readonly TableColumn[],
  row: Pick<TableRow, "cells">,
): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const n = Math.min(columns.length, row.cells.length);
  for (let i = 0; i < n; i++) {
    const column = columns[i];
    const cell = row.cells[i];
    if (column === undefined || cell === undefined || cell === null) continue;
    // The name column is the panel title — never an overview row.
    if (column.format === "name") continue;
    const text = sanitizeLogText(cell);
    out.push({
      label: column.name,
      value: text.length > OVERVIEW_VALUE_MAX ? `${text.slice(0, OVERVIEW_VALUE_MAX)}...` : text,
    });
  }
  return out;
}
