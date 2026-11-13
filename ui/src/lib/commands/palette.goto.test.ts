/**
 * CS-16b acceptance — palette go-to: object hits, pasted paths, recent +
 * pinned, breadcrumb scope (ui-shell §5.1 UXR-26/27, UXR-10/21;
 * openspec/changes/cs-16b-resource-goto/design.md §Palette items).
 */
import { describe, expect, it } from "vitest";
import { buildKindIndex } from "../discovery/kinds";
import { MOCK_DISCOVERY } from "../discovery/fixtures";
import { DEFAULT_KEYBINDINGS } from "./keybindings";
import {
  GOTO_KIND_HITS,
  GOTO_MAX_OBJECT_ITEMS,
  SECRETS_GVR,
  objectListKey,
  type ObjectEntry,
  type ObjectListRequest,
  type ObjectLoad,
} from "./goto";
import {
  MAX_PALETTE_ITEMS,
  objectQueryOf,
  objectWanted,
  paletteItems,
  paletteNeeds,
  type PaletteInput,
  type PaletteItem,
} from "./palette";
import type { RecentEntry } from "./recent";
import { COMMANDS, type CommandId } from "./registry";

const INDEX = buildKindIndex(MOCK_DISCOVERY);
const EVIL = '<img src=x onerror="alert(1)">';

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

const req = (gvr: string, namespace: string | null = "checkout", allNamespaces = false): ObjectListRequest => ({
  gvr,
  namespace,
  allNamespaces,
});
const ent = (gvr: string, name: string, status = "", namespace: string | null = "checkout"): ObjectEntry => ({
  gvr,
  namespace,
  name,
  status,
});
/** Loads map: every wanted list of `text` settled `ok` with the given entries (others empty). */
function loaded(text: string, entries: ObjectEntry[], over: Partial<PaletteInput> = {}, truncated = false) {
  const m = new Map<string, ObjectLoad>();
  for (const r of objectWanted(input(text, over))) {
    m.set(objectListKey(r), {
      request: r,
      state: "ok",
      list: { entries: entries.filter((e) => e.gvr === r.gvr), truncated },
    });
  }
  return m;
}
const keys = (items: PaletteItem[]) => items.map((i) => i.key);
const objKey = (gvr: string, ns: string | null, name: string) => `obj:${JSON.stringify([gvr, ns, name])}`;

const PODS = [
  ent("v1/pods", "checkout-api-7d9f8b6c4-x2k9p", "Running"),
  ent("v1/pods", "payments-5b7c9d-crash", "CrashLoopBackOff"),
];
const DEPLOYS = [ent("apps/v1/deployments", "checkout-api", "3/3"), ent("apps/v1/deployments", "payments", "1/2")];

describe("objectQueryOf / objectWanted / paletteNeeds", () => {
  it("routes plain and jump text to the go-to grammar", () => {
    expect(objectQueryOf("nginx")).toMatchObject({ name: "nginx", bare: true });
    expect(objectQueryOf(":po nginx")).toMatchObject({ kindToken: "po", name: "nginx" });
    expect(objectQueryOf(":po")).toBeNull();
    expect(objectQueryOf(">nginx")).toBeNull();
    expect(objectQueryOf("")).toBeNull();
    expect(objectQueryOf("v1/pods")).toBeNull();
    expect(objectQueryOf("api -n")).toBeNull();
  });

  it("wanted lists follow the query, the scope and discovery", () => {
    expect(objectWanted(input("nginx"))).toHaveLength(7);
    expect(objectWanted(input("nginx"))[0]).toEqual(req("v1/pods"));
    expect(objectWanted(input("nginx", { scope: { namespace: "web", gvr: null } }))[0]).toEqual(req("v1/pods", "web"));
    expect(objectWanted(input(":po nginx", { kinds: { state: "idle" } }))).toEqual([req("v1/pods")]);
    expect(objectWanted(input("n"))).toEqual([]);
    expect(objectWanted(input("deploy/api"))).toEqual([]);
  });

  it("object jumps need the kinds loader", () => {
    expect(paletteNeeds(":po nginx")).toEqual({ namespaces: false, kinds: true });
    expect(paletteNeeds(":deploy/api")).toEqual({ namespaces: false, kinds: true });
  });
});

