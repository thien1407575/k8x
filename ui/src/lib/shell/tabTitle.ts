/**
 * CS-26 two-line tab title model (openspec/changes/cs-26-kind-colors/design.md
 * section "Frozen interfaces"). Pure: no React, no IPC. Frozen by
 * `tabTitle.test.ts`. `activityTitle` (the single-line title used for `title`
 * and aria-labels) is NOT changed.
 *
 * STUB (planner): the implementer replaces the body.
 */
import type { Activity } from "./activity";

export type TabTitleParts = {
  /** Small upper line: short kind (`deploy`, `svc`, `logs`, `term`, `app`). */
  kindShort: string;
  /** Main line: the resource name, or namespace for list tabs; full text, CSS truncates. */
  name: string;
  /** CSS custom property of the kind colour (`--color-kind-N` or `--color-kind-tool`). */
  colorVar: string;
};

export function tabTitleParts(activity: Activity): TabTitleParts {
  void activity;
  return { kindShort: "", name: "", colorVar: "" };
}
