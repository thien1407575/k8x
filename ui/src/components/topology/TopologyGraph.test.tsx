/**
 * CS-33 slice 33-3b acceptance - `components/topology/TopologyGraph.tsx` (ui-ux.md sections 2/4/6).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export interface TopologyGraphProps {
 *     topology: Topology; unavailable: TopoKind[];
 *     onOpen: (node: TopoNode) => void;     // Enter / double-click on a node
 *     onEscape?: () => void;                // Esc inside the graph
 *   }
 *   export default function TopologyGraph(p: TopologyGraphProps): JSX.Element
 * DOM: root `<svg role="img" data-testid="topology-graph" tabindex=0 aria-label>` with a `<title>`;
 * node `<g data-testid="topo-node-<id>" data-health data-current role="button" aria-label>` containing
 * `<title>`, a shape element `data-shape` and a `<text>` label; edge `<path|line>
 * data-testid="topo-edge-<from>-><to>" data-kind>`. Hidden mirrors `topo-sr-list` (ul of
 * describeNode text) and `topo-sr-edges`. `topo-truncated` ("N pods hidden" via topology.omitted),
 * `topo-unavailable-kinds` ("Ingress, Job unavailable"), `topo-empty` (root alone, no edges).
 * Colours only via tokens/classes - no hex/rgb literal in the source.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TopologyGraph from "./TopologyGraph";
import graphSource from "./TopologyGraph.tsx?raw";
import { DEP, ING, POD_A, POD_B, RESULT_ALONE, RESULT_EVIL, RESULT_FULL, RESULT_PARTIAL, RESULT_TRUNCATED, RS, SVC } from "../../lib/topology/fixtures";
import type { TopologyResult } from "../../lib/api";

function mount(r: TopologyResult = RESULT_FULL) {
  const onOpen = vi.fn();
  const onEscape = vi.fn();
  render(<TopologyGraph topology={r.topology} unavailable={r.unavailable} onOpen={onOpen} onEscape={onEscape} />);
  return { onOpen, onEscape };
}
const nodeEl = (id: string) => screen.getByTestId(`topo-node-${id}`);

describe("TopologyGraph - structure and a11y", () => {
  it("one focusable svg image with title and aria-label naming the root", () => {
    mount();
    const svg = screen.getByTestId("topology-graph");
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("tabindex")).toBe("0");
    expect(svg.getAttribute("aria-label")).toContain("Deployment web");
    expect(svg.querySelector(":scope > title")?.textContent).toContain("web");
  });

  it("renders every node with kind, name, health shape and label (not colour alone)", () => {
    mount();
    for (const n of [ING, SVC, DEP, RS, POD_A, POD_B]) {
      const g = nodeEl(n.id);
      expect(g.textContent).toContain(n.name);
      expect(g.getAttribute("data-health")).toBe(n.health);
      expect(g.getAttribute("aria-label")).toContain(n.kind);
      expect(g.querySelector("title")?.textContent).toContain(n.name);
      expect(g.querySelector("[data-shape]")).not.toBeNull();
    }
    expect(nodeEl(POD_A.id).querySelector("[data-shape]")?.getAttribute("data-shape")).toBe("circle");
    expect(nodeEl(POD_B.id).querySelector("[data-shape]")?.getAttribute("data-shape")).toBe("triangle");
  });

  it("marks the root as current", () => {
    mount();
    expect(nodeEl(DEP.id).getAttribute("data-current")).toBe("true");
    expect(nodeEl(POD_A.id).getAttribute("data-current")).not.toBe("true");
  });

  it("edges carry their kind", () => {
    mount();
    expect(screen.getByTestId(`topo-edge-${ING.id}->${SVC.id}`).getAttribute("data-kind")).toBe("routes");
    expect(screen.getByTestId(`topo-edge-${SVC.id}->${POD_A.id}`).getAttribute("data-kind")).toBe("selects");
    expect(screen.getByTestId(`topo-edge-${DEP.id}->${RS.id}`).getAttribute("data-kind")).toBe("owns");
  });

  it("screen-reader mirrors list every node and edge as text", () => {
    mount();
    const list = screen.getByTestId("topo-sr-list");
    expect(within(list).getAllByRole("listitem", { hidden: true })).toHaveLength(6);
    expect(list.textContent).toContain("Pod web-7d9-aaa, health ok, owned by ReplicaSet web-7d9");
    expect(within(screen.getByTestId("topo-sr-edges")).getAllByRole("listitem", { hidden: true })).toHaveLength(6);
  });
});

describe("TopologyGraph - keyboard", () => {
  it("svg focus then arrow keys rove between nodes; at most one tab stop inside", () => {
    mount();
    const svg = screen.getByTestId("topology-graph");
    expect(svg.querySelectorAll('[tabindex="0"]').length).toBeLessThanOrEqual(1);
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(nodeEl(DEP.id).getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(nodeEl(DEP.id), { key: "ArrowRight" });
    expect(nodeEl(RS.id).getAttribute("tabindex")).toBe("0");
    expect(nodeEl(DEP.id).getAttribute("tabindex")).not.toBe("0");
    fireEvent.keyDown(nodeEl(RS.id), { key: "ArrowRight" });
    expect(nodeEl(POD_A.id).getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(nodeEl(POD_A.id), { key: "ArrowDown" });
    expect(nodeEl(POD_B.id).getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(nodeEl(POD_B.id), { key: "ArrowLeft" });
    expect(nodeEl(RS.id).getAttribute("tabindex")).toBe("0");
  });

  it("Enter and double-click open the focused node", () => {
    const { onOpen } = mount();
    fireEvent.keyDown(screen.getByTestId("topology-graph"), { key: "ArrowRight" });
    fireEvent.keyDown(nodeEl(DEP.id), { key: "ArrowRight" });
    fireEvent.keyDown(nodeEl(RS.id), { key: "Enter" });
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: RS.id, kind: "ReplicaSet", name: "web-7d9" }));
    fireEvent.doubleClick(nodeEl(POD_A.id));
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: POD_A.id }));
  });

  it("Escape calls onEscape and does not bubble", () => {
    const outer = vi.fn();
    const onEscape = vi.fn();
    render(
      <div onKeyDown={outer}>
        <TopologyGraph topology={RESULT_FULL.topology} unavailable={[]} onOpen={vi.fn()} onEscape={onEscape} />
      </div>,
    );
    fireEvent.keyDown(screen.getByTestId("topology-graph"), { key: "Escape" });
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });
});

describe("TopologyGraph - states (ui-ux.md section 4)", () => {
  it("full graph: no banners", () => {
    mount();
    expect(screen.queryByTestId("topo-truncated")).toBeNull();
    expect(screen.queryByTestId("topo-unavailable-kinds")).toBeNull();
    expect(screen.queryByTestId("topo-empty")).toBeNull();
  });

  it("truncated: shows how many pods are hidden", () => {
    mount(RESULT_TRUNCATED);
    expect(screen.getByTestId("topo-truncated").textContent).toContain("3 pods hidden");
  });

  it("partial: names the unavailable kinds, graph still drawn", () => {
    mount(RESULT_PARTIAL);
    const t = screen.getByTestId("topo-unavailable-kinds").textContent ?? "";
    expect(t).toContain("Ingress");
    expect(t).toContain("Job");
    expect(screen.getByTestId("topology-graph")).toBeTruthy();
  });

  it("root alone: the empty copy names the root and namespace", () => {
    mount(RESULT_ALONE);
    expect(screen.getByTestId("topo-empty").textContent).toContain("Nothing else is connected to Deployment/web in shop.");
  });
});

describe("TopologyGraph - hostile text and source hygiene", () => {
  it("a hostile name is text only: no element is created from it", () => {
    const { container } = render(<TopologyGraph topology={RESULT_EVIL.topology} unavailable={[]} onOpen={vi.fn()} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("source: no HTML injection, no foreignObject, no colour literals, no Storage", () => {
    for (const banned of ["dangerouslySetInnerHTML", "innerHTML", "foreignObject", "localStorage", "sessionStorage"]) {
      expect(graphSource, banned).not.toContain(banned);
    }
    expect(graphSource).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(graphSource).not.toMatch(/\brgba?\(/);
    expect(graphSource).not.toMatch(/\bhsla?\(/);
  });
});
