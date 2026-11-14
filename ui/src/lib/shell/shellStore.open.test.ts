/**
 * CS-06b-2c-1 acceptance tests — `openOutcome` (cs-06b-2b security review
 * L4: the deep-link handler must know whether the route was stored before
 * it reports success; openspec/changes/cs-06b-2c-columns-autocomplete/
 * design.md §openOutcome).
 */
import { describe, expect, it } from "vitest";
import {
  MAX_ACTIVITY_ROUTE_LENGTH,
  MAX_TABS_PER_ZONE,
  initialShellState,
  openOutcome,
  shellReducer,
  type OpenRequest,
  type ShellState,
} from "./shellStore";

const pods = (namespace: string, route?: string): OpenRequest => ({
  kind: "workloads",
  clusterId: "c",
  namespace,
  target: "v1/pods",
  ...(route === undefined ? {} : { route }),
});

describe("openOutcome (CS-06b-2c-1, L4)", () => {
  it("a new activity: id of the created tab, state = the reducer result (route stored)", () => {
    const s0 = initialShellState();
    const out = openOutcome(s0, pods("web", "l=app%3Dweb"));
    expect(out.state).toEqual(shellReducer(s0, { type: "open", request: pods("web", "l=app%3Dweb") }));
    expect(out.id).toBe("a-1");
    expect(out.state.activities["a-1"].route).toBe("l=app%3Dweb");
  });

  it("a deduped activity: id of the existing tab, its route replaced", () => {
    let s0 = shellReducer(initialShellState(), { type: "open", request: pods("web", "l=a%3Db") });
    s0 = shellReducer(s0, { type: "open", request: pods("api") });
    const out = openOutcome(s0, pods("web", "l=x%3Dy"));
    expect(out.id).toBe("a-1");
    expect(out.state.activities["a-1"].route).toBe("l=x%3Dy");
    expect(Object.keys(out.state.activities)).toHaveLength(2);
    // the same request again (tab already focused, same route): still that tab, not "rejected"
    expect(openOutcome(out.state, pods("web", "l=x%3Dy")).id).toBe("a-1");
    // newTab forces a new activity even when one would dedupe
    const forced = openOutcome(s0, pods("web"), true);
    expect(forced.id).toBe("a-3");
  });

  it("a rejected request (zone full of pinned tabs, invalid request) → id null, same state", () => {
    let s: ShellState = initialShellState();
    for (let i = 0; i < MAX_TABS_PER_ZONE; i += 1) {
      s = shellReducer(s, { type: "open", request: { ...pods(`ns-${i}`), pinned: true } });
    }
    const full = openOutcome(s, pods("one-more", "l=a%3Db"));
    expect(full.id).toBeNull();
    expect(full.state).toBe(s);
    const invalid = openOutcome(s, { ...pods(""), namespace: "" });
    expect(invalid).toEqual({ state: s, id: null });
  });

  it("an oversize route: the tab opens but carries no route — the caller can tell", () => {
    const s0 = initialShellState();
    const out = openOutcome(s0, pods("web", "l=" + "a".repeat(MAX_ACTIVITY_ROUTE_LENGTH)));
    expect(out.id).toBe("a-1");
    expect(Object.hasOwn(out.state.activities["a-1"], "route")).toBe(false);
  });
});
