/**
 * CS-10a acceptance — `terminalFocus` fact (design.md §4.1).
 * Planner-owned — READ-ONLY for implementers.
 */
import { afterEach, describe, expect, it } from "vitest";
import { terminalFocusOf } from "./focus";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("terminalFocusOf", () => {
  it("true for xterm's helper textarea and any node inside .terminal-view", () => {
    document.body.innerHTML =
      '<section class="terminal-view"><div class="xterm"><textarea class="xterm-helper-textarea"></textarea><span>t</span></div></section>';
    expect(terminalFocusOf(document.querySelector("textarea"))).toBe(true);
    expect(terminalFocusOf(document.querySelector(".terminal-view"))).toBe(true);
    const text = document.querySelector("span")?.firstChild ?? null;
    expect(text).not.toBeNull();
    expect(terminalFocusOf(text)).toBe(true);
  });

  it("false outside a terminal, for null, window, document and look-alike classes", () => {
    document.body.innerHTML =
      '<input id="i" /><div class="terminal-view-like"><button id="b"></button></div><div class="pods-grid"></div>';
    expect(terminalFocusOf(document.getElementById("i"))).toBe(false);
    expect(terminalFocusOf(document.getElementById("b"))).toBe(false);
    expect(terminalFocusOf(document.querySelector(".pods-grid"))).toBe(false);
    expect(terminalFocusOf(null)).toBe(false);
    expect(terminalFocusOf(window)).toBe(false);
    expect(terminalFocusOf(document)).toBe(false);
  });
});
