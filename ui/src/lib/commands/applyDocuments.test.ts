/**
 * CS-33 slice 33-3c acceptance - `yaml.applyDocuments` command. Planner-owned - READ-ONLY for implementers.
 *
 * `commands/applyDocuments.ts` exports APPLY_DOCUMENTS_COMMAND_IDS / APPLY_DOCUMENTS_COMMANDS. PREPENDED to
 * the registry right after `topology.open`: index 4. Registry extended: "yaml" domain in COMMAND_ID_PATTERN and
 * "YAML" in `CommandCategory`. Mutating, user-only (`agentAllowed: false`), no args (so no text / cluster can
 * be passed), no keybinding, no deep link.
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_ID_PATTERN, COMMAND_IDS, createCommandRegistry } from "./registry";
import { APPLY_DOCUMENTS_COMMANDS, APPLY_DOCUMENTS_COMMAND_IDS } from "./applyDocuments";
import { DEFAULT_KEYBINDINGS } from "./keybindings";
import { parseWhen } from "./when";
import source from "./applyDocuments.ts?raw";

const ID = "yaml.applyDocuments";

describe("yaml.applyDocuments catalog", () => {
  it("declares exactly one id, registered at index 4, once", () => {
    expect<string[]>([...APPLY_DOCUMENTS_COMMAND_IDS]).toEqual([ID]);
    expect<string>(COMMAND_IDS[4]).toBe(ID);
    expect(COMMANDS[4]).toEqual(APPLY_DOCUMENTS_COMMANDS[0]);
    expect(COMMAND_IDS.filter((i) => (i as string) === ID)).toHaveLength(1);
    expect(COMMAND_ID_PATTERN.test(ID)).toBe(true);
  });

  it("descriptor: YAML category, mutating, user-only, no args, connected-only", () => {
    const d = APPLY_DOCUMENTS_COMMANDS[0];
    expect(d).toMatchObject({
      id: ID,
      title: "Apply Documents",
      category: "YAML",
      mutating: true,
      agentAllowed: false,
      args: { type: "object", properties: {}, required: [], additionalProperties: false },
    });
    expect(d.when).toContain("clusterConnected");
    expect(parseWhen(d.when ?? "("), "when").not.toBeNull();
    expect((d.cliEquivalent ?? "").length).toBeGreaterThan(0);
    expect(COMMANDS.filter((c) => c.agentAllowed).map((c) => c.id as string)).not.toContain(ID);
  });
});

describe("yaml.applyDocuments dispatch", () => {
  it("agent refused before the handler; any argument rejected", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [ID]: handler } as never);
    expect(reg.dispatch({ id: ID, args: {}, source: "agent" }, { clusterConnected: true })).toMatchObject({ ok: false, code: "agentForbidden" });
    for (const args of [{ text: "kind: Pod" }, { clusterId: "x" }, { namespace: "kube-system" }, { force: true }]) {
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
    const t = source.toLowerCase();
    for (const banned of ["k8x://", "location.hash", "urlsearchparams", "deeplink", "localstorage", "sessionstorage"]) expect(t, banned).not.toContain(banned);
    expect(source).not.toContain("agentAllowed: true");
    expect(source.indexOf(`id: "${ID}"`)).toBeGreaterThanOrEqual(0);
  });
});
