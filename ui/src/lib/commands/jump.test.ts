/**
 * CS-16a acceptance — `:` jump grammar, P1 minimum (ui-shell §5.1, UXR-15/UXR-3;
 * openspec/changes/cs-16a-palette-registry/design.md §jump.ts).
 */
import { describe, expect, it } from "vitest";
import { MAX_JUMP_LEN, parseJump } from "./jump";

describe("parseJump", () => {
  it("is null when the text is not a jump", () => {
    expect(parseJump("")).toBeNull();
    expect(parseJump("po")).toBeNull();
    expect(parseJump(">close")).toBeNull();
  });

  it("bare colon is empty", () => {
    expect(parseJump(":")).toEqual({ kind: "empty" });
    expect(parseJump("  :  ")).toEqual({ kind: "empty" });
  });

  it("resource tokens are lowercased k9s-style aliases", () => {
    expect(parseJump(":po")).toEqual({ kind: "resource", token: "po" });
    expect(parseJump(":Deploy")).toEqual({ kind: "resource", token: "deploy" });
    expect(parseJump(":certificates.cert-manager.io")).toEqual({
      kind: "resource",
      token: "certificates.cert-manager.io",
    });
    expect(parseJump(": svc ")).toEqual({ kind: "resource", token: "svc" });
  });

  it("context jumps keep the name's case and allow spaces in it", () => {
    expect(parseJump(":ctx")).toEqual({ kind: "context", name: null });
    expect(parseJump(":ctx ")).toEqual({ kind: "context", name: null });
    expect(parseJump(":ctx Prod-EU")).toEqual({ kind: "context", name: "Prod-EU" });
    expect(parseJump(":context my ctx")).toEqual({ kind: "context", name: "my ctx" });
    expect(parseJump(":CONTEXTS kind-k8x-test")).toEqual({ kind: "context", name: "kind-k8x-test" });
  });

  it("namespace jumps take one token", () => {
    expect(parseJump(":ns")).toEqual({ kind: "namespace", name: null });
    expect(parseJump(":ns kube-system")).toEqual({ kind: "namespace", name: "kube-system" });
    expect(parseJump(":namespace *")).toEqual({ kind: "namespace", name: "*" });
    expect(parseJump(":namespaces default")).toEqual({ kind: "namespace", name: "default" });
    expect(parseJump(":ns a b")).toEqual({ kind: "error", message: "expected one namespace" });
  });

  // SUPERSEDED by CS-16b (intentional — openspec/changes/cs-16b-resource-goto/
  // design.md §"Intentional supersedes" S1): `:po nginx` is now an object
  // jump; the CS-16a error "object names after a kind are not supported yet"
  // no longer exists. Full object grammar: jump.goto.test.ts.
  it("object names after a kind are object jumps (CS-16b)", () => {
    expect(parseJump(":po nginx")).toMatchObject({ kind: "object", query: { kindToken: "po", name: "nginx" } });
  });

  it("rejects control characters and over-long input without echoing it", () => {
    expect(parseJump(":ns a\u001b[2J")).toEqual({ kind: "error", message: "invalid character" });
    expect(parseJump(":ctx a\u0085")).toEqual({ kind: "error", message: "invalid character" });
    expect(parseJump(":" + "a".repeat(MAX_JUMP_LEN))).toEqual({ kind: "error", message: "jump too long" });
    expect(parseJump(":" + "a".repeat(MAX_JUMP_LEN - 1))).toEqual({
      kind: "resource",
      token: "a".repeat(MAX_JUMP_LEN - 1),
    });
  });
});
