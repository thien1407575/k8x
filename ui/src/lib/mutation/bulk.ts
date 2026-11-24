/**
 * CS-35 S8 (35-8): bulk Delete / Restart / Cordon over the EXISTING per-object
 * `prepareMutation` -> `executeMutation` flow (no batch IPC, no policy change).
 * Frozen interface: design.md section 3. Tests: bulk.test.ts.
 *
 * Rules: strictly sequential, ONE live ticket at a time (the backend allows 4
 * tickets per window, TTL 120 s); a per-item error is recorded and the run continues.
 */
import type { MutationAction, MutationDone, MutationPlan, ResourceRef } from "./mutation";

export type BulkKind = "delete" | "restart" | "cordon";

export type BulkOps = {
  prepare: (a: { clusterId: string; target: ResourceRef; action: MutationAction }) => Promise<MutationPlan>;
  execute: (a: { clusterId: string; confirmId: string }) => Promise<MutationDone>;
};

export type BulkItemResult =
  | { key: string; status: "done"; done: MutationDone }
  | { key: string; status: "failed"; message: string }
  | { key: string; status: "skipped"; message: string };

export type BulkItem = { key: string; target: ResourceRef };

const RESTARTABLE = new Set(["deployments", "statefulsets", "daemonsets"]);

function supports(kind: BulkKind, t: ResourceRef): boolean {
  switch (kind) {
    case "delete":
      return t.namespace !== null && t.namespace !== "";
    case "restart":
      return t.group === "apps" && RESTARTABLE.has(t.resource);
    case "cordon":
      return t.group === "" && t.resource === "nodes";
  }
}

/** Which bulk kinds apply to a selection: all items must support the kind (workloads restart, nodes cordon). */
export function bulkKindsFor(targets: readonly ResourceRef[]): BulkKind[] {
  if (targets.length === 0) return [];
  const kinds: BulkKind[] = ["delete", "restart", "cordon"];
  return kinds.filter((k) => targets.every((t) => supports(k, t)));
}

/**
 * Typed-confirmation rule for a bulk run (ui-ux section 7, DECISIONS #40): delete only;
 * required when count > threshold OR the context is flagged production; the phrase is
 * the decimal count (e.g. "12"). `threshold` 0 = OFF for the count trigger (maintainer
 * ruling M1; the normal confirm dialog still applies); the production-flag trigger is
 * independent of the threshold. Restart/cordon: never.
 */
export function bulkPhrase(
  kind: BulkKind,
  count: number,
  threshold: number,
  isProduction: boolean,
): string | null {
  if (kind !== "delete") return null;
  const overThreshold = threshold > 0 && count > threshold;
  return overThreshold || isProduction ? String(count) : null;
}

export type RunBulkArgs = {
  clusterId: string;
  kind: BulkKind;
  items: readonly BulkItem[];
  ops: BulkOps;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
};

function errorMessage(e: unknown): string {
  if (typeof e === "object" && e !== null && "message" in e) {
    const m = (e as { message: unknown }).message;
    if (typeof m === "string") return m;
  }
  return typeof e === "string" ? e : "failed";
}

/** Runs the items in order; abort leaves the rest as `skipped`. Never throws for per-item errors. */
export async function runBulk(a: RunBulkArgs): Promise<BulkItemResult[]> {
  const action: MutationAction =
    a.kind === "delete" ? { type: "delete" } : a.kind === "restart" ? { type: "restart" } : { type: "cordon" };
  const results: BulkItemResult[] = [];
  for (const item of a.items) {
    if (a.signal?.aborted) {
      results.push({ key: item.key, status: "skipped", message: "aborted" });
      continue;
    }
    try {
      const plan = await a.ops.prepare({ clusterId: a.clusterId, target: item.target, action });
      const done = await a.ops.execute({ clusterId: a.clusterId, confirmId: plan.confirmId });
      results.push({ key: item.key, status: "done", done });
    } catch (e) {
      results.push({ key: item.key, status: "failed", message: errorMessage(e) });
    }
    a.onProgress?.(results.length, a.items.length);
  }
  return results;
}
