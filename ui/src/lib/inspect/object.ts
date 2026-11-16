/**
 * CS-21-2a generic object Inspector model (openspec/changes/cs-21-nav-inspector/
 * design.md section 21-2a). Pure; STUB - frozen by `object.test.ts`.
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
import type { Activity } from "../shell/activity";
import type { TableColumn, TableRow } from "../api";

export const OBJECT_TARGET_PREFIX = "obj/";

/** `obj/<gvr>@<name>`. Does not validate. */
export function objectInspectorTarget(_gvr: string, _name: string): string {
  void [_gvr, _name];
  throw new Error("CS-21-2a stub: objectInspectorTarget not implemented");
}

/** Inverse; `null` unless the gvr parses (`parseGvrKey`) and the name is
 *  non-empty, <= 253 chars, with no `/`, `@`, or control characters. */
export function parseObjectTarget(_target: string): { gvr: string; name: string } | null {
  void [_target];
  throw new Error("CS-21-2a stub: parseObjectTarget not implemented");
}

/** `ResourceRef` of a generic inspector activity (`namespace: null` for `"*"`),
 *  or `null` when the target is not a valid `obj/...` target. */
export function objectRefOf(_activity: Pick<Activity, "namespace" | "target">): ResourceRef | null {
  void [_activity];
  throw new Error("CS-21-2a stub: objectRefOf not implemented");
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
  _columns: readonly TableColumn[],
  _row: Pick<TableRow, "cells">,
): { label: string; value: string }[] {
  void [_columns, _row];
  throw new Error("CS-21-2a stub: overviewRows not implemented");
}
