/**
 * CS-22-5 implementer tests — DrainDialog (options + preparing → preview →
 * progress → summary / error). Behaviour: approved ui-ux.md §5/§6 +
 * feature.md §4.4/§5; helpers pinned by workload.test.ts (READ-ONLY).
 * `prepare` / `execute` / `cancel` are injected fakes; nothing reaches IPC.
 * The Channel wiring of `executeDrain` itself is exercised through the
 * generated bindings in tauri mode (workload.ts adapter, design §4.1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import DrainDialog from "./DrainDialog";
import {
  drainBlockerHints,
  drainSummaryText,
  type DrainEvent,
  type DrainOptions,
  type DrainPlan,
  type DrainPodPlan,
  type DrainSummary,
  type PodResult,
} from "../../lib/workload/workload";

const NODE = "node-a.example.com";
const CTX = "staging-eu";
const DEFAULT_OPTS: DrainOptions = { deleteEmptydirData: false, force: false, timeoutSecs: 300 };

function pod(over: Partial<DrainPodPlan>): DrainPodPlan {
  return { namespace: "shop", name: "web-0", disposition: "evict", pdb: "allowed", ...over };
}

/** The ui-ux §5.3 example: 4 evictable (1 PDB-blocked, 1 unknown), 3 skipped. */
const PREVIEW_PODS: DrainPodPlan[] = [
  pod({ name: "shop-api-7d9c4-x1", pdb: "blocked" }),
  pod({ name: "shop-web-5f6b8-k2" }),
  pod({ namespace: "batch", name: "report-cache-0" }),
  pod({ namespace: "tools", name: "debug-shell", pdb: "unknown" }),
  pod({ namespace: "kube-system", name: "kube-proxy-q8z2d", disposition: "skipDaemonSet", pdb: "notChecked" }),
  pod({ namespace: "kube-system", name: "etcd-node-a", disposition: "skipMirror", pdb: "notChecked" }),
  pod({ name: "shop-old-9c8d7-zz", disposition: "skipTerminating", pdb: "notChecked" }),
];

function plan(over: Partial<DrainPlan> = {}): DrainPlan {
  return {
    drainId: "d-1",
    node: NODE,
    alreadyCordoned: false,
    pods: PREVIEW_PODS,
    evictCount: 4,
    skipCount: 3,
    blockedCount: 0,
    options: DEFAULT_OPTS,
    expiresInSecs: 300,
    ...over,
  };
}

const BLOCKED_PODS: DrainPodPlan[] = [
  pod({ name: "shop-web-5f6b8-k2" }),
  pod({ namespace: "batch", name: "report-cache-0", disposition: "blockedEmptyDir", pdb: "notChecked" }),
  pod({ namespace: "tools", name: "debug-shell", disposition: "blockedUnmanaged", pdb: "notChecked" }),
];

function blockedPlan(): DrainPlan {
  return plan({ drainId: null, pods: BLOCKED_PODS, evictCount: 1, skipCount: 0, blockedCount: 2 });
}

const result = (namespace: string, name: string, outcome: PodResult["outcome"], attempts = 1): PodResult => ({
  namespace,
  name,
  outcome,
  attempts,
});

/** An execute fake whose Channel events the test emits by hand. */
function fakeExecute() {
  let emit: (e: DrainEvent) => void = () => undefined;
  let settle: (s: DrainSummary) => void = () => undefined;
  let fail: (e: unknown) => void = () => undefined;
  const promise = new Promise<DrainSummary>((res, rej) => {
    settle = res;
    fail = rej;
  });
  const execute = vi.fn((_args: { clusterId: string; drainId: string }, onEvent: (e: DrainEvent) => void) => {
    emit = onEvent;
    return promise;
  });
  return {
    execute,
    emit: (e: DrainEvent) => act(() => emit(e)),
    finish: (s: DrainSummary) =>
      act(() => {
        emit({ kind: "finished", summary: s });
        settle(s);
      }),
    reject: (e: unknown) => act(async () => { fail(e); }),
  };
}

const dialog = () => screen.getByTestId("drain-dialog");
const confirmBtn = () => screen.getByTestId("drain-confirm") as HTMLButtonElement;
const live = () => screen.getByTestId("drain-live").textContent;
const groupIds = () =>
  Array.from(dialog().querySelectorAll("[data-testid^='drain-group-']")).map((g) => g.getAttribute("data-testid"));
