/**
 * cs-ui-q4 q4-5 / q4-6 / q4-7 [red] — component-level layout contracts (defects 4, 6, 7, 8), class-token level.
 * - ListFrame: the frame can shrink in a flex row and the filter group wraps as ONE aligned full-width row,
 *   going inline only when the frame itself is wide (container query), so an open Inspector no longer
 *   leaves a misaligned filter row;
 * - TopologyGraph: the svg is cropped to the drawn nodes (no blank canvas, no scrollbar for a lone root);
 * - PodsStatusChips: the count is full-strength text (no opacity dimming);
 * - Sidebar: group dots are 8px; a custom-resource group name wraps instead of truncating.
 * Planner-owned, READ-ONLY for implementers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import ListFrame from "./components/list/ListFrame";
import TopologyGraph from "./components/topology/TopologyGraph";
import PodsStatusChips from "./components/PodsStatusChips";
import Sidebar from "./components/shell/Sidebar";
import type { NavGroup, NavItem } from "./lib/nav/tree";
import { COL_GAP, NODE_W, PAD } from "./lib/topology/layout";
import { RESULT_ALONE, RESULT_FULL } from "./lib/topology/fixtures";

afterEach(cleanup);
const tokens = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

describe("ListFrame — shrinkable frame, one aligned filter row (defect 4, q4-5)", () => {
  function mount() {
    render(
      <ListFrame title="Pods" count="3" state={{ kind: "ready" }} filter={<input aria-label="Filter" />} controls={<button type="button">Refresh</button>}>
        <div>rows</div>
      </ListFrame>,
    );
    const frame = screen.getByTestId("list-frame");
    const group = frame.querySelector("header > div") as HTMLElement;
    return { frame, group };
  }

  it("the frame shrinks (min-w-0) and is a size container", () => {
    const { frame } = mount();
    expect(tokens(frame)).toContain("min-w-0");
    expect(tokens(frame)).toContain("@container");
  });

  it("the filter group is full width and aligned by default, inline only when the container is wide", () => {
    const { group } = mount();
    const t = tokens(group);
    expect(t).toContain("w-full");
    expect(t).toContain("min-w-0");
    expect(t).toContain("@3xl:ml-auto");
    expect(t).toContain("@3xl:w-auto");
    expect(t).not.toContain("ml-auto");
  });
});

describe("TopologyGraph — cropped to the drawn nodes (defect 6, q4-7)", () => {
  const widthOf = () => Number(screen.getByTestId("topology-graph").getAttribute("width"));

  it("a lone root is a small canvas, not the five-layer width", () => {
    render(<TopologyGraph topology={RESULT_ALONE.topology} unavailable={RESULT_ALONE.unavailable} onOpen={vi.fn()} />);
    expect(widthOf()).toBeLessThanOrEqual(NODE_W + PAD * 2);
    const svg = screen.getByTestId("topology-graph");
    expect(svg.getAttribute("viewBox")?.split(" ").map(Number)[2]).toBe(widthOf());
  });

  it("guard: a graph that uses every layer keeps the full width", () => {
    render(<TopologyGraph topology={RESULT_FULL.topology} unavailable={RESULT_FULL.unavailable} onOpen={vi.fn()} />);
    expect(widthOf()).toBe(PAD * 2 + 5 * NODE_W + 4 * COL_GAP);
  });
});

describe("PodsStatusChips — counts are not dimmed (defect 8, q4-6)", () => {
  it("the count carries no opacity class, active or not", () => {
    render(
      <PodsStatusChips
        active={["failing"]}
        counts={{ running: 12, pending: 1, failing: 2, completed: 3 }}
        onToggle={vi.fn()}
      />,
    );
    for (const chip of ["running", "pending", "failing", "completed"]) {
      const count = screen.getByTestId(`pods-status-chip-count-${chip}`);
      expect(tokens(count).filter((c) => c.startsWith("opacity-")), chip).toEqual([]);
      expect(tokens(count)).toContain("tabular-nums");
    }
  });
});

const item = (id: string, label: string): NavItem => ({ id, label, target: { type: "resource", gvr: id }, namespaced: true });
const LONG_CRD = "certificates.cert-manager.example-platform.io";
const TREE: NavGroup[] = [
  { id: "storage", label: "Storage", items: [item("v1/persistentvolumeclaims", "PersistentVolumeClaims")], groups: [] },
  {
    id: "custom",
    label: "Custom Resources",
    items: [],
    groups: [{ id: `crd:${LONG_CRD}`, label: LONG_CRD, items: [item("example.io/v1/widgets", "Widget")], groups: [] }],
  },
];

describe("Sidebar — dots and long group names (defects 7, 8, q4-6)", () => {
  function mount() {
    render(
      <Sidebar
        tree={TREE}
        state={{ collapsed: false, expanded: ["storage", "custom", `crd:${LONG_CRD}`] }}
        activeId={null}
        onState={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
  }

  it("every group dot is 8px (size-2) and keeps its group token", () => {
    mount();
    const dots = screen.getAllByTestId("nav-kind-dot");
    expect(dots.length).toBeGreaterThan(0);
    for (const dot of dots) expect(tokens(dot)).toContain("size-2");
    const pvc = within(screen.getByTestId("nav-item-v1/persistentvolumeclaims")).getByTestId("nav-kind-dot");
    expect((pvc as HTMLElement).style.backgroundColor).toBe("var(--color-group-storage)");
  });

  it("a custom-resource group name wraps instead of truncating, and keeps its title", () => {
    mount();
    const group = screen.getByTestId(`nav-group-crd:${LONG_CRD}`);
    const label = within(group).getAllByText(LONG_CRD)[0];
    expect(tokens(label)).not.toContain("truncate");
    expect(tokens(label).some((c) => c === "break-words" || c === "[overflow-wrap:anywhere]")).toBe(true);
    expect((label.parentElement as HTMLElement).getAttribute("title")).toBe(LONG_CRD);
    const row = label.parentElement as HTMLElement;
    expect(tokens(row)).not.toContain("h-6.5");
    expect(tokens(row)).toContain("min-h-6.5");
  });
});
