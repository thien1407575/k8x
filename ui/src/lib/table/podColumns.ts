/**
 * Per-tab pods column state — hide/show + width (UXR-11, CS-06b-2c-1).
 *
 * Contract (openspec/changes/cs-06b-2c-columns-autocomplete/design.md
 * §podColumns — frozen; test `podColumns.test.ts`):
 * - Column ids are the base pods columns in table order. `name` is the row
 *   identity: never hideable (at least one column always stays visible).
 *   Label columns (`-L`, `--show-labels`) and the row-menu column are NOT
 *   managed here (the filter owns them) — never hidden, never resized.
 *   CS-40: `ports` and `logs` are managed columns; `logs` (icon column) is
 *   hideable but never resized (no handle, no stored width).
 * - A state is plain data, safe to keep on a shell activity (CS-07 will
 *   persist it — every untrusted input goes through
 *   {@link normalizeColumnState}). Canonical form:
 *   - `hidden` lists ids in {@link POD_COLUMN_IDS} order, no duplicates,
 *     never `name`; ABSENT when empty;
 *   - `widths` maps ids to integer px in
 *     [{@link MIN_COLUMN_WIDTH}, {@link MAX_COLUMN_WIDTH}]; ABSENT when empty;
 *   - the empty state is `{}` (no keys).
 * - Every update helper returns the SAME reference when nothing changes and
 *   never mutates its input.
 */

export const POD_COLUMN_IDS = [
  "status",
  "name",
  "namespace",
  "ready",
  "restarts",
  "warning",
  "cpu",
  "mem",
  "ports",
  "node",
  "ip",
  "age",
  "logs",
] as const;
export type PodColumnId = (typeof POD_COLUMN_IDS)[number];

/**
 * Header text per id (menu labels; = PodsTable header text — the usage
 * headers mirror `USAGE_CPU_HEADER` / `USAGE_MEM_HEADER`).
 */
export const POD_COLUMN_LABELS: Readonly<Record<PodColumnId, string>> = {
  status: "Status",
  name: "Name",
  namespace: "Namespace",
  ready: "Ready",
  restarts: "Restarts",
  warning: "Warning",
  cpu: "CPU",
  mem: "MEM",
  ports: "Ports",
  node: "Node",
  ip: "IP",
  age: "Age",
  logs: "Logs",
};

/**
 * CS-40: icon column — no resize handle and no stored width. Its table header
 * stays the visually-hidden `Actions` text (the menu label is `Logs`).
 */
const NON_RESIZABLE_POD_COLUMNS: readonly PodColumnId[] = ["logs"];

/** Every id except `name` (POD_COLUMN_IDS order). */
export const HIDEABLE_POD_COLUMNS: readonly PodColumnId[] = POD_COLUMN_IDS.filter((id) => id !== "name");

/** Width bounds / defaults (px). */
export const MIN_COLUMN_WIDTH = 48;
export const MAX_COLUMN_WIDTH = 640;
/** Keyboard resize base when a column has no stored width and no measurable layout. */
export const DEFAULT_COLUMN_WIDTH = 120;
/** Arrow key step; with Shift: {@link COLUMN_WIDTH_STEP_LARGE}. */
export const COLUMN_WIDTH_STEP = 16;
export const COLUMN_WIDTH_STEP_LARGE = 64;
/** Untrusted `hidden` arrays longer than this are rejected outright. */
export const MAX_HIDDEN_ENTRIES = 32;

export type PodColumnState = {
  hidden?: readonly PodColumnId[];
  widths?: Readonly<Partial<Record<PodColumnId, number>>>;
};

export const EMPTY_COLUMN_STATE: PodColumnState = {};

/** `true` for a known column id (own value of {@link POD_COLUMN_IDS}). */
export function isPodColumnId(value: unknown): value is PodColumnId {
  return typeof value === "string" && (POD_COLUMN_IDS as readonly string[]).includes(value);
}

/** Round + clamp a width to the canonical integer bounds. */
function clampWidth(width: number): number {
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)));
}

/** `hidden` ids in POD_COLUMN_IDS order, de-duplicated, never `name`. */
function canonicalHidden(ids: readonly PodColumnId[]): PodColumnId[] {
  const wanted = new Set(ids);
  return POD_COLUMN_IDS.filter((id) => id !== "name" && wanted.has(id));
}

