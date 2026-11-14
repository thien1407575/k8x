/**
 * CS-10a acceptance — TerminalView (design.md §4 + §4.2).
 * Planner-owned — READ-ONLY for implementers.
 *
 * `@xterm/xterm` and `@xterm/addon-fit` are replaced by recording fakes
 * (jsdom has no canvas); `openTerminal` is a controllable fake — no IPC.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Activity } from "../../lib/shell/activity";
import type { OpenTerminalArgs, TerminalEvent, TerminalPin } from "../../lib/terminal/ipc";

type FakeTerm = {
  writes: string[];
  opened: boolean;
  disposed: boolean;
  dataCb: ((d: string) => void) | null;
  cols: number;
  rows: number;
  options: Record<string, unknown>;
  flush: () => void;
};
type FakeSession = {
  args: OpenTerminalArgs;
  onEvent: (e: TerminalEvent) => void;
  calls: string[];
};

const fake = vi.hoisted(() => ({
  terms: [] as unknown[],
  sessions: [] as unknown[],
  openError: null as unknown,
}));

vi.mock("@xterm/xterm", () => {
  class Terminal {
    writes: string[] = [];
    opened = false;
    disposed = false;
    dataCb: ((d: string) => void) | null = null;
    cols = 80;
    rows = 24;
    options: Record<string, unknown>;
    private pending: Array<() => void> = [];
    constructor(options: Record<string, unknown> = {}) {
      this.options = options;
      fake.terms.push(this);
    }
    /** Run queued write callbacks (xterm parses asynchronously). */
    flush() {
      const cbs = this.pending;
      this.pending = [];
      for (const cb of cbs) cb();
    }
    open() {
      this.opened = true;
    }
    write(data: string, cb?: () => void) {
      this.writes.push(data);
      if (cb) this.pending.push(cb);
    }
    onData(cb: (d: string) => void) {
      this.dataCb = cb;
      return { dispose: () => undefined };
    }
    onResize() {
      return { dispose: () => undefined };
    }
    loadAddon(addon: { activate?: (t: unknown) => void }) {
      addon.activate?.(this);
    }
    focus() {}
    resize(cols: number, rows: number) {
      this.cols = cols;
      this.rows = rows;
    }
    dispose() {
      this.disposed = true;
    }
  }
  return { Terminal };
});

vi.mock("@xterm/addon-fit", () => {
  class FitAddon {
    term: { cols: number; rows: number } | null = null;
    activate(t: { cols: number; rows: number }) {
      this.term = t;
    }
    fit() {
      if (this.term) {
        this.term.cols = 100;
        this.term.rows = 30;
      }
    }
    proposeDimensions() {
      return { cols: 100, rows: 30 };
    }
    dispose() {}
  }
  return { FitAddon };
});

vi.mock("../../lib/terminal/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/terminal/ipc")>();
  return {
    ...actual,
    openTerminal: async (args: OpenTerminalArgs, onEvent: (e: TerminalEvent) => void) => {
      if (fake.openError !== null) throw fake.openError;
      const s: FakeSession = { args, onEvent, calls: [] };
      fake.sessions.push(s);
      const id = `t-${fake.sessions.length}`;
      return {
        sessionId: id,
        pin: { state: "applied" } as TerminalPin,
        write: async (d: string) => void s.calls.push(`write:${d}`),
        resize: async (c: number, r: number) => void s.calls.push(`resize:${c}x${r}`),
        ack: async (b: number) => void s.calls.push(`ack:${b}`),
        close: async () => void s.calls.push("close"),
      };
    },
  };
});

import { TerminalView } from "./TerminalView";
import { PIN_BEST_EFFORT_NOTE, PIN_TOOLS_NOTE, PIN_USER_FILE_COMMANDS } from "../../lib/terminal/pin";
import { TERMINAL_NEEDS_DESKTOP } from "../../lib/terminal/ipc";

const terms = () => fake.terms as FakeTerm[];
const sessions = () => fake.sessions as FakeSession[];

