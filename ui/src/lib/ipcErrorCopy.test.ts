/**
 * CS-H4 H4-13 acceptance — `ipcErrorCopy` (`lib/ipcErrorCopy.ts`, NEW, pure).
 * Pass-2 planner, READ-ONLY for implementers. [red: the module does not exist.]
 *
 * Contract (design.md section 3 + design-review G1-A2):
 *   export type IpcErrorScope = "topology" | "batch" | "helm";
 *   export function ipcErrorCopy(err: unknown, scope: IpcErrorScope): string;
 * Static copy only. It maps `kind` (and the numeric `code` for `k8s`) to a
 * fixed string. It NEVER reads `.message`, `.path`, `reason` or `hint` text
 * into the result — G1-A2: NO `hint` is appended for `k8s` (hints interpolate
 * verb / gvr / namespace and gvr can come from server discovery).
 */
import { describe, expect, it } from "vitest";
import { ipcErrorCopy } from "./ipcErrorCopy";

type Scope = "topology" | "batch" | "helm";
const SCOPES: readonly Scope[] = ["topology", "batch", "helm"];

const HOSTILE = "<img src=x onerror=alert(1)> SECRET-TOKEN-123";

/** An object whose `.message` / `.path` getters throw: the helper must not read them. */
function tripwire(fields: Record<string, unknown>): unknown {
  return new Proxy(fields, {
    get(target, prop, receiver) {
      if (prop === "message" || prop === "path") throw new Error(`ipcErrorCopy read .${String(prop)}`);
      return Reflect.get(target, prop, receiver);
    },
  });
}

describe("ipcErrorCopy — k8s by numeric code (all scopes)", () => {
  const CASES: ReadonlyArray<readonly [number, string]> = [
    [401, "Access denied — check your permissions."],
    [403, "Access denied — check your permissions."],
    [404, "Not found."],
    [408, "The request timed out."],
    [504, "The request timed out."],
    [429, "Too many requests — retry shortly."],
    [500, "The cluster API returned an error."],
    [502, "The cluster API returned an error."],
    [503, "The cluster API returned an error."],
    [599, "The cluster API returned an error."],
  ];
  for (const [code, copy] of CASES) {
    it(`code ${code} -> "${copy}"`, () => {
      for (const scope of SCOPES) {
        expect(ipcErrorCopy({ kind: "k8s", code, reason: "r", hint: "h" }, scope)).toBe(copy);
      }
    });
  }

  it("another code (400 / 409 / 422) is the generic line in the topology and batch scopes", () => {
    for (const code of [400, 409, 422]) {
      for (const scope of ["topology", "batch"] as const) {
        expect(ipcErrorCopy({ kind: "k8s", code, reason: "r", hint: "h" }, scope)).toBe("Request failed.");
      }
    }
  });

  it("another code in the helm scope is a non-empty static line without server text", () => {
    const out = ipcErrorCopy({ kind: "k8s", code: 422, reason: HOSTILE, hint: HOSTILE }, "helm");
    expect(out.length).toBeGreaterThan(0);
    expect(out).not.toContain("SECRET-TOKEN-123");
  });

  it("G1-A2: no hint is appended, even a harmless printable-ASCII one", () => {
    for (const scope of SCOPES) {
      const out = ipcErrorCopy({ kind: "k8s", code: 403, reason: "Forbidden", hint: "needs RBAC list on pods in ns shop" }, scope);
      expect(out).toBe("Access denied — check your permissions.");
      expect(out).not.toContain("RBAC");
      expect(out).not.toContain("shop");
    }
  });

  it("neither `reason` nor `hint` text ever reaches the copy", () => {
    for (const code of [401, 404, 429, 500, 422]) {
      for (const scope of SCOPES) {
        const out = ipcErrorCopy({ kind: "k8s", code, reason: HOSTILE, hint: HOSTILE }, scope);
        expect(out).not.toContain("SECRET-TOKEN-123");
        expect(out).not.toContain("<img");
      }
    }
  });

  it("a non-numeric or missing code falls back to the generic line, never throws", () => {
    for (const bad of [undefined, null, "403", NaN, {}]) {
      expect(ipcErrorCopy({ kind: "k8s", code: bad }, "topology")).toBe("Request failed.");
    }
    expect(ipcErrorCopy({ kind: "k8s" }, "batch")).toBe("Request failed.");
  });
});

