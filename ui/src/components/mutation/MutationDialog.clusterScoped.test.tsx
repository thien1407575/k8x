/**
 * CS-28-3 acceptance — MutationDialog cluster-scoped variants A/B/C + the Q3
 * notice (openspec/changes/cs-28-cluster-scoped-delete/ui-ux.md §2–4, §6;
 * design.md §4.3; mockup.html approved by the maintainer 2026-11-19).
 *
 * Implementer-written under tasks.md 28-3 "new `*.test.tsx` by the
 * implementer": the planner's dialog tests were gated on the mockup approval
 * (design-review.md conditions); the gate passed 2026-11-19 and the tests
 * must exist before 28-3 runs. `prepare` / `execute` are injected fakes;
 * nothing reaches IPC. The CS-12 namespaced contract stays pinned by
 * `MutationDialog.test.tsx` (READ-ONLY, unedited).
 *
 * Contract notes:
 *   - cluster scope = `target.namespace` null/"" (the backend PROVES it from
 *     discovery; the dialog only adapts copy);
 *   - variant A: title `Delete <Kind> <name>?`, rows Cluster/Kind/Name, the
 *     line `Cluster-scoped object (not in any namespace)` replaces the
 *     namespace row; typed phrase `delete`; Confirm label `Delete`;
 *   - variant B: + warning block (role=alert, icon + text) with the ui-ux §3
 *     impact line; Confirm label `Delete <Kind>` (`Delete CRD` for
 *     CustomResourceDefinition); the phrase stays `delete` (Q2 ruling —
 *     never the object name);
 *   - cluster delete ALWAYS needs the typed word: the DECISIONS #40 skip
 *     option (`typedDeleteConfirm=false`) applies to namespaced delete only;
 *   - variant C: the backend's static protected refusal renders
 *     `This object is protected and cannot be deleted from k8x.` — Close
 *     only, no Confirm / Review again;
 *   - after delete: `Deleted`, or `Terminating` for a Namespace; deleting the
 *     window's pinned namespace (`pinnedNamespace` prop, CS-27/Q3) shows the
 *     dismissible one-line notice; `onDone` still fires (App resets the pin).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import MutationDialog from "./MutationDialog";
import type { MutationDone, MutationPlan, ResourceRef } from "../../lib/mutation/mutation";

const CTX = "prod-<b>eu</b>";
const SC: ResourceRef = { group: "storage.k8s.io", version: "v1", resource: "storageclasses", namespace: null, name: "fast-ssd" };
const NS: ResourceRef = { group: "", version: "v1", resource: "namespaces", namespace: null, name: "team-a" };
const PROTECTED_NS: ResourceRef = { ...NS, name: "kube-system" };

/** Cluster plan: frozen shape D3 — namespace "", controller/currentReplicas null. */
function clusterPlan(target: ResourceRef, kind: string, over: Partial<MutationPlan> = {}): MutationPlan {
  return {
    confirmId: "c-9",
    action: { type: "delete" },
    kind,
    namespace: "",
    name: target.name,
    controller: null,
    currentReplicas: null,
    terminating: false,
    expiresInSecs: 120,
    ...over,
  };
}

function fakes(plan: MutationPlan, done?: MutationDone) {
  const prepare = vi.fn(async () => plan);
  const execute = vi.fn(async () => done ?? { action: plan.action, namespace: plan.namespace, name: plan.name });
  return { prepare, execute };
}

const dialog = () => screen.getByTestId("mutation-dialog");
const confirm = () => screen.getByTestId("mutation-confirm") as HTMLButtonElement;
const summary = () => screen.getByTestId("mutation-summary");

