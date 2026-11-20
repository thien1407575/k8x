/**
 * CS-26-4 acceptance - preview / pinned tab model of the shell store
 * (design.md R-26-5, OQ-26-16/17/18). Planner-owned - READ-ONLY for implementers.
 *
 * Preview = unpinned, non-session, not closeRequiresConfirm, kind in
 * {overview, workloads, resources, inspector}, zone main or right. `yaml` and
 * `diff` are never preview-eligible (OQ-26-16).
 */
import { describe, expect, it } from "vitest";
import type { Activity, ActivityKind, ZoneId } from "./activity";
import {
  MAX_TABS_PER_ZONE,
  PODS_TARGET,
  activeOf,
  initialShellState,
  isPreviewActivity,
  previewIdOf,
  shellReducer,
  tabsOf,
  type OpenRequest,
  type ShellAction,
  type ShellState,
} from "./shellStore";

const run = (...actions: ShellAction[]) => actions.reduce(shellReducer, initialShellState());
const step = (state: ShellState, ...actions: ShellAction[]) => actions.reduce(shellReducer, state);

function req(over: Partial<OpenRequest> & { target: string }): OpenRequest {
  return { kind: "resources", clusterId: "c1", namespace: "ns", zone: "main", ...over };
}
const open = (over: Partial<OpenRequest> & { target: string }, newTab?: boolean): ShellAction => ({
  type: "open",
  request: req(over),
  newTab,
});
const preview = (target: string, over: Partial<OpenRequest> = {}): ShellAction =>
  open({ target, preview: true, ...over });
const ids = (state: ShellState, zone: ZoneId = "main") => state.zones[zone].tabs;
const act = (kind: ActivityKind, over: Partial<Activity> = {}): Activity => ({
  id: "a-1",
  kind,
  clusterId: "c1",
  namespace: "ns",
  target: "t",
  zone: "main",
  pinned: false,
  sessionId: null,
  ...over,
});

describe("isPreviewActivity (R-26-5 eligibility)", () => {
  it("is true for unpinned workloads/resources/overview/inspector in main or right", () => {
    for (const kind of ["workloads", "resources", "overview"] as const) {
      expect(isPreviewActivity(act(kind)), kind).toBe(true);
    }
    expect(isPreviewActivity(act("inspector", { zone: "right" }))).toBe(true);
  });

  it("is false when pinned", () => {
    expect(isPreviewActivity(act("workloads", { pinned: true }))).toBe(false);
    expect(isPreviewActivity(act("inspector", { zone: "right", pinned: true }))).toBe(false);
  });

  it("is false for session kinds, closeRequiresConfirm tabs, yaml and diff (OQ-26-16)", () => {
    expect(isPreviewActivity(act("logs", { zone: "bottom" }))).toBe(false);
    expect(isPreviewActivity(act("terminal", { zone: "bottom", sessionId: "s-1" }))).toBe(false);
    expect(isPreviewActivity(act("logs", { zone: "main", sessionId: "s-1" }))).toBe(false);
    expect(isPreviewActivity(act("yaml"))).toBe(false);
    expect(isPreviewActivity(act("diff"))).toBe(false);
  });

  it("is false in the bottom zone", () => {
    expect(isPreviewActivity(act("workloads", { zone: "bottom" }))).toBe(false);
  });
});

describe("previewIdOf", () => {
  it("is null for an empty state, for bottom, and when every tab is pinned", () => {
    expect(previewIdOf(initialShellState(), "main")).toBeNull();
    expect(previewIdOf(initialShellState(), "right")).toBeNull();
    const pinned = run(open({ target: "v1/pods", pinned: true }));
    expect(previewIdOf(pinned, "main")).toBeNull();
    const bottom = run(open({ kind: "terminal", target: "", zone: "bottom" }));
    expect(previewIdOf(bottom, "bottom")).toBeNull();
  });

  it("returns the single unpinned eligible tab of the zone, per zone", () => {
    const s = run(
      open({ target: "v1/pods", pinned: true }),
      preview("apps/v1/deployments"),
      open({ kind: "inspector", target: "pod/p", zone: "right" }),
    );
    expect(previewIdOf(s, "main")).toBe("a-2");
    expect(previewIdOf(s, "right")).toBe("a-3");
  });
});

