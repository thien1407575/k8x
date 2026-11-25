/**
 * CS-16b acceptance — additive args of the frozen catalog (DECISIONS #33/#34;
 * openspec/changes/cs-16b-resource-goto/design.md §Registry).
 * `view.showResource {select?}`, `workbench.showPalette {namespace?, gvr?}`;
 * no new command, no cluster/context argument, agent rules unchanged.
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_IDS, createCommandRegistry } from "./registry";
import { validateArgs } from "./schema";

const desc = (id: string) => {
  const d = COMMANDS.find((c) => c.id === id);
  if (d === undefined) throw new Error(id);
  return d;
};
const CONNECTED = { clusterConnected: true, hasTabs: true };

describe("catalog after CS-16b", () => {
  it("adds no command and keeps switchContext the only agent-forbidden one", () => {
    // CS-10a planner edit: + workbench.toggleTerminal (agent-forbidden) + workbench.focusMain.
    // evolved by cs-10b (ruling): resource.shell (21st id, agent-forbidden)
    // evolved by cs-11 (planner edit): resource.portForward (22nd id, agent-forbidden)
    // evolved by cs-09 (planner edit): resource.editYaml (23rd id, agent-forbidden)
    // evolved by cs-12 (planner edit): resource.delete/scale/restart (24th–26th ids, agent-forbidden)
    // evolved by cs-07 (planner edit): workbench.openSettings (27th id, agent-forbidden)
    // evolved by cs-21 (planner edit): workbench.toggleSideBar (28th id, agent-ALLOWED like toggleAuxBar, so the agent-forbidden list below is unchanged)
    // evolved by cs-25-2 (planner edit, OQ-25-6): resource.portForwardService (agent-forbidden); the total-count pin became an invariant.
    // evolved by cs-26 (IA-26-5-c): workbench.newTerminal (agent-forbidden); merge cs-26 (IA-26-merge-b) keeps the HEAD invariant.
    expect(new Set(COMMAND_IDS).size).toBe(COMMAND_IDS.length);
    expect(COMMANDS.length).toBe(COMMAND_IDS.length);
    expect(COMMAND_IDS).toContain("resource.shell");
    expect(COMMAND_IDS).toContain("resource.portForward");
    expect(COMMAND_IDS).toContain("resource.portForwardService");
    expect(COMMAND_IDS).toContain("resource.editYaml");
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
      "resource.shell", // evolved by cs-10b (ruling): resource.shell
      "resource.portForward", // evolved by cs-11 (planner edit): resource.portForward
      "resource.portForwardService", // evolved by cs-25-2 (planner edit, OQ-25-6): resource.portForwardService
      "resource.editYaml", // evolved by cs-09 (planner edit): resource.editYaml
      "resource.delete", // evolved by cs-12 (planner edit): resource.delete
      "resource.scale", // evolved by cs-12 (planner edit): resource.scale
      "resource.restart", // evolved by cs-12 (planner edit): resource.restart
      "workbench.openCliBar", // evolved by cs-30 (30-3, IA-30-3-a insert-only ack): CLI bar is user-only
      "terminal.focusLastChip", // evolved by cs-30 (30-3, IA-30-3-a insert-only ack): chip focus is user-only
      "workbench.openSettings", // evolved by cs-07 (planner edit): workbench.openSettings
      "workbench.newWindow", // evolved by cs-23 (23-4f): workbench.newWindow
      "resource.rolloutUndo", // evolved by cs-22 (planner edit, IA-22-4-f): workload ops are never agent-reachable (D12)
      "resource.cordon",
      "resource.uncordon",
      "resource.drain",
      "workbench.newTerminal", // evolved by cs-26 (IA-26-5-c): spawns a local shell, never agent-reachable
      // evolved by cs-31 (planner edit, IA-31-3-b): the 7 layout commands are user-only, appended last (design §5, T12)
      "workbench.popOut",
      "workbench.redock",
      "workbench.splitRight",
      "workbench.splitDown",
      "workbench.unsplit",
      "workbench.reloadLayout",
      "workbench.resetLayout",
    ]);
    for (const c of COMMANDS) {
      for (const k of ["clusterId", "cluster", "context", "kubeconfig"]) {
        if (c.id === "workbench.switchContext" && k === "context") continue;
        expect(Object.keys(c.args.properties), `${c.id}.${k}`).not.toContain(k);
      }
    }
  });

  it("view.showResource accepts an optional select (object name, no slash/control)", () => {
    const args = desc("view.showResource").args;
    expect(validateArgs(args, { gvr: "apps/v1/deployments", namespace: "checkout", select: "payments" })).toEqual({
      ok: true,
      value: { gvr: "apps/v1/deployments", namespace: "checkout", select: "payments" },
    });
    expect(validateArgs(args, { gvr: "rbac.authorization.k8s.io/v1/clusterroles", select: "system:aggregate-to-admin" }).ok).toBe(true);
    expect(validateArgs(args, { gvr: "v1/pods", select: "../etc" })).toEqual({
      ok: false,
      error: { path: "select", reason: "pattern" },
    });
    expect(validateArgs(args, { gvr: "v1/pods", select: "a\u0000b" })).toEqual({ ok: false, error: { path: "select", reason: "pattern" } });
    expect(validateArgs(args, { gvr: "v1/pods", select: "" })).toEqual({ ok: false, error: { path: "select", reason: "tooShort" } });
    expect(validateArgs(args, { gvr: "v1/pods", select: "a".repeat(254) })).toEqual({
      ok: false,
      error: { path: "select", reason: "tooLong" },
    });
  });

  it("workbench.showPalette accepts an optional scope (namespace, gvr)", () => {
    const args = desc("workbench.showPalette").args;
    expect(validateArgs(args, { text: ":ns ", gvr: "apps/v1/deployments" }).ok).toBe(true);
    expect(validateArgs(args, { text: "", namespace: "checkout" }).ok).toBe(true);
    expect(validateArgs(args, { namespace: "*" }).ok).toBe(true);
    expect(validateArgs(args, { namespace: "Bad_NS" })).toEqual({ ok: false, error: { path: "namespace", reason: "pattern" } });
    expect(validateArgs(args, { gvr: "../x" })).toEqual({ ok: false, error: { path: "gvr", reason: "pattern" } });
    expect(validateArgs(args, { context: "prod" })).toEqual({ ok: false, error: { path: null, reason: "unknownProperty" } });
  });

  it("an agent may go to an object but still never switch context", () => {
    const reg = createCommandRegistry();
    const show = vi.fn(() => ({ ok: true as const }));
    const ctx = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ "view.showResource": show, "workbench.switchContext": ctx });
    expect(
      reg.dispatch(
        { id: "view.showResource", args: { gvr: "apps/v1/deployments", namespace: "checkout", select: "payments" }, source: "agent" },
        CONNECTED,
      ).ok,
    ).toBe(true);
    expect(show).toHaveBeenCalledWith({ gvr: "apps/v1/deployments", namespace: "checkout", select: "payments" }, "agent");
    const r = reg.dispatch({ id: "workbench.switchContext", args: {}, source: "agent" }, CONNECTED);
    expect(r).toMatchObject({ ok: false, code: "agentForbidden" });
    expect(ctx).not.toHaveBeenCalled();
    // The breadcrumb is a user surface (`menu`): it may OPEN the context picker.
    expect(reg.dispatch({ id: "workbench.switchContext", args: {}, source: "menu" }, CONNECTED).ok).toBe(true);
  });
});
