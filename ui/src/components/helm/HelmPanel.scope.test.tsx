/**
 * CS-53 (G1 fix round 1, item 2) acceptance — the TAB owns the Helm scope and
 * the release selection (design.md §1a/§1c). `HelmPanel` gets optional
 * controlled props; without them it keeps today's local behaviour (the
 * existing `HelmPanel*.test.tsx` stay green). Planner-owned, READ-ONLY.
 *
 * New optional props (controlled mode = `onScope` and `onSelect` given):
 *   namespace: string | null       "*" and null both mean all namespaces
 *   selected?: ReleaseRef | null   the release selected in the tab target
 *   onSelect?: (ref: ReleaseRef | null) => void
 *   onScope?: (namespace: string) => void   "*" = all namespaces
 *
 * Fails today: `onScope`/`onSelect`/`selected` do not exist and "*" is passed
 * to the list call as a namespace.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import HelmPanel from "./HelmPanel";
import { EXEC_OK, HISTORY_OK, MANIFEST_OK, PLAN_ROLLBACK, RELEASES_OK, VALUES_OK } from "../../lib/helm/fixtures";

function makeApi() {
  return {
    list: vi.fn(async () => RELEASES_OK),
    history: vi.fn(async () => HISTORY_OK),
    values: vi.fn(async () => VALUES_OK),
    manifest: vi.fn(async () => MANIFEST_OK),
    prepare: vi.fn(async () => PLAN_ROLLBACK),
    execute: vi.fn(async () => EXEC_OK),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("HelmPanel — tab-owned scope and selection", () => {
  it("'*' lists all namespaces (null to the API), not a namespace called '*'", async () => {
    const api = makeApi();
    render(<HelmPanel clusterId="c1" context="ctx" namespace="*" api={api} />);
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("c1", null));
    expect(api.list).not.toHaveBeenCalledWith("c1", "*");
  });

  it("the all-namespaces toggle asks the tab to re-scope and does NOT widen the list locally", async () => {
    const api = makeApi();
    const onScope = vi.fn();
    render(<HelmPanel clusterId="c1" context="ctx" namespace="shop" api={api} onScope={onScope} onSelect={vi.fn()} selected={null} />);
    await screen.findByTestId("helm-release-row-shop/web");
    fireEvent.click(screen.getByTestId("helm-all-ns"));
    expect(onScope).toHaveBeenCalledWith("*");
    // the tab (parent) has not re-scoped, so the panel still lists "shop" only
    expect(api.list).not.toHaveBeenCalledWith("c1", null);
  });

  it("re-lists in the new scope when the tab namespace changes", async () => {
    const api = makeApi();
    const { rerender } = render(<HelmPanel clusterId="c1" context="ctx" namespace="shop" api={api} onScope={vi.fn()} onSelect={vi.fn()} selected={null} />);
    await screen.findByTestId("helm-release-row-shop/web");
    rerender(<HelmPanel clusterId="c1" context="ctx" namespace="*" api={api} onScope={vi.fn()} onSelect={vi.fn()} selected={null} />);
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith("c1", null));
  });

  it("a row click reports the selection to the tab; it does not open the inspector by itself", async () => {
    const api = makeApi();
    const onSelect = vi.fn();
    render(<HelmPanel clusterId="c1" context="ctx" namespace="shop" api={api} onScope={vi.fn()} onSelect={onSelect} selected={null} />);
    fireEvent.click(await screen.findByTestId("helm-release-row-shop/redis"));
    expect(onSelect).toHaveBeenCalledWith({ namespace: "shop", name: "redis" });
    expect(screen.queryByTestId("helm-inspector")).toBeNull();
  });

  it("the inspector follows the `selected` prop (a release restored from the tab target)", async () => {
    const api = makeApi();
    render(
      <HelmPanel clusterId="c1" context="ctx" namespace="shop" api={api} onScope={vi.fn()} onSelect={vi.fn()} selected={{ namespace: "shop", name: "redis" }} />,
    );
    expect(await screen.findByTestId("helm-inspector")).toBeTruthy();
    await waitFor(() => expect(api.values).toHaveBeenCalledWith("c1", { namespace: "shop", name: "redis" }, null));
  });
});
