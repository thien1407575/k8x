/**
 * CS-15 acceptance tests — log text helpers
 * (openspec/changes/cs-15-logs-viewer/design.md §TypeScript "text.ts";
 * ui-shell §9.3 untrusted content outside a terminal).
 */
import { describe, expect, it } from "vitest";
import { AT_BOTTOM_SLACK_PX, formatShowing, isAtBottom, sanitizeLogText } from "./text";

const ESC = "\u001b";
const FFFD = "�";

describe("sanitizeLogText", () => {
  it("keeps plain text, unicode and TAB verbatim", () => {
    expect(sanitizeLogText("hello wörld 日本 🚀")).toBe("hello wörld 日本 🚀");
    expect(sanitizeLogText("a\tb")).toBe("a\tb");
    expect(sanitizeLogText("")).toBe("");
  });

  it("removes ANSI CSI colour/cursor sequences", () => {
    expect(sanitizeLogText(`${ESC}[31mERROR${ESC}[0m done`)).toBe("ERROR done");
    expect(sanitizeLogText(`${ESC}[1;32;48;5;196mX${ESC}[2K${ESC}[10A`)).toBe("X");
  });

  it("removes OSC sequences terminated by BEL or ST (hyperlinks, titles, clipboard)", () => {
    expect(sanitizeLogText(`${ESC}]8;;https://evil.example${ESC}\\click${ESC}]8;;${ESC}\\`)).toBe("click");
    expect(sanitizeLogText(`${ESC}]0;title\u0007after`)).toBe("after");
    expect(sanitizeLogText(`${ESC}]52;c;ZXZpbA==\u0007x`)).toBe("x");
  });

  it("removes other 2-byte escapes and 8-bit CSI", () => {
    expect(sanitizeLogText(`a${ESC}cb`)).toBe("ab");
    expect(sanitizeLogText("a\u009b31mb")).toBe("ab");
  });

  it("removes an unterminated CSI/OSC through the end of the string", () => {
    expect(sanitizeLogText(`ok ${ESC}[31`)).toBe("ok ");
    expect(sanitizeLogText(`ok ${ESC}]8;;https://x`)).toBe("ok ");
  });

  it("drops carriage returns", () => {
    expect(sanitizeLogText("progress 10%\rprogress 20%")).toBe("progress 10%progress 20%");
  });

  it("replaces other C0/C1 controls and bidi overrides with U+FFFD", () => {
    expect(sanitizeLogText("a\u0000b\u0008c\u007fd")).toBe(`a${FFFD}b${FFFD}c${FFFD}d`);
    expect(sanitizeLogText("a\nb")).toBe(`a${FFFD}b`);
    expect(sanitizeLogText("x\u0085y")).toBe(`x${FFFD}y`);
    expect(sanitizeLogText("user=‮txt.exe")).toBe(`user=${FFFD}txt.exe`);
    expect(sanitizeLogText("⁦a⁩")).toBe(`${FFFD}a${FFFD}`);
  });

  it("never lets markup-looking text change meaning (it is just text)", () => {
    expect(sanitizeLogText("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
  });

  it("is linear on hostile input (no catastrophic scanning)", () => {
    const hostile = `${ESC}[`.repeat(50_000) + "x";
    const started = performance.now();
    sanitizeLogText(hostile);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("formatShowing (UXR-6: never cut silently)", () => {
  it("counts lines with singular/plural and en-US grouping", () => {
    expect(formatShowing({ count: 0, firstTs: null, dropped: 0 })).toBe("Showing 0 lines");
    expect(formatShowing({ count: 1, firstTs: null, dropped: 0 })).toBe("Showing 1 line");
    expect(formatShowing({ count: 50_000, firstTs: null, dropped: 0 })).toBe("Showing 50,000 lines");
  });

  it("adds the first timestamp and the dropped count when known", () => {
    expect(formatShowing({ count: 3, firstTs: "2026-11-12T09:00:00Z", dropped: 0 })).toBe(
      "Showing 3 lines from 2026-11-12T09:00:00Z",
    );
    expect(formatShowing({ count: 50_000, firstTs: "2026-11-12T09:00:00Z", dropped: 1_234 })).toBe(
      "Showing 50,000 lines from 2026-11-12T09:00:00Z · 1,234 older lines dropped (buffer limit)",
    );
    expect(formatShowing({ count: 2, firstTs: null, dropped: 1 })).toBe(
      "Showing 2 lines · 1 older line dropped (buffer limit)",
    );
  });
});

describe("isAtBottom", () => {
  it("is true within the slack, false above it", () => {
    expect(AT_BOTTOM_SLACK_PX).toBe(4);
    expect(isAtBottom(600, 1000, 400)).toBe(true);
    expect(isAtBottom(597, 1000, 400)).toBe(true);
    expect(isAtBottom(595, 1000, 400)).toBe(false);
    expect(isAtBottom(0, 300, 400)).toBe(true); // content shorter than the viewport
  });
});
