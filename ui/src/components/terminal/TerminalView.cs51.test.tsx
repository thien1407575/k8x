/**
 * CS-51 (51-2) acceptance - TerminalView unavailable state + context pin chip
 * (openspec/changes/cs-51-terminal-ux/design.md sections 3-4, ui-ux.md 2/4,
 * mockup.html). Planner-owned - READ-ONLY for implementers.
 *
 * Same fakes as TerminalView.test.tsx: xterm + fit addon are recording fakes
 * (jsdom has no canvas), `openTerminal` / `openPodExec` are controllable.
 *
 * Frozen test ids:
 *   terminal-unavailable (data-reason="browser"|"safe"), terminal-unavailable-title,
 *   terminal-unavailable-action (safe only), terminal-header, terminal-pin-chip
 *   (data-state="applied"|"lost"), terminal-pin-popover.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Activity } from "../../lib/shell/activity";
import type { OpenTerminalArgs, TerminalEvent, TerminalPin } from "../../lib/terminal/ipc";

type FakeSession = { args: OpenTerminalArgs; onEvent: (e: TerminalEvent) => void; calls: string[] };

const fake = vi.hoisted(() => ({
  sessions: [] as unknown[],
  openError: null as unknown,
  execError: null as unknown,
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
      fake.openCalls += 1;
      if (fake.openError !== null) throw fake.openError;
      const s: FakeSession = { args, onEvent, calls: [] };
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

vi.mock("../../lib/terminal/podExec", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/terminal/podExec")>();
  return {
    ...actual,
    openPodExec: async () => {
      fake.openCalls += 1;
      throw fake.execError;
    },
  };
});

import { TerminalView } from "./TerminalView";
import { PIN_BEST_EFFORT_NOTE, PIN_TOOLS_NOTE, PIN_USER_FILE_COMMANDS } from "../../lib/terminal/pin";
import { TERMINAL_NEEDS_DESKTOP } from "../../lib/terminal/ipc";
import { POD_EXEC_NEEDS_DESKTOP, execTargetKey } from "../../lib/terminal/podExec";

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

beforeEach(() => {
  fake.sessions.length = 0;
  fake.openError = null;
  fake.execError = null;
  fake.openCalls = 0;
});

async function mountAvailable() {
  const view = render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
  await waitFor(() => expect(sessions().length).toBe(1));
  return { ...view, s: sessions()[0] };
}

describe("unavailable - browser demo", () => {
  it("replaces the error banner, the host and the About disclosure with one card", async () => {
    fake.openError = new Error(TERMINAL_NEEDS_DESKTOP);
    render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
    const card = await screen.findByTestId("terminal-unavailable");
    expect(card.getAttribute("data-reason")).toBe("browser");
    expect(card.getAttribute("role")).toBe("status");
    expect(screen.getByTestId("terminal-unavailable-title").textContent).toBe("Terminal needs the k8x desktop app");
    expect(card.textContent).toContain("Nothing was started.");
    expect(card.textContent).toContain("browse resources, read logs and view YAML");
    expect(card.querySelector("svg[data-icon='no-desktop']")).not.toBeNull();
    // no red banner, no retry (it cannot succeed), no pin UI
    expect(screen.queryByTestId("terminal-error")).toBeNull();
    expect(screen.queryByTestId("terminal-reopen")).toBeNull();
    expect(screen.queryByTestId("terminal-about")).toBeNull();
    expect(screen.queryByTestId("terminal-pin-chip")).toBeNull();
    expect(screen.queryByTestId("terminal-header")).toBeNull();
  });

  it("the xterm host stays mounted but hidden: no white area, no black strip", async () => {
    fake.openError = new Error(TERMINAL_NEEDS_DESKTOP);
    render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
    await screen.findByTestId("terminal-unavailable");
    expect(screen.getByTestId("terminal-host").hasAttribute("hidden")).toBe(true);
  });

  it("a pod shell in the browser demo gets the same card", async () => {
    fake.execError = new Error(POD_EXEC_NEEDS_DESKTOP);
    const target = execTargetKey({ namespace: "shop", pod: "api-7d9f6c", container: "app", shell: "sh" });
    render(<TerminalView activity={{ ...ACT, target }} visible onSession={vi.fn()} />);
    const card = await screen.findByTestId("terminal-unavailable");
    expect(card.getAttribute("data-reason")).toBe("browser");
    expect(screen.queryByTestId("terminal-error")).toBeNull();
  });
});

describe("unavailable - safe cluster (#55)", () => {
  it("a safe window shows the blocked card at once and never calls the open IPC", async () => {
    const onOpenClusters = vi.fn();
    render(
      <TerminalView
        activity={ACT}
        visible
        onSession={vi.fn()}
        safeCluster
        safeContext="prd-eu-1"
        onOpenClusters={onOpenClusters}
      />,
    );
    const card = await screen.findByTestId("terminal-unavailable");
    expect(card.getAttribute("data-reason")).toBe("safe");
    expect(screen.getByTestId("terminal-unavailable-title").textContent).toBe("Terminal is blocked on this cluster");
    expect(card.textContent).toContain("prd-eu-1");
    expect(card.textContent).toContain("Nothing was started.");
    expect(card.querySelector("svg[data-icon='lock']")).not.toBeNull();
    expect(fake.openCalls).toBe(0);
    expect(screen.getByTestId("terminal-host").hasAttribute("hidden")).toBe(true);
    expect(screen.queryByTestId("terminal-reopen")).toBeNull();
    const action = screen.getByTestId("terminal-unavailable-action");
    expect(action.textContent).toBe("Open safe cluster settings");
    fireEvent.click(action);
    expect(onOpenClusters).toHaveBeenCalledTimes(1);
  });

  it("a typed safeCluster refusal from the backend shows the same card, never the error message", async () => {
    fake.openError = { kind: "safeCluster", contextName: "eks-PRD", reason: "flagged", message: "SECRET TEXT" };
    render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
    const card = await screen.findByTestId("terminal-unavailable");
    expect(card.getAttribute("data-reason")).toBe("safe");
    expect(card.textContent).toContain("eks-PRD");
    expect(card.textContent).not.toContain("SECRET TEXT");
    expect(screen.queryByTestId("terminal-error")).toBeNull();
  });

  it("a hostile context name is rendered as text", async () => {
    const evil = "<b>pwn</b>";
    render(<TerminalView activity={ACT} visible onSession={vi.fn()} safeCluster safeContext={evil} />);
    const card = await screen.findByTestId("terminal-unavailable");
    expect(card.textContent).toContain(evil);
    expect(card.querySelector("b")).toBeNull();
  });

  it("without an onOpenClusters handler the card has no action button", async () => {
    render(<TerminalView activity={ACT} visible onSession={vi.fn()} safeCluster safeContext="prd-eu-1" />);
    await screen.findByTestId("terminal-unavailable");
    expect(screen.queryByTestId("terminal-unavailable-action")).toBeNull();
  });
});

describe("guards (pass today, must stay green)", () => {
  it("a generic open failure stays a `terminal-error` banner with the message as text", async () => {
    fake.openError = { kind: "invalid", message: "context <x> is not in your kubeconfig" };
    render(<TerminalView activity={ACT} visible onSession={vi.fn()} />);
    const err = await screen.findByTestId("terminal-error");
    expect(err.textContent).toContain("context <x>");
    expect(screen.queryByTestId("terminal-unavailable")).toBeNull();
  });

  it("an available terminal renders no unavailable card", async () => {
    await mountAvailable();
    expect(screen.queryByTestId("terminal-unavailable")).toBeNull();
    expect(screen.getByTestId("terminal-host").hasAttribute("hidden")).toBe(false);
  });
});

describe("header + context pin chip", () => {
  it("shows a header with the namespace and a pin chip with words (no bare glyph)", async () => {
    await mountAvailable();
    const header = screen.getByTestId("terminal-header");
    expect(header.textContent).toContain("namespace checkout");
    const chip = screen.getByTestId("terminal-pin-chip");
    expect(header.contains(chip)).toBe(true);
    expect(chip.tagName).toBe("BUTTON");
    expect(chip.getAttribute("data-state")).toBe("applied");
    expect(chip.textContent).toContain("Pinned:");
    expect(chip.textContent).toContain("checkout");
    expect(chip.textContent).not.toContain("◆");
    expect(chip.querySelector("svg[data-icon='pin']")).not.toBeNull();
    expect(chip.getAttribute("aria-label")).toBe("Pinned to namespace checkout — details");
    expect(chip.getAttribute("aria-haspopup")).toBe("dialog");
    expect(chip.getAttribute("aria-expanded")).toBe("false");
  });

  it("an all-namespaces pin reads `all namespaces`", async () => {
    render(<TerminalView activity={{ ...ACT, namespace: "*" }} visible onSession={vi.fn()} />);
    await waitFor(() => expect(sessions().length).toBe(1));
    expect(screen.getByTestId("terminal-pin-chip").textContent).toContain("all namespaces");
  });

  it("a lost pin: the chip says `Pin lost` (icon + text, not colour alone) and the banner keeps the detail", async () => {
    const { s } = await mountAvailable();
    act(() => s.onEvent({ type: "pin", seq: 1, status: { state: "lost", reason: { kind: "overlayRemoved" } } }));
    const chip = screen.getByTestId("terminal-pin-chip");
    expect(chip.getAttribute("data-state")).toBe("lost");
    expect(chip.textContent).toContain("Pin lost");
    expect(chip.getAttribute("aria-label")).toBe("Pin lost — details");
    expect(chip.querySelector("svg[data-icon='pin']")).not.toBeNull();
    expect(screen.getByTestId("terminal-pin-banner").textContent).toContain("The pinned kubeconfig overlay was removed");
    act(() => s.onEvent({ type: "pin", seq: 2, status: { state: "applied" } }));
    expect(screen.getByTestId("terminal-pin-chip").getAttribute("data-state")).toBe("applied");
  });

  it("click opens the popover with the best-effort copy; it replaces the About disclosure", async () => {
    await mountAvailable();
    expect(screen.queryByTestId("terminal-about")).toBeNull();
    expect(screen.queryByTestId("terminal-pin-popover")).toBeNull();
    const chip = screen.getByTestId("terminal-pin-chip");
    fireEvent.click(chip);
    const pop = screen.getByTestId("terminal-pin-popover");
    expect(pop.getAttribute("role")).toBe("dialog");
    expect(pop.getAttribute("aria-label")).toBe("About the context pin");
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    const text = pop.textContent ?? "";
    expect(text).toContain("kind-k8x-test");
    expect(text).toContain("checkout");
    expect(text).toContain(PIN_BEST_EFFORT_NOTE);
    expect(text).toContain(PIN_TOOLS_NOTE);
    for (const c of PIN_USER_FILE_COMMANDS) expect(text).toContain(c);
    expect(text.toLowerCase()).not.toMatch(/isolat|sandbox/);
  });

  it("Escape closes the popover and returns focus to the chip", async () => {
    await mountAvailable();
    const chip = screen.getByTestId("terminal-pin-chip");
    fireEvent.click(chip);
    fireEvent.keyDown(screen.getByTestId("terminal-pin-popover"), { key: "Escape" });
    expect(screen.queryByTestId("terminal-pin-popover")).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it("a switched-context read-back (untrusted) shows as text, never markup", async () => {
    const { s } = await mountAvailable();
    const evil = "<b>pwn</b>";
    act(() =>
      s.onEvent({ type: "pin", seq: 1, status: { state: "lost", reason: { kind: "switched", context: evil, namespace: null } } }),
    );
    fireEvent.click(screen.getByTestId("terminal-pin-chip"));
    expect(screen.getByTestId("terminal-pin-popover").querySelector("b")).toBeNull();
    expect(screen.getByTestId("terminal-pin-banner").textContent).toContain(evil);
  });
});
