/**
 * CS-H3 slice H3-2 acceptance (finding H3-10) — the link provider must stop
 * linking as soon as the linkable `get` output is no longer the latest
 * command: `linkIntent` is cleared on every `detected` event and on a
 * `commandFinished` that is not a linkable `get`. Fakes copied from
 * TerminalView.chip.test.tsx. Planner-owned — READ-ONLY for implementers.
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
type FakeLink = {
  range: { start: { x: number; y: number }; end: { x: number; y: number } };
  text: string;
  activate: (e: MouseEvent, text: string) => void;
};
type FakeTerm = {
  writes: string[];
  lines: string[];
  cursorRow: number;
  bufferType: "normal" | "alternate";
  markers: FakeMarker[];
  markerOffsets: number[];
  linkProviders: Array<{ provideLinks: (y: number, cb: (links: FakeLink[] | undefined) => void) => void }>;
  flush: () => void;
};
type FakeSession = { args: OpenTerminalArgs; onEvent: (e: TerminalEvent) => void; calls: string[] };

const fake = vi.hoisted(() => ({
  terms: [] as unknown[],
  sessions: [] as unknown[],
  pin: { state: "applied" } as unknown,
}));

vi.mock("@xterm/xterm", () => {
  class Terminal {
    writes: string[] = [];
    disposed = false;
    cols = 80;
    rows = 24;
    options: Record<string, unknown>;
    lines: string[] = [];
    cursorRow = 1;
    bufferType: "normal" | "alternate" = "normal";
    markers: FakeMarker[] = [];
    markerOffsets: number[] = [];
    linkProviders: unknown[] = [];
    private pending: Array<() => void> = [];
    constructor(options: Record<string, unknown> = {}) {
      this.options = options;
      fake.terms.push(this);
    }
    get buffer() {
      const me = () => this;
      return {
        active: {
          get type() {
            return me().bufferType;
          },
          get cursorY() {
            return me().cursorRow;
          },
          baseY: 0,
          get length() {
            return me().lines.length;
          },
          getLine: (y: number) =>
            y >= 0 && y < me().lines.length ? { translateToString: () => me().lines[y] } : undefined,
        },
      };
    }
    flush() {
      const cbs = this.pending;
      this.pending = [];
      for (const cb of cbs) cb();
    }
    open() {}
    write(data: string, cb?: () => void) {
      this.writes.push(data);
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
      this.markerOffsets.push(offset);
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
    registerLinkProvider(provider: unknown) {
      this.linkProviders.push(provider);
      return { dispose: () => undefined };
    }
    focus() {}
    resize() {}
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
      const s: FakeSession = { args, onEvent, calls: [] };
      fake.sessions.push(s);
      return {
        sessionId: `t-${fake.sessions.length}`,
        pin: fake.pin as TerminalPin,
        write: async (d: string) => void s.calls.push(`write:${d}`),
        resize: async (c: number, r: number) => void s.calls.push(`resize:${c}x${r}`),
        ack: async (b: number) => void s.calls.push(`ack:${b}`),
        close: async () => void s.calls.push("close"),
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

function intent(over: Partial<DetectedIntent> = {}): DetectedIntent {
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
    ...over,
  };
}

let seq = 0;
function emit(s: FakeSession, e: TerminalEvent) {
  act(() => s.onEvent(e));
}
/** One detected command as the pump emits it: Output(prefix incl. C mark) · Detected · Output(rest). */
function detect(s: FakeSession, id: number, over: Partial<DetectedIntent> = {}) {
  emit(s, { type: "output", seq: ++seq, data: `\u001b]133;C\u0007prefix-${id}\r\n`, bytes: 10 });
  emit(s, { type: "detected", seq: ++seq, id, intent: intent(over) });
  emit(s, { type: "output", seq: ++seq, data: `rest-${id}\r\n`, bytes: 10 });
  act(() => terms()[0].flush());
}
function finish(s: FakeSession, id: number, exitCode: number | null) {
  emit(s, { type: "commandFinished", seq: ++seq, id, exitCode });
  act(() => terms()[0].flush());
}

async function mount(props: Partial<TerminalViewProps> = {}) {
  const view = render(<TerminalView activity={ACT} visible onSession={vi.fn()} {...props} />);
  await waitFor(() => expect(sessions().length).toBeGreaterThan(0));
  // let the open promise settle so the session pin is in state
  await act(async () => {
    await Promise.resolve();
  });
  return { ...view, s: sessions()[sessions().length - 1] };
}

beforeEach(() => {
  fake.terms.length = 0;
  fake.sessions.length = 0;
  fake.pin = { state: "applied" };
  seq = 0;
  document.body.innerHTML = "";
});

const LINES = [
  "❯ kubectl get pods -n checkout",
  "NAME            READY   STATUS    RESTARTS   AGE",
  "api-7d9f-x2k    1/1     Running   0          3d",
  "web-5c4b-q8m    1/1     Running   2          3d",
  "❯ ",
];
const KNOWN = new Set(["checkout/api-7d9f-x2k"]);

const links = (y: number): FakeLink[] => {
  let out: FakeLink[] | undefined;
  terms()[0].linkProviders[0]?.provideLinks(y, (l) => {
    out = l;
  });
  return out ?? [];
};

/** A finished, linkable `get pods`; links are live afterwards (precondition asserted). */
async function linkable() {
  const view = await mount({ knownNames: KNOWN });
  terms()[0].lines = [...LINES];
  terms()[0].cursorRow = 4;
  detect(view.s, 1);
  finish(view.s, 1, 0);
  expect(links(3)).toHaveLength(1);
  return view;
}

describe("H3-10: links stop when the linkable get is superseded", () => {
  it("a later `detected` event (the next command starts) clears the links", async () => {
    const { s } = await linkable();
    emit(s, { type: "detected", seq: ++seq, id: 2, intent: intent({ verb: "get", resource: "pods", label: "get pods -n x" }) });
    act(() => terms()[0].flush());
    expect(links(3)).toEqual([]);
  });

  it("a `commandFinished` that is not a linkable get clears the links", async () => {
    const { s } = await linkable();
    // No `detected` event for id 99, so only the commandFinished path can clear.
    finish(s, 99, 0);
    expect(links(3)).toEqual([]);
  });

  it("the next linkable get re-enables links (clearing is not sticky)", async () => {
    const { s } = await linkable();
    detect(s, 2);
    finish(s, 2, 0);
    expect(links(3)).toHaveLength(1);
  });
});
