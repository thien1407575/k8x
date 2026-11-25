/**
 * CS-16a acceptance — command registry + dispatcher (ui-shell §6.1,
 * DECISIONS #33: agent-invocable shape for CS-20;
 * openspec/changes/cs-16a-palette-registry/design.md §registry.ts).
 */
import { describe, expect, it, vi } from "vitest";
import {
  AUDIT_LIMIT,
  COMMANDS,
  COMMAND_IDS,
  COMMAND_ID_PATTERN,
  COMMAND_SOURCES,
  createCommandRegistry,
  type CommandDescriptor,
  type CommandId,
} from "./registry";
import { DEFAULT_KEYBINDINGS as KEYBINDINGS } from "./keybindings";
import { parseWhen } from "./when";

const CONNECTED = { clusterConnected: true, hasTabs: true };

describe("catalog (frozen shape)", () => {
  it("lists exactly COMMAND_IDS, once each, in order", () => {
    expect(COMMANDS.map((c) => c.id)).toEqual([...COMMAND_IDS]);
  });

  it("ids follow domain.verb camelCase", () => {
    for (const id of COMMAND_IDS) expect(COMMAND_ID_PATTERN.test(id), id).toBe(true);
  });

  it("descriptors are pure JSON (no closures) — the CS-20 hook", () => {
    expect(JSON.parse(JSON.stringify(COMMANDS))).toEqual(COMMANDS);
    for (const c of COMMANDS) {
      for (const v of Object.values(c)) expect(typeof v).not.toBe("function");
    }
  });

  // evolved by cs-11 (planner edit, design §4.2): port-forward opens a network
  // path into the pod (RBAC `create pods/portforward`) — mutating like exec.
  // evolved by cs-09 (planner edit, design §4.2): the YAML editor can apply
  // (SSA) — mutating, appended last.
  // evolved by cs-12 (planner edit, design §4.2): delete / scale / restart —
  // mutating, appended last.
  it("the only mutating commands are resource.shell, resource.portForward, resource.editYaml and the CS-12 mutations (CS-10b/CS-11/CS-09/CS-12 planner edits)", () => {
    expect(COMMANDS.filter((c) => c.mutating).map((c) => c.id)).toEqual([
      // evolved by cs-33 (33-3a, insert-only integrity-ack): helm rollback / uninstall mutate the cluster (prepended)
      "helm.release.rollback",
      "helm.release.uninstall",
      "yaml.applyDocuments", // evolved by cs-33 (33-3c, insert-only integrity-ack): applies user-supplied documents (prepended)
      "resource.shell",
      "resource.portForward",
      "resource.portForwardService", // evolved by cs-25-2 (planner edit, OQ-25-6): Service port-forward is mutating
      "resource.editYaml",
      "resource.delete",
      "resource.scale",
      "resource.restart",
      // evolved by cs-22 (planner edit, IA-22-4-a): rollout undo / cordon / uncordon / drain mutate the cluster
      "resource.rolloutUndo",
      "resource.cordon",
      "resource.uncordon",
      "resource.drain",
    ]);
  });

  it("resource.delete / scale / restart: Resource, target args, mutating, agent-forbidden, no CLI form, no key (CS-12)", () => {
    const expected: Array<[string, string]> = [
      ["resource.delete", "Delete Resource…"],
      ["resource.scale", "Scale Workload…"],
      ["resource.restart", "Restart Workload…"],
    ];
    for (const [id, title] of expected) {
      const d = COMMANDS.find((c) => c.id === (id as string as CommandId));
      expect(d, id).toMatchObject({
        title,
        category: "Resource",
        when: "clusterConnected",
        mutating: true,
        agentAllowed: false,
        cliEquivalent: null,
      });
      expect(d?.args.required, id).toEqual(["gvr", "namespace", "name"]);
      expect(Object.keys(d?.args.properties ?? {}).sort(), id).toEqual(["gvr", "name", "namespace"]);
      // Destructive actions never get a direct key (ui-shell D5 / §6.3).
      expect(KEYBINDINGS.filter((k) => k.command === id), id).toEqual([]);
      const reg = createCommandRegistry();
      const handler = vi.fn(() => ({ ok: true as const }));
      reg.setHandlers({ [id]: handler });
      const args = { gvr: "apps/v1/deployments", namespace: "shop", name: "api" };
      expect(reg.dispatch({ id: id as string as CommandId, args, source: "agent" }, CONNECTED)).toMatchObject({
        ok: false,
        code: "agentForbidden",
      });
      expect(handler).not.toHaveBeenCalled();
      expect(
        reg.dispatch({ id: id as string as CommandId, args: { ...args, context: "prod" }, source: "menu" }, CONNECTED),
      ).toMatchObject({ ok: false });
      expect(handler).not.toHaveBeenCalled();
    }
  });

  it("resource.editYaml: Resource, pod args, mutating, agent-forbidden, no CLI form (CS-09)", () => {
    const Y = "resource.editYaml" as string as CommandId;
    const d = COMMANDS.find((c) => c.id === Y);
    expect(d).toMatchObject({
      title: "Edit YAML",
      category: "Resource",
      when: "clusterConnected",
      mutating: true,
      agentAllowed: false,
      cliEquivalent: null,
    });
    // evolved by cs-21 (planner edit, R2): optional `gvr`; `namespace` optional in the
    // schema (cluster-scoped kinds) — pods without namespace are refused by dispatch.
    expect(d?.args.required).toEqual(["name"]);
    expect(Object.keys(d?.args.properties ?? {}).sort()).toEqual(["gvr", "name", "namespace"]);
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [Y]: handler });
    const r = reg.dispatch({ id: Y, args: { namespace: "shop", name: "web-0" }, source: "agent" }, CONNECTED);
    expect(r).toMatchObject({ ok: false, code: "agentForbidden" });
    expect(handler).not.toHaveBeenCalled();
    expect(reg.audit().at(-1)).toMatchObject({ id: Y, source: "agent", args: null });
    expect(reg.dispatch({ id: Y, args: { namespace: "shop", name: "web-0" }, source: "palette" }, CONNECTED)).toMatchObject({
      ok: true,
    });
    expect(handler).toHaveBeenCalledWith({ namespace: "shop", name: "web-0" }, "palette");
  });

  it("resource.portForward: Resource, pod args, mutating, agent-forbidden, no CLI form (CS-11)", () => {
    const PF = "resource.portForward" as string as CommandId;
    const d = COMMANDS.find((c) => c.id === PF);
    expect(d).toMatchObject({
      title: "Port Forward",
      category: "Resource",
      when: "clusterConnected",
      mutating: true,
      agentAllowed: false,
      cliEquivalent: null,
    });
    expect(d?.args.required).toEqual(["namespace", "name"]);
    expect(Object.keys(d?.args.properties ?? {}).sort()).toEqual(["name", "namespace"]);
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [PF]: handler });
    const r = reg.dispatch({ id: PF, args: { namespace: "shop", name: "web-0" }, source: "agent" }, CONNECTED);
    expect(r).toMatchObject({ ok: false, code: "agentForbidden" });
    expect(handler).not.toHaveBeenCalled();
    expect(reg.audit().at(-1)).toMatchObject({ id: PF, source: "agent", args: null });
    // The user (keyboard / menu) reaches it.
    expect(reg.dispatch({ id: PF, args: { namespace: "shop", name: "web-0" }, source: "keyboard" }, CONNECTED)).toMatchObject({
      ok: true,
    });
    expect(handler).toHaveBeenCalledWith({ namespace: "shop", name: "web-0" }, "keyboard");
  });

  it("resource.shell: Resource, pod args, agent-forbidden, no CLI form (CS-10b)", () => {
    const d = COMMANDS.find((c) => c.id === ("resource.shell" as string));
    expect(d).toMatchObject({
      title: "Shell",
      category: "Resource",
      when: "clusterConnected",
      mutating: true,
      agentAllowed: false,
      cliEquivalent: null,
    });
    expect(d?.args.required).toEqual(["namespace", "name"]);
    expect(Object.keys(d?.args.properties ?? {}).sort()).toEqual(["name", "namespace"]);
    const reg = createCommandRegistry();
    const r = reg.dispatch(
      { id: "resource.shell", args: { namespace: "shop", name: "web-0" }, source: "agent" },
      CONNECTED,
    );
    expect(r).toMatchObject({ ok: false, code: "agentForbidden" });
    expect(reg.audit().at(-1)).toMatchObject({ id: "resource.shell", source: "agent", args: null });
  });

  it("every when-clause parses and every args schema is closed", () => {
    for (const c of COMMANDS) {
      expect(parseWhen(c.when), c.id).not.toBeNull();
      expect(c.args.type).toBe("object");
      expect(c.args.additionalProperties).toBe(false);
      for (const r of c.args.required) expect(Object.hasOwn(c.args.properties, r), `${c.id}.${r}`).toBe(true);
      for (const p of Object.values(c.args.properties)) {
        if (p.type === "string") expect(p.maxLength, c.id).toBeGreaterThan(0);
      }
    }
  });

  it("no command argument can name a cluster (commands act on the window's cluster)", () => {
    for (const c of COMMANDS) {
      expect(Object.keys(c.args.properties), c.id).not.toContain("clusterId");
      expect(Object.keys(c.args.properties), c.id).not.toContain("cluster");
    }
  });

  it("only switchContext and toggleTerminal are closed to agents (DECISIONS #34; CS-10a planner edit)", () => {
    expect(COMMANDS.filter((c) => !c.agentAllowed).map((c) => c.id)).toEqual([
      // evolved by cs-33 (33-3a, insert-only integrity-ack): helm commands are prepended at COMMANDS[0..2] and stay user-only (design §Registry)
      "helm.releases.open",
      "helm.release.rollback",
      "helm.release.uninstall",
      "topology.open", // evolved by cs-33 (33-3b, insert-only integrity-ack): read-only but user-only (design §Registry)
      "yaml.applyDocuments", // evolved by cs-33 (33-3c, insert-only integrity-ack): mutating, user-only (design §Registry)
      "cluster.toggleSafe", // evolved by cs-37 (37-3a, Opus ruling 2026-11-24): agents can never toggle safe-cluster (DECISIONS #34)
      "settings.openClusters", // evolved by cs-37 (37-3a, Opus ruling 2026-11-24): user-only
      "workbench.switchContext",
      "workbench.toggleTerminal",
      "view.topNodes", // evolved by cs-29 (29-5, IA-29-b insert-only ack): top views stay user-only until CS-20
      "view.topPods", // evolved by cs-29 (29-5, IA-29-b insert-only ack): same rule for pods
      "resource.shell", // CS-10b planner edit (design §4.2): exec is never agent-reachable
      "resource.portForward", // evolved by cs-11 (planner edit): port-forward is never agent-reachable
      "resource.portForwardService", // evolved by cs-25-2 (planner edit, OQ-25-6): Service port-forward is never agent-reachable
      "resource.editYaml", // evolved by cs-09 (planner edit): apply is never agent-reachable
      "resource.delete", // evolved by cs-12 (planner edit): mutations are never agent-reachable
      "resource.scale",
      "resource.restart",
      "workbench.openCliBar", // evolved by cs-30 (30-3, IA-30-3-a insert-only ack): CLI bar is user-only
      "terminal.focusLastChip", // evolved by cs-30 (30-3, IA-30-3-a insert-only ack): chip focus is user-only
      "workbench.openSettings", // evolved by cs-07 (planner edit, design D9): settings stay user-only
      "workbench.newWindow", // evolved by cs-23 (23-4f): opening windows is user-only (DECISIONS #34)
      "resource.rolloutUndo", // evolved by cs-22 (planner edit, IA-22-4-b): workload ops are never agent-reachable (D12)
      "resource.cordon",
      "resource.uncordon",
      "resource.drain",
      "workbench.newTerminal", // evolved by cs-26 (IA-26-5-a): spawns a local shell, never agent-reachable (DECISIONS #34/#35)
      // evolved by cs-31 (planner edit, IA-31-3-b): the 7 layout commands are user-only, appended last (design §5, T12)
      "workbench.popOut",
      "workbench.redock",
      "workbench.splitRight",
      "workbench.splitDown",
      "workbench.unsplit",
      "workbench.reloadLayout",
      "workbench.resetLayout",
    ]);
    for (const c of COMMANDS) expect(typeof c.agentAllowed, c.id).toBe("boolean");
  });

  // evolved by cs-07 (planner edit, design D9 / §4.4): Settings opens from the palette and
  // Ctrl+, (ui-shell §6.3 `settings.open`); not mutating; agent-forbidden; appended last.
  it("workbench.openSettings: Workbench, no args, not mutating, agent-forbidden, Ctrl+, (CS-07)", () => {
    // evolved by cs-21 (planner edit): workbench.toggleSideBar (28th id) is now appended last; openSettings is the 27th (second to last).
    // evolved by cs-22 (planner edit, IA-22-4-c): the 4 workload commands (D12) are appended after newWindow — openSettings is now 7th from last.
    // evolved by merge cs-26 (IA-26-merge-b): workbench.newTerminal (CS-26-5) appended last — openSettings is now 8th from last.
    // evolved by cs-31 (planner edit, IA-31-3-b): the 7 CS-31 layout ids are appended last - openSettings is now 15th from last.
    expect(COMMAND_IDS[COMMAND_IDS.length - 15]).toBe("workbench.openSettings");
    const d = COMMANDS.find((c) => c.id === ("workbench.openSettings" as string as CommandId));
    expect(d).toEqual({
      id: "workbench.openSettings",
      title: "Open Settings",
      category: "Workbench",
      when: "",
      mutating: false,
      agentAllowed: false,
      args: { type: "object", properties: {}, required: [], additionalProperties: false },
      cliEquivalent: null,
    });
    expect(KEYBINDINGS.filter((k) => (k.command as string) === "workbench.openSettings")).toEqual([
      { key: "mod+,", command: "workbench.openSettings", when: "", handledBy: "global" },
    ]);
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ ["workbench.openSettings" as string as CommandId]: handler });
    const req = { id: "workbench.openSettings" as string as CommandId, args: {}, source: "agent" as const };
    expect(reg.dispatch(req, {})).toMatchObject({ ok: false, code: "agentForbidden" });
    expect(reg.dispatch({ ...req, source: "palette" }, {})).toMatchObject({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("sources are keyboard | palette | menu | agent", () => {
    expect([...COMMAND_SOURCES]).toEqual(["keyboard", "palette", "menu", "agent"]);
  });
});

