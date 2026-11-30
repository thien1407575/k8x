/**
 * cs-ui-q3 [red] slice q3-2 acceptance: the generic server table renders
 * healthy Status / Ready cells neutral and abnormal ones coloured (principle 1),
 * with icon + text always present (never colour alone). Harness =
 * ResourceTable.font.test.tsx. Planner-owned, READ-ONLY for implementers.
 * The `data-tone` attribute is unchanged (existing tests pin it).
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import ResourceTable, { type DiscoverFn, type ListTableFn } from "./ResourceTable";
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_DISCOVERY } from "../lib/discovery/fixtures";
import type { Activity } from "../lib/shell/activity";

const TONE = /(^|\s)text-(ok|warn|err|info)(\/\d+)?(\s|$)/;
const activity: Activity = {
  id: "a-q3",
  kind: "resources",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: "apps/v1/deployments",
  zone: "main",
  pinned: false,
  sessionId: null,
};
const col = (name: string, type: string): TableColumn => ({ name, type, format: "", priority: 0, description: name });
const COLUMNS = [col("Name", "string"), col("Status", "string"), col("Ready", "string"), col("Age", "string")];
const row = (name: string, status: string, ready: string): TableRow => ({
  uid: `uid-${name}`,
  name,
  namespace: "checkout",
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells: [name, status, ready, "12d"],
});
const page = (args: ListTableArgs): ResourceTablePage => ({
  clusterId: args.clusterId,
  gvr: "apps/v1/deployments",
  namespaced: true,
  namespace: "checkout",
  columns: structuredClone(COLUMNS),
  rows: [row("healthy", "Running", "3/3"), row("broken", "Failed", "0/3")],
  continueToken: null,
  resourceVersion: "1",
  remainingItemCount: null,
  truncatedRows: false,
  truncatedColumns: false,
});

async function mount() {
  const listTable = vi.fn<ListTableFn>(async (args) => page(args));
  const discover = vi.fn<DiscoverFn>(async () => structuredClone(MOCK_DISCOVERY) as ClusterDiscovery);
  render(<ResourceTable activity={activity} listTable={listTable} discover={discover} viewportHeight={600} now={() => Date.parse("2026-11-13T12:00:00Z")} />);
  await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(2));
  const headers = within(screen.getByTestId("resource-scroll")).getAllByRole("columnheader");
  const cell = (rowIx: number, header: string) => {
    const i = headers.findIndex((h) => h.textContent === header);
    expect(i, header).toBeGreaterThanOrEqual(0);
    return within(screen.getAllByTestId("resource-row")[rowIx]).getAllByRole("cell")[i];
  };
  return { cell };
}
const classes = (el: Element) => [el, ...Array.from(el.querySelectorAll("*"))].map((e) => e.getAttribute("class") ?? "").join(" ");

describe("q3-2 ResourceTable tone rendering", () => {
  it("healthy Status and Ready cells carry no tone colour but keep icon + text", async () => {
    const { cell } = await mount();
    for (const h of ["Status", "Ready"]) {
      const c = cell(0, h);
      expect(classes(c), `${h} healthy`).not.toMatch(TONE);
      expect(c.querySelector("svg"), `${h} icon`).not.toBeNull();
      expect(c.textContent?.length).toBeGreaterThan(0);
    }
  });

  it("abnormal Status and Ready cells are coloured err, with icon + text", async () => {
    const { cell } = await mount();
    for (const h of ["Status", "Ready"]) {
      const c = cell(1, h);
      expect(classes(c), `${h} broken`).toContain("text-err");
      expect(c.querySelector("svg"), `${h} icon`).not.toBeNull();
    }
    expect(cell(1, "Status").textContent).toContain("Failed");
  });
});
