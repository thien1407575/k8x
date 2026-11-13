/**
 * CS-16a acceptance — palette model (ui-shell §5.1/§6.3/§13.11, UXR-3/15/26;
 * openspec/changes/cs-16a-palette-registry/design.md §Palette items).
 */
import { describe, expect, it } from "vitest";
import { buildKindIndex } from "../discovery/kinds";
import { MOCK_DISCOVERY } from "../discovery/fixtures";
import { DEFAULT_KEYBINDINGS } from "./keybindings";
import {
  MAX_PALETTE_ITEMS,
  fuzzyScore,
  paletteItems,
  paletteMode,
  paletteNeeds,
  type PaletteInput,
  type PaletteItem,
} from "./palette";
import { COMMANDS, type CommandId } from "./registry";

const INDEX = buildKindIndex(MOCK_DISCOVERY);

function input(text: string, over: Partial<PaletteInput> = {}): PaletteInput {
  return {
    text,
    commands: COMMANDS,
    isEnabled: (id: CommandId) => id !== "table.filter" && id !== "table.filter.clear",
    keybindings: DEFAULT_KEYBINDINGS,
    isMac: false,
    contexts: ["kind-k8x-test", "prod-eu-west"],
    currentContext: "prod-eu-west",
    currentNamespace: "checkout",
    namespaces: { state: "ok", names: ["checkout", "default", "kube-system"], truncated: false },
    kinds: { state: "ok", index: INDEX },
    ...over,
  };
}

const actionable = (items: PaletteItem[]) => items.filter((i) => i.request !== null || i.fill !== null);
const labels = (items: PaletteItem[]) => items.map((i) => i.label);

describe("paletteMode / paletteNeeds", () => {
  it("routes by the first non-space character", () => {
    expect(paletteMode(">")).toBe("command");
    expect(paletteMode("  > back")).toBe("command");
    expect(paletteMode(":po")).toBe("jump");
    expect(paletteMode("")).toBe("kinds");
    expect(paletteMode("deploy")).toBe("kinds");
  });

  it("asks for loaders only where needed", () => {
    expect(paletteNeeds(">")).toEqual({ namespaces: false, kinds: false });
    expect(paletteNeeds(":ns ")).toEqual({ namespaces: true, kinds: false });
    expect(paletteNeeds(":ctx ")).toEqual({ namespaces: false, kinds: false });
    expect(paletteNeeds(":")).toEqual({ namespaces: false, kinds: false });
    expect(paletteNeeds(":deploy")).toEqual({ namespaces: false, kinds: true });
    expect(paletteNeeds(":po")).toEqual({ namespaces: false, kinds: true });
    expect(paletteNeeds("")).toEqual({ namespaces: false, kinds: true });
  });
});

describe("fuzzyScore", () => {
  it("orders equal > prefix > substring > subsequence; null when no match", () => {
    const equal = fuzzyScore("back", "back");
    const prefix = fuzzyScore("back", "background");
    const sub = fuzzyScore("back", "go back");
    const seq = fuzzyScore("gbk", "go back");
    expect(equal).not.toBeNull();
    expect(prefix).not.toBeNull();
    expect(sub).not.toBeNull();
    expect(seq).not.toBeNull();
    expect(equal as number).toBeGreaterThan(prefix as number);
    expect(prefix as number).toBeGreaterThan(sub as number);
    expect(sub as number).toBeGreaterThan(seq as number);
    expect(fuzzyScore("xyz", "go back")).toBeNull();
    expect(fuzzyScore("", "anything")).toBe(0);
    expect(fuzzyScore("BACK", "Go Back")).not.toBeNull();
  });
});

