/**
 * CS-06b-2b acceptance tests — `view.showWorkloads {route}` deep-link argument
 * (openspec/changes/cs-06b-2b-columns-views/design.md §Deep link): the
 * descriptor stays pure JSON, closed and agent-safe; the args validator caps
 * the untrusted route before any handler runs.
 */
import { describe, expect, it } from "vitest";
import { COMMANDS, createCommandRegistry } from "./registry";
import type { CommandArgs } from "./schema";

const showWorkloads = () => {
  const d = COMMANDS.find((c) => c.id === "view.showWorkloads");
  if (!d) throw new Error("view.showWorkloads missing");
  return d;
};

describe("view.showWorkloads route argument", () => {
  it("is an optional, length-capped string without control characters", () => {
    const d = showWorkloads();
    expect(Object.keys(d.args.properties)).toEqual(["namespace", "route"]);
    expect(d.args.required).toEqual([]);
    expect(d.args.properties.route).toMatchObject({ type: "string", maxLength: 8192 });
    expect(d.agentAllowed).toBe(true);
    expect(d.mutating).toBe(false);
  });

  it("the dispatcher validates route before the handler runs", () => {
    const registry = createCommandRegistry();
    const seen: CommandArgs[] = [];
    registry.setHandlers({
      "view.showWorkloads": (args) => {
        seen.push(args);
        return { ok: true };
      },
    });
    const ctx = { clusterConnected: true };
    const run = (args: unknown) => registry.dispatch({ id: "view.showWorkloads", args, source: "agent" }, ctx);

    expect(run({ route: "l=app%3Dweb&sort=-.metadata.name" })).toMatchObject({ ok: true });
    expect(run({ route: "q=a\u0000b" })).toMatchObject({ ok: false, code: "invalidArgs" });
    expect(run({ route: "q=" + "a".repeat(8192) })).toMatchObject({ ok: false, code: "invalidArgs" });
    expect(run({ route: 5 })).toMatchObject({ ok: false, code: "invalidArgs" });
    expect(seen).toEqual([{ route: "l=app%3Dweb&sort=-.metadata.name" }]);
  });
});
