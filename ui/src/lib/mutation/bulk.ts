/**
 * CS-35 S8 (35-8): bulk Delete / Restart / Cordon over the EXISTING per-object
 * `prepareMutation` -> `executeMutation` flow (no batch IPC, no policy change).
 * Frozen interface: design.md section 3. STUB; tests: bulk.test.ts.
 *
 * Rules: strictly sequential, ONE live ticket at a time (the backend allows 4
 * tickets per window, TTL 120 s); stop on the first `forbidden`/`policy` error
 * class only when `stopOnFatal`; otherwise record the failure and continue.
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

/** Which bulk kinds apply to a selection: all items must support the kind (workloads restart, nodes cordon). */
export function bulkKindsFor(_targets: readonly ResourceRef[]): BulkKind[] {
  throw new Error("cs-35: not implemented");
}

/**
 * Typed-confirmation rule for a bulk run (ui-ux section 7, DECISIONS #40): delete only;
 * required when count > threshold OR the context is flagged production; the phrase is
 * the decimal count (e.g. "12"). `threshold` 0 = always. Restart/cordon: never.
 */
export function bulkPhrase(
  _kind: BulkKind,
  _count: number,
  _threshold: number,
  _isProduction: boolean,
): string | null {
  throw new Error("cs-35: not implemented");
}

export type RunBulkArgs = {
  clusterId: string;
  kind: BulkKind;
  items: readonly BulkItem[];
  ops: BulkOps;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
};

/** Runs the items in order; abort leaves the rest as `skipped`. Never throws for per-item errors. */
export async function runBulk(_a: RunBulkArgs): Promise<BulkItemResult[]> {
  throw new Error("cs-35: not implemented");
}
