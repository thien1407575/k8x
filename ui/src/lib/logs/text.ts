/**
 * Log text helpers (CS-15 — openspec/changes/cs-15-logs-viewer/design.md
 * §TypeScript "text.ts", ui-shell §9.3). Pure module: no React, no IPC.
 *
 * Log content is untrusted DATA rendered OUTSIDE a terminal, so control
 * sequences are neutralised before display/search (never `innerHTML`):
 * - ANSI escape sequences are REMOVED: CSI (`ESC [` … final byte 0x40–0x7E),
 *   OSC (`ESC ]` … BEL or `ESC \`), other 2-byte `ESC x`, 8-bit CSI (U+009B …
 *   final byte); an unterminated CSI/OSC is removed through end of string;
 * - `\r` is removed (progress-bar redraws);
 * - every other C0 control except TAB (U+0000–U+0008, U+000A–U+001F, U+007F),
 *   C1 control (U+0080–U+009F) and bidi control (U+202A–U+202E,
 *   U+2066–U+2069) is REPLACED by U+FFFD (visible, inert);
 * - TAB and all other characters are kept verbatim.
 */

/** Pixels of slack for "scrolled to the bottom" (follow resumes). */
export const AT_BOTTOM_SLACK_PX = 4;

/** Neutralise control/escape/bidi sequences (see module docs). */
export function sanitizeLogText(raw: string): string {
  // STUB (cs-15 [red]).
  return raw;
}

/**
 * Status-line text (UXR-6: never cut silently):
 * `Showing <count> line(s)` + ` from <firstTs>` (when known) +
 * ` · <dropped> older line(s) dropped (buffer limit)` (when > 0).
 * Numbers use en-US grouping (`50,000`).
 */
export function formatShowing(info: { count: number; firstTs: string | null; dropped: number }): string {
  // STUB (cs-15 [red]).
  void info;
  return "";
}

/** True when the viewport bottom is within {@link AT_BOTTOM_SLACK_PX} of the end. */
export function isAtBottom(scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  // STUB (cs-15 [red]).
  void scrollTop;
  void scrollHeight;
  void clientHeight;
  return false;
}
