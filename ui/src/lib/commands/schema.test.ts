/**
 * CS-16a acceptance — command argument validation (DECISIONS #33: args are
 * JSON, validated per command; openspec/changes/cs-16a-palette-registry/design.md §schema.ts).
 */
import { describe, expect, it } from "vitest";
import {
  CONTEXT_NAME_PATTERN,
  DNS1123_SUBDOMAIN_PATTERN,
  EMPTY_ARGS,
  GVR_KEY_PATTERN,
  NAMESPACE_ARG_PATTERN,
  validateArgs,
  type ArgsSchema,
} from "./schema";

const SCHEMA: ArgsSchema = {
  type: "object",
  properties: {
    namespace: { type: "string", minLength: 1, maxLength: 63, pattern: NAMESPACE_ARG_PATTERN },
    zone: { type: "string", maxLength: 6, enum: ["main", "bottom", "right"] },
    newTab: { type: "boolean" },
  },
  required: ["namespace"],
  additionalProperties: false,
};

describe("validateArgs", () => {
  it("accepts valid args and returns only schema properties", () => {
    const r = validateArgs(SCHEMA, { namespace: "kube-system", zone: "bottom", newTab: true });
    expect(r).toEqual({ ok: true, value: { namespace: "kube-system", zone: "bottom", newTab: true } });
    expect(validateArgs(SCHEMA, { namespace: "*" })).toEqual({ ok: true, value: { namespace: "*" } });
  });

  it("treats undefined as {} and validates the empty schema", () => {
    expect(validateArgs(EMPTY_ARGS, undefined)).toEqual({ ok: true, value: {} });
    expect(validateArgs(EMPTY_ARGS, {})).toEqual({ ok: true, value: {} });
    expect(validateArgs(SCHEMA, undefined)).toEqual({ ok: false, error: { path: "namespace", reason: "missing" } });
  });

  it("rejects non-plain objects", () => {
    for (const bad of [null, 1, "x", true, [], ["namespace"], new Date(0), new Map()]) {
      expect(validateArgs(EMPTY_ARGS, bad)).toEqual({ ok: false, error: { path: null, reason: "notObject" } });
    }
    expect(validateArgs(EMPTY_ARGS, Object.create(null))).toEqual({ ok: true, value: {} });
  });

  it("rejects prototype-pollution keys (as parsed from JSON) and never pollutes", () => {
    const parsed: unknown = JSON.parse('{"namespace":"a","__proto__":{"polluted":true}}');
    expect(validateArgs(SCHEMA, parsed)).toEqual({ ok: false, error: { path: null, reason: "forbiddenKey" } });
    expect(validateArgs(SCHEMA, { namespace: "a", constructor: "x" })).toEqual({
      ok: false,
      error: { path: null, reason: "forbiddenKey" },
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("rejects unknown properties without echoing the key", () => {
    const r = validateArgs(SCHEMA, { namespace: "a", clusterId: "prod" });
    expect(r).toEqual({ ok: false, error: { path: null, reason: "unknownProperty" } });
    expect(JSON.stringify(r)).not.toContain("clusterId");
  });

  it("checks type, length, enum and pattern — in property order, never echoing values", () => {
    expect(validateArgs(SCHEMA, { namespace: 3 })).toEqual({ ok: false, error: { path: "namespace", reason: "type" } });
    expect(validateArgs(SCHEMA, { namespace: "" })).toEqual({ ok: false, error: { path: "namespace", reason: "tooShort" } });
    expect(validateArgs(SCHEMA, { namespace: "a".repeat(64) })).toEqual({
      ok: false,
      error: { path: "namespace", reason: "tooLong" },
    });
    expect(validateArgs(SCHEMA, { namespace: "Bad_NS" })).toEqual({
      ok: false,
      error: { path: "namespace", reason: "pattern" },
    });
    expect(validateArgs(SCHEMA, { namespace: "a", zone: "left" })).toEqual({
      ok: false,
      error: { path: "zone", reason: "enum" },
    });
    expect(validateArgs(SCHEMA, { namespace: "a", newTab: "yes" })).toEqual({
      ok: false,
      error: { path: "newTab", reason: "type" },
    });
    const r = validateArgs(SCHEMA, { namespace: "<script>" });
    expect(JSON.stringify(r)).not.toContain("<script>");
  });

  it("ignores inherited properties", () => {
    const proto = { namespace: "inherited" };
    const args = Object.create(proto) as Record<string, unknown>;
    expect(validateArgs(SCHEMA, args)).toEqual({ ok: false, error: { path: null, reason: "notObject" } });
  });
});

describe("frozen patterns", () => {
  const re = (p: string) => new RegExp(p, "u");
  it("namespace argument = DNS-1123 label or *", () => {
    for (const ok of ["default", "kube-system", "a", "a1", "*"]) expect(re(NAMESPACE_ARG_PATTERN).test(ok), ok).toBe(true);
    for (const bad of ["", "-a", "a-", "A", "a.b", "a b", "**", "a*"]) expect(re(NAMESPACE_ARG_PATTERN).test(bad), bad).toBe(false);
  });
  it("object name = DNS-1123 subdomain", () => {
    expect(re(DNS1123_SUBDOMAIN_PATTERN).test("nginx-abc.v1")).toBe(true);
    expect(re(DNS1123_SUBDOMAIN_PATTERN).test("Nginx")).toBe(false);
    expect(re(DNS1123_SUBDOMAIN_PATTERN).test("a..b")).toBe(false);
  });
  it("context name = no control characters", () => {
    expect(re(CONTEXT_NAME_PATTERN).test("arn:aws:eks:eu-west-1:1:cluster/prod")).toBe(true);
    expect(re(CONTEXT_NAME_PATTERN).test("gke_p_z_c")).toBe(true);
    expect(re(CONTEXT_NAME_PATTERN).test("a\u001b[31m")).toBe(false);
    expect(re(CONTEXT_NAME_PATTERN).test("a\u0085")).toBe(false);
  });
  it("gvr key", () => {
    for (const ok of ["v1/pods", "apps/v1/deployments", "cert-manager.io/v1/certificates"]) {
      expect(re(GVR_KEY_PATTERN).test(ok), ok).toBe(true);
    }
    for (const bad of ["pods", "/v1/pods", "apps//pods", "a/b/c/d", "v1/Pods"]) expect(re(GVR_KEY_PATTERN).test(bad), bad).toBe(false);
  });
});
