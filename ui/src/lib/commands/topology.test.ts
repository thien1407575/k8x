/**
 * CS-33 slice 33-3b acceptance - `topology.open` command. Planner-owned - READ-ONLY for implementers.
 *
 * `commands/topology.ts` exports TOPOLOGY_COMMAND_IDS / TOPOLOGY_COMMANDS. PREPENDED to the registry
 * right after the helm ids: index 3. Registry extended: "topology" domain in COMMAND_ID_PATTERN and
 * "Topology" in `CommandCategory`. User-only (`agentAllowed: false`), no args, no keybinding, no deep link.
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_ID_PATTERN, COMMAND_IDS, createCommandRegistry } from "./registry";
import { TOPOLOGY_COMMANDS, TOPOLOGY_COMMAND_IDS } from "./topology";
import { DEFAULT_KEYBINDINGS } from "./keybindings";
import { parseWhen } from "./when";
import topoSource from "./topology.ts?raw";

const ID = "topology.open";

describe("topology command catalog", () => {
  it("declares exactly topology.open and registers it at index 3, once", () => {
    expect<string[]>([...TOPOLOGY_COMMAND_IDS]).toEqual([ID]);
    expect<string>(COMMAND_IDS[3]).toBe(ID);
    expect(COMMANDS[3]).toEqual(TOPOLOGY_COMMANDS[0]);
    expect(COMMAND_IDS.filter((i) => (i as string) === ID)).toHaveLength(1);
    expect(COMMAND_ID_PATTERN.test(ID)).toBe(true);
  });

  it("descriptor: Topology category, read-only, user-only, no args, connected-only", () => {
    const d = TOPOLOGY_COMMANDS[0];
    expect(d).toMatchObject({
      id: ID,
      title: "Open Topology",
      category: "Topology",
      mutating: false,
      agentAllowed: false,
      args: { type: "object", properties: {}, required: [], additionalProperties: false },
    });
    expect(d.when).toContain("clusterConnected");
    expect(parseWhen(d.when ?? "("), "when").not.toBeNull();
    expect((d.cliEquivalent ?? "").length).toBeGreaterThan(0);
    expect(COMMANDS.filter((c) => c.agentAllowed).map((c) => c.id as string)).not.toContain(ID);
  });
});

describe("topology command dispatch", () => {
  it("refuses an agent before the handler; rejects any args", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [ID]: handler } as never);
    expect(reg.dispatch({ id: ID, args: {}, source: "agent" }, { clusterConnected: true })).toMatchObject({ ok: false, code: "agentForbidden" });
    for (const args of [{ kind: "Pod" }, { name: "x" }, { namespace: "kube-system" }, { clusterId: "x" }]) {
      expect(reg.dispatch({ id: ID, args, source: "palette" }, { clusterConnected: true })).toMatchObject({ ok: false, code: "invalidArgs" });
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("palette dispatch runs only when connected", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [ID]: handler } as never);
    expect(reg.dispatch({ id: ID, args: {}, source: "palette" }, { clusterConnected: true })).toMatchObject({ ok: true });
    expect(reg.dispatch({ id: ID, args: {}, source: "palette" }, { clusterConnected: false })).toMatchObject({ ok: false });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("no keybinding, deep link or Storage", () => {
  it("DEFAULT_KEYBINDINGS has no row", () => {
    expect(DEFAULT_KEYBINDINGS.some((k) => (k.command as string) === ID)).toBe(false);
  });
  it("source guard", () => {
    const t = topoSource.toLowerCase();
    for (const banned of ["k8x://", "location.hash", "urlsearchparams", "deeplink", "localstorage", "sessionstorage"]) expect(t, banned).not.toContain(banned);
    expect(topoSource).not.toContain("agentAllowed: true");
    expect(topoSource.indexOf(`id: "${ID}"`)).toBeGreaterThanOrEqual(0);
  });
});
