/**
 * CS-33 slice 33-3a acceptance - `components/helm/HelmPanel.tsx` (the tab in `main`; ui-ux.md
 * section 1). Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export default function HelmPanel(props: {
 *     clusterId: string;
 *     context: string;                           // the window's pinned kube context (banner)
 *     namespace: string | null;                  // the namespace picker's value; null = all
 *     api?: HelmApi;                             // default: defaultHelmApi
 *     onOpenInEditor?: (text: string) => void;
 *   }): JSX.Element
 * Test ids: helm-panel, helm-panel-banner (contains the context), plus ReleasesTable and
 * ReleaseInspector ids. A row click opens the inspector beside the table; the all-namespaces
 * checkbox re-lists with namespace null; Refresh re-lists; closing the inspector removes it.
 * No Storage use.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import HelmPanel from "./HelmPanel";
import { EXEC_OK, HISTORY_OK, MANIFEST_OK, PLAN_ROLLBACK, RELEASES_OK, VALUES_OK, hintOf } from "../../lib/helm/fixtures";
import type { HelmReleasesResult } from "../../lib/api";

function makeApi(list: HelmReleasesResult = RELEASES_OK) {
  return {
    list: vi.fn(async () => list),
    history: vi.fn(async () => HISTORY_OK),
    values: vi.fn(async () => VALUES_OK),
    manifest: vi.fn(async () => MANIFEST_OK),
    prepare: vi.fn(async () => PLAN_ROLLBACK),
    execute: vi.fn(async () => EXEC_OK),
  };
}
const mount = (api = makeApi(), namespace: string | null = "shop") =>
  render(<HelmPanel clusterId="c1" context="prod-eu-west" namespace={namespace} api={api} />);

afterEach(() => vi.restoreAllMocks());

describe("HelmPanel", () => {
  it("shows the cluster banner and lists releases of the namespace", async () => {
    const api = makeApi();
    mount(api);
    expect(screen.getByTestId("helm-panel-banner").textContent).toContain("prod-eu-west");
    await screen.findByTestId("helm-release-row-shop/web");
    expect(api.list).toHaveBeenCalledWith("c1", "shop");
  });

  it("toggling all namespaces re-lists with null", async () => {
    const api = makeApi();
    mount(api);
    await screen.findByTestId("helm-release-row-shop/web");
    fireEvent.click(screen.getByTestId("helm-all-ns"));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith("c1", null));
  });

  it("Refresh re-lists", async () => {
    const api = makeApi();
    mount(api);
    await screen.findByTestId("helm-release-row-shop/web");
    fireEvent.click(screen.getByTestId("helm-refresh"));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
  });

  it("selecting a row opens the inspector; values load for that release; only that tab", async () => {
    const api = makeApi();
    mount(api);
    fireEvent.click(await screen.findByTestId("helm-release-row-shop/redis"));
    expect(await screen.findByTestId("helm-inspector")).toBeTruthy();
    await screen.findByTestId("helm-values-text");
    expect(api.values).toHaveBeenCalledWith("c1", { namespace: "shop", name: "redis" }, null);
    expect(api.history).not.toHaveBeenCalled();
    expect(api.manifest).not.toHaveBeenCalled();
  });

  it("a succeeded rollback re-lists the releases", async () => {
    const api = makeApi();
    mount(api);
    fireEvent.click(await screen.findByTestId("helm-release-row-shop/web"));
    fireEvent.click(await screen.findByTestId("helm-tab-history"));
    fireEvent.click(await screen.findByTestId("helm-rollback-6"));
    fireEvent.click(await screen.findByTestId("helm-dialog-confirm"));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
  });

  it("unavailable (notInstalled): the state with its hint; no inspector", async () => {
    const api = makeApi({ state: "unavailable", reason: "notInstalled", hint: hintOf("notInstalled") });
    mount(api);
    expect((await screen.findByTestId("helm-unavailable")).getAttribute("data-reason")).toBe("notInstalled");
    expect(screen.queryByTestId("helm-inspector")).toBeNull();
  });

  it("does not use localStorage / sessionStorage", async () => {
    const get = vi.spyOn(Storage.prototype, "getItem");
    const set = vi.spyOn(Storage.prototype, "setItem");
    mount();
    await screen.findByTestId("helm-release-row-shop/web");
    fireEvent.click(screen.getByTestId("helm-release-row-shop/web"));
    await screen.findByTestId("helm-values-text");
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });
});
