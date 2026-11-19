/**
 * CS-06b-2b acceptance tests — sort by header click in the pods table
 * (openspec/changes/cs-06b-2b-columns-views/design.md §Header sort).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsTable, { USAGE_CPU_HEADER, USAGE_CPU_HEADER_TITLE, USAGE_MEM_HEADER, USAGE_MEM_HEADER_TITLE, type PodsUsageColumns } from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow } from "../lib/api";
import type { UsageSort, UsageSortable } from "../lib/metrics/nodeUsage";

const PODS: PodRow[] = [MOCK_PODS[0], MOCK_PODS[1]];
const headers = () => screen.getAllByRole("columnheader");
const header = (text: string) => {
  const h = headers().find((x) => x.textContent === text);
  if (!h) throw new Error(`no header ${text}`);
  return h;
};

describe("PodsTable header sort", () => {
  it("without onSort the headers are unchanged (no buttons, no aria-sort)", () => {
    render(<PodsTable pods={PODS} sort={{ path: ".metadata.name", column: "name" }} />);
    expect(screen.queryAllByTestId(/^pods-sort-/)).toHaveLength(0);
    for (const h of headers()) expect(h.hasAttribute("aria-sort")).toBe(false);
  });

  it("sortable headers become buttons; text content is unchanged; others stay plain", () => {
    render(<PodsTable pods={PODS} showNamespace onSort={() => undefined} />);
    expect(headers().map((h) => h.textContent)).toEqual([
      "Status",
      "Name",
      "Namespace",
      "Ready",
      "Restarts",
      "Node",
      "IP",
      "Age",
    ]);
    for (const column of ["name", "namespace", "restarts", "node", "ip", "age"]) {
      const button = screen.getByTestId(`pods-sort-${column}`);
      expect(button.tagName).toBe("BUTTON");
      expect(button.getAttribute("type")).toBe("button");
    }
    expect(header("Status").querySelector("button")).toBeNull();
    expect(header("Ready").querySelector("button")).toBeNull();
    expect(header("Status").hasAttribute("aria-sort")).toBe(false);
    expect(header("Name").getAttribute("aria-sort")).toBe("none");
  });

  it("clicking a sortable header calls onSort with its column", () => {
    const onSort = vi.fn();
    render(<PodsTable pods={PODS} onSort={onSort} />);
    fireEvent.click(screen.getByTestId("pods-sort-age"));
    fireEvent.click(screen.getByTestId("pods-sort-name"));
    expect(onSort.mock.calls).toEqual([["age"], ["name"]]);
  });

  it("aria-sort reflects the current sort and its direction", () => {
    const { rerender } = render(
      <PodsTable pods={PODS} onSort={() => undefined} sort={{ path: ".metadata.creationTimestamp", column: "age" }} />,
    );
    expect(header("Age").getAttribute("aria-sort")).toBe("ascending");
    expect(header("Name").getAttribute("aria-sort")).toBe("none");
    rerender(
      <PodsTable
        pods={PODS}
        onSort={() => undefined}
        sort={{ path: ".metadata.creationTimestamp", column: "age", desc: true }}
      />,
    );
    expect(header("Age").getAttribute("aria-sort")).toBe("descending");
    rerender(<PodsTable pods={PODS} onSort={() => undefined} sort={null} />);
    expect(header("Age").getAttribute("aria-sort")).toBe("none");
  });
});

/**
 * CS-29a slice 29-5 (RED, planner-written; appended — the CS-06b-2b tests above
 * are untouched). Sortable usage headers on the pods table.
 *
 * Contract: `PodsUsageColumns` gains the OPTIONAL `sortable?: UsageSortable`
 * (type in `lib/metrics/nodeUsage.ts`: `{ sort: UsageSort | null; onSort(kind) }`).
 * Absent => CS-17 behaviour (usage headers plain: no button, no `aria-sort`).
 * Given => the CPU / MEM usage headers wrap their text in
 * `<button type="button" data-testid="pods-sort-cpu" | "pods-sort-mem">` (header
 * text and `title` unchanged), click calls `sortable.onSort("cpu" | "memory")`,
 * and the `<th>` carries `aria-sort` from `sortable.sort` (`ascending` /
 * `descending` on the sorted kind, else `none`). Like the other headers, rows
 * are sorted by the CALLER (App) — this table only renders header state.
 *
 * IA-29-a (pre-acked, design-review.md): CS-17's "no sort by usage" rule is
 * lifted by CS-29 (DECISIONS #42). The old contract lived in prose
 * (PodsTable.tsx doc) — no assertion in this file or in PodsTable.usage.test.tsx
 * had to change; the `sortable`-absent guard below keeps the legacy behaviour
 * pinned.
 */
