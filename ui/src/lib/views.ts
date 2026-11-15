/**
 * Named view SHAPE (CS-06b-2c-3): type + serialize/read only. Persistence,
 * pinning and any UI are CS-07 (Zone A) — nothing here touches storage.
 *
 * A view stores the filter as the ROUTE QUERY (`toRouteQuery`, never the
 * applied text), the pods column state as a short canonical param string, and
 * a name. `readView` treats its input as UNTRUSTED (settings file / import).
 *
 * Contract: openspec/changes/cs-06b-2c-3-autocomplete-views/design.md
 * §Named views (D-5) — frozen; tests `views.test.ts`.
 */
import { hasControlOrBidi, type FilterAst } from "./filter/parse";
import { MAX_ROUTE_QUERY_LENGTH, routeToFilter, toRouteQuery } from "./filter/route";
import { POD_COLUMN_IDS, normalizeColumnState, type PodColumnState } from "./table/podColumns";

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
export function serializeColumns(state: PodColumnState): string {
  const hidden = state.hidden ?? [];
  const widths = state.widths;
  // Ids in POD_COLUMN_IDS order; `name` is never hideable (row identity).
  const hideIds = POD_COLUMN_IDS.filter((id) => id !== "name" && hidden.includes(id));
  const widthParts: string[] = [];
  if (widths !== undefined) {
    for (const id of POD_COLUMN_IDS) {
      const width = widths[id];
      if (width === undefined || !Number.isFinite(width)) continue;
      widthParts.push(`${id}:${width}`);
    }
  }
  if (hideIds.length === 0 && widthParts.length === 0) return "";
  const params = new URLSearchParams();
  if (hideIds.length > 0) params.set("hide", hideIds.join(","));
  if (widthParts.length > 0) params.set("w", widthParts.join(","));
  return params.toString();
}

/** Inverse of {@link serializeColumns}; goes through `normalizeColumnState`; `null` when invalid. */
export function parseColumns(text: string): PodColumnState | null {
  // Length cap FIRST — an oversize param string is refused outright.
  if (text.length > MAX_VIEW_COLUMNS_LENGTH) return null;
  if (text === "") return {};
  const params = new URLSearchParams(text);
  const hidden: string[] = [];
  const hideRaw = params.get("hide");
  if (hideRaw !== null) {
    for (const id of hideRaw.split(",")) {
      if (id !== "") hidden.push(id);
    }
  }
  // Fresh null-prototype object (cs-p1-hardening C4): a `w=__proto__:…` part
  // can never touch a prototype; normalizeColumnState keeps only OWN known-id
  // keys, so `__proto__` / `constructor` / unknown ids can never become columns.
  const widths: Record<string, number> = Object.create(null);
  const widthRaw = params.get("w");
  if (widthRaw !== null) {
    for (const part of widthRaw.split(",")) {
      const colon = part.indexOf(":");
      if (colon <= 0) continue;
      const px = part.slice(colon + 1);
      if (!/^\d{1,4}$/.test(px)) continue;
      widths[part.slice(0, colon)] = Number(px);
    }
  }
  return normalizeColumnState({ hidden, widths });
}

/** Build a view; fails (fixed messages) on a bad name or an oversize query/columns. */
export function makeView(name: string, ast: FilterAst, columns: PodColumnState): MakeViewResult {
  const trimmed = name.trim();
  if (trimmed === "") return { ok: false, message: VIEW_NAME_EMPTY_MESSAGE };
  if (trimmed.length > MAX_VIEW_NAME_LENGTH || hasControlOrBidi(trimmed)) {
    return { ok: false, message: VIEW_NAME_INVALID_MESSAGE };
  }
  const query = toRouteQuery(ast);
  const columnParams = serializeColumns(columns);
  // Size FIRST (design-review R2), then the route round-trip guard.
  if (query.length > MAX_ROUTE_QUERY_LENGTH || columnParams.length > MAX_VIEW_COLUMNS_LENGTH) {
    return { ok: false, message: VIEW_TOO_LARGE_MESSAGE };
  }
  if (!routeToFilter(query).ok) return { ok: false, message: VIEW_INVALID_MESSAGE };
  return { ok: true, view: { name: trimmed, query, columns: columnParams } };
}

/** Validate an UNTRUSTED value into a decoded view; every failure → fixed message. */
export function readView(input: unknown): ReadViewResult {
  const invalid: ReadViewResult = { ok: false, message: VIEW_INVALID_MESSAGE };
  if (typeof input !== "object" || input === null || Array.isArray(input)) return invalid;
  const record = input as Record<string, unknown>;
  // Exactly three OWN string fields; extra keys (e.g. `appliedText`) are
  // never read, and prototype keys can never supply a missing field.
  const name = Object.hasOwn(record, "name") ? record.name : undefined;
  const query = Object.hasOwn(record, "query") ? record.query : undefined;
  const columns = Object.hasOwn(record, "columns") ? record.columns : undefined;
  if (typeof name !== "string" || typeof query !== "string" || typeof columns !== "string") {
    return invalid;
  }
  const trimmed = name.trim();
  if (trimmed === "") return { ok: false, message: VIEW_NAME_EMPTY_MESSAGE };
  if (trimmed.length > MAX_VIEW_NAME_LENGTH || hasControlOrBidi(trimmed)) {
    return { ok: false, message: VIEW_NAME_INVALID_MESSAGE };
  }
  if (query.length > MAX_ROUTE_QUERY_LENGTH) return invalid;
  const decoded = routeToFilter(query);
  if (!decoded.ok) return invalid;
  const columnState = parseColumns(columns);
  if (columnState === null) return invalid;
  return { ok: true, name: trimmed, ast: decoded.ast, columns: columnState };
}
