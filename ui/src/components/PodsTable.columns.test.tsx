/**
 * CS-06b-2c-1 acceptance tests — column hide/show + resize in the pods
 * table (UXR-11; openspec/changes/cs-06b-2c-columns-autocomplete/design.md
 * §PodsTable columns).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow } from "../lib/api";
import {
  COLUMN_WIDTH_STEP,
  COLUMN_WIDTH_STEP_LARGE,
  DEFAULT_COLUMN_WIDTH,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  type PodColumnState,
} from "../lib/table/podColumns";

const PODS: PodRow[] = [MOCK_PODS[0], MOCK_PODS[1]];
const POD = MOCK_PODS[0];
const headerTexts = () => screen.getAllByRole("columnheader").map((h) => h.textContent);
const handle = (id: string) => screen.getByTestId(`pods-resize-${id}`);
const thOf = (id: string) => {
  const th = handle(id).closest("th");
  if (!th) throw new Error(`no th for ${id}`);
  return th;
};

describe("PodsTable columns (CS-06b-2c-1)", () => {
  it("without columns / onColumnsChange the table is unchanged (guard)", () => {
    render(<PodsTable pods={PODS} onSort={() => undefined} />);
    expect(screen.queryAllByTestId(/^pods-resize-/)).toHaveLength(0);
    expect(headerTexts()).toEqual(["Status", "Name", "Ready", "Restarts", "Node", "IP", "Age"]);
  });

  it("hidden columns render neither header nor cells; name is never hidden", () => {
    const columns = { hidden: ["name", "node", "ip"] } as unknown as PodColumnState;
    render(<PodsTable pods={PODS} columns={columns} />);
    expect(headerTexts()).toEqual(["Status", "Name", "Ready", "Restarts", "Age"]);
    const row = screen.getByTestId(`pod-row-${POD.name}`);
    expect(within(row).getAllByRole("cell")).toHaveLength(5);
    expect(within(row).queryByText(POD.node ?? "")).toBeNull();
    expect(within(row).queryByText(POD.ip ?? "")).toBeNull();
    expect(within(row).getByText(POD.name)).toBeTruthy();
  });

  it("a stored width sizes the header; handles are text-free separators with aria values", () => {
    render(
      <PodsTable pods={PODS} onSort={() => undefined} columns={{ widths: { restarts: 200 } }} onColumnsChange={() => undefined} />,
    );
    expect(headerTexts()).toEqual(["Status", "Name", "Ready", "Restarts", "Node", "IP", "Age"]);
    for (const id of ["status", "name", "ready", "restarts", "node", "ip", "age"]) {
      const h = handle(id);
      expect(h.getAttribute("role")).toBe("separator");
      expect(h.getAttribute("aria-orientation")).toBe("vertical");
      expect(h.tabIndex).toBe(0);
      expect(h.textContent).toBe("");
      expect(h.getAttribute("aria-valuemin")).toBe(String(MIN_COLUMN_WIDTH));
      expect(h.getAttribute("aria-valuemax")).toBe(String(MAX_COLUMN_WIDTH));
    }
    expect(handle("restarts").getAttribute("aria-label")).toBe("Resize Restarts column");
    // the handle never changes the header's accessible name (old App tests query headers by name)
    expect(screen.getByRole("columnheader", { name: "Restarts" })).toBe(thOf("restarts"));
    expect(screen.getByRole("columnheader", { name: "Status" })).toBe(thOf("status"));
    expect(handle("restarts").getAttribute("aria-valuenow")).toBe("200");
    expect(thOf("restarts").style.width).toBe("200px");
    expect(handle("age").getAttribute("aria-valuenow")).toBe(String(DEFAULT_COLUMN_WIDTH)); // jsdom: no layout
    expect(thOf("age").style.width).toBe("");
  });

  it("keyboard resize: arrows ±step, Shift ±large step, Home/End bounds, Delete resets — one call each", () => {
    const onColumnsChange = vi.fn();
    const onSort = vi.fn();
    const columns: PodColumnState = { widths: { restarts: 200 } };
    render(<PodsTable pods={PODS} onSort={onSort} columns={columns} onColumnsChange={onColumnsChange} />);
    fireEvent.keyDown(handle("restarts"), { key: "ArrowRight" });
    fireEvent.keyDown(handle("restarts"), { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(handle("age"), { key: "ArrowRight" });
    fireEvent.keyDown(handle("age"), { key: "Home" });
    fireEvent.keyDown(handle("age"), { key: "End" });
    fireEvent.keyDown(handle("restarts"), { key: "Delete" });
    expect(onColumnsChange.mock.calls).toEqual([
      [{ widths: { restarts: 200 + COLUMN_WIDTH_STEP } }],
      [{ widths: { restarts: 200 - COLUMN_WIDTH_STEP_LARGE } }],
      [{ widths: { restarts: 200, age: DEFAULT_COLUMN_WIDTH + COLUMN_WIDTH_STEP } }],
      [{ widths: { restarts: 200, age: MIN_COLUMN_WIDTH } }],
      [{ widths: { restarts: 200, age: MAX_COLUMN_WIDTH } }],
      [{}],
    ]);
    expect(onSort).not.toHaveBeenCalled();
  });

  it("mouse drag previews on the header and commits once on mouseup; Escape cancels", () => {
    const onColumnsChange = vi.fn();
    render(<PodsTable pods={PODS} columns={{}} onColumnsChange={onColumnsChange} />);
    fireEvent.mouseDown(handle("node"), { button: 0, clientX: 100 });
    fireEvent.mouseMove(document, { clientX: 130 });
    fireEvent.mouseMove(document, { clientX: 160 });
    expect(thOf("node").style.width).toBe(`${DEFAULT_COLUMN_WIDTH + 60}px`);
    expect(onColumnsChange).not.toHaveBeenCalled();
    fireEvent.mouseUp(document, { clientX: 160 });
    expect(onColumnsChange.mock.calls).toEqual([[{ widths: { node: DEFAULT_COLUMN_WIDTH + 60 } }]]);

    fireEvent.mouseDown(handle("ip"), { button: 0, clientX: 100 });
    fireEvent.mouseMove(document, { clientX: 5000 });
    expect(thOf("ip").style.width).toBe(`${MAX_COLUMN_WIDTH}px`);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseUp(document, { clientX: 5000 });
    expect(onColumnsChange).toHaveBeenCalledTimes(1);
    expect(thOf("ip").style.width).toBe("");
  });

  it("double-click resets; clicks on a handle never sort or select a row", () => {
    const onColumnsChange = vi.fn();
    const onSort = vi.fn();
    const onSelectKey = vi.fn();
    render(
      <PodsTable
        pods={PODS}
        onSort={onSort}
        rowActions={{ describe: onSelectKey }}
        columns={{ hidden: ["ip"], widths: { name: 300 } }}
        onColumnsChange={onColumnsChange}
      />,
    );
    fireEvent.click(handle("name"));
    fireEvent.mouseDown(handle("name"), { button: 0, clientX: 10 });
    fireEvent.mouseUp(document, { clientX: 10 });
    expect(onColumnsChange).not.toHaveBeenCalled(); // no width change → no call
    fireEvent.doubleClick(handle("name"));
    expect(onColumnsChange.mock.calls).toEqual([[{ hidden: ["ip"] }]]);
    expect(onSort).not.toHaveBeenCalled();
    expect(screen.getAllByRole("row").some((r) => r.getAttribute("aria-selected") === "true")).toBe(false);
  });
});