describe("ipcErrorCopy — the other IpcError kinds", () => {
  it("invalid: one line per scope", () => {
    expect(ipcErrorCopy({ kind: "invalid", message: HOSTILE }, "batch")).toBe(
      "The request was rejected as invalid — run the dry-run again.",
    );
    expect(ipcErrorCopy({ kind: "invalid", message: HOSTILE }, "topology")).toBe("The topology request was rejected.");
    expect(ipcErrorCopy({ kind: "invalid", message: "window reloaded — review again" }, "helm")).toBe(
      "The Helm request was rejected — review the change again.",
    );
  });

  it("notFound -> the cluster is not connected", () => {
    for (const scope of SCOPES) {
      expect(ipcErrorCopy({ kind: "notFound", message: HOSTILE }, scope)).toBe("The cluster is not connected.");
    }
  });

  it("auth -> reconnect", () => {
    for (const scope of SCOPES) {
      expect(ipcErrorCopy({ kind: "auth", message: HOSTILE }, scope)).toBe("Authentication failed — reconnect to the cluster.");
    }
  });

  it("cancelled", () => {
    for (const scope of SCOPES) {
      expect(ipcErrorCopy({ kind: "cancelled", message: HOSTILE }, scope)).toBe("The request was cancelled.");
    }
  });

  it("config is the generic fallback (its path / message are never shown)", () => {
    for (const scope of ["topology", "batch"] as const) {
      expect(ipcErrorCopy({ kind: "config", path: "C:\\Users\\x\\.kube\\config", message: HOSTILE }, scope)).toBe("Request failed.");
    }
    expect(ipcErrorCopy({ kind: "config", path: "p", message: HOSTILE }, "helm")).toBe("Helm request failed.");
  });
});

describe("ipcErrorCopy — unknown shapes", () => {
  const UNKNOWN: unknown[] = [
    new Error(HOSTILE),
    new TypeError("boom"),
    "just a string",
    42,
    null,
    undefined,
    [],
    {},
    { kind: "forbidden", message: HOSTILE },
    { kind: "invalidArgument", message: HOSTILE },
    { kind: 7 },
  ];

  it("topology / batch: the generic line", () => {
    for (const e of UNKNOWN) {
      for (const scope of ["topology", "batch"] as const) {
        expect(ipcErrorCopy(e, scope)).toBe("Request failed.");
      }
    }
  });

  it("helm: today's literal fallback", () => {
    for (const e of UNKNOWN) {
      expect(ipcErrorCopy(e, "helm")).toBe("Helm request failed.");
    }
  });

  it("never echoes server or error text", () => {
    for (const e of UNKNOWN) {
      for (const scope of SCOPES) {
        const out = ipcErrorCopy(e, scope);
        expect(out).not.toContain("SECRET-TOKEN-123");
        expect(out).not.toContain("<img");
        expect(out).not.toContain("boom");
        expect(out).not.toContain("just a string");
      }
    }
  });
});

describe("ipcErrorCopy — never reads free text", () => {
  it("does not touch `.message` / `.path` of a typed IpcError", () => {
    const shapes: Record<string, unknown>[] = [
      { kind: "auth", message: HOSTILE },
      { kind: "config", path: HOSTILE, message: HOSTILE },
      { kind: "k8s", code: 403, reason: HOSTILE, hint: HOSTILE },
      { kind: "notFound", message: HOSTILE },
      { kind: "invalid", message: HOSTILE },
      { kind: "cancelled", message: HOSTILE },
    ];
    for (const fields of shapes) {
      for (const scope of SCOPES) {
        expect(() => ipcErrorCopy(tripwire(fields), scope)).not.toThrow();
      }
    }
  });

  it("does not read `.message` of an Error instance", () => {
    const err = new Error("never shown");
    Object.defineProperty(err, "message", {
      get() {
        throw new Error("ipcErrorCopy read .message");
      },
    });
    for (const scope of SCOPES) {
      expect(() => ipcErrorCopy(err, scope)).not.toThrow();
    }
  });

  it("is pure: the same input gives the same output and the input is not mutated", () => {
    const input = Object.freeze({ kind: "k8s", code: 404, reason: "NotFound", hint: "h" });
    const a = ipcErrorCopy(input, "topology");
    const b = ipcErrorCopy(input, "topology");
    expect(a).toBe(b);
    expect(input).toEqual({ kind: "k8s", code: 404, reason: "NotFound", hint: "h" });
  });
});
