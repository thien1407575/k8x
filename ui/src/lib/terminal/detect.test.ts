/**
 * CS-30 30-3 acceptance — `chipFor` (design.md §4, ui-ux.md §4/§5, D4/D5).
 * Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import type { DetectedIntent_Serialize as DetectedIntent } from "../bindings";
import { chipFor } from "./detect";
import type { TerminalPin } from "./ipc";

const APPLIED: TerminalPin = { state: "applied" };
const LOST: TerminalPin = { state: "lost", reason: { kind: "overlayRemoved" } };
const NOT_APPLIED = { state: "notApplied", reason: { kind: "wslShell" } } as unknown as TerminalPin;

function intent(over: Partial<DetectedIntent> = {}): DetectedIntent {
  return {
    verb: "get",
    resource: "pods",
    name: null,
    namespace: { kind: "named", name: "checkout" },
    selector: null,
    container: null,
    follow: false,
    watch: false,
    touchesSecrets: false,
    label: "get pods -n checkout",
    ...over,
  };
}

describe("chipFor — pin gate (D5)", () => {
  it("returns null unless the pin is applied", () => {
    expect(chipFor(intent(), null, "checkout", 1)).toBeNull();
    expect(chipFor(intent(), LOST, "checkout", 1)).toBeNull();
    expect(chipFor(intent(), NOT_APPLIED, "checkout", 1)).toBeNull();
    expect(chipFor(intent(), APPLIED, "checkout", 1)).not.toBeNull();
  });

  it("carries the event id", () => {
    expect(chipFor(intent(), APPLIED, null, 7)?.id).toBe(7);
  });
});

describe("chipFor — verbs → targets (D4)", () => {
  it("get <kind> → list in the named namespace", () => {
    const chip = chipFor(intent(), APPLIED, "other", 1);
    expect(chip?.target).toEqual({ kind: "list", resource: "pods", namespace: "checkout", selector: null });
    expect(chip?.label).toBe("Open in Workloads");
  });

  it("get <kind> -A → list across all namespaces (namespace null)", () => {
    const chip = chipFor(intent({ namespace: { kind: "all" } }), APPLIED, "checkout", 1);
    expect(chip?.target).toEqual({ kind: "list", resource: "pods", namespace: null, selector: null });
  });

  it("an unspecified namespace takes the window's pinned namespace", () => {
    const chip = chipFor(intent({ namespace: { kind: "unspecified" } }), APPLIED, "payments", 1);
    expect(chip?.target).toEqual({ kind: "list", resource: "pods", namespace: "payments", selector: null });
  });

  it("get <kind> -l <selector> keeps the selector on the list target", () => {
    const chip = chipFor(intent({ selector: "app=api,tier!=db" }), APPLIED, null, 1);
    expect(chip?.target).toEqual({ kind: "list", resource: "pods", namespace: "checkout", selector: "app=api,tier!=db" });
  });

  it("get/describe <kind> <name> → object (Inspector)", () => {
    for (const verb of ["get", "describe"] as const) {
      const chip = chipFor(intent({ verb, name: "api-7d9f-x2k" }), APPLIED, null, 1);
      expect(chip?.target).toEqual({ kind: "object", resource: "pods", namespace: "checkout", name: "api-7d9f-x2k" });
      expect(chip?.label).toBe("Open in Inspector");
    }
  });

  it("describe <kind> without a name → list", () => {
    const chip = chipFor(intent({ verb: "describe" }), APPLIED, null, 1);
    expect(chip?.target.kind).toBe("list");
  });

  it("logs → logs target with name / selector / container", () => {
    const chip = chipFor(
      intent({ verb: "logs", name: "api-7d9f-x2k", container: "app", follow: true, label: "logs api-7d9f-x2k -n checkout -c app -f" }),
      APPLIED,
      null,
      3,
    );
    expect(chip?.target).toEqual({
      kind: "logs",
      resource: "pods",
      namespace: "checkout",
      name: "api-7d9f-x2k",
      selector: null,
      container: "app",
    });
    expect(chip?.label).toBe("Open in Logs");
    const bySelector = chipFor(intent({ verb: "logs", selector: "app=api" }), APPLIED, null, 4);
    expect(bySelector?.target).toMatchObject({ kind: "logs", name: null, selector: "app=api" });
  });

  it("exec → the pod's Inspector, never an exec session (Q9)", () => {
    const chip = chipFor(intent({ verb: "exec", name: "api-7d9f-x2k", label: "exec api-7d9f-x2k -n checkout" }), APPLIED, null, 5);
    expect(chip?.target).toEqual({ kind: "object", resource: "pods", namespace: "checkout", name: "api-7d9f-x2k" });
    expect(chip?.label).toBe("Open in Inspector");
  });

  it("the resource token is passed through verbatim for the app to resolve", () => {
    for (const resource of ["po", "deploy", "deployment.apps"]) {
      const chip = chipFor(intent({ resource }), APPLIED, null, 1);
      expect(chip?.target).toMatchObject({ resource });
    }
  });

  it("every chip label is a non-empty `Open in …` text (wording of non-pod lists: Q22)", () => {
    const chip = chipFor(intent({ resource: "nodes", namespace: { kind: "unspecified" } }), APPLIED, null, 1);
    expect(chip?.label).toMatch(/^Open in \S/);
  });
});

describe("chipFor — secrets (Q10) and the unspecified namespace without a pin (Q21)", () => {
  it("`get secrets` still yields a names-only list chip", () => {
    const chip = chipFor(intent({ resource: "secrets", touchesSecrets: true, label: "get secrets -n checkout" }), APPLIED, null, 1);
    expect(chip?.target).toEqual({ kind: "list", resource: "secrets", namespace: "checkout", selector: null });
  });

  it("never throws and keeps the verb when nothing is pinned", () => {
    const chip = chipFor(intent({ namespace: { kind: "unspecified" } }), APPLIED, null, 1);
    expect(chip).not.toBeNull();
    expect(chip?.target.kind).toBe("list");
  });
});

describe("chipFor — purity", () => {
  it("does not mutate its input", () => {
    const input = intent({ selector: "a=b" });
    const copy = JSON.parse(JSON.stringify(input)) as DetectedIntent;
    chipFor(input, APPLIED, "x", 1);
    expect(input).toEqual(copy);
  });
});