describe("open with preview: true - main zone (R-26-5 rules 2-3)", () => {
  it("replaces the preview tab in place: same index, new id, old id forgotten, new focused", () => {
    let s = run(open({ target: "v1/pods", pinned: true }), preview("apps/v1/deployments"), open({ target: "v1/nodes", pinned: true }));
    expect(ids(s)).toEqual(["a-1", "a-2", "a-3"]);
    s = step(s, preview("v1/services"));
    expect(ids(s)).toEqual(["a-1", "a-4", "a-3"]);
    expect(s.activities["a-2"]).toBeUndefined();
    expect(s.recency).not.toContain("a-2");
    expect(activeOf(s, "main")?.id).toBe("a-4");
    expect(s.focusedZone).toBe("main");
    expect(s.nextId).toBe(5);
    expect(s.activities["a-4"].target).toBe("v1/services");
    expect(s.activities["a-4"].pinned).toBe(false);
  });

  it("forgets the replaced preview id in the focus history", () => {
    let s = run(preview("apps/v1/deployments"));
    s = step(s, preview("v1/services"));
    expect(s.history).not.toContain("a-1");
    expect(s.history[s.historyIndex]).toBe("a-2");
  });

  it("treats an unpinned tab opened by the old path (no preview flag) as the preview", () => {
    let s = run(open({ kind: "workloads", target: PODS_TARGET }));
    s = step(s, preview("apps/v1/deployments"));
    expect(ids(s)).toEqual(["a-2"]);
    expect(s.activities["a-1"]).toBeUndefined();
  });

  it("an unpinned tab with the same dedupeKey is focused, not duplicated or replaced", () => {
    let s = run(open({ target: "v1/pods", pinned: true }), preview("apps/v1/deployments"));
    s = step(s, { type: "focus", id: "a-1" });
    const before = s.nextId;
    s = step(s, preview("apps/v1/deployments"));
    expect(ids(s)).toEqual(["a-1", "a-2"]);
    expect(activeOf(s, "main")?.id).toBe("a-2");
    expect(s.nextId).toBe(before);
  });

  it("a PINNED tab of the same resource does not match: a second tab opens (replacing only the preview)", () => {
    let s = run(open({ target: "v1/pods", pinned: true }), preview("apps/v1/deployments"));
    s = step(s, preview("v1/pods"));
    expect(ids(s)).toEqual(["a-1", "a-3"]);
    expect(s.activities["a-1"].pinned).toBe(true);
    expect(s.activities["a-3"].target).toBe("v1/pods");
    expect(s.activities["a-3"].pinned).toBe(false);
  });

  it("with no preview tab it appends (a zone of pinned tabs only)", () => {
    const s = run(open({ target: "v1/pods", pinned: true }), preview("v1/pods"));
    expect(ids(s)).toEqual(["a-1", "a-2"]);
    expect(activeOf(s, "main")?.id).toBe("a-2");
  });

  it("keeps at most one preview tab per zone however many opens", () => {
    let s = run(open({ target: "v1/nodes", pinned: true }));
    for (const t of ["a/b", "c/d", "e/f", "g/h"]) s = step(s, preview(t));
    expect(tabsOf(s, "main").filter((a) => !a.pinned)).toHaveLength(1);
    expect(ids(s)).toHaveLength(2);
  });

  it("without preview: true the old rule holds - an existing preview is NOT replaced", () => {
    let s = run(preview("apps/v1/deployments"));
    s = step(s, open({ target: "v1/services" }));
    expect(ids(s)).toEqual(["a-1", "a-2"]);
  });

  it("newTab: true always appends - also when the preview or a same-key tab exists", () => {
    let s = run(preview("apps/v1/deployments"));
    s = step(s, open({ target: "v1/services", preview: true }, true));
    expect(ids(s)).toEqual(["a-1", "a-2"]);
    s = step(s, open({ target: "v1/services", preview: true }, true));
    expect(ids(s)).toEqual(["a-1", "a-2", "a-3"]);
    expect(s.activities["a-3"].target).toBe("v1/services");
  });
});

