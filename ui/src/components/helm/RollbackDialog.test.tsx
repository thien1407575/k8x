/**
 * CS-33 slice 33-3a acceptance - `components/helm/RollbackDialog.tsx` (DECISIONS A3 plan summary,
 * A8 typed name; ui-ux.md sections 5/6). Planner-owned - READ-ONLY for implementers.
 *
 * Contract (the existing MutationDialog pattern, specialised for Helm):
 *   export default function RollbackDialog(props: {
 *     clusterId: string;
 *     action: "rollback" | "uninstall";
 *     release: ReleaseRef;
 *     revision?: number;                         // rollback target
 *     api?: Pick<HelmApi, "prepare" | "execute">;
 *     onClose: () => void;                       // Cancel / Close
 *     onDone?: () => void;                       // after a succeeded execute (refresh the list)
 *   }): JSX.Element
 * Flow: mount -> api.prepare(clusterId, { action, release, revision }) ONCE -> plan view ->
 * Confirm -> api.execute(clusterId, plan.confirmId, typedName | null) ONCE (single use; double
 * click = one call).
 * Test ids: helm-dialog (role "dialog" for rollback, "alertdialog" for uninstall), helm-loading,
 * helm-dialog-context, helm-dialog-revision, helm-dialog-chart, helm-dialog-summary,
 * helm-dialog-rbac, helm-dialog-uninspected, helm-dialog-typed (input), helm-dialog-confirm,
 * helm-dialog-cancel, helm-dialog-result (data-state), helm-unavailable (+ -hint).
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import RollbackDialog from "./RollbackDialog";
import {
  CONFIRM_ID,
  CONTEXT,
  EXEC_BUSY,
  EXEC_FAILED,
  EXEC_OK,
  HOSTILE,
  PLAN_HOSTILE_CHART,
  PLAN_ROLLBACK,
  PLAN_UNINSTALL,
  deferred,
  unavailable,
} from "../../lib/helm/fixtures";
import type { HelmExecuteResult, HelmPrepareResult } from "../../lib/api";

const REL = { namespace: "shop", name: "web" };

function mount(opts: { action?: "rollback" | "uninstall"; prepare?: HelmPrepareResult; execute?: HelmExecuteResult | Promise<HelmExecuteResult> } = {}) {
  const action = opts.action ?? "rollback";
  const api = {
    prepare: vi.fn(async () => opts.prepare ?? (action === "rollback" ? PLAN_ROLLBACK : PLAN_UNINSTALL)),
    execute: vi.fn(async () => opts.execute ?? EXEC_OK),
  };
  const cb = { onClose: vi.fn(), onDone: vi.fn() };
  const utils = render(<RollbackDialog clusterId="c1" action={action} release={REL} revision={action === "rollback" ? 6 : undefined} api={api} {...cb} />);
  return { api, ...cb, ...utils };
}

const ready = () => screen.findByTestId("helm-dialog-confirm");

describe("RollbackDialog - plan (A3)", () => {
  it("prepares exactly once with the request, shows loading first", async () => {
    const { api } = mount();
    expect(screen.getByTestId("helm-loading")).toBeTruthy();
    await ready();
    expect(api.prepare).toHaveBeenCalledTimes(1);
    expect(api.prepare).toHaveBeenCalledWith("c1", { action: "rollback", release: REL, revision: 6 });
  });

  it("shows the window context, target revision, chart and status", async () => {
    mount();
    await ready();
    expect(screen.getByTestId("helm-dialog-context").textContent).toContain(CONTEXT);
    expect(screen.getByTestId("helm-dialog-revision").textContent).toContain("6");
    expect(screen.getByTestId("helm-dialog-chart").textContent).toContain("web-1.4.1");
    expect(screen.getByTestId("helm-dialog").getAttribute("role")).toBe("dialog");
  });

  it("A3: shows the plan summary - totals, kinds, outside-namespace, cluster-scoped, RBAC, uninspected", async () => {
    mount();
    await ready();
    const s = screen.getByTestId("helm-dialog-summary").textContent ?? "";
    expect(s).toContain("8");
    expect(s).toMatch(/Deployment/);
    expect(s).toMatch(/Service/);
    expect(s).toMatch(/outside/i);
    expect(s).toMatch(/cluster-scoped/i);
    expect(screen.getByTestId("helm-dialog-rbac").textContent).toMatch(/RBAC|Role/);
    expect(screen.getByTestId("helm-dialog-uninspected").textContent).toContain("3");
  });

  it("no RBAC warning when the plan has none", async () => {
    const plan = PLAN_ROLLBACK;
    if (plan.state !== "ready") throw new Error("fixture");
    mount({ prepare: { state: "ready", plan: { ...plan.plan, summary: { ...plan.plan.summary, rbac: false, uninspected: 0 } } } });
    await ready();
    expect(screen.queryByTestId("helm-dialog-rbac")).toBeNull();
    expect(screen.queryByTestId("helm-dialog-uninspected")).toBeNull();
  });

  it("hostile chart / status text is inert (NIT-5)", async () => {
    const { container } = mount({ prepare: PLAN_HOSTILE_CHART });
    await ready();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
  });

  it("prepare unavailable: static hint, no Confirm", async () => {
    mount({ prepare: unavailable<HelmPrepareResult>("releaseNotFound") });
    expect((await screen.findByTestId("helm-unavailable")).getAttribute("data-reason")).toBe("releaseNotFound");
    expect(screen.queryByTestId("helm-dialog-confirm")).toBeNull();
  });
});

describe("RollbackDialog - rollback confirm", () => {
  it("no typed name for rollback; Confirm executes once with the ticket and null name", async () => {
    const { api } = mount();
    const btn = await ready();
    expect(screen.queryByTestId("helm-dialog-typed")).toBeNull();
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(api.execute).toHaveBeenCalledTimes(1));
    expect(api.execute).toHaveBeenCalledWith("c1", CONFIRM_ID, null);
  });

  it("succeeded: result shown and onDone called once", async () => {
    const { onDone } = mount();
    fireEvent.click(await ready());
    await waitFor(() => expect(screen.getByTestId("helm-dialog-result").getAttribute("data-state")).toBe("succeeded"));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("Confirm is disabled while executing", async () => {
    const d = deferred<HelmExecuteResult>();
    const { api } = mount();
    api.execute.mockImplementationOnce(() => d.promise);
    const btn = await ready();
    fireEvent.click(btn);
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(true));
    await act(async () => d.resolve(EXEC_OK));
  });

  it("failed: reason title + static hint, no onDone", async () => {
    const { onDone } = mount({ execute: EXEC_FAILED });
    fireEvent.click(await ready());
    await waitFor(() => expect(screen.getByTestId("helm-dialog-result").getAttribute("data-state")).toBe("failed"));
    expect(screen.getByTestId("helm-dialog-result").textContent).toContain("static hint for timeout");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("busy: shows the hint; the ticket was not consumed so Confirm can be pressed again", async () => {
    const { api } = mount({ execute: EXEC_BUSY });
    const btn = await ready();
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId("helm-dialog-result").getAttribute("data-state")).toBe("busy"));
    expect(screen.getByTestId("helm-dialog-result").textContent).toContain("static busy hint");
    expect((screen.getByTestId("helm-dialog-confirm") as HTMLButtonElement).disabled).toBe(false);
    api.execute.mockResolvedValueOnce(EXEC_OK);
    fireEvent.click(screen.getByTestId("helm-dialog-confirm"));
    await waitFor(() => expect(api.execute).toHaveBeenCalledTimes(2));
  });

  it("Cancel closes without executing", async () => {
    const { api, onClose } = mount();
    await ready();
    fireEvent.click(screen.getByTestId("helm-dialog-cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.execute).not.toHaveBeenCalled();
  });

  it("Escape closes without executing", async () => {
    const { api, onClose } = mount();
    await ready();
    fireEvent.keyDown(screen.getByTestId("helm-dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(api.execute).not.toHaveBeenCalled();
  });
});

describe("RollbackDialog - uninstall (A8 typed name)", () => {
  it("is an alertdialog; the typed-name field is focused; Confirm disabled until the exact name", async () => {
    mount({ action: "uninstall" });
    const btn = (await ready()) as HTMLButtonElement;
    expect(screen.getByTestId("helm-dialog").getAttribute("role")).toBe("alertdialog");
    const input = screen.getByTestId("helm-dialog-typed") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect(btn.disabled).toBe(true);
    for (const wrong of ["we", "Web", "web ", " web", "web-1", "shop/web"]) {
      fireEvent.change(input, { target: { value: wrong } });
      expect(btn.disabled).toBe(true);
    }
    fireEvent.change(input, { target: { value: "web" } });
    expect(btn.disabled).toBe(false);
  });

  it("executes with the typed name, once", async () => {
    const { api } = mount({ action: "uninstall" });
    const btn = await ready();
    fireEvent.change(screen.getByTestId("helm-dialog-typed"), { target: { value: "web" } });
    fireEvent.click(btn);
    await waitFor(() => expect(api.execute).toHaveBeenCalledWith("c1", CONFIRM_ID, "web"));
    expect(api.execute).toHaveBeenCalledTimes(1);
  });

  it("Enter in the typed field with a wrong name does not execute", async () => {
    const { api } = mount({ action: "uninstall" });
    await ready();
    const input = screen.getByTestId("helm-dialog-typed");
    fireEvent.change(input, { target: { value: "nope" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(api.execute).not.toHaveBeenCalled();
  });

  it("uninstall request carries no revision", async () => {
    const { api } = mount({ action: "uninstall" });
    await ready();
    expect(api.prepare).toHaveBeenCalledWith("c1", { action: "uninstall", release: REL, revision: null });
  });
});
