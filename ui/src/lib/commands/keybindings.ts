/**
 * Keybindings (CS-16a, ui-shell §6.3 + §13.9/§13.11).
 *
 * Chord notation (normalized, lowercase, modifiers in this order):
 *   [mod+][alt+][shift+]<key>
 * `mod` = Ctrl OR Cmd (either `ctrlKey` or `metaKey`; same as the CS-18a
 * listener — macOS Cmd and Win/Linux Ctrl share one table). `<key>` =
 * `event.key` lowercased (`arrowleft`, `escape`, `enter`, `space` for " ").
 * For a single printable NON-letter character (`?`, `/`, `:`, `[`…) the
 * Shift state is implied by the character and is NOT part of the chord
 * (`Shift+/` arrives as `?` ⇒ chord `"?"`). Letters keep `shift+`
 * (`Ctrl+Shift+Y` arrives as key `"Y"` ⇒ `"mod+shift+y"`).
 *
 * `handledBy: "global"` = resolved by the App's single window listener and
 * dispatched with source `keyboard`; `"view"` = the view's own handler owns
 * the key (pods grid `/`, `r`, row keys — CS-06/08a), listed here so the
 * cheat-sheet (`?`) and palette show the binding; never resolved globally.
 * Frozen contract: openspec/changes/cs-16a-palette-registry/design.md.
 */
import type { CommandId } from "./registry";
import type { CommandArgs } from "./schema";
import type { WhenContext } from "./when";

export type KeyChord = string;

export type Keybinding = {
  key: KeyChord;
  command: CommandId;
  /** Fixed args passed on dispatch (validated like any other args). */
  args?: CommandArgs;
  /** Extra when-clause for the KEY (the command's own `when` also applies). */
  when: string;
  handledBy: "global" | "view";
};

/** Frozen P1 defaults (rebindable later via `keybindings.json` — CS-07). */
export const DEFAULT_KEYBINDINGS: readonly Keybinding[] = [
  { key: "mod+shift+p", command: "workbench.showPalette", args: { text: ">" }, when: "", handledBy: "global" },
  { key: "mod+p", command: "workbench.quickOpen", when: "!terminalFocus", handledBy: "global" },
  { key: "mod+shift+k", command: "workbench.switchContext", when: "!terminalFocus", handledBy: "global" },
  { key: "mod+shift+n", command: "workbench.switchNamespace", when: "!terminalFocus", handledBy: "global" },
  {
    key: "?",
    command: "workbench.showKeybindings",
    when: "!inputFocus && !terminalFocus && !editorFocus && !paletteOpen",
    handledBy: "global",
  },
  { key: "alt+arrowleft", command: "workbench.navigateBack", when: "!(isMac && inputFocus)", handledBy: "global" },
  { key: "alt+arrowright", command: "workbench.navigateForward", when: "!(isMac && inputFocus)", handledBy: "global" },
  { key: "mod+j", command: "workbench.togglePanel", when: "", handledBy: "global" },
  { key: "mod+shift+y", command: "workbench.toggleAuxBar", when: "", handledBy: "global" },
  { key: "/", command: "table.filter", when: "tableFocus", handledBy: "view" },
  { key: "escape", command: "table.filter.clear", when: "tableFocus", handledBy: "view" },
  { key: "r", command: "workbench.refresh", when: "tableFocus", handledBy: "view" },
  { key: "enter", command: "resource.openInspector", when: "tableFocus", handledBy: "view" },
  { key: "d", command: "resource.describe", when: "tableFocus", handledBy: "view" },
  { key: "l", command: "resource.logs", when: "tableFocus", handledBy: "view" },
];

/** Keyboard event fields the resolver reads (DOM `KeyboardEvent` fits). */
export type KeyInput = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/**
 * Normalize an event to a chord. Pure modifier keys (`Control`, `Shift`,
 * `Alt`, `Meta`, `AltGraph`), `Dead`, `Unidentified`, `Process` and empty
 * keys → `null`.
 */
export function chordOf(event: KeyInput): KeyChord | null {
  void event;
  return null;
}

/**
 * The binding a GLOBAL listener should run: among `handledBy: "global"`
 * entries with `key === chord` whose `when` matches `ctx`, the LAST one in
 * `bindings` order (later entries override — user bindings get appended).
 * The command's own `when` is checked by `dispatch`, not here.
 */
export function resolveKeybinding(
  bindings: readonly Keybinding[],
  chord: KeyChord,
  ctx: WhenContext,
): Keybinding | null {
  void bindings;
  void chord;
  void ctx;
  return null;
}

/**
 * Display text: `mod` → `Ctrl` (Win/Linux) / `Cmd` (macOS); `alt` → `Alt` /
 * `Option`; `shift` → `Shift`; joined with `+`. Key: single char →
 * uppercase letter / char as-is; `arrowleft|right|up|down` → `←→↑↓`;
 * `escape` → `Esc`; `enter` → `Enter`; `space` → `Space`; other names →
 * first letter uppercased. Examples: `mod+shift+p` → `Ctrl+Shift+P` /
 * `Cmd+Shift+P`; `alt+arrowleft` → `Alt+←` / `Option+←`; `?` → `?`.
 */
export function formatChord(chord: KeyChord, isMac: boolean): string {
  void chord;
  void isMac;
  return "";
}

/** First binding of `command` (any `handledBy`) formatted, or `null`. */
export function keybindingLabel(
  bindings: readonly Keybinding[],
  command: CommandId,
  isMac: boolean,
): string | null {
  void bindings;
  void command;
  void isMac;
  return null;
}

/** DOM focus facts for the when-context, read at keydown time. */
export type FocusFacts = { inputFocus: boolean; tableFocus: boolean };

/**
 * `inputFocus` = target is an `INPUT`, `TEXTAREA`, `SELECT` or
 * contentEditable element. `tableFocus` = NOT `inputFocus` and the target
 * is (or is inside) an element with class `pods-grid` or `pods-view`
 * (semantic markers — never a test attribute). Non-elements → both false.
 */
export function focusFacts(target: EventTarget | null): FocusFacts {
  void target;
  return { inputFocus: false, tableFocus: false };
}
