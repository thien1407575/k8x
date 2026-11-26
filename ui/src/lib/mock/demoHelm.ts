/**
 * CS-54 D6 — demo Helm releases, history, MASKED values, manifest text and a
 * mutation plan. Base rows = `HELM_RELEASES` (`web` deployed, `redis` failed)
 * plus `payments-gateway` (deployed, revision 4). Values are the compact masked
 * JSON Rust ships; the manifest masks its Secret document. Timestamps are
 * anchored at `DEMO_ANCHOR` and take the shift as an argument (this module
 * never reads the clock). Fake data only (D9).
 */
import type {
  HelmExecuteResult,
  HelmMutationRequest,
  HelmPlanView_Serialize,
  HelmPrepareResult_Serialize,
  MaskedManifest,
  ReleaseRef,
  ReleaseSummary,
  RevisionRow,
} from "../bindings";
import { HELM_RELEASES, HELM_VALUES_COMPACT } from "../mock-data";
import { DEMO_ANCHOR } from "./demoShared";

const D = 86400;

/** Seconds before the anchor of each release's latest revision. */
const UPDATED_AGO: Readonly<Record<string, number>> = {
  "checkout/web": 2 * D,
  "checkout/redis": 3 * D,
  "payments/payments-gateway": 3 * 3600,
};

const EXTRA_RELEASES: readonly ReleaseSummary[] = [
  { name: "payments-gateway", namespace: "payments", revision: 4, status: "deployed", chart: "payments-gateway-0.9.3", appVersion: "1.4.0", updated: "" },
];

/** `helm list` timestamp format, shifted by `shiftMs` from the anchor. */
function stamp(agoSecs: number, shiftMs: number): string {
  const t = new Date(Date.parse(DEMO_ANCHOR) - agoSecs * 1000 + shiftMs).toISOString();
  return `${t.slice(0, 10)} ${t.slice(11, 19)} +0000 UTC`;
}

function key(ref: ReleaseRef): string {
  return `${ref.namespace}/${ref.name}`;
}

function all(): ReleaseSummary[] {
  return [...HELM_RELEASES, ...EXTRA_RELEASES].map((r) => ({ ...r }));
}

/** Releases of one namespace (`null` ⇒ all), `updated` shifted to the current clock. */
export function demoHelmReleases(namespace: string | null, shiftMs: number): ReleaseSummary[] {
  return all()
    .filter((r) => namespace === null || r.namespace === namespace)
    .map((r) => ({ ...r, updated: stamp(UPDATED_AGO[key(r)] ?? D, shiftMs) }));
}

function find(ref: ReleaseRef): ReleaseSummary | undefined {
  return all().find((r) => r.name === ref.name && r.namespace === ref.namespace);
}

function chartAt(chart: string, stepsBack: number): string {
  const i = chart.lastIndexOf("-");
  const [major, minor, patch] = chart.slice(i + 1).split(".").map((n) => Number.parseInt(n, 10));
  if (i < 0 || [major, minor, patch].some((n) => !Number.isFinite(n))) return chart;
  return `${chart.slice(0, i)}-${major}.${minor}.${Math.max(0, patch - stepsBack)}`;
}

/** Newest-first revisions (≤ 4) of a demo release, or `null` for an unknown one. */
export function demoHelmHistory(ref: ReleaseRef, shiftMs: number): RevisionRow[] | null {
  const rel = find(ref);
  if (rel === undefined) return null;
  const latestAgo = UPDATED_AGO[key(rel)] ?? D;
  const rows: RevisionRow[] = [];
  for (let n = rel.revision, i = 0; n >= 1 && i < 4; n -= 1, i += 1) {
    const latest = i === 0;
    rows.push({
      revision: n,
      status: latest ? rel.status : "superseded",
      chart: chartAt(rel.chart, i),
      appVersion: rel.appVersion,
      updated: stamp(latestAgo + i * 7 * D, shiftMs),
      description: n === 1 ? "Install complete" : latest && rel.status === "failed" ? "Upgrade failed: timed out waiting for the condition" : "Upgrade complete",
    });
  }
  return rows;
}

/** Compact MASKED values JSON (`null` for an unknown release). */
export function demoHelmValues(ref: ReleaseRef): string | null {
  return find(ref) === undefined ? null : HELM_VALUES_COMPACT;
}

/** Masked manifest of a demo release (the Secret document never carries a value). */
export function demoHelmManifest(ref: ReleaseRef): MaskedManifest | null {
  const rel = find(ref);
  if (rel === undefined) return null;
  const n = rel.name;
  const ns = rel.namespace;
  const text = [
    `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${n}\n  namespace: ${ns}\nspec:\n  replicas: 3\n  selector:\n    matchLabels:\n      app: ${n}`,
    `apiVersion: v1\nkind: Service\nmetadata:\n  name: ${n}\n  namespace: ${ns}\nspec:\n  selector:\n    app: ${n}\n  ports:\n    - port: 8080`,
    `apiVersion: v1\nkind: Secret\nmetadata:\n  name: ${n}-credentials\n  namespace: ${ns}\ndata:\n  password: <masked>`,
  ].join("\n---\n");
  return { text, docs: 3, maskedDocs: 1, unparsedDocs: 0 };
}

type Pending = { plan: HelmPlanView_Serialize };
/** Single-use demo tickets (module scope; Helm only). */
const TICKETS = new Map<string, Pending>();
let seq = 0;

/** Plan a rollback / uninstall of a demo release; unknown ⇒ `releaseNotFound`. */
export function demoHelmPrepare(clusterId: string, request: HelmMutationRequest, shiftMs: number): HelmPrepareResult_Serialize {
  const rel = find(request.release);
  if (rel === undefined) return { state: "unavailable", reason: "releaseNotFound", hint: "no such release in the demo" };
  const target = request.action === "rollback" ? (request.revision ?? null) : null;
  const row = target === null ? undefined : demoHelmHistory(request.release, shiftMs)?.find((h) => h.revision === target);
  if (request.action === "rollback" && row === undefined) {
    return { state: "unavailable", reason: "failed", hint: "revision not found in the release history" };
  }
  seq += 1;
  const confirmId = `demo-helm-${seq}`;
  const plan: HelmPlanView_Serialize = {
    confirmId,
    action: request.action,
    release: { namespace: rel.namespace, name: rel.name },
    context: clusterId,
    risk: request.action === "uninstall" ? "destructive" : "mutating",
    toRevision: target,
    toChart: row?.chart ?? null,
    toStatus: row?.status ?? null,
    typedNameRequired: request.action === "uninstall",
    summary: { total: 3, byKind: [["Deployment", 1], ["Secret", 1], ["Service", 1]], outsideNamespace: 0, clusterScoped: 0, rbac: false, uninspected: 0 },
  };
  TICKETS.set(confirmId, { plan });
  return { state: "ready", plan };
}

/** Run what a demo ticket holds (single-use; nothing changes in the demo data). */
export function demoHelmExecute(confirmId: string, typedName: string | null): HelmExecuteResult {
  const pending = TICKETS.get(confirmId);
  if (pending === undefined) return { state: "failed", reason: "failed", hint: "confirm ticket not found or already used" };
  if (pending.plan.typedNameRequired && typedName !== pending.plan.release.name) {
    return { state: "failed", reason: "failed", hint: "the typed name does not match the release" };
  }
  TICKETS.delete(confirmId);
  return { state: "succeeded" };
}
