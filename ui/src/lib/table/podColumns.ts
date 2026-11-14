/**
 * Per-tab pods column state — hide/show + width (UXR-11, CS-06b-2c-1).
 *
 * Contract (openspec/changes/cs-06b-2c-columns-autocomplete/design.md
 * §podColumns — frozen; test `podColumns.test.ts`):
 * - Column ids are the base pods columns in table order. `name` is the row
 *   identity: never hideable (at least one column always stays visible).
 *   Label columns (`-L`, `--show-labels`) and the actions column are NOT
 *   managed here (the filter owns them) — never hidden, never resized.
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
  "cpu",
  "mem",
  "node",
  "ip",
  "age",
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
  cpu: "CPU (metrics-server)",
  mem: "MEM (metrics-server)",
  node: "Node",
  ip: "IP",
  age: "Age",
};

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

/**
 * Hide a visible column / show a hidden one. `name` or an unknown id →
 * `state` itself. Result in canonical form (`hidden` order, key absent when
 * empty).
 */
export function toggleColumnHidden(state: PodColumnState, id: PodColumnId): PodColumnState {
  void id;
  return state; // CS-06b-2c-1 stub — implementer
}

/**
 * Store `width` for `id`: non-finite → `state` itself; else rounded to an
 * integer and clamped to [MIN, MAX]; equal to the stored width → `state`.
 */
export function setColumnWidth(state: PodColumnState, id: PodColumnId, width: number): PodColumnState {
  void id;
  void width;
  return state; // CS-06b-2c-1 stub — implementer
}

/** Drop the stored width of `id` (auto width); none stored → `state` itself. */
export function resetColumnWidth(state: PodColumnState, id: PodColumnId): PodColumnState {
  void id;
  return state; // CS-06b-2c-1 stub — implementer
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
  void input;
  return null; // CS-06b-2c-1 stub — implementer
}