describe("command mode", () => {
  it("lists enabled, argument-free commands except the palette openers", () => {
    const items = paletteItems(input(">"));
    const ids = items.map((i) => i.request?.id);
    expect(ids).toContain("workbench.navigateBack");
    expect(ids).toContain("workbench.switchNamespace");
    expect(ids).toContain("workbench.showKeybindings");
    expect(ids).not.toContain("workbench.showPalette");
    expect(ids).not.toContain("workbench.quickOpen");
    expect(ids).not.toContain("view.showResource");
    expect(ids).not.toContain("resource.openInspector");
    expect(ids).not.toContain("table.filter");
    for (const i of items) {
      expect(i.request?.args).toEqual({});
      expect(i.key).toBe(`cmd:${i.request?.id}`);
      expect(i.fill).toBeNull();
    }
  });

  it("shows category and keybinding", () => {
    const ns = paletteItems(input(">")).find((i) => i.request?.id === "workbench.switchNamespace");
    expect(ns).toMatchObject({ label: "Switch Namespace…", detail: "Workbench", keybinding: "Ctrl+Shift+N" });
    const mac = paletteItems(input(">", { isMac: true })).find((i) => i.request?.id === "workbench.switchNamespace");
    expect(mac?.keybinding).toBe("Cmd+Shift+N");
  });

  it("fuzzy-filters by title, best first", () => {
    const items = paletteItems(input("> go back"));
    expect(items[0].request?.id).toBe("workbench.navigateBack");
    expect(labels(paletteItems(input(">togpan")))).toContain("Toggle Bottom Panel");
  });

  it("hides disabled commands", () => {
    const items = paletteItems(input(">", { isEnabled: (id) => id === "workbench.navigateBack" }));
    expect(items.map((i) => i.request?.id)).toEqual(["workbench.navigateBack"]);
  });

  it("says so when nothing matches", () => {
    const items = paletteItems(input("> qqqqzzzz"));
    expect(items).toEqual([
      { key: "none", label: "No matching commands", detail: "", keybinding: null, request: null, fill: null },
    ]);
  });
});

describe("jump mode", () => {
  it("bare : offers fill hints", () => {
    const items = paletteItems(input(":"));
    expect(items.map((i) => [i.label, i.fill])).toEqual([
      [":po", ":po"],
      [":ctx", ":ctx "],
      [":ns", ":ns "],
    ]);
    expect(items.every((i) => i.request === null)).toBe(true);
  });

  // SUPERSEDED input by CS-16b (intentional — openspec/changes/cs-16b-resource-goto/
  // design.md §"Intentional supersedes" S2): `:po nginx` is no longer a parser
  // error; the same rule is asserted with an input that still is one.
  it("parser errors become one inert item", () => {
    const items = paletteItems(input(":ns a b"));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: "expected one namespace", request: null, fill: null });
  });

  it(":ctx lists contexts, fuzzy-filtered, marking the current one", () => {
    const all = paletteItems(input(":ctx "));
    expect(labels(all)).toEqual(["kind-k8x-test", "prod-eu-west"]);
    expect(all[1].detail).toBe("current");
    expect(all[0].request).toEqual({ id: "workbench.switchContext", args: { context: "kind-k8x-test" } });
    expect(labels(paletteItems(input(":ctx prod")))).toEqual(["prod-eu-west"]);
    expect(actionable(paletteItems(input(":ctx nomatch")))).toEqual([]);
  });

  it(":ns lists All namespaces + names, best match first", () => {
    const all = paletteItems(input(":ns "));
    expect(labels(all)).toEqual(["All namespaces", "checkout", "default", "kube-system"]);
    expect(all[0].request).toEqual({ id: "workbench.switchNamespace", args: { namespace: "*" } });
    expect(all[1].detail).toBe("current");
    const kube = paletteItems(input(":ns kube"));
    expect(kube[0].request).toEqual({ id: "workbench.switchNamespace", args: { namespace: "kube-system" } });
    expect(labels(paletteItems(input(":ns *")))[0]).toBe("All namespaces");
  });

  it(":ns accepts a typed name that is not listed (UXR-3: no list permission)", () => {
    const items = paletteItems(input(":ns team-a"));
    const manual = items.find((i) => i.key === "ns:manual");
    expect(manual).toMatchObject({
      label: "Use namespace team-a",
      request: { id: "workbench.switchNamespace", args: { namespace: "team-a" } },
    });
    expect(paletteItems(input(":ns default")).some((i) => i.key === "ns:manual")).toBe(false);
  });

  it(":ns shows loading / error / truncated status and still allows typing", () => {
    const loading = paletteItems(input(":ns team-a", { namespaces: { state: "loading" } }));
    expect(loading.find((i) => i.key === "ns:loading")?.label).toBe("Loading namespaces…");
    expect(loading.find((i) => i.key === "ns:manual")?.request?.args).toEqual({ namespace: "team-a" });
    const idle = paletteItems(input(":ns ", { namespaces: { state: "idle" } }));
    expect(idle.some((i) => i.key === "ns:loading")).toBe(true);
    const err = paletteItems(input(":ns ", { namespaces: { state: "error", reason: "forbidden" } }));
    const errItem = err.find((i) => i.key === "ns:error");
    expect(errItem).toMatchObject({ label: "Can't list namespaces — forbidden", detail: "Type a namespace name", request: null });
    const cut = paletteItems(
      input(":ns ", { namespaces: { state: "ok", names: ["a"], truncated: true } }),
    );
    expect(cut[cut.length - 1].key).toBe("ns:truncated");
  });

  it(":ns rejects invalid names", () => {
    const items = paletteItems(input(":ns Bad_Name"));
    expect(items.find((i) => i.key === "ns:invalid")).toMatchObject({ label: "Not a valid namespace name", request: null });
    expect(items.some((i) => i.key === "ns:manual")).toBe(false);
  });

  it(":ns needs a connected cluster", () => {
    const items = paletteItems(input(":ns ", { isEnabled: (id) => id !== "workbench.switchNamespace" }));
    expect(items).toEqual([
      { key: "connect", label: "Connect to a cluster first", detail: "", keybinding: null, request: null, fill: null },
    ]);
  });

  it(":po opens Pods even before discovery loads", () => {
    const items = paletteItems(input(":po", { kinds: { state: "loading" } }));
    expect(items[0]).toMatchObject({ label: "Pod", request: { id: "view.showWorkloads", args: {} } });
    expect(items.some((i) => i.key === "kinds:loading")).toBe(true);
    const ready = paletteItems(input(":pods"));
    expect(ready.filter((i) => i.request?.id === "view.showWorkloads")).toHaveLength(1);
  });

  it(":<kind> resolves through discovery to view.showResource", () => {
    const items = paletteItems(input(":deploy"));
    expect(items[0]).toMatchObject({
      label: "Deployment",
      detail: "apps/v1 · namespaced",
      request: { id: "view.showResource", args: { gvr: "apps/v1/deployments" } },
    });
    const nodes = paletteItems(input(":no"));
    expect(nodes[0]).toMatchObject({
      label: "Node",
      detail: "v1 · cluster",
      request: { id: "view.showResource", args: { gvr: "v1/nodes", namespace: "*" } },
    });
  });

  it("ambiguous CRD kinds show the group-qualified label", () => {
    const items = paletteItems(input(":certificate"));
    expect(labels(items)).toContain("Certificate (cert-manager.io)");
    expect(labels(items)).toContain("Certificate (example.io)");
  });

  it("reports discovery errors and no-match", () => {
    expect(
      paletteItems(input(":deploy", { kinds: { state: "error", reason: "aggregated discovery unsupported" } })).find(
        (i) => i.key === "kinds:error",
      )?.label,
    ).toBe("Can't load resource types — aggregated discovery unsupported");
    expect(paletteItems(input(":qqqzzz"))).toEqual([
      { key: "kinds:none", label: "No resource type matches", detail: "", keybinding: null, request: null, fill: null },
    ]);
  });
});

