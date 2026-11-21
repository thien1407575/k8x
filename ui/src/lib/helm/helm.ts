/**
 * CS-33 slice 33-3a — pure Helm helpers + the injectable `HelmApi` (design §4,
 * ui-ux.md §4). Everything coming from helm / the cluster is untrusted text:
 * these helpers only classify or order it, components render it as text.
 */
import {
  helmMutationExecute,
  helmMutationPrepare,
  helmReleaseHistory,
  helmReleaseManifest,
  helmReleaseValues,
  helmReleasesList,
  type HelmExecuteResult,
  type HelmHistoryResult,
  type HelmManifestResult,
  type HelmMutationRequest,
  type HelmPrepareResult,
  type HelmReleasesResult,
  type HelmUnavailableReason,
  type HelmValuesResult,
  type ReleaseRef,
} from "../api";
import type { ReleaseSummary } from "../bindings";

/** Backend caps (k8x-helm): rows past these are silently truncated upstream. */
export const RELEASES_CAP = 500;
export const HISTORY_CAP = 256;

export type StatusTone = "ok" | "warn" | "bad" | "unknown";

/** Helm release status → tone. The component adds the text label + shape. */
export function statusTone(status: string): StatusTone {
  switch (status) {
    case "deployed":
      return "ok";
    case "failed":
      return "bad";
    case "pending-install":
    case "pending-upgrade":
    case "pending-rollback":
    case "uninstalling":
      return "warn";
    default:
      return "unknown";
  }
}

const REASON_TITLES: Record<HelmUnavailableReason, string> = {
  notInstalled: "Helm is not installed",
  unsupportedVersion: "Helm version is not supported",
  clusterUnreachable: "Cluster is unreachable",
  forbidden: "Not allowed by the cluster",
  releaseNotFound: "Release not found",
  timeout: "Helm timed out",
  tooLarge: "Output is too large",
  invalidOutput: "Helm returned unreadable output",
  cancelled: "Helm call was cancelled",
  failed: "Helm call failed",
  busy: "Helm is busy, try again shortly",
};

/** Fixed, markup-free title per reason (the hint text comes from the backend). */
export function reasonTitle(reason: HelmUnavailableReason): string {
  return REASON_TITLES[reason];
}

export type SortKey = "name" | "namespace" | "chart" | "appVersion" | "status" | "revision" | "updated";

/** Stable, non-mutating sort; `revision` is numeric, the rest compare as text. */
export function sortReleases(
  rows: readonly ReleaseSummary[],
  key: SortKey,
  dir: "asc" | "desc",
): ReleaseSummary[] {
  const sign = dir === "asc" ? 1 : -1;
  const indexed = rows.map((row, i) => ({ row, i }));
  indexed.sort((a, b) => {
    let c: number;
    if (key === "revision") c = a.row.revision - b.row.revision;
    else {
      const x = a.row[key];
      const y = b.row[key];
      c = x < y ? -1 : x > y ? 1 : 0;
    }
    return c !== 0 ? c * sign : a.i - b.i;
  });
  return indexed.map((e) => e.row);
}

export interface HelmApi {
  list(clusterId: string, namespace: string | null): Promise<HelmReleasesResult>;
  history(clusterId: string, release: ReleaseRef): Promise<HelmHistoryResult>;
  values(clusterId: string, release: ReleaseRef, revision: number | null): Promise<HelmValuesResult>;
  manifest(clusterId: string, release: ReleaseRef, revision: number | null): Promise<HelmManifestResult>;
  prepare(clusterId: string, request: HelmMutationRequest): Promise<HelmPrepareResult>;
  execute(clusterId: string, confirmId: string, typedName: string | null): Promise<HelmExecuteResult>;
}

/** Thin wrappers over the `api.ts` helm functions. Values are always `structure`. */
export const defaultHelmApi: HelmApi = {
  list: (clusterId, namespace) => helmReleasesList(clusterId, namespace),
  history: (clusterId, release) => helmReleaseHistory(clusterId, release),
  values: (clusterId, release, revision) => helmReleaseValues(clusterId, release, revision, false, "structure"),
  manifest: (clusterId, release, revision) => helmReleaseManifest(clusterId, release, revision),
  prepare: (clusterId, request) => helmMutationPrepare(clusterId, request),
  execute: (clusterId, confirmId, typedName) => helmMutationExecute(clusterId, confirmId, typedName),
};
