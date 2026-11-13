/**
 * CS-16b acceptance — `:` jump with object names (ui-shell §5.1 UXR-27;
 * openspec/changes/cs-16b-resource-goto/design.md §jump.ts — supersedes the
 * CS-16a "object names after a kind are not supported yet" error).
 */
import { describe, expect, it } from "vitest";
import { parseJump } from "./jump";

const obj = (query: Record<string, unknown>) => ({
  kind: "object",
  query: { kindToken: null, name: "", namespace: null, context: null, exact: false, bare: false, ...query },
});

describe("parseJump — objects (CS-16b)", () => {
  it(":<kind> <name> and :<kind> -n <ns> [name]", () => {
    expect(parseJump(":po nginx")).toEqual(obj({ kindToken: "po", name: "nginx" }));
    expect(parseJump(":Deploy api -n prod")).toEqual(obj({ kindToken: "deploy", name: "api", namespace: "prod" }));
    expect(parseJump(":po -n web")).toEqual(obj({ kindToken: "po", namespace: "web" }));
    expect(parseJump(":po -A nginx")).toEqual(obj({ kindToken: "po", name: "nginx", namespace: "*" }));
  });

  it("pasted kind/name and ctx/ns/kind/name after `:`", () => {
    expect(parseJump(":deploy/api")).toEqual(obj({ kindToken: "deploy", name: "api", exact: true }));
    expect(parseJump(":prod-eu-west/checkout/deploy/payments")).toEqual(
      obj({ kindToken: "deploy", name: "payments", namespace: "checkout", context: "prod-eu-west", exact: true }),
    );
  });

  it("bare kinds and gvr keys stay resource jumps (CS-16a unchanged)", () => {
    expect(parseJump(":po")).toEqual({ kind: "resource", token: "po" });
    expect(parseJump(":v1/pods")).toEqual({ kind: "resource", token: "v1/pods" });
    expect(parseJump(":apps/v1/deployments")).toEqual({ kind: "resource", token: "apps/v1/deployments" });
    expect(parseJump(":ns a b")).toEqual({ kind: "error", message: "expected one namespace" });
  });

  it("grammar errors surface as jump errors without echoing input", () => {
    expect(parseJump(":po a b")).toEqual({ kind: "error", message: "expected [kind] name" });
    expect(parseJump(":po nginx --context prod")).toEqual({ kind: "error", message: "unknown flag" });
    expect(parseJump(":web/deploy/api")).toEqual({
      kind: "error",
      message: "expected kind/name or context/namespace/kind/name",
    });
  });
});