describe("open with preview: true - never replaces protected tabs", () => {
  it("never replaces a session tab (logs/terminal with a session) in main", () => {
    const s = run(
      open({ kind: "terminal", target: "", sessionId: "s-1" }),
      open({ kind: "logs", target: "pod/p", sessionId: "s-2" }),
      preview("v1/services"),
    );
    expect(ids(s)).toEqual(["a-1", "a-2", "a-3"]);
    expect(s.activities["a-1"].sessionId).toBe("s-1");
  });

  it("never replaces a yaml or diff tab (OQ-26-16)", () => {
    const s = run(open({ kind: "yaml", target: "pod/p" }), open({ kind: "diff", target: "pod/p" }), preview("v1/services"));
    expect(ids(s)).toEqual(["a-1", "a-2", "a-3"]);
  });

  it("never replaces a bottom-zone tab", () => {
    const s = run(open({ kind: "workloads", target: PODS_TARGET, zone: "bottom" }), preview("v1/services", { zone: "bottom" }));
    expect(ids(s, "bottom")).toEqual(["a-1", "a-2"]);
  });
});

describe("open with preview: true - right zone (rule 1)", () => {
  const insp = (target: string, over: Partial<OpenRequest> = {}) =>
    open({ kind: "inspector", target, zone: "right", preview: true, ...over });

  it("dedupes against an UNPINNED tab: focus it", () => {
    let s = run(insp("pod/a"));
    s = step(s, insp("pod/a"));
    expect(ids(s, "right")).toEqual(["a-1"]);
  });

  it("dedupes against a PINNED tab too (unlike main)", () => {
    let s = run(insp("pod/a", { pinned: true }), insp("pod/b"));
    expect(ids(s, "right")).toEqual(["a-1", "a-2"]);
    s = step(s, insp("pod/a"));
    expect(ids(s, "right")).toEqual(["a-1", "a-2"]);
    expect(activeOf(s, "right")?.id).toBe("a-1");
  });

  it("replaces the preview in place and keeps pinned neighbours", () => {
    let s = run(insp("pod/a", { pinned: true }), insp("pod/b"), insp("pod/c"));
    expect(ids(s, "right")).toEqual(["a-1", "a-3"]);
    expect(s.activities["a-2"]).toBeUndefined();
    expect(s.activities["a-3"].target).toBe("pod/c");
    s = step(s, { type: "togglePin", id: "a-3" }, insp("pod/d"));
    expect(ids(s, "right")).toEqual(["a-1", "a-3", "a-4"]);
  });

  it("keeps one preview max in the right zone", () => {
    let s = run();
    for (const t of ["pod/a", "pod/b", "pod/c"]) s = step(s, insp(t));
    expect(ids(s, "right")).toHaveLength(1);
  });

  it("the main and right previews are independent", () => {
    const s = run(preview("v1/pods"), insp("pod/a"), preview("v1/services"));
    expect(ids(s, "right")).toEqual(["a-2"]);
    expect(ids(s, "main")).toEqual(["a-3"]);
  });
});

