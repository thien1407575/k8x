/**
 * CS-22-4 acceptance (planner-owned, READ-ONLY for implementers) — registry
 * entries for the workload operations (design D12 / §4.2): `resource.rolloutUndo`,
 * `resource.cordon`, `resource.uncordon`, `resource.drain` appended LAST,
 * mutating, agent-forbidden, no CLI form, no keybinding. Companion to the
 * evolved pins in registry.test.ts / registry.goto.test.ts / registry.sidebar.test.ts
 * / newWindow.test.ts (integrity acks IA-22-4-a..f).
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_IDS, createCommandRegistry, type CommandId } from "./registry";
import { DEFAULT_KEYBINDINGS as KEYBINDINGS } from "./keybindings";

const IDS = ["resource.rolloutUndo", "resource.cordon", "resource.uncordon", "resource.drain"] as const;
const asId = (id: string) => id as CommandId;
const CONNECTED = { clusterConnected: true };

describe("CS-22 workload command entries (D12)", () => {
  // evolved by merge cs-26 (IA-26-merge-b): workbench.newTerminal (CS-26-5) is appended after this block.
  it("the 4 ids directly precede workbench.newTerminal (the last id), in this order, each exactly once, and COMMANDS mirrors them", () => {
    // evolved by cs-31 (planner edit, IA-31-3-b): the 7 CS-31 layout ids are appended after workbench.newTerminal - slice(-5,-1) became slice(-12,-8).
    expect<string[]>(COMMAND_IDS.slice(-12, -8)).toEqual([...IDS]);
    for (const id of IDS) expect(COMMAND_IDS.filter((i) => (i as string) === id), id).toHaveLength(1);
    expect(COMMANDS.slice(-12, -8).map((c) => c.id as string)).toEqual([...IDS]);
  });

  it("every entry: Resource, clusterConnected, mutating, agent-forbidden, no CLI equivalent, no keybinding", () => {
    for (const id of IDS) {
      const d = COMMANDS.find((c) => (c.id as string) === id);
      expect(d, id).toMatchObject({
        category: "Resource",
        when: "clusterConnected",
        mutating: true,
        agentAllowed: false,
        cliEquivalent: null,
      });
      expect(KEYBINDINGS.filter((k) => (k.command as string) === id), id).toEqual([]);
      for (const k of ["clusterId", "cluster", "context", "kubeconfig"]) {
        expect(Object.keys(d?.args.properties ?? {}), `${id}.${k}`).not.toContain(k);
      }
    }
  });

  it("resource.rolloutUndo takes TARGET_ARGS (gvr, namespace, name); cordon / uncordon / drain take {name} only", () => {
    const get = (id: string) => COMMANDS.find((c) => (c.id as string) === id);
    expect(get("resource.rolloutUndo")?.args.required).toEqual(["gvr", "namespace", "name"]);
    expect(Object.keys(get("resource.rolloutUndo")?.args.properties ?? {}).sort()).toEqual(["gvr", "name", "namespace"]);
    for (const id of ["resource.cordon", "resource.uncordon", "resource.drain"]) {
      expect(get(id)?.args.required, id).toEqual(["name"]);
      expect(Object.keys(get(id)?.args.properties ?? {}), id).toEqual(["name"]);
    }
  });

  it("agents are refused before any handler runs; extra / cluster-naming args are rejected; valid user dispatch reaches the handler", () => {
    const good: Record<string, Record<string, unknown>> = {
      "resource.rolloutUndo": { gvr: "apps/v1/deployments", namespace: "shop", name: "api" },
      "resource.cordon": { name: "node-a.example.com" },
      "resource.uncordon": { name: "node-a.example.com" },
      "resource.drain": { name: "node-a.example.com" },
    };
    for (const id of IDS) {
      const reg = createCommandRegistry();
      const handler = vi.fn(() => ({ ok: true as const }));
      reg.setHandlers({ [id]: handler });
      expect(reg.dispatch({ id: asId(id), args: good[id], source: "agent" }, CONNECTED), id).toMatchObject({
        ok: false,
        code: "agentForbidden",
      });
      expect(handler).not.toHaveBeenCalled();
      for (const extra of [{ context: "prod" }, { clusterId: "c1" }, { force: true }]) {
        expect(reg.dispatch({ id: asId(id), args: { ...good[id], ...extra }, source: "menu" }, CONNECTED), id).toMatchObject({
          ok: false,
        });
      }
      expect(handler).not.toHaveBeenCalled();
      expect(reg.dispatch({ id: asId(id), args: good[id], source: "menu" }, CONNECTED), id).toMatchObject({ ok: true });
      expect(handler).toHaveBeenCalledTimes(1);
    }
  });

  it("node commands reject a name that is not an object name (slash / control characters / empty)", () => {
    for (const id of ["resource.cordon", "resource.uncordon", "resource.drain"]) {
      const reg = createCommandRegistry();
      const handler = vi.fn(() => ({ ok: true as const }));
      reg.setHandlers({ [id]: handler });
      for (const name of ["a/b", "a\nb", ""]) {
        expect(reg.dispatch({ id: asId(id), args: { name }, source: "menu" }, CONNECTED), `${id} ${JSON.stringify(name)}`).toMatchObject({
          ok: false,
        });
      }
      expect(handler).not.toHaveBeenCalled();
    }
  });
});
