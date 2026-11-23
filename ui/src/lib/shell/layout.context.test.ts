/**
 * CS-31 (31-3 component pass) acceptance — per-context layout projection:
 * `snapshotContextLayout` (what is persisted) and `restoreContextLayout`
 * (untrusted file content -> shell state). design.md §2.2/§5, feature.md
 * B1-B3/B5/B7/B14, threat model T1/T2/T4/T5; tasks.md OQ-9 (zone rule), OQ-20.
 * Planner-owned — READ-ONLY for implementers (escalate after 2 CI failures).
 *
 * Interface note (tasks.md OQ-20): `restoreContextLayout(raw, windowClusterId)`
 * takes the window's cluster as a 2nd argument — restored tabs carry none.
 * The existing `snapshotLayout` / `restoreLayout` and their tests are untouched.
 */
import { describe, expect, it } from "vitest";
import { LAYOUT_SAVE_DEBOUNCE_MS, restoreContextLayout, snapshotContextLayout } from "./layout";
import {
  MAX_TABS_PER_ZONE,
  initialShellState,
  openOutcome,
  shellReducer,
  type OpenRequest,
  type ShellState,
} from "./shellStore";

const CLUSTER = "prod-eu";

function open(state: ShellState, over: Partial<OpenRequest> & Pick<OpenRequest, "kind" | "target">): ShellState {
  return openOutcome(state, { clusterId: CLUSTER, namespace: "*", ...over }).state;
}

/** main: pinned deployments, unpinned pods; bottom: pinned yaml; right: pinned inspector; stale other-cluster pin; pinned logs session. */
function sample(): ShellState {
  let s = initialShellState();
  s = open(s, { kind: "resources", target: "apps/v1/deployments", pinned: true });
  s = open(s, { kind: "workloads", target: "v1/pods", namespace: "checkout" });
  s = open(s, { kind: "yaml", target: "pod/api-1", namespace: "checkout", zone: "bottom", pinned: true });
  s = open(s, { kind: "inspector", target: "pod/api-1", namespace: "checkout", zone: "right", pinned: true });
  s = open(s, { kind: "resources", target: "v1/services", clusterId: "kind-other", pinned: true });
  s = open(s, { kind: "logs", target: "pod/api-1", namespace: "checkout", pinned: true, sessionId: "s-1" });
  return s;
}

