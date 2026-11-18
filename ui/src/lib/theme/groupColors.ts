/**
 * CS-26 user tab colours (`workbench.groupColors`, R-26-3/R-26-4) - pure
 * helpers + the ONLY writer of the inline `--color-group-<id>` overrides.
 * openspec/changes/cs-26-kind-colors/design.md "Frozen interfaces".
 * Frozen by `groupColors.test.ts`. No React, no IPC, never logs.
 *
 * Security: values come from settings.json / an IPC broadcast (untrusted).
 * Only strings matching HEX_COLOR_RE ever reach `style.setProperty`, and only
 * under the 7 fixed property names - never a key or value taken from input.
 *
 * STUB (planner): `isHexColor`/`isGroupColors` are implemented in 26-0 (UI wire
 * tail), `applyGroupColors`/`withGroupColor` in 26-3.
 */
import type { GroupColors } from "../settings/settings";
import type { NavGroupId } from "../nav/tree";

/** Same rule as Rust `HexColor::parse` (strict, 6 hex digits). */
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** `true` iff `value` is a `#rrggbb` string. */
export function isHexColor(value: unknown): value is string {
  void value;
  return false;
}

/** Structural guard: a plain object whose own keys are a subset of the 7
 *  group ids and whose values are all `isHexColor`. Anything else is false. */
export function isGroupColors(value: unknown): value is GroupColors {
  void value;
  return false;
}

/**
 * Write the overrides on `root` (default `document.documentElement`): for each
 * of the 7 groups, `--color-group-<id>` = the valid colour when present,
 * otherwise the inline property is REMOVED (theme default applies). An input
 * that fails `isGroupColors` removes all 7 (fail closed to the theme).
 * Touches no other property.
 */
export function applyGroupColors(colors: unknown, root: HTMLElement = document.documentElement): void {
  void colors;
  void root;
}

/** A NEW object with group `id` set to `hex` (lowercased) or removed when
 *  `hex` is null; `colors` is not mutated. Throws nothing; an invalid `hex`
 *  returns `colors` unchanged (copied). */
export function withGroupColor(colors: GroupColors, id: NavGroupId, hex: string | null): GroupColors {
  void id;
  void hex;
  return { ...colors };
}
