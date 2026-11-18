/**
 * CS-26 kind metadata (openspec/changes/cs-26-kind-colors/design.md section
 * "Frozen interfaces", rulings R-26-1/R-26-2). Pure: no React, no IPC.
 * Signatures frozen by `kindMeta.test.ts`.
 *
 * Colour = the sidebar group of the kind (7 groups, `navGroupOf` in
 * `tree.ts` - never a second copy of the table); the short label is per kind.
 *
 * STUB (planner): returns neutral placeholders so the acceptance tests compile
 * and fail for the right reason. The implementer replaces the bodies (26-1).
 */
import type { ActivityKind } from "../shell/activity";
import type { NavGroupId } from "./tree";

/** Max length of a short kind label, ellipsis included. */
export const SHORT_KIND_MAX = 8;
/** Neutral colour token: tool tabs and kinds outside every sidebar group. */
export const NEUTRAL_COLOR_VAR = "--color-group-neutral";

export type GroupColorVar = `--color-group-${NavGroupId}`;

export type KindMeta = {
  /** Sidebar group (= colour), `null` = neutral (tool tab / unknown kind). */
  group: NavGroupId | null;
  /** `--color-group-<group>`, or `NEUTRAL_COLOR_VAR` when `group` is null. */
  colorVar: GroupColorVar | typeof NEUTRAL_COLOR_VAR;
  /** Short kind label for the tab (kubectl short name or truncated), lowercase, <= SHORT_KIND_MAX chars. */
  short: string;
  /** Full plural title, e.g. `Deployments`. */
  label: string;
};

/** CSS custom property of a group colour. */
export function groupColorVar(group: NavGroupId): GroupColorVar {
  void group;
  return "--color-group-cluster";
}

/** Meta of a resource by gvr key (`v1/pods`, `apps/v1/deployments`, `cert-manager.io/v1/certificates`). */
export function kindMetaOfGvr(gvr: string): KindMeta {
  void gvr;
  return { group: null, colorVar: NEUTRAL_COLOR_VAR, short: "", label: "" };
}

/** Neutral meta of a non-resource (tool) tab kind: logs, terminal, yaml, settings, ... */
export function toolKindMeta(kind: ActivityKind): KindMeta {
  void kind;
  return { group: null, colorVar: NEUTRAL_COLOR_VAR, short: "", label: "" };
}

/** Truncation rule for kinds without a short-name entry: lowercase; when longer
 *  than `max`, the first `max - 1` chars followed by `…`. */
export function shortenKind(text: string, max: number = SHORT_KIND_MAX): string {
  void text;
  void max;
  return "";
}