describe("MutationDialog — cluster variant A (ordinary kind)", () => {
  it("prepares once; Cluster/Kind/Name rows and the cluster-scoped line replace the namespace; text only", async () => {
    const f = fakes(clusterPlan(SC, "StorageClass"));
    render(
      <MutationDialog clusterId="c1" contextName={CTX} target={SC} kind="delete" {...f} onClose={() => undefined} />,
    );
    await screen.findByTestId("mutation-summary");
    expect(screen.getByText("Delete StorageClass fast-ssd?")).toBeTruthy();
    const s = summary();
    expect(within(s).getByText("Cluster")).toBeTruthy();
    expect(within(s).getByText(CTX)).toBeTruthy();
    expect(within(s).getByText("Kind")).toBeTruthy();
    expect(within(s).getByText("StorageClass")).toBeTruthy();
    expect(within(s).getByText("Name")).toBeTruthy();
    expect(within(s).getByText("fast-ssd")).toBeTruthy();
    expect(within(s).getByText("Cluster-scoped object (not in any namespace)")).toBeTruthy();
    // No Namespace row and no "in namespace" copy anywhere in the dialog.
    expect(within(s).queryByText("Namespace")).toBeNull();
    expect(dialog().textContent).not.toContain("in namespace");
    expect(dialog().querySelector("b")).toBeNull(); // cluster strings are text, never HTML
    expect(f.prepare).toHaveBeenCalledTimes(1);
    expect(f.prepare).toHaveBeenCalledWith({ clusterId: "c1", target: SC, action: { type: "delete" } });
    expect(screen.queryByTestId("mutation-force")).toBeNull(); // never force for cluster-scoped
    expect(f.execute).not.toHaveBeenCalled();
  });

  it("Confirm needs the exact word delete, executes once, then shows Deleted", async () => {
    const f = fakes(clusterPlan(SC, "StorageClass"));
    const onDone = vi.fn();
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={SC} kind="delete" {...f} onClose={() => undefined} onDone={onDone} />,
    );
    const input = (await screen.findByTestId("mutation-confirm-phrase")) as HTMLInputElement;
    expect(screen.getByLabelText("Type delete to confirm")).toBe(input);
    expect(confirm().disabled).toBe(true);
    expect(confirm().textContent).toBe("Delete");
    for (const wrong of ["fast-ssd", "dele", "DELETE", "Delete", "delete ", " delete"]) {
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
    expect(f.execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-9" });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("cluster delete always needs the phrase, even with typedDeleteConfirm=false (skip option is namespaced-only)", async () => {
    const f = fakes(clusterPlan(SC, "StorageClass"));
    render(
      <MutationDialog
        clusterId="c1"
        contextName="kind"
        target={SC}
        kind="delete"
        typedDeleteConfirm={false}
        {...f}
        onClose={() => undefined}
      />,
    );
    const input = (await screen.findByTestId("mutation-confirm-phrase")) as HTMLInputElement;
    expect(screen.getByLabelText("Type delete to confirm")).toBe(input);
    expect(confirm().disabled).toBe(true);
    fireEvent.change(input, { target: { value: "delete" } });
    expect(confirm().disabled).toBe(false);
    expect(f.execute).not.toHaveBeenCalled();
  });
});

describe("MutationDialog — cluster variant B (high-impact kinds)", () => {
  const cases: { label: string; target: ResourceRef; kind: string; line: string; button: string }[] = [
    {
      label: "namespace",
      target: NS,
      kind: "Namespace",
      line: "Deletes the namespace and everything inside it (workloads, services, secrets, volumes claims).",
      button: "Delete Namespace",
    },
    {
      label: "crd",
      target: { group: "apiextensions.k8s.io", version: "v1", resource: "customresourcedefinitions", namespace: null, name: "widgets.example.io" },
      kind: "CustomResourceDefinition",
      line: "Deletes this resource type and every custom resource of it in every namespace.",
      button: "Delete CRD",
    },
    {
      label: "node",
      target: { group: "", version: "v1", resource: "nodes", namespace: null, name: "worker-2" },
      kind: "Node",
      line: "Removes the Node object. Pods on it are evicted and rescheduled; the machine itself is not touched.",
      button: "Delete Node",
    },
    {
      label: "volume",
      target: { group: "", version: "v1", resource: "persistentvolumes", namespace: null, name: "pv-1" },
      kind: "PersistentVolume",
      line: "Deletes the PersistentVolume object. Data may be lost depending on its reclaim policy.",
      button: "Delete PersistentVolume",
    },
    {
      label: "webhook",
      target: { group: "admissionregistration.k8s.io", version: "v1", resource: "validatingwebhookconfigurations", namespace: null, name: "v" },
      kind: "ValidatingWebhookConfiguration",
      line: "Removing an admission webhook changes what the API server accepts. It may also unblock or break workloads.",
      button: "Delete ValidatingWebhookConfiguration",
    },
    {
      label: "apiService",
      target: { group: "apiregistration.k8s.io", version: "v1", resource: "apiservices", namespace: null, name: "v1beta1.metrics.k8s.io" },
      kind: "APIService",
      line: "Removing an APIService can make an aggregated API (for example metrics) unavailable.",
      button: "Delete APIService",
    },
    {
      label: "accessControl",
      target: { group: "rbac.authorization.k8s.io", version: "v1", resource: "clusterroles", namespace: null, name: "scratch-reader" },
      kind: "ClusterRole",
      line: "Removing a role or binding can lock users or workloads out.",
      button: "Delete ClusterRole",
    },
  ];

  for (const c of cases) {
    it(`${c.label}: warning block with the impact line; label ${c.button}; phrase stays delete`, async () => {
      const f = fakes(clusterPlan(c.target, c.kind));
      const r = render(
        <MutationDialog clusterId="c1" contextName="kind" target={c.target} kind="delete" {...f} onClose={() => undefined} />,
      );
      await screen.findByTestId("mutation-summary");
      const warning = screen.getByTestId("mutation-cluster-impact");
      expect(warning.getAttribute("role")).toBe("alert");
      expect(warning.textContent).toContain(c.line);
      expect(confirm().textContent).toBe(c.button);
      const input = screen.getByTestId("mutation-confirm-phrase") as HTMLInputElement;
      // Q2 ruling: the object name is NOT the phrase — only `delete` confirms.
      fireEvent.change(input, { target: { value: c.target.name } });
      expect(confirm().disabled).toBe(true);
      fireEvent.change(input, { target: { value: "delete" } });
      expect(confirm().disabled).toBe(false);
      fireEvent.click(confirm());
      await waitFor(() => expect(f.execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-9" }));
      r.unmount();
    });
  }

  it("a namespace reports Terminating; a terminating namespace keeps the CS-12 note", async () => {
    const f = fakes(clusterPlan(NS, "Namespace", { terminating: true }));
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={NS} kind="delete" {...f} onClose={() => undefined} />,
    );
    await screen.findByTestId("mutation-summary");
    expect(screen.getByTestId("mutation-blast").textContent).toContain("Already being deleted");
    fireEvent.change(screen.getByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toContain("Terminating"));
  });
});

describe("MutationDialog — cluster variant C (backend protected refusal)", () => {
  const refusal = { kind: "invalid", message: "`name` is a protected system object — k8x does not delete it" };

  it("shows the static protected message with Close only; never executes", async () => {
    const prepare = vi.fn(async () => {
      throw refusal;
    });
    const execute = vi.fn();
    const onClose = vi.fn();
    render(
      <MutationDialog
        clusterId="c1"
        contextName="kind"
        target={PROTECTED_NS}
        kind="delete"
        prepare={prepare}
        execute={execute}
        onClose={onClose}
      />,
    );
    const alert = await screen.findByTestId("mutation-protected");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("This object is protected and cannot be deleted from k8x.");
    expect(dialog().textContent).toContain("kube-system");
    expect(screen.queryByTestId("mutation-confirm")).toBeNull();
    expect(screen.queryByTestId("mutation-retry")).toBeNull();
    expect(screen.queryByTestId("mutation-cancel")).toBeNull();
    fireEvent.click(screen.getByTestId("mutation-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(execute).not.toHaveBeenCalled();
  });

  it("other prepare errors keep the CS-12 error frame without Retry (403 cannot succeed on retry)", async () => {
    const prepare = vi.fn(async () => {
      throw { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: delete namespaces" };
    });
    const execute = vi.fn();
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={NS} kind="delete" prepare={prepare} execute={execute} onClose={() => undefined} />,
    );
    const alert = await screen.findByTestId("mutation-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("Forbidden — check RBAC: delete namespaces");
    expect(screen.queryByTestId("mutation-protected")).toBeNull();
    expect(screen.queryByTestId("mutation-retry")).toBeNull();
    expect(screen.getByTestId("mutation-close")).toBeTruthy();
    expect(screen.queryByTestId("mutation-confirm")).toBeNull();
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("MutationDialog — Q3 notice (deleted pinned namespace)", () => {
  async function deleteNamespace(pinnedNamespace?: string | null) {
    const f = fakes(clusterPlan(NS, "Namespace"));
    const onDone = vi.fn();
    const r = render(
      <MutationDialog
        clusterId="c1"
        contextName="kind"
        target={NS}
        kind="delete"
        pinnedNamespace={pinnedNamespace}
        {...f}
        onClose={() => undefined}
        onDone={onDone}
      />,
    );
    fireEvent.change(await screen.findByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
    fireEvent.click(confirm());
    await screen.findByTestId("mutation-status");
    return { f, onDone, r };
  }

  it("deleting the pinned namespace shows the dismissible notice and still calls onDone", async () => {
    const { onDone } = await deleteNamespace("team-a");
    const notice = screen.getByTestId("mutation-ns-deleted-notice");
    expect(notice.getAttribute("role")).toBe("status");
    expect(within(notice).getByText("Namespace team-a was deleted. Showing all namespaces.")).toBeTruthy();
    expect(onDone).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("mutation-ns-deleted-notice-dismiss"));
    expect(screen.queryByTestId("mutation-ns-deleted-notice")).toBeNull();
  });

  it("no notice when the pin differs, is all namespaces, or is absent", async () => {
    for (const pin of ["other-ns", "*", null, undefined]) {
      const { r } = await deleteNamespace(pin);
      expect(screen.queryByTestId("mutation-ns-deleted-notice"), String(pin)).toBeNull();
      r.unmount();
    }
  });

  it("no notice for a non-namespace kind even when the name matches the pin", async () => {
    const f = fakes(clusterPlan(SC, "StorageClass"));
    render(
      <MutationDialog clusterId="c1" contextName="kind" target={SC} kind="delete" pinnedNamespace="fast-ssd" {...f} onClose={() => undefined} />,
    );
    fireEvent.change(await screen.findByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
    fireEvent.click(confirm());
    await screen.findByTestId("mutation-status");
    expect(screen.queryByTestId("mutation-ns-deleted-notice")).toBeNull();
  });
});
