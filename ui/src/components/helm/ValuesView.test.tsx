/**
 * CS-33 slice 33-3a acceptance - `components/helm/ValuesView.tsx` (DECISIONS A2: a single
 * `structure` detail; NIT-5 text-only keys; NIT-7 pretty-print by the UI).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export default function ValuesView(props: {
 *     slot: Slot<string>;            // lib/helm/useReleaseDetail; data = compact masked json
 *     onRetry: () => void;
 *   }): JSX.Element
 * Test ids: helm-loading, helm-values-text (<pre>, pretty-printed), helm-values-note,
 * helm-values-empty, helm-values-unparsed, helm-unavailable (data-reason), helm-unavailable-hint,
 * helm-retry. NO radio / switch / "Redacted" / "raw" control exists (A2).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ValuesView from "./ValuesView";
import { ALL_REASONS, HOSTILE, VALUES_BROKEN, VALUES_COMPACT, VALUES_EMPTY, hintOf } from "../../lib/helm/fixtures";
import { reasonTitle } from "../../lib/helm/helm";
import type { Slot } from "../../lib/helm/useReleaseDetail";

const mount = (slot: Slot<string>) => {
  const onRetry = vi.fn();
  const utils = render(<ValuesView slot={slot} onRetry={onRetry} />);
  return { onRetry, ...utils };
};

describe("ValuesView", () => {
  it("loading", () => {
    mount({ state: "loading" });
    expect(screen.getByTestId("helm-loading")).toBeTruthy();
  });

  it("idle renders nothing harmful (no values text)", () => {
    mount({ state: "idle" });
    expect(screen.queryByTestId("helm-values-text")).toBeNull();
  });

  it("NIT-7: compact json is shown pretty-printed by the UI", () => {
    mount({ state: "available", data: VALUES_COMPACT });
    const pre = screen.getByTestId("helm-values-text");
    expect(pre.tagName).toBe("PRE");
    expect(pre.textContent).toContain('\n  "replicaCount": "<masked>"');
    expect(pre.textContent).toContain('\n    "repository": "<masked>"');
    expect(pre.textContent).not.toBe(VALUES_COMPACT);
  });

  it("states that values are masked (leaves shown as <masked>); bool/null stay", () => {
    mount({ state: "available", data: VALUES_COMPACT });
    expect(screen.getByTestId("helm-values-note").textContent).toMatch(/masked/i);
    const t = screen.getByTestId("helm-values-text").textContent ?? "";
    expect(t).toContain('"debug": false');
    expect(t).toContain('"extra": null');
  });

  it("A2: there is no Redacted / raw toggle of any kind", () => {
    const { container } = mount({ state: "available", data: VALUES_COMPACT });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(container.textContent).not.toMatch(/redacted|reveal|show raw|unmask/i);
  });

  it("NIT-5: hostile keys render as text, never markup", () => {
    const { container } = mount({ state: "available", data: VALUES_COMPACT });
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByTestId("helm-values-text").textContent).toContain(HOSTILE);
  });

  it("empty object", () => {
    mount({ state: "available", data: VALUES_EMPTY.state === "available" ? VALUES_EMPTY.values : "" });
    expect(screen.getByTestId("helm-values-empty")).toBeTruthy();
  });

  it("unparseable text: an explicit state, no crash", () => {
    mount({ state: "available", data: VALUES_BROKEN.state === "available" ? VALUES_BROKEN.values : "" });
    expect(screen.getByTestId("helm-values-unparsed")).toBeTruthy();
  });

  it.each(ALL_REASONS)("unavailable %s: title, hint, Retry", (reason) => {
    const { onRetry } = mount({ state: "unavailable", reason, hint: hintOf(reason) });
    expect(screen.getByTestId("helm-unavailable").getAttribute("data-reason")).toBe(reason);
    expect(screen.getByTestId("helm-unavailable").textContent).toContain(reasonTitle(reason));
    expect(screen.getByTestId("helm-unavailable-hint").textContent).toBe(hintOf(reason));
    fireEvent.click(screen.getByTestId("helm-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("NIT-9: busy renders the busy state (not a generic failure)", () => {
    mount({ state: "unavailable", reason: "busy", hint: hintOf("busy") });
    expect(screen.getByTestId("helm-unavailable").textContent).toMatch(/busy/i);
  });

  it("error slot", () => {
    mount({ state: "error", message: "ipc down" });
    expect(screen.getByRole("alert").textContent).toContain("ipc down");
  });
});
