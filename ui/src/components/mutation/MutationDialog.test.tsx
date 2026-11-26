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
  // Pod delete dialogs may re-prepare as force delete (new ticket c-8).
  const prepare = vi.fn(async (args: { action: MutationPlan["action"] }) =>
    args.action.type === "forceDelete" ? { ...plan, action: args.action, confirmId: "c-8" } : plan,
  );
  const execute = vi.fn(async (args: { clusterId: string; confirmId: string }) => {
    void args;
    return done ?? { action: plan.action, namespace: plan.namespace, name: plan.name };
  });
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

  it("Confirm needs the exact word delete, executes once, then shows Deleted", async () => {
    const f = fakes(podPlan());
    const onDone = vi.fn();
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={POD} kind="delete" {...f} onClose={() => undefined} onDone={onDone} />,
    );
    const input = (await screen.findByTestId("mutation-confirm-phrase")) as HTMLInputElement;
    expect(screen.getByLabelText("Type delete to confirm")).toBe(input);
    expect(confirm().disabled).toBe(true);
    // The object name is NOT the phrase any more (ruling 2026-11-15).
    for (const wrong of ["web-0", "dele", "DELETE", "Delete", "delete ", " delete", "force delete"]) {
      fireEvent.change(input, { target: { value: wrong } });
      expect(confirm().disabled, wrong).toBe(true);
    }
    fireEvent.change(input, { target: { value: "delete" } });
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
    fireEvent.change(await screen.findByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
    fireEvent.click(confirm());
    expect((await screen.findByTestId("mutation-error")).textContent).toContain("Conflict");
    expect(screen.queryByTestId("mutation-confirm") === null || confirm().disabled).toBe(true);
    fireEvent.click(screen.getByTestId("mutation-retry"));
    await waitFor(() => expect(f.prepare).toHaveBeenCalledTimes(2));
  });
});

