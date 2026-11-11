/**
 * CS-18a acceptance tests — shell store reducer
 * (openspec/changes/cs-18a-shell-foundation/design.md §"shellStore semantics";
 * ui-shell §3 activity rules, §6.3 history, UXR-1/UXR-14).
 */
import { describe, expect, it } from "vitest";
import {
  MAX_HISTORY,
  MAX_TABS_PER_ZONE,
  PODS_TARGET,
  activeOf,
  canNavigateBack,
  canNavigateForward,
  focusedActivity,
  initialShellState,
  liveWorkloadsId,
  shellReducer,
  tabsOf,
  type OpenRequest,
  type ShellAction,
  type ShellState,
} from "./shellStore";

const PROD = "prod-eu-west";
const KIND = "kind-k8x-test";

function pods(clusterId: string, namespace = "default", over: Partial<OpenRequest> = {}): OpenRequest {
  return { kind: "workloads", clusterId, namespace, target: PODS_TARGET, ...over };
}

function run(...actions: ShellAction[]): ShellState {
  return actions.reduce(shellReducer, initialShellState());
}

function open(request: OpenRequest, newTab = false): ShellAction {
  return { type: "open", request, newTab };
}

const ids = (s: ShellState, zone: "main" | "bottom" | "right" = "main") => tabsOf(s, zone).map((a) => a.id);

describe("open", () => {
  it("creates a pinned-context tab in main, focuses it and records history", () => {
    const s = run(open(pods(PROD, "checkout")));
    const a = focusedActivity(s);
    expect(a).toMatchObject({
      id: "a-1",
      kind: "workloads",
      clusterId: PROD,
      namespace: "checkout",
      target: PODS_TARGET,
      zone: "main",
      pinned: false,
      sessionId: null,
    });
    expect(ids(s)).toEqual(["a-1"]);
    expect(activeOf(s, "main")?.id).toBe("a-1");
    expect(s.history).toEqual(["a-1"]);
    expect(s.historyIndex).toBe(0);
  });

  it("focuses an existing tab with the same dedupe key instead of duplicating", () => {
    const s = run(open(pods(PROD)), open(pods(KIND)), open(pods(PROD)));
    expect(ids(s)).toEqual(["a-1", "a-2"]);
    expect(focusedActivity(s)?.id).toBe("a-1");
  });

  it("always creates a new tab with newTab (Shift-open)", () => {
    const s = run(open(pods(PROD)), open(pods(PROD), true));
    expect(ids(s)).toEqual(["a-1", "a-2"]);
    expect(focusedActivity(s)?.id).toBe("a-2");
  });

  it("opens into the requested zone and shows it", () => {
    let s = run(open(pods(PROD)), { type: "toggleZone", zone: "bottom" });
    expect(s.zones.bottom.visible).toBe(false);
    s = shellReducer(s, open(pods(PROD, "default", { kind: "logs", target: "pod/api", zone: "bottom" })));
    expect(ids(s, "bottom")).toEqual(["a-2"]);
    expect(s.zones.bottom.visible).toBe(true);
    expect(s.focusedZone).toBe("bottom");
  });

  it("ignores invalid requests (unknown kind, empty cluster or namespace) and returns the same state", () => {
    const s0 = run(open(pods(PROD)));
    expect(shellReducer(s0, open(pods("")))).toBe(s0);
    expect(shellReducer(s0, open(pods(PROD, "")))).toBe(s0);
    expect(
      shellReducer(s0, open({ ...pods(PROD), kind: "bogus" as unknown as OpenRequest["kind"] })),
    ).toBe(s0);
  });

  it("never reuses ids", () => {
    const s = run(open(pods(PROD)), { type: "close", id: "a-1" }, open(pods(PROD)));
    expect(ids(s)).toEqual(["a-2"]);
  });

  it("evicts the least recently focused unpinned, non-session tab when a zone is full", () => {
    const actions: ShellAction[] = [];
    for (let i = 0; i < MAX_TABS_PER_ZONE; i += 1) actions.push(open(pods(PROD, `ns-${i}`)));
    let s = run(...actions);
    expect(ids(s)).toHaveLength(MAX_TABS_PER_ZONE);
    // a-1 pinned, a-2 is a live session → both must survive; a-3 is next LRU.
    s = shellReducer(s, { type: "togglePin", id: "a-1" });
    s = {
      ...s,
      activities: { ...s.activities, "a-2": { ...s.activities["a-2"], kind: "terminal", sessionId: "s-1" } },
    };
    s = shellReducer(s, open(pods(PROD, "overflow")));
    expect(ids(s)).toHaveLength(MAX_TABS_PER_ZONE);
    expect(s.activities["a-1"]).toBeDefined();
    expect(s.activities["a-2"]).toBeDefined();
    expect(s.activities["a-3"]).toBeUndefined();
    expect(focusedActivity(s)?.namespace).toBe("overflow");
  });

  it("is a no-op when a full zone has nothing evictable", () => {
    const actions: ShellAction[] = [];
    for (let i = 0; i < MAX_TABS_PER_ZONE; i += 1) {
      actions.push(open(pods(PROD, `ns-${i}`, { pinned: true })));
    }
    const s = run(...actions);
    expect(shellReducer(s, open(pods(PROD, "overflow")))).toBe(s);
  });
});

