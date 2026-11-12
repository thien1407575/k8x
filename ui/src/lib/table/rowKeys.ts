/**
 * Row letter keys + row navigation keys (CS-08a — UXR-5, ui-shell §6.3
 * "Quy tắc phím 1 chữ trên dòng"; frozen in
 * openspec/changes/cs-08a-row-keys-describe/design.md §TypeScript).
 * Pure module: no React, no IPC.
 *
 * `rowActionForKey` (only meaningful while the table grid has focus and a
 * row is selected — the caller enforces that):
 * - any of Ctrl / Meta / Alt held → `null` (never steal shortcuts);
 * - `Enter` (no Shift) → `"inspect"`;
 * - `d` → `"describe"`, `l` → `"logs"`, `s` → `"shell"`, `y` → `"yaml"`
 *   (exact lowercase key, Shift NOT held);
 * - `F` with Shift held (`key === "F"`) → `"portForward"`; plain `f` → `null`;
 * - everything else → `null` — in particular `g` (chord prefix), `/` and `r`
 *   (view keys), `Delete`/`Backspace` (destructive actions never get a
 *   direct key — D5), uppercase letters other than `Shift+F`.
 *
 * `rowMoveForKey`: Ctrl/Meta/Alt held → `null`; `ArrowUp` → `"up"`,
 * `ArrowDown` → `"down"`, `PageUp` → `"pageUp"`, `PageDown` → `"pageDown"`,
 * `Home` → `"home"`, `End` → `"end"`; else `null` (Shift is ignored).
 *
 * `notAvailableHint(action)` = `` `${ROW_ACTION_LABELS[action]} (${ROW_ACTION_KEYS[action]}) is not available yet` ``
 * — e.g. `Shell (s) is not available yet`, `Port forward (Shift+F) is not available yet`.
 */

export type RowAction = "inspect" | "describe" | "logs" | "shell" | "yaml" | "portForward";

export type RowMove = "up" | "down" | "pageUp" | "pageDown" | "home" | "end";

/** Order = cheat-sheet order (ui-shell §6.3). */
export const ROW_ACTIONS: readonly RowAction[] = ["inspect", "describe", "logs", "shell", "yaml", "portForward"];

export const ROW_ACTION_LABELS: Readonly<Record<RowAction, string>> = {
  inspect: "Inspector",
  describe: "Describe",
  logs: "Logs",
  shell: "Shell",
  yaml: "YAML",
  portForward: "Port forward",
};

export const ROW_ACTION_KEYS: Readonly<Record<RowAction, string>> = {
  inspect: "Enter",
  describe: "d",
  logs: "l",
  shell: "s",
  yaml: "y",
  portForward: "Shift+F",
};

/** The subset of `KeyboardEvent` this module reads. */
export type KeyLike = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
};

export function rowActionForKey(event: KeyLike): RowAction | null {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void event;
  return null;
}

export function rowMoveForKey(event: KeyLike): RowMove | null {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void event;
  return null;
}

export function notAvailableHint(action: RowAction): string {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void action;
  return "";
}
