/**
 * CS-47 — rendered conditions (FROZEN interface, design.md §3). Slice 47-1 replaces the body only.
 * `status.conditions` becomes a table row per condition with a polarity-aware tone, never `Type=True`.
 */
import type { BadgeTone } from "../inspectorModel";

export type ConditionRow = {
  type: string;
  /** "Yes" | "No" | "Unknown" — the tone, not the word, carries good/bad. */
  state: "Yes" | "No" | "Unknown";
  tone: BadgeTone;
  reason: string | null;
  message: string | null;
  /** `lastTransitionTime` verbatim (RFC 3339) or null. */
  since: string | null;
};

/** Rows sorted worst tone first (err, warn, info, muted, ok), then by `type`. Entries without a string
 *  `type` are dropped. Never throws. */
export function conditionRowsOf(_doc: Record<string, unknown>): ConditionRow[] {
  throw new Error("not implemented (CS-47 slice 47-1)");
}
