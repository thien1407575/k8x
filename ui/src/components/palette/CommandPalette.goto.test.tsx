/**
 * CS-16b acceptance — CommandPalette object search orchestration, recent,
 * pin key (header "CS-16b additions" of ./CommandPalette.tsx;
 * openspec/changes/cs-16b-resource-goto/design.md §CommandPalette; UXR-10/26/27).
 * `loadObjects` is an injected fake; real timers (debounce GOTO_DEBOUNCE_MS).
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CommandPalette, { type CommandPaletteProps } from "./CommandPalette";
import { buildKindIndex } from "../../lib/discovery/kinds";
import { MOCK_DISCOVERY } from "../../lib/discovery/fixtures";
import { DEFAULT_KEYBINDINGS } from "../../lib/commands/keybindings";
import { COMMANDS, type CommandId } from "../../lib/commands/registry";
import {
  GOTO_DEBOUNCE_MS,
  GOTO_MAX_IN_FLIGHT,
  GOTO_MAX_LISTS,
  objectListKey,
  type ObjectEntry,
  type ObjectList,
  type ObjectListRequest,
} from "../../lib/commands/goto";
import type { RecentEntry } from "../../lib/commands/recent";

const EVIL = '<img src=x onerror="alert(1)">';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Manually controlled loader; tracks concurrency. */
function controlled() {
  const calls: Array<{ req: ObjectListRequest; d: ReturnType<typeof deferred<ObjectList>> }> = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const inFlightByGvr = new Map<string, number>();
  let maxPerGvr = 0;
  const fn = vi.fn((req: ObjectListRequest) => {
    const d = deferred<ObjectList>();
    calls.push({ req, d });
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const n = (inFlightByGvr.get(req.gvr) ?? 0) + 1;
    inFlightByGvr.set(req.gvr, n);
    maxPerGvr = Math.max(maxPerGvr, n);
    const done = () => {
      inFlight -= 1;
      inFlightByGvr.set(req.gvr, (inFlightByGvr.get(req.gvr) ?? 1) - 1);
    };
    d.promise.then(done, done);
    return d.promise;
  });
  return { fn, calls, stats: () => ({ maxInFlight, maxPerGvr }) };
}

const list = (entries: ObjectEntry[], truncated = false): ObjectList => ({ entries, truncated });
const ent = (gvr: string, name: string, status = "", namespace = "checkout"): ObjectEntry => ({ gvr, namespace, name, status });

