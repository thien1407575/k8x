/**
 * CS-53 (53-2, task 2.4) — the Helm view is a main-zone TAB (design §1a/§1c/§5).
 * Implementer-owned. Opening Helm keeps the Pods tab; re-opening for the same
 * scope activates the same tab; selecting a release retargets it in place;
 * "Show all namespaces" re-scopes the tab; the release commands refuse without
 * a selection; closing the Helm tab returns to Pods.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";
import { EXEC_OK, HISTORY_OK, MANIFEST_OK, PLAN_ROLLBACK, REL_WEB, VALUES_OK } from "./lib/helm/fixtures";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
const fake = vi.hoisted(() => ({ subs: [] as unknown[] }));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
  };
});

const helmFake = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("./lib/helm/helm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/helm/helm")>();
  return {
    ...actual,
    defaultHelmApi: {
      list: (...a: unknown[]) => helmFake.list(...a),
      history: async () => HISTORY_OK,
      values: async () => VALUES_OK,
      manifest: async () => MANIFEST_OK,
      prepare: async () => PLAN_ROLLBACK,
      execute: async () => EXEC_OK,
    },
  };
});

const subs = () => fake.subs as Sub[];
const POD = MOCK_PODS[1];
const OTHER = MOCK_PODS[2];
const FOREIGN = { ...REL_WEB, name: "api", namespace: "other" };

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map((r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r })),
    { op: "resyncDone" },
  ];
  sub.seq += 1;
  act(() =>
    sub.onBatch({
      clusterId: sub.args.clusterId,
      subscriptionId: sub.id,
      gvr: "v1/pods",
      seq: sub.seq,
      deltas,
      status: { state: "live" },
    }),
  );
}

const tabsIn = () => {
  const strip = within(screen.getByTestId("zone-main")).queryByTestId("tabstrip-main");
  return strip === null ? [] : within(strip).queryAllByRole("tab");
};
const selectedTab = () => tabsIn().find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? "";
const helmTabs = () => tabsIn().filter((t) => /helm/i.test(t.textContent ?? ""));
const crumbs = () => screen.getByTestId("breadcrumb").textContent ?? "";

async function connect() {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(subs()[subs().length - 1], [POD, OTHER]);
  await screen.findByText(POD.name);
  await screen.findByTestId("nav-helm");
}

beforeEach(() => {
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  helmFake.list.mockReset();
  helmFake.list.mockImplementation(async (_c: string, ns: string | null) => ({
    state: "available",
    releases: ns === null ? [REL_WEB, FOREIGN] : [{ ...REL_WEB, namespace: ns }],
  }));
});

describe("App — Helm as a tab (CS-53)", () => {
  it("opening Helm keeps the Pods tab; reopening activates the same tab", async () => {
    render(<App />);
    await connect();
    const before = tabsIn().length;
    fireEvent.click(screen.getByTestId("nav-helm"));
    await screen.findByTestId("helm-panel");
    expect(tabsIn()).toHaveLength(before + 1);
    expect(helmTabs()).toHaveLength(1);
    expect(screen.queryByTestId("helm-back")).toBeNull();
    // back to the Pods tab, then Helm again: same tab, no duplicate
    const pods = tabsIn().find((t) => !/helm/i.test(t.textContent ?? "")) as HTMLElement;
    fireEvent.click(pods);
    await waitFor(() => expect(screen.queryByTestId("helm-panel")).toBeNull());
    fireEvent.click(screen.getByTestId("nav-helm"));
    await screen.findByTestId("helm-panel");
    expect(tabsIn()).toHaveLength(before + 1);
  });

  it("selecting a release retargets the tab (count unchanged) and the breadcrumb shows it", async () => {
    render(<App />);
    await connect();
    fireEvent.click(screen.getByTestId("nav-helm"));
    const target = await screen.findByTestId(/^helm-release-row-/);
    const count = tabsIn().length;
    fireEvent.click(target);
    await screen.findByTestId("helm-inspector");
    expect(tabsIn()).toHaveLength(count);
    expect(crumbs()).toContain(REL_WEB.name);
  });

  it("'Show all namespaces' re-scopes the tab; narrowing with a foreign release selected clears the target", async () => {
    render(<App />);
    await connect();
    fireEvent.click(screen.getByTestId("nav-helm"));
    await screen.findByTestId("helm-panel");
    const allNs = await screen.findByTestId("helm-all-ns");
    if (!(allNs as HTMLInputElement).checked) fireEvent.click(allNs);
    await waitFor(() => expect((screen.getByTestId("helm-all-ns") as HTMLInputElement).checked).toBe(true));
    expect(selectedTab().toLowerCase()).toContain("all namespaces");
    expect(crumbs().toLowerCase()).toContain("all namespaces");
    fireEvent.click(await screen.findByTestId("helm-release-row-other/api"));
    await screen.findByTestId("helm-inspector");
    // narrow: the foreign release cannot live in a single-namespace scope → target cleared
    fireEvent.click(screen.getByTestId("helm-all-ns"));
    await waitFor(() => expect((screen.getByTestId("helm-all-ns") as HTMLInputElement).checked).toBe(false));
    expect(screen.queryByTestId("helm-inspector")).toBeNull();
  });

  it("rollback / uninstall without a selected release open the list and refuse", async () => {
    render(<App />);
    await connect();
    for (const q of ["Rollback Helm Release", "Uninstall Helm Release"]) {
      fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
      const input = (await screen.findByTestId("palette-input")) as HTMLInputElement;
      fireEvent.change(input, { target: { value: `>${q}` } });
      fireEvent.keyDown(input, { key: "Enter" });
      await screen.findByTestId("helm-panel");
      expect(helmTabs()).toHaveLength(1);
      expect(screen.queryByTestId("helm-inspector")).toBeNull();
    }
  });

  it("closing the Helm tab returns to Pods", async () => {
    render(<App />);
    await connect();
    fireEvent.click(screen.getByTestId("nav-helm"));
    await screen.findByTestId("helm-panel");
    const tab = helmTabs()[0];
    fireEvent.click(within(tab.parentElement as HTMLElement).getByTestId("tab-close"));
    await waitFor(() => expect(screen.queryByTestId("helm-panel")).toBeNull());
    expect(screen.getByText(POD.name)).toBeTruthy();
  });
});
