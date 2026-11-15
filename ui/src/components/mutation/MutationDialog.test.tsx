/**
 * CS-12-2 acceptance — MutationDialog (ui-shell D5 confirm for delete /
 * scale / restart; openspec/changes/cs-12-mutations/design.md §4.3).
 * Planner-owned — READ-ONLY for implementers. `prepare` / `execute` are
 * injected fakes; nothing reaches IPC.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import MutationDialog from "./MutationDialog";
import type { MutationDone, MutationPlan, ResourceRef } from "../../lib/mutation/mutation";

const POD: ResourceRef = { group: "", version: "v1", resource: "pods", namespace: "shop", name: "web-0" };
const DEPLOY: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "shop", name: "api" };
const CTX = "prod-<b>eu</b>";

function podPlan(over: Partial<MutationPlan> = {}): MutationPlan {
  return {
    confirmId: "c-7",
    action: { type: "delete" },
    kind: "Pod",
    namespace: "shop",
    name: "web-0",
    controller: { kind: "ReplicaSet", name: "web-7d9" },
    currentReplicas: null,
    terminating: false,
    expiresInSecs: 120,
    ...over,
  };
}

function deployPlan(action: MutationPlan["action"]): MutationPlan {
  return podPlan({ action, kind: "Deployment", name: "api", controller: null, currentReplicas: 3 });
}

function fakes(plan: MutationPlan, done?: MutationDone) {
  const prepare = vi.fn(async () => plan);
  const execute = vi.fn(async () => done ?? { action: plan.action, namespace: plan.namespace, name: plan.name });
  return { prepare, execute };
}

const dialog = () => screen.getByTestId("mutation-dialog");
const confirm = () => screen.getByTestId("mutation-confirm") as HTMLButtonElement;

describe("MutationDialog — delete", () => {
  it("prepares once and shows context, namespace and kind/name as text plus the blast radius", async () => {
    const f = fakes(podPlan());
    render(
      <MutationDialog clusterId="c1" contextName={CTX} target={POD} kind="delete" {...f} onClose={() => undefined} />,
    );
    expect(dialog().getAttribute("role")).toBe("dialog");
    const summary = await screen.findByTestId("mutation-summary");
    expect(summary.textContent).toBe(`Delete Pod web-0 in namespace shop on context ${CTX}`);
    expect(dialog().querySelector("b")).toBeNull(); // cluster strings are text, never HTML
    expect(within(screen.getByTestId("mutation-blast")).getByText("Managed by ReplicaSet web-7d9 — it may be recreated")).toBeTruthy();
    expect(f.prepare).toHaveBeenCalledTimes(1);
    expect(f.prepare).toHaveBeenCalledWith({ clusterId: "c1", target: POD, action: { type: "delete" } });
    expect(f.execute).not.toHaveBeenCalled();
  });

  it("Confirm needs the exact typed name, executes once, then shows Deleted", async () => {
    const f = fakes(podPlan());
    const onDone = vi.fn();
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={POD} kind="delete" {...f} onClose={() => undefined} onDone={onDone} />,
    );
    const input = (await screen.findByTestId("mutation-confirm-name")) as HTMLInputElement;
    expect(confirm().disabled).toBe(true);
    for (const wrong of ["web", "WEB-0", "web-0 ", " web-0"]) {
      fireEvent.change(input, { target: { value: wrong } });
      expect(confirm().disabled, wrong).toBe(true);
    }
    fireEvent.change(input, { target: { value: "web-0" } });
    expect(confirm().disabled).toBe(false);
    fireEvent.click(confirm());
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toContain("Deleted"));
    expect(screen.getByTestId("mutation-status").getAttribute("role")).toBe("status");
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(f.execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-7" });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("Cancel and Escape close without executing", async () => {
    const f = fakes(podPlan());
    const onClose = vi.fn();
    const { unmount } = render(
      <MutationDialog clusterId="c1" contextName="kind" target={POD} kind="delete" {...f} onClose={onClose} />,
    );
    await screen.findByTestId("mutation-summary");
    fireEvent.click(screen.getByTestId("mutation-cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
    expect(f.execute).not.toHaveBeenCalled();
  });

  it("a prepare error is an alert with no Confirm; an execute error offers Review again", async () => {
    const err = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: delete pods" };
    const prepare = vi.fn(async () => {
      throw err;
    });
    const execute = vi.fn();
    const first = render(
      <MutationDialog clusterId="c1" contextName="kind" target={POD} kind="delete" prepare={prepare} execute={execute} onClose={() => undefined} />,
    );
    const alert = await screen.findByTestId("mutation-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("Forbidden — check RBAC: delete pods");
    expect(screen.queryByTestId("mutation-confirm")).toBeNull();
    first.unmount();

    const conflict = { kind: "k8s", code: 409, reason: "Conflict", hint: "the object changed since it was reviewed" };
    const f = fakes(podPlan());
    f.execute.mockRejectedValueOnce(conflict);
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={POD} kind="delete" {...f} onClose={() => undefined} />,
    );
    fireEvent.change(await screen.findByTestId("mutation-confirm-name"), { target: { value: "web-0" } });
    fireEvent.click(confirm());
    expect((await screen.findByTestId("mutation-error")).textContent).toContain("Conflict");
    expect(screen.queryByTestId("mutation-confirm") === null || confirm().disabled).toBe(true);
    fireEvent.click(screen.getByTestId("mutation-retry"));
    await waitFor(() => expect(f.prepare).toHaveBeenCalledTimes(2));
  });
});

describe("MutationDialog — scale and restart", () => {
  it("scale: replicas → Review → shows current → target; no typed name above 0", async () => {
    const f = fakes(deployPlan({ type: "scale", replicas: 5 }));
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={DEPLOY} kind="scale" {...f} onClose={() => undefined} />,
    );
    expect(f.prepare).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("mutation-replicas"), { target: { value: "5" } });
    fireEvent.click(screen.getByTestId("mutation-review"));
    await waitFor(() =>
      expect(f.prepare).toHaveBeenCalledWith({ clusterId: "c1", target: DEPLOY, action: { type: "scale", replicas: 5 } }),
    );
    expect((await screen.findByTestId("mutation-summary")).textContent).toContain("from 3 to 5 replicas");
    expect(screen.queryByTestId("mutation-confirm-name")).toBeNull();
    expect(confirm().disabled).toBe(false);
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toContain("Scaled"));
    expect(f.execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-7" });
  });

  it("scale: out-of-range or non-integer counts never prepare; 0 needs the typed name", async () => {
    const f = fakes(deployPlan({ type: "scale", replicas: 0 }));
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={DEPLOY} kind="scale" {...f} onClose={() => undefined} />,
    );
    const replicas = screen.getByTestId("mutation-replicas");
    const review = () => screen.getByTestId("mutation-review") as HTMLButtonElement;
    for (const bad of ["", "-1", "1001", "2.5", "abc"]) {
      fireEvent.change(replicas, { target: { value: bad } });
      expect(review().disabled, bad).toBe(true);
    }
    expect(f.prepare).not.toHaveBeenCalled();
    fireEvent.change(replicas, { target: { value: "0" } });
    fireEvent.click(review());
    await screen.findByTestId("mutation-summary");
    expect(screen.getByTestId("mutation-blast").textContent).toContain("Scaling to 0 stops every pod");
    expect(confirm().disabled).toBe(true);
    fireEvent.change(screen.getByTestId("mutation-confirm-name"), { target: { value: "api" } });
    expect(confirm().disabled).toBe(false);
  });

  it("restart: prepares on open, confirm without typed name, then Restart requested", async () => {
    const f = fakes(deployPlan({ type: "restart" }));
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={DEPLOY} kind="restart" {...f} onClose={() => undefined} />,
    );
    expect((await screen.findByTestId("mutation-summary")).textContent).toBe(
      "Restart Deployment api in namespace shop on context kind",
    );
    expect(f.prepare).toHaveBeenCalledWith({ clusterId: "c1", target: DEPLOY, action: { type: "restart" } });
    expect(screen.queryByTestId("mutation-confirm-name")).toBeNull();
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toContain("Restart requested"));
    expect(f.execute).toHaveBeenCalledTimes(1);
  });
});
