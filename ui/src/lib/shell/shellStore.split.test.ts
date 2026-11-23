/**
 * CS-31 (31-3 component pass) acceptance — split reducer, group moves,
 * pop-out removal and seed adoption (design.md §5, ui-ux.md §3/§5, feature.md
 * B10/B13; tasks.md OQ-8, OQ-20..OQ-24). Planner-owned — READ-ONLY for
 * implementers (escalate after 2 CI failures).
 *
 * Pinned planner decisions (Opus confirms in the batch, tasks.md OQ-22/23/24):
 * - orientation names the ARRANGEMENT of the two groups: `splitRight` =
 *   "horizontal" (side by side), `splitDown` = "vertical" (stacked);
 * - one `main` tab list; `group` is per tab; a group's own order is the
 *   filter of the list; `moveToGroup` appends to the END of the target group;
 * - the tab shown by a group (`activeOfGroup`) = the main active tab if it is
 *   in that group, else the group's tab latest in `recency` (no new state);
 * - a NEW main tab joins the group of the active main tab (VS Code rule);
 * - `adoptSeed` carries the window's `clusterId` (a seed holds none, T6) and
 *   opens like a normal unpinned `open` in `main` (dedupe focuses).
 */
import { describe, expect, it } from "vitest";
import {
  MAX_TABS_PER_ZONE,
  activeOfGroup,
  initialShellState,
  openOutcome,
  shellReducer,
  tabsOfGroup,
  type OpenRequest,
  type ShellAction,
  type ShellState,
} from "./shellStore";

const CLUSTER = "prod-eu";

function request(n: number, over: Partial<OpenRequest> = {}): OpenRequest {
  return { kind: "resources", clusterId: CLUSTER, namespace: "*", target: `apps/v1/res${n}`, ...over };
}

/** `n` distinct main tabs a-1..a-n (unpinned unless `pinned`); the last one is active. */
function build(n: number, pinned = false): ShellState {
  let state = initialShellState();
  for (let i = 1; i <= n; i += 1) state = openOutcome(state, request(i, { pinned })).state;
  return state;
}

const ids = (acts: { id: string }[]): string[] => acts.map((a) => a.id);
const g0 = (s: ShellState) => ids(tabsOfGroup(s, 0));
const g1 = (s: ShellState) => ids(tabsOfGroup(s, 1));
const split = (s: ShellState, orientation: "horizontal" | "vertical" = "horizontal") =>
  shellReducer(s, { type: "splitMain", orientation });
const move = (s: ShellState, id: string, group: 0 | 1) => shellReducer(s, { type: "moveToGroup", id, group });

describe("split state shape", () => {
  it("a fresh shell is not split", () => {
    expect(initialShellState().split).toBeNull();
  });

  it("splitMain sets a 50/50 split with every existing main tab in group 0 and group 1 empty", () => {
    const s = split(build(3), "horizontal");
    expect(s.split).toEqual({ orientation: "horizontal", ratio: 500 });
    expect(g0(s)).toEqual(["a-1", "a-2", "a-3"]);
    expect(g1(s)).toEqual([]);
    expect(split(build(1), "vertical").split).toEqual({ orientation: "vertical", ratio: 500 });
  });

  it("splitMain on an empty main area is allowed (empty secondary group)", () => {
    expect(split(initialShellState()).split).toEqual({ orientation: "horizontal", ratio: 500 });
  });

  it("splitMain with the SAME orientation is a no-op (same object); the other orientation re-orients and keeps ratio and groups", () => {
    const s = move(shellReducer(split(build(3)), { type: "setSplitRatio", ratio: 300 }), "a-2", 1);
    expect(split(s, "horizontal")).toBe(s);
    const turned = split(s, "vertical");
    expect(turned.split).toEqual({ orientation: "vertical", ratio: 300 });
    expect(g0(turned)).toEqual(g0(s));
    expect(g1(turned)).toEqual(g1(s));
  });

  it("without a split every main tab is in group 0 and group 1 is empty", () => {
    const s = build(3);
    expect(g0(s)).toEqual(["a-1", "a-2", "a-3"]);
    expect(g1(s)).toEqual([]);
    expect(activeOfGroup(s, 0)?.id).toBe("a-3");
    expect(activeOfGroup(s, 1)).toBeNull();
  });
});

describe("setSplitRatio", () => {
  it("stores a ratio in 200..800 permille", () => {
    expect(shellReducer(split(build(2)), { type: "setSplitRatio", ratio: 650 }).split?.ratio).toBe(650);
  });

  it("clamps out-of-range values to 200 / 800 and keeps the result an integer", () => {
    const s = split(build(2));
    expect(shellReducer(s, { type: "setSplitRatio", ratio: 100 }).split?.ratio).toBe(200);
    expect(shellReducer(s, { type: "setSplitRatio", ratio: -5 }).split?.ratio).toBe(200);
    expect(shellReducer(s, { type: "setSplitRatio", ratio: 900 }).split?.ratio).toBe(800);
    expect(Number.isInteger(shellReducer(s, { type: "setSplitRatio", ratio: 333.7 }).split?.ratio)).toBe(true);
  });

  it("no split, NaN, an unchanged value: same state object", () => {
    const plain = build(2);
    expect(shellReducer(plain, { type: "setSplitRatio", ratio: 600 })).toBe(plain);
    const s = split(plain);
    expect(shellReducer(s, { type: "setSplitRatio", ratio: Number.NaN })).toBe(s);
    expect(shellReducer(s, { type: "setSplitRatio", ratio: 500 })).toBe(s);
  });
});

