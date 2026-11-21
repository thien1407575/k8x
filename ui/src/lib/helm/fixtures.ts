/**
 * CS-33 slice 33-3a — planner-owned fixtures for the Helm UI tests.
 * READ-ONLY for implementers. Types only come from the generated bindings /
 * the `api.ts` re-exports; no runtime import from the (not yet existing)
 * implementation modules, no `mock-data.ts` dependency.
 */
import type {
  HelmExecuteResult,
  HelmHistoryResult,
  HelmManifestResult,
  HelmPrepareResult,
  HelmReleasesResult,
  HelmUnavailableReason,
  HelmValuesResult,
} from "../api";
import type { HelmPlanView_Serialize, ImpactSummary, ReleaseSummary, RevisionRow } from "../bindings";

export const HOSTILE = "<img src=x onerror=alert(1)>";
export const HOSTILE_SCRIPT = "<script>window.__pwned = true</script>";

export const REL_WEB: ReleaseSummary = {
  name: "web",
  namespace: "shop",
  revision: 7,
  status: "deployed",
  chart: "web-1.4.2",
  appVersion: "2.3.1",
  updated: "2026-11-20 10:12:03 +0000 UTC",
};
export const REL_REDIS: ReleaseSummary = {
  name: "redis",
  namespace: "shop",
  revision: 3,
  status: "failed",
  chart: "redis-19.1.0",
  appVersion: "7.2.4",
  updated: "2026-11-19 08:00:00 +0000 UTC",
};
export const REL_PENDING: ReleaseSummary = { ...REL_WEB, name: "queue", revision: 1, status: "pending-upgrade", chart: "queue-0.3.0" };
export const REL_EVIL: ReleaseSummary = {
  name: HOSTILE,
  namespace: "shop",
  revision: 1,
  status: "deployed",
  chart: HOSTILE_SCRIPT,
  appVersion: "1",
  updated: "2026-11-18 00:00:00 +0000 UTC",
};

export const RELEASES_OK: HelmReleasesResult = { state: "available", releases: [REL_WEB, REL_REDIS, REL_PENDING] };
export const RELEASES_EMPTY: HelmReleasesResult = { state: "available", releases: [] };
export const RELEASES_EVIL: HelmReleasesResult = { state: "available", releases: [REL_EVIL] };

export function manyReleaseRows(n: number): ReleaseSummary[] {
  const releases: ReleaseSummary[] = [];
  for (let i = 0; i < n; i++) releases.push({ ...REL_WEB, name: `rel-${String(i).padStart(4, "0")}` });
  return releases;
}

export const ALL_REASONS: readonly HelmUnavailableReason[] = [
  "notInstalled",
  "unsupportedVersion",
  "clusterUnreachable",
  "forbidden",
  "releaseNotFound",
  "timeout",
  "tooLarge",
  "invalidOutput",
  "cancelled",
  "failed",
  "busy",
];

export const hintOf = (reason: HelmUnavailableReason) => `static hint for ${reason}`;

export function unavailable<T extends { state: "unavailable" }>(reason: HelmUnavailableReason): T {
  return { state: "unavailable", reason, hint: hintOf(reason) } as unknown as T;
}

/** Compact JSON exactly as Rust now ships it (G2-33-2b NIT-7): no whitespace. */
export const VALUES_COMPACT =
  '{"replicaCount":"<masked>","image":{"repository":"<masked>","tag":"<masked>"},"debug":false,"extra":null,"<img src=x onerror=alert(1)>":"<masked>"}';
export const VALUES_OK: HelmValuesResult = { state: "available", detail: "structure", values: VALUES_COMPACT };
export const VALUES_EMPTY: HelmValuesResult = { state: "available", detail: "structure", values: "{}" };
export const VALUES_BROKEN: HelmValuesResult = { state: "available", detail: "structure", values: "{not json" };

