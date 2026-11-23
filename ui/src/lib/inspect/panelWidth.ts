/**
 * CS-34-1a — inspector panel width bounds (cs-34-inspector-ux design.md §34-1a,
 * ui-ux §2 resize). Mirrors `inspector.width` in k8x-config (34-2).
 *
 * STUB (planner, [red]): `clampInspectorWidth` is the implementer's.
 */
export const INSPECTOR_WIDTH_MIN = 320;
export const INSPECTOR_WIDTH_MAX = 640;
export const INSPECTOR_WIDTH_DEFAULT = 400;
export const INSPECTOR_WIDTH_STEP = 16;

/** Round to an integer and clamp into [MIN, MAX]; non-finite => DEFAULT. */
export function clampInspectorWidth(px: number): number {
  return px;
}
