/**
 * CS-51 (51-2) implementer-owned tests (tasks.md 2.5): theme-independent card
 * structure, reopen after a generic failure, a window that turns safe while a
 * shell runs (CS-37 notice, no regression) and outside-click popover close.
 * The planner-owned acceptance file is TerminalView.cs51.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Activity } from "../../lib/shell/activity";
import type { OpenTerminalArgs, TerminalEvent, TerminalPin } from "../../lib/terminal/ipc";

type FakeSession = { args: OpenTerminalArgs; onEvent: (e: TerminalEvent) => void };

const fake = vi.hoisted(() => ({
  sessions: [] as unknown[],
  openError: null as unknown,
  openCalls: 0,
}));

vi.mock("@xterm/xterm", () => {
  class Terminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown> = {}) {
      this.options = options;
    }
    open() {}
    write(_data: string, cb?: () => void) {
      cb?.();
    }
    onData() {
      return { dispose: () => undefined };
    }
    onResize() {
      return { dispose: () => undefined };
    }
    loadAddon(addon: { activate?: (t: unknown) => void }) {
      addon.activate?.(this);
    }
    focus() {}
    resize() {}
    dispose() {}
  }
  return { Terminal };
});

vi.mock("@xterm/addon-fit", () => {
  class FitAddon {
    activate() {}
    fit() {}
    dispose() {}
  }
  return { FitAddon };
});

vi.mock("../../lib/terminal/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/terminal/ipc")>();
  return {
    ...actual,
    openTerminal: async (args: OpenTerminalArgs, onEvent: (e: TerminalEvent) => void) => {
      fake.openCalls += 1;
      if (fake.openError !== null) throw fake.openError;
      fake.sessions.push({ args, onEvent } satisfies FakeSession);
      return {
        sessionId: `t-${fake.sessions.length}`,
        pin: { state: "applied" } as TerminalPin,
        write: async () => undefined,
        resize: async () => undefined,
        ack: async () => undefined,
        close: async () => undefined,
      };
    },
  };
});

import { TerminalView } from "./TerminalView";
import { TERMINAL_NEEDS_DESKTOP } from "../../lib/terminal/ipc";

const sessions = () => fake.sessions as FakeSession[];

const ACT: Activity = {
  id: "a-9",
  kind: "terminal",
  clusterId: "kind-k8x-test",
  namespace: "checkout",
  target: "",
  zone: "bottom",
  pinned: false,
  sessionId: null,
};

beforeEach(() => {
  fake.sessions.length = 0;
  fake.openError = null;
  fake.openCalls = 0;
});

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
});

describe("2.5 implementer-owned", () => {
  it("(a) the card structure does not depend on the theme attribute", async () => {
    fake.openError = new Error(TERMINAL_NEEDS_DESKTOP);
    const shapes: string[] = [];
    for (const theme of ["light", "dark"]) {
      document.documentElement.setAttribute("data-theme", theme);
      const { unmount } = render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
      const card = await screen.findByTestId("terminal-unavailable");
      shapes.push(card.outerHTML);
      expect(screen.getByTestId("terminal-host").hasAttribute("hidden")).toBe(true);
      unmount();
    }
    expect(shapes[0]).toBe(shapes[1]);
  });

  it("(b) reopening after a generic open failure still works", async () => {
    fake.openError = { kind: "invalid", message: "boom" };
    const first = render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
    await screen.findByTestId("terminal-error");
    expect(screen.queryByTestId("terminal-unavailable")).toBeNull();
    first.unmount();

    fake.openError = null;
    render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
    await waitFor(() => expect(sessions().length).toBe(1));
    expect(screen.queryByTestId("terminal-error")).toBeNull();
    expect(screen.queryByTestId("terminal-unavailable")).toBeNull();
    expect(screen.getByTestId("terminal-header")).toBeTruthy();
  });

  it("(c) a window that turns safe while a shell runs keeps the terminal-safe-notice flow", async () => {
    const onSession = vi.fn();
    const { rerender } = render(<TerminalView activity={ACT} visible onSession={onSession} />);
    await waitFor(() => expect(sessions().length).toBe(1));
    const s = sessions()[0];
    act(() => s.onEvent({ type: "output", seq: 1, data: "hi", bytes: 2 }));

    rerender(
      <TerminalView activity={ACT} visible onSession={onSession} safeCluster safeContext="prd-eu-1" />,
    );
    // the running shell is not torn down and no card replaces it
    expect(fake.openCalls).toBe(1);
    expect(screen.queryByTestId("terminal-unavailable")).toBeNull();

    act(() => s.onEvent({ type: "exit", seq: 2, code: 0 }));
    const notice = screen.getByTestId("terminal-safe-notice");
    expect(notice.textContent).toContain("prd-eu-1");
    expect(screen.queryByTestId("terminal-exit-banner")).toBeNull();
  });

  it("(d) an outside click closes the pin popover", async () => {
    render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
    await waitFor(() => expect(sessions().length).toBe(1));
    fireEvent.click(screen.getByTestId("terminal-pin-chip"));
    expect(screen.getByTestId("terminal-pin-popover")).toBeTruthy();
    // a mousedown inside the popover keeps it open
    fireEvent.mouseDown(screen.getByTestId("terminal-pin-popover"));
    expect(screen.queryByTestId("terminal-pin-popover")).not.toBeNull();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("terminal-pin-popover")).toBeNull();
    expect(screen.getByTestId("terminal-pin-chip").getAttribute("aria-expanded")).toBe("false");
  });
});
