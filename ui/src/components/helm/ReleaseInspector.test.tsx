/**
 * CS-33 slice 33-3a acceptance - `components/helm/ReleaseInspector.tsx` (ui-ux.md sections 3/5/6;
 * NIT-9 serialized reads). Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export default function ReleaseInspector(props: {
 *     clusterId: string;
 *     release: ReleaseSummary;                   // header: name (ns) rev N
 *     api?: Pick<HelmApi, "history" | "values" | "manifest" | "prepare" | "execute">;
 *     onOpenInEditor?: (text: string) => void;   // forwarded to ManifestDocs
 *     onChanged?: () => void;                    // after a succeeded rollback / uninstall
 *     onClose?: () => void;
 *   }): JSX.Element
 * Test ids: helm-inspector, helm-inspector-title, helm-tab-values|manifest|history (role tab,
 * aria-selected), helm-tabpanel (role tabpanel), helm-uninstall, plus the child test ids.
 * Default tab = Values. Only the ACTIVE tab loads (useReleaseDetail).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import ReleaseInspector from "./ReleaseInspector";
import { HISTORY_OK, MANIFEST_OK, MANIFEST_TEXT, PLAN_ROLLBACK, PLAN_UNINSTALL, REL_WEB, VALUES_OK, deferred, unavailable, EXEC_OK } from "../../lib/helm/fixtures";
import type { HelmValuesResult } from "../../lib/api";

function makeApi() {
  return {
    history: vi.fn(async () => HISTORY_OK),
    values: vi.fn(async () => VALUES_OK),
    manifest: vi.fn(async () => MANIFEST_OK),
    prepare: vi.fn(async (_c: string, req: { action: string }) => (req.action === "rollback" ? PLAN_ROLLBACK : PLAN_UNINSTALL)),
    execute: vi.fn(async () => EXEC_OK),
  };
}
function mount(api = makeApi(), extra: Partial<ComponentProps<typeof ReleaseInspector>> = {}) {
  const cb = { onChanged: vi.fn(), onClose: vi.fn() };
  const utils = render(<ReleaseInspector clusterId="c1" release={REL_WEB} api={api} {...cb} {...extra} />);
  return { api, ...cb, ...utils };
}

describe("ReleaseInspector", () => {
  it("header shows name, namespace and revision; three tabs, Values selected", async () => {
    mount();
    const t = screen.getByTestId("helm-inspector-title").textContent ?? "";
    expect(t).toContain("web");
    expect(t).toContain("shop");
    expect(t).toContain("7");
    expect(screen.getByTestId("helm-tab-values").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("helm-tab-manifest").getAttribute("aria-selected")).toBe("false");
    expect(screen.getByRole("tablist")).toBeTruthy();
    expect(screen.getByTestId("helm-tabpanel").getAttribute("role")).toBe("tabpanel");
    await screen.findByTestId("helm-values-text");
  });

  it("NIT-9: only the active tab is fetched; history and manifest are NOT fired on mount", async () => {
    const { api } = mount();
    await screen.findByTestId("helm-values-text");
    expect(api.values).toHaveBeenCalledTimes(1);
    expect(api.values).toHaveBeenCalledWith("c1", { namespace: "shop", name: "web" }, null);
    expect(api.manifest).not.toHaveBeenCalled();
    expect(api.history).not.toHaveBeenCalled();
  });

  it("switching to Manifest then History loads each once, serialized", async () => {
    const { api } = mount();
    await screen.findByTestId("helm-values-text");
    fireEvent.click(screen.getByTestId("helm-tab-manifest"));
    await screen.findByTestId("helm-manifest-doc-1");
    fireEvent.click(screen.getByTestId("helm-tab-history"));
    await screen.findByTestId("helm-history-row-7");
    expect(api.manifest).toHaveBeenCalledTimes(1);
    expect(api.history).toHaveBeenCalledTimes(1);
  });

  it("NIT-9: a busy read shows the busy state with a Retry that re-fetches", async () => {
    vi.useFakeTimers();
    try {
      const api = makeApi();
      api.values.mockResolvedValue(unavailable<HelmValuesResult>("busy"));
      mount(api);
      await vi.advanceTimersByTimeAsync(5000);
      expect(screen.getByTestId("helm-unavailable").getAttribute("data-reason")).toBe("busy");
      api.values.mockResolvedValue(VALUES_OK);
      fireEvent.click(screen.getByTestId("helm-retry"));
      await vi.advanceTimersByTimeAsync(0);
      expect(screen.getByTestId("helm-values-text")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Open in editor forwards the manifest text", async () => {
    const onOpen = vi.fn();
    mount(makeApi(), { onOpenInEditor: onOpen });
    fireEvent.click(screen.getByTestId("helm-tab-manifest"));
    fireEvent.click(await screen.findByTestId("helm-manifest-open-editor"));
    expect(onOpen).toHaveBeenCalledWith(MANIFEST_TEXT);
  });

  it("History Rollback opens the dialog for that revision; success notifies onChanged", async () => {
    const { api, onChanged } = mount();
    fireEvent.click(screen.getByTestId("helm-tab-history"));
    fireEvent.click(await screen.findByTestId("helm-rollback-6"));
    expect(await screen.findByTestId("helm-dialog")).toBeTruthy();
    expect(api.prepare).toHaveBeenCalledWith("c1", { action: "rollback", release: { namespace: "shop", name: "web" }, revision: 6 });
    fireEvent.click(await screen.findByTestId("helm-dialog-confirm"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("Uninstall... opens the uninstall dialog (typed name required)", async () => {
    mount();
    fireEvent.click(screen.getByTestId("helm-uninstall"));
    expect((await screen.findByTestId("helm-dialog")).getAttribute("role")).toBe("alertdialog");
    expect(await screen.findByTestId("helm-dialog-typed")).toBeTruthy();
  });

  it("a slow values read keeps the header and tabs usable (loading in the panel only)", async () => {
    const d = deferred<HelmValuesResult>();
    const api = makeApi();
    api.values.mockImplementationOnce(() => d.promise);
    mount(api);
    expect(screen.getByTestId("helm-loading")).toBeTruthy();
    expect(screen.getByTestId("helm-uninstall")).toBeTruthy();
    d.resolve(VALUES_OK);
    await screen.findByTestId("helm-values-text");
  });
});
