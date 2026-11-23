/**
 * CS-37 (37-3a): copy for the Settings › Clusters source column and the
 * bottom-bar item (ui-ux.md sections 2(a), 2(b), 6). Frozen interface:
 * design.md section 5; tests: sourceText.test.ts.
 */
import type { SafeState } from "./types";

/** "auto: context name token 'prod'", "manual off (name has 'prd')", "not flagged", ... */
export function sourceText(state: SafeState): string {
  const source = state.source;
  switch (source.kind) {
    case "auto":
      return `auto: ${source.matched.source} name token '${source.matched.token}'`;
    case "manualOn":
      return "manual on";
    case "manualOff":
      return source.wouldMatch === null ? "manual off" : `manual off (name has '${source.wouldMatch.token}')`;
    case "notFlagged":
      return "not flagged";
    case "configInvalid":
      return "config invalid: fix settings.json";
  }
}

export type SafeStatusItem = {
  /** Always "Safe cluster · read-only". */
  label: string;
  /** True only when the source is name detection (OQ-37-9). */
  autoTag: boolean;
  ariaLabel: string;
};

/** Bottom-bar item model; `null` when the cluster is not safe (item hidden). */
export function safeStatusItem(state: SafeState): SafeStatusItem | null {
  if (!state.safe) return null;
  const auto = state.source.kind === "auto";
  return {
    label: "Safe cluster · read-only",
    autoTag: auto,
    ariaLabel: auto
      ? "Safe cluster, read-only, detected from the name. Open Settings, Clusters."
      : "Safe cluster, read-only. Open Settings, Clusters.",
  };
}
