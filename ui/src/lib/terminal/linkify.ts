/**
 * CS-30 30-3 — pure name linkifier over xterm buffer rows (design.md §4 / D6,
 * S5; ui-ux.md §4/§7). Scans the FIRST `LINKIFY_MAX_ROWS` rows for the header
 * (the first row with a whitespace cell exactly `NAME`), then links the NAME
 * cell of each later row ONLY when `ns/name` is in the live cache.
 *
 * Untrusted-cell rules (§7): a name must match the object-name charset
 * `[A-Za-z0-9._:-]{1,253}` (never `.`/`..`); a namespace taken from a row must
 * be a DNS-1123 label. Only `get` output is linkified and `touchesSecrets`
 * output NEVER is (Q10). At most `LINKIFY_MAX_LINKS` links, in row order.
 * Pure: no IO, no mutation of `rows`/`known`.
 */
import type { DetectedIntent_Serialize as DetectedIntent } from "../bindings";

export const LINKIFY_MAX_ROWS = 2000;
export const LINKIFY_MAX_LINKS = 500;

/** `row` is the index into `rows`; `startCol` inclusive, `endCol` exclusive (0-based). */
export type LinkRange = { row: number; startCol: number; endCol: number; name: string; namespace: string | null };

/** k8s object-name charset (RFC 1123 subdomain-ish, as the wire enforces). */
const NAME_PATTERN = /^[A-Za-z0-9._:-]{1,253}$/;
/** DNS-1123 label: lowercase alnum, inner hyphens, 1–63 chars. */
const NS_PATTERN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const NS_MAX_LEN = 63;
/** Whitespace-delimited cells; `exec` gives the column offset for free. */
const CELL_PATTERN = /\S+/g;

function isName(cell: string): boolean {
  return cell !== "." && cell !== ".." && NAME_PATTERN.test(cell);
}

function isNamespace(cell: string): boolean {
  return cell.length <= NS_MAX_LEN && NS_PATTERN.test(cell);
}

/** The `ord`-th whitespace cell of `row` (text + start column), or null. */
function cellAt(row: string, ord: number): { text: string; start: number } | null {
  CELL_PATTERN.lastIndex = 0;
  let i = 0;
  let match = CELL_PATTERN.exec(row);
  while (match !== null) {
    if (i === ord) return { text: match[0], start: match.index };
    i += 1;
    match = CELL_PATTERN.exec(row);
  }
  return null;
}

export const findLinks: (
  rows: readonly string[],
  intent: DetectedIntent,
  known: ReadonlySet<string> /* "ns/name" */,
  pinnedNamespace: string | null,
) => LinkRange[] = (rows, intent, known, pinnedNamespace) => {
  if (intent.verb !== "get" || intent.touchesSecrets) return [];
  // CS-H3 H3-9: only pod tokens — the live cache linkified here is pods only.
  const resource = intent.resource.toLowerCase();
  if (resource !== "po" && resource !== "pod" && resource !== "pods") return [];
  const limit = Math.min(rows.length, LINKIFY_MAX_ROWS);

  // Header = the first row with a cell exactly "NAME". A "NAMESPACE" cell
  // BEFORE it means the namespace comes from each data row (-A layout).
  let headerRow = -1;
  let nameOrd = -1;
  let nsOrd = -1;
  for (let r = 0; r < limit; r += 1) {
    const row = rows[r];
    CELL_PATTERN.lastIndex = 0;
    let ord = 0;
    let name = -1;
    let ns = -1;
    let match = CELL_PATTERN.exec(row);
    while (match !== null) {
      if (match[0] === "NAME" && name < 0) name = ord;
      if (match[0] === "NAMESPACE" && ns < 0) ns = ord;
      ord += 1;
      match = CELL_PATTERN.exec(row);
    }
    if (name >= 0) {
      headerRow = r;
      nameOrd = name;
      nsOrd = ns >= 0 && ns < name ? ns : -1;
      break;
    }
  }
  if (headerRow < 0) return [];

  // Namespace for rows without a NAMESPACE column: named → itself,
  // unspecified → the window pin, all/unknown → null (no key can be built).
  const intentNs =
    intent.namespace.kind === "named"
      ? intent.namespace.name
      : intent.namespace.kind === "unspecified"
        ? pinnedNamespace
        : null;

  const out: LinkRange[] = [];
  for (let r = headerRow + 1; r < limit && out.length < LINKIFY_MAX_LINKS; r += 1) {
    const row = rows[r];
    const nameCell = cellAt(row, nameOrd);
    if (nameCell === null || !isName(nameCell.text)) continue;
    let namespace = intentNs;
    if (nsOrd >= 0) {
      const nsCell = cellAt(row, nsOrd);
      if (nsCell === null || !isNamespace(nsCell.text)) continue;
      namespace = nsCell.text;
    }
    if (namespace === null || !isNamespace(namespace)) continue;
    if (!known.has(`${namespace}/${nameCell.text}`)) continue;
    out.push({
      row: r,
      startCol: nameCell.start,
      endCol: nameCell.start + nameCell.text.length,
      name: nameCell.text,
      namespace,
    });
  }
  return out;
};
