/**
 * cs-45 [red] acceptance — table font: sans for prose, mono only for names and ids
 * (critique §3 "mono và sans trộn lẫn"). Generic server table: only cells of the
 * `Name` column (and id-like columns: UID, IP, Cluster-IP, Image) are `.mono`;
 * Ready, numbers, Age and free text are sans. Harness = ResourceTable.numeric.test.tsx.
 * Planner-owned, READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import ResourceTable, { type DiscoverFn, type ListTableFn } from "./ResourceTable";
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_DISCOVERY } from "../lib/discovery/fixtures";
import type { Activity } from "../lib/shell/activity";

const activity: Activity = {
  id: "a-9",
  kind: "resources",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: "apps/v1/deployments",
  zone: "main",
  pinned: false,
  sessionId: null,
};
const col = (name: string, type: string): TableColumn => ({ name, type, format: "", priority: 0, description: `${name} column` });
const COLUMNS = [col("Name", "string"), col("Ready", "string"), col("Replicas", "integer"), col("Age", "string"), col("Message", "string")];
const row = (name: string): TableRow => ({
  uid: `uid-${name}`,
  name,
  namespace: "checkout",
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells: [name, "2/3", "3", "12d", "Waiting for rollout"],
});
const page = (args: ListTableArgs): ResourceTablePage => ({
  clusterId: args.clusterId,
  gvr: "apps/v1/deployments",
  namespaced: true,
  namespace: "checkout",
  columns: structuredClone(COLUMNS),
  rows: [row("api"), row("web")],
  continueToken: null,
  resourceVersion: "1",
  remainingItemCount: null,
  truncatedRows: false,
  truncatedColumns: false,
});

describe("ResourceTable font (cs-45)", () => {
  it("Name cells are mono; Ready / Replicas / Age / Message cells are sans", async () => {
    const listTable = vi.fn<ListTableFn>(async (args) => page(args));
    const discover = vi.fn<DiscoverFn>(async () => structuredClone(MOCK_DISCOVERY) as ClusterDiscovery);
    render(<ResourceTable activity={activity} listTable={listTable} discover={discover} viewportHeight={600} now={() => Date.parse("2026-11-13T12:00:00Z")} />);
    await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(2));
    const headers = within(screen.getByTestId("resource-scroll")).getAllByRole("columnheader");
    const first = screen.getAllByTestId("resource-row")[0];
    const monoOf = (name: string) => {
      const i = headers.findIndex((h) => h.textContent === name);
      expect(i, name).toBeGreaterThanOrEqual(0);
      return within(first).getAllByRole("cell")[i].classList.contains("mono");
    };
    expect(monoOf("Name")).toBe(true);
    for (const n of ["Ready", "Replicas", "Age", "Message"]) expect(monoOf(n), n).toBe(false);
  });
});
