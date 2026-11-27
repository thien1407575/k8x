/**
 * cs-p1-hardening C2 (Zone C) — render-time cluster guard on MutationDialog
 * (openspec/changes/cs-p1-hardening/design.md §D-C2; CS-12 security-review-
 * zone-c: App rendered the dialog on `mutationFlow !== null` only, so a
 * disconnect / context switch left it mounted for ONE render until the close
 * effect ran).
 *
 * Property: App mounts MutationDialog only while
 * `mutationFlow !== null && pinned?.id === mutationFlow.clusterId` — after a
 * disconnect or cluster switch the dialog is absent in the SAME committed
 * render. The existing close effect stays (regression-guarded here too).
 *
 * How the one-render gap is observed: MutationDialog is a recording fake
 * (pattern: App.terminal.test.tsx's TerminalView fake). Its `useLayoutEffect`
 * runs after the DOM commit but BEFORE App's passive close effect, so it sees
 * every committed render — including the gap render where the window already
 * shows the new context while the dialog is still mounted for the old cluster.
 * Each committed render records the dialog's `clusterId` plus the window's
 * context-picker value; any record where the two differ is the gap. The
 * dialog's own behaviour stays pinned by the planner-owned App.mutation.test.tsx
 * (real dialog) and MutationDialog.test.tsx.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useLayoutEffect } from "react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, PodDescribe, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { MutationAccess, MutationPlan, PrepareArgs, ExecuteArgs } from "./lib/mutation/mutation";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
/** One committed render of the dialog: its cluster vs the window's picker value. */
type Render = { dialogCluster: string; windowCluster: string | null };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  renders: [] as unknown[],
  access: [] as unknown[],
  prepares: [] as unknown[],
  executes: [] as unknown[],
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
    describePod: async (_clusterId: string, namespace: string, pod: string): Promise<PodDescribe> => ({
      ...structuredClone(MOCK_POD_DESCRIBE["checkout-api-7d9f8b6c4-x2k9p"]),
      name: pod,
      namespace,
    }),
  };
});

vi.mock("./lib/mutation/mutation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/mutation/mutation")>();
  return {
    ...actual,
    mutationAccess: async (clusterId: string, target: unknown): Promise<MutationAccess> => {
      fake.access.push({ clusterId, target });
      return { delete: "allowed", scale: "notApplicable", restart: "notApplicable" };
    },
    prepareMutation: async (args: PrepareArgs): Promise<MutationPlan> => {
      fake.prepares.push(args);
      return {
        confirmId: "c-42",
        action: args.action,
        kind: "Pod",
        namespace: args.target.namespace ?? "",
        name: args.target.name,
        controller: { kind: "ReplicaSet", name: "checkout-api-6b8d7f5c9" },
        currentReplicas: null,
        terminating: false,
        expiresInSecs: 120,
      };
    },
    executeMutation: async (args: ExecuteArgs) => {
      fake.executes.push(args);
      return { action: { type: "delete" as const }, namespace: "checkout", name: "x" };
    },
  };
});

vi.mock("./components/mutation/MutationDialog", () => {
  function FakeMutationDialog(props: { clusterId: string }) {
    // Layout effect = after the DOM commit, before App's passive close effect:
    // the picker already shows the window's NEW context here while the dialog
    // (pre-guard) is still mounted for the OLD cluster — the one-render gap.
    useLayoutEffect(() => {
      const picker = document.querySelector<HTMLSelectElement>('[data-testid="context-picker"]');
      const record: Render = { dialogCluster: props.clusterId, windowCluster: picker?.value ?? null };
      fake.renders.push(record);
    });
    return <div data-testid="mutation-dialog" data-cluster={props.clusterId} />;
  }
  return { default: FakeMutationDialog };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];
const renders = () => fake.renders as Render[];

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map(
      (r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r }),
    ),
    { op: "resyncDone" },
  ];
  sub.seq += 1;
  act(() =>
    sub.onBatch({
      clusterId: sub.args.clusterId,
      subscriptionId: sub.id,
      gvr: "v1/pods",
      seq: sub.seq,
      deltas,
      status: { state: "live" },
    }),
  );
}

const POD = MOCK_PODS[1];
const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const grid = () => within(zone("main")).getByTestId("pods-scroll");
/** CS-34-1b (IA-34-1b-b): Delete lives in the inspector overflow menu; open it first. */
async function openInspectorMenu() {
  if (within(zone("right")).queryByRole("menu") === null) {
    fireEvent.click(await within(zone("right")).findByTestId("inspector-menu"));
  }
}

/** Connect, select the pod, open the inspector, click Delete… → dialog open. */
async function openMutationDialog() {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs()).toHaveLength(1));
  sync(lastSub(), [POD, MOCK_PODS[2]]);
  fireEvent.click(within(zone("main")).getByText(POD.name));
  fireEvent.keyDown(grid(), { key: "Enter" });
  await waitFor(() => expect(within(zone("right")).queryAllByRole("tab")).toHaveLength(1));
  await openInspectorMenu();
  const del = (await within(zone("right")).findByTestId("resource-action-delete")) as HTMLButtonElement;
  await waitFor(() => expect(del.disabled).toBe(false));
  fireEvent.click(del);
  await screen.findByTestId("mutation-dialog");
}

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.renders.length = 0;
  fake.access.length = 0;
  fake.prepares.length = 0;
  fake.executes.length = 0;
});

describe("App — MutationDialog cluster guard (cs-p1-hardening C2)", () => {
  it("a context switch removes the dialog in the same committed render (no wrong-cluster render)", async () => {
    await openMutationDialog();
    // Baseline: every committed render so far is for the window's own cluster.
    expect(renders().length).toBeGreaterThan(0);
    expect(renders().every((r) => r.dialogCluster === r.windowCluster)).toBe(true);

    fireEvent.change(screen.getByTestId("context-picker"), { target: { value: "kind-k8x-test" } });
    await waitFor(() => expect(subs()).toHaveLength(2));

    // Absent from the DOM (the close effect's behaviour — regression guard)…
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    // …and NO committed render showed the dialog for a cluster the window no
    // longer shows (the render-time guard; pre-guard this fails: the gap
    // render is recorded by the layout-effect probe before the effect runs).
    expect(renders().filter((r) => r.dialogCluster !== r.windowCluster)).toEqual([]);
    // Nothing was executed across the switch.
    expect(fake.executes).toEqual([]);
  });

  it("the dialog stays mounted while the window keeps the same cluster (live re-renders)", async () => {
    await openMutationDialog();
    // A live pods batch re-renders App; the guard must not unmount the dialog.
    sync(lastSub(), [POD, MOCK_PODS[2]]);
    expect(screen.getByTestId("mutation-dialog").getAttribute("data-cluster")).toBe("prod-eu-west");
    expect(renders().length).toBeGreaterThan(0);
    expect(renders().every((r) => r.dialogCluster === "prod-eu-west" && r.windowCluster === "prod-eu-west")).toBe(true);
    expect(fake.executes).toEqual([]);
  });
});