describe("object hits (bare name, Ctrl+P)", () => {
  it("mixes kinds: name · kind · namespace · status; Enter opens inspector or the selected row", () => {
    const text = "payments";
    const items = paletteItems(input(text, { objects: loaded(text, [...PODS, ...DEPLOYS]) }));
    const pod = items.find((i) => i.key === objKey("v1/pods", "checkout", "payments-5b7c9d-crash"));
    expect(pod).toEqual({
      key: objKey("v1/pods", "checkout", "payments-5b7c9d-crash"),
      label: "payments-5b7c9d-crash",
      detail: "Pod · checkout · CrashLoopBackOff",
      keybinding: null,
      request: { id: "resource.openInspector", args: { namespace: "checkout", name: "payments-5b7c9d-crash" } },
      fill: null,
    });
    const deploy = items.find((i) => i.key === objKey("apps/v1/deployments", "checkout", "payments"));
    expect(deploy).toMatchObject({
      label: "payments",
      detail: "Deployment · checkout · 1/2",
      request: { id: "view.showResource", args: { gvr: "apps/v1/deployments", namespace: "checkout", select: "payments" } },
    });
    // Exact name first (equal > prefix > substring > subsequence).
    const objs = items.filter((i) => i.key.startsWith("obj:"));
    expect(objs[0].label).toBe("payments");
    expect(objs.map((i) => i.label)).not.toContain("checkout-api");
  });

  it("kind hits stay first but are capped when object search runs", () => {
    const text = "es";
    const items = paletteItems(input(text, { objects: loaded(text, [ent("v1/services", "es-proxy")]) }));
    const kindIdx = items.map((i, n) => (i.key.startsWith("kind:") ? n : -1)).filter((n) => n >= 0);
    const firstObj = items.findIndex((i) => i.key.startsWith("obj:"));
    expect(kindIdx.length).toBeGreaterThan(0);
    expect(kindIdx.length).toBeLessThanOrEqual(GOTO_KIND_HITS);
    expect(firstObj).toBeGreaterThan(Math.max(...kindIdx));
    expect(items[firstObj]).toMatchObject({ label: "es-proxy", detail: "Service · checkout" });
  });

  it("object search off ⇒ a bare word is exactly CS-16a", () => {
    expect(paletteItems(input("qqqzzz"))).toEqual([
      { key: "kinds:none", label: "No resource type matches", detail: "", keybinding: null, request: null, fill: null },
    ]);
    expect(keys(paletteItems(input("cm"))).some((k) => k.startsWith("obj"))).toBe(false);
  });

  it("status rows: searching, per-kind error (reason only), truncated, none", () => {
    const text = "zzzz";
    const searching = paletteItems(input(text, { objects: new Map() }));
    expect(searching.find((i) => i.key === "objects:loading")?.label).toBe("Searching objects…");

    const m = loaded(text, []);
    const svc = req("v1/services");
    m.set(objectListKey(svc), { request: svc, state: "error", reason: "forbidden" });
    const errored = paletteItems(input(text, { objects: m }));
    expect(errored.find((i) => i.key === "objects:error:v1/services")).toMatchObject({
      label: "Can't list services — forbidden",
      request: null,
    });
    expect(errored.some((i) => i.key === "objects:loading")).toBe(false);

    const none = paletteItems(input(text, { objects: loaded(text, []) }));
    expect(none[none.length - 1]).toEqual({
      key: "objects:none",
      label: "No object matches",
      detail: "",
      keybinding: null,
      request: null,
      fill: null,
    });

    const cut = paletteItems(input("pay", { objects: loaded("pay", DEPLOYS, {}, true) }));
    expect(cut.find((i) => i.key === "objects:truncated")?.label).toBe(
      "Some lists are cut at 200 rows — narrow with -n or a kind",
    );
  });

  it("the per-opening request cap is reported instead of searching forever", () => {
    const items = paletteItems(input("zzzz", { objects: new Map(), objectsCapped: true }));
    expect(items.some((i) => i.key === "objects:loading")).toBe(false);
    expect(items.find((i) => i.key === "objects:capped")?.label).toBe(
      "Search limit reached — reopen the palette to search more",
    );
  });

  it("Secrets: name and namespace only", () => {
    const text = "secret db";
    const items = paletteItems(input(text, { objects: loaded(text, [ent(SECRETS_GVR, "db-creds")]) }));
    expect(items[0]).toMatchObject({
      label: "db-creds",
      detail: "Secret · checkout",
      request: { id: "view.showResource", args: { gvr: SECRETS_GVR, namespace: "checkout", select: "db-creds" } },
    });
  });

  it("hostile names stay plain strings; keys stay unique across namespaces; lists are capped", () => {
    const many = Array.from({ length: 80 }, (_, i) => ent("v1/configmaps", `cfg-${i}`, "", i % 2 ? "a" : "b"));
    const text = "cm -A cfg";
    const items = paletteItems(
      input(text, { objects: loaded(text, [...many, ent("v1/configmaps", EVIL, "", "a")]) }),
    );
    expect(items.length).toBeLessThanOrEqual(MAX_PALETTE_ITEMS);
    expect(items.filter((i) => i.key.startsWith("obj:")).length).toBeLessThanOrEqual(GOTO_MAX_OBJECT_ITEMS);
    expect(new Set(keys(items)).size).toBe(items.length);
    const evilText = "cm -A img";
    const evil = paletteItems(input(evilText, { objects: loaded(evilText, [ent("v1/configmaps", EVIL, "", "a")]) }));
    expect(evil[0].label).toBe(EVIL);
  });
});