describe("MutationDialog — typed confirmation option and force delete", () => {
  it("typedDeleteConfirm=false: delete needs Confirm only (after the dry-run), no phrase field", async () => {
    const f = fakes(podPlan());
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={POD} kind="delete" typedDeleteConfirm={false} {...f} onClose={() => undefined} />,
    );
    await screen.findByTestId("mutation-summary");
    expect(screen.queryByTestId("mutation-confirm-phrase")).toBeNull();
    expect(confirm().disabled).toBe(false);
    expect(f.execute).not.toHaveBeenCalled();
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toContain("Deleted"));
    expect(f.execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-7" });
  });

  it("pods offer Force delete: re-prepares as forceDelete and needs the phrase force delete", async () => {
    const f = fakes(podPlan());
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={POD} kind="delete" {...f} onClose={() => undefined} />,
    );
    await screen.findByTestId("mutation-summary");
    const force = screen.getByTestId("mutation-force") as HTMLInputElement;
    expect(force.type).toBe("checkbox");
    expect(force.checked).toBe(false);
    fireEvent.click(force);
    await waitFor(() =>
      expect(f.prepare).toHaveBeenLastCalledWith({ clusterId: "c1", target: POD, action: { type: "forceDelete" } }),
    );
    expect(f.prepare).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(screen.getByTestId("mutation-summary").textContent).toBe(
        "Force delete Pod web-0 in namespace shop on context kind",
      ),
    );
    expect(screen.getByTestId("mutation-blast").textContent).toContain(
      "Grace period 0: the pod is removed immediately, without a clean shutdown",
    );
    const input = screen.getByTestId("mutation-confirm-phrase") as HTMLInputElement;
    expect(screen.getByLabelText("Type force delete to confirm")).toBe(input);
    for (const wrong of ["delete", "force", "Force Delete", "force delete ", "force  delete"]) {
      fireEvent.change(input, { target: { value: wrong } });
      expect(confirm().disabled, wrong).toBe(true);
    }
    fireEvent.change(input, { target: { value: "force delete" } });
    expect(confirm().disabled).toBe(false);
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toContain("Deleted"));
    // Executes the force ticket (c-8), never the normal one (c-7).
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(f.execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-8" });
  });

  it("unchecking Force delete goes back to a normal delete review and the word delete", async () => {
    const f = fakes(podPlan());
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={POD} kind="delete" {...f} onClose={() => undefined} />,
    );
    await screen.findByTestId("mutation-summary");
    fireEvent.click(screen.getByTestId("mutation-force"));
    await waitFor(() => expect(f.prepare).toHaveBeenCalledTimes(2));
    await screen.findByLabelText("Type force delete to confirm");
    fireEvent.click(screen.getByTestId("mutation-force"));
    await waitFor(() =>
      expect(f.prepare).toHaveBeenLastCalledWith({ clusterId: "c1", target: POD, action: { type: "delete" } }),
    );
    await screen.findByLabelText("Type delete to confirm");
    fireEvent.change(screen.getByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
    fireEvent.click(confirm());
    await waitFor(() => expect(f.execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-7" }));
  });

  it("force delete always needs its phrase, even with the skip option on; other targets have no force option", async () => {
    const f = fakes(podPlan());
    const first = render(
      <MutationDialog clusterId="c1" contextName="kind" target={POD} kind="delete" typedDeleteConfirm={false} {...f} onClose={() => undefined} />,
    );
    await screen.findByTestId("mutation-summary");
    expect(confirm().disabled).toBe(false); // plain delete: Confirm only
    fireEvent.click(screen.getByTestId("mutation-force"));
    await screen.findByLabelText("Type force delete to confirm");
    expect(confirm().disabled).toBe(true);
    fireEvent.change(screen.getByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
    expect(confirm().disabled).toBe(true);
    fireEvent.change(screen.getByTestId("mutation-confirm-phrase"), { target: { value: "force delete" } });
    expect(confirm().disabled).toBe(false);
    first.unmount();

    for (const target of [DEPLOY, { ...POD, resource: "configmaps", name: "cm" }]) {
      const g = fakes(podPlan({ kind: "Deployment", name: target.name, controller: null }));
      const r = render(
        <MutationDialog clusterId="c1" contextName="kind" target={target} kind="delete" {...g} onClose={() => undefined} />,
      );
      await screen.findByTestId("mutation-summary");
      expect(screen.queryByTestId("mutation-force"), target.resource).toBeNull();
      r.unmount();
    }
  });
});

describe("MutationDialog — scale and restart", () => {
  it("scale: replicas → Review → shows current → target; Confirm only, no typed phrase", async () => {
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
    expect(screen.queryByTestId("mutation-confirm-phrase")).toBeNull();
    expect(confirm().disabled).toBe(false);
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toContain("Scaled"));
    expect(f.execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-7" });
  });

  it("scale: out-of-range or non-integer counts never prepare; 0 is Confirm only", async () => {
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
    // Ruling 2026-11-15: scale (even to 0) needs no typing, only Confirm after the dry-run.
    expect(screen.queryByTestId("mutation-confirm-phrase")).toBeNull();
    expect(confirm().disabled).toBe(false);
    fireEvent.click(confirm());
    await waitFor(() => expect(f.execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-7" }));
  });

  it("restart: Review step, then confirm without typed name, then Restart requested", async () => {
    const f = fakes(deployPlan({ type: "restart" }));
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={DEPLOY} kind="restart" {...f} onClose={() => undefined} />,
    );
    // CS-49: restart starts at a Review step; nothing is prepared on open.
    expect(f.prepare).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("mutation-review"));
    expect((await screen.findByTestId("mutation-summary")).textContent).toBe(
      "Restart Deployment api in namespace shop on context kind",
    );
    expect(f.prepare).toHaveBeenCalledWith({ clusterId: "c1", target: DEPLOY, action: { type: "restart" } });
    expect(screen.queryByTestId("mutation-confirm-phrase")).toBeNull();
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toContain("Restart requested"));
    expect(f.execute).toHaveBeenCalledTimes(1);
  });
});