describe("focus / close / closeAll", () => {
  it("focus of an unknown id returns the same state", () => {
    const s = run(open(pods(PROD)));
    expect(shellReducer(s, { type: "focus", id: "a-99" })).toBe(s);
  });

  it("closing the active tab activates the most recently focused remaining tab of that zone", () => {
    const s = run(
      open(pods(PROD, "a")),
      open(pods(PROD, "b")),
      open(pods(PROD, "c")),
      { type: "focus", id: "a-1" },
      { type: "focus", id: "a-3" },
      { type: "close", id: "a-3" },
    );
    expect(ids(s)).toEqual(["a-1", "a-2"]);
    expect(activeOf(s, "main")?.id).toBe("a-1");
  });

  it("closing the last tab of a side zone falls focus back to main", () => {
    const s = run(
      open(pods(PROD)),
      open(pods(PROD, "default", { kind: "logs", target: "pod/x", zone: "right" })),
      { type: "close", id: "a-2" },
    );
    expect(activeOf(s, "right")).toBeNull();
    expect(s.focusedZone).toBe("main");
    expect(focusedActivity(s)?.id).toBe("a-1");
  });

  it("closeAll closes unpinned tabs of every zone when no zone is given", () => {
    const s = run(
      open(pods(PROD, "a")),
      open(pods(PROD, "b", { pinned: true })),
      open(pods(PROD, "c", { kind: "logs", target: "pod/x", zone: "bottom" })),
      { type: "closeAll" },
    );
    expect(ids(s)).toEqual(["a-2"]);
    expect(ids(s, "bottom")).toEqual([]);
    expect(activeOf(s, "main")?.id).toBe("a-2");
  });

  it("closeAll with a zone only touches that zone", () => {
    const s = run(
      open(pods(PROD, "a")),
      open(pods(PROD, "c", { kind: "logs", target: "pod/x", zone: "bottom" })),
      { type: "closeAll", zone: "bottom" },
    );
    expect(ids(s)).toEqual(["a-1"]);
    expect(ids(s, "bottom")).toEqual([]);
  });

  it("closeAll never closes a tab that requires confirmation (live session — W5/W7 fallback)", () => {
    let s = run(open(pods(PROD, "a")), open(pods(PROD, "b")));
    s = {
      ...s,
      activities: { ...s.activities, "a-2": { ...s.activities["a-2"], kind: "terminal", sessionId: "s-1" } },
    };
    s = shellReducer(s, { type: "closeAll" });
    expect(ids(s)).toEqual(["a-2"]);
  });

  it("closeAll of everything leaves empty zones and no focused activity", () => {
    const s = run(open(pods(PROD)), open(pods(KIND)), { type: "closeAll" });
    expect(s.nextId).toBe(3);
    expect(Object.keys(s.activities)).toEqual([]);
    expect(focusedActivity(s)).toBeNull();
    expect(canNavigateBack(s)).toBe(false);
  });
});

