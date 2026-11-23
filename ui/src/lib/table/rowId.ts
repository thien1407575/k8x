/**
 * CS-35 S1 (35-1): stable row identity and DOM ids (P13; replaces the index-based
 * `resource-row-<i>`). Frozen interface: design.md section 1. STUB; tests: rowId.test.ts.
 */
export type RowIdentity = { uid?: string | null; namespace?: string | null; name: string };

/** `uid` when non-empty, else `<namespace>/<name>` (namespace "" when null). Used for selection and focus. */
export function stableRowKey(_row: RowIdentity): string {
  throw new Error("cs-35: not implemented");
}

/**
 * DOM-safe id: `${prefix}-` + the key with every char outside [A-Za-z0-9] encoded as `_` +
 * lowercase hex of its UTF-16 code (2 digits, 4 above 0xff). Injective and deterministic.
 */
export function rowDomId(_prefix: string, _key: string): string {
  throw new Error("cs-35: not implemented");
}
