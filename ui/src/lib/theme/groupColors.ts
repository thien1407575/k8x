/**
 * CS-26 user tab colours (`workbench.groupColors`, R-26-3/R-26-4) - pure
 * helpers + the ONLY writer of the inline `--color-group-<id>` overrides.
 * openspec/changes/cs-26-kind-colors/design.md "Frozen interfaces".
 * Frozen by `groupColors.test.ts`. No React, no IPC, never logs.
 *
 * Security: values come from settings.json / an IPC broadcast (untrusted).
 * Only strings matching HEX_COLOR_RE ever reach `style.setProperty`, and only
 * under the 7 fixed property names - never a key or value taken from input.
 */
import type { GroupColors } from "../settings/settings";
import { NAV_GROUP_IDS, type NavGroupId } from "../nav/tree";

/** Same rule as Rust `HexColor::parse` (strict, 6 hex digits). */
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** `true` iff `value` is a `#rrggbb` string. */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_RE.test(value);
}

/** Structural guard: a plain object whose own keys are a subset of the 7
 *  group ids and whose values are all `isHexColor`. Anything else is false. */
export function isGroupColors(value: unknown): value is GroupColors {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  // Plain objects only (no class instances, no prototype-carried keys).
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const ids: readonly string[] = NAV_GROUP_IDS;
  const record = value as Record<string, unknown>;
  // Membership by array lookup on OWN keys only - never `in` / an object
  // lookup (`constructor`, a JSON `__proto__` own key must fail).
  return Object.keys(record).every((key) => ids.includes(key) && isHexColor(record[key]));
}

/**
 * Write the overrides on `root` (default `document.documentElement`): for each
 * of the 7 groups, `--color-group-<id>` = the valid colour when present,
 * otherwise the inline property is REMOVED (theme default applies). An input
 * that fails `isGroupColors` removes all 7 (fail closed to the theme).
 * Touches no other property.
 */
export function applyGroupColors(colors: unknown, root: HTMLElement = document.documentElement): void {
  // Fail closed: anything that is not a validated GroupColors clears ALL 7
  // overrides (the theme defaults apply). Never write an unvalidated value.
  const valid: GroupColors = isGroupColors(colors) ? colors : {};
  for (const id of NAV_GROUP_IDS) {
    const property = `--color-group-${id}`;
    const value = valid[id];
    if (isHexColor(value)) root.style.setProperty(property, value.toLowerCase());
    else root.style.removeProperty(property);
  }
}

/** A NEW object with group `id` set to `hex` (lowercased) or removed when
 *  `hex` is null; `colors` is not mutated. Throws nothing; an invalid `hex`
 *  returns `colors` unchanged (copied). */
export function withGroupColor(colors: GroupColors, id: NavGroupId, hex: string | null): GroupColors {
  const next: GroupColors = { ...colors };
  if (hex === null) {
    delete next[id];
    return next;
  }
  // Invalid colour: return the copy unchanged (never throw, never mutate).
  if (isHexColor(hex)) next[id] = hex.toLowerCase();
  return next;
}