describe("moveTo (ui-shell §3 Move to ▸)", () => {
  it("moves a tab to another zone, keeps its id/pins and focuses it there", () => {
    const s = run(open(pods(PROD, "checkout")), { type: "moveTo", id: "a-1", zone: "bottom" });
    expect(ids(s)).toEqual([]);
    expect(ids(s, "bottom")).toEqual(["a-1"]);
    expect(s.activities["a-1"]).toMatchObject({ zone: "bottom", clusterId: PROD, namespace: "checkout" });
    expect(s.focusedZone).toBe("bottom");
    expect(s.zones.bottom.visible).toBe(true);
    expect(activeOf(s, "main")).toBeNull();
  });

  it("moving to the same zone or an unknown id is a no-op", () => {
    const s = run(open(pods(PROD)));
    expect(shellReducer(s, { type: "moveTo", id: "a-1", zone: "main" })).toBe(s);
    expect(shellReducer(s, { type: "moveTo", id: "nope", zone: "right" })).toBe(s);
  });
});

describe("history back/forward (UXR-14, ui-shell §6.3)", () => {
  it("walks focus history both ways without pushing new entries", () => {
    let s = run(open(pods(PROD, "a")), open(pods(PROD, "b")), open(pods(PROD, "c")));
    expect(canNavigateBack(s)).toBe(true);
    expect(canNavigateForward(s)).toBe(false);
    s = shellReducer(s, { type: "navigateBack" });
    expect(focusedActivity(s)?.id).toBe("a-2");
    s = shellReducer(s, { type: "navigateBack" });
    expect(focusedActivity(s)?.id).toBe("a-1");
    expect(canNavigateBack(s)).toBe(false);
    s = shellReducer(s, { type: "navigateForward" });
    expect(focusedActivity(s)?.id).toBe("a-2");
    expect(s.history).toEqual(["a-1", "a-2", "a-3"]);
  });

  it("a new focus after going back truncates the forward entries", () => {
    const s = run(
      open(pods(PROD, "a")),
      open(pods(PROD, "b")),
      open(pods(PROD, "c")),
      { type: "navigateBack" },
      { type: "navigateBack" },
      { type: "focus", id: "a-3" },
    );
    expect(s.history).toEqual(["a-1", "a-3"]);
    expect(canNavigateForward(s)).toBe(false);
  });

  it("re-focusing the current entry does not grow history", () => {
    const s = run(open(pods(PROD)), { type: "focus", id: "a-1" }, { type: "focus", id: "a-1" });
    expect(s.history).toEqual(["a-1"]);
  });

  it("skips closed activities", () => {
    let s = run(
      open(pods(PROD, "a")),
      open(pods(PROD, "b")),
      open(pods(PROD, "c")),
      { type: "close", id: "a-2" },
    );
    s = shellReducer(s, { type: "navigateBack" });
    expect(focusedActivity(s)?.id).toBe("a-1");
  });

  it("crosses zones and re-shows the target zone", () => {
    let s = run(
      open(pods(PROD)),
      open(pods(PROD, "default", { kind: "logs", target: "pod/x", zone: "bottom" })),
      { type: "focus", id: "a-1" },
      { type: "toggleZone", zone: "bottom" },
    );
    expect(s.history).toEqual(["a-1", "a-2", "a-1"]);
    s = shellReducer(s, { type: "navigateBack" });
    expect(focusedActivity(s)?.id).toBe("a-2");
    expect(s.focusedZone).toBe("bottom");
    expect(s.zones.bottom.visible).toBe(true);
    s = shellReducer(s, { type: "navigateForward" });
    expect(focusedActivity(s)?.id).toBe("a-1");
  });

  it("skips the entry that is already focused after a close fallback", () => {
    let s = run(
      open(pods(PROD, "a")),
      open(pods(PROD, "b")),
      open(pods(PROD, "c")),
      { type: "focus", id: "a-2" },
      { type: "focus", id: "a-3" },
      { type: "close", id: "a-3" },
    );
    // close does not record history; focus fell back to a-2 (most recent).
    expect(focusedActivity(s)?.id).toBe("a-2");
    s = shellReducer(s, { type: "navigateBack" });
    expect(focusedActivity(s)?.id).toBe("a-1");
  });

  it("back/forward at the ends return the same state", () => {
    const s = run(open(pods(PROD)));
    expect(shellReducer(s, { type: "navigateBack" })).toBe(s);
    expect(shellReducer(s, { type: "navigateForward" })).toBe(s);
  });

  it("is bounded to MAX_HISTORY entries", () => {
    const actions: ShellAction[] = [open(pods(PROD, "a")), open(pods(PROD, "b"))];
    for (let i = 0; i < MAX_HISTORY * 2; i += 1) {
      actions.push({ type: "focus", id: i % 2 === 0 ? "a-1" : "a-2" });
    }
    const s = run(...actions);
    expect(s.history.length).toBe(MAX_HISTORY);
    expect(s.historyIndex).toBe(MAX_HISTORY - 1);
  });
});

