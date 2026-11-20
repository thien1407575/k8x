/**
 * CS-30 30-3 — the chip button rendered INTO an xterm decoration element
 * (design.md §4/§8; ui-ux.md §4/§5). The decoration element is owned by
 * xterm (`IDecoration.onRender`); React only portals a plain button into it.
 *
 * Untrusted text (§7): the intent label is rendered as React TEXT only, with
 * C0/C1 control characters stripped from the accessible name — never HTML.
 * Click/Enter/Space navigate (`onNavigate`); Esc returns focus to the
 * terminal (Q23). Nothing here ever writes to the PTY or to xterm.
 */
import { memo } from "react";
import { createPortal } from "react-dom";
import type { ChipTarget, TerminalChip } from "../../lib/terminal/detect";

export type ChipDecorationProps = {
  chip: TerminalChip;
  /** The detected intent's label — untrusted; shown as text, never HTML. */
  intentLabel: string;
  /** The xterm decoration element to portal into (from `onRender`). */
  container: HTMLElement;
  onNavigate?: (target: ChipTarget) => void;
  /** Esc on the chip → `term.focus()` (Q23). */
  onEscape: () => void;
  /** Register the button node so `focusChipToken` can focus the last chip. */
  registerButton: (id: number, el: HTMLButtonElement | null) => void;
};

/** Strip C0 (0–31), DEL (127) and C1 (128–159) control characters. */
function stripControlChars(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 31) continue;
    if (code >= 127 && code <= 159) continue;
    out += ch;
  }
  return out;
}

/**
 * Memoized: TerminalView re-renders on every terminal `detect` event, but a
 * chip's props (chip, intentLabel, container) are stable refs — without memo
 * every chip portal would re-render on each keystroke (O(n²) for many chips).
 */
export const ChipDecoration = memo(function ChipDecoration({
  chip,
  intentLabel,
  container,
  onNavigate,
  onEscape,
  registerButton,
}: ChipDecorationProps) {
  return createPortal(
    <button
      type="button"
      className="terminal-chip rounded border border-border bg-panel px-2 text-xs text-muted hover:text-fg"
      aria-label={`${chip.label}: ${stripControlChars(intentLabel)}`}
      ref={(el) => {
        registerButton(chip.id, el);
      }}
      onClick={() => onNavigate?.(chip.target)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onEscape();
        }
      }}
    >
      {chip.label}
    </button>,
    container,
  );
});

export default ChipDecoration;
