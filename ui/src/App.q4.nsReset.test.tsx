/**
 * cs-ui-q4 q4-2 [red] — defect 3 regression: visiting a cluster-scoped list (Nodes, Namespaces)
 * must not reset the window's namespace scope from All to the context default.
 * Cause (design.md section 3): a sidebar click opens a PREVIEW tab; a cluster-scoped kind
 * replaces the unpinned namespaced preview tab in place (R-26-5 rule 3), the tab leaves `recency`,
 * `stickyNamespace` returns null and App falls back to `defaultNamespace`.
 * Unlike `App.stickyns.test.tsx` this test does NOT pin the tab (that test pins it to dodge the bug).
 * Mocks mirror App.stickyns.test.tsx (fixture default namespace is `checkout`, not `default`).
 * Planner-owned, READ-ONLY for implementers.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { ListTableArgs, PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; unwatched: boolean; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  tableCalls: [] as unknown[],
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  const page = (args: ListTableArgs, gvr: string, rows: unknown[], columns: unknown[] = []) => ({
    clusterId: args.clusterId,
    gvr,
    namespaced: gvr !== "v1/namespaces",
    namespace: gvr === "v1/namespaces" || args.allNamespaces ? null : args.namespace,
    columns,
    rows,
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
  });
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, unwatched: false, seq: 0 };
      fake.subs.push(sub);
      return {
        subscriptionId: sub.id,
        unwatch: async () => {
          sub.unwatched = true;
        },
      };
    },
    listResourceTable: async (args: ListTableArgs) => {
      fake.tableCalls.push(args);
      if (args.resource === "namespaces") {
        const row = (name: string) => ({ uid: `ns-${name}`, name, namespace: null, resourceVersion: "1", createdAt: null, cells: [name] });
        return page(args, "v1/namespaces", ["checkout", "default", "kube-system"].map(row));
      }
      if (args.resource === "secrets") {
        return page(
          args,
          "v1/secrets",
          [{ uid: "s-1", name: "db-creds", namespace: "checkout", resourceVersion: "1", createdAt: null, cells: ["db-creds", "s3cr3t-STATUS", "c2VjcmV0"] }],
          [
            { name: "Name", type: "string", format: "name", priority: 0, description: "" },
            { name: "Status", type: "string", format: "", priority: 0, description: "" },
            { name: "Data", type: "string", format: "", priority: 0, description: "" },
          ],
        );
      }
      return actual.listResourceTable(args);
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];

function upsert(r: PodRow): PodDelta {
  return { op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r };
}
function emit(sub: Sub, deltas: PodDelta[], status: WatchStatus | null = null) {
  sub.seq += 1;
  act(() =>
    sub.onBatch({ clusterId: sub.args.clusterId, subscriptionId: sub.id, gvr: "v1/pods", seq: sub.seq, deltas, status }),
  );
}
function sync(sub: Sub, rows: PodRow[]) {
  emit(sub, [{ op: "resyncStart" }, ...rows.map(upsert), { op: "resyncDone" }], { state: "live" });
}

const POD = MOCK_PODS[1];
const PAY = MOCK_PODS[4]; // payments-6c7d8f9b-xk2l4 · checkout · ContainerCreating

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(last(), [POD, PAY]);
  await within(zone("main")).findByText(POD.name);
}

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const selectedTitle = () =>
  within(zone("main"))
    .queryAllByRole("tab")
    .find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? "";
const nsCrumb = () => screen.getByTestId("breadcrumb-namespace").textContent;
const kindCrumb = () => screen.getByTestId("breadcrumb-kind").textContent;
const scopeTrigger = () => within(screen.getByTestId("titlebar")).getByTestId("ns-scope-trigger");
/** Click a sidebar item; expands its group first when it is collapsed (the sidebar may keep one group open). */
const nav = (id: string, group = "workloads") => {
  if (screen.queryByTestId(`nav-item-${id}`) === null) fireEvent.click(screen.getByTestId(`nav-group-${group}`));
  fireEvent.click(screen.getByTestId(`nav-item-${id}`));
};

beforeEach(() => {
  fake.subs.length = 0;
  fake.tableCalls.length = 0;
});

/** Deployments scoped to All namespaces through the title-bar control; the tab is left UNPINNED on purpose. */
async function deploymentsInAll() {
  nav("apps/v1/deployments");
  await waitFor(() => expect(selectedTitle()).toContain("Resources · apps/v1/deployments"));
  fireEvent.click(scopeTrigger());
  fireEvent.click(await screen.findByTestId("ns-scope-option-all"));
  await waitFor(() => expect(scopeTrigger().textContent).toContain("All namespaces"));
}

describe.each([
  ["Nodes", "v1/nodes"],
  ["Namespaces", "v1/namespaces"],
] as const)("namespace scope survives a visit to %s (defect 3)", (_label, gvr) => {
  it("All namespaces -> cluster-scoped kind -> StatefulSets opens in All namespaces", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await deploymentsInAll();
    nav(gvr, "cluster");
    await waitFor(() => expect(selectedTitle()).toContain(`Resources · ${gvr}`));
    nav("apps/v1/statefulsets");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · apps/v1/statefulsets"));
    expect(nsCrumb()).toBe("all namespaces");
    expect(kindCrumb()).toBe("statefulsets");
    expect(scopeTrigger().textContent).toContain("All namespaces");
  });

  it("a single namespace is kept the same way", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    nav("apps/v1/deployments");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · apps/v1/deployments"));
    fireEvent.click(scopeTrigger());
    fireEvent.click(await screen.findByTestId("ns-scope-option-kube-system"));
    await waitFor(() => expect(scopeTrigger().textContent).toContain("kube-system"));
    nav(gvr, "cluster");
    await waitFor(() => expect(selectedTitle()).toContain(`Resources · ${gvr}`));
    nav("apps/v1/statefulsets");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · apps/v1/statefulsets"));
    expect(nsCrumb()).toBe("kube-system");
  });
});

describe("guard that stays green", () => {
  it("with nothing namespaced opened yet, a cluster-scoped visit still falls back to the context default", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    nav("v1/nodes", "cluster");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · v1/nodes"));
    nav("apps/v1/statefulsets");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · apps/v1/statefulsets"));
    expect(nsCrumb()).toBe("checkout");
  });
});
