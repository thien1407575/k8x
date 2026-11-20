/**
 * CS-30 30-3 acceptance — CliBar (ui-ux.md §3–§6/§8, design.md §4, D4).
 * Planner-owned — READ-ONLY for implementers.
 *
 * Expected requests for grammar that already exists (`:po`, `:deploy`,
 * `:ns x`) are taken from `paletteItems` (PRINCIPLES C8: one grammar, two
 * surfaces); only the alias cases are hard-coded (Q7: the palette itself
 * does not expand aliases yet).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ClusterDiscovery } from "../../lib/bindings";
import { buildKindIndex } from "../../lib/discovery/kinds";
import { MAX_JUMP_LEN } from "../../lib/commands/jump";
import { paletteItems, type KindsState, type PaletteRequest } from "../../lib/commands/palette";
import { COMMANDS } from "../../lib/commands/registry";
import { DEFAULT_KEYBINDINGS } from "../../lib/commands/keybindings";
import { CLI_HISTORY_MAX, CliBar, resetCliHistory, type CliBarProps } from "./CliBar";

const ipc = vi.hoisted(() => ({ openTerminal: vi.fn(), write: vi.fn() }));
vi.mock("../../lib/terminal/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/terminal/ipc")>();
  return { ...actual, openTerminal: ipc.openTerminal };
});

const ALL = ["get", "list", "watch", "create", "update", "patch", "delete"];
function res(group: string, version: string, resource: string, kind: string, namespaced: boolean, shortNames: string[] = []) {
  return {
    group,
    version,
    resource,
    kind,
    singular: kind.toLowerCase(),
    namespaced,
    verbs: ALL,
    shortNames,
    categories: [],
    preferred: true,
  };
}
const DISCOVERY: ClusterDiscovery = {
  resources: [
    res("", "v1", "pods", "Pod", true, ["po"]),
    res("", "v1", "secrets", "Secret", true),
    res("apps", "v1", "deployments", "Deployment", true, ["deploy"]),
    res("rbac.authorization.k8s.io", "v1", "roles", "Role", true),
    res("rbac.authorization.k8s.io", "v1", "rolebindings", "RoleBinding", true),
    res("rbac.authorization.k8s.io", "v1", "clusterroles", "ClusterRole", false),
    res("rbac.authorization.k8s.io", "v1", "clusterrolebindings", "ClusterRoleBinding", false),
  ],
  staleGroupVersions: [],
  skipped: 0,
  truncated: false,
  fetchedAt: "2026-11-20T10:00:00Z",
};
const INDEX = buildKindIndex(DISCOVERY);
const READY: KindsState = { state: "ok", index: INDEX };

/** First actionable palette item for `text` — the C8 parity reference. */
function paletteRequest(text: string): PaletteRequest {
  const items = paletteItems({
    text,
    commands: COMMANDS,
    isEnabled: () => true,
    keybindings: DEFAULT_KEYBINDINGS,
    isMac: false,
    contexts: ["kind-k8x-test"],
    currentContext: "kind-k8x-test",
    currentNamespace: "checkout",
    namespaces: { state: "ok", names: ["checkout", "kube-system"], truncated: false },
    kinds: READY,
  });
  const hit = items.find((i) => i.request !== null);
  if (hit === undefined || hit.request === null) throw new Error(`palette has no request for ${text}`);
  return hit.request;
}

function setup(over: Partial<CliBarProps> = {}) {
  const dispatch = vi.fn<(r: PaletteRequest) => void>();
  const onClose = vi.fn();
  const props: CliBarProps = { kinds: READY, isEnabled: () => true, dispatch, onClose, ...over };
  const view = render(<CliBar {...props} />);
  return { dispatch, onClose, props, ...view, input: () => screen.getByLabelText("Command") as HTMLInputElement };
}

function type(input: HTMLInputElement, value: string) {
  fireEvent.change(input, { target: { value } });
}
function submit(input: HTMLInputElement) {
  fireEvent.keyDown(input, { key: "Enter" });
}
const hint = () => screen.getByTestId("clibar-hint");

beforeEach(() => {
  resetCliHistory();
  ipc.openTerminal.mockClear();
  ipc.write.mockClear();
});

describe("CliBar — structure and a11y (ui-ux §6)", () => {
  it("is a dialog named `Command bar` with a focused, labelled one-line input and a polite hint", () => {
    const { input } = setup();
    const dialog = screen.getByRole("dialog", { name: "Command bar" });
    expect(dialog.contains(input())).toBe(true);
    expect(input().tagName).toBe("INPUT");
    expect(document.activeElement).toBe(input());
    expect(hint().getAttribute("aria-live")).toBe("polite");
    expect(dialog.textContent).toContain(":");
  });

  it("empty state shows the example hint; input is bounded by MAX_JUMP_LEN", () => {
    const { input } = setup();
    expect(hint().textContent).toContain(":dp");
    const max = Number(input().getAttribute("maxlength"));
    expect(max).toBeGreaterThan(0);
    expect(max).toBeLessThanOrEqual(MAX_JUMP_LEN);
  });
});

