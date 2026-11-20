/**
 * CS-30 30-3 acceptance — TerminalView chips + links (ui-ux.md §4/§5/§7/§8,
 * design.md D4/D5/D6/D10, §8 S1–S3). Planner-owned — READ-ONLY for
 * implementers.
 *
 * Pins BEHAVIOUR through the DOM, not the xterm mechanism: the Pass-1 spike
 * may replace `registerDecoration` with an overlay (design §8), so chips are
 * found by role/name. `registerMarker` is required by both paths. The fake
 * renders decoration elements into `document.body`; disposing a marker
 * disposes its decoration and removes the element (as xterm does).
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

const chips = () => screen.queryAllByRole("button", { name: /^Open in / });

beforeEach(() => {
  fake.terms.length = 0;
  fake.sessions.length = 0;
  fake.pin = { state: "applied" };
  seq = 0;
  document.body.innerHTML = "";
});

describe("chip — shown only for a trusted, applied pin (D5)", () => {
  it("a detected get shows one chip: a real button with the intent in its accessible name", async () => {
    const { s } = await mount();
    detect(s, 1);
    expect(chips()).toHaveLength(1);
    const chip = screen.getByRole("button", { name: "Open in Workloads: get pods -n checkout" });
    expect(chip.tagName).toBe("BUTTON");
    expect(chip.getAttribute("type")).toBe("button");
    expect(chip.textContent).toContain("Open in Workloads");
    expect(terms()[0].markerOffsets).toContain(-1);
  });

  it("no chip when the pin is lost, and chips return when it is applied again", async () => {
    const { s } = await mount();
    emit(s, { type: "pin", seq: ++seq, status: { state: "lost", reason: { kind: "overlayRemoved" } } });
    detect(s, 1);
    expect(chips()).toHaveLength(0);
    emit(s, { type: "pin", seq: ++seq, status: { state: "applied" } });
    detect(s, 2);
    expect(chips()).toHaveLength(1);
  });

  it("no chip when the session was opened with a pin that is not applied", async () => {
    fake.pin = { state: "notApplied", reason: { kind: "wslShell" } };
    const { s } = await mount();
    detect(s, 1);
    expect(chips()).toHaveLength(0);
  });

  it("no chip while the alternate screen is active (S3); the next normal-screen command gets one", async () => {
    const { s } = await mount();
    terms()[0].bufferType = "alternate";
    detect(s, 1);
    expect(chips()).toHaveLength(0);
    terms()[0].bufferType = "normal";
    detect(s, 2);
    expect(chips()).toHaveLength(1);
  });

  it("a non-zero exit keeps the chip unchanged", async () => {
    const { s } = await mount();
    detect(s, 1);
    finish(s, 1, 1);
    expect(chips()).toHaveLength(1);
    expect(chips()[0].textContent).toContain("Open in Workloads");
  });
});

describe("chip — untrusted text (§7)", () => {
  it("renders label text only: no elements, no control characters", async () => {
    const { s } = await mount();
    detect(s, 1, { label: "get <b>pods</b>\u001b[31m -n x" });
    expect(chips()).toHaveLength(1);
    const chip = chips()[0];
    expect(chip.querySelector("b")).toBeNull();
    expect(document.body.querySelector("b")).toBeNull();
    const name = chip.getAttribute("aria-label") ?? "";
    for (let i = 0; i < name.length; i += 1) expect(name.charCodeAt(i)).toBeGreaterThan(0x1f);
  });
});

describe("chip — lifecycle, cost and no PTY write (D4, S1/S2)", () => {
  it("output bytes still reach xterm unchanged around the Detected event", async () => {
    const { s } = await mount();
    detect(s, 1);
    const w = terms()[0].writes;
    expect(w).toContain("\u001b]133;C\u0007prefix-1\r\n");
    expect(w).toContain("rest-1\r\n");
  });

  it("keeps at most 200 chips; the oldest are disposed first", async () => {
    const { s } = await mount();
    for (let i = 1; i <= 205; i += 1) detect(s, i, { label: `get pods -n n${i}` });
    const live = chips();
    expect(live.length).toBeLessThanOrEqual(200);
    expect(live.length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Open in Workloads: get pods -n n205" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Open in Workloads: get pods -n n1" })).toBeNull();
  });

  it("a disposed marker (scrolled out) leaves no chip node", async () => {
    const { s } = await mount();
    detect(s, 1);
    expect(chips()).toHaveLength(1);
    act(() => terms()[0].markers[0].dispose());
    expect(chips()).toHaveLength(0);
  });

  it("unmount removes every chip", async () => {
    const { s, unmount } = await mount();
    detect(s, 1);
    detect(s, 2);
    expect(chips()).toHaveLength(2);
    unmount();
    expect(chips()).toHaveLength(0);
  });

  it("clicking navigates with the chip's target and never writes to the PTY or xterm", async () => {
    const onNavigate = vi.fn();
    const { s } = await mount({ onNavigate });
    detect(s, 1);
    const before = terms()[0].writes.length;
    fireEvent.click(chips()[0]);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith({ kind: "list", resource: "pods", namespace: "checkout", selector: null });
    expect(s.calls.filter((c) => c.startsWith("write:"))).toEqual([]);
    expect(terms()[0].writes.length).toBe(before);
  });

  it("an `exec` command navigates to the pod's Inspector, never an exec session (Q9)", async () => {
    const onNavigate = vi.fn();
    const { s } = await mount({ onNavigate });
    detect(s, 1, { verb: "exec", name: "api-7d9f-x2k", label: "exec api-7d9f-x2k -n checkout" });
    fireEvent.click(screen.getByRole("button", { name: /^Open in Inspector/ }));
    expect(onNavigate).toHaveBeenCalledWith({
      kind: "object",
      resource: "pods",
      namespace: "checkout",
      name: "api-7d9f-x2k",
    });
    expect(s.calls.filter((c) => c.startsWith("write:"))).toEqual([]);
  });
});

describe("links — Ctrl/Cmd+click opens the Inspector (D6, ui-ux §4)", () => {
  const LINES = [
    "❯ kubectl get pods -n checkout",
    "NAME            READY   STATUS    RESTARTS   AGE",
    "api-7d9f-x2k    1/1     Running   0          3d",
    "web-5c4b-q8m    1/1     Running   2          3d",
    "❯ ",
  ];
  const KNOWN = new Set(["checkout/api-7d9f-x2k"]);

  async function linkRun(props: Partial<TerminalViewProps>, over: Partial<DetectedIntent> = {}) {
    const view = await mount(props);
    terms()[0].lines = [...LINES];
    terms()[0].cursorRow = 4; // marker(-1) → row 0 (the command row)
    detect(view.s, 1, over);
    finish(view.s, 1, 0);
    return view;
  }
  const links = (y: number): FakeLink[] => {
    let out: FakeLink[] | undefined;
    terms()[0].linkProviders[0]?.provideLinks(y, (l) => {
      out = l;
    });
    return out ?? [];
  };
  const mouse = (init: MouseEventInit) => new MouseEvent("click", init);

  it("links a cached name on a finished get; Ctrl or Cmd+click opens it, a plain click does not", async () => {
    const onOpenObject = vi.fn();
    await linkRun({ knownNames: KNOWN, onOpenObject });
    const found = links(3); // 1-based line of "api-7d9f-x2k"
    expect(found).toHaveLength(1);
    expect(found[0].text).toBe("api-7d9f-x2k");
    expect(found[0].range.start).toEqual({ x: 1, y: 3 });
    expect(links(4)).toEqual([]); // web-5c4b-q8m is not in the cache
    found[0].activate(mouse({}), found[0].text);
    expect(onOpenObject).not.toHaveBeenCalled();
    found[0].activate(mouse({ ctrlKey: true }), found[0].text);
    found[0].activate(mouse({ metaKey: true }), found[0].text);
    expect(onOpenObject).toHaveBeenCalledTimes(2);
    expect(onOpenObject).toHaveBeenCalledWith({ resource: "pods", namespace: "checkout", name: "api-7d9f-x2k" });
  });

  it("no cache (knownNames absent) → no links", async () => {
    await linkRun({});
    expect(links(3)).toEqual([]);
  });

  it("Secrets commands → no links even when the names are cached", async () => {
    await linkRun(
      { knownNames: KNOWN },
      { resource: "secrets", touchesSecrets: true, label: "get secrets -n checkout" },
    );
    expect(links(3)).toEqual([]);
  });
});
