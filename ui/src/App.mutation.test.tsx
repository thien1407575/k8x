/**
 * CS-12-2 acceptance — mutations wired into the shell
 * (openspec/changes/cs-12-mutations/design.md §4.5): the pod inspector
 * offers RBAC-aware actions; Delete… opens the D5 confirm for the window's
 * cluster; nothing is sent before the typed `delete` confirm. Planner-owned —
 * READ-ONLY for implementers.
 *
 * `watchPods` / `describePod` and the mutation adapter are controllable
 * fakes; the rest runs in fixture mode (as App.inspector.test.tsx).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { PodDelta, PodDescribe, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { MutationAccess, MutationPlan, PrepareArgs, ExecuteArgs } from "./lib/mutation/mutation";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  access: [] as unknown[],
  prepares: [] as unknown[],
  executes: [] as unknown[],
  deny: false,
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
      return { delete: fake.deny ? "denied" : "allowed", scale: "notApplicable", restart: "notApplicable" };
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

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];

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

async function openInspector() {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs()).toHaveLength(1));
  sync(lastSub(), [POD, MOCK_PODS[2]]);
  fireEvent.click(within(zone("main")).getByText(POD.name));
  fireEvent.keyDown(grid(), { key: "Enter" });
  await waitFor(() => expect(within(zone("right")).queryAllByRole("tab")).toHaveLength(1));
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.access.length = 0;
  fake.prepares.length = 0;
  fake.executes.length = 0;
  fake.deny = false;
});

describe("App — mutations (CS-12)", () => {
  it("inspector Delete… opens the confirm for the window's cluster; executes only after typing delete", async () => {
    await openInspector();
    await openInspectorMenu();
    const del = (await within(zone("right")).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    expect(fake.access).toEqual([
      {
        clusterId: "prod-eu-west",
        target: { group: "", version: "v1", resource: "pods", namespace: POD.namespace, name: POD.name },
      },
    ]);
    fireEvent.click(del);
    const dialog = await screen.findByTestId("mutation-dialog");
    const summary = await within(dialog).findByTestId("mutation-summary");
    expect(summary.textContent).toBe(`Delete Pod ${POD.name} in namespace ${POD.namespace} on context prod-eu-west`);
    expect(fake.prepares).toEqual([
      {
        clusterId: "prod-eu-west",
        target: { group: "", version: "v1", resource: "pods", namespace: POD.namespace, name: POD.name },
        action: { type: "delete" },
      },
    ]);
    const ok = within(dialog).getByTestId("mutation-confirm") as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    fireEvent.click(ok);
    expect(fake.executes).toEqual([]);
    fireEvent.change(within(dialog).getByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
    fireEvent.click(ok);
    await waitFor(() => expect(fake.executes).toEqual([{ clusterId: "prod-eu-west", confirmId: "c-42" }]));
  });

  it("a denied delete is disabled with its reason; no keyboard path reaches a mutation", async () => {
    fake.deny = true;
    await openInspector();
    await openInspectorMenu();
    const del = (await within(zone("right")).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() =>
      expect(within(zone("right")).getByTestId("resource-action-delete-reason").textContent).toBe(
        `Not allowed: RBAC denies delete pods in namespace ${POD.namespace}`,
      ),
    );
    expect(del.disabled).toBe(true);
    fireEvent.click(del);
    grid().focus();
    for (const [key, mods] of [
      ["Delete", {}],
      ["Backspace", {}],
      ["d", { ctrlKey: true }],
      ["k", { ctrlKey: true }],
      ["D", { shiftKey: true }],
    ] as const) {
      fireEvent.keyDown(grid(), { key, ...mods });
    }
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    expect(fake.prepares).toEqual([]);
    expect(fake.executes).toEqual([]);
  });
});