describe("PodsTable usage header sort (CS-29, IA-29-a)", () => {
  const usageBase: PodsUsageColumns = { state: { state: "available" }, index: new Map(), elapsedMs: 0 };
  /** `as`: `sortable` is the NEW field (slice 29-5 adds it to PodsUsageColumns). */
  const usageWith = (sortable: UsageSortable): PodsUsageColumns => ({ ...usageBase, sortable }) as PodsUsageColumns;
  const sortable = (sort: UsageSort | null, onSort: UsageSortable["onSort"] = () => undefined): UsageSortable => ({
    sort,
    onSort,
  });

  it("without `sortable` the usage headers stay plain (CS-17 behaviour kept)", () => {
    render(<PodsTable pods={PODS} usage={usageBase} onSort={() => undefined} />);
    expect(screen.queryByTestId("pods-sort-cpu")).toBeNull();
    expect(screen.queryByTestId("pods-sort-mem")).toBeNull();
    expect(header(USAGE_CPU_HEADER).hasAttribute("aria-sort")).toBe(false);
    expect(header(USAGE_MEM_HEADER).hasAttribute("aria-sort")).toBe(false);
  });

  it("with `sortable` both usage headers become buttons; text and title are unchanged", () => {
    render(<PodsTable pods={PODS} usage={usageWith(sortable(null))} />);
    for (const id of ["cpu", "mem"]) {
      const button = screen.getByTestId(`pods-sort-${id}`);
      expect(button.tagName).toBe("BUTTON");
      expect(button.getAttribute("type")).toBe("button");
    }
    expect(header(USAGE_CPU_HEADER).textContent).toBe("CPU (metrics-server)");
    expect(header(USAGE_MEM_HEADER).textContent).toBe("MEM (metrics-server)");
    expect(header(USAGE_CPU_HEADER).getAttribute("title")).toBe(USAGE_CPU_HEADER_TITLE);
    expect(header(USAGE_MEM_HEADER).getAttribute("title")).toBe(USAGE_MEM_HEADER_TITLE);
    expect(header(USAGE_CPU_HEADER).getAttribute("aria-sort")).toBe("none");
    expect(header(USAGE_MEM_HEADER).getAttribute("aria-sort")).toBe("none");
  });

  it("clicking a usage header calls sortable.onSort with its kind (cpu / memory)", () => {
    const onSort = vi.fn();
    render(<PodsTable pods={PODS} usage={usageWith(sortable(null, onSort))} />);
    fireEvent.click(screen.getByTestId("pods-sort-cpu"));
    fireEvent.click(screen.getByTestId("pods-sort-mem"));
    expect(onSort.mock.calls).toEqual([["cpu"], ["memory"]]);
  });

  it("aria-sort reflects the current usage sort and its direction", () => {
    const { rerender } = render(<PodsTable pods={PODS} usage={usageWith(sortable({ kind: "cpu", dir: "asc" }))} />);
    expect(header(USAGE_CPU_HEADER).getAttribute("aria-sort")).toBe("ascending");
    expect(header(USAGE_MEM_HEADER).getAttribute("aria-sort")).toBe("none");
    rerender(<PodsTable pods={PODS} usage={usageWith(sortable({ kind: "cpu", dir: "desc" }))} />);
    expect(header(USAGE_CPU_HEADER).getAttribute("aria-sort")).toBe("descending");
    rerender(<PodsTable pods={PODS} usage={usageWith(sortable({ kind: "memory", dir: "desc" }))} />);
    expect(header(USAGE_MEM_HEADER).getAttribute("aria-sort")).toBe("descending");
    expect(header(USAGE_CPU_HEADER).getAttribute("aria-sort")).toBe("none");
    rerender(<PodsTable pods={PODS} usage={usageWith(sortable(null))} />);
    expect(header(USAGE_CPU_HEADER).getAttribute("aria-sort")).toBe("none");
    expect(header(USAGE_MEM_HEADER).getAttribute("aria-sort")).toBe("none");
  });

  it("coexists with the CS-06b-2b column sort: a usage sort never marks Name/Age", () => {
    const onSort = vi.fn();
    render(
      <PodsTable
        pods={PODS}
        onSort={onSort}
        usage={usageWith(sortable({ kind: "cpu", dir: "desc" }))}
      />,
    );
    expect(header("Name").getAttribute("aria-sort")).toBe("none");
    expect(header("Age").getAttribute("aria-sort")).toBe("none");
    fireEvent.click(screen.getByTestId("pods-sort-name"));
    expect(onSort.mock.calls).toEqual([["name"]]);
    // Status / Ready stay plain
    expect(header("Status").querySelector("button")).toBeNull();
    expect(header("Ready").querySelector("button")).toBeNull();
  });

  it("a hidden usage column renders no header; the other stays sortable", () => {
    render(
      <PodsTable
        pods={PODS}
        columns={{ hidden: ["cpu"] }}
        usage={usageWith(sortable(null))}
      />,
    );
    expect(screen.queryByTestId("pods-sort-cpu")).toBeNull();
    expect(screen.getByTestId("pods-sort-mem").tagName).toBe("BUTTON");
  });
});
