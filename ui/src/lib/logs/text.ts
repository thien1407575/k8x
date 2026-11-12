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

/** C0 (except TAB/CR), DEL, C1 and bidi controls → U+FFFD. */
function isReplacedControl(code: number): boolean {
  return (
    code <= 0x08 ||
    (code >= 0x0a && code <= 0x1f) ||
    code === 0x7f ||
    (code >= 0x80 && code <= 0x9f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/** Neutralise control/escape/bidi sequences (see module docs). Linear scan. */
export function sanitizeLogText(raw: string): string {
  const n = raw.length;
  let out = "";
  let plainStart = 0;
  let i = 0;
  while (i < n) {
    const code = raw.charCodeAt(i);
    if (code === 0x1b) {
      // ESC: CSI, OSC or a 2-byte escape — all removed.
      if (i - plainStart > 0) out += raw.slice(plainStart, i);
      const next = i + 1 < n ? raw.charCodeAt(i + 1) : -1;
      if (next === 0x5b) {
        // CSI: through the first final byte 0x40–0x7E (or end of string).
        i += 2;
        while (i < n) {
          const c = raw.charCodeAt(i);
          i += 1;
          if (c >= 0x40 && c <= 0x7e) break;
        }
      } else if (next === 0x5d) {
        // OSC: through BEL or ST (ESC \), or end of string.
        i += 2;
        while (i < n) {
          const c = raw.charCodeAt(i);
          if (c === 0x07) {
            i += 1;
            break;
          }
          if (c === 0x1b && i + 1 < n && raw.charCodeAt(i + 1) === 0x5c) {
            i += 2;
            break;
          }
          i += 1;
        }
      } else {
        // Other 2-byte escape (a trailing lone ESC is dropped too).
        i += next === -1 ? 1 : 2;
      }
      plainStart = i;
      continue;
    }
    if (code === 0x9b) {
      // 8-bit CSI: same final-byte rule as ESC [.
      if (i - plainStart > 0) out += raw.slice(plainStart, i);
      i += 1;
      while (i < n) {
        const c = raw.charCodeAt(i);
        i += 1;
        if (c >= 0x40 && c <= 0x7e) break;
      }
      plainStart = i;
      continue;
    }
    if (code === 0x0d) {
      // CR: progress-bar redraws — removed, not replaced.
      if (i - plainStart > 0) out += raw.slice(plainStart, i);
      i += 1;
      plainStart = i;
      continue;
    }
    if (isReplacedControl(code)) {
      if (i - plainStart > 0) out += raw.slice(plainStart, i);
      out += "\ufffd";
      i += 1;
      plainStart = i;
      continue;
    }
    i += 1;
  }
  if (n - plainStart > 0) out += raw.slice(plainStart);
  return out;
}

/** en-US grouping (`50,000`) — UXR-6 status line. */
const NUMBER_FMT = new Intl.NumberFormat("en-US");

/**
 * Status-line text (UXR-6: never cut silently):
 * `Showing <count> line(s)` + ` from <firstTs>` (when known) +
 * ` · <dropped> older line(s) dropped (buffer limit)` (when > 0).
 * Numbers use en-US grouping (`50,000`).
 */
export function formatShowing(info: { count: number; firstTs: string | null; dropped: number }): string {
  let text = `Showing ${NUMBER_FMT.format(info.count)} ${info.count === 1 ? "line" : "lines"}`;
  if (info.firstTs !== null) text += ` from ${info.firstTs}`;
  if (info.dropped > 0) {
    text += ` · ${NUMBER_FMT.format(info.dropped)} older ${info.dropped === 1 ? "line" : "lines"} dropped (buffer limit)`;
  }
  return text;
}

/** True when the viewport bottom is within {@link AT_BOTTOM_SLACK_PX} of the end. */
export function isAtBottom(scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight - (scrollTop + clientHeight) <= AT_BOTTOM_SLACK_PX;
}