describe("moveToGroup", () => {
  it("moves a main tab to the other group and focuses it", () => {
    const s = move(split(build(3)), "a-2", 1);
    expect(g0(s)).toEqual(["a-1", "a-3"]);
    expect(g1(s)).toEqual(["a-2"]);
    expect(s.zones.main.active).toBe("a-2");
    expect(s.focusedZone).toBe("main");
    expect(activeOfGroup(s, 1)?.id).toBe("a-2");
    // group 0 shows its most recently used tab (a-3 was focused after a-1)
    expect(activeOfGroup(s, 0)?.id).toBe("a-3");
  });

  it("appends to the END of the target group and keeps the others' order", () => {
    let s = split(build(4));
    s = move(move(s, "a-3", 1), "a-1", 1);
    expect(g1(s)).toEqual(["a-3", "a-1"]);
    expect(g0(s)).toEqual(["a-2", "a-4"]);
    s = move(s, "a-3", 0);
    expect(g0(s)).toEqual(["a-2", "a-4", "a-3"]);
    expect(g1(s)).toEqual(["a-1"]);
  });

  it("is a no-op (same object) without a split, for the same group, unknown ids, non-main tabs and bad groups", () => {
    const plain = build(2);
    expect(move(plain, "a-1", 1)).toBe(plain);
    const s = split(plain);
    expect(move(s, "a-1", 0)).toBe(s);
    expect(move(s, "a-99", 1)).toBe(s);
    expect(shellReducer(s, { type: "moveToGroup", id: "a-1", group: 2 as never })).toBe(s);
    const withBottom = openOutcome(s, request(7, { zone: "bottom" })).state;
    const bottomId = Object.keys(withBottom.activities).find((id) => withBottom.activities[id].zone === "bottom");
    expect(bottomId).toBeDefined();
    expect(move(withBottom, bottomId ?? "", 1)).toBe(withBottom);
  });
});

describe("unsplitMain", () => {
  it("merges group 1 after group 0, keeps both orders, clears the split and every group", () => {
    let s = split(build(4));
    s = move(move(s, "a-2", 1), "a-4", 1);
    expect(g0(s)).toEqual(["a-1", "a-3"]);
    const u = shellReducer(s, { type: "unsplitMain" });
    expect(u.split).toBeNull();
    expect(u.zones.main.tabs).toEqual(["a-1", "a-3", "a-2", "a-4"]);
    expect(g0(u)).toEqual(["a-1", "a-3", "a-2", "a-4"]);
    expect(g1(u)).toEqual([]);
    for (const id of u.zones.main.tabs) expect(u.activities[id].group ?? 0).toBe(0);
    expect(u.zones.main.active).toBe(s.zones.main.active);
  });

  it("unsplit of an empty secondary group keeps the tab order", () => {
    const s = split(build(3));
    const u = shellReducer(s, { type: "unsplitMain" });
    expect(u.split).toBeNull();
    expect(u.zones.main.tabs).toEqual(["a-1", "a-2", "a-3"]);
  });

  it("is a no-op (same object) when not split", () => {
    const s = build(2);
    expect(shellReducer(s, { type: "unsplitMain" })).toBe(s);
  });
});

describe("new tabs and the split", () => {
  it("a new main tab joins the group of the active main tab", () => {
    let s = move(split(build(2)), "a-2", 1); // a-2 active, group 1
    s = openOutcome(s, request(3)).state;
    expect(g1(s)).toEqual(["a-2", "a-3"]);
    s = shellReducer(s, { type: "focus", id: "a-1" });
    s = openOutcome(s, request(4)).state;
    expect(g0(s)).toEqual(["a-1", "a-4"]);
  });

  it("without a split a new tab never gets group 1; tabs of other zones never do either", () => {
    let s = build(2);
    s = openOutcome(s, request(5, { zone: "bottom" })).state;
    for (const id of Object.keys(s.activities)) expect(s.activities[id].group ?? 0).toBe(0);
    s = openOutcome(move(split(s), "a-2", 1), request(6, { zone: "bottom" })).state;
    for (const id of s.zones.bottom.tabs) expect(s.activities[id].group ?? 0).toBe(0);
  });

  it("MAX_TABS_PER_ZONE counts both groups: the 21st main tab evicts the least recent unpinned tab", () => {
    let s = split(build(MAX_TABS_PER_ZONE));
    for (let i = 1; i <= 10; i += 1) s = move(s, `a-${i}`, 1);
    expect(g1(s)).toHaveLength(10);
    const next = openOutcome(s, request(99)).state;
    expect(next.zones.main.tabs).toHaveLength(MAX_TABS_PER_ZONE);
    expect(next.activities["a-11"]).toBeUndefined();
    expect(g1(next)).toEqual(g1(s));
  });
});

