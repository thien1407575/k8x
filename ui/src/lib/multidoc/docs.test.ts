/**
 * CS-33 slice 33-3c acceptance - pure helpers `lib/multidoc/docs.ts` (ui-ux.md section 4 chips).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export const MAX_DOCS_SHOWN = 50;
 *   export type ChipTone = "ok" | "warn" | "bad" | "muted";
 *   export interface Chip { tone: ChipTone; icon: string; text: string }   // icon + text, never colour alone
 *   export function chipOf(o: DocDryRun | DocApplyOutcome): Chip;
 *   export function reasonText(r: DocInvalidReason | DocFailReason): string; // static copy, never server text
 *   export function docLabel(d: { index: number; kind?: string|null; name?: string|null; namespace?: string|null }): string;
 *   export function blockingCount(b: BatchDryRun): number;   // documents that are not ready/deferred
 *   export function gateReason(b: BatchDryRun): string | null; // null iff b.canApply
 *   export function applyLabel(b: BatchDryRun): string;       // "Apply all (N)"
 */
import { describe, expect, it } from "vitest";
import { MAX_DOCS_SHOWN, applyLabel, blockingCount, chipOf, docLabel, gateReason, reasonText } from "./docs";
import { DRY_BLOCKED, DRY_CONFLICT, DRY_OK } from "./fixtures";
import type { DocFailReason, DocInvalidReason } from "../bindings";

const INVALID: DocInvalidReason[] = [
  "parse",
  "missingApiVersion",
  "missingKind",
  "missingName",
  "generateName",
  "invalidName",
  "invalidNamespace",
  "secret",
  "unknownKind",
  "clusterScopedHasNamespace",
  "verbNotAllowed",
  "duplicate",
];
const FAIL: DocFailReason[] = ["unresolved", "forbidden", "notFound", "timeout", "tooLarge", "server", "unknown"];

describe("chipOf", () => {
  it("ready: changed / unchanged / created", () => {
    expect(chipOf({ state: "ready", changed: true, created: false })).toMatchObject({ tone: "ok", text: "ready · changed" });
    expect(chipOf({ state: "ready", changed: false, created: false })).toMatchObject({ tone: "ok", text: "ready · unchanged" });
    expect(chipOf({ state: "ready", changed: true, created: true })).toMatchObject({ tone: "ok", text: "ready · created" });
  });
  it("deferred is muted", () => {
    expect(chipOf({ state: "deferred" })).toMatchObject({ tone: "muted", text: "deferred" });
  });
  it("invalid / refused carry the reason text; the Secret refusal says view-only", () => {
    expect(chipOf({ state: "invalid", reason: "parse" })).toMatchObject({ tone: "bad" });
    expect(chipOf({ state: "invalid", reason: "parse" }).text.startsWith("invalid (")).toBe(true);
    expect(chipOf({ state: "refused", reason: "secret" })).toMatchObject({ tone: "bad", text: "refused (view-only)" });
  });
  it("conflict states the number of fields (singular / plural)", () => {
    expect(chipOf({ state: "conflict", conflicts: 2 })).toMatchObject({ tone: "warn", text: "conflict (2 fields)" });
    expect(chipOf({ state: "conflict", conflicts: 1 }).text).toBe("conflict (1 field)");
  });
  it("apply outcomes: applied ok, failed bad with reason", () => {
    expect(chipOf({ state: "applied" })).toMatchObject({ tone: "ok", text: "applied" });
    expect(chipOf({ state: "failed", reason: "forbidden" })).toMatchObject({ tone: "bad" });
    expect(chipOf({ state: "failed", reason: "forbidden" }).text.startsWith("failed (")).toBe(true);
  });
  it("every chip has a non-empty icon distinct per tone family", () => {
    const icons = new Set(
      [
        chipOf({ state: "applied" }),
        chipOf({ state: "deferred" }),
        chipOf({ state: "invalid", reason: "parse" }),
        chipOf({ state: "conflict", conflicts: 1 }),
      ].map((c) => c.icon),
    );
    expect(icons.size).toBe(4);
    for (const i of icons) expect(i.length).toBeGreaterThan(0);
  });
});

describe("reasonText", () => {
  it("covers every reason with static non-empty copy", () => {
    for (const r of [...INVALID, ...FAIL]) {
      const t = reasonText(r);
      expect(t.length, r).toBeGreaterThan(0);
      expect(t, r).not.toContain("undefined");
    }
    expect(reasonText("secret")).toBe("view-only");
  });
});

describe("docLabel", () => {
  it("index is 1-based; namespace shown when present", () => {
    expect(docLabel({ index: 0, kind: "Namespace", name: "shop" })).toBe("1 Namespace/shop");
    expect(docLabel({ index: 1, kind: "Deployment", name: "web", namespace: "shop" })).toBe("2 Deployment/web (ns shop)");
  });
  it("an unparsed document is labelled, not blank", () => {
    expect(docLabel({ index: 2, kind: null, name: null })).toBe("3 (unparsed)");
  });
});

describe("gate", () => {
  it("blockingCount counts everything that is not ready or deferred", () => {
    expect(blockingCount(DRY_OK)).toBe(0);
    expect(blockingCount(DRY_BLOCKED)).toBe(2);
    expect(blockingCount(DRY_CONFLICT)).toBe(1);
  });
  it("gateReason is null exactly when canApply", () => {
    expect(gateReason(DRY_OK)).toBeNull();
    expect(gateReason(DRY_BLOCKED)).toContain("2");
    expect(gateReason(DRY_CONFLICT)).not.toBeNull();
  });
  it("applyLabel counts every document", () => {
    expect(applyLabel(DRY_OK)).toBe("Apply all (3)");
  });
  it("cap constant", () => {
    expect(MAX_DOCS_SHOWN).toBe(50);
  });
});
