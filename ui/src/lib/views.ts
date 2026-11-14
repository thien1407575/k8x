/**
 * Named view SHAPE (CS-06b-2c-3): type + serialize/read only. Persistence,
 * pinning and any UI are CS-07 (Zone A) — nothing here touches storage.
 *
 * A view stores the filter as the ROUTE QUERY (`toRouteQuery`, never the
 * applied text), the pods column state as a short canonical param string, and
 * a name. `readView` treats its input as UNTRUSTED (settings file / import).
 *
 * Contract: openspec/changes/cs-06b-2c-3-autocomplete-views/design.md
 * §Named views — frozen; tests `views.test.ts`.
 *
 * STUB (planner, [red]): `serializeColumns`/`parseColumns`/`makeView`/
 * `readView` fail closed; the implementer fills them in.
 */
import type { FilterAst } from "./filter/parse";
import type { PodColumnState } from "./table/podColumns";

export const MAX_VIEW_NAME_LENGTH = 64;
/** Max length of the serialized column params. */
export const MAX_VIEW_COLUMNS_LENGTH = 512;
/** Fixed messages — never echo the name, the query or the columns. */
export const VIEW_NAME_EMPTY_MESSAGE = "enter a view name";
export const VIEW_NAME_INVALID_MESSAGE = `view name must be at most ${MAX_VIEW_NAME_LENGTH} characters, without control characters`;
export const VIEW_TOO_LARGE_MESSAGE = "view is too large to keep";
export const VIEW_INVALID_MESSAGE = "invalid view";

/** Exactly these three string keys — nothing else is ever stored (no `appliedText`). */
export type NamedView = {
  readonly name: string;
  /** `toRouteQuery(ast)` — ≤ `MAX_ROUTE_QUERY_LENGTH`. */
  readonly query: string;
  /** `serializeColumns(state)` — ≤ {@link MAX_VIEW_COLUMNS_LENGTH}. */
  readonly columns: string;
};

export type MakeViewResult = { ok: true; view: NamedView } | { ok: false; message: string };
export type ReadViewResult =
  | { ok: true; name: string; ast: FilterAst; columns: PodColumnState }
  | { ok: false; message: string };

/**
 * Canonical column params: `hide=<ids comma>` then `w=<id:px comma>` as a
 * URLSearchParams string, ids in `POD_COLUMN_IDS` order; empty state → "".
 */
export function serializeColumns(_state: PodColumnState): string {
  void _state;
  return "\u0000stub";
}

/** Inverse of {@link serializeColumns}; goes through `normalizeColumnState`; `null` when invalid. */
export function parseColumns(_text: string): PodColumnState | null {
  void _text;
  return null;
}

/** Build a view; fails (fixed messages) on a bad name or an oversize query/columns. */
export function makeView(_name: string, _ast: FilterAst, _columns: PodColumnState): MakeViewResult {
  void [_name, _ast, _columns];
  return { ok: false, message: "stub" };
}

/** Validate an UNTRUSTED value into a decoded view; every failure → fixed message. */
export function readView(_input: unknown): ReadViewResult {
  void _input;
  return { ok: false, message: "stub" };
}