describe("removeForPopOut", () => {
  it("removes a data tab (pinned or not) from the shell without confirmation", () => {
    const s = build(3, true);
    const r = shellReducer(s, { type: "removeForPopOut", id: "a-3" });
    expect(r.activities["a-3"]).toBeUndefined();
    expect(r.zones.main.tabs).toEqual(["a-1", "a-2"]);
    expect(r.recency).not.toContain("a-3");
    expect(r.zones.main.active).not.toBe("a-3");
    expect(r.zones.main.active).not.toBeNull();
  });

  it("also works for a tab outside main", () => {
    const s = openOutcome(initialShellState(), request(1, { kind: "yaml", target: "pod/api-1", zone: "bottom" })).state;
    const r = shellReducer(s, { type: "removeForPopOut", id: "a-1" });
    expect(r.zones.bottom.tabs).toEqual([]);
  });

  it("session tabs (logs / terminal) and unknown ids are refused: same state object", () => {
    let s = openOutcome(initialShellState(), request(1, { kind: "logs", target: "pod/api-1", sessionId: "s-1" })).state;
    s = openOutcome(s, request(2, { kind: "terminal", target: "pod/api-1", sessionId: null })).state;
    expect(shellReducer(s, { type: "removeForPopOut", id: "a-1" })).toBe(s);
    expect(shellReducer(s, { type: "removeForPopOut", id: "a-2" })).toBe(s);
    expect(shellReducer(s, { type: "removeForPopOut", id: "a-99" })).toBe(s);
  });

  it("removing the last tab of group 1 keeps the split (empty secondary group is allowed)", () => {
    const s = move(split(build(2)), "a-2", 1);
    const r = shellReducer(s, { type: "removeForPopOut", id: "a-2" });
    expect(r.split).toEqual({ orientation: "horizontal", ratio: 500 });
    expect(g1(r)).toEqual([]);
  });
});

describe("adoptSeed", () => {
  const SEED = { kind: "yaml", namespace: "checkout", target: "pod/api-1" };
  const adopt = (s: ShellState, seed: unknown, clusterId = CLUSTER) =>
    shellReducer(s, { type: "adoptSeed", seed: seed as never, clusterId });

  it("opens the seeded tab in main on the window's cluster: unpinned, no session, focused", () => {
    const s = adopt(initialShellState(), SEED);
    const id = s.zones.main.tabs[0];
    expect(s.activities[id]).toEqual({
      id,
      kind: "yaml",
      clusterId: CLUSTER,
      namespace: "checkout",
      target: "pod/api-1",
      zone: "main",
      pinned: false,
      sessionId: null,
    });
    expect(s.zones.main.active).toBe(id);
    expect(s.focusedZone).toBe("main");
  });

  it("adopting the same seed twice still leaves ONE tab (dedupe focuses it)", () => {
    const once = adopt(initialShellState(), SEED);
    const twice = adopt(once, SEED);
    expect(twice.zones.main.tabs).toHaveLength(1);
  });

  it("the cluster comes from the action only; extra seed fields are ignored", () => {
    const s = adopt(initialShellState(), { ...SEED, clusterId: "evil", cluster: "evil", label: "cw-9", id: "a-77", pinned: true });
    const tab = s.activities[s.zones.main.tabs[0]];
    expect(tab.clusterId).toBe(CLUSTER);
    expect(tab.pinned).toBe(false);
    expect(tab.id).not.toBe("a-77");
  });

  it("joins the group of the active main tab, like any new tab", () => {
    const s = move(split(build(2)), "a-2", 1);
    expect(g1(adopt(s, SEED))).toContain("a-3");
  });

  it("untrusted seeds are refused with the SAME state object and never throw", () => {
    const s = build(1);
    const bad: unknown[] = [
      { ...SEED, kind: "logs" },
      { ...SEED, kind: "terminal" },
      { ...SEED, kind: "evil" },
      { ...SEED, kind: 7 },
      { ...SEED, namespace: "" },
      { ...SEED, namespace: "n".repeat(254) },
      { ...SEED, target: "t".repeat(513) },
      { kind: "yaml" },
      null,
      undefined,
      "yaml",
      [],
    ];
    for (const seed of bad) expect(adopt(s, seed)).toBe(s);
    expect(adopt(s, SEED, "")).toBe(s);
  });
});

describe("purity", () => {
  it("none of the new actions mutates its input", () => {
    const base = move(split(build(3)), "a-2", 1);
    const before = JSON.stringify(base);
    const actions: ShellAction[] = [
      { type: "splitMain", orientation: "vertical" },
      { type: "setSplitRatio", ratio: 700 },
      { type: "moveToGroup", id: "a-1", group: 1 },
      { type: "unsplitMain" },
      { type: "removeForPopOut", id: "a-3" },
      { type: "adoptSeed", seed: { kind: "yaml", namespace: "x", target: "pod/p" }, clusterId: CLUSTER },
    ];
    for (const action of actions) shellReducer(base, action);
    expect(JSON.stringify(base)).toBe(before);
  });
});
