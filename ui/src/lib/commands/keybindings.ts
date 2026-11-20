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
import { whenMatches, type WhenContext } from "./when";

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
  // CS-23-4 (OQ-4): Ctrl+Shift+N opens a new window (global; readline passthrough in a terminal).
  { key: "mod+shift+n", command: "workbench.newWindow", when: "!terminalFocus", handledBy: "global" },
  // CS-23-4 (OQ-23-4-1): switchNamespace moved off mod+shift+n; mod+alt+* is forbidden (AltGr).
  { key: "mod+shift+o", command: "workbench.switchNamespace", when: "!terminalFocus", handledBy: "global" },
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
  { key: "mod+shift+m", command: "workbench.focusMain", when: "terminalFocus", handledBy: "global" },
  // CS-07 (design §4.4): Settings overlay — ui-shell §6.3 `settings.open`.
  { key: "mod+,", command: "workbench.openSettings", when: "", handledBy: "global" },
  // CS-21-1 (ruling A): Ctrl+B is readline backward-char / tmux prefix inside
  // a terminal ⇒ locked out while terminalFocus (same pattern as mod+p).
  { key: "mod+b", command: "workbench.toggleSideBar", when: "!terminalFocus", handledBy: "global" },
  // CS-26-5 (OQ-26-14): Ctrl/Cmd+` opens a NEW terminal. The key's when-clause
  // mirrors the command's `clusterConnected` so the chord stays unhandled
  // (no preventDefault) before a cluster is connected.
  { key: "mod+`", command: "workbench.newTerminal", when: "clusterConnected", handledBy: "global" },
  { key: "/", command: "table.filter", when: "tableFocus", handledBy: "view" },
  { key: "escape", command: "table.filter.clear", when: "tableFocus", handledBy: "view" },
  { key: "r", command: "workbench.refresh", when: "tableFocus", handledBy: "view" },
  { key: "enter", command: "resource.openInspector", when: "tableFocus", handledBy: "view" },
  { key: "d", command: "resource.describe", when: "tableFocus", handledBy: "view" },
  { key: "l", command: "resource.logs", when: "tableFocus", handledBy: "view" },
  { key: "s", command: "resource.shell", when: "tableFocus", handledBy: "view" },
  { key: "shift+f", command: "resource.portForward", when: "tableFocus", handledBy: "view" },
  { key: "y", command: "resource.editYaml", when: "tableFocus", handledBy: "view" },
  // CS-30 30-3 (ui-ux §5): `:` opens the CLI bar outside typing surfaces;
  // inside a terminal `:` goes to the shell (ui-shell passthrough rule).
  {
    key: ":",
    command: "workbench.openCliBar",
    when: "!inputFocus && !terminalFocus && !editorFocus",
    handledBy: "global",
  },
  // CS-30 30-3 (Q18): mod+shift+h focuses the last chip while a terminal has
  // focus (mod+shift+o stays switchNamespace outside the terminal).
  { key: "mod+shift+h", command: "terminal.focusLastChip", when: "terminalFocus", handledBy: "global" },
];

/** Keyboard event fields the resolver reads (DOM `KeyboardEvent` fits). */
export type KeyInput = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/**
 * Normalize an event to a chord. Pure modifier keys (`Control`, `Shift`,
 * `Alt`, `Meta`, `AltGraph`), `Dead`, `Unidentified`, `Process` and empty
 * keys → `null`.
 */
export function chordOf(event: KeyInput): KeyChord | null {
  const key = event.key;
  if (key === "" || key === "Dead" || key === "Unidentified" || key === "Process") return null;
  if (key === "Control" || key === "Shift" || key === "Alt" || key === "Meta" || key === "AltGraph") {
    return null;
  }
  const normalized = key === " " ? "space" : key.toLowerCase();
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push("mod");
  if (event.altKey) parts.push("alt");
  // A single printable non-letter character already implies Shift ("?" for
  // Shift+/); letters and named keys keep it ("mod+shift+y", "shift+enter").
  const shiftImpliedByChar = key.length === 1 && !/[A-Za-z]/.test(key);
  if (event.shiftKey && !shiftImpliedByChar) parts.push("shift");
  parts.push(normalized);
  return parts.join("+");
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
  // LAST match wins — user bindings are appended after the defaults.
  for (let i = bindings.length - 1; i >= 0; i -= 1) {
    const binding = bindings[i];
    if (binding.handledBy === "global" && binding.key === chord && whenMatches(binding.when, ctx)) {
      return binding;
    }
  }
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
  const parts = chord.split("+");
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1).map((m) => {
    if (m === "mod") return isMac ? "Cmd" : "Ctrl";
    if (m === "alt") return isMac ? "Option" : "Alt";
    if (m === "shift") return "Shift";
    return m;
  });
  let label: string;
  if (key.length === 1) {
    label = /[a-z]/.test(key) ? key.toUpperCase() : key;
  } else if (key === "arrowleft") {
    label = "←";
  } else if (key === "arrowright") {
    label = "→";
  } else if (key === "arrowup") {
    label = "↑";
  } else if (key === "arrowdown") {
    label = "↓";
  } else if (key === "escape") {
    label = "Esc";
  } else if (key === "enter") {
    label = "Enter";
  } else if (key === "space") {
    label = "Space";
  } else {
    label = key.charAt(0).toUpperCase() + key.slice(1);
  }
  return [...mods, label].join("+");
}

/** First binding of `command` (any `handledBy`) formatted, or `null`. */
export function keybindingLabel(
  bindings: readonly Keybinding[],
  command: CommandId,
  isMac: boolean,
): string | null {
  const binding = bindings.find((b) => b.command === command);
  if (binding === undefined) return null;
  return formatChord(binding.key, isMac);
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
  if (target === null || !(target instanceof Element)) {
    return { inputFocus: false, tableFocus: false };
  }
  const tag = target.tagName;
  const inputFocus =
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    (target as HTMLElement).isContentEditable === true;
  const tableFocus = !inputFocus && target.closest(".pods-grid,.pods-view") !== null;
  return { inputFocus, tableFocus };
}
