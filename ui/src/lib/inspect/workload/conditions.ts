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

const POSITIVE = new Set(["Available", "Progressing", "Complete", "Ready", "Initialized", "PodScheduled", "ContainersReady"]);
const NEGATIVE = new Set(["Failed", "ReplicaFailure", "FailureTarget"]);

const TONE_ORDER: Readonly<Record<BadgeTone, number>> = { err: 0, warn: 1, info: 2, muted: 3, ok: 4 };

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

function toneOf(type: string, state: ConditionRow["state"]): BadgeTone {
  if (state === "Unknown") return "muted";
  const yes = state === "Yes";
  if (POSITIVE.has(type)) return yes ? "ok" : "warn";
  if (NEGATIVE.has(type)) return yes ? "err" : "ok";
  return "muted";
}

/** Rows sorted worst tone first (err, warn, info, muted, ok), then by `type`. Entries without a string
 *  `type` are dropped. Never throws. */
export function conditionRowsOf(doc: Record<string, unknown>): ConditionRow[] {
  const status = typeof doc === "object" && doc !== null ? doc.status : null;
  const list = typeof status === "object" && status !== null && !Array.isArray(status) ? (status as Record<string, unknown>).conditions : null;
  if (!Array.isArray(list)) return [];
  const rows: ConditionRow[] = [];
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const c = raw as Record<string, unknown>;
    if (typeof c.type !== "string") continue;
    const state: ConditionRow["state"] = c.status === "True" ? "Yes" : c.status === "False" ? "No" : "Unknown";
    rows.push({
      type: c.type,
      state,
      tone: toneOf(c.type, state),
      reason: str(c.reason),
      message: str(c.message),
      since: str(c.lastTransitionTime),
    });
  }
  return rows.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
}
