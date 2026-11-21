/**
 * CS-33 slice 33-3c acceptance - `components/yaml/DocumentList.tsx` (ui-ux.md section 4).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract: `export default function DocumentList(p: { documents: DocDryRunItem[] }): JSX.Element`
 * Test ids: doc-list (role list), doc-row-<index> (role listitem; text = docLabel), doc-chip-<index>
 * (data-tone, text = chip icon + text), doc-list-more ("N more documents not shown" past MAX_DOCS_SHOWN=50).
 */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import DocumentList from "./DocumentList";
import listSource from "./DocumentList.tsx?raw";
import { DRY_BLOCKED, DRY_EMPTY, DRY_EVIL, DRY_OK, manyDryDocs } from "../../lib/multidoc/fixtures";

describe("DocumentList", () => {
  it("one row per document with 1-based label and a chip (icon + text)", () => {
    render(<DocumentList documents={DRY_OK.documents} />);
    const list = screen.getByTestId("doc-list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByTestId("doc-row-0").textContent).toContain("1 Namespace/shop");
    expect(screen.getByTestId("doc-row-1").textContent).toContain("2 Deployment/web (ns shop)");
    expect(screen.getByTestId("doc-chip-0").textContent).toContain("ready · created");
    expect(screen.getByTestId("doc-chip-0").getAttribute("data-tone")).toBe("ok");
    expect(screen.getByTestId("doc-chip-1").textContent).toContain("deferred");
    expect(screen.getByTestId("doc-chip-1").getAttribute("data-tone")).toBe("muted");
    expect(screen.getByTestId("doc-chip-2").textContent).toContain("ready · unchanged");
  });

  it("refused Secret and invalid documents are bad", () => {
    render(<DocumentList documents={DRY_BLOCKED.documents} />);
    expect(screen.getByTestId("doc-chip-1").textContent).toContain("refused (view-only)");
    expect(screen.getByTestId("doc-chip-1").getAttribute("data-tone")).toBe("bad");
    expect(screen.getByTestId("doc-chip-2").textContent).toContain("invalid (");
    expect(screen.getByTestId("doc-row-2").textContent).toContain("3 (unparsed)");
  });

  it("empty list renders nothing but the empty list container", () => {
    render(<DocumentList documents={DRY_EMPTY.documents} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.queryByTestId("doc-list-more")).toBeNull();
  });

  it("caps at 50 rows with a note for the rest", () => {
    render(<DocumentList documents={manyDryDocs(60).documents} />);
    expect(within(screen.getByTestId("doc-list")).getAllByRole("listitem")).toHaveLength(50);
    expect(screen.getByTestId("doc-list-more").textContent).toContain("10 more documents not shown");
  });

  it("exactly 50 shows no note", () => {
    render(<DocumentList documents={manyDryDocs(50).documents} />);
    expect(screen.queryByTestId("doc-list-more")).toBeNull();
  });

  it("hostile kind/name/namespace are text only", () => {
    const { container } = render(<DocumentList documents={DRY_EVIL.documents} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("source: no HTML injection, no Storage", () => {
    for (const banned of ["dangerouslySetInnerHTML", "innerHTML", "localStorage", "sessionStorage"]) expect(listSource, banned).not.toContain(banned);
  });
});
