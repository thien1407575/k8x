/**
 * CS-35 S1 (35-1): stable row identity and DOM ids (P13; replaces the index-based
 * `resource-row-<i>`). Frozen interface: design.md section 1. Tests: rowId.test.ts.
 */
export type RowIdentity = { uid?: string | null; namespace?: string | null; name: string };

/** `uid` when non-empty, else `<namespace>/<name>` (namespace "" when null). Used for selection and focus. */
export function stableRowKey(row: RowIdentity): string {
  if (typeof row.uid === "string" && row.uid !== "") return row.uid;
  return `${row.namespace ?? ""}/${row.name}`;
}

/**
 * DOM-safe id: `${prefix}-` + the key with every char outside [A-Za-z0-9] encoded as `_` +
 * lowercase hex of its UTF-16 code (2 digits, 4 above 0xff). Injective and deterministic.
 */
export function rowDomId(prefix: string, key: string): string {
  let out = `${prefix}-`;
  for (let i = 0; i < key.length; i++) {
    const ch = key[i];
    if (/[A-Za-z0-9]/.test(ch)) {
      out += ch;
      continue;
    }
    const code = key.charCodeAt(i);
    out += `_${code.toString(16).padStart(code > 0xff ? 4 : 2, "0")}`;
  }
  return out;
}