describe("snapshotContextLayout (what is persisted)", () => {
  it("keeps only pinned tabs outside the right zone that belong to the window's cluster, main before bottom, in tab order", () => {
    const layout = snapshotContextLayout(sample(), CLUSTER);
    expect(layout.tabs).toEqual([
      { kind: "resources", namespace: "*", target: "apps/v1/deployments", zone: "main", group: 0 },
      { kind: "logs", namespace: "checkout", target: "pod/api-1", zone: "main", group: 0 },
      { kind: "yaml", namespace: "checkout", target: "pod/api-1", zone: "bottom", group: 0 },
    ]);
  });

  it("never writes unpinned tabs, right-zone (Inspector) pins or tabs pinned to another cluster", () => {
    const layout = snapshotContextLayout(sample(), CLUSTER);
    const targets = layout.tabs.map((t) => t.target);
    expect(targets).not.toContain("v1/pods"); // unpinned
    expect(targets).not.toContain("v1/services"); // pinned to kind-other (keepTabs stale tab, OQ-5)
    expect(layout.tabs.some((t) => t.zone === "right")).toBe(false);
    expect(snapshotContextLayout(sample(), "kind-other").tabs).toEqual([
      { kind: "resources", namespace: "*", target: "v1/services", zone: "main", group: 0 },
    ]);
  });

  it("each entry is exactly kind/namespace/target/zone/group - no id, cluster, session or route", () => {
    for (const tab of snapshotContextLayout(sample(), CLUSTER).tabs) {
      expect(Object.keys(tab).sort()).toEqual(["group", "kind", "namespace", "target", "zone"]);
    }
    expect(JSON.stringify(snapshotContextLayout(sample(), CLUSTER))).not.toMatch(/s-1|a-\d|prod-eu/);
  });

  it("carries zone visibility and the split; a window without a split writes split null", () => {
    let s = sample();
    expect(snapshotContextLayout(s, CLUSTER)).toMatchObject({ bottomVisible: true, rightVisible: true, split: null });
    s = shellReducer(shellReducer(s, { type: "toggleZone", zone: "right" }), { type: "toggleZone", zone: "bottom" });
    s = shellReducer(s, { type: "splitMain", orientation: "vertical" });
    s = shellReducer(s, { type: "setSplitRatio", ratio: 640 });
    expect(snapshotContextLayout(s, CLUSTER)).toMatchObject({
      bottomVisible: false,
      rightVisible: false,
      split: { orientation: "vertical", ratio: 640 },
    });
  });

  it("main tabs carry their group while split; bottom tabs and unsplit tabs are always group 0", () => {
    let s = sample();
    s = shellReducer(s, { type: "splitMain", orientation: "horizontal" });
    s = shellReducer(s, { type: "moveToGroup", id: "a-1", group: 1 });
    // order inside main depends on how moveToGroup places the tab (shellStore.split.test.ts pins the group order) - compare sorted
    const grouped = snapshotContextLayout(s, CLUSTER)
      .tabs.map((t) => `${t.zone}|${t.target}|${t.group}`)
      .sort();
    expect(grouped).toEqual(["bottom|pod/api-1|0", "main|apps/v1/deployments|1", "main|pod/api-1|0"]);
    const merged = shellReducer(s, { type: "unsplitMain" });
    expect(snapshotContextLayout(merged, CLUSTER).tabs.every((t) => t.group === 0)).toBe(true);
  });

  it("is deterministic (equal projections are deep-equal: the debounce relies on it) and does not mutate the state", () => {
    const s = sample();
    const before = JSON.stringify(s);
    expect(snapshotContextLayout(s, CLUSTER)).toEqual(snapshotContextLayout(s, CLUSTER));
    expect(JSON.stringify(s)).toBe(before);
  });

  it("an empty shell projects the default layout", () => {
    expect(snapshotContextLayout(initialShellState(), CLUSTER)).toEqual({
      bottomVisible: true,
      rightVisible: true,
      split: null,
      tabs: [],
    });
  });
});

const tab = (over: Record<string, unknown> = {}) => ({
  kind: "resources",
  namespace: "*",
  target: "apps/v1/deployments",
  zone: "main",
  group: 0,
  ...over,
});
const wire = (over: Record<string, unknown> = {}) => ({
  bottomVisible: true,
  rightVisible: true,
  split: null,
  tabs: [tab()],
  ...over,
});
const mainTabs = (s: ShellState) => s.zones.main.tabs.map((id) => s.activities[id]);