describe("<kind> <name>, -n, -A", () => {
  it(":po nginx narrows to pods (superseding the CS-16a error)", () => {
    const text = ":po pay";
    const items = paletteItems(input(text, { objects: loaded(text, [...PODS, ...DEPLOYS]) }));
    expect(items.filter((i) => i.key.startsWith("obj:")).map((i) => i.label)).toEqual(["payments-5b7c9d-crash"]);
  });

  it("a kind with no name lists its objects; -n picks the namespace", () => {
    const text = "deploy -n checkout";
    const items = paletteItems(input(text, { objects: loaded(text, DEPLOYS) }));
    expect(items.filter((i) => i.key.startsWith("obj:")).map((i) => i.label)).toEqual(["checkout-api", "payments"]);
  });

  it("unknown or loading kinds say so", () => {
    expect(paletteItems(input("qqqzzz api", { objects: new Map() }))).toEqual([
      { key: "kinds:none", label: "No resource type matches", detail: "", keybinding: null, request: null, fill: null },
    ]);
    expect(
      keys(paletteItems(input("deploy api", { objects: new Map(), kinds: { state: "loading" } }))),
    ).toContain("kinds:loading");
    expect(paletteItems(input(":qqqzzz api", { objects: new Map() }))).toEqual([
      { key: "kinds:none", label: "No resource type matches", detail: "", keybinding: null, request: null, fill: null },
    ]);
    expect(keys(paletteItems(input(":deploy api", { objects: new Map(), kinds: { state: "loading" } })))).toEqual([
      "kinds:loading",
    ]);
  });

  it("object search off ⇒ one inert row for kind-qualified queries", () => {
    expect(paletteItems(input(":po nginx"))).toEqual([
      { key: "objects:off", label: "Object search is not available", detail: "", keybinding: null, request: null, fill: null },
    ]);
  });

  it("grammar errors are one inert row", () => {
    expect(paletteItems(input("api -n", { objects: new Map() }))).toEqual([
      { key: "error", label: "expected a namespace after -n", detail: "", keybinding: null, request: null, fill: null },
    ]);
  });
});

describe("pasted paths (exact — open directly, no list)", () => {
  it("pod/nginx-abc -n web → inspector, even before discovery", () => {
    const items = paletteItems(input("pod/nginx-abc -n web", { kinds: { state: "loading" } }));
    expect(items).toEqual([
      {
        key: "goto:v1/pods",
        label: "nginx-abc",
        detail: "Pod · web",
        keybinding: null,
        request: { id: "resource.openInspector", args: { namespace: "web", name: "nginx-abc" } },
        fill: null,
      },
    ]);
  });

  it("kind.group/name → the table with the row selected, in the current namespace", () => {
    expect(paletteItems(input("deployment.apps/payments"))).toEqual([
      {
        key: "goto:apps/v1/deployments",
        label: "payments",
        detail: "Deployment · checkout",
        keybinding: null,
        request: { id: "view.showResource", args: { gvr: "apps/v1/deployments", namespace: "checkout", select: "payments" } },
        fill: null,
      },
    ]);
    expect(paletteItems(input("no/node-eu-1a-1"))[0]).toMatchObject({
      detail: "Node · cluster",
      request: { id: "view.showResource", args: { gvr: "v1/nodes", namespace: "*", select: "node-eu-1a-1" } },
    });
  });

  it("explains what is missing", () => {
    expect(keys(paletteItems(input("deploy/api", { kinds: { state: "loading" } })))).toEqual(["kinds:loading"]);
    expect(keys(paletteItems(input("qqqzzz/api")))).toEqual(["kinds:none"]);
    expect(paletteItems(input("pod/x -A"))).toEqual([
      { key: "goto:ns", label: "Add -n <namespace> to open a pod", detail: "", keybinding: null, request: null, fill: null },
    ]);
  });

  it("ctx/ns/kind/name on the window's context opens directly", () => {
    expect(paletteItems(input("prod-eu-west/web/pod/nginx-abc"))[0].request).toEqual({
      id: "resource.openInspector",
      args: { namespace: "web", name: "nginx-abc" },
    });
  });

  it("another context: only offer the user's context switch (never chained, DECISIONS #34)", () => {
    expect(paletteItems(input("kind-k8x-test/web/pod/nginx-abc"))).toEqual([
      {
        key: "ctx:kind-k8x-test",
        label: "Switch to context kind-k8x-test",
        detail: "then paste again",
        keybinding: null,
        request: { id: "workbench.switchContext", args: { context: "kind-k8x-test" } },
        fill: null,
      },
    ]);
    expect(paletteItems(input("nope/web/pod/nginx-abc"))).toEqual([
      { key: "goto:context", label: "Unknown context", detail: "", keybinding: null, request: null, fill: null },
    ]);
  });

  it("needs a connected cluster", () => {
    expect(keys(paletteItems(input("pod/x -n web", { isEnabled: () => false })))).toEqual(["connect"]);
  });
});

