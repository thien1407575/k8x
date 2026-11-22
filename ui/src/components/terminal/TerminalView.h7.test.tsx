/**
 * CS-H7 acceptance — a detected kubectl command must never freeze the
 * terminal. Planner-owned — READ-ONLY for implementers.
 *
 * Root cause (installer bbba46c, maintainer report "only kubectl hangs"):
 * xterm 6 gates `registerDecoration` behind `allowProposedApi` and throws
 * without it. The chip hook ran inside the `term.write` callback; xterm's
 * write loop calls the callback BEFORE it advances its buffer offset and does
 * not reschedule after a throw, so every later write stayed queued forever
 * (no output, no echo) and the credit ack for that chunk was never sent.
 *
 * This fake mirrors both real behaviours: `registerDecoration` throws unless
 * the terminal was built with `allowProposedApi: true` (or always, in
 * "throws" mode), and `flush()` stops at the first throwing callback leaving
 * the rest queued, as xterm's `_innerWrite` does.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { Activity } from "../../lib/shell/activity";
import type { DetectedIntent_Serialize as DetectedIntent } from "../../lib/bindings";
import type { OpenTerminalArgs, TerminalEvent, TerminalPin } from "../../lib/terminal/ipc";

type FakeMarker = {
  line: number;
  isDisposed: boolean;
  dispose: () => void;
  onDispose: (cb: () => void) => { dispose: () => void };
};
type FakeTerm = {
  options: Record<string, unknown>;
  writes: string[];
  queued: () => number;
  flush: () => void;
};
type FakeSession = { args: OpenTerminalArgs; onEvent: (e: TerminalEvent) => void; calls: string[] };

const fake = vi.hoisted(() => ({
  terms: [] as unknown[],
  sessions: [] as unknown[],
  decoration: "gated" as "gated" | "throws",
}));

vi.mock("@xterm/xterm", () => {
  class Terminal {
    writes: string[] = [];
    cols = 80;
    rows = 24;
    options: Record<string, unknown>;
    private pending: Array<() => void> = [];
    constructor(options: Record<string, unknown> = {}) {
      this.options = options;
      fake.terms.push(this);
    }
    get buffer() {
      return {
        active: {
          type: "normal",
          cursorY: 1,
          baseY: 0,
          length: 2,
          getLine: () => ({ translateToString: () => "" }),
        },
      };
    }
    queued() {
      return this.pending.length;
    }
    /** xterm `_innerWrite`: a throwing callback aborts the loop; the rest stay queued. */
    flush() {
      while (this.pending.length > 0) {
        const cb = this.pending[0];
        cb();
        this.pending.shift();
      }
    }
    open() {}
    write(data: string, cb?: () => void) {
      this.writes.push(data);
      this.pending.push(cb ?? (() => undefined));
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
    registerMarker(offset: number) {
      const listeners: Array<() => void> = [];
      const marker: FakeMarker = {
        line: 1 + offset,
        isDisposed: false,
        dispose() {
          if (marker.isDisposed) return;
          marker.isDisposed = true;
          for (const l of listeners) l();
        },
        onDispose(cb) {
          listeners.push(cb);
          return { dispose: () => undefined };
        },
      };
      return marker;
    }
    registerDecoration(options: { marker: FakeMarker }) {
      if (fake.decoration === "throws" || this.options.allowProposedApi !== true) {
        throw new Error("You must set the allowProposedApi option to true to use proposed API");
      }
      const el = document.createElement("div");
      document.body.appendChild(el);
      const decoration = {
        marker: options.marker,
        element: el,
        isDisposed: false,
        onRender(cb: (e: HTMLElement) => void) {
          cb(el);
          return { dispose: () => undefined };
        },
        onDispose() {
          return { dispose: () => undefined };
        },
        dispose() {
          el.remove();
        },
      };
      return decoration;
    }
    registerLinkProvider() {
      return { dispose: () => undefined };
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
    proposeDimensions() {
      return { cols: 80, rows: 24 };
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
      const s: FakeSession = { args, onEvent, calls: [] };
      fake.sessions.push(s);
      return {
        sessionId: `t-${fake.sessions.length}`,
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
import { TERMINAL_ACK_THRESHOLD_BYTES as T } from "../../lib/terminal/session";

const terms = () => fake.terms as FakeTerm[];
const sessions = () => fake.sessions as FakeSession[];
const ACT: Activity = {
  id: "a-h7",
  kind: "terminal",
  clusterId: "kind-k8x-test",
  namespace: "checkout",
  target: "",
  zone: "bottom",
  pinned: false,
  sessionId: null,
};

function intent(): DetectedIntent {
  return {
    verb: "get",
    resource: "pods",
    name: null,
    namespace: { kind: "named", name: "checkout" },
    selector: null,
    container: null,
    follow: false,
    watch: false,
    touchesSecrets: false,
    label: "get pods -n checkout",
  };
}

let seq = 0;
function emit(s: FakeSession, e: TerminalEvent) {
  act(() => s.onEvent(e));
}
function output(s: FakeSession, data: string, bytes: number) {
  emit(s, { type: "output", seq: ++seq, data, bytes });
}
async function mount() {
  render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
  await waitFor(() => expect(sessions().length).toBeGreaterThan(0));
  await act(async () => {
    await Promise.resolve();
  });
  return sessions()[sessions().length - 1];
}
const acks = (s: FakeSession) => s.calls.filter((c) => c.startsWith("ack:"));
const chips = () => screen.queryAllByRole("button", { name: /^Open in / });

beforeEach(() => {
  fake.terms.length = 0;
  fake.sessions.length = 0;
  fake.decoration = "gated";
  seq = 0;
  document.body.innerHTML = "";
});

describe("CS-H7 — chips use xterm's proposed decoration API", () => {
  it("the terminal is built with allowProposedApi so registerDecoration works", async () => {
    await mount();
    expect(terms()[0].options.allowProposedApi).toBe(true);
  });

  it("a detected kubectl command shows its chip and its output keeps flowing", async () => {
    const s = await mount();
    output(s, "\u001b]133;C\u0007prefix\r\n", T + 11);
    emit(s, { type: "detected", seq: ++seq, id: 1, intent: intent() });
    output(s, "NAME READY\r\n", T + 12);
    act(() => terms()[0].flush());
    expect(chips()).toHaveLength(1);
    expect(terms()[0].queued()).toBe(0);
    expect(acks(s)).toEqual([`ack:${T + 11}`, `ack:${T + 12}`]);
  });
});

describe("CS-H7 — a failing chip hook never stalls the terminal", () => {
  it("a throwing decoration inside the write callback does not abort the write queue or drop the ack", async () => {
    fake.decoration = "throws";
    const s = await mount();
    output(s, "\u001b]133;C\u0007prefix\r\n", T + 11);
    emit(s, { type: "detected", seq: ++seq, id: 1, intent: intent() });
    output(s, "NAME READY\r\n", T + 12);
    expect(() => act(() => terms()[0].flush())).not.toThrow();
    expect(terms()[0].queued()).toBe(0);
    expect(acks(s)).toEqual([`ack:${T + 11}`, `ack:${T + 12}`]);
    // the terminal keeps working for the next command
    output(s, "PS> ", T + 4);
    act(() => terms()[0].flush());
    expect(acks(s)).toEqual([`ack:${T + 11}`, `ack:${T + 12}`, `ack:${T + 4}`]);
  });

  it("a throwing decoration on the synchronous path (no pending write) does not escape the event handler", async () => {
    fake.decoration = "throws";
    const s = await mount();
    expect(() => emit(s, { type: "detected", seq: ++seq, id: 2, intent: intent() })).not.toThrow();
    output(s, "NAME READY\r\n", T + 12);
    act(() => terms()[0].flush());
    expect(acks(s)).toEqual([`ack:${T + 12}`]);
  });
});