describe("toggleZone / togglePin", () => {
  it("hides and shows side zones; hiding the focused zone refocuses main", () => {
    let s = run(open(pods(PROD)), open(pods(PROD, "x", { kind: "logs", target: "pod/x", zone: "right" })));
    expect(s.focusedZone).toBe("right");
    s = shellReducer(s, { type: "toggleZone", zone: "right" });
    expect(s.zones.right.visible).toBe(false);
    expect(s.focusedZone).toBe("main");
    s = shellReducer(s, { type: "toggleZone", zone: "right" });
    expect(s.zones.right.visible).toBe(true);
  });

  it("main cannot be hidden", () => {
    const s = run(open(pods(PROD)));
    expect(shellReducer(s, { type: "toggleZone", zone: "main" })).toBe(s);
  });

  it("togglePin flips the pin flag", () => {
    let s = run(open(pods(PROD)), { type: "togglePin", id: "a-1" });
    expect(s.activities["a-1"].pinned).toBe(true);
    s = shellReducer(s, { type: "togglePin", id: "a-1" });
    expect(s.activities["a-1"].pinned).toBe(false);
  });
});

describe("liveWorkloadsId (one live pods subscription — R5)", () => {
  it("is the focused-zone workloads tab of the window cluster", () => {
    const s = run(open(pods(PROD)));
    expect(liveWorkloadsId(s, PROD)).toBe("a-1");
  });

  it("is null when the window has no cluster or the active tab is of another cluster", () => {
    const s = run(open(pods(PROD)));
    expect(liveWorkloadsId(s, null)).toBeNull();
    expect(liveWorkloadsId(s, KIND)).toBeNull();
  });

  it("prefers the focused zone, then main → bottom → right, visible zones only", () => {
    let s = run(
      open(pods(PROD, "a")),
      open(pods(PROD, "b", { zone: "bottom" })),
      open(pods(PROD, "c", { zone: "right" })),
    );
    expect(s.focusedZone).toBe("right");
    expect(liveWorkloadsId(s, PROD)).toBe("a-3");
    s = shellReducer(s, { type: "toggleZone", zone: "right" });
    expect(liveWorkloadsId(s, PROD)).toBe("a-1");
    s = shellReducer(s, { type: "closeAll", zone: "main" });
    expect(liveWorkloadsId(s, PROD)).toBe("a-2");
  });

  it("ignores non-workloads active tabs", () => {
    const s = run(open(pods(PROD, "x", { kind: "logs", target: "pod/x" })));
    expect(liveWorkloadsId(s, PROD)).toBeNull();
  });
});

describe("purity", () => {
  it("never mutates its input", () => {
    const s0 = run(open(pods(PROD)), open(pods(KIND)));
    const snapshot = JSON.stringify(s0);
    shellReducer(s0, { type: "close", id: "a-1" });
    shellReducer(s0, { type: "moveTo", id: "a-2", zone: "right" });
    shellReducer(s0, { type: "closeAll" });
    shellReducer(s0, { type: "navigateBack" });
    expect(JSON.stringify(s0)).toBe(snapshot);
  });
});
