/**
 * CS-47 47-2 (implementer-owned) — workload overview inside ObjectInspector (design.md §5, §8):
 * (a) Deployment 1/3 + ProgressDeadlineExceeded → badge Degraded, banner, owned pods, no sibling-prefix pod,
 * (b) one Pods call per identity and refresh tick; a failing Pods call leaves Conditions rendered,
 * (c) StatefulSet claims, (d) Job Failed → err chip, (e) CronJob next run / Suspended / unsupported zone,
 * (f) a Pod inspector issues no workload call, (g) retarget never shows the first workload's pods.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Activity } from "../../../lib/shell/activity";
import type { ObjectView, ResourceEvents_Serialize } from "../../../lib/bindings";

const listResourceTable = vi.fn();
vi.mock("../../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../../lib/api")>()),
  listResourceTable: (...a: unknown[]) => listResourceTable(...a),
}));

import ObjectInspector from "../ObjectInspector";

const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
const NOW = "2026-11-26T10:00:00Z";

type Args = { resource: string; labelSelector: string | null };
type Page = { columns: { name: string; type: string }[]; rows: { name: string; namespace: string; createdAt: string; cells: (string | null)[] }[] };

const cols = (names: string[]) => names.map((name) => ({ name, type: "string" }));

const podPage = (names: string[]): Page => ({
  columns: cols(["Name", "Ready", "Status", "Restarts", "Age", "Node"]),
  rows: names.map((n) => ({ name: n, namespace: "shop", createdAt: NOW, cells: [n, "0/1", "Running", "0", "1h", "node-1"] })),
});

function pageFor(args: Args, pods: string[]): Page {
  if (args.resource === "pods") return podPage(pods);
  if (args.resource === "persistentvolumeclaims") {
    return { columns: cols(["Name", "Status"]), rows: [{ name: "data-db-0", namespace: "shop", createdAt: NOW, cells: ["data-db-0", "Bound"] }] };
  }
  return { columns: cols(["Object", "Reason"]), rows: [] };
}

const fullPage = (p: Page) => ({
  clusterId: "c1",
  gvr: "",
  namespaced: true,
  namespace: "shop",
  columns: p.columns,
  rows: p.rows.map((r) => ({ uid: r.name, resourceVersion: null, ...r })),
  continueToken: null,
  resourceVersion: null,
  remainingItemCount: null,
  truncatedRows: false,
  truncatedColumns: false,
});

const activity = (target: string): Activity => ({
  id: "a-1",
  kind: "inspector",
  clusterId: "c1",
  namespace: "shop",
  target,
  zone: "right",
  pinned: false,
  sessionId: null,
});

const DEPLOY = {
  apiVersion: "apps/v1",
  kind: "Deployment",
  metadata: { name: "web", namespace: "shop" },
  spec: { replicas: 3, selector: { matchLabels: { app: "web" } } },
  status: {
    readyReplicas: 1,
    replicas: 3,
    updatedReplicas: 3,
    conditions: [
      { type: "Available", status: "False", reason: "MinimumReplicasUnavailable", lastTransitionTime: NOW },
      { type: "Progressing", status: "False", reason: "ProgressDeadlineExceeded", lastTransitionTime: NOW },
    ],
  },
};
const STS = {
  apiVersion: "apps/v1",
  kind: "StatefulSet",
  metadata: { name: "db", namespace: "shop" },
  spec: { replicas: 1, selector: { matchLabels: { app: "db" } }, volumeClaimTemplates: [{ metadata: { name: "data" } }] },
  status: { readyReplicas: 1, replicas: 1 },
};
const JOB = {
  apiVersion: "batch/v1",
  kind: "Job",
  metadata: { name: "mig", namespace: "shop" },
  spec: { completions: 1, selector: { matchLabels: { "job-name": "mig" } } },
  status: { failed: 1, conditions: [{ type: "Failed", status: "True", reason: "BackoffLimitExceeded", lastTransitionTime: NOW }] },
};
const cron = (spec: Record<string, unknown>) => ({
  apiVersion: "batch/v1",
  kind: "CronJob",
  metadata: { name: "nightly", namespace: "shop" },
  spec,
  status: {},
});
const POD = { apiVersion: "v1", kind: "Pod", metadata: { name: "web-1", namespace: "shop" }, spec: {}, status: {} };

function view(doc: unknown): ObjectView {
  return { json: JSON.stringify(doc), kind: "x", apiVersion: "v1", masked: false, truncated: false };
}

type Opts = { doc: unknown; target: string; pods?: string[]; failPods?: boolean; onOpenLogs?: (p: unknown) => void };

function tree(o: Opts) {
  listResourceTable.mockImplementation(async (args: Args) => {
    if (args.resource === "pods" && o.failPods === true) throw { kind: "forbidden", message: "nope" };
    return fullPage(pageFor(args, o.pods ?? []));
  });
  return (
    <ObjectInspector
      activity={activity(o.target)}
      loadManifest={vi.fn()}
      loadObject={vi.fn(async () => view(o.doc)) as never}
      loadEvents={vi.fn(async () => noEvents) as never}
      onShowResource={vi.fn()}
      onOpenLogs={o.onOpenLogs as never}
      onClose={vi.fn()}
    />
  );
}

const callsFor = (resource: string) => listResourceTable.mock.calls.filter((c) => (c[0] as Args).resource === resource);

beforeEach(() => {
  listResourceTable.mockReset();
});

describe("WorkloadOverview (47-2)", () => {
  it("(a) Deployment 1/3 + ProgressDeadlineExceeded: Degraded badge, banner, owned pods only", async () => {
    render(tree({ doc: DEPLOY, target: "obj/apps/v1/deployments@web", pods: ["web-7d9f6c5b8-abcde", "web-api-7d9f6c5b8-zzzzz"] }));
    const badge = await screen.findByTestId("object-inspector-badge");
    expect(badge.textContent).toContain("Degraded");
    expect(badge.getAttribute("data-tone")).toBe("warn");
    expect((await screen.findByTestId("workload-banner")).textContent).toContain("ProgressDeadlineExceeded");
    expect(await screen.findByText("web-7d9f6c5b8-abcde")).toBeTruthy();
    expect(screen.queryByText("web-api-7d9f6c5b8-zzzzz")).toBeNull();
  });

  it("(a2) Logs icon per pod row when onOpenLogs is given, with an accessible name", async () => {
    const onOpenLogs = vi.fn();
    render(tree({ doc: DEPLOY, target: "obj/apps/v1/deployments@web", pods: ["web-7d9f6c5b8-abcde"], onOpenLogs }));
    const btn = await screen.findByRole("button", { name: "Logs for web-7d9f6c5b8-abcde" });
    fireEvent.click(btn);
    expect(onOpenLogs).toHaveBeenCalledWith({ namespace: "shop", name: "web-7d9f6c5b8-abcde" });
  });

  it("(b) one Pods call per identity; a failing Pods call leaves Conditions rendered", async () => {
    render(tree({ doc: DEPLOY, target: "obj/apps/v1/deployments@web", failPods: true }));
    expect(await screen.findByText(/Can't list Pods/)).toBeTruthy();
    const cond = await screen.findByTestId("workload-conditions");
    expect(within(cond).getByText("ProgressDeadlineExceeded")).toBeTruthy();
    expect(cond.textContent).not.toContain("Progressing=False");
    expect(callsFor("pods")).toHaveLength(1);
  });

  it("(c) StatefulSet shows PVC names and statuses", async () => {
    render(tree({ doc: STS, target: "obj/apps/v1/statefulsets@db", pods: ["db-0"] }));
    expect(await screen.findByText("data-db-0")).toBeTruthy();
    expect(await screen.findByText("Bound")).toBeTruthy();
  });

  it("(d) Job Failed condition renders an err chip, not Failed=True", async () => {
    render(tree({ doc: JOB, target: "obj/batch/v1/jobs@mig" }));
    const badge = await screen.findByTestId("object-inspector-badge");
    expect(badge.textContent).toContain("Failed");
    expect(badge.getAttribute("data-tone")).toBe("err");
    expect(within(screen.getByTestId("workload-overview")).queryByText("Failed=True")).toBeNull();
  });

  it("(e) CronJob shows next run, Suspended and unsupported-timezone states", async () => {
    const a = render(tree({ doc: cron({ schedule: "0 0 * * *" }), target: "obj/batch/v1/cronjobs@nightly" }));
    expect((await screen.findByTestId("workload-next-run")).textContent).toMatch(/UTC/);
    a.unmount();
    const b = render(tree({ doc: cron({ schedule: "0 0 * * *", suspend: true }), target: "obj/batch/v1/cronjobs@nightly" }));
    expect(await screen.findByText(/Suspended — no next run/)).toBeTruthy();
    b.unmount();
    render(tree({ doc: cron({ schedule: "0 0 * * *", timeZone: "Europe/Paris" }), target: "obj/batch/v1/cronjobs@nightly" }));
    expect(await screen.findByText(/not computed for timeZone Europe\/Paris/)).toBeTruthy();
  });

  it("(f) a Pod inspector issues no workload call and shows no workload badge", async () => {
    render(tree({ doc: POD, target: "obj/v1/pods@web-1" }));
    await waitFor(() => expect(screen.getByTestId("object-inspector")).toBeTruthy());
    await new Promise((r) => setTimeout(r, 30));
    expect(listResourceTable).not.toHaveBeenCalled();
    expect(screen.queryByTestId("object-inspector-badge")).toBeNull();
  });

  it("(g) retarget between two workloads never shows the first one's pods", async () => {
    const { rerender } = render(tree({ doc: DEPLOY, target: "obj/apps/v1/deployments@web", pods: ["web-7d9f6c5b8-abcde"] }));
    expect(await screen.findByText("web-7d9f6c5b8-abcde")).toBeTruthy();
    rerender(tree({ doc: { ...DEPLOY, metadata: { name: "api", namespace: "shop" } }, target: "obj/apps/v1/deployments@api", pods: [] }));
    await waitFor(() => expect(screen.queryByText("web-7d9f6c5b8-abcde")).toBeNull());
  });
});
