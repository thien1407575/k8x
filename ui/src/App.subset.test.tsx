/**
 * CS-06b-2a acceptance tests — App wiring for a namespace subset (UXR-12:
 * one watch per namespace, merged, isolated failures, UXR-10 over the merged
 * set) and opt-in label columns (`-L` / `--show-labels`)
 * (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §App wiring).
 *
 * Controllable `watchPods` fake (same shape as App.kubectl.test.tsx) plus:
 * `hold` (calls stay pending until `release()`), `reject` (namespace → a
 * synchronous IpcError), and `liveAtOpen` (how many watches were still open
 * when this one was requested — proves "unwatch all before opening any").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { IpcError, PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodLabels, PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = {
  args: WatchPodsArgs;
  onBatch: (b: WatchBatch) => void;
  id: string;
  unwatched: boolean;
  seq: number;
  liveAtOpen: number;
};

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  hold: false,
  pending: [] as (() => void)[],
  reject: {} as Record<string, unknown>,
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const all = fake.subs as Sub[];
      const liveAtOpen = all.filter((s) => !s.unwatched).length;
      const denied = args.namespace !== undefined ? fake.reject[args.namespace] : undefined;
      if (denied !== undefined) throw denied;
      const sub: Sub = { args, onBatch, id: `w-${all.length + 1}`, unwatched: false, seq: 0, liveAtOpen };
      all.push(sub);
      if (fake.hold) await new Promise<void>((resolve) => fake.pending.push(resolve));
      return {
        subscriptionId: sub.id,
        unwatch: async () => {
          sub.unwatched = true;
        },
      };
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];
const open = () => subs().filter((s) => !s.unwatched);

function upsert(r: PodRow, labels?: PodLabels): PodDelta {
  const d: PodDelta = { op: "upsert", uid: `uid-${r.namespace}-${r.name}`, resourceVersion: "1", createdAt: null, row: r };
  return labels ? { ...d, labels } : d;
}

function emit(sub: Sub, deltas: PodDelta[], status: WatchStatus | null = null) {
  sub.seq += 1;
  const batch: WatchBatch = {
    clusterId: sub.args.clusterId,
    subscriptionId: sub.id,
    gvr: "v1/pods",
    seq: sub.seq,
    deltas,
    status,
  };
  act(() => sub.onBatch(batch));
}

function sync(sub: Sub, rows: PodRow[], labels?: PodLabels) {
  emit(sub, [{ op: "resyncStart" }, ...rows.map((r) => upsert(r, labels)), { op: "resyncDone" }], { state: "live" });
}

const pod = (name: string, namespace: string): PodRow => ({ ...MOCK_PODS[1], name, namespace });
const subOf = (namespace: string) => {
  const s = open().find((x) => x.args.namespace === namespace);
  if (!s) throw new Error(`no open watch for ${namespace}`);
  return s;
};

const FORBIDDEN: IpcError = {
  kind: "k8s",
  code: 403,
  reason: "Forbidden",
  hint: "check RBAC: your user needs `watch` on `pods` in `jobs`",
};
const CAP: IpcError = { kind: "invalid", message: "too many live subscriptions for this cluster (max 8)" };

async function connected() {
  render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(last(), [pod("home-1", "checkout")]);
  await screen.findByText("home-1");
}

async function applyFilter(text: string) {
  const input = screen.getByTestId("filter-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

const BASE = { clusterId: "prod-eu-west", allNamespaces: false, allowLarge: false };

beforeEach(() => {
  fake.subs.length = 0;
  fake.hold = false;
  fake.pending.length = 0;
  fake.reject = {};
});
afterEach(() => {
  vi.useRealTimers();
});

describe("App — namespace subset (UXR-12)", () => {
  it("opens one watch per namespace, in order, only after the previous watch is closed", async () => {
    await connected();
    await applyFilter("-n web,api,jobs");
    await waitFor(() => expect(subs()).toHaveLength(4));
    expect(subs()[0].unwatched).toBe(true);
    expect(subs().slice(1).map((s) => s.args)).toEqual([
      { ...BASE, namespace: "web" },
      { ...BASE, namespace: "api" },
      { ...BASE, namespace: "jobs" },
    ]);
    // the old watch was closed before ANY new one was requested
    expect(subs().slice(1).map((s) => s.liveAtOpen)).toEqual([0, 1, 2]);

    sync(subOf("web"), [pod("w-1", "web")]);
    sync(subOf("api"), [pod("a-1", "api")]);
    sync(subOf("jobs"), [pod("j-1", "jobs")]);
    for (const name of ["w-1", "a-1", "j-1"]) expect(await screen.findByText(name)).toBeTruthy();
    expect(screen.queryByText("home-1")).toBeNull();
    expect(screen.getByTestId("pods-scope").textContent).toBe("Pods · namespaces: web, api, jobs");
    expect(screen.getByRole("columnheader", { name: "Namespace" })).toBeTruthy();
    expect(screen.getByTestId("live-status").textContent).toContain("Live");
  });

  it("a 403 in one namespace is isolated: the others keep their rows and stay live", async () => {
    await connected();
    await applyFilter("-n web,jobs,api");
    await waitFor(() => expect(open()).toHaveLength(3));
    sync(subOf("web"), [pod("w-1", "web")]);
    emit(subOf("jobs"), [], { state: "failed", error: FORBIDDEN });
    sync(subOf("api"), [pod("a-1", "api")]);
    expect(await screen.findByText("w-1")).toBeTruthy();
    expect(screen.getByText("a-1")).toBeTruthy();
    const note = screen.getByTestId("ns-failures");
    expect(note.getAttribute("role")).toBe("status");
    expect(note.textContent).toContain("jobs");
    expect(note.textContent).toContain(FORBIDDEN.hint);
    expect(screen.getByTestId("live-status").textContent).toContain("Live");
    expect(screen.queryByTestId("filter-server-error")).toBeNull();
  });

  it("a synchronous rejection (per-cluster cap) is isolated the same way", async () => {
    await connected();
    fake.reject = { jobs: CAP };
    await applyFilter("-n web,jobs");
    await waitFor(() => expect(open().map((s) => s.args.namespace)).toEqual(["web"]));
    sync(subOf("web"), [pod("w-1", "web")]);
    expect(await screen.findByText("w-1")).toBeTruthy();
    const note = await screen.findByTestId("ns-failures");
    expect(note.textContent).toContain("jobs");
    expect(note.textContent).toContain(CAP.message);
    expect(screen.queryByTestId("error-state")).toBeNull();
  });

  it("every namespace failed → the view fails like a single watch", async () => {
    await connected();
    await applyFilter("-n web,jobs");
    await waitFor(() => expect(open()).toHaveLength(2));
    emit(subOf("web"), [], { state: "failed", error: FORBIDDEN });
    emit(subOf("jobs"), [], { state: "failed", error: FORBIDDEN });
    await waitFor(() => expect(screen.getByTestId("live-status").textContent).toContain("Failed"));
  });

  it("UXR-10 over the merged set: warn, close every watch; Load anyway reopens all with allowLarge", async () => {
    await connected();
    await applyFilter("-n web,api");
    await waitFor(() => expect(open()).toHaveLength(2));
    sync(subOf("web"), Array.from({ length: 1000 }, (_, i) => pod(`w-${i}`, "web")));
    sync(subOf("api"), Array.from({ length: 1001 }, (_, i) => pod(`a-${i}`, "api")));
    const warning = await screen.findByTestId("large-list-warning");
    expect(warning.textContent).toContain("2001");
    expect(warning.textContent).toContain("2000");
    await waitFor(() => expect(open()).toHaveLength(0));
    const before = subs().length;
    fireEvent.click(within(warning).getByTestId("load-anyway"));
    await waitFor(() => expect(subs()).toHaveLength(before + 2));
    expect(subs().slice(before).map((s) => s.args)).toEqual([
      { ...BASE, namespace: "web", allowLarge: true },
      { ...BASE, namespace: "api", allowLarge: true },
    ]);
  });

  it("back to one namespace closes every subset watch and opens exactly one", async () => {
    await connected();
    await applyFilter("-n web,api");
    await waitFor(() => expect(open()).toHaveLength(2));
    await applyFilter("-n web");
    await waitFor(() => expect(open()).toHaveLength(1));
    expect(last().args).toEqual({ ...BASE, namespace: "web" });
    expect(last().liveAtOpen).toBe(0);
  });

  it("a filter change while the subset is still opening never leaks a watch", async () => {
    await connected();
    fake.hold = true;
    await applyFilter("-n web,api");
    await waitFor(() => expect(fake.pending).toHaveLength(1)); // `web` requested, unresolved
    await applyFilter("-n jobs");
    fake.hold = false;
    await act(async () => {
      for (const resolve of fake.pending.splice(0)) resolve();
    });
    await waitFor(() => expect(open().map((s) => s.args.namespace)).toEqual(["jobs"]));
    expect(subs().filter((s) => s.args.namespace === "web").every((s) => s.unwatched)).toBe(true);
    expect(subs().some((s) => s.args.namespace === "api" && !s.unwatched)).toBe(false);
  });
});

describe("App — label columns (-L / --show-labels)", () => {
  const LABELS: PodLabels = {
    items: [
      { key: "app", value: "checkout" },
      { key: "tier", value: "web" },
    ],
    truncated: false,
  };

  it("-L resubscribes once with includeLabels; other key sets do not; dropping it resubscribes without", async () => {
    await connected();
    await applyFilter("-L app");
    await waitFor(() => expect(subs()).toHaveLength(2));
    expect(subs()[0].unwatched).toBe(true);
    expect(last().args).toEqual({ ...subs()[0].args, includeLabels: true });
    sync(last(), [pod("home-1", "checkout")], LABELS);
    expect((await screen.findByTestId("pod-label-home-1-app")).textContent).toBe("checkout");
    expect(screen.getByRole("columnheader", { name: "app" })).toBeTruthy();

    await applyFilter("-L tier --show-labels");
    expect((await screen.findByTestId("pod-label-home-1-tier")).textContent).toBe("web");
    expect(screen.getByTestId("pod-labels-home-1").textContent).toBe("app=checkout,tier=web");
    expect(subs()).toHaveLength(2); // still needs labels → no resubscribe

    await applyFilter("-o wide");
    await waitFor(() => expect(subs()).toHaveLength(3));
    expect(last().args).toEqual(subs()[0].args); // no includeLabels key
    expect(screen.queryByRole("columnheader", { name: "Labels" })).toBeNull();
  });

  it("a subset with -L asks every namespace watch for labels", async () => {
    await connected();
    await applyFilter("-n web,api --show-labels");
    await waitFor(() => expect(open()).toHaveLength(2));
    expect(open().map((s) => s.args)).toEqual([
      { ...BASE, namespace: "web", includeLabels: true },
      { ...BASE, namespace: "api", includeLabels: true },
    ]);
    sync(subOf("web"), [pod("w-1", "web")], LABELS);
    expect((await screen.findByTestId("pod-labels-w-1")).textContent).toBe("app=checkout,tier=web");
  });
});