describe("registry", () => {
  it("descriptor() is an own-key lookup", () => {
    const reg = createCommandRegistry();
    expect(reg.descriptor("workbench.navigateBack")?.title).toBe("Go Back");
    expect(reg.descriptor("__proto__")).toBeNull();
    expect(reg.descriptor("toString")).toBeNull();
    expect(reg.descriptor("nope.cmd")).toBeNull();
    expect(reg.descriptors()).toBe(reg.descriptors());
  });

  it("dispatches a valid request to its handler with validated args and source", () => {
    const reg = createCommandRegistry({ now: () => 1000 });
    const handler = vi.fn(() => ({ ok: true as const, value: { opened: "kube-system" } }));
    reg.setHandlers({ "workbench.switchNamespace": handler });
    const r = reg.dispatch(
      { id: "workbench.switchNamespace", args: { namespace: "kube-system" }, source: "palette" },
      CONNECTED,
    );
    expect(r).toEqual({ ok: true, id: "workbench.switchNamespace", value: { opened: "kube-system" } });
    expect(handler).toHaveBeenCalledWith({ namespace: "kube-system" }, "palette");
    expect(reg.audit()).toEqual([
      {
        seq: 1,
        atMs: 1000,
        id: "workbench.switchNamespace",
        source: "palette",
        args: { namespace: "kube-system" },
        outcome: "ok",
      },
    ]);
  });

  it("a handler without a value yields value null", () => {
    const reg = createCommandRegistry();
    reg.setHandlers({ "workbench.navigateBack": () => ({ ok: true }) });
    expect(reg.dispatch({ id: "workbench.navigateBack", source: "keyboard" }, {})).toEqual({
      ok: true,
      id: "workbench.navigateBack",
      value: null,
    });
  });

  it("rejects an invalid source before anything else", () => {
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ "workbench.navigateBack": handler });
    const r = reg.dispatch({ id: "workbench.navigateBack", source: "script" }, {});
    expect(r).toMatchObject({ ok: false, code: "invalidRequest" });
    expect(handler).not.toHaveBeenCalled();
    expect(reg.audit()[0]).toMatchObject({ source: null, outcome: "invalidRequest", args: null });
  });

  it("unknown ids are rejected without echoing the raw id", () => {
    const reg = createCommandRegistry();
    for (const id of ["nope.cmd", "__proto__", "constructor", 42, null, "<img src=x>"]) {
      const r = reg.dispatch({ id, source: "agent" }, {});
      expect(r).toMatchObject({ ok: false, id: null, code: "unknownCommand" });
      if (!r.ok) expect(r.message).not.toContain("<img");
    }
    expect(reg.audit().every((e) => e.id === null && e.outcome === "unknownCommand")).toBe(true);
  });

  it("invalid args never reach the handler and are not stored in the audit", () => {
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ "workbench.switchNamespace": handler });
    const r = reg.dispatch(
      { id: "workbench.switchNamespace", args: { namespace: "Evil NS\u001b" }, source: "agent" },
      CONNECTED,
    );
    expect(r).toMatchObject({ ok: false, id: "workbench.switchNamespace", code: "invalidArgs" });
    if (!r.ok) {
      expect(r.message).toContain("namespace");
      expect(r.message).not.toContain("Evil");
    }
    expect(handler).not.toHaveBeenCalled();
    expect(reg.audit()[0]).toMatchObject({ outcome: "invalidArgs", args: null });
    const extra = reg.dispatch(
      { id: "workbench.switchNamespace", args: { namespace: "a", clusterId: "prod" }, source: "agent" },
      CONNECTED,
    );
    expect(extra).toMatchObject({ ok: false, code: "invalidArgs" });
  });

  it("a false when-clause disables the command for every source", () => {
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ "workbench.switchNamespace": handler });
    for (const source of COMMAND_SOURCES) {
      expect(reg.dispatch({ id: "workbench.switchNamespace", source }, { clusterConnected: false })).toMatchObject({
        ok: false,
        code: "disabled",
      });
    }
    expect(handler).not.toHaveBeenCalled();
    expect(reg.isEnabled("workbench.switchNamespace", { clusterConnected: false })).toBe(false);
    expect(reg.isEnabled("workbench.switchNamespace", CONNECTED)).toBe(true);
  });

  it("a command without a handler is unavailable (view-local keys like table.filter)", () => {
    const reg = createCommandRegistry();
    expect(reg.hasHandler("table.filter")).toBe(false);
    expect(reg.isEnabled("table.filter", { tableFocus: true })).toBe(false);
    expect(reg.dispatch({ id: "table.filter", source: "palette" }, { tableFocus: true })).toMatchObject({
      ok: false,
      code: "unavailable",
    });
  });

  it("setHandlers replaces all handlers", () => {
    const reg = createCommandRegistry();
    reg.setHandlers({ "workbench.navigateBack": () => ({ ok: true }) });
    reg.setHandlers({ "workbench.navigateForward": () => ({ ok: true }) });
    expect(reg.hasHandler("workbench.navigateBack")).toBe(false);
    expect(reg.hasHandler("workbench.navigateForward")).toBe(true);
  });

  it("a throwing handler becomes `failed` with a fixed message", () => {
    const reg = createCommandRegistry();
    reg.setHandlers({
      "workbench.navigateBack": () => {
        throw new Error("secret-token-abc");
      },
    });
    const r = reg.dispatch({ id: "workbench.navigateBack", source: "keyboard" }, {});
    expect(r).toEqual({ ok: false, id: "workbench.navigateBack", code: "failed", message: "command failed" });
    expect(JSON.stringify(reg.audit())).not.toContain("secret-token");
  });

  it("a handler-reported failure is passed through", () => {
    const reg = createCommandRegistry();
    reg.setHandlers({
      "workbench.refresh": () => ({ ok: false, code: "unavailable", message: "no live pods view" }),
    });
    expect(reg.dispatch({ id: "workbench.refresh", source: "palette" }, CONNECTED)).toEqual({
      ok: false,
      id: "workbench.refresh",
      code: "unavailable",
      message: "no live pods view",
    });
  });

  it("mutating commands are refused for the agent source (approval comes with CS-20)", () => {
    // evolved by cs-33 (33-3a, integrity-ack): look up by id — prepended catalog entries shift indexes
    const base = COMMANDS.find((c) => c.id === "workbench.navigateBack");
    if (base === undefined) throw new Error("workbench.navigateBack");
    const mutating: CommandDescriptor = { ...base, mutating: true };
    const reg = createCommandRegistry({ catalog: [mutating] });
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [mutating.id]: handler });
    expect(reg.dispatch({ id: mutating.id, source: "agent" }, {})).toMatchObject({
      ok: false,
      code: "approvalRequired",
    });
    expect(handler).not.toHaveBeenCalled();
    expect(reg.dispatch({ id: mutating.id, source: "keyboard" }, {})).toMatchObject({ ok: true });
  });

  it("an agent can never switch context — refused before args are read (DECISIONS #34)", () => {
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ "workbench.switchContext": handler });
    for (const args of [undefined, {}, { context: "kind-k8x-test" }, { context: "Evil\u001b", clusterId: "prod" }]) {
      const r = reg.dispatch({ id: "workbench.switchContext", args, source: "agent" }, CONNECTED);
      expect(r).toEqual({
        ok: false,
        id: "workbench.switchContext",
        code: "agentForbidden",
        message: "workbench.switchContext is not available to agents",
      });
    }
    expect(handler).not.toHaveBeenCalled();
    expect(reg.audit().every((e) => e.outcome === "agentForbidden" && e.args === null && e.source === "agent")).toBe(
      true,
    );
    expect(JSON.stringify(reg.audit())).not.toContain("Evil");
    // The user (keyboard/palette/menu) still switches context normally.
    for (const source of ["keyboard", "palette", "menu"] as const) {
      expect(
        reg.dispatch({ id: "workbench.switchContext", args: { context: "kind-k8x-test" }, source }, CONNECTED),
      ).toMatchObject({ ok: true });
    }
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it("the agent-forbidden check runs after the source check and before arg validation", () => {
    const reg = createCommandRegistry();
    expect(reg.dispatch({ id: "workbench.switchContext", source: "bot" }, {})).toMatchObject({
      code: "invalidRequest",
    });
    expect(reg.dispatch({ id: "workbench.switchContext", args: { nope: 1 }, source: "agent" }, {})).toMatchObject({
      code: "agentForbidden",
    });
  });

  it("results and audit entries are JSON-serializable", () => {
    const reg = createCommandRegistry({ now: () => 5 });
    reg.setHandlers({ "workbench.togglePanel": () => ({ ok: true, value: [1, "a", null, { b: true }] }) });
    const r = reg.dispatch({ id: "workbench.togglePanel", source: "menu" }, {});
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    expect(JSON.parse(JSON.stringify(reg.audit()))).toEqual(reg.audit());
  });

  it("the audit is a bounded ring with strictly increasing seq", () => {
    const reg = createCommandRegistry();
    reg.setHandlers({ "workbench.togglePanel": () => ({ ok: true }) });
    for (let i = 0; i < AUDIT_LIMIT + 5; i += 1) reg.dispatch({ id: "workbench.togglePanel", source: "keyboard" }, {});
    const audit = reg.audit();
    expect(audit).toHaveLength(AUDIT_LIMIT);
    expect(audit[0].seq).toBe(6);
    expect(audit[audit.length - 1].seq).toBe(AUDIT_LIMIT + 5);
  });

  it("dispatch never logs", () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const reg = createCommandRegistry();
    reg.setHandlers({
      "workbench.navigateBack": () => {
        throw new Error("x");
      },
    });
    reg.dispatch({ id: "workbench.navigateBack", source: "keyboard" }, {});
    reg.dispatch({ id: "nope", source: "keyboard" }, {});
    for (const s of spies) {
      expect(s).not.toHaveBeenCalled();
      s.mockRestore();
    }
  });
});
