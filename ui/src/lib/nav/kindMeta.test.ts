/**
 * CS-26-1 acceptance - kind metadata (colour slot + short label).
 * openspec/changes/cs-26-kind-colors/design.md. Maintainer 2026-11-18: each
 * resource kind has its own colour; tab title shows the kind small and
 * abbreviated.
 */
import { describe, expect, it } from "vitest";
import { KIND_SLOT_COUNT, SHORT_KIND_MAX, kindMetaOfGvr, shortenKind, toolKindMeta } from "./kindMeta";
import { ACTIVITY_KINDS } from "../shell/activity";

const POD = "v1/pods";
const DEPLOY = "apps/v1/deployments";
const SVC = "v1/services";
const CM = "v1/configmaps";
const SECRET = "v1/secrets";

describe("kindMetaOfGvr - colour", () => {
  it("is deterministic and slot/colorVar agree", () => {
    for (const gvr of [POD, DEPLOY, SVC, CM, SECRET, "cert-manager.io/v1/certificates"]) {
      const a = kindMetaOfGvr(gvr);
      expect(kindMetaOfGvr(gvr)).toEqual(a);
      expect(a.slot).toBeGreaterThanOrEqual(1);
      expect(a.slot).toBeLessThanOrEqual(KIND_SLOT_COUNT);
      expect(a.colorVar).toBe(`--color-kind-${a.slot}`);
    }
  });

  it("the five headline kinds each get a distinct colour", () => {
    const slots = [POD, DEPLOY, SVC, CM, SECRET].map((g) => kindMetaOfGvr(g).slot);
    expect(new Set(slots).size).toBe(5);
  });

  it("related kinds share their owner's colour (family)", () => {
    expect(kindMetaOfGvr("apps/v1/replicasets").slot).toBe(kindMetaOfGvr(DEPLOY).slot);
    expect(kindMetaOfGvr("v1/endpoints").slot).toBe(kindMetaOfGvr(SVC).slot);
    expect(kindMetaOfGvr("v1/persistentvolumes").slot).toBe(kindMetaOfGvr("v1/persistentvolumeclaims").slot);
  });

  it("a version bump does not change a built-in kind's colour", () => {
    expect(kindMetaOfGvr("apps/v2/deployments").slot).toBe(kindMetaOfGvr(DEPLOY).slot);
  });

  it("custom resources use slots 13..16 by API group (same group = same colour, never a built-in slot)", () => {
    const cert = kindMetaOfGvr("cert-manager.io/v1/certificates");
    const issuer = kindMetaOfGvr("cert-manager.io/v1/issuers");
    expect(cert.slot).toBeGreaterThanOrEqual(13);
    expect(cert.slot).toBeLessThanOrEqual(16);
    expect(issuer.slot).toBe(cert.slot);
  });

  it("unparseable input falls back to a neutral meta instead of throwing", () => {
    const meta = kindMetaOfGvr("???");
    expect(meta.slot).toBe(0);
    expect(meta.colorVar).toBe("--color-kind-tool");
  });

  it("tool tabs are neutral (slot 0, --color-kind-tool)", () => {
    for (const kind of ACTIVITY_KINDS) {
      const meta = toolKindMeta(kind);
      expect(meta.slot, kind).toBe(0);
      expect(meta.colorVar, kind).toBe("--color-kind-tool");
    }
  });
});

describe("kindMetaOfGvr - short label", () => {
  it.each([
    [POD, "pod"],
    [DEPLOY, "deploy"],
    ["apps/v1/daemonsets", "ds"],
    ["apps/v1/statefulsets", "sts"],
    [SVC, "svc"],
    [CM, "cm"],
    [SECRET, "sec"],
    ["v1/persistentvolumeclaims", "pvc"],
    ["networking.k8s.io/v1/ingresses", "ing"],
    ["v1/namespaces", "ns"],
  ])("%s -> %s", (gvr, short) => {
    expect(kindMetaOfGvr(gvr).short).toBe(short);
  });

  it("a custom resource without a table entry is the truncated plural", () => {
    // `certificates` is 12 chars: first 7 + ellipsis = 8 (SHORT_KIND_MAX)
    expect(kindMetaOfGvr("cert-manager.io/v1/certificates").short).toBe("certifi…");
  });

  it("every short label is lowercase text <= SHORT_KIND_MAX chars", () => {
    for (const gvr of [POD, DEPLOY, SVC, "apps/v1/statefulsets", "x.example.com/v1/verylongresourcenames"]) {
      const { short } = kindMetaOfGvr(gvr);
      expect(short.length).toBeGreaterThan(0);
      expect(short.length).toBeLessThanOrEqual(SHORT_KIND_MAX);
      expect(short).toBe(short.toLowerCase());
    }
  });

  it("label is the full plural title", () => {
    expect(kindMetaOfGvr(DEPLOY).label).toBe("Deployments");
    expect(kindMetaOfGvr(SECRET).label).toBe("Secrets");
  });
});

describe("shortenKind", () => {
  it("keeps short text, lowercases, truncates with an ellipsis", () => {
    expect(shortenKind("Job")).toBe("job");
    expect(shortenKind("abcdefgh")).toBe("abcdefgh");
    expect(shortenKind("abcdefghi")).toBe("abcdefg…");
    expect(shortenKind("abcdefghij", 5)).toBe("abcd…");
    expect(shortenKind("")).toBe("");
  });
});
