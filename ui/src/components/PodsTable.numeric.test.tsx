/**
 * cs-ui-q2 (folded into CS-06b-2c-2) acceptance — numeric pod columns
 * (Restarts, CPU, MEM, Age) are right-aligned in header AND cells; the other
 * columns stay left (design.md §Numeric columns; checklist item 8). The
 * alignment is the Tailwind class `text-right` on `<th>`/`<td>`.
 */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import PodsTable, { USAGE_CPU_HEADER, USAGE_MEM_HEADER, type PodsUsageColumns } from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import { MOCK_POD_USAGE } from "../lib/metrics/fixtures";
import { indexUsage } from "../lib/metrics/usage";
import type { PodRow, PodUsageSummary } from "../lib/api";

const PODS: PodRow[] = [MOCK_PODS[0], MOCK_PODS[1]];

function usage(): PodsUsageColumns {
  const items: PodUsageSummary[] = Object.values(MOCK_POD_USAGE).map((u) =>
    structuredClone({ namespace: u.namespace, name: u.name, usage: u.total.usage, sample: u.sample }),
  );
  return {
    state: { state: "available" },
    index: indexUsage({ source: "metricsServer", state: { state: "available" }, items, truncated: false }),
    elapsedMs: 0,
  };
}

const right = (el: Element) => el.classList.contains("text-right");

/** header text → [th is right-aligned, ...every body cell of that column right-aligned]. */
function alignment(): Record<string, boolean[]> {
  const headers = screen.getAllByRole("columnheader");
  const out: Record<string, boolean[]> = {};
  headers.forEach((th) => {
    out[th.textContent ?? ""] = [right(th)];
  });
  for (const row of screen.getAllByTestId(/^pod-row-/)) {
    const cells = within(row).getAllByRole("cell");
    headers.forEach((th, i) => {
      if (cells[i] !== undefined) out[th.textContent ?? ""].push(right(cells[i]));
    });
  }
  return out;
}

describe("PodsTable numeric columns (cs-ui-q2)", () => {
  it("Restarts and Age: header and every cell right-aligned", () => {
    render(<PodsTable pods={PODS} />);
    const a = alignment();
    expect(a["Restarts"]).toEqual([true, true, true]);
    expect(a["Age"]).toEqual([true, true, true]);
  });

  it("the other columns stay left-aligned in header and cells", () => {
    render(<PodsTable pods={PODS} />);
    const a = alignment();
    for (const name of ["Status", "Name", "Ready", "Node", "IP"]) {
      expect(a[name], name).toEqual([false, false, false]);
    }
  });

  it("usage columns (CPU, MEM) are right-aligned too, header and cells", () => {
    render(<PodsTable pods={PODS} usage={usage()} />);
    const a = alignment();
    expect(a[USAGE_CPU_HEADER]).toEqual([true, true, true]);
    expect(a[USAGE_MEM_HEADER]).toEqual([true, true, true]);
    expect(a["Restarts"]).toEqual([true, true, true]);
  });

  it("alignment follows the column, not the position, when columns are hidden", () => {
    render(<PodsTable pods={PODS} columns={{ hidden: ["ready", "node"] }} />);
    const a = alignment();
    expect(a["Restarts"]).toEqual([true, true, true]);
    expect(a["Age"]).toEqual([true, true, true]);
    expect(a["IP"]).toEqual([false, false, false]);
  });
});
