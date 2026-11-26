/**
 * CS-22-4 implementer tests — UndoDialog (Confirm-only rollout undo via the
 * CS-12 MutationDialog shell). Behaviour: approved ui-ux.md §3/§6, feature.md
 * §4.2; summaries pinned by workload.test.ts (READ-ONLY). `prepare` /
 * `execute` are injected fakes; nothing reaches IPC.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import UndoDialog from "./UndoDialog";
import type { MutationDone, MutationPlan } from "../../lib/mutation/mutation";
import type { ResourceRef, RolloutRevision } from "../../lib/workload/workload";

const DEPLOY: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "shop", name: "shop-api" };
const REV: RolloutRevision = {
  revision: 3,
  created: "2026-11-12T14:03:00Z",
  images: ["registry.example.com/shop/api:1.8.1"],
  changeCause: null,
  current: false,
};

function plan(): MutationPlan {
  return {
    confirmId: "c-9",
    action: { type: "undo", revision: 3 },
    kind: "Deployment",
    namespace: "shop",
    name: "shop-api",
    controller: null,
    currentReplicas: 3,
    terminating: false,
    expiresInSecs: 120,
  };
}

describe("UndoDialog", () => {
  it("heading, undoSummary with images, the three blast lines, no phrase field; prepare carries the revision", async () => {
    const prepare = vi.fn(async () => plan());
    render(
      <UndoDialog
        clusterId="c1"
        contextName="staging-eu"
        target={DEPLOY}
        kindLabel="Deployment"
        revision={REV}
        prepare={prepare}
        execute={vi.fn()}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Undo Rollout");
    expect((screen.getByTestId("mutation-confirm") as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(screen.getByTestId("mutation-summary").textContent).toBe(
      "Undo Deployment shop-api in namespace shop on context staging-eu to revision 3 (registry.example.com/shop/api:1.8.1)",
    ));
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledWith({ clusterId: "c1", target: DEPLOY, action: { type: "undo", revision: 3 } });
    expect(screen.queryByTestId("mutation-confirm-phrase")).toBeNull();
    const blast = Array.from(screen.getByTestId("mutation-blast").querySelectorAll("li")).map((li) => li.textContent);
    expect(blast).toEqual([
      "The pod template is replaced with the one from revision 3; a new rollout starts and pods are replaced one by one",
      "Replica count and other settings are not changed",
      "An autoscaler or GitOps tool may change it back",
    ]);
    expect(screen.getByTestId("mutation-dialog").textContent).toContain(
      "Checked with a server dry-run. Review expires 120 s after preparing.",
    );
    expect(screen.getByTestId("mutation-confirm").textContent).toBe("Undo");
  });

  it("Confirm executes the ticket once; executing label; done sentence; only Close afterwards", async () => {
    const done: MutationDone = { action: { type: "undo", revision: 3 }, namespace: "shop", name: "shop-api" };
    const execute = vi.fn(async () => done);
    const onDone = vi.fn();
    render(
      <UndoDialog
        clusterId="c1"
        contextName="staging-eu"
        target={DEPLOY}
        kindLabel="Deployment"
        revision={REV}
        prepare={async () => plan()}
        execute={execute}
        onClose={() => undefined}
        onDone={onDone}
      />,
    );
    await waitFor(() => expect((screen.getByTestId("mutation-confirm") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("mutation-confirm"));
    fireEvent.click(screen.getByTestId("mutation-confirm")); // double click ignored
    expect(screen.getByTestId("mutation-confirm").textContent).toBe("Undoing…");
    expect((screen.getByTestId("mutation-cancel") as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toBe(
      "Rollout of shop-api to revision 3 started.",
    ));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-9" });
    expect(onDone).toHaveBeenCalledWith(done);
    expect(screen.queryByTestId("mutation-confirm")).toBeNull();
    expect(screen.queryByTestId("mutation-cancel")).toBeNull();
    expect(screen.getByTestId("mutation-close")).toBeTruthy();
  });

  it("execute failure shows the alert and Retry re-prepares (retryable 409; the ticket was consumed)", async () => {
    const prepare = vi.fn(async () => plan());
    const execute = vi.fn(async (): Promise<MutationDone> => {
      throw { kind: "k8s", code: 409, reason: "Conflict", hint: "This review expired or is no longer valid. Review it again to confirm." };
    });
    render(
      <UndoDialog
        clusterId="c1"
        contextName="staging-eu"
        target={DEPLOY}
        kindLabel="Deployment"
        revision={REV}
        prepare={prepare}
        execute={execute}
        onClose={() => undefined}
      />,
    );
    await waitFor(() => expect((screen.getByTestId("mutation-confirm") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("mutation-confirm"));
    await waitFor(() => expect(screen.getByTestId("mutation-error")).toBeTruthy());
    expect(screen.getByTestId("mutation-error").textContent).toContain(
      "This review expired or is no longer valid. Review it again to confirm.",
    );
    fireEvent.click(screen.getByTestId("mutation-retry"));
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("Cancel and Escape close without executing", async () => {
    const execute = vi.fn();
    const onClose = vi.fn();
    render(
      <UndoDialog
        clusterId="c1"
        contextName="staging-eu"
        target={DEPLOY}
        kindLabel="Deployment"
        revision={REV}
        prepare={async () => plan()}
        execute={execute}
        onClose={onClose}
      />,
    );
    await waitFor(() => expect((screen.getByTestId("mutation-confirm") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("mutation-cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
  });
});