const ACT: Activity = {
  id: "a-7",
  kind: "terminal",
  clusterId: "kind-k8x-test",
  namespace: "checkout",
  target: "",
  zone: "bottom",
  pinned: false,
  sessionId: null,
};

function emit(s: FakeSession, e: TerminalEvent) {
  act(() => s.onEvent(e));
}

async function mount(activity: Activity = ACT) {
  const onSession = vi.fn();
  const view = render(<TerminalView activity={activity} visible onSession={onSession} />);
  await waitFor(() => expect(sessions().length).toBeGreaterThan(0));
  return { ...view, onSession, s: sessions()[sessions().length - 1] };
}

beforeEach(() => {
  fake.terms.length = 0;
  fake.sessions.length = 0;
  fake.openError = null;
});

describe("TerminalView", () => {
  it("opens one shell pinned to the activity context/namespace with the fitted size", async () => {
    const { s, onSession } = await mount();
    expect(s.args).toEqual({ contextName: "kind-k8x-test", namespace: "checkout", cols: 100, rows: 30 });
    expect(sessions()).toHaveLength(1);
    await waitFor(() => expect(onSession).toHaveBeenCalledWith("a-7", "t-1"));
    expect(terms()[0].opened).toBe(true);
    const root = screen.getByTestId("terminal-view");
    expect(root.tagName).toBe("SECTION");
    expect(root.classList.contains("terminal-view")).toBe(true);
    expect(root.contains(screen.getByTestId("terminal-host"))).toBe(true);
  });

  it("all-namespaces activity opens with namespace null (context's own namespace)", async () => {
    const { s } = await mount({ ...ACT, namespace: "*" });
    expect(s.args.namespace).toBeNull();
  });

  it("writes output to xterm verbatim and acks consumed bytes past the threshold", async () => {
    const { s } = await mount();
    emit(s, { type: "output", seq: 1, data: "\u001b[32mok\u001b[0m\r\n", bytes: 11 });
    expect(terms()[0].writes).toContain("\u001b[32mok\u001b[0m\r\n");
    emit(s, { type: "output", seq: 2, data: "x", bytes: 70000 });
    act(() => terms()[0].flush());
    await waitFor(() => expect(s.calls).toContain("ack:70011"));
    emit(s, { type: "output", seq: 2, data: "dup", bytes: 1 });
    expect(terms()[0].writes).not.toContain("dup");
  });

  it("acks only after xterm has parsed the bytes (write callback)", async () => {
    const { s } = await mount();
    emit(s, { type: "output", seq: 1, data: "x", bytes: 70000 });
    await act(async () => {
      await Promise.resolve();
    });
    expect(s.calls.some((c) => c.startsWith("ack:"))).toBe(false);
    act(() => terms()[0].flush());
    await waitFor(() => expect(s.calls).toContain("ack:70000"));
  });

  it("OSC 8 links are never opened (linkHandler.activate is a no-op)", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    await mount();
    const handler = terms()[0].options.linkHandler as { activate: (...a: unknown[]) => void } | undefined;
    expect(handler).toBeDefined();
    handler?.activate(new MouseEvent("click"), "https://example.com", { start: { x: 1, y: 1 }, end: { x: 2, y: 1 } });
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it("an output event after unmount writes nothing", async () => {
    const { s, unmount } = await mount();
    unmount();
    emit(s, { type: "output", seq: 1, data: "late", bytes: 70000 });
    expect(terms()[0].writes).not.toContain("late");
    act(() => terms()[0].flush());
    expect(s.calls.some((c) => c.startsWith("ack:"))).toBe(false);
  });

  it("forwards keystrokes to the shell", async () => {
    const { s } = await mount();
    await waitFor(() => expect(terms()[0].dataCb).not.toBeNull());
    act(() => terms()[0].dataCb?.("kubectl get pods\r"));
    await waitFor(() => expect(s.calls).toContain("write:kubectl get pods\r"));
  });

  it("shows the pin banner as text when the pin is lost, and hides it when applied again", async () => {
    const { s } = await mount();
    expect(screen.queryByTestId("terminal-pin-banner")).toBeNull();
    emit(s, { type: "pin", seq: 1, status: { state: "lost", reason: { kind: "overlayRemoved" } } });
    const banner = screen.getByTestId("terminal-pin-banner");
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.textContent).toContain("Pin lost");
    expect(banner.textContent).toContain("The pinned kubeconfig overlay was removed");
    expect(banner.querySelector("svg[data-icon]")).not.toBeNull();

    const evil = "<b>pwn</b>";
    emit(s, {
      type: "pin",
      seq: 2,
      status: { state: "lost", reason: { kind: "switched", context: evil, namespace: null } },
    });
    const b2 = screen.getByTestId("terminal-pin-banner");
    expect(b2.textContent).toContain("Context changed in terminal");
    expect(b2.textContent).toContain(evil);
    expect(b2.querySelector("b")).toBeNull();

    emit(s, { type: "pin", seq: 3, status: { state: "applied" } });
    expect(screen.queryByTestId("terminal-pin-banner")).toBeNull();
  });

  it("always offers 'About terminal pinning' with the best-effort notes (MUST 10)", async () => {
    await mount();
    const about = screen.getByTestId("terminal-about");
    expect(about.tagName).toBe("DETAILS");
    expect(about.textContent).toContain("About terminal pinning");
    expect(PIN_BEST_EFFORT_NOTE).not.toBe("");
    expect(about.textContent).toContain(PIN_BEST_EFFORT_NOTE);
    expect(about.textContent).toContain(PIN_TOOLS_NOTE);
    for (const c of PIN_USER_FILE_COMMANDS) expect(about.textContent).toContain(c);
    expect((about.textContent ?? "").toLowerCase()).not.toMatch(/isolat|sandbox/);
  });

  it("exit: clears the session, shows the code and Reopen starts a new shell", async () => {
    const { s, onSession } = await mount();
    emit(s, { type: "exit", seq: 1, code: 2 });
    await waitFor(() => expect(onSession).toHaveBeenLastCalledWith("a-7", null));
    expect(screen.getByTestId("terminal-view").textContent).toContain("Shell exited (code 2)");
    fireEvent.click(screen.getByTestId("terminal-reopen"));
    await waitFor(() => expect(sessions()).toHaveLength(2));
    await waitFor(() => expect(onSession).toHaveBeenLastCalledWith("a-7", "t-2"));
  });

  it("hiding (visible=false) keeps the shell; showing again refits and resizes", async () => {
    const { s, rerender } = await mount();
    const onSession = vi.fn();
    rerender(<TerminalView activity={ACT} visible={false} onSession={onSession} />);
    expect(s.calls).not.toContain("close");
    expect(terms()[0].disposed).toBe(false);
    const before = s.calls.filter((c) => c.startsWith("resize:")).length;
    rerender(<TerminalView activity={ACT} visible onSession={onSession} />);
    await waitFor(() => expect(s.calls.filter((c) => c.startsWith("resize:")).length).toBeGreaterThan(before));
    expect(s.calls).not.toContain("close");
    expect(sessions()).toHaveLength(1);
  });

  it("unmount closes the session and disposes xterm", async () => {
    const { s, unmount } = await mount();
    unmount();
    await waitFor(() => expect(s.calls).toContain("close"));
    expect(terms()[0].disposed).toBe(true);
  });

  it("open failure shows the error as text and starts nothing", async () => {
    fake.openError = new Error(TERMINAL_NEEDS_DESKTOP);
    render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
    const err = await screen.findByTestId("terminal-error");
    expect(err.textContent).toContain(TERMINAL_NEEDS_DESKTOP);
    expect(sessions()).toHaveLength(0);

    fake.openError = { kind: "invalid", message: "context <x> is not in your kubeconfig" };
    render(<TerminalView activity={{ ...ACT, id: "a-8" }} visible onSession={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getAllByTestId("terminal-error").some((e) => e.textContent?.includes("context <x>"))).toBe(true),
    );
  });
});
