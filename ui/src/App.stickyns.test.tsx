/**
 * CS-27 acceptance (R-27-a) — the window keeps its namespace when the user
 * switches resource type in the sidebar. Mocks mirror App.goto.test.tsx.
 * openspec/changes/cs-27-ns-sticky-breadcrumb/design.md.
 *
 * `watchPods` is a controllable fake (as in App.palette.test.tsx);
 * `listResourceTable` wraps the mock-mode adapter, records calls and serves
 * `v1/namespaces` and a Secret page whose cells must never surface.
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
const tableCalls = () => fake.tableCalls as ListTableArgs[];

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
const paletteInput = () => screen.getByTestId("palette-input") as HTMLInputElement;
// BUG-1 assertions read the namespace / kind crumbs by test id so they do not depend on the BUG-2 cluster crumb.
const nsCrumb = () => screen.getByTestId("breadcrumb-namespace").textContent;
const kindCrumb = () => screen.getByTestId("breadcrumb-kind").textContent;
const crumbs = () => within(screen.getByTestId("breadcrumb")).getAllByRole("button").map((b) => b.textContent);
/** Click a sidebar item; expands its group first when it is collapsed (the sidebar may keep one group open). */
const nav = (id: string, group = "workloads") => {
  if (screen.queryByTestId(`nav-item-${id}`) === null) fireEvent.click(screen.getByTestId(`nav-group-${group}`));
  fireEvent.click(screen.getByTestId(`nav-item-${id}`));
};

beforeEach(() => {
  fake.subs.length = 0;
  fake.tableCalls.length = 0;
});

/** Deployments in `ns` ("*" = all namespaces) via the breadcrumb namespace level. */
async function deploymentsIn(ns: string) {
  nav("apps/v1/deployments");
  await waitFor(() => expect(selectedTitle()).toContain("Resources · apps/v1/deployments"));
  fireEvent.click(screen.getByTestId("breadcrumb-namespace"));
  await within(screen.getByTestId("command-palette")).findByText("kube-system");
  fireEvent.change(paletteInput(), { target: { value: `:ns ${ns}` } });
  fireEvent.keyDown(paletteInput(), { key: "Enter" });
  await waitFor(() => expect(nsCrumb()).toBe(ns === "*" ? "all namespaces" : ns));
  expect(kindCrumb()).toBe("deployments");
  // CS-43: choosing retargets the preview tab in place, so a later sidebar click on a
  // cluster-scoped kind would replace it (R-26-5 rule 3) and drop the sticky namespace.
  // Pin the tab (as a user keeping the scope would) so the CS-27 invariant is still exercised.
  const tab = within(zone("main")).getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true") as HTMLElement;
  const wrap = tab.parentElement as HTMLElement;
  fireEvent.click(within(wrap).getByTestId("tab-menu-button"));
  fireEvent.click(within(screen.getByTestId("tab-menu")).getByRole("menuitem", { name: /^Pin$/ }));
}

const listedIn = (resource: string, namespace: string) =>
  tableCalls().some((a) => a.resource === resource && a.namespace === namespace);

describe("App — sticky namespace across resource types (CS-27, BUG-1)", () => {
  it("Deployments in kube-system -> click StatefulSets: StatefulSets opens in kube-system, not the default", async () => {
    render(<App />);
    await connectTo("prod-eu-west"); // default namespace: checkout
    await deploymentsIn("kube-system");
    nav("apps/v1/statefulsets");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · apps/v1/statefulsets"));
    await waitFor(() => expect(nsCrumb()).toBe("kube-system"));
    expect(kindCrumb()).toBe("statefulsets");
    await waitFor(() => expect(listedIn("statefulsets", "kube-system")).toBe(true));
    expect(listedIn("statefulsets", "checkout")).toBe(false);
  });

  it("Deployments in kube-system -> Pods -> Nodes -> Deployments: still kube-system", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await deploymentsIn("kube-system");
    // IA-27-1-a: deploymentsIn() opens checkout then kube-system (two tabs by CS-16b dedupe);
    // the invariant is that returning to Deployments reuses a tab instead of adding one.
    const deploymentTabs = () =>
      within(zone("main")).getAllByRole("tab").filter((t) => t.textContent?.includes("deployments")).length;
    const deploymentTabsBefore = deploymentTabs();
    nav("pods");
    await waitFor(() => expect(selectedTitle()).toContain("Pods"));
    await waitFor(() => expect(last().args.namespace).toBe("kube-system"));
    nav("v1/nodes", "cluster");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · v1/nodes"));
    // IA-26-merge-a: CS-26-4 sidebar clicks open in the preview tab and may REPLACE an unpinned deployments tab
    // on the way (R-26-5 rule 3), so the baseline is re-read right before returning.
    const deploymentTabsBeforeReturn = deploymentTabs();
    nav("apps/v1/deployments");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · apps/v1/deployments"));
    await waitFor(() => expect(nsCrumb()).toBe("kube-system"));
    expect(kindCrumb()).toBe("deployments");
    // CS-43: the retargeted Deployments tab is pinned by deploymentsIn(); a sidebar click opens
    // ONE preview tab beside a pinned tab (CS-26-4): exactly one tab is added (measured 1 -> 1 -> 2), never more.
    expect(deploymentTabs()).toBe(deploymentTabsBeforeReturn + 1);
    expect(deploymentTabs()).toBe(deploymentTabsBefore + 1);
  });

  it("all namespaces is preserved too", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await deploymentsIn("*");
    nav("apps/v1/statefulsets");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · apps/v1/statefulsets"));
    await waitFor(() => expect(nsCrumb()).toBe("all namespaces"));
    expect(kindCrumb()).toBe("statefulsets");
    expect(listedIn("statefulsets", "checkout")).toBe(false);
  });

  it("a cluster-scoped tab does not reset it: Nodes -> StatefulSets keeps kube-system", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await deploymentsIn("kube-system");
    nav("v1/nodes", "cluster");
    await waitFor(() => expect(selectedTitle()).toContain("Resources · v1/nodes"));
    nav("apps/v1/statefulsets");
    await waitFor(() => expect(nsCrumb()).toBe("kube-system"));
    expect(kindCrumb()).toBe("statefulsets");
  });

  it("with nothing namespaced opened yet the context's default namespace is still used", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    nav("apps/v1/statefulsets");
    await waitFor(() => expect(nsCrumb()).toBe("checkout"));
    expect(kindCrumb()).toBe("statefulsets");
  });
});

describe("App — cluster shown once in the titlebar (CS-27, BUG-2)", () => {
  it("the cluster name appears only in the banner; the breadcrumb starts at the namespace", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(screen.queryByTestId("breadcrumb-cluster")).toBeNull();
    expect(crumbs()[0]).toBe("checkout");
    expect(within(screen.getByTestId("titlebar")).getAllByText("prod-eu-west", { ignore: "option, script, style" })).toHaveLength(1); // IA-27-1-b: ContextPicker <option> is not visible text
    expect(screen.getByRole("button", { name: "Change cluster: prod-eu-west" }).getAttribute("data-testid")).toBe("cluster-banner");
  });

  it("an unbound window renders no banner; 'No cluster' is the titlebar pill text, not a button", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    expect(screen.queryByTestId("cluster-banner")).toBeNull();
    expect(screen.getByTestId("banner-pill").textContent).toBe("No cluster");
    expect(screen.queryByRole("button", { name: /Change cluster/ })).toBeNull();
  });
});
