/**
 * CS-18a acceptance tests — UI-side layout snapshot/restore
 * (openspec/changes/cs-18a-shell-foundation/design.md §"layout semantics").
 * `restoreLayout` input is untrusted file content (CS-07 will read it from
 * `layout.json`): it must never throw and must bound everything.
 */
import { describe, expect, it } from "vitest";
import {
  LAYOUT_VERSION,
  MAX_LAYOUT_NAME_LEN,
  MAX_LAYOUT_TARGET_LEN,
  restoreLayout,
  snapshotLayout,
  type LayoutSnapshot,
} from "./layout";
import {
  MAX_TABS_PER_ZONE,
  PODS_TARGET,
  activeOf,
  initialShellState,
  shellReducer,
  tabsOf,
  type ShellAction,
} from "./shellStore";

const run = (...actions: ShellAction[]) => actions.reduce(shellReducer, initialShellState());

function tab(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "workloads",
    clusterId: "prod-eu-west",
    namespace: "checkout",
    target: PODS_TARGET,
    zone: "main",
    ...over,
  };
}

function raw(pinned: unknown[], zones: unknown = undefined): unknown {
  return {
    version: LAYOUT_VERSION,
    zones: zones ?? { main: { visible: true }, bottom: { visible: false }, right: { visible: true } },
    pinned,
  };
}

describe("snapshotLayout", () => {
  it("keeps only pinned tabs (zone order, then tab order), without ids or session ids", () => {
    const s = run(
      { type: "open", request: { kind: "workloads", clusterId: "a", namespace: "x", target: PODS_TARGET } },
      {
        type: "open",
        request: { kind: "logs", clusterId: "a", namespace: "x", target: "pod/p", zone: "bottom", pinned: true, sessionId: "s-1" },
      },
      { type: "open", request: { kind: "workloads", clusterId: "b", namespace: "*", target: PODS_TARGET, pinned: true } },
      { type: "toggleZone", zone: "right" },
    );
    const snap = snapshotLayout(s);
    expect(snap).toEqual({
      version: LAYOUT_VERSION,
      zones: { main: { visible: true }, bottom: { visible: true }, right: { visible: false } },
      pinned: [
        { kind: "workloads", clusterId: "b", namespace: "*", target: PODS_TARGET, zone: "main" },
        { kind: "logs", clusterId: "a", namespace: "x", target: "pod/p", zone: "bottom" },
      ],
    } satisfies LayoutSnapshot);
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap);
  });
});

describe("restoreLayout", () => {
  it("round-trips a snapshot: pinned tabs restored pinned, no session ids, first tab active per zone", () => {
    const s = restoreLayout(
      raw([tab(), tab({ namespace: "web" }), tab({ kind: "logs", target: "pod/p", zone: "bottom" })]),
    );
    const main = tabsOf(s, "main");
    expect(main.map((a) => a.namespace)).toEqual(["checkout", "web"]);
    expect(main.every((a) => a.pinned && a.sessionId === null)).toBe(true);
    expect(activeOf(s, "main")?.namespace).toBe("checkout");
    expect(tabsOf(s, "bottom").map((a) => a.kind)).toEqual(["logs"]);
    expect(s.zones.bottom.visible).toBe(false);
    expect(s.focusedZone).toBe("main");
    expect(s.history).toEqual([]);
    expect(snapshotLayout(s).pinned).toHaveLength(3);
  });

  it("returns the initial state for non-objects and unknown versions — never throws", () => {
    const initial = JSON.stringify(initialShellState());
    for (const input of [null, undefined, 42, "x", [], true, { version: 2, zones: {}, pinned: [] }, { pinned: "no" }]) {
      expect(JSON.stringify(restoreLayout(input))).toBe(initial);
    }
  });

  it("drops invalid entries and keeps the valid ones", () => {
    const s = restoreLayout(
      raw([
        tab({ kind: "bogus" }),
        tab({ zone: "left" }),
        tab({ clusterId: "" }),
        tab({ namespace: "" }),
        tab({ clusterId: 7 }),
        tab({ target: null }),
        tab({ clusterId: "x".repeat(MAX_LAYOUT_NAME_LEN + 1) }),
        tab({ namespace: "n".repeat(MAX_LAYOUT_NAME_LEN + 1) }),
        tab({ target: "t".repeat(MAX_LAYOUT_TARGET_LEN + 1) }),
        "not-an-object",
        null,
        tab({ namespace: "ok" }),
      ]),
    );
    expect(tabsOf(s, "main").map((a) => a.namespace)).toEqual(["ok"]);
  });

  it("caps restored tabs per zone", () => {
    const many = Array.from({ length: MAX_TABS_PER_ZONE + 15 }, (_, i) => tab({ namespace: `ns-${i}` }));
    const s = restoreLayout(raw(many));
    expect(tabsOf(s, "main")).toHaveLength(MAX_TABS_PER_ZONE);
  });

  it("defaults malformed zone visibility to visible and keeps main visible", () => {
    const s = restoreLayout(raw([tab()], { main: { visible: false }, bottom: "x", right: { visible: "no" } }));
    expect(tabsOf(s, "main")).toHaveLength(1);
    expect(s.zones.main.visible).toBe(true);
    expect(s.zones.bottom.visible).toBe(true);
    expect(s.zones.right.visible).toBe(true);
  });

  it("ignores prototype-pollution keys and extra fields", () => {
    const hostile = JSON.parse(
      `{"version":${LAYOUT_VERSION},"__proto__":{"polluted":true},"zones":{"main":{"visible":true}},` +
        `"pinned":[{"kind":"workloads","clusterId":"c","namespace":"n","target":"v1/pods","zone":"main","__proto__":{"pinned":false},"sessionId":"evil","id":"a-999"}]}`,
    ) as unknown;
    const s = restoreLayout(hostile);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const [a] = tabsOf(s, "main");
    expect(a.sessionId).toBeNull();
    expect(a.pinned).toBe(true);
    expect(a.id).not.toBe("a-999");
  });
});
