/**
 * CS-25-2 acceptance (planner-owned, READ-ONLY) - registry command
 * `resource.portForwardService` (OQ-25-3/OQ-25-6): user-only, mutating,
 * Service target args, no CLI form, never reachable by an agent.
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_IDS, createCommandRegistry, type CommandId } from "./registry";

const ID = "resource.portForwardService" as string as CommandId;
const CONNECTED = { clusterConnected: true, hasTabs: true };

describe("resource.portForwardService (CS-25-2)", () => {
  it("is in COMMAND_IDS exactly once and listed in COMMANDS", () => {
    expect(COMMAND_IDS.filter((i) => (i as string) === ID)).toHaveLength(1);
    expect(COMMANDS.some((c) => c.id === ID)).toBe(true);
  });

  it("descriptor: Resource, clusterConnected, mutating, agent-forbidden, no CLI form, Service args", () => {
    const d = COMMANDS.find((c) => c.id === ID);
    expect(d).toMatchObject({
      category: "Resource",
      when: "clusterConnected",
      mutating: true,
      agentAllowed: false,
      cliEquivalent: null,
    });
    expect(typeof d?.title).toBe("string");
    expect(d?.title).toMatch(/port.?forward/i);
    expect(d?.args.required).toEqual(["namespace", "name"]);
    expect(Object.keys(d?.args.properties ?? {}).sort()).toEqual(["name", "namespace"]);
    for (const k of ["clusterId", "cluster", "context", "kubeconfig", "host", "bind"]) {
      expect(Object.keys(d?.args.properties ?? {})).not.toContain(k);
    }
  });

  it("agent source is refused (agentForbidden), handler never runs, audit records no args", () => {
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [ID]: handler });
    const r = reg.dispatch({ id: ID, args: { namespace: "shop", name: "web" }, source: "agent" }, CONNECTED);
    expect(r).toMatchObject({ ok: false, code: "agentForbidden" });
    expect(handler).not.toHaveBeenCalled();
    expect(reg.audit().at(-1)).toMatchObject({ id: ID, source: "agent", args: null });
  });

  it("the user (keyboard / palette) reaches it; invalid args and a disconnected cluster are refused", () => {
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [ID]: handler });
    expect(reg.dispatch({ id: ID, args: { namespace: "shop", name: "web" }, source: "palette" }, CONNECTED)).toMatchObject({
      ok: true,
    });
    expect(handler).toHaveBeenCalledWith({ namespace: "shop", name: "web" }, "palette");
    expect(reg.dispatch({ id: ID, args: { namespace: "shop" }, source: "palette" }, CONNECTED).ok).toBe(false);
    expect(
      reg.dispatch({ id: ID, args: { namespace: "shop", name: "web" }, source: "palette" }, { clusterConnected: false, hasTabs: false })
        .ok,
    ).toBe(false);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
