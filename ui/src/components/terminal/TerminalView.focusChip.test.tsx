/**
 * CS-30 30-3 — Q23 (Opus ruling): `focusChipToken` on TerminalView.
 * Implementer-owned test (tasks.md Q23: "The implementer adds a TerminalView
 * test for both"): a token bump focuses the LAST chip (no-op when none), and
 * Esc on a focused chip returns focus to the terminal (`term.focus()`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  focusCalls: number;
  markers: FakeMarker[];
  flush: () => void;
};
type FakeSession = { onEvent: (e: TerminalEvent) => void };

const fake = vi.hoisted(() => ({
  terms: [] as unknown[],
  sessions: [] as unknown[],
}));

vi.mock("@xterm/xterm", () => {
  class Terminal {
    focusCalls = 0;
    cols = 80;
    rows = 24;
    options: Record<string, unknown>;
    cursorRow = 1;
    markers: FakeMarker[] = [];
    private pending: Array<() => void> = [];
    constructor(options: Record<string, unknown> = {}) {
      this.options = options;
      fake.terms.push(this);
    }
    get buffer() {
      const me = () => this;
      return {
        active: {
          type: "normal",
          get cursorY() {
            return me().cursorRow;
          },
          baseY: 0,
          length: 0,
          getLine: () => undefined,
        },
      };
    }
    flush() {
      const cbs = this.pending;
      this.pending = [];
      for (const cb of cbs) cb();
    }
    open() {}
    write(_data: string, cb?: () => void) {
      if (cb) this.pending.push(cb);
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
        line: this.cursorRow + offset,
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
      this.markers.push(marker);
      return marker;
    }
    registerDecoration(options: { marker: FakeMarker }) {
      const el = document.createElement("div");
      document.body.appendChild(el);
      let disposed = false;
      const decoration = {
        marker: options.marker,
        element: el,
        get isDisposed() {
          return disposed;
        },
        onRender(cb: (e: HTMLElement) => void) {
          cb(el);
          return { dispose: () => undefined };
        },
        onDispose() {
          return { dispose: () => undefined };
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          el.remove();
        },
      };
      options.marker.onDispose(() => decoration.dispose());
      return decoration;
    }
    focus() {
      this.focusCalls += 1;
    }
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
    openTerminal: async (_args: OpenTerminalArgs, onEvent: (e: TerminalEvent) => void) => {
      const s: FakeSession = { onEvent };
      fake.sessions.push(s);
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

import { TerminalView, type TerminalViewProps } from "./TerminalView";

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

function intent(label: string): DetectedIntent {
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
    label,
  };
}

let seq = 0;
function detect(s: FakeSession, id: number, label: string) {
  act(() => s.onEvent({ type: "output", seq: ++seq, data: `prefix-${id}\r\n`, bytes: 10 }));
  act(() => s.onEvent({ type: "detected", seq: ++seq, id, intent: intent(label) }));
  act(() => terms()[0].flush());
}

const chips = () => screen.queryAllByRole("button", { name: /^Open in / });

async function mount(props: Partial<TerminalViewProps> = {}) {
  const view = render(<TerminalView activity={ACT} visible onSession={vi.fn()} {...props} />);
  await waitFor(() => expect(sessions().length).toBeGreaterThan(0));
  await act(async () => {
    await Promise.resolve();
  });
  return { ...view, s: sessions()[sessions().length - 1] };
}

beforeEach(() => {
  fake.terms.length = 0;
  fake.sessions.length = 0;
  seq = 0;
  document.body.innerHTML = "";
});

describe("focusChipToken (Q23)", () => {
  it("a token bump focuses the last chip", async () => {
    const { s, rerender } = await mount();
    detect(s, 1, "get pods -n n1");
    detect(s, 2, "get pods -n n2");
    expect(chips()).toHaveLength(2);
    rerender(
      <TerminalView activity={ACT} visible onSession={vi.fn()} focusChipToken={1} />,
    );
    const last = screen.getByRole("button", { name: "Open in Workloads: get pods -n n2" });
    expect(document.activeElement).toBe(last);
  });

  it("Esc on a focused chip returns focus to the terminal", async () => {
    const { s, rerender } = await mount();
    detect(s, 1, "get pods -n n1");
    rerender(
      <TerminalView activity={ACT} visible onSession={vi.fn()} focusChipToken={1} />,
    );
    const chip = chips()[0];
    expect(document.activeElement).toBe(chip);
    const before = terms()[0].focusCalls;
    fireEvent.keyDown(chip, { key: "Escape" });
    expect(terms()[0].focusCalls).toBeGreaterThan(before);
  });

  it("a token bump with no chips is a no-op (never throws)", async () => {
    const { rerender } = await mount();
    expect(chips()).toHaveLength(0);
    expect(() =>
      rerender(<TerminalView activity={ACT} visible onSession={vi.fn()} focusChipToken={1} />),
    ).not.toThrow();
    expect(chips()).toHaveLength(0);
  });
});