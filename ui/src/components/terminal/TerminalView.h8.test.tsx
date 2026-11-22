/**
 * CS-H8 acceptance — the detected command text itself is the link (no chip).
 * openspec/changes/cs-h8-command-link (design D1–D5). READ-ONLY for implementers.
 *
 * The fake terminal queues writes; `flush()` replays each queued write: it calls
 * the registered OSC 133 handlers for every `ESC ] 133 ; … BEL` in the data (at the
 * current cursor), then the write callback. Markers sit at `cursorRow + offset`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { Activity } from "../../lib/shell/activity";
import type { DetectedIntent_Serialize as DetectedIntent } from "../../lib/bindings";
import type { OpenTerminalArgs, TerminalEvent } from "../../lib/terminal/ipc";
import type { ChipTarget } from "../../lib/terminal/detect";
import { TERMINAL_ACK_THRESHOLD_BYTES as T } from "../../lib/terminal/session";

type FakeMarker = { line: number; isDisposed: boolean; dispose: () => void };
type FakeLink = {
  range: { start: { x: number; y: number }; end: { x: number; y: number } };
  text: string;
  decorations?: { pointerCursor?: boolean; underline?: boolean };
  activate: (e: MouseEvent, text: string) => void;
  hover?: (e: MouseEvent, text: string) => void;
  leave?: (e: MouseEvent, text: string) => void;
};
type FakeTerm = {
  writes: string[];
  lines: string[];
  cursorRow: number;
  cursorX: number;
  bufferType: "normal" | "alternate";
  markers: FakeMarker[];
  linkProviders: Array<{ provideLinks: (y: number, cb: (links: FakeLink[] | undefined) => void) => void }>;
  options: Record<string, unknown>;
  flush: () => void;
  queued: () => number;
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
    cols = 80;
    rows = 24;
    options: Record<string, unknown>;
    lines: string[] = [];
    cursorRow = 0;
    cursorX = 0;
    bufferType: "normal" | "alternate" = "normal";
    markers: FakeMarker[] = [];
    linkProviders: unknown[] = [];
    private pending: Array<{ data: string; cb?: () => void }> = [];
    private osc: Array<(data: string) => boolean | Promise<boolean>> = [];
    constructor(options: Record<string, unknown> = {}) {
      this.options = options;
      fake.terms.push(this);
    }
    get parser() {
      return {
        registerOscHandler: (ident: number, cb: (data: string) => boolean) => {
          if (ident === 133) this.osc.push(cb);
          return { dispose: () => undefined };
        },
      };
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
          get cursorX() {
            return me().cursorX;
          },
          baseY: 0,
          get length() {
            return me().lines.length;
          },
          getLine: (y: number) =>
            y >= 0 && y < me().lines.length
              ? { translateToString: (trim?: boolean) => (trim ? me().lines[y].trimEnd() : me().lines[y]) }
              : undefined,
        },
      };
    }
    queued() {
      return this.pending.length;
    }
    flush() {
      while (this.pending.length > 0) {
        const w = this.pending.shift();
        if (!w) break;
        // eslint-disable-next-line no-control-regex -- OSC 133 framing is control bytes
        for (const m of w.data.matchAll(/\u001b\]133;([^\u0007]*)\u0007/g)) {
          for (const h of this.osc) h(m[1]);
        }
        w.cb?.();
      }
    }
    open() {}
    write(data: string, cb?: () => void) {
      this.writes.push(data);
      this.pending.push({ data, cb });
    }
    onData() {
      return { dispose: () => undefined };
    }
    onResize() {
      return { dispose: () => undefined };
    }
    onScroll() {
      return { dispose: () => undefined };
    }
    loadAddon(addon: { activate?: (t: unknown) => void }) {
      addon.activate?.(this);
    }
    registerMarker(offset: number) {
      const listeners: Array<() => void> = [];
      const marker = {
        line: this.cursorRow + offset,
        isDisposed: false,
        dispose() {
          if (marker.isDisposed) return;
          marker.isDisposed = true;
          for (const l of listeners) l();
        },
        onDispose(cb: () => void) {
          listeners.push(cb);
          return { dispose: () => undefined };
        },
      };
      this.markers.push(marker);
      return marker;
    }
    registerLinkProvider(provider: unknown) {
      this.linkProviders.push(provider);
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
        pin: fake.pin,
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
  id: "a-8",
  kind: "terminal",
  clusterId: "kind-k8x-test",
  namespace: "checkout",
  target: "",
  zone: "bottom",
  pinned: false,
  sessionId: null,
};
const PROMPT = "PS C:\\> "; // 8 columns
const COMMAND = "kubectl get pods -n checkout"; // 28 columns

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
function output(s: FakeSession, data: string, bytes = 10) {
  emit(s, { type: "output", seq: ++seq, data, bytes });
}
/** The prompt ends with OSC 133;B at row 0, column 8; the user types COMMAND on row 0. */
function prompt(s: FakeSession) {
  const t = terms()[0];
  t.lines = [PROMPT + COMMAND, "", "", ""];
  t.cursorRow = 0;
  t.cursorX = PROMPT.length;
  output(s, `${PROMPT}\u001b]133;B;n=deadbeef\u0007`);
  act(() => t.flush());
}
/** Enter: Output(prefix incl. C mark) · Detected · Output(rest), cursor on row 1. */
function detect(s: FakeSession, id: number, over: Partial<DetectedIntent> = {}, bytes = 10) {
  const t = terms()[0];
  t.cursorRow = 1;
  t.cursorX = 0;
  output(s, `\r\n\u001b]133;C\u0007`, bytes);
  emit(s, { type: "detected", seq: ++seq, id, intent: intent(over) });
  output(s, `NAME READY\r\n`, bytes);
  act(() => t.flush());
}
function links(y: number): FakeLink[] {
  let out: FakeLink[] = [];
  for (const p of terms()[0].linkProviders) p.provideLinks(y, (l) => (out = out.concat(l ?? [])));
  return out;
}
const commandLinks = (y: number) => links(y).filter((l) => l.range.start.y === 1 && l.range.start.x === 9);
const ev = (x = 40, y = 50) => ({ clientX: x, clientY: y, ctrlKey: false, metaKey: false }) as MouseEvent;

