/**
 * cs-ui-q3 [red] slice q3-4 acceptance: an idle bulk slot reserves its row
 * (cs-44: no layout shift) but no longer prints a visible hint (principle 2).
 * The hint text stays for assistive tech (`sr-only`), so ListFrame.cs44.test.tsx
 * and PodsTable.cs44.test.tsx stay green unchanged. Planner-owned, READ-ONLY.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import ListFrame from "./ListFrame";

describe("ListFrame idle bulk slot (q3-4)", () => {
  it("keeps the reserved height but the hint is screen-reader only", () => {
    render(
      <ListFrame title="Pods" count="" state={{ kind: "ready" }} selectable>
        <div />
      </ListFrame>,
    );
    const slot = screen.getByTestId("bulk-slot");
    expect(slot.className).toContain("min-h-8");
    const hint = screen.getByText("Select rows for bulk actions");
    expect(hint.className.split(/\s+/)).toContain("sr-only");
  });
});