const podRow = (id: string) => screen.getByTestId(`drain-pod-${id}`);

function setup(props: Partial<Parameters<typeof DrainDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onUncordon = vi.fn();
  const utils = render(
    <DrainDialog
      clusterId="c1"
      contextName={CTX}
      node={NODE}
      clusterName="staging-eu.example.com"
      onClose={onClose}
      onUncordon={onUncordon}
      {...props}
    />,
  );
  return { onClose, onUncordon, ...utils };
}

beforeEach(() => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("DrainDialog — options + preparing (ui-ux §5.2)", () => {
  it("opens with default options, prepares once, skeleton + disabled Preparing…, Cancel focused", () => {
    const prepare = vi.fn(() => new Promise<DrainPlan>(() => undefined));
    setup({ prepare });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Drain Node");
    expect(dialog().textContent).toContain(`Drain node ${NODE} on context ${CTX}`);
    expect(screen.queryByTestId("drain-context")).toBeNull(); // no plan yet
    expect(screen.getByTestId("drain-options").textContent).toContain("Options (all off by default)");
    const budget = screen.getByTestId("drain-budget") as HTMLInputElement;
    expect(budget.value).toBe("300");
    expect(screen.getByLabelText("Time budget (seconds, 1–1800)")).toBe(budget);
    expect((screen.getByTestId("drain-force") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId("drain-emptydir") as HTMLInputElement).checked).toBe(false);
    expect(dialog().textContent).toContain("Also evicts pods that no controller manages. They are deleted and will not be recreated.");
    expect(dialog().textContent).toContain("Also evicts pods that use emptyDir volumes. Data in those volumes is lost.");
    expect(screen.getByTestId("drain-skeleton")).toBeTruthy();
    expect(confirmBtn().textContent).toBe("Preparing…");
    expect(confirmBtn().disabled).toBe(true);
    const cancel = screen.getByTestId("drain-cancel") as HTMLButtonElement;
    expect(cancel.disabled).toBe(false);
    expect(document.activeElement).toBe(cancel);
    expect(dialog().getAttribute("aria-busy")).toBe("true");
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledWith({ clusterId: "c1", node: NODE, options: DEFAULT_OPTS });
  });
});

describe("DrainDialog — preview (ui-ux §5.3)", () => {
  it("context block, counts, cordon note, groups, pod lines, PDB summary, freshness; Drain enabled, no phrase", async () => {
    const prepare = vi.fn(async () => plan());
    setup({ prepare });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    const context = screen.getByTestId("drain-context");
    expect(context.textContent).toContain(`Context ${CTX}`);
    expect(context.textContent).toContain("Cluster staging-eu.example.com");
    expect(context.textContent).toContain(`Node ${NODE}`);
    expect(screen.getByTestId("drain-counts").textContent).toBe(
      `Drain node ${NODE} on context ${CTX}: 4 to evict, 3 skipped, 0 blocked`,
    );
    expect(screen.getByTestId("drain-cordon-note").textContent).toBe(
      "The node will be cordoned first. It stays cordoned after the drain, whatever the outcome.",
    );
    expect(groupIds()).toEqual(["drain-group-evict", "drain-group-skipped"]);
    expect(screen.getByTestId("drain-group-evict").textContent).toContain("WILL BE EVICTED (4)");
    expect(screen.getByTestId("drain-group-skipped").textContent).toContain("SKIPPED (3)");
    const pdbRow = podRow("shop/shop-api-7d9c4-x1");
    expect(pdbRow.textContent).toContain("will be evicted (a PodDisruptionBudget blocks it right now; k8x retries)");
    expect(pdbRow.textContent).toContain("evict");
    expect(podRow("kube-system/kube-proxy-q8z2d").textContent).toContain("skipped (DaemonSet pod)");
    expect(podRow("kube-system/etcd-node-a").textContent).toContain("skipped (static pod)");
    expect(podRow("shop/shop-old-9c8d7-zz").textContent).toContain("skipped (already terminating)");
    expect(screen.getByTestId("drain-pdb-summary").textContent).toBe(
      "PodDisruptionBudgets: 1 of 4 pods are blocked by a budget right now; k8x retries with backoff until the time budget ends. 1 pod(s) could not be checked.",
    );
    expect(screen.getByTestId("drain-freshness").textContent).toBe(
      "Checked with a server dry-run. Review expires 300 s after preparing. The pod list is fixed at review time; pods that arrive later are not touched.",
    );
    expect(confirmBtn().textContent).toBe("Drain");
    expect(screen.queryByTestId("drain-phrase")).toBeNull();
    expect(live()).toBe("Preview ready. 4 pods will be evicted. Confirm is available.");
    // Options stay editable in the preview.
    expect(screen.getByTestId("drain-options")).toBeTruthy();
  });

  it("no PDB blocked and none unknown ⇒ the plain no-budget sentence", async () => {
    const prepare = vi.fn(async () =>
      plan({ pods: [pod({ name: "a" }), pod({ name: "b", disposition: "skipDaemonSet", pdb: "notChecked" })], evictCount: 1, skipCount: 1 }),
    );
    setup({ prepare });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    expect(screen.getByTestId("drain-pdb-summary").textContent).toBe(
      "PodDisruptionBudgets: no budget blocks an eviction right now.",
    );
  });

  it("an already cordoned node shows the alternate note", async () => {
    setup({ prepare: vi.fn(async () => plan({ alreadyCordoned: true })) });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    expect(screen.getByTestId("drain-cordon-note").textContent).toBe("This node is already cordoned.");
  });

  it("the Cluster row is dropped when the window knows no cluster name (ui-ux Q13)", async () => {
    setup({ prepare: vi.fn(async () => plan()), clusterName: null });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    const context = screen.getByTestId("drain-context");
    expect(context.textContent).toContain(`Context ${CTX}`);
    expect(context.textContent).toContain(`Node ${NODE}`);
    expect(context.textContent).not.toContain("Cluster");
  });
});

describe("DrainDialog — blocked (ui-ux §5.4)", () => {
  it("alert + verbatim hints, BLOCKED group first, Drain disabled with aria-describedby; blocked announcement", async () => {
    const p = blockedPlan();
    setup({ prepare: vi.fn(async () => p) });
    await waitFor(() => expect(screen.queryByTestId("drain-blocked-alert")).toBeTruthy());
    const alert = screen.getByTestId("drain-blocked-alert");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("2 pod(s) block this drain. Drain is unavailable until they are unblocked.");
    const hints = Array.from(screen.getByTestId("drain-blocker-hints").querySelectorAll("li")).map((li) => li.textContent);
    expect(hints).toEqual(drainBlockerHints(p));
    expect(groupIds()).toEqual(["drain-group-blocked", "drain-group-evict"]);
    expect(podRow("batch/report-cache-0").textContent).toContain("blocked (uses emptyDir; needs Delete emptyDir data)");
    expect(confirmBtn().disabled).toBe(true);
    expect(confirmBtn().getAttribute("aria-describedby")).toBe("drain-counts");
    expect(live()).toBe("Preview ready. 2 pods are blocked; enable the matching option.");
  });

  it("ticking Force re-prepares with the new options; Confirm disabled meanwhile; focus stays on the checkbox; unblocked ⇒ Drain enabled", async () => {
    const prepare = vi
      .fn()
      .mockResolvedValueOnce(blockedPlan())
      .mockResolvedValueOnce(plan({ drainId: "d-2", pods: PREVIEW_PODS, options: { ...DEFAULT_OPTS, force: true } }));
    setup({ prepare });
    await waitFor(() => expect(screen.queryByTestId("drain-blocked-alert")).toBeTruthy());
    const force = screen.getByTestId("drain-force") as HTMLInputElement;
    fireEvent.click(force);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(prepare).toHaveBeenLastCalledWith({ clusterId: "c1", node: NODE, options: { ...DEFAULT_OPTS, force: true } });
    expect(confirmBtn().textContent).toBe("Preparing…");
    expect(confirmBtn().disabled).toBe(true);
    expect(screen.getByTestId("drain-skeleton")).toBeTruthy();
    expect(document.activeElement).toBe(force);
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    expect(screen.queryByTestId("drain-blocked-alert")).toBeNull();
    expect(confirmBtn().textContent).toBe("Drain");
    expect(document.activeElement).toBe(force);
  });
});

describe("DrainDialog — time budget (ui-ux §5.2, Q10)", () => {
  it("invalid values show the inline error and never prepare; a valid commit on blur/Enter re-prepares", async () => {
    const prepare = vi.fn(async () => plan());
    setup({ prepare });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    const budget = screen.getByTestId("drain-budget") as HTMLInputElement;
    for (const bad of ["0", "1801", "abc", "2.5", ""]) {
      fireEvent.change(budget, { target: { value: bad } });
      fireEvent.blur(budget);
      expect(screen.getByTestId("drain-budget-error").textContent).toBe("Enter a whole number from 1 to 1800.");
      expect(screen.getByTestId("drain-budget-error").getAttribute("role")).toBe("status");
    }
    expect(prepare).toHaveBeenCalledTimes(1);
    fireEvent.change(budget, { target: { value: "600" } });
    fireEvent.blur(budget);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(prepare).toHaveBeenLastCalledWith({ clusterId: "c1", node: NODE, options: { ...DEFAULT_OPTS, timeoutSecs: 600 } });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    fireEvent.change(budget, { target: { value: "120" } });
    fireEvent.keyDown(budget, { key: "Enter" });
    expect(prepare).toHaveBeenCalledTimes(3);
    expect(prepare).toHaveBeenLastCalledWith({ clusterId: "c1", node: NODE, options: { ...DEFAULT_OPTS, timeoutSecs: 120 } });
  });
});

describe("DrainDialog — progress (ui-ux §5.5)", () => {
  async function startRun() {
    const prepare = vi.fn(async () => plan());
    const ex = fakeExecute();
    const cancel = vi.fn(async () => true);
    const utils = setup({ prepare, execute: ex.execute, cancel });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    fireEvent.click(confirmBtn());
    return { ...utils, ...ex, cancel };
  }

  it("Confirm executes exactly {clusterId, drainId}; cordoning → cordoned; per-pod states; retry row; options hidden", async () => {
    const { execute, emit, onClose } = await startRun();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith({ clusterId: "c1", drainId: "d-1" }, expect.any(Function));
    expect(screen.getByTestId("drain-progress").textContent).toBe(`Cordoning node ${NODE}…`);
    expect(confirmBtn().textContent).toBe("Draining…");
    expect(confirmBtn().disabled).toBe(true);
    expect((screen.getByTestId("drain-stop") as HTMLButtonElement).textContent).toBe("Cancel drain");
    expect(screen.queryByTestId("drain-options")).toBeNull();
    expect(screen.getByTestId("drain-context")).toBeTruthy();
    expect(screen.getByTestId("drain-elapsed").textContent).toMatch(/^Time budget 300 s · elapsed \d+ s$/);
    expect(live()).toBe("Drain started. Cordoning the node.");

    emit({ kind: "started", total: 4 });
    emit({ kind: "cordoned" });
    expect(screen.getByTestId("drain-progress").textContent).toBe(`Draining node ${NODE}: 0 of 4 pods done`);
    expect(live()).toBe("Node cordoned.");
    expect(podRow("shop/shop-api-7d9c4-x1").textContent).toContain("Evicting…");
    expect(podRow("shop/shop-web-5f6b8-k2").textContent).toContain("Pending");
    expect(screen.getByTestId("drain-group-skipped").textContent).toContain("SKIPPED (3)");

    emit({ kind: "podRetrying", namespace: "shop", name: "shop-api-7d9c4-x1", attempt: 2 });
    expect(podRow("shop/shop-api-7d9c4-x1").textContent).toContain("Blocked by a PodDisruptionBudget — retry 2");
    expect(live()).toBe("Pod shop-api-7d9c4-x1 is blocked by a PodDisruptionBudget. Retry 2.");

    emit({ kind: "podDone", result: result("shop", "shop-api-7d9c4-x1", "evicted", 3) });
    expect(podRow("shop/shop-api-7d9c4-x1").textContent).toContain("Evicted");
    expect(screen.getByTestId("drain-progress").textContent).toBe(`Draining node ${NODE}: 1 of 4 pods done`);
    expect(podRow("shop/shop-web-5f6b8-k2").textContent).toContain("Evicting…");
    expect(live()).toBe("Evicted shop-api-7d9c4-x1.");

    // Esc during a running drain does NOT close — it reveals the hint.
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("drain-esc-hint").textContent).toBe(
      "A drain is running. Use Cancel drain to stop it; Esc does not close this window.",
    );
  });

  it("Cancel drain calls cancel(drainId) once, shows Cancelling… until Finished, then the cancelled summary", async () => {
    const { emit, finish, cancel, onClose } = await startRun();
    emit({ kind: "started", total: 4 });
    emit({ kind: "cordoned" });
    const stop = screen.getByTestId("drain-stop") as HTMLButtonElement;
    fireEvent.click(stop);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith("d-1");
    expect((screen.getByTestId("drain-stop") as HTMLButtonElement).textContent).toBe("Cancelling…");
    expect((screen.getByTestId("drain-stop") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("drain-progress").textContent).toBe(
      "Cancelling… the current request finishes, then the drain stops.",
    );
    expect(live()).toBe("Cancelling the drain.");
    fireEvent.click(screen.getByTestId("drain-stop")); // disabled — no second call
    expect(cancel).toHaveBeenCalledTimes(1);

    const summary: DrainSummary = {
      state: "cancelled",
      cordoned: true,
      results: [
        result("shop", "shop-api-7d9c4-x1", "evicted"),
        result("shop", "shop-web-5f6b8-k2", "blocked", 3),
        result("batch", "report-cache-0", "notAttempted", 0),
        result("tools", "debug-shell", "notAttempted", 0),
      ],
    };
    finish(summary);
    const sentence = screen.getByTestId("drain-summary");
    expect(sentence.textContent).toBe(drainSummaryText(summary));
    expect(sentence.textContent).toBe("Drain cancelled: 1 evicted, 3 not evicted. Node stays cordoned.");
    expect(sentence.getAttribute("role")).toBe("status");
    // Focus is set by the [phase] passive effect — waitFor avoids racing it under load.
    await waitFor(() => expect(document.activeElement).toBe(sentence));
    expect(screen.getByTestId("drain-note").textContent).toBe(
      "You cancelled. No further pods were evicted. The node is still cordoned; uncordon it if you do not plan to continue.",
    );
    expect(screen.getByTestId("drain-results").textContent).toContain("Blocked by a PodDisruptionBudget · 3 attempts");
    expect(screen.getByTestId("drain-results").textContent).toContain("Not attempted");
    expect(live()).toBe(drainSummaryText(summary));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("an execute rejection without Finished shows the error + the may-have-started sentence (Q7)", async () => {
    const { reject } = await startRun();
    await reject({ kind: "invalid", message: "a drain of this node is already running" });
    const alert = screen.getByTestId("drain-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("a drain of this node is already running");
    expect(alert.textContent).toContain("The drain may have started. Check the node before trying again.");
    expect(screen.getByTestId("drain-review")).toBeTruthy();
    expect(screen.getByTestId("drain-close")).toBeTruthy();
    // Focus is set by the [phase] passive effect — waitFor avoids racing it under load.
    await waitFor(() => expect(document.activeElement).toBe(alert));
  });
});

describe("DrainDialog — summary (ui-ux §5.6)", () => {
  async function runToSummary(summary: DrainSummary) {
    const prepare = vi.fn(async () => plan());
    const ex = fakeExecute();
    const utils = setup({ prepare, execute: ex.execute, cancel: vi.fn(async () => true) });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    fireEvent.click(confirmBtn());
    ex.finish(summary);
    return { ...utils, prepare };
  }

  it("completed: ok sentence, no extra note, no Review again; Uncordon… and Close work", async () => {
    const summary: DrainSummary = {
      state: "completed",
      cordoned: true,
      results: [result("shop", "a", "evicted"), result("shop", "b", "gone")],
    };
    const { onClose, onUncordon } = await runToSummary(summary);
    expect(screen.getByTestId("drain-summary").textContent).toBe("Drain complete: 2 pods evicted. Node stays cordoned.");
    expect(screen.queryByTestId("drain-note")).toBeNull();
    expect(screen.queryByTestId("drain-review")).toBeNull();
    expect(screen.getByTestId("drain-results").textContent).toContain("Already gone");
    fireEvent.click(screen.getByTestId("drain-uncordon"));
    expect(onUncordon).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("drain-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("incomplete and timedOut carry their warn notes; aborted-cordoned the permission note", async () => {
    const rest = [result("shop", "a", "evicted"), result("shop", "b", "failed")];
    const first = await runToSummary({ state: "incomplete", cordoned: true, results: rest });
    expect(screen.getByTestId("drain-note").textContent).toBe("Some pods were not evicted. They keep running on the node.");
    first.unmount();
    const second = await runToSummary({ state: "timedOut", cordoned: true, results: rest });
    expect(screen.getByTestId("drain-note").textContent).toBe(
      "The time budget ended while a PodDisruptionBudget was still blocking. Pods not evicted keep running on the node.",
    );
    second.unmount();
    const third = await runToSummary({ state: "aborted", cordoned: true, results: rest });
    expect(screen.getByTestId("drain-note").textContent).toBe(
      "The cluster refused an eviction (permission), so nothing more was sent.",
    );
    third.unmount();
  });

  it("aborted without cordon: the nothing-evicted sentence and no extra note", async () => {
    await runToSummary({ state: "aborted", cordoned: false, results: [result("shop", "a", "notAttempted", 0)] });
    expect(screen.getByTestId("drain-summary").textContent).toBe(
      "Drain aborted: the node could not be cordoned. Nothing was evicted.",
    );
    expect(screen.queryByTestId("drain-note")).toBeNull();
  });

  it("Review again runs a NEW prepare from the options screen — never the old ticket", async () => {
    const { prepare } = await runToSummary({ state: "cancelled", cordoned: true, results: [result("shop", "a", "blocked", 2)] });
    expect(prepare).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("drain-review"));
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("drain-options")).toBeTruthy();
    expect(confirmBtn().textContent).toBe("Preparing…");
    expect(screen.queryByTestId("drain-summary")).toBeNull();
  });
});

describe("DrainDialog — errors and closing (ui-ux §5.7/§5.8/§6)", () => {
  it("prepare failure: static alert + Close + Review again; Review again re-prepares", async () => {
    const prepare = vi
      .fn()
      .mockRejectedValueOnce({ kind: "k8s", code: 403, reason: "forbidden", hint: "needs patch nodes" })
      .mockResolvedValueOnce(plan());
    const execute = vi.fn();
    setup({ prepare, execute });
    await waitFor(() => expect(screen.queryByTestId("drain-error")).toBeTruthy());
    const alert = screen.getByTestId("drain-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("forbidden — needs patch nodes");
    // Focus is set by the [phase] passive effect — waitFor avoids racing it under load.
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(execute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("drain-review"));
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it("expired/unknown ticket ⇒ the fixed review-again sentence; too many pods ⇒ the kubectl hint", async () => {
    const first = setup({ prepare: vi.fn(async (): Promise<DrainPlan> => {
      throw { kind: "invalid", message: "unknown or expired drain confirm id" };
    }) });
    await waitFor(() => expect(screen.queryByTestId("drain-error")).toBeTruthy());
    expect(screen.getByTestId("drain-error").textContent).toContain(
      "This review expired or is no longer valid. Review it again to confirm.",
    );
    first.unmount();
    setup({ prepare: vi.fn(async (): Promise<DrainPlan> => {
      throw { kind: "invalid", message: "too many pods on this node" };
    }) });
    await waitFor(() => expect(screen.queryByTestId("drain-error")).toBeTruthy());
    expect(screen.getByTestId("drain-error").textContent).toContain("too many pods on this node");
    expect(screen.getByTestId("drain-error").textContent).toContain(
      "This node has more than 200 pods. Use kubectl drain for it.",
    );
  });

  it("Esc closes the preview; backdrop click does not; focus returns to the opener on unmount", async () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const { onClose, unmount } = setup({ prepare: vi.fn(async () => plan()) });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    fireEvent.click(screen.getByTestId("drain-backdrop"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("Tab is trapped inside the dialog", async () => {
    setup({ prepare: vi.fn(async () => plan()) });
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
    const focusable = Array.from(
      dialog().querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'),
    );
    const last = focusable[focusable.length - 1];
    last.focus();
    fireEvent.keyDown(dialog(), { key: "Tab" });
    expect(document.activeElement).toBe(focusable[0]);
    fireEvent.keyDown(dialog(), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});
