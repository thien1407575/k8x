/**
 * cs-ui-q4 q4-5 [red] — Pods half of the shared list contract (defects 4 and 5), class-token level.
 * Same tokens as ResourceTable.q4.test.tsx: wrapper `min-w-0`, table `w-max`, body-row `h-8`; the Namespace
 * cell never wraps. Existing PodsTable tests stay untouched and green. Planner-owned, READ-ONLY.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";

afterEach(cleanup);

const tokens = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/);
const pods = [MOCK_PODS[1], MOCK_PODS[4]];

describe("PodsTable — sizing and row height (defects 4, 5)", () => {
  it("the scroll wrapper has min-w-0 and overflow-auto; the table is w-max, not w-full", () => {
    render(<PodsTable pods={pods} />);
    const table = screen.getByTestId("pods-table");
    const scroll = table.parentElement as HTMLElement;
    expect(tokens(scroll)).toContain("overflow-auto");
    expect(tokens(scroll)).toContain("min-w-0");
    expect(tokens(table)).toContain("w-max");
    expect(tokens(table)).not.toContain("w-full");
  });

  it("every body row has the shared row-height token h-8", () => {
    render(<PodsTable pods={pods} />);
    for (const pod of pods) expect(tokens(screen.getByTestId(`pod-row-${pod.name}`)), pod.name).toContain("h-8");
  });

  it("the Namespace cell never wraps", () => {
    render(<PodsTable pods={pods} showNamespace />);
    const cell = screen.getAllByTitle(pods[0].namespace)[0].closest("td") as HTMLElement;
    expect(tokens(cell)).toContain("whitespace-nowrap");
  });
});

describe("PodsTable — guards that stay green", () => {
  it("Name stays before Namespace in the header", () => {
    render(<PodsTable pods={pods} showNamespace />);
    const names = screen.getAllByRole("columnheader").map((h) => h.textContent ?? "");
    expect(names.findIndex((t) => t.includes("Name"))).toBeLessThan(names.findIndex((t) => t.includes("Namespace")));
  });
});