function setup(over: Partial<CommandPaletteProps> = {}) {
  const props: CommandPaletteProps = {
    initialText: "",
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
const settle = (ms = GOTO_DEBOUNCE_MS + 50) => act(() => new Promise((r) => setTimeout(r, ms)));

describe("CommandPalette — object search (CS-16b)", () => {
  it("without loadObjects nothing changes (CS-16a)", async () => {
    setup({ initialText: "qqqzzz" });
    expect(await screen.findByText("No resource type matches")).toBeTruthy();
    await settle();
    expect(screen.queryByText("Searching objects…")).toBeNull();
  });

  it("fans out after the debounce, ≤ 3 in flight, in kind order, ≤ 1 per kind", async () => {
    const c = controlled();
    setup({ initialText: "pay", loadObjects: c.fn });
    expect(await screen.findByText("Searching objects…")).toBeTruthy();
    expect(c.fn).not.toHaveBeenCalled(); // debounced
    await waitFor(() => expect(c.calls).toHaveLength(GOTO_MAX_IN_FLIGHT));
    expect(c.calls.map((x) => x.req.gvr)).toEqual(["v1/pods", "apps/v1/deployments", "apps/v1/statefulsets"]);
    expect(c.calls[0].req).toEqual({ gvr: "v1/pods", namespace: "checkout", allNamespaces: false });
    await act(async () => c.calls[0].d.resolve(list([ent("v1/pods", "payments-5b7c9d-crash", "CrashLoopBackOff")])));
    await waitFor(() => expect(c.calls).toHaveLength(4));
    expect(c.calls[3].req.gvr).toBe("v1/services");
    for (let i = 1; i < 7; i += 1) {
      await waitFor(() => expect(c.calls.length).toBeGreaterThan(i));
      await act(async () => c.calls[i].d.resolve(list([])));
    }
    await waitFor(() => expect(screen.queryByText("Searching objects…")).toBeNull());
    expect(c.calls).toHaveLength(7);
    expect(new Set(c.calls.map((x) => objectListKey(x.req))).size).toBe(7);
    expect(c.stats()).toEqual({ maxInFlight: GOTO_MAX_IN_FLIGHT, maxPerGvr: 1 });
  });

  it("typing another name never starts a request; Enter opens the hit", async () => {
    const loadObjects = vi.fn(async (req: ObjectListRequest) =>
      list(req.gvr === "apps/v1/deployments" ? [ent(req.gvr, "payments", "1/2"), ent(req.gvr, "checkout-api", "3/3")] : []),
    );
    const { props } = setup({ initialText: "pa", loadObjects });
    await waitFor(() => expect(loadObjects).toHaveBeenCalledTimes(7));
    for (const t of ["pay", "paym", "payments"]) type(t);
    await settle();
    expect(loadObjects).toHaveBeenCalledTimes(7);
    expect(await screen.findByText("Deployment · checkout · 1/2")).toBeTruthy();
    expect(active()?.textContent).toContain("payments");
    key("Enter");
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onRun).toHaveBeenCalledWith({
      id: "view.showResource",
      args: { gvr: "apps/v1/deployments", namespace: "checkout", select: "payments" },
    });
  });

  it("a new -n scope loads that namespace; requests stay ≤ GOTO_MAX_LISTS per opening", async () => {
    const loadObjects = vi.fn<(req: ObjectListRequest) => Promise<ObjectList>>(async () => list([]));
    setup({ initialText: "api -n a", loadObjects });
    await waitFor(() => expect(loadObjects).toHaveBeenCalledTimes(7));
    type("api -n b");
    await waitFor(() => expect(loadObjects).toHaveBeenCalledTimes(14));
    expect(loadObjects.mock.calls[7][0]).toEqual({ gvr: "v1/pods", namespace: "b", allNamespaces: false });
    type("api -n c");
    await waitFor(() => expect(loadObjects).toHaveBeenCalledTimes(GOTO_MAX_LISTS));
    expect(await screen.findByText("Search limit reached — reopen the palette to search more")).toBeTruthy();
    type("api -n d");
    await settle();
    expect(loadObjects).toHaveBeenCalledTimes(GOTO_MAX_LISTS);
  });

  it("errors show the IpcError reason or a generic text — never Error.message", async () => {
    const loadObjects = vi.fn(async (req: ObjectListRequest) => {
      if (req.gvr === "v1/services") throw new Error("Bearer SECRET-BODY");
      if (req.gvr === "v1/configmaps") throw { kind: "k8s", code: 403, reason: "forbidden", hint: "x" };
      return list([]);
    });
    setup({ initialText: "zz", loadObjects });
    expect(await screen.findByText("Can't list services — request failed")).toBeTruthy();
    expect(await screen.findByText("Can't list configmaps — forbidden")).toBeTruthy();
    expect(document.body.textContent).not.toContain("SECRET-BODY");
  });

  it("closing before the debounce never loads", async () => {
    const loadObjects = vi.fn<(req: ObjectListRequest) => Promise<ObjectList>>(async () => list([]));
    const { view } = setup({ initialText: "payments", loadObjects });
    view.unmount();
    await settle(GOTO_DEBOUNCE_MS * 3);
    expect(loadObjects).not.toHaveBeenCalled();
  });

  it("hostile object names render as text only", async () => {
    const loadObjects = vi.fn(async (req: ObjectListRequest) => list(req.gvr === "v1/configmaps" ? [ent(req.gvr, EVIL)] : []));
    setup({ initialText: "cm img", loadObjects });
    expect(await screen.findByText(EVIL)).toBeTruthy();
    expect(screen.getByTestId("palette-list").querySelector("img")).toBeNull();
  });
});

describe("CommandPalette — recent, pin key, scope (CS-16b)", () => {
  const entry: RecentEntry = {
    clusterId: "prod-eu-west",
    key: "k1",
    label: "payments",
    detail: "deployments · checkout",
    request: { id: "view.showResource", args: { gvr: "apps/v1/deployments", namespace: "checkout", select: "payments" } },
  };

  it("recent entries come first on empty text and run on Enter", async () => {
    const { props } = setup({ recent: { pinned: [], recent: [entry] } });
    expect(items()[0].getAttribute("data-key")).toBe("recent:k1");
    expect(active()?.getAttribute("data-key")).toBe("recent:k1");
    key("Enter");
    expect(props.onRun).toHaveBeenCalledWith(entry.request);
  });

  it("Ctrl/Cmd+Enter toggles the pin of the active item and keeps the palette open", async () => {
    const onTogglePin = vi.fn();
    const spy = vi.fn();
    window.addEventListener("keydown", spy);
    try {
      const { props } = setup({ recent: { pinned: [], recent: [entry] }, onTogglePin });
      key("Enter", { ctrlKey: true });
      expect(onTogglePin).toHaveBeenCalledWith(entry.request);
      key("Enter", { metaKey: true });
      expect(onTogglePin).toHaveBeenCalledTimes(2);
      expect(props.onRun).not.toHaveBeenCalled();
      expect(props.onClose).not.toHaveBeenCalled();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", spy);
    }
  });

  it("without onTogglePin, Ctrl+Enter runs as before", async () => {
    const { props } = setup({ recent: { pinned: [], recent: [entry] } });
    key("Enter", { ctrlKey: true });
    expect(props.onRun).toHaveBeenCalledWith(entry.request);
  });

  it("scope: :ns reopens the scoped kind", async () => {
    const { props } = setup({ initialText: ":ns ", scope: { namespace: null, gvr: "apps/v1/deployments" } });
    await screen.findByText("kube-system");
    type(":ns kube");
    key("Enter");
    expect(props.onRun).toHaveBeenCalledWith({
      id: "view.showResource",
      args: { gvr: "apps/v1/deployments", namespace: "kube-system" },
    });
  });
});
