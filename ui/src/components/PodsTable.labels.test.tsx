/**
 * CS-06b-2a acceptance tests — optional label columns in the pods table
 * (`-L` keys + `--show-labels`;
 * openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Label columns).
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import PodsTable, { type PodsLabelColumns } from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow } from "../lib/api";
import type { PodLabels } from "../lib/bindings";
import { LABEL_MISSING, LABELS_HEADER } from "../lib/table/labels";

const A = MOCK_PODS[0];
const B = MOCK_PODS[1];
const PODS: PodRow[] = [A, B];
const LA: PodLabels = {
  items: [
    { key: "app", value: "checkout" },
    { key: "example.com/team", value: "<img src=x onerror=alert(1)>" },
  ],
  truncated: true,
};

function cols(keys: string[], showAll: boolean, withB = false): PodsLabelColumns {
  const index = new Map<string, PodLabels>([[`${A.namespace}/${A.name}`, LA]]);
  if (withB) index.set(`${B.namespace}/${B.name}`, { items: [], truncated: false });
  return { keys, showAll, index };
}

const headers = () => screen.getAllByRole("columnheader").map((h) => h.textContent ?? "");

describe("PodsTable label columns", () => {
  it("absent or empty `labels` → frozen columns only", () => {
    const { unmount } = render(<PodsTable pods={PODS} />);
    expect(headers()).toEqual(["Status", "Name", "Ready", "Restarts", "Node", "IP", "Age"]);
    unmount();
    render(<PodsTable pods={PODS} labels={cols([], false)} />);
    expect(headers()).toEqual(["Status", "Name", "Ready", "Restarts", "Node", "IP", "Age"]);
  });

  it("-L keys → one column each after Age, header = key, title names the label", () => {
    render(<PodsTable pods={PODS} labels={cols(["app", "example.com/team"], false)} />);
    expect(headers()).toEqual(["Status", "Name", "Ready", "Restarts", "Node", "IP", "Age", "app", "example.com/team"]);
    expect(screen.getByRole("columnheader", { name: "app" }).getAttribute("title")).toBe("label app");
    expect(screen.getByTestId(`pod-label-${A.name}-app`).textContent).toBe("checkout");
    // untrusted value renders as text — never markup
    const team = screen.getByTestId(`pod-label-${A.name}-example.com/team`);
    expect(team.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(team.querySelector("img")).toBeNull();
    expect(team.getAttribute("title")).toBe("<img src=x onerror=alert(1)>");
    // a row without known labels shows the missing marker
    expect(screen.getByTestId(`pod-label-${B.name}-app`).textContent).toBe(LABEL_MISSING);
  });

  it("--show-labels → one Labels column after the -L columns", () => {
    render(<PodsTable pods={PODS} labels={cols(["app"], true, true)} />);
    expect(headers().slice(-2)).toEqual(["app", LABELS_HEADER]);
    expect(screen.getByTestId(`pod-labels-${A.name}`).textContent).toBe(
      "app=checkout,example.com/team=<img src=x onerror=alert(1)>,…",
    );
    expect(screen.getByTestId(`pod-labels-${B.name}`).textContent).toBe("<none>");
  });

  it("label columns sit before the CS-15 actions column", () => {
    render(<PodsTable pods={PODS} labels={cols([], true)} onOpenLogs={() => undefined} />);
    const h = headers();
    expect(h.indexOf(LABELS_HEADER)).toBe(h.indexOf("Age") + 1);
    expect(h[h.length - 1]).toBe("Actions");
  });
});