describe("recent + pinned (empty text)", () => {
  // Literal entries (shape of recent.ts) — this file does not depend on recentEntryOf.
  const pinnedOne: RecentEntry = {
    clusterId: "prod-eu-west",
    key: "k-pin",
    label: "payments",
    detail: "deployments · checkout",
    request: { id: "view.showResource", args: { gvr: "apps/v1/deployments", namespace: "checkout", select: "payments" } },
  };
  const recentOne: RecentEntry = {
    clusterId: "prod-eu-west",
    key: "k-recent",
    label: "configmaps",
    detail: "checkout",
    request: { id: "view.showResource", args: { gvr: "v1/configmaps", namespace: "checkout" } },
  };

  it("pinned, then recent, then the CS-16a kinds list", () => {
    const items = paletteItems(input("", { recent: { pinned: [pinnedOne], recent: [recentOne] } }));
    expect(items[0]).toEqual({
      key: `pin:${pinnedOne.key}`,
      label: "payments",
      detail: "pinned · deployments · checkout",
      keybinding: null,
      request: pinnedOne.request,
      fill: null,
    });
    expect(items[1]).toMatchObject({ key: `recent:${recentOne.key}`, label: "configmaps", detail: "checkout" });
    expect(items[2].key.startsWith("kind:")).toBe(true);
  });

  it("only on empty text and only when connected", () => {
    const recent = { pinned: [pinnedOne], recent: [recentOne] };
    expect(keys(paletteItems(input("cm", { recent }))).some((k) => k.startsWith("recent:") || k.startsWith("pin:"))).toBe(false);
    expect(keys(paletteItems(input("", { recent, isEnabled: () => false })))).toEqual(["connect"]);
  });
});

describe("breadcrumb scope", () => {
  it(":ns with scope.gvr reopens the same kind in the chosen namespace", () => {
    const items = paletteItems(input(":ns ", { scope: { namespace: null, gvr: "apps/v1/deployments" } }));
    expect(items[0].request).toEqual({ id: "view.showResource", args: { gvr: "apps/v1/deployments", namespace: "*" } });
    expect(items.find((i) => i.label === "kube-system")?.request).toEqual({
      id: "view.showResource",
      args: { gvr: "apps/v1/deployments", namespace: "kube-system" },
    });
    const manual = paletteItems(input(":ns team-a", { scope: { namespace: null, gvr: "apps/v1/deployments" } }));
    expect(manual.find((i) => i.key === "ns:manual")?.request).toEqual({
      id: "view.showResource",
      args: { gvr: "apps/v1/deployments", namespace: "team-a" },
    });
    const pods = paletteItems(input(":ns ", { scope: { namespace: null, gvr: "v1/pods" } }));
    expect(pods[0].request).toEqual({ id: "workbench.switchNamespace", args: { namespace: "*" } });
  });

  it("scope.namespace is kept when choosing a kind", () => {
    const scope = { namespace: "web", gvr: null };
    expect(paletteItems(input("cm", { scope }))[0].request).toEqual({
      id: "view.showResource",
      args: { gvr: "v1/configmaps", namespace: "web" },
    });
    expect(paletteItems(input("pod", { scope }))[0].request).toEqual({ id: "view.showWorkloads", args: { namespace: "web" } });
    expect(paletteItems(input("no", { scope }))[0].request).toEqual({
      id: "view.showResource",
      args: { gvr: "v1/nodes", namespace: "*" },
    });
  });
});
