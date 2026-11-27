/**
 * CS-35 S5a (35-5a) acceptance: a generic list refreshes itself every 10 s (rows stay visible,
 * no skeleton) and shows a stale banner when a refresh fails; the banner clears on recovery.
 * Fake timers; `listTable` is an injected fake. RED until 35-5a (today a table never polls).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import ResourceTable, { type DiscoverFn, type ListTableFn } from "./ResourceTable";
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_DISCOVERY } from "../lib/discovery/fixtures";
import type { Activity } from "../lib/shell/activity";

const NOW = Date.parse("2026-11-13T12:00:00Z");
const POLL_MS = 10_000;

const activity: Activity = {
  id: "a-1",
  kind: "resources",
  clusterId: "c1",
  namespace: "default",
  target: "apps/v1/deployments",
  zone: "main",
  pinned: false,
  sessionId: null,
};

const col = (name: string): TableColumn => ({ name, type: "string", format: "", priority: 0, description: name });
const rows = (names: string[]): TableRow[] =>
  names.map((n) => ({
    uid: `uid-${n}`,
    name: n,
    namespace: "default",
    resourceVersion: "1",
    createdAt: "2026-11-13T09:00:00Z",
    cells: [n, "1/1"],
  }));

function page(args: ListTableArgs, names: string[]): ResourceTablePage {
  return {
    clusterId: args.clusterId,
    gvr: "apps/v1/deployments",
    namespaced: true,
    namespace: args.namespace,
    columns: [col("Name"), col("Ready")],
    rows: rows(names),
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
  };
}

const discover: DiscoverFn = async () => structuredClone(MOCK_DISCOVERY) as ClusterDiscovery;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const settle = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

function mount(list: ListTableFn) {
  return render(
    <ResourceTable activity={activity} listTable={list} discover={discover} viewportHeight={600} now={() => NOW} />,
  );
}

describe("ResourceTable — poll refresh and stale banner (35-5a)", () => {
  it("refreshes every 10 s with the same first-page args; rows stay, no skeleton", async () => {
    let n = 0;
    const list = vi.fn<ListTableFn>(async (args) => page(args, n++ === 0 ? ["web"] : ["web", "api"]));
    mount(list);
    await settle();
    expect(list).toHaveBeenCalledTimes(1);
    expect(screen.getByText("web")).toBeTruthy();
    await settle(POLL_MS - 1);
    expect(list).toHaveBeenCalledTimes(1);
    await settle(1);
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[1][0]).toEqual(list.mock.calls[0][0]);
    expect(screen.queryByTestId("resource-loading")).toBeNull();
    expect(screen.getByText("api")).toBeTruthy();
    expect(screen.getByText("web")).toBeTruthy();
  });

  it("no stale banner while refreshes succeed", async () => {
    const list = vi.fn<ListTableFn>(async (args) => page(args, ["web"]));
    mount(list);
    await settle(POLL_MS * 2);
    expect(list.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByTestId("list-stale")).toBeNull();
  });

  it("a failed refresh keeps the rows and shows a stale banner with the last good time", async () => {
    let fail = false;
    const list = vi.fn<ListTableFn>(async (args) => {
      if (fail) throw { kind: "other", message: "connection reset" };
      return page(args, ["web"]);
    });
    mount(list);
    await settle();
    fail = true;
    await settle(POLL_MS);
    const banner = screen.getByTestId("list-stale");
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.textContent).toMatch(/stale/i);
    expect(banner.textContent).toMatch(/last updated/i);
    expect(screen.getByText("web")).toBeTruthy();
    expect(screen.queryByTestId("resource-error")).toBeNull();
  });

  it("keeps polling while stale and clears the banner on the first success", async () => {
    let fail = false;
    const list = vi.fn<ListTableFn>(async (args) => {
      if (fail) throw { kind: "other", message: "down" };
      return page(args, ["web"]);
    });
    mount(list);
    await settle();
    fail = true;
    await settle(POLL_MS);
    expect(screen.getByTestId("list-stale")).toBeTruthy();
    const callsWhileStale = list.mock.calls.length;
    await settle(POLL_MS);
    expect(list.mock.calls.length).toBeGreaterThan(callsWhileStale);
    fail = false;
    await settle(POLL_MS);
    expect(screen.queryByTestId("list-stale")).toBeNull();
    expect(screen.getByText("web")).toBeTruthy();
  });

  it("stops polling on unmount", async () => {
    const list = vi.fn<ListTableFn>(async (args) => page(args, ["web"]));
    const view = mount(list);
    await settle(POLL_MS);
    expect(list).toHaveBeenCalledTimes(2); // polling is active before the unmount
    view.unmount();
    const calls = list.mock.calls.length;
    await settle(POLL_MS * 3);
    expect(list.mock.calls.length).toBe(calls);
  });
});
