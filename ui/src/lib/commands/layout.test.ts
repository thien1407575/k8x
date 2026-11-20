/**
 * CS-31 (31-3 component pass) acceptance — the seven layout commands
 * (design.md §5, feature.md B17, threat model T12/T13, security-design
 * condition 7c/7d). Planner-owned — READ-ONLY for implementers (escalate after
 * 2 CI failures).
 *
 * The descriptors live in `commands/layout.ts` (`LAYOUT_COMMANDS`) and are
 * registered LAST in `registry.ts` (after `workbench.newTerminal`; the frozen
 * position pins were shifted by 7 in IA-31-3-b). The Rust-side source guards in
 * `crates/k8x-core/tests/layout_guard.rs` (agentAllowed false / no deep link)
 * read the same file and stay red until this slice lands.
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_IDS, createCommandRegistry } from "./registry";
import { LAYOUT_COMMANDS, LAYOUT_COMMAND_IDS } from "./layout";
import { DEFAULT_KEYBINDINGS } from "./keybindings";
import { parseWhen } from "./when";
import layoutSource from "./layout.ts?raw";

const IDS = [
  "workbench.popOut",
  "workbench.redock",
  "workbench.splitRight",
  "workbench.splitDown",
  "workbench.unsplit",
  "workbench.reloadLayout",
  "workbench.resetLayout",
] as const;

const TITLES: Record<string, string> = {
  "workbench.popOut": "Pop Out Tab",
  "workbench.redock": "Re-dock Tab",
  "workbench.splitRight": "Split Right",
  "workbench.splitDown": "Split Down",
  "workbench.unsplit": "Unsplit",
  "workbench.reloadLayout": "Reload Layout",
  "workbench.resetLayout": "Reset Layout",
};

const CLI: Record<string, string> = {
  "workbench.popOut": ":popout",
  "workbench.redock": ":redock",
  "workbench.splitRight": ":split right",
  "workbench.splitDown": ":split down",
  "workbench.unsplit": ":unsplit",
  "workbench.reloadLayout": ":layout reload",
  "workbench.resetLayout": ":layout reset",
};

const descriptor = (id: string) => LAYOUT_COMMANDS.find((c) => (c.id as string) === id);

describe("layout command catalog", () => {
  it("declares exactly the seven ids, in this order", () => {
    expect<string[]>([...LAYOUT_COMMAND_IDS]).toEqual([...IDS]);
    expect(LAYOUT_COMMANDS.map((c) => c.id as string)).toEqual([...IDS]);
  });

  it("registers them last in COMMAND_IDS and COMMANDS, right after workbench.newTerminal, once each", () => {
    expect<string[]>(COMMAND_IDS.slice(-7)).toEqual([...IDS]);
    expect(COMMANDS.slice(-7).map((c) => c.id as string)).toEqual([...IDS]);
    expect<string>(COMMAND_IDS[COMMAND_IDS.length - 8]).toBe("workbench.newTerminal");
    for (const id of IDS) expect(COMMAND_IDS.filter((i) => (i as string) === id), id).toHaveLength(1);
    expect(COMMANDS.slice(-7)).toEqual([...LAYOUT_COMMANDS]);
  });

  it("every descriptor is a Workbench command: user-only, not mutating, no args, a parseable when-clause", () => {
    for (const id of IDS) {
      const d = descriptor(id);
      expect(d, id).toBeDefined();
      expect(d).toMatchObject({
        id,
        title: TITLES[id],
        category: "Workbench",
        mutating: false,
        agentAllowed: false,
        args: { type: "object", properties: {}, required: [], additionalProperties: false },
        cliEquivalent: CLI[id],
      });
      expect(typeof d?.when, id).toBe("string");
      expect(parseWhen(d?.when ?? "("), id).not.toBeNull();
    }
  });

  it("no layout command is in the agent-visible list (T12)", () => {
    const visible = COMMANDS.filter((c) => c.agentAllowed).map((c) => c.id as string);
    for (const id of IDS) expect(visible).not.toContain(id);
  });
});

describe("layout command dispatch", () => {
  it("an agent is refused before any handler runs, whatever the args (B17)", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    for (const id of IDS) {
      const handler = vi.fn(() => ({ ok: true as const }));
      reg.setHandlers({ [id]: handler } as never);
      for (const args of [{}, { context: "prod" }]) {
        expect(reg.dispatch({ id, args, source: "agent" }, { clusterConnected: true }), id).toEqual({
          ok: false,
          id,
          code: "agentForbidden",
          message: `${id} is not available to agents`,
        });
      }
      expect(handler).not.toHaveBeenCalled();
    }
  });

  it("rejects every argument: no context / cluster / label / kubeconfig can be passed (T6)", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    for (const id of IDS) {
      reg.setHandlers({ [id]: () => ({ ok: true }) } as never);
      for (const args of [{ context: "prod" }, { clusterId: "x" }, { label: "cw-2" }, { kubeconfig: "/tmp/k" }]) {
        expect(reg.dispatch({ id, args, source: "palette" }, { clusterConnected: true }), id).toMatchObject({
          ok: false,
          code: "invalidArgs",
        });
      }
    }
  });
});

describe("no default keybinding, no deep link (OQ-7, T13)", () => {
  it("DEFAULT_KEYBINDINGS has no row for any layout command", () => {
    for (const id of IDS) expect(DEFAULT_KEYBINDINGS.some((k) => (k.command as string) === id), id).toBe(false);
  });

  it("commands/layout.ts has no route / URL / event-name handling", () => {
    const text = layoutSource.toLowerCase();
    for (const banned of ["k8x://", "location.hash", "urlsearchparams", "deeplink", "deep-link", "deep_link", "decoderoute"]) {
      expect(text, banned).not.toContain(banned);
    }
    expect(layoutSource).not.toContain("agentAllowed: true");
  });

  it("commands/layout.ts declares each id with the literal form the Rust guard greps for", () => {
    for (const id of IDS) {
      const at = layoutSource.indexOf(`id: "${id}"`);
      expect(at, id).toBeGreaterThanOrEqual(0);
      const rest = layoutSource.slice(at + id.length + 6);
      const block = rest.slice(0, rest.includes('id: "') ? rest.indexOf('id: "') : rest.length);
      expect(block, id).toContain("agentAllowed: false");
      expect(block, id).toContain("mutating: false");
    }
  });
});
