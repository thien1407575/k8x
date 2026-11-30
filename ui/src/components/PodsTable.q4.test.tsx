/**
 * cs-ui-q4 q4-5 [red] — Pods half of the shared list contract (defects 4 and 5), class-token level.
 * Same tokens as ResourceTable.q4.test.tsx: wrapper `min-w-0`, table `w-max`; the Namespace cell never wraps;
 * the row-action cell has no vertical padding (a 24px button + `py-1` = 32px > the 30px row, so the row grew;
 * both tables already set the 30px inline height). Existing PodsTable tests stay untouched and green.
 * Planner-owned, READ-ONLY.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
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

  it("the row-action cell adds no vertical padding, so the row keeps its 30px height", () => {
    render(<PodsTable pods={pods} onOpenLogs={vi.fn()} />);
    for (const pod of pods) {
      const cell = screen.getByRole("button", { name: `Logs for ${pod.name}` }).closest("td") as HTMLElement;
      expect(tokens(cell), pod.name).toContain("py-0");
      expect(tokens(cell), pod.name).not.toContain("py-1");
    }
  });

  it("guard: compact rows keep the 30px inline height", () => {
    render(<PodsTable pods={pods} />);
    expect(screen.getByTestId(`pod-row-${pods[0].name}`).style.height).toBe("30px");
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
