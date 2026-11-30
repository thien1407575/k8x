/**
 * cs-ui-q3 [red] slice q3-2 acceptance: Pods table status rendering, restart
 * threshold and header/cell alignment (principles 1 and 3 of
 * docs/vi/design/mockups/design-refresh-v1.html). Planner-owned, READ-ONLY.
 * Existing PodsTable tests stay untouched and green (the `err` row class stays
 * as a hook; only its CSS tint goes, see q3-1).
 */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";

const TONE = /(^|\s)text-(ok|warn|err|info)(\/\d+)?(\s|$)/;
const pod = (name: string, over: Record<string, unknown>) => ({ ...MOCK_PODS[1], name, ...over }) as (typeof MOCK_PODS)[number];
const cls = (el: Element) => el.getAttribute("class") ?? "";
const allClasses = (root: Element) => [root, ...Array.from(root.querySelectorAll("*"))].map(cls).join(" ");

function statusCell(status: string) {
  const row = screen.getByTestId(`pod-row-${status}-pod`);
  const label = within(row).getByText(status);
  return { row, cell: label.closest("td") as HTMLElement, label };
}
const named = (status: string, extra: Record<string, unknown> = {}) => pod(`${status}-pod`, { status, ...extra });

describe("q3-2 status renders colour only for abnormal state (principle 1)", () => {
  it.each(["Running", "Completed"])("%s carries no tone colour class, but keeps the dot and the text", (status) => {
    render(<PodsTable pods={[named(status)]} />);
    const { cell } = statusCell(status);
    expect(allClasses(cell)).not.toMatch(TONE);
    expect(cell.querySelector("svg")).not.toBeNull(); // status dot stays: never colour alone
    expect(cell.textContent).toContain(status);
  });

  it.each([
    ["Pending", "text-warn"],
    ["CrashLoopBackOff", "text-err"],
    ["Evicted", "text-err"],
  ])("%s is coloured (%s) and still shows dot + text", (status, tone) => {
    render(<PodsTable pods={[named(status)]} />);
    const { cell } = statusCell(status);
    expect(allClasses(cell)).toContain(tone);
    expect(cell.querySelector("svg")).not.toBeNull();
    expect(cell.textContent).toContain(status);
  });

  it("an error row has no background tint class on the row or its cells", () => {
    render(<PodsTable pods={[named("CrashLoopBackOff")]} />);
    const { row } = statusCell("CrashLoopBackOff");
    expect(allClasses(row)).not.toMatch(/(^|\s)bg-(err|warn)\b/);
  });
});

describe("q3-2 restarts are red only above 2", () => {
  it.each([
    [0, false],
    [1, false],
    [2, false],
    [3, true],
    [7, true],
  ])("restarts=%i -> err colour %s", (restarts, red) => {
    render(<PodsTable pods={[named("Running", { restarts })]} />);
    const { row } = statusCell("Running");
    const td = within(row).getByText(String(restarts), { selector: "td" });
    expect(TONE.test(cls(td))).toBe(red);
    expect(cls(td)).toContain("text-right"); // numeric column stays right-aligned
  });
});

describe("q3-2 one alignment grid (principle 3)", () => {
  it("a sortable header adds no net horizontal inset versus its cells", () => {
    render(<PodsTable pods={[named("Running")]} onSort={() => undefined} sort={null} />);
    const buttons = Array.from(document.querySelectorAll("thead th button")).filter((b) => b.textContent !== "");
    expect(buttons.length).toBeGreaterThan(0);
    const offenders = buttons
      .map((b) => {
        const c = cls(b).split(/\s+/);
        const px = c.find((x) => /^px-\d/.test(x));
        const ml = c.find((x) => /^-ml-\d/.test(x) || /^-mx-\d/.test(x));
        return px !== undefined && ml === undefined ? `${b.textContent}: ${px}` : null;
      })
      .filter((x) => x !== null);
    expect(offenders).toEqual([]);
  });

  it("Restarts and Age headers are right-aligned like their cells", () => {
    render(<PodsTable pods={[named("Running")]} />);
    for (const h of ["Restarts", "Age"]) {
      const th = screen.getByText(h).closest("th") as HTMLElement;
      expect(cls(th), `${h} th`).toContain("text-right");
    }
  });

  it("header and body cells share one horizontal padding step", () => {
    render(<PodsTable pods={[named("Running")]} />);
    const padOf = (el: Element) => cls(el).split(/\s+/).find((x) => /^px-\d/.test(x));
    const th = screen.getByText("Ready").closest("th") as HTMLElement;
    const td = within(screen.getByTestId("pod-row-Running-pod")).getAllByRole("cell")[3];
    expect(padOf(th)).toBeDefined();
    expect(padOf(th)).toBe(padOf(td));
  });
});