describe("kinds mode (Ctrl+P quick open)", () => {
  it("searches resource types with the CS-13a-1 ranking", () => {
    const items = paletteItems(input("cm"));
    expect(items[0]).toMatchObject({ label: "ConfigMap", request: { id: "view.showResource", args: { gvr: "v1/configmaps" } } });
    const pods = paletteItems(input("pod"));
    expect(pods[0].request).toEqual({ id: "view.showWorkloads", args: {} });
  });

  it("empty text lists the first kinds, capped", () => {
    const items = paletteItems(input(""));
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(MAX_PALETTE_ITEMS);
  });

  it("needs a connected cluster", () => {
    const items = paletteItems(input("cm", { isEnabled: () => false }));
    expect(items).toEqual([
      { key: "connect", label: "Connect to a cluster first", detail: "", keybinding: null, request: null, fill: null },
    ]);
  });
});

describe("bounds and keys", () => {
  it("caps every list and keeps keys unique", () => {
    const names = Array.from({ length: 300 }, (_, i) => `ns-${i}`);
    for (const text of [">", ":ns ", ":ctx ", "", ":"]) {
      const items = paletteItems(
        input(text, {
          namespaces: { state: "ok", names, truncated: false },
          contexts: names,
        }),
      );
      expect(items.length, text).toBeLessThanOrEqual(MAX_PALETTE_ITEMS);
      expect(new Set(items.map((i) => i.key)).size, text).toBe(items.length);
    }
  });
});
