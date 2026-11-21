/**
 * CS-33 slice 33-3a acceptance - pure Helm helpers (`lib/helm/helm.ts`).
 * Planner-owned - READ-ONLY for implementers (escalate after 2 CI failures).
 *
 * Contract (design.md section 4, ui-ux.md section 4):
 *   export const RELEASES_CAP = 500; export const HISTORY_CAP = 256;
 *   export type StatusTone = "ok" | "warn" | "bad" | "unknown";
 *   export function statusTone(status: string): StatusTone;
 *   export function reasonTitle(reason: HelmUnavailableReason): string;
 *   export type SortKey = "name" | "namespace" | "chart" | "appVersion" | "status" | "revision" | "updated";
 *   export function sortReleases(rows: readonly ReleaseSummary[], key: SortKey, dir: "asc" | "desc"): ReleaseSummary[];
 *   export interface HelmApi {
 *     list(clusterId: string, namespace: string | null): Promise<HelmReleasesResult>;
 *     history(clusterId: string, release: ReleaseRef): Promise<HelmHistoryResult>;
 *     values(clusterId: string, release: ReleaseRef, revision: number | null): Promise<HelmValuesResult>;
 *     manifest(clusterId: string, release: ReleaseRef, revision: number | null): Promise<HelmManifestResult>;
 *     prepare(clusterId: string, request: HelmMutationRequest): Promise<HelmPrepareResult>;
 *     execute(clusterId: string, confirmId: string, typedName: string | null): Promise<HelmExecuteResult>;
 *   }
 *   export const defaultHelmApi: HelmApi; // thin wrappers over the api.ts helm* functions
 */
import { describe, expect, it } from "vitest";
import { HISTORY_CAP, RELEASES_CAP, defaultHelmApi, reasonTitle, sortReleases, statusTone } from "./helm";
import { ALL_REASONS, REL_PENDING, REL_REDIS, REL_WEB } from "./fixtures";

describe("caps", () => {
  it("match the backend caps", () => {
    expect(RELEASES_CAP).toBe(500);
    expect(HISTORY_CAP).toBe(256);
  });
});

describe("statusTone", () => {
  it("maps helm statuses to a tone (shape + label are added by the component)", () => {
    expect(statusTone("deployed")).toBe("ok");
    expect(statusTone("failed")).toBe("bad");
    expect(statusTone("pending-install")).toBe("warn");
    expect(statusTone("pending-upgrade")).toBe("warn");
    expect(statusTone("pending-rollback")).toBe("warn");
    expect(statusTone("uninstalling")).toBe("warn");
    expect(statusTone("superseded")).toBe("unknown");
    expect(statusTone("uninstalled")).toBe("unknown");
    expect(statusTone("<img src=x onerror=alert(1)>")).toBe("unknown");
    expect(statusTone("")).toBe("unknown");
  });
});

describe("reasonTitle", () => {
  it("has a distinct, non-empty title for every reason incl. busy", () => {
    const titles = ALL_REASONS.map((r) => reasonTitle(r));
    for (const t of titles) expect(t.trim().length).toBeGreaterThan(0);
    expect(new Set(titles).size).toBe(ALL_REASONS.length);
  });

  it("busy is described as a retryable, temporary state", () => {
    expect(reasonTitle("busy")).toMatch(/busy/i);
  });

  it("never echoes markup", () => {
    for (const r of ALL_REASONS) expect(reasonTitle(r)).not.toMatch(/[<>]/);
  });
});

describe("sortReleases", () => {
  const rows = [REL_WEB, REL_REDIS, REL_PENDING];
  it("sorts by name asc/desc without mutating the input", () => {
    const copy = [...rows];
    expect(sortReleases(rows, "name", "asc").map((r) => r.name)).toEqual(["queue", "redis", "web"]);
    expect(sortReleases(rows, "name", "desc").map((r) => r.name)).toEqual(["web", "redis", "queue"]);
    expect(rows).toEqual(copy);
  });

  it("sorts revision numerically, not lexically", () => {
    const r10 = { ...REL_WEB, name: "ten", revision: 10 };
    const r9 = { ...REL_WEB, name: "nine", revision: 9 };
    expect(sortReleases([r10, r9], "revision", "asc").map((r) => r.name)).toEqual(["nine", "ten"]);
  });

  it("is stable for equal keys", () => {
    const a = { ...REL_WEB, name: "a", status: "deployed" };
    const b = { ...REL_WEB, name: "b", status: "deployed" };
    expect(sortReleases([a, b], "status", "asc").map((r) => r.name)).toEqual(["a", "b"]);
  });
});

describe("defaultHelmApi", () => {
  it("exposes the six operations as functions (fixture mode: results are data, never throws)", async () => {
    for (const k of ["list", "history", "values", "manifest", "prepare", "execute"] as const) {
      expect(typeof defaultHelmApi[k]).toBe("function");
    }
    const res = await defaultHelmApi.list("c1", null);
    expect(["available", "unavailable"]).toContain(res.state);
  });
});
