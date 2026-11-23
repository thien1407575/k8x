/* eslint-disable @typescript-eslint/no-unused-vars -- CS-37 planner stub; the implementer removes this line. */
/**
 * CS-37 (37-3a): copy for the Settings › Clusters source column and the
 * bottom-bar item (ui-ux.md sections 2(a), 2(b), 6). Frozen interface:
 * design.md section 5. STUB; tests: sourceText.test.ts.
 */
import type { SafeState } from "./types";

/** "auto: context name token 'prod'", "manual off (name has 'prd')", "not flagged", ... */
export function sourceText(_state: SafeState): string {
  throw new Error("cs-37: not implemented");
}

export type SafeStatusItem = {
  /** Always "Safe cluster · read-only". */
  label: string;
  /** True only when the source is name detection (OQ-37-9). */
  autoTag: boolean;
  ariaLabel: string;
};

/** Bottom-bar item model; `null` when the cluster is not safe (item hidden). */
export function safeStatusItem(_state: SafeState): SafeStatusItem | null {
  throw new Error("cs-37: not implemented");
}