describe("open with preview: true - 20-tab cap (rule 4)", () => {
  const pinnedFill = (n: number): ShellState => {
    let s = initialShellState();
    for (let i = 0; i < n; i += 1) s = step(s, open({ target: `g/v/r${i}`, pinned: true }));
    return s;
  };

  it("refuses (same state) when the zone is full of pinned tabs", () => {
    const full = pinnedFill(MAX_TABS_PER_ZONE);
    expect(step(full, preview("x/y/z"))).toBe(full);
  });

  it("replaces the preview when 19 pins + 1 preview fill the zone", () => {
    let s = step(pinnedFill(MAX_TABS_PER_ZONE - 1), preview("x/y/z"));
    expect(ids(s)).toHaveLength(MAX_TABS_PER_ZONE);
    s = step(s, preview("x/y/w"));
    expect(ids(s)).toHaveLength(MAX_TABS_PER_ZONE);
    expect(tabsOf(s, "main").filter((a) => a.pinned)).toHaveLength(MAX_TABS_PER_ZONE - 1);
    expect(tabsOf(s, "main").at(-1)?.target).toBe("x/y/w");
  });

  it("appends into the last free slot", () => {
    const s = step(pinnedFill(MAX_TABS_PER_ZONE - 1), preview("x/y/z"));
    expect(ids(s)).toHaveLength(MAX_TABS_PER_ZONE);
  });
});

describe("duplicate action (R-26-5, OQ-26-18)", () => {
  it("copies the tab right after the source, pins both, focuses the copy, drops sessionId", () => {
    const s = run(
      open({ kind: "workloads", target: PODS_TARGET, namespace: "checkout", route: "q=abc", pinned: true }),
      open({ target: "v1/nodes", pinned: true }),
      { type: "setColumns", id: "a-1", columns: { hidden: ["namespace"] } },
      { type: "duplicate", id: "a-1" },
    );
    const copy = s.activities["a-3"];
    expect(ids(s)).toEqual(["a-1", "a-3", "a-2"]);
    expect(copy).toBeDefined();
    expect(copy.id).not.toBe("a-1");
    expect(copy).toMatchObject({
      kind: "workloads",
      clusterId: "c1",
      namespace: "checkout",
      target: PODS_TARGET,
      zone: "main",
      pinned: true,
      sessionId: null,
      route: "q=abc",
      columns: { hidden: ["namespace"] },
    });
    expect(s.activities["a-1"].pinned).toBe(true);
    expect(activeOf(s, "main")?.id).toBe("a-3");
    expect(s.focusedZone).toBe("main");
    expect(s.recency.at(-1)).toBe("a-3");
    expect(s.nextId).toBe(4);
  });

  it("pins BOTH when the source was an unpinned preview", () => {
    const s = run(preview("apps/v1/deployments"), { type: "duplicate", id: "a-1" });
    expect(ids(s)).toEqual(["a-1", "a-2"]);
    expect(s.activities["a-1"].pinned).toBe(true);
    expect(s.activities["a-2"].pinned).toBe(true);
    expect(previewIdOf(s, "main")).toBeNull();
  });

  it("the copy stays in the source's zone (right inspector)", () => {
    const s = run(open({ kind: "inspector", target: "pod/a", zone: "right" }), { type: "duplicate", id: "a-1" });
    expect(ids(s, "right")).toEqual(["a-1", "a-2"]);
    expect(s.activities["a-2"].zone).toBe("right");
  });

  it("is a no-op (same state) for session kinds, closeRequiresConfirm tabs and unknown ids", () => {
    const s = run(
      open({ kind: "terminal", target: "", zone: "bottom", sessionId: "s-1" }),
      open({ kind: "logs", target: "pod/p", zone: "bottom" }),
    );
    expect(step(s, { type: "duplicate", id: "a-1" })).toBe(s);
    expect(step(s, { type: "duplicate", id: "a-2" })).toBe(s);
    expect(step(s, { type: "duplicate", id: "nope" })).toBe(s);
  });

  it("is a no-op when the zone is full of pinned tabs (cap unchanged)", () => {
    let s = initialShellState();
    for (let i = 0; i < MAX_TABS_PER_ZONE; i += 1) s = step(s, open({ target: `g/v/r${i}`, pinned: true }));
    expect(step(s, { type: "duplicate", id: "a-1" })).toBe(s);
  });
});
