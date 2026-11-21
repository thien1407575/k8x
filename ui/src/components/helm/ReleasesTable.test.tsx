/**
 * CS-33 slice 33-3a acceptance - `components/helm/ReleasesTable.tsx` (ui-ux.md sections 3-6).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract (presentational; data comes from `useReleases`):
 *   export default function ReleasesTable(props: {
 *     result: ReleasesState;                      // lib/helm/useReleases
 *     namespace: string | null;                   // shown in the empty copy; null = all
 *     allNamespaces: boolean;
 *     onAllNamespaces: (all: boolean) => void;
 *     selected: ReleaseRef | null;
 *     onSelect: (release: ReleaseSummary) => void; // click / Enter on a row
 *     onRefresh: () => void;                       // also wired to Retry
 *   }): JSX.Element
 * Test ids: helm-releases-table (role grid), helm-release-row-<ns>/<name>, helm-sort-<key>,
 * helm-all-ns (checkbox), helm-refresh, helm-loading, helm-empty, helm-unavailable
 * (data-reason, aria role alert/status), helm-unavailable-hint, helm-retry, helm-more-note,
 * helm-status-<ns>/<name> (icon + text; data-tone).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import ReleasesTable from "./ReleasesTable";
import type { ReleasesState } from "../../lib/helm/useReleases";
import { ALL_REASONS, HOSTILE, RELEASES_EVIL, RELEASES_OK, hintOf, manyReleaseRows } from "../../lib/helm/fixtures";
import { reasonTitle } from "../../lib/helm/helm";

type Props = Partial<ComponentProps<typeof ReleasesTable>>;
const OK: ReleasesState = { state: "available", releases: RELEASES_OK.state === "available" ? RELEASES_OK.releases : [] };

function mount(result: ReleasesState, extra: Props = {}) {
  const cb = { onSelect: vi.fn(), onRefresh: vi.fn(), onAllNamespaces: vi.fn() };
  const utils = render(
    <ReleasesTable result={result} namespace="shop" allNamespaces={false} selected={null} {...cb} {...extra} />,
  );
  return { ...cb, ...utils };
}

describe("ReleasesTable - states", () => {
  it("loading: a skeleton, no rows", () => {
    mount({ state: "loading" });
    expect(screen.getByTestId("helm-loading")).toBeTruthy();
    expect(screen.queryByTestId("helm-release-row-shop/web")).toBeNull();
  });

  it("populated: one row per release with the seven columns' text", () => {
    mount(OK);
    expect(screen.getByTestId("helm-releases-table").getAttribute("role")).toBe("grid");
    const row = screen.getByTestId("helm-release-row-shop/web");
    for (const t of ["web", "shop", "web-1.4.2", "2.3.1", "deployed", "7"]) expect(within(row).getAllByText(t).length).toBeGreaterThan(0);
    expect(screen.getByTestId("helm-release-row-shop/redis")).toBeTruthy();
    expect(screen.getByTestId("helm-release-row-shop/queue")).toBeTruthy();
  });

  it("status is never colour-only: text label + data-tone", () => {
    mount(OK);
    const failed = screen.getByTestId("helm-status-shop/redis");
    expect(failed.textContent).toMatch(/failed/);
    expect(failed.getAttribute("data-tone")).toBe("bad");
    expect(screen.getByTestId("helm-status-shop/web").getAttribute("data-tone")).toBe("ok");
    expect(screen.getByTestId("helm-status-shop/queue").getAttribute("data-tone")).toBe("warn");
  });

  it("empty: names the namespace and the Secret-driver tip", () => {
    mount({ state: "available", releases: [] });
    const e = screen.getByTestId("helm-empty");
    expect(e.textContent).toContain("No Helm releases in shop");
    expect(e.textContent).toMatch(/Secrets/);
    expect(e.textContent).toMatch(/all namespaces/);
  });

  it("empty with all namespaces says so", () => {
    mount({ state: "available", releases: [] }, { namespace: null, allNamespaces: true });
    expect(screen.getByTestId("helm-empty").textContent).toMatch(/all namespaces/i);
  });

  it.each(ALL_REASONS)("unavailable %s: title + the static hint + Retry; no rows", (reason) => {
    const { onRefresh } = mount({ state: "unavailable", reason, hint: hintOf(reason) });
    const box = screen.getByTestId("helm-unavailable");
    expect(box.getAttribute("data-reason")).toBe(reason);
    expect(box.textContent).toContain(reasonTitle(reason));
    expect(screen.getByTestId("helm-unavailable-hint").textContent).toBe(hintOf(reason));
    expect(screen.queryByTestId("helm-releases-table")).toBeNull();
    fireEvent.click(screen.getByTestId("helm-retry"));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("error (ipc boundary failure) shows a message and Retry", () => {
    const { onRefresh } = mount({ state: "error", message: "ipc down" });
    expect(screen.getByRole("alert").textContent).toContain("ipc down");
    fireEvent.click(screen.getByTestId("helm-retry"));
    expect(onRefresh).toHaveBeenCalled();
  });
});

describe("ReleasesTable - cap note (500)", () => {
  it("at the cap: 'more exist - narrow the namespace'", () => {
    mount({ state: "available", releases: manyReleaseRows(500) });
    expect(screen.getByTestId("helm-more-note").textContent).toMatch(/narrow the namespace/i);
  });
  it("below the cap: no note", () => {
    mount({ state: "available", releases: manyReleaseRows(499) });
    expect(screen.queryByTestId("helm-more-note")).toBeNull();
  });
});

describe("ReleasesTable - interaction", () => {
  it("click selects; selected row has aria-selected", () => {
    const { onSelect } = mount(OK, { selected: { namespace: "shop", name: "redis" } });
    expect(screen.getByTestId("helm-release-row-shop/redis").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("helm-release-row-shop/web").getAttribute("aria-selected")).not.toBe("true");
    fireEvent.click(screen.getByTestId("helm-release-row-shop/web"));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ name: "web", namespace: "shop", revision: 7 }));
  });

  it("Enter on a row selects it; ArrowDown moves focus to the next row", () => {
    const { onSelect } = mount(OK);
    const web = screen.getByTestId("helm-release-row-shop/web");
    web.focus();
    fireEvent.keyDown(web, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(web, { key: "ArrowDown" });
    const rows = screen.getAllByTestId(/^helm-release-row-/);
    expect(document.activeElement).toBe(rows[1]);
  });

  it("the all-namespaces checkbox reports the new value", () => {
    const { onAllNamespaces } = mount(OK);
    fireEvent.click(screen.getByTestId("helm-all-ns"));
    expect(onAllNamespaces).toHaveBeenCalledWith(true);
  });

  it("Refresh calls onRefresh", () => {
    const { onRefresh } = mount(OK);
    fireEvent.click(screen.getByTestId("helm-refresh"));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("sorting by a header toggles asc/desc", () => {
    mount(OK);
    const names = () => screen.getAllByTestId(/^helm-release-row-/).map((r) => r.getAttribute("data-testid"));
    fireEvent.click(screen.getByTestId("helm-sort-name"));
    const first = names();
    fireEvent.click(screen.getByTestId("helm-sort-name"));
    expect(names()).toEqual([...first].reverse());
  });
});

describe("ReleasesTable - untrusted text (NIT-5)", () => {
  it("renders hostile names / charts as inert text", () => {
    const { container } = mount({ state: "available", releases: RELEASES_EVIL.state === "available" ? RELEASES_EVIL.releases : [] });
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
  });
});
