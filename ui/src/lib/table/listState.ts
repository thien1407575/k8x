/**
 * CS-35 S1 (35-1): one state model for every list (P4, P5, P15). Frozen interface: design.md section 1.
 * Tests: listState.test.ts.
 */
import { forbiddenListCopy } from "../ipcErrorCopy";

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

const MAX_COPY = 200;

function cut(text: string): string {
  return text.length <= MAX_COPY ? text : `${text.slice(0, MAX_COPY - 1)}…`;
}

/** Precedence: loading (no rows yet) > forbidden (error looks like 403/Forbidden) > error > empty > filteredEmpty > ready. */
export function deriveListState(i: ListStateInput): ListState {
  if (i.loading && i.rowCount === 0) return { kind: "loading" };
  if (i.error !== null) {
    if (/forbidden|\b403\b/i.test(i.error)) return { kind: "forbidden", what: i.kindLabel };
    return { kind: "error", message: cut(i.error) };
  }
  if (i.rowCount === 0) return { kind: "empty" };
  if (i.visibleCount === 0) return { kind: "filteredEmpty", filter: i.filter };
  return { kind: "ready" };
}

/** One-line human copy for a non-ready state (ui-ux section 8); never contains "[object", stack traces, or more than 200 chars. */
export function listStateMessage(s: ListState): string {
  switch (s.kind) {
    case "loading":
      return "Loading…";
    case "empty":
      return "Nothing to show here yet.";
    case "filteredEmpty":
      return cut(s.filter === "" ? "No items match this filter." : `No items match the filter "${s.filter}".`);
    case "forbidden":
      return cut(forbiddenListCopy(s.what));
    case "error":
      return cut(s.message);
    case "ready":
      return "";
  }
}