/** Rebuild a canonical state from its two optional keys (absent when empty). */
function columnState(
  hidden: readonly PodColumnId[],
  widths: Readonly<Partial<Record<PodColumnId, number>>> | undefined,
): PodColumnState {
  const hasWidths = widths !== undefined && Object.keys(widths).length > 0;
  if (hidden.length === 0) return hasWidths ? { widths } : {};
  return hasWidths ? { hidden, widths } : { hidden };
}

/**
 * Hide a visible column / show a hidden one. `name` or an unknown id →
 * `state` itself. Result in canonical form (`hidden` order, key absent when
 * empty).
 */
export function toggleColumnHidden(state: PodColumnState, id: PodColumnId): PodColumnState {
  if (!isPodColumnId(id) || id === "name") return state;
  const hidden = state.hidden ?? [];
  const next = hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id];
  return columnState(canonicalHidden(next), state.widths);
}

/**
 * Store `width` for `id`: non-finite → `state` itself; else rounded to an
 * integer and clamped to [MIN, MAX]; equal to the stored width → `state`.
 */
export function setColumnWidth(state: PodColumnState, id: PodColumnId, width: number): PodColumnState {
  if (!isPodColumnId(id) || NON_RESIZABLE_POD_COLUMNS.includes(id) || !Number.isFinite(width)) return state;
  const clamped = clampWidth(width);
  const widths = state.widths ?? {};
  if (widths[id] === clamped) return state;
  return columnState(state.hidden ?? [], { ...widths, [id]: clamped });
}

/** Drop the stored width of `id` (auto width); none stored → `state` itself. */
export function resetColumnWidth(state: PodColumnState, id: PodColumnId): PodColumnState {
  const widths = state.widths;
  if (widths === undefined || !Object.hasOwn(widths, id)) return state;
  const next: Partial<Record<PodColumnId, number>> = {};
  for (const key of POD_COLUMN_IDS) {
    if (key === id || !Object.hasOwn(widths, key)) continue;
    const value = widths[key];
    if (value !== undefined) next[key] = value;
  }
  return columnState(state.hidden ?? [], next);
}

/** Object (not array, not null) — the shape check for untrusted states. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validate an UNTRUSTED column state (shell action today, CS-07 settings
 * later) into canonical form, or `null` when it cannot be one:
 * - not a plain object, `hidden` present but not an array, `hidden` longer
 *   than {@link MAX_HIDDEN_ENTRIES}, or `widths` present but not a plain
 *   object → `null`;
 * - `hidden`: non-hideable / unknown / duplicate entries dropped;
 * - `widths`: only OWN keys that are column ids; non-number or non-finite
 *   values dropped; numbers rounded + clamped;
 * - other keys ignored.
 */
export function normalizeColumnState(input: unknown): PodColumnState | null {
  if (!isPlainObject(input)) return null;
  const rawHidden = input.hidden;
  if (rawHidden !== undefined && !Array.isArray(rawHidden)) return null;
  if (Array.isArray(rawHidden) && rawHidden.length > MAX_HIDDEN_ENTRIES) return null;
  const rawWidths = input.widths;
  if (rawWidths !== undefined && !isPlainObject(rawWidths)) return null;

  const hidden: PodColumnId[] = [];
  if (Array.isArray(rawHidden)) {
    for (const entry of rawHidden) {
      if (isPodColumnId(entry) && entry !== "name" && !hidden.includes(entry)) hidden.push(entry);
    }
  }

  // Fresh literal: prototype keys of the input can never become columns.
  const widths: Partial<Record<PodColumnId, number>> = {};
  if (isPlainObject(rawWidths)) {
    for (const key of Object.keys(rawWidths)) {
      if (!isPodColumnId(key) || NON_RESIZABLE_POD_COLUMNS.includes(key) || !Object.hasOwn(rawWidths, key)) continue;
      const value = rawWidths[key];
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      widths[key] = clampWidth(value);
    }
  }

  return columnState(canonicalHidden(hidden), widths);
}

/**
 * CS-06b-2c-2 (cs-ui-q2 folded in; design.md §Numeric columns — frozen):
 * pod columns whose header and cells are right-aligned (`text-right`).
 * `ready` ("1/2") and the text columns stay left-aligned.
 */
export const NUMERIC_POD_COLUMNS: readonly PodColumnId[] = ["restarts", "cpu", "mem", "age"];
