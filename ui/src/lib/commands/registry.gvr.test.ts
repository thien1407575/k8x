/**
 * CS-21 21-2a.1 (R2, Opus) - `resource.openInspector` / `resource.editYaml`
 * gain an optional `gvr`; `namespace` is optional in the schema (cluster-scoped
 * kinds) but required by dispatch for pods (absent gvr or `v1/pods`).
 * No `"*"` sentinel in args. editYaml stays agent-forbidden + mutating.
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, createCommandRegistry, type CommandId } from "./registry";

const CONNECTED = { clusterConnected: true, hasTabs: true };
const IDS = ["resource.openInspector", "resource.editYaml"] as const;
const id = (s: string) => s as string as CommandId;

function setup(cmd: (typeof IDS)[number]) {
  const reg = createCommandRegistry();
  const handler = vi.fn(() => ({ ok: true as const }));
  reg.setHandlers({ [id(cmd)]: handler });
  return { reg, handler };
}

describe.each(IDS)("%s — optional gvr (cs-21 R2)", (cmd) => {
  it("schema: gvr/namespace/name only; gvr and namespace optional, name required", () => {
    const d = COMMANDS.find((c) => c.id === cmd);
    expect(Object.keys(d?.args.properties ?? {}).sort()).toEqual(["gvr", "name", "namespace"]);
    expect(d?.args.required).toEqual(["name"]);
    expect(d?.args.additionalProperties).toBe(false);
  });

  it("accepts an explicit gvr with a namespace", () => {
    const { reg, handler } = setup(cmd);
    const r = reg.dispatch(
      { id: id(cmd), args: { gvr: "apps/v1/deployments", namespace: "shop", name: "web" }, source: "palette" },
      CONNECTED,
    );
    expect(r).toMatchObject({ ok: true });
    expect(handler).toHaveBeenCalledWith({ gvr: "apps/v1/deployments", namespace: "shop", name: "web" }, "palette");
  });

  it("absent gvr means v1/pods (backward compatible)", () => {
    const { reg, handler } = setup(cmd);
    const r = reg.dispatch({ id: id(cmd), args: { namespace: "shop", name: "web-0" }, source: "palette" }, CONNECTED);
    expect(r).toMatchObject({ ok: true });
    const got = (handler.mock.calls[0] as unknown as [{ gvr?: string; namespace: string; name: string }])[0];
    expect(got).toMatchObject({ namespace: "shop", name: "web-0" });
    expect(got.gvr ?? "v1/pods").toBe("v1/pods");
  });

  it("cluster-scoped kind without namespace is accepted", () => {
    const { reg, handler } = setup(cmd);
    const r = reg.dispatch({ id: id(cmd), args: { gvr: "v1/nodes", name: "node-1" }, source: "palette" }, CONNECTED);
    expect(r).toMatchObject({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("a pod without namespace is rejected invalidArgs (absent gvr and explicit v1/pods)", () => {
    const { reg, handler } = setup(cmd);
    for (const args of [{ name: "web-0" }, { gvr: "v1/pods", name: "web-0" }]) {
      expect(reg.dispatch({ id: id(cmd), args, source: "palette" }, CONNECTED)).toMatchObject({
        ok: false,
        code: "invalidArgs",
      });
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("unknown keys are still rejected (no \"*\" sentinel or extra args)", () => {
    const { reg, handler } = setup(cmd);
    expect(
      reg.dispatch({ id: id(cmd), args: { namespace: "shop", name: "web-0", extra: 1 }, source: "palette" }, CONNECTED),
    ).toMatchObject({ ok: false, code: "invalidArgs" });
    expect(
      reg.dispatch({ id: id(cmd), args: { gvr: "v1/nodes", name: "n", cluster: "x" }, source: "palette" }, CONNECTED),
    ).toMatchObject({ ok: false, code: "invalidArgs" });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("resource.editYaml with gvr stays guarded (cs-21 R2)", () => {
  it("agent-forbidden, mutating, no CLI form; agent dispatch with gvr never reaches the handler", () => {
    const d = COMMANDS.find((c) => c.id === "resource.editYaml");
    expect(d).toMatchObject({ mutating: true, agentAllowed: false, cliEquivalent: null });
    const { reg, handler } = setup("resource.editYaml");
    expect(
      reg.dispatch(
        { id: id("resource.editYaml"), args: { gvr: "v1/nodes", name: "node-1" }, source: "agent" },
        CONNECTED,
      ),
    ).toMatchObject({ ok: false, code: "agentForbidden" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("resource.openInspector stays agent-allowed, non-mutating", () => {
    expect(COMMANDS.find((c) => c.id === "resource.openInspector")).toMatchObject({
      mutating: false,
      agentAllowed: true,
    });
  });
});
