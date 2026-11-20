/**
 * CS-29a slice 29-5 acceptance (RED, planner-written, READ-ONLY for the
 * implementer) — registry commands `view.topNodes` ("Top: nodes by CPU") and
 * `view.topPods` ("Top: pods by CPU"). They open/focus the list with sort =
 * CPU descending (handlers live in App.tsx). No args, no cluster/context
 * argument (DECISIONS #34), no default keybinding, no new setting.
 * `agentAllowed: false` while CS-20 (app-control tools) is on hold
 * (design-review Q5).
 *
 * Placement: both ids go right AFTER `view.showResource`, so the existing tail
 * pins stay valid (`workbench.openSettings`, `workbench.toggleSideBar`,
 * `workbench.newWindow` — the 3 ids immediately before the 4 CS-22 workload ids; IA-22-merge-a).
 * NOTE (tasks.md, IA-29-b): two pre-existing tests pin the exact ordered list
 * of `agentAllowed: false` commands and must be extended by these two ids —
 * `registry.test.ts` ("only switchContext and toggleTerminal…") and
 * `registry.goto.test.ts`; that edit is an integrity-ack, not done here.
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_IDS, createCommandRegistry } from "./registry";
import { DEFAULT_KEYBINDINGS } from "./keybindings";

const TOP = [
  { id: "view.topNodes", title: "Top: nodes by CPU" },
  { id: "view.topPods", title: "Top: pods by CPU" },
] as const;
const descriptor = (id: string) => COMMANDS.find((c) => (c.id as string) === id);

describe("view.topNodes / view.topPods (CS-29a)", () => {
  it("are registered once each, right after view.showResource; the tail pins hold", () => {
    const ids = COMMAND_IDS as readonly string[];
    for (const { id } of TOP) expect(ids.filter((i) => i === id)).toHaveLength(1);
    const at = ids.indexOf("view.showResource");
    expect(ids[at + 1]).toBe("view.topNodes");
    expect(ids[at + 2]).toBe("view.topPods");
    // evolved by merge cs-22 (IA-22-merge-a): the 4 CS-22 workload ids (design D12) are appended after the
    // workbench trio, so the trio is pinned immediately before that block (was the last 3 ids). The CS-22 block
    // itself is pinned as the last 4 by registry.workload.test.ts / newWindow.test.ts.
    // evolved by merge cs-26 (IA-26-merge-b): workbench.newTerminal (CS-26-5) is appended after the CS-22 block.
    // evolved by cs-31 (planner edit, IA-31-3-b): the 7 CS-31 layout ids are appended last - slice(-8,-5) became slice(-15,-12).
    expect(ids.slice(-15, -12)).toEqual(["workbench.openSettings", "workbench.toggleSideBar", "workbench.newWindow"]);
    expect(COMMANDS.map((c) => c.id as string)).toEqual([...ids]);
  });

  for (const { id, title } of TOP) {
    it(`${id}: View category, connected cluster, no args, not mutating, closed to agents`, () => {
      expect(descriptor(id)).toEqual({
        id,
        title,
        category: "View",
        when: "clusterConnected",
        mutating: false,
        agentAllowed: false,
        args: { type: "object", properties: {}, required: [], additionalProperties: false },
        cliEquivalent: null,
      });
    });

    it(`${id}: palette / keyboard / menu reach the handler, agent is refused, extra args are rejected`, () => {
      const reg = createCommandRegistry();
      const handler = vi.fn(() => ({ ok: true as const }));
      reg.setHandlers({ [id]: handler } as never);
      const ctx = { clusterConnected: true, hasTabs: true };
      for (const source of ["keyboard", "palette", "menu"] as const) {
        expect(reg.dispatch({ id: id as never, args: {}, source }, ctx)).toMatchObject({ ok: true });
      }
      expect(handler).toHaveBeenCalledTimes(3);
      expect(reg.dispatch({ id: id as never, args: {}, source: "agent" }, ctx)).toMatchObject({
        ok: false,
        code: "agentForbidden",
      });
      expect(handler).toHaveBeenCalledTimes(3);
      for (const args of [{ clusterId: "x" }, { context: "x" }, { sort: "memory" }]) {
        expect(reg.dispatch({ id: id as never, args, source: "palette" }, ctx)).toMatchObject({
          ok: false,
          code: "invalidArgs",
        });
      }
    });

    it(`${id}: has no default keybinding`, () => {
      expect(DEFAULT_KEYBINDINGS.filter((k) => (k.command as string) === id)).toEqual([]);
    });
  }
});
