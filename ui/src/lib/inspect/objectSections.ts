/**
 * CS-21-2d STUB (planner). Pure models for the kind-specific sections and the
 * generic spec/status tree of the object panel (ui-ux.md section 5.2). The
 * implementer replaces the bodies; signatures + constants are frozen by
 * `objectSections.test.ts`. Every returned string is sanitized + capped and is
 * rendered as a React text node only (no raw HTML, no auto-link).
 */

export const TREE_MAX_DEPTH = 6;
export const TREE_MAX_NODES = 200;
export const TREE_STRING_MAX = 512;

/** One row of a kind section: `value` (plain text) or `chips`. */
export type SectionRow = { label: string; value?: string; chips?: readonly string[] };

export type ObjectSection = {
  id: "deployment" | "service" | "configmap" | "secret" | "node";
  title: string;
  rows: readonly SectionRow[];
  /** Static notice text (Secret / ConfigMap), `undefined` otherwise. */
  notice?: string;
};

/** Kind section for a built-in kind of the CORE/`apps` group only; `[]` for
 *  every other kind (incl. a CRD whose kind merely equals a built-in name). */
export function kindSections(_kind: string, _apiVersion: string, _doc: Record<string, unknown>): ObjectSection[] {
  return [];
}

export type TreeNode = {
  key: string;
  kind: "leaf" | "object" | "array";
  /** Leaf: sanitized, capped (512) string form. Branch: `undefined`. */
  value?: string;
  /** Branch: number of direct entries (`{n}` / `[n]`). */
  count?: number;
  /** Branch: children kept after the depth/node caps. */
  children?: TreeNode[];
};

export type TreeResult = {
  nodes: TreeNode[];
  /** Nodes dropped by the 200-node cap (`"... N more"`). */
  more: number;
};

/** Tree of an object/array value; `null` when `value` is not an object/array
 *  or has no entries. `managedFields` keys are excluded at every depth. */
export function buildTree(_value: unknown): TreeResult | null {
  return null;
}

/** Trees + conditions for a kind WITHOUT a kind section (generic / CRD). */
export function genericSections(
  _kind: string,
  _apiVersion: string,
  _doc: Record<string, unknown>,
): { conditions: readonly string[]; spec: TreeResult | null; status: TreeResult | null } {
  return { conditions: [], spec: null, status: null };
}