async function mount(props: Partial<TerminalViewProps> = {}) {
  const onSession = vi.fn();
  const view = render(<TerminalView activity={ACT} visible onSession={onSession} {...props} />);
  await waitFor(() => expect(sessions().length).toBeGreaterThan(0));
  // The session is live (acks and writes reach the fake) once onSession saw its id.
  await waitFor(() => expect(onSession).toHaveBeenCalledWith(ACT.id, expect.any(String)));
  return { ...view, s: sessions()[sessions().length - 1] };
}

beforeEach(() => {
  fake.terms.length = 0;
  fake.sessions.length = 0;
  fake.pin = { state: "applied" };
  seq = 0;
  document.body.innerHTML = "";
});

describe("CS-H8 — the typed command is the link", () => {
  it("spans the command text after the prompt, underlined with a pointer cursor", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    prompt(s);
    detect(s, 1);
    const l = commandLinks(1);
    expect(l).toHaveLength(1);
    expect(l[0].range).toEqual({ start: { x: 9, y: 1 }, end: { x: PROMPT.length + COMMAND.length, y: 1 } });
    expect(l[0].decorations).toEqual({ pointerCursor: true, underline: true });
  });

  it("a plain click syncs the UI and never writes to the PTY", async () => {
    const onNavigate = vi.fn();
    const { s } = await mount({ onNavigate });
    prompt(s);
    detect(s, 1);
    const before = s.calls.filter((c) => c.startsWith("write:")).length;
    act(() => commandLinks(1)[0].activate(ev(), ""));
    const target: ChipTarget = { kind: "list", resource: "pods", namespace: "checkout", selector: null };
    expect(onNavigate).toHaveBeenCalledWith(target);
    expect(s.calls.filter((c) => c.startsWith("write:")).length).toBe(before);
  });

  it("hover shows an explanation; leave hides it", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    prompt(s);
    detect(s, 1);
    const l = commandLinks(1)[0];
    act(() => l.hover?.(ev(), ""));
    expect(screen.getByRole("tooltip").textContent).toBe(
      "List pods in namespace checkout — click to open in Workloads",
    );
    act(() => l.leave?.(ev(), ""));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("the tooltip names the Inspector for a named object", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    prompt(s);
    detect(s, 1, { verb: "describe", name: "web-0", namespace: { kind: "all" } });
    act(() => commandLinks(1)[0].hover?.(ev(), ""));
    expect(screen.getByRole("tooltip").textContent).toBe(
      "Inspect pods/web-0 across all namespaces — click to open in Inspector",
    );
  });

  it("no chip button is rendered any more", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    prompt(s);
    detect(s, 1);
    expect(screen.queryAllByRole("button", { name: /^Open in / })).toHaveLength(0);
  });
});

