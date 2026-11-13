/**
 * CS-06b-2b acceptance tests — sort by header click in the pods table
 * (openspec/changes/cs-06b-2b-columns-views/design.md §Header sort).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow } from "../lib/api";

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
