/**
 * CS-33 slice 33-3a acceptance - the three Helm commands (design.md section 5, ui-ux.md section 5).
 * Planner-owned - READ-ONLY for implementers.
 *
 * `commands/helm.ts` exports HELM_COMMAND_IDS / HELM_COMMANDS. They are PREPENDED to
 * COMMAND_IDS / COMMANDS in `registry.ts` (indices 0-2) because many existing tests pin the
 * catalog positions from the END (layout commands are still the last seven). The registry's
 * `COMMAND_ID_PATTERN` domain list and `CommandCategory` union are extended by this slice
 * ("helm" domain, "Helm" category). User-only: `agentAllowed: false`, no args, no default
 * keybinding, no deep link.
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_ID_PATTERN, COMMAND_IDS, createCommandRegistry } from "./registry";
import { HELM_COMMANDS, HELM_COMMAND_IDS } from "./helm";
import { DEFAULT_KEYBINDINGS } from "./keybindings";
import { parseWhen } from "./when";
import helmSource from "./helm.ts?raw";

const IDS = ["helm.releases.open", "helm.release.rollback", "helm.release.uninstall"] as const;
const TITLES: Record<string, string> = {
  "helm.releases.open": "Open Helm Releases",
  "helm.release.rollback": "Rollback Helm Release",
  "helm.release.uninstall": "Uninstall Helm Release",
};
const MUTATING: Record<string, boolean> = {
  "helm.releases.open": false,
  "helm.release.rollback": true,
  "helm.release.uninstall": true,
};
const descriptor = (id: string) => HELM_COMMANDS.find((c) => (c.id as string) === id);

describe("helm command catalog", () => {
  it("declares exactly the three ids in this order", () => {
    expect<string[]>([...HELM_COMMAND_IDS]).toEqual([...IDS]);
    expect(HELM_COMMANDS.map((c) => c.id as string)).toEqual([...IDS]);
  });

  it("registers them first in COMMAND_IDS and COMMANDS, once each", () => {
    expect<string[]>(COMMAND_IDS.slice(0, 3)).toEqual([...IDS]);
    expect(COMMANDS.slice(0, 3)).toEqual([...HELM_COMMANDS]);
    for (const id of IDS) expect(COMMAND_IDS.filter((i) => (i as string) === id), id).toHaveLength(1);
  });

  it("ids match the registry id pattern", () => {
    for (const id of IDS) expect(COMMAND_ID_PATTERN.test(id), id).toBe(true);
  });

  it("every descriptor: Helm category, user-only, no args, parseable when-clause", () => {
    for (const id of IDS) {
      const d = descriptor(id);
      expect(d, id).toBeDefined();
      expect(d).toMatchObject({
        id,
        title: TITLES[id],
        category: "Helm",
        mutating: MUTATING[id],
        agentAllowed: false,
        args: { type: "object", properties: {}, required: [], additionalProperties: false },
      });
      expect(d?.when, id).toContain("clusterConnected");
      expect(parseWhen(d?.when ?? "("), id).not.toBeNull();
      expect((d?.cliEquivalent ?? "").length, id).toBeGreaterThan(0);
    }
  });

  it("none is agent-visible", () => {
    const visible = COMMANDS.filter((c) => c.agentAllowed).map((c) => c.id as string);
    for (const id of IDS) expect(visible).not.toContain(id);
  });
});

describe("helm command dispatch", () => {
  it("an agent is refused before any handler runs", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    for (const id of IDS) {
      const handler = vi.fn(() => ({ ok: true as const }));
      reg.setHandlers({ [id]: handler } as never);
      expect(reg.dispatch({ id, args: {}, source: "agent" }, { clusterConnected: true }), id).toMatchObject({
        ok: false,
        code: "agentForbidden",
      });
      expect(handler).not.toHaveBeenCalled();
    }
  });

  it("rejects every argument (no release / context / cluster / revision can be passed)", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    for (const id of IDS) {
      reg.setHandlers({ [id]: () => ({ ok: true }) } as never);
      for (const args of [{ release: "web" }, { context: "prod" }, { clusterId: "x" }, { revision: 3 }]) {
        expect(reg.dispatch({ id, args, source: "palette" }, { clusterConnected: true }), id).toMatchObject({ ok: false, code: "invalidArgs" });
      }
    }
  });

  it("a palette dispatch runs the handler when a cluster is connected, and not otherwise", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ "helm.releases.open": handler } as never);
    expect(reg.dispatch({ id: "helm.releases.open", args: {}, source: "palette" }, { clusterConnected: true })).toMatchObject({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(reg.dispatch({ id: "helm.releases.open", args: {}, source: "palette" }, { clusterConnected: false })).toMatchObject({ ok: false });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("no default keybinding, no deep link, no storage", () => {
  it("DEFAULT_KEYBINDINGS has no row for any helm command", () => {
    for (const id of IDS) expect(DEFAULT_KEYBINDINGS.some((k) => (k.command as string) === id), id).toBe(false);
  });

  it("commands/helm.ts has no route / URL handling, no agentAllowed true, no Storage", () => {
    const text = helmSource.toLowerCase();
    for (const banned of ["k8x://", "location.hash", "urlsearchparams", "deeplink", "deep-link", "localstorage", "sessionstorage"]) {
      expect(text, banned).not.toContain(banned);
    }
    expect(helmSource).not.toContain("agentAllowed: true");
  });

  it("commands/helm.ts declares each id with the literal form a source guard can grep", () => {
    for (const id of IDS) expect(helmSource.indexOf(`id: "${id}"`), id).toBeGreaterThanOrEqual(0);
  });
});