describe("CS-H8 — fail closed", () => {
  it("no link while the pin is not applied", async () => {
    fake.pin = { state: "notApplied", reason: { kind: "wslShell" } };
    const { s } = await mount({ onNavigate: vi.fn() });
    prompt(s);
    detect(s, 1);
    expect(commandLinks(1)).toHaveLength(0);
  });

  it("no link on the alternate screen", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    prompt(s);
    terms()[0].bufferType = "alternate";
    detect(s, 1);
    terms()[0].bufferType = "normal";
    expect(commandLinks(1)).toHaveLength(0);
  });

  it("no link without a prompt-end mark (OSC 133;B)", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    terms()[0].lines = [PROMPT + COMMAND, "", "", ""];
    detect(s, 1);
    expect(links(1).filter((l) => l.range.start.y === 1)).toHaveLength(0);
  });

  it("one prompt mark is consumed by one command", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    prompt(s);
    detect(s, 1);
    detect(s, 2);
    expect(commandLinks(1)).toHaveLength(1);
  });

  it("untrusted fields render as plain text, control characters stripped", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    prompt(s);
    detect(s, 1, { name: "web\u0007<img src=x>\u001b[31m" });
    act(() => commandLinks(1)[0].hover?.(ev(), ""));
    const tip = screen.getByRole("tooltip");
    expect(tip.querySelector("img")).toBeNull();
    expect(tip.textContent).toContain("pods/web<img src=x>[31m");
    // eslint-disable-next-line no-control-regex -- asserting no control characters
    expect(tip.textContent).not.toMatch(/[\u0000-\u001f\u007f]/);
  });

  it("keeps at most 200 live command links, disposing the oldest", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    for (let i = 1; i <= 201; i += 1) {
      prompt(s);
      detect(s, i);
    }
    expect(commandLinks(1)).toHaveLength(200);
    expect(terms()[0].markers[0].isDisposed).toBe(true);
  });
});

describe("CS-H8 — keyboard and flow", () => {
  it("a focusChipToken bump opens the newest command's target", async () => {
    const onNavigate = vi.fn();
    const { s, rerender } = await mount({ onNavigate });
    prompt(s);
    detect(s, 1);
    prompt(s);
    detect(s, 2, { verb: "logs", name: "web-0" });
    rerender(<TerminalView activity={ACT} visible onSession={vi.fn()} onNavigate={onNavigate} focusChipToken={1} />);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith({
      kind: "logs",
      resource: "pods",
      namespace: "checkout",
      name: "web-0",
      selector: null,
      container: null,
    });
  });

  it("a token bump with no command link is a no-op", async () => {
    const onNavigate = vi.fn();
    const { rerender } = await mount({ onNavigate });
    expect(() =>
      rerender(<TerminalView activity={ACT} visible onSession={vi.fn()} onNavigate={onNavigate} focusChipToken={1} />),
    ).not.toThrow();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("a detected kubectl command gets its link and output keeps flowing (CS-H7 port)", async () => {
    const { s } = await mount({ onNavigate: vi.fn() });
    prompt(s);
    s.calls.length = 0;
    // Acks coalesce at the 64 KiB threshold: the prompt's 10 bytes ride on the first.
    detect(s, 1, {}, T);
    expect(commandLinks(1)).toHaveLength(1);
    expect(terms()[0].queued()).toBe(0);
    expect(s.calls.filter((c) => c.startsWith("ack:"))).toEqual([`ack:${T + 10}`, `ack:${T}`]);
    expect(terms()[0].options.allowProposedApi).toBe(true);
  });
});