describe("restoreContextLayout (untrusted file content)", () => {
  it("restores pinned inert tabs on the window's cluster with fresh ids", () => {
    const s = restoreContextLayout(
      wire({
        tabs: [
          tab(),
          tab({ kind: "logs", namespace: "checkout", target: "pod/api-1" }),
          tab({ kind: "yaml", namespace: "checkout", target: "pod/api-1", zone: "bottom" }),
        ],
      }),
      CLUSTER,
    );
    expect(mainTabs(s).map((a) => [a.id, a.kind, a.clusterId, a.pinned, a.sessionId])).toEqual([
      ["a-1", "resources", CLUSTER, true, null],
      ["a-2", "logs", CLUSTER, true, null], // session kinds are accepted but inert (T5)
    ]);
    expect(s.zones.bottom.tabs).toHaveLength(1);
    expect(s.nextId).toBe(4);
    expect(s.zones.main.active).toBe("a-1");
    expect(s.focusedZone).toBe("main");
    expect(s.history).toEqual([]);
  });

  it("restores zone visibility (main always visible, missing/non-boolean = visible)", () => {
    const s = restoreContextLayout(wire({ bottomVisible: false, rightVisible: false }), CLUSTER);
    expect(s.zones.main.visible).toBe(true);
    expect(s.zones.bottom.visible).toBe(false);
    expect(s.zones.right.visible).toBe(false);
    const d = restoreContextLayout({ tabs: [], bottomVisible: "no", rightVisible: 0 }, CLUSTER);
    expect(d.zones.bottom.visible).toBe(true);
    expect(d.zones.right.visible).toBe(true);
  });

  it("restores the split and the groups; group is ignored outside main or without a split", () => {
    const withSplit = restoreContextLayout(
      wire({
        split: { orientation: "horizontal", ratio: 420 },
        tabs: [tab(), tab({ target: "v1/services", group: 1 }), tab({ target: "pod/p", kind: "yaml", zone: "bottom", group: 1 })],
      }),
      CLUSTER,
    );
    expect(withSplit.split).toEqual({ orientation: "horizontal", ratio: 420 });
    expect(mainTabs(withSplit).map((a) => a.group ?? 0)).toEqual([0, 1]);
    expect(withSplit.activities[withSplit.zones.bottom.tabs[0]].group ?? 0).toBe(0);
    const noSplit = restoreContextLayout(wire({ tabs: [tab({ group: 1 })] }), CLUSTER);
    expect(noSplit.split ?? null).toBeNull();
    expect(mainTabs(noSplit)[0].group ?? 0).toBe(0);
    const bad = restoreContextLayout(wire({ split: { orientation: "horizontal", ratio: 500 }, tabs: [tab({ group: 2 })] }), CLUSTER);
    expect(mainTabs(bad)[0].group ?? 0).toBe(0);
  });

  it("clamps the ratio to 200..800 and drops a split with an unknown orientation (layout kept)", () => {
    expect(restoreContextLayout(wire({ split: { orientation: "vertical", ratio: 5 } }), CLUSTER).split?.ratio).toBe(200);
    expect(restoreContextLayout(wire({ split: { orientation: "vertical", ratio: 99999 } }), CLUSTER).split?.ratio).toBe(800);
    const s = restoreContextLayout(wire({ split: { orientation: "diagonal", ratio: 500 } }), CLUSTER);
    expect(s.split ?? null).toBeNull();
    expect(mainTabs(s)).toHaveLength(1);
  });

  it("drops an invalid tab, never the whole file (T2): unknown kind/zone, right zone, empty or over-long strings", () => {
    const s = restoreContextLayout(
      wire({
        tabs: [
          tab({ kind: "evil" }),
          tab({ zone: "left" }),
          tab({ zone: "right", kind: "inspector" }), // OQ-9: right-zone entries are never restored
          tab({ namespace: "" }),
          tab({ namespace: "n".repeat(254) }),
          tab({ target: "t".repeat(513) }),
          tab({ target: "keep/me" }),
        ],
      }),
      CLUSTER,
    );
    expect(mainTabs(s).map((a) => a.target)).toEqual(["keep/me"]);
    expect(s.zones.right.tabs).toEqual([]);
    expect(s.nextId).toBe(2); // dropped entries consume no id
  });

  it("applies the core namespace/target grammar: DNS-1123 charset or *, closed target segments (MED-1 defence in depth)", () => {
    const s = restoreContextLayout(
      wire({
        tabs: [
          tab({ namespace: "Has Space" }),
          tab({ namespace: "UPPER" }),
          tab({ namespace: "-lead" }),
          tab({ namespace: "a/b" }),
          tab({ target: "v1/pods?x=1" }),
          tab({ target: "v1/pods#frag" }),
          tab({ target: "a/../b" }),
          tab({ target: "a b" }),
          tab({ target: "line\nbreak" }),
          tab({ target: "bidi‮evil" }),
          tab({ namespace: "checkout", target: "networking.k8s.io/v1/ingresses/web-1" }),
          tab({ namespace: "checkout", target: "v1/services/my_svc.v2" }),
        ],
      }),
      CLUSTER,
    );
    expect(mainTabs(s).map((a) => [a.namespace, a.target])).toEqual([
      ["checkout", "networking.k8s.io/v1/ingresses/web-1"],
      ["checkout", "v1/services/my_svc.v2"],
    ]);
  });

  it("enforces MAX_TABS_PER_ZONE per zone; overflow is dropped", () => {
    const tabs = Array.from({ length: MAX_TABS_PER_ZONE + 5 }, (_, i) => tab({ target: `apps/v1/res${i}` }));
    const s = restoreContextLayout(wire({ tabs }), CLUSTER);
    expect(s.zones.main.tabs).toHaveLength(MAX_TABS_PER_ZONE);
  });

  it("copies fields one by one: extra entry fields (cluster, session, pinned, id) never reach the state", () => {
    const s = restoreContextLayout(
      wire({ tabs: [tab({ clusterId: "evil", cluster: "evil", sessionId: "s-9", pinned: false, id: "a-77", route: "?x" })] }),
      CLUSTER,
    );
    const a = mainTabs(s)[0];
    expect(a).toEqual({
      id: "a-1",
      kind: "resources",
      clusterId: CLUSTER,
      namespace: "*",
      target: "apps/v1/deployments",
      zone: "main",
      pinned: true,
      sessionId: null,
    });
  });

  it("never throws and yields an empty shell for hostile input", () => {
    const hostile: unknown[] = [
      undefined,
      null,
      0,
      1,
      "x",
      true,
      [],
      [[]],
      {},
      { tabs: "x" },
      { tabs: { length: 3 } },
      { tabs: [[], null, 1, "x", {}, { kind: 1, zone: 2 }] },
      { split: "x", tabs: [] },
      { split: [], tabs: [] },
      { bottomVisible: {}, tabs: [] },
      Object.create(null),
      {
        get tabs(): unknown {
          throw new Error("hostile getter");
        },
      },
    ];
    for (const [i, raw] of hostile.entries()) {
      const s = restoreContextLayout(raw, CLUSTER);
      expect(Object.keys(s.activities), `hostile[${i}]`).toEqual([]);
      expect(s.zones.main.tabs, `hostile[${i}]`).toEqual([]);
    }
  });

  it("an empty window cluster restores nothing (activities need a cluster); no prototype pollution", () => {
    expect(Object.keys(restoreContextLayout(wire(), "").activities)).toEqual([]);
    const polluted = JSON.parse('{"__proto__":{"polluted":1},"tabs":[{"__proto__":{"kind":"yaml"},"kind":"resources","namespace":"*","target":"a/b","zone":"main","group":0}]}');
    const s = restoreContextLayout(polluted, CLUSTER);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(mainTabs(s).map((a) => a.kind)).toEqual(["resources"]);
  });

  it("round-trips: restore(snapshot(state)) reproduces the persisted projection", () => {
    let s = sample();
    s = shellReducer(s, { type: "splitMain", orientation: "horizontal" });
    s = shellReducer(s, { type: "setSplitRatio", ratio: 610 });
    s = shellReducer(s, { type: "moveToGroup", id: "a-1", group: 1 });
    const snap = snapshotContextLayout(s, CLUSTER);
    expect(snapshotContextLayout(restoreContextLayout(snap, CLUSTER), CLUSTER)).toEqual(snap);
  });
});

describe("LAYOUT_SAVE_DEBOUNCE_MS", () => {
  it("is 500 ms (ADR-010)", () => {
    expect(LAYOUT_SAVE_DEBOUNCE_MS).toBe(500);
  });
});
