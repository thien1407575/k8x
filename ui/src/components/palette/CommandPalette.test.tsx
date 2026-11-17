/**
 * CS-16a acceptance — CommandPalette overlay (ui-shell §5.1/§9/§10;
 * DOM contract in the component header;
 * openspec/changes/cs-16a-palette-registry/design.md §CommandPalette).
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import CommandPalette, { type CommandPaletteProps } from "./CommandPalette";
import { buildKindIndex } from "../../lib/discovery/kinds";
import { MOCK_DISCOVERY } from "../../lib/discovery/fixtures";
import { DEFAULT_KEYBINDINGS } from "../../lib/commands/keybindings";
import { COMMANDS, type CommandId } from "../../lib/commands/registry";

function setup(over: Partial<CommandPaletteProps> = {}) {
  const props: CommandPaletteProps = {
    initialText: ">",
    commands: COMMANDS,
    isEnabled: (id: CommandId) => id !== "table.filter" && id !== "table.filter.clear",
    keybindings: DEFAULT_KEYBINDINGS,
    isMac: false,
    contexts: ["kind-k8x-test", "prod-eu-west"],
    currentContext: "prod-eu-west",
    currentNamespace: "checkout",
    loadNamespaces: vi.fn(async () => ({ names: ["checkout", "default", "kube-system"], truncated: false })),
    loadKinds: vi.fn(async () => buildKindIndex(MOCK_DISCOVERY)),
    onRun: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  const view = render(<CommandPalette {...props} />);
  return { props, view };
}

const inputEl = () => screen.getByTestId("palette-input") as HTMLInputElement;
const items = () => screen.queryAllByTestId("palette-item");
const active = () => items().find((i) => i.getAttribute("aria-selected") === "true");
const type = (text: string) => fireEvent.change(inputEl(), { target: { value: text } });
const key = (k: string, mods: Record<string, boolean> = {}) => fireEvent.keyDown(inputEl(), { key: k, ...mods });

describe("CommandPalette", () => {
  it("renders a modal dialog with a focused combobox holding the initial text", () => {
    setup({ initialText: ":ns " });
    const dialog = screen.getByRole("dialog", { name: "Command palette" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("data-testid")).toBe("command-palette");
    const input = inputEl();
    expect(input.getAttribute("role")).toBe("combobox");
    expect(input.getAttribute("aria-label")).toBe("Command palette input");
    expect(input.value).toBe(":ns ");
    expect(document.activeElement).toBe(input);
    const list = screen.getByRole("listbox");
    expect(input.getAttribute("aria-controls")).toBe(list.id);
    expect(screen.getByTestId("palette-hint").textContent).toBe("> commands · : jump · Esc close");
  });

  it("command mode: lists commands with their keybindings; the first item is active", () => {
    setup();
    const first = items()[0];
    expect(first.getAttribute("aria-selected")).toBe("true");
    expect(inputEl().getAttribute("aria-activedescendant")).toBe(first.id);
    const ns = items().find((i) => i.getAttribute("data-key") === "cmd:workbench.switchNamespace");
    expect(ns).toBeDefined();
    if (!ns) return;
    expect(within(ns).getByTestId("palette-item-label").textContent).toBe("Switch Namespace…");
    expect(within(ns).getByTestId("palette-item-keys").textContent).toBe("Ctrl+Shift+O");
  });

  it("ArrowDown/ArrowUp move among actionable items and wrap", () => {
    setup();
    const all = items();
    key("ArrowDown");
    expect(active()).toBe(all[1]);
    key("ArrowUp");
    key("ArrowUp");
    expect(active()).toBe(all[all.length - 1]);
  });

  it("Enter closes, then runs the active request", () => {
    const { props } = setup();
    type("> go back");
    key("Enter");
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onRun).toHaveBeenCalledWith({ id: "workbench.navigateBack", args: {} });
    const closeOrder = (props.onClose as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
    const runOrder = (props.onRun as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
    expect(closeOrder).toBeLessThan(runOrder);
  });

  it("clicking an item runs it", () => {
    const { props } = setup();
    const back = items().find((i) => i.getAttribute("data-key") === "cmd:workbench.navigateBack");
    expect(back).toBeDefined();
    if (back) fireEvent.click(back);
    expect(props.onRun).toHaveBeenCalledWith({ id: "workbench.navigateBack", args: {} });
  });

  it("hint items fill the input instead of running", () => {
    const { props } = setup({ initialText: ":" });
    key("ArrowDown");
    key("Enter");
    expect(inputEl().value).toBe(":ctx ");
    expect(props.onRun).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(inputEl());
  });

  it("inert items are aria-disabled and never active", () => {
    const { props } = setup({ initialText: "> qqqqzzzz" });
    const none = items()[0];
    expect(none.getAttribute("aria-disabled")).toBe("true");
    expect(active()).toBeUndefined();
    key("Enter");
    expect(props.onRun).not.toHaveBeenCalled();
  });

  it("Escape closes; Tab keeps focus in the input", () => {
    const { props } = setup();
    expect(key("Tab")).toBe(false);
    expect(document.activeElement).toBe(inputEl());
    key("Escape");
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onRun).not.toHaveBeenCalled();
  });

  it("consumed keys stop at the palette; global chords still propagate", () => {
    const spy = vi.fn();
    window.addEventListener("keydown", spy);
    try {
      setup();
      for (const k of ["ArrowDown", "ArrowUp", "Tab", "Enter"]) key(k);
      setup();
      fireEvent.keyDown(screen.getAllByTestId("palette-input")[1], { key: "Escape" });
      expect(spy).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getAllByTestId("palette-input")[1], { key: "N", ctrlKey: true, shiftKey: true });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", spy);
    }
  });

  it("clicking the backdrop closes", () => {
    const { props } = setup();
    fireEvent.click(screen.getByTestId("palette-backdrop"));
    expect(props.onClose).toHaveBeenCalled();
  });

  it(":ns loads namespaces once and runs the chosen one", async () => {
    const { props } = setup({ initialText: ":ns " });
    expect(await screen.findByText("kube-system")).toBeTruthy();
    type(":ns kube");
    type(":ns kub");
    expect(props.loadNamespaces).toHaveBeenCalledTimes(1);
    key("Enter");
    expect(props.onRun).toHaveBeenCalledWith({ id: "workbench.switchNamespace", args: { namespace: "kube-system" } });
  });

  it(":ns when listing fails: shows the reason and still accepts a typed name", async () => {
    const { props } = setup({
      initialText: ":ns ",
      loadNamespaces: vi.fn(async () => {
        throw { kind: "k8s", code: 403, reason: "forbidden", hint: "ask for list namespaces" };
      }),
    });
    expect(await screen.findByText("Can't list namespaces — forbidden")).toBeTruthy();
    type(":ns team-a");
    key("Enter");
    expect(props.onRun).toHaveBeenCalledWith({ id: "workbench.switchNamespace", args: { namespace: "team-a" } });
  });

  it("a loader rejecting with a non-IpcError shows a generic reason", async () => {
    setup({
      initialText: ":ns ",
      loadNamespaces: vi.fn(async () => {
        throw new Error("Bearer secret-token");
      }),
    });
    expect(await screen.findByText("Can't list namespaces — request failed")).toBeTruthy();
    expect(document.body.textContent).not.toContain("secret-token");
  });

  it("kinds load lazily for : jumps and quick open", async () => {
    const { props } = setup({ initialText: "" });
    await waitFor(() => expect(props.loadKinds).toHaveBeenCalledTimes(1));
    type("cm");
    expect(await screen.findByText("ConfigMap")).toBeTruthy();
    key("Enter");
    expect(props.onRun).toHaveBeenCalledWith({ id: "view.showResource", args: { gvr: "v1/configmaps" } });
    expect(props.loadNamespaces).not.toHaveBeenCalled();
  });

  it("does not call loaders the text does not need", async () => {
    const { props } = setup({ initialText: ">" });
    await act(async () => {});
    expect(props.loadKinds).not.toHaveBeenCalled();
    expect(props.loadNamespaces).not.toHaveBeenCalled();
  });

  it("renders hostile names as text only (§9)", async () => {
    const evil = '<img src=x onerror="alert(1)">';
    setup({ initialText: ":ctx ", contexts: [evil, "ok"] });
    expect(screen.getByText(evil)).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    setup({
      initialText: ":ns ",
      loadNamespaces: vi.fn(async () => ({ names: [evil], truncated: false })),
    });
    await waitFor(() => expect(screen.getAllByText(evil).length).toBeGreaterThan(1));
    expect(document.querySelector("img")).toBeNull();
  });

  it("ignores loader results after unmount", async () => {
    let resolve: (v: { names: string[]; truncated: boolean }) => void = () => undefined;
    const { view } = setup({
      initialText: ":ns ",
      loadNamespaces: () =>
        new Promise((r) => {
          resolve = r;
        }),
    });
    view.unmount();
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await act(async () => resolve({ names: ["a"], truncated: false }));
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });
});