const DOC_DEPLOY = "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: shop";
const DOC_SECRET = "apiVersion: v1\nkind: Secret\nmetadata:\n  name: db\ndata:\n  password: <masked>";
const DOC_WITHHELD = "# document withheld: could not be inspected safely";
export const MANIFEST_TEXT = `${DOC_DEPLOY}\n---\n${DOC_SECRET}\n---\n${DOC_WITHHELD}\n`;
export const MANIFEST_OK: HelmManifestResult = {
  state: "available",
  manifest: { text: MANIFEST_TEXT, docs: 3, maskedDocs: 1, unparsedDocs: 1 },
};
export const MANIFEST_EMPTY: HelmManifestResult = {
  state: "available",
  manifest: { text: "", docs: 0, maskedDocs: 0, unparsedDocs: 0 },
};
export function manifestWithDocs(n: number): HelmManifestResult {
  const docs: string[] = [];
  for (let i = 1; i <= n; i++) docs.push(`apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cm-${i}`);
  return { state: "available", manifest: { text: docs.join("\n---\n") + "\n", docs: n, maskedDocs: 0, unparsedDocs: 0 } };
}
export const MANIFEST_EVIL: HelmManifestResult = {
  state: "available",
  manifest: {
    text: `apiVersion: v1\nkind: ${HOSTILE}\nmetadata:\n  name: ${HOSTILE_SCRIPT}\n`,
    docs: 1,
    maskedDocs: 0,
    unparsedDocs: 0,
  },
};

const row = (revision: number, status: string, chart: string, description: string): RevisionRow => ({
  revision,
  status,
  chart,
  appVersion: "2.3.1",
  updated: `2026-11-${10 + revision} 10:00:00 +0000 UTC`,
  description,
});
export const HISTORY_OK: HelmHistoryResult = {
  state: "available",
  revisions: [
    row(7, "deployed", "web-1.4.2", "Upgrade complete"),
    row(6, "superseded", "web-1.4.1", "Upgrade complete"),
    row(5, "failed", "web-1.4.0", HOSTILE),
  ],
};
export const HISTORY_ONE: HelmHistoryResult = { state: "available", revisions: [row(1, "deployed", "web-1.0.0", "Install complete")] };
export function manyRevisionRows(n: number): RevisionRow[] {
  const revisions: RevisionRow[] = [];
  for (let i = n; i >= 1; i--) revisions.push(row(i, i === n ? "deployed" : "superseded", "web-1.0.0", "x"));
  return revisions;
}

export const CONTEXT = "prod-eu-west";
export const CONFIRM_ID = "helm-confirm-id-7f3a";

const SUMMARY: ImpactSummary = {
  total: 8,
  byKind: [
    ["Deployment", 2],
    ["Service", 1],
  ],
  outsideNamespace: 1,
  clusterScoped: 2,
  rbac: true,
  uninspected: 3,
};

const PLAN_ROLLBACK_PLAN: HelmPlanView_Serialize = {
  confirmId: CONFIRM_ID,
  action: "rollback",
  release: { namespace: "shop", name: "web" },
  context: CONTEXT,
  risk: "destructive",
  toRevision: 6,
  toChart: "web-1.4.1",
  toStatus: "superseded",
  typedNameRequired: false,
  summary: SUMMARY,
};
export const PLAN_ROLLBACK: HelmPrepareResult = { state: "ready", plan: PLAN_ROLLBACK_PLAN };
export const PLAN_UNINSTALL: HelmPrepareResult = {
  state: "ready",
  plan: {
    ...PLAN_ROLLBACK_PLAN,
    action: "uninstall",
    toRevision: null,
    toChart: null,
    toStatus: null,
    typedNameRequired: true,
  },
};
export const PLAN_HOSTILE_CHART: HelmPrepareResult = {
  state: "ready",
  plan: { ...PLAN_ROLLBACK_PLAN, toChart: HOSTILE, toStatus: HOSTILE_SCRIPT },
};

export const EXEC_OK: HelmExecuteResult = { state: "succeeded" };
export const EXEC_FAILED: HelmExecuteResult = { state: "failed", reason: "timeout", hint: hintOf("timeout") };
export const EXEC_BUSY: HelmExecuteResult = { state: "busy", hint: "static busy hint" };

export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
