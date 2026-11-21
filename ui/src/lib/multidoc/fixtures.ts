/**
 * CS-33 slice 33-3c - planner-owned fixtures for the apply-documents UI tests. READ-ONLY for
 * implementers. Types only (no runtime import from the implementation modules).
 */
import type { BatchApply, BatchDryRun, DocApplyItem, DocDryRunItem } from "../bindings";

export const HOSTILE_KIND = "<img src=x onerror=alert(1)>";

export const dry = (index: number, kind: string | null, name: string | null, outcome: DocDryRunItem["outcome"], namespace: string | null = null): DocDryRunItem => ({
  index,
  startLine: index * 10 + 1,
  kind,
  name,
  namespace,
  outcome,
});
export const applied = (index: number, kind: string | null, name: string | null, outcome: DocApplyItem["outcome"], namespace: string | null = null): DocApplyItem => ({
  index,
  kind,
  name,
  namespace,
  outcome,
});

export const TEXT = "kind: Namespace\nmetadata:\n  name: shop\n---\nkind: Deployment\nmetadata:\n  name: web\n";

/** All documents acceptable -> canApply with a ticket (A8). */
export const DRY_OK: BatchDryRun = {
  documents: [
    dry(0, "Namespace", "shop", { state: "ready", changed: true, created: true }),
    dry(1, "Deployment", "web", { state: "deferred" }, "shop"),
    dry(2, "Service", "web", { state: "ready", changed: false, created: false }, "shop"),
  ],
  canApply: true,
  confirmId: "b-1",
  force: false,
};

/** One refused Secret + one invalid -> no ticket. */
export const DRY_BLOCKED: BatchDryRun = {
  documents: [
    dry(0, "Namespace", "shop", { state: "ready", changed: true, created: true }),
    dry(1, "Secret", "db", { state: "refused", reason: "secret" }, "shop"),
    dry(2, null, null, { state: "invalid", reason: "parse" }),
  ],
  canApply: false,
  confirmId: null,
  force: false,
};

export const DRY_CONFLICT: BatchDryRun = {
  documents: [dry(0, "Deployment", "web", { state: "conflict", conflicts: 2 }, "shop")],
  canApply: false,
  confirmId: null,
  force: false,
};

export const DRY_EMPTY: BatchDryRun = { documents: [], canApply: false, confirmId: null, force: false };

export const DRY_EVIL: BatchDryRun = {
  documents: [dry(0, HOSTILE_KIND, HOSTILE_KIND, { state: "ready", changed: true, created: false }, HOSTILE_KIND)],
  canApply: true,
  confirmId: "b-9",
  force: false,
};

export function manyDryDocs(n: number): BatchDryRun {
  return {
    documents: Array.from({ length: n }, (_, i) => dry(i, "ConfigMap", `cm-${i}`, { state: "ready", changed: true, created: true }, "shop")),
    canApply: true,
    confirmId: "b-2",
    force: false,
  };
}

export const APPLY_ALL_OK: BatchApply = {
  documents: [
    applied(0, "Namespace", "shop", { state: "applied" }),
    applied(1, "Deployment", "web", { state: "applied" }, "shop"),
    applied(2, "Service", "web", { state: "applied" }, "shop"),
  ],
  applied: 3,
  failed: 0,
};

/** Partial failure: no rollback, no cross-document transaction. */
export const APPLY_PARTIAL: BatchApply = {
  documents: [
    applied(0, "Namespace", "shop", { state: "applied" }),
    applied(1, "Deployment", "web", { state: "failed", reason: "forbidden" }, "shop"),
    applied(2, "Service", "web", { state: "conflict", conflicts: 1 }, "shop"),
    applied(3, "ConfigMap", "cfg", { state: "invalid", reason: "invalidName" }, "shop"),
  ],
  applied: 1,
  failed: 3,
};

export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
