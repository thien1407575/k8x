/**
 * CS-26 kind metadata (openspec/changes/cs-26-kind-colors/design.md section
 * "Frozen interfaces"). Pure: no React, no IPC. Signatures frozen by
 * `kindMeta.test.ts`.
 *
 * STUB (planner): returns neutral placeholders so the acceptance tests compile
 * and fail for the right reason. The implementer replaces the bodies.
 */
import type { ActivityKind } from "../shell/activity";

/** Colour slots 1..12 = built-in kind families, 13..16 = custom resources
 *  (hash of the API group), 0 = tool tab (neutral, no resource kind). */
export const KIND_SLOT_COUNT = 16;
/** Max length of a short kind label, ellipsis included. */
export const SHORT_KIND_MAX = 8;

export type KindMeta = {
  /** 0 = tool/neutral, 1..12 built-in family, 13..16 custom resource. */
  slot: number;
  /** CSS custom property of the colour token, e.g. `--color-kind-6`; `--color-kind-tool` for slot 0. */
  colorVar: string;
  /** Short kind label for the tab (kubectl short name or truncated), lowercase, <= SHORT_KIND_MAX chars. */
  short: string;
  /** Full plural title, e.g. `Deployments`. */
  label: string;
};

/** Meta of a resource by gvr key (`v1/pods`, `apps/v1/deployments`, `cert-manager.io/v1/certificates`). */
export function kindMetaOfGvr(gvr: string): KindMeta {
  void gvr;
  return { slot: -1, colorVar: "", short: "", label: "" };
}

/** Neutral meta of a non-resource (tool) tab kind: logs, terminal, yaml, settings, ... */
export function toolKindMeta(kind: ActivityKind): KindMeta {
  void kind;
  return { slot: -1, colorVar: "", short: "", label: "" };
}

/** Truncation rule for kinds without a short-name entry: lowercase; when longer
 *  than `max`, the first `max - 1` chars followed by `…`. */
export function shortenKind(text: string, max: number = SHORT_KIND_MAX): string {
  void text;
  void max;
  return "";
}
