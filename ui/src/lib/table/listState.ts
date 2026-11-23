/**
 * CS-35 S1 (35-1): one state model for every list (P4, P5, P15). Frozen interface: design.md section 1.
 * STUB; tests: listState.test.ts.
 */
export type ListState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "filteredEmpty"; filter: string }
  | { kind: "forbidden"; what: string }
  | { kind: "error"; message: string }
  | { kind: "ready" };

export type ListStateInput = {
  loading: boolean;
  /** Raw error text from the IPC layer (data, never echoed verbatim beyond a 200-char cut). */
  error: string | null;
  rowCount: number;
  visibleCount: number;
  filter: string;
  kindLabel: string;
};

/** Precedence: loading (no rows yet) > forbidden (error looks like 403/Forbidden) > error > empty > filteredEmpty > ready. */
export function deriveListState(_i: ListStateInput): ListState {
  throw new Error("cs-35: not implemented");
}

/** One-line human copy for a non-ready state (ui-ux section 8); never contains "[object", stack traces, or more than 200 chars. */
export function listStateMessage(_s: ListState): string {
  throw new Error("cs-35: not implemented");
}
