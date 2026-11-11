/**
 * CS-06 acceptance tests — live pods view wired in App
 * (openspec/changes/cs-06-live-table/design.md §App wiring, ui-shell §4.2/§5.3/§6.3/§7).
 *
 * `watchPods` is replaced by a controllable fake so each test drives the
 * exact `watch-batch` sequence; everything else runs in mock mode.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = {
  args: WatchPodsArgs;
  onBatch: (b: WatchBatch) => void;
  id: string;
  unwatched: boolean;
  seq: number;
};

const fake = vi.hoisted(() => ({ subs: [] as unknown[] }));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, unwatched: false, seq: 0 };
      fake.subs.push(sub);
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

function upsert(r: PodRow): PodDelta {
  return { op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r };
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

function sync(sub: Sub, rows: PodRow[]) {
  emit(sub, [{ op: "resyncStart" }, ...rows.map(upsert), { op: "resyncDone" }], { state: "live" });
}

const CRASH = MOCK_PODS[0]; // checkout-api-7d9f8b6c4-x2k9p CrashLoopBackOff
const RUNNING = MOCK_PODS[1]; // checkout-api-6b8d7f5c9-q8f2j Running

async function connected() {
  render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(last(), [CRASH, RUNNING]);
  await screen.findByText(CRASH.name);
}

async function applyFilter(text: string) {
  const input = screen.getByTestId("filter-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

beforeEach(() => {
  fake.subs.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("App — live pods (CS-06)", () => {
  it("subscribes for the pinned cluster + default namespace and renders the synced rows", async () => {
    await connected();
    expect(last().args).toEqual({
      clusterId: "prod-eu-west",
      namespace: "checkout",
      allNamespaces: false,
      allowLarge: false,
    });
    expect(screen.getByText(RUNNING.name)).toBeTruthy();
    expect(screen.getByTestId("live-status").textContent).toContain("Live");
    expect(screen.getByTestId("live-status").textContent).toMatch(/updated/i);
  });

  it("applies live upserts and deletes without reloading", async () => {
    await connected();
    emit(last(), [upsert({ ...RUNNING, status: "Terminating" })]);
    const row = await screen.findByTestId(`pod-row-${RUNNING.name}`);
    expect(within(row).getByText("Terminating")).toBeTruthy();
    emit(last(), [{ op: "delete", uid: `uid-${RUNNING.name}` }]);
    await waitFor(() => expect(screen.queryByText(RUNNING.name)).toBeNull());
    expect(subs()).toHaveLength(1);
  });

  it("reconnecting keeps rows, marks them stale and shows retry count on the banner", async () => {
    await connected();
    emit(last(), [], { state: "reconnecting", attempt: 2 });
    expect(await screen.findByTestId("stale-label")).toBeTruthy();
    expect(screen.getByTestId("live-status").textContent).toContain("Reconnecting");
    expect(screen.getByTestId("banner-pill").textContent).toMatch(/Reconnecting.*retry 2/);
    expect(screen.getByText(CRASH.name)).toBeTruthy();
  });

  it("'/' on the table focuses the filter; local terms filter without resubscribing", async () => {
    await connected();
    const view = screen.getByTestId("pods-view");
    view.focus();
    fireEvent.keyDown(view, { key: "/" });
    expect(document.activeElement).toBe(screen.getByTestId("filter-input"));
    await applyFilter("!crashloop");
    await waitFor(() => expect(screen.queryByText(CRASH.name)).toBeNull());
    expect(screen.getByText(RUNNING.name)).toBeTruthy();
    expect(subs()).toHaveLength(1);
    expect(screen.getByTestId("filter-chip").textContent).toContain("local");
  });

  it("server filters resubscribe with selectors and unwatch the previous subscription", async () => {
    await connected();
    const first = last();
    await applyFilter("-l app=web --field-selector status.phase!=Running");
    await waitFor(() => expect(subs()).toHaveLength(2));
    expect(first.unwatched).toBe(true);
    expect(last().args).toEqual({
      clusterId: "prod-eu-west",
      namespace: "checkout",
      allNamespaces: false,
      labelSelector: "app=web",
      fieldSelector: "status.phase!=Running",
      allowLarge: false,
    });
    // Old rows stay until the new subscription syncs (no blank table).
    expect(screen.getByText(CRASH.name)).toBeTruthy();
    sync(last(), [RUNNING]);
    await waitFor(() => expect(screen.queryByText(CRASH.name)).toBeNull());
    const chips = screen.getAllByTestId("filter-chip").map((c) => c.textContent ?? "");
    expect(chips.every((c) => c.includes("server"))).toBe(true);
  });

  it("a syntax error is shown under the input and leaves table and subscription alone", async () => {
    await connected();
    await applyFilter("-l env in (prod");
    expect(await screen.findByTestId("filter-error")).toBeTruthy();
    expect(screen.getByText(CRASH.name)).toBeTruthy();
    expect(subs()).toHaveLength(1);
  });

  it("Esc clears a server filter and resubscribes without selectors", async () => {
    await connected();
    await applyFilter("-l app=web");
    await waitFor(() => expect(subs()).toHaveLength(2));
    fireEvent.keyDown(screen.getByTestId("filter-input"), { key: "Escape" });
    await waitFor(() => expect(subs()).toHaveLength(3));
    expect(last().args.labelSelector).toBeUndefined();
    expect(screen.queryAllByTestId("filter-chip")).toHaveLength(0);
  });

  it("apiserver selector errors appear under the filter, sanitized, rows kept", async () => {
    await connected();
    await applyFilter("-l app=web");
    await waitFor(() => expect(subs()).toHaveLength(2));
    emit(last(), [], {
      state: "failed",
      error: { kind: "k8s", code: 0, reason: "BadRequest", hint: "the API server rejected the label/field selector" },
    });
    const err = await screen.findByTestId("filter-server-error");
    expect(err.textContent).toContain("rejected the label/field selector");
    expect(screen.getByText(CRASH.name)).toBeTruthy();
  });

  it("-A over the large-list threshold warns and offers Load anyway (UXR-10)", async () => {
    await connected();
    await applyFilter("-A");
    await waitFor(() => expect(subs()).toHaveLength(2));
    expect(last().args).toMatchObject({ allNamespaces: true, allowLarge: false });
    expect(last().args.namespace).toBeUndefined();
    emit(last(), [], { state: "tooLarge", count: 5000, limit: 2000 });
    const warning = await screen.findByTestId("large-list-warning");
    expect(warning.textContent).toContain("2000");
    expect(warning.textContent).toContain("5000");
    fireEvent.click(within(warning).getByTestId("load-anyway"));
    await waitFor(() => expect(subs()).toHaveLength(3));
    expect(last().args).toMatchObject({ allNamespaces: true, allowLarge: true });
    sync(last(), [{ ...RUNNING, namespace: "kube-system", name: "coredns-1" }]);
    expect(await screen.findByRole("columnheader", { name: "Namespace" })).toBeTruthy();
  });

  it("Refresh and 'r' resubscribe with the same arguments", async () => {
    await connected();
    fireEvent.click(screen.getByTestId("refresh-pods"));
    await waitFor(() => expect(subs()).toHaveLength(2));
    expect(subs()[0].unwatched).toBe(true);
    expect(last().args).toEqual(subs()[0].args);
    const view = screen.getByTestId("pods-view");
    view.focus();
    fireEvent.keyDown(view, { key: "r" });
    await waitFor(() => expect(subs()).toHaveLength(3));
  });

  it("density toggle switches the table between compact and comfortable", async () => {
    await connected();
    expect(screen.getByTestId("pods-table").getAttribute("data-density")).toBe("compact");
    fireEvent.click(screen.getByTestId("density-toggle"));
    expect(screen.getByTestId("pods-table").getAttribute("data-density")).toBe("comfortable");
  });

  it("a fatal error without server filter renders the error state with the hint", async () => {
    await connected();
    emit(last(), [], {
      state: "failed",
      error: { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: your user needs `watch` on `pods`" },
    });
    const state = await screen.findByTestId("error-state");
    expect(state.textContent).toContain("check RBAC");
    expect(state.textContent).toContain("403");
  });
});
