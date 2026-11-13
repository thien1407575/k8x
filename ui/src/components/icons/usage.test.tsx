/**
 * cs-ui-q1 acceptance — components render <Icon> + text instead of glyphs
 * (DECISIONS #36; D3 colour + icon + text;
 * openspec/changes/cs-ui-q1-quality-gaps/design.md §Glyph inventory).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsTable from "../PodsTable";
import FilterBar from "../FilterBar";
import { MOCK_PODS } from "../../lib/mock-data";
import { ICON_GLYPH } from "../../testing/glyphs";

describe("icons in components", () => {
  it("PodsTable status chip: status-dot icon + status text (D3)", () => {
    render(<PodsTable pods={MOCK_PODS.slice(0, 1)} />);
    const row = screen.getByTestId("pod-row-checkout-api-7d9f8b6c4-x2k9p");
    const dot = row.querySelector('svg[data-icon="status-dot"][aria-hidden="true"]');
    expect(dot).not.toBeNull();
    expect(row.textContent).toContain("CrashLoopBackOff");
    expect(row.textContent ?? "").not.toMatch(ICON_GLYPH);
  });

  it("FilterBar syntax and server errors: warning icon + message", () => {
    render(<FilterBar appliedText="" onApply={vi.fn()} onClear={vi.fn()} serverError="the API server rejected the selector" />);
    const server = screen.getByTestId("filter-server-error");
    expect(server.querySelector('svg[data-icon="warning"][aria-hidden="true"]')).not.toBeNull();
    expect(server.textContent).toContain("rejected the selector");
    expect(server.textContent ?? "").not.toMatch(ICON_GLYPH);

    const input = screen.getByTestId("filter-input");
    fireEvent.change(input, { target: { value: "nginx -l" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const syntax = screen.getByTestId("filter-error");
    expect(syntax.querySelector('svg[data-icon="warning"][aria-hidden="true"]')).not.toBeNull();
    expect(syntax.textContent).toContain("-l");
    expect(syntax.textContent ?? "").not.toMatch(ICON_GLYPH);
  });
});
