/**
 * Command palette overlay (CS-16a, ui-shell §5.1/§6.3/§9/§10).
 *
 * DOM contract (tests: CommandPalette.test.tsx, App.palette.test.tsx):
 * - root `role="dialog"` `aria-modal="true"` `aria-label="Command palette"`
 *   `data-testid="command-palette"`; a backdrop `data-testid="palette-backdrop"`
 *   (click → `onClose`).
 * - input `data-testid="palette-input"` `role="combobox"`
 *   `aria-label="Command palette input"` `aria-expanded="true"`
 *   `aria-controls=<listbox id>` `aria-autocomplete="list"`
 *   `aria-activedescendant=<active option id>`; focused on mount; starts
 *   with `initialText` (caret at the end).
 * - list `role="listbox"` `data-testid="palette-list"`; one
 *   `role="option"` `data-testid="palette-item"` `data-key=<item.key>` per
 *   `paletteItems(...)` item; `aria-selected` on the active one; inert items
 *   (no `request`, no `fill`) carry `aria-disabled="true"` and are never
 *   active. Children: label (`palette-item-label`), detail
 *   (`palette-item-detail`, only when non-empty), keybinding `<kbd>`
 *   (`palette-item-keys`, only when non-null). TEXT ONLY — names are
 *   untrusted cluster data (§9).
 * - hint line `data-testid="palette-hint"`: `> commands · : jump · Esc close`.
 * - Active item = first actionable item; it resets to the first actionable
 *   item whenever the item list changes. ArrowDown/ArrowUp move among
 *   actionable items (wrapping); Home/End stay in the input (native).
 * - Enter / click on the active item: `request` → `onClose()` then
 *   `onRun(request)`; `fill` → input text = fill (stay open, keep focus);
 *   inert → nothing. Enter on an empty list → nothing.
 * - Escape → `onClose()` (`preventDefault`). Tab / Shift+Tab are swallowed
 *   (focus stays in the input — modal).
 * - Every key the palette consumes (Enter, Escape, ArrowUp, ArrowDown, Tab)
 *   also calls `stopPropagation` — the App's window listener never sees it.
 *   Other keys propagate (global chords like Ctrl+Shift+N keep working).
 * - Loaders: whenever `paletteNeeds(text)` asks for namespaces / kinds and
 *   that state is `idle`, set `loading` and call the loader ONCE per mount;
 *   resolve → `ok`; reject → `error` with reason = `err.reason` when `err`
 *   is an object with a string `reason` (IpcError k8s), else
 *   `request failed`; reason cut to 120 chars. Results arriving after
 *   unmount are ignored.
 */
import type { KindIndex } from "../../lib/discovery/kinds";
import type { Keybinding } from "../../lib/commands/keybindings";
import type { PaletteRequest } from "../../lib/commands/palette";
import type { CommandDescriptor, CommandId } from "../../lib/commands/registry";

export type CommandPaletteProps = {
  initialText: string;
  commands: readonly CommandDescriptor[];
  isEnabled: (id: CommandId) => boolean;
  keybindings: readonly Keybinding[];
  isMac: boolean;
  contexts: readonly string[];
  currentContext: string | null;
  currentNamespace: string | null;
  loadNamespaces: () => Promise<{ names: string[]; truncated: boolean }>;
  loadKinds: () => Promise<KindIndex>;
  onRun: (request: PaletteRequest) => void;
  onClose: () => void;
};

export default function CommandPalette(props: CommandPaletteProps) {
  void props;
  return null;
}