describe("CliBar — resolution shares the palette grammar (C8)", () => {
  it("`po` and `deploy` dispatch exactly what the palette would", () => {
    for (const text of ["po", "deploy"]) {
      const { dispatch, onClose, input, unmount } = setup();
      type(input(), text);
      submit(input());
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch.mock.calls[0][0]).toEqual(paletteRequest(`:${text}`));
      expect(onClose).toHaveBeenCalledTimes(1);
      unmount();
    }
  });

  it("`ns kube-system` dispatches the palette's namespace request", () => {
    const { dispatch, input } = setup();
    type(input(), "ns kube-system");
    submit(input());
    expect(dispatch.mock.calls[0][0]).toEqual(paletteRequest(":ns kube-system"));
  });

  it("k9s aliases expand before resolution: dp / sec / crb", () => {
    const cases: Array<[string, string, Record<string, string>]> = [
      ["dp", "apps/v1/deployments", {}],
      ["sec", "v1/secrets", {}],
      ["crb", "rbac.authorization.k8s.io/v1/clusterrolebindings", { namespace: "*" }],
    ];
    for (const [text, gvr, extra] of cases) {
      const { dispatch, input, unmount } = setup();
      type(input(), text);
      expect(hint().textContent ?? "").not.toContain("No such resource type");
      submit(input());
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch.mock.calls[0][0]).toEqual({ id: "view.showResource", args: { gvr, ...extra } });
      unmount();
    }
  });

  it("the hint names the resolved kind; Tab accepts it into the input", () => {
    const { input } = setup();
    type(input(), "deploy");
    expect(hint().textContent).toContain("Deployment");
    fireEvent.keyDown(input(), { key: "Tab" });
    expect(input().value).toBe("deployments");
  });
});

describe("CliBar — errors keep the input and the bar open", () => {
  it("unknown kind: `No such resource type`, nothing dispatched", () => {
    const { dispatch, onClose, input } = setup();
    type(input(), "zzz");
    expect(hint().textContent).toContain("No such resource type");
    submit(input());
    expect(dispatch).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(input().value).toBe("zzz");
  });

  it("CS-16 grammar errors are shown inline (`ns a b`)", () => {
    const { dispatch, input } = setup();
    type(input(), "ns a b");
    expect(hint().textContent).toContain("expected one namespace");
    submit(input());
    expect(dispatch).not.toHaveBeenCalled();
    expect(input().value).toBe("ns a b");
  });

  it("discovery not loaded: hint says so and Enter does nothing for kind tokens", () => {
    for (const kinds of [{ state: "idle" }, { state: "loading" }] as KindsState[]) {
      const { dispatch, onClose, input, unmount } = setup({ kinds });
      type(input(), "dp");
      expect(hint().textContent).toContain("Resource types are still loading");
      submit(input());
      expect(dispatch).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("pods open without waiting for discovery (palette parity)", () => {
    const { dispatch, input } = setup({ kinds: { state: "loading" } });
    type(input(), "po");
    submit(input());
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0][0]).toEqual({ id: "view.showWorkloads", args: {} });
  });

  it("a disabled target command (no cluster) dispatches nothing", () => {
    const { dispatch, input } = setup({ isEnabled: () => false });
    type(input(), "dp");
    submit(input());
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("an over-long entry is rejected, never dispatched", () => {
    const { dispatch, input } = setup();
    type(input(), "a".repeat(MAX_JUMP_LEN + 20));
    submit(input());
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe("CliBar — close, history, focus", () => {
  it("Esc closes without dispatching", () => {
    const { dispatch, onClose, input } = setup();
    type(input(), "dp");
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("ArrowUp / ArrowDown recall submitted entries, newest first, across re-opens", () => {
    const first = setup();
    type(first.input(), "dp");
    submit(first.input());
    first.unmount();
    const second = setup();
    type(second.input(), "sec");
    submit(second.input());
    second.unmount();

    const third = setup();
    const input = third.input();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("sec");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("dp");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.value).toBe("sec");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.value).toBe("");
  });

  it(`keeps at most ${CLI_HISTORY_MAX} entries`, () => {
    for (let i = 1; i <= CLI_HISTORY_MAX + 5; i += 1) {
      const bar = setup();
      type(bar.input(), `ns n${String(i).padStart(2, "0")}`);
      submit(bar.input());
      bar.unmount();
    }
    const bar = setup();
    let last = "";
    for (let i = 0; i < CLI_HISTORY_MAX + 10; i += 1) {
      fireEvent.keyDown(bar.input(), { key: "ArrowUp" });
      last = bar.input().value;
    }
    expect(last).toBe("ns n06"); // 25 submitted, the oldest 5 dropped
  });

  it("closing returns focus to the element that had it (and tolerates it being gone)", () => {
    function Host() {
      const [open, setOpen] = useState(true);
      return open ? (
        <CliBar kinds={READY} isEnabled={() => true} dispatch={() => undefined} onClose={() => setOpen(false)} />
      ) : null;
    }
    const origin = document.createElement("button");
    document.body.appendChild(origin);
    origin.focus();
    const view = render(<Host />);
    fireEvent.keyDown(screen.getByLabelText("Command"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(origin);
    view.unmount();

    // origin removed while the bar was open → unmount must not throw
    origin.focus();
    const bar = setup();
    origin.remove();
    expect(() => bar.unmount()).not.toThrow();
  });
});

describe("CliBar — navigates, never types (D4)", () => {
  it("dispatches only navigation commands and never touches the terminal IPC", () => {
    const NAV = new Set<string>([
      "view.showWorkloads",
      "view.showResource",
      "workbench.switchNamespace",
      "workbench.switchContext",
      "resource.openInspector",
    ]);
    const { dispatch, input } = setup();
    for (const text of ["po", "dp", "ns kube-system"]) {
      type(input(), text);
      submit(input());
    }
    expect(dispatch).toHaveBeenCalledTimes(3);
    for (const call of dispatch.mock.calls) expect(NAV.has(call[0].id), call[0].id).toBe(true);
    expect(ipc.openTerminal).not.toHaveBeenCalled();
    expect(ipc.write).not.toHaveBeenCalled();
  });

  it("renders the hint as text (no HTML from the input)", () => {
    const { input } = setup();
    type(input(), "<img src=x onerror=alert(1)>");
    expect(hint().querySelector("img")).toBeNull();
  });
});
