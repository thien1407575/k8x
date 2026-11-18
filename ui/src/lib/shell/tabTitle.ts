/**
 * CS-26 two-line tab title model (openspec/changes/cs-26-kind-colors/design.md
 * section "Frozen interfaces", R-26-1/R-26-2). Pure: no React, no IPC. Frozen by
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
  /** CSS custom property of the group colour (`--color-group-<id>`, or
   *  `--color-group-neutral` for tool tabs). A logs tab of a pod uses the
   *  `workloads` group colour (R-26-1). */
  colorVar: string;
};

export function tabTitleParts(activity: Activity): TabTitleParts {
  void activity;
  return { kindShort: "", name: "", colorVar: "" };
}
