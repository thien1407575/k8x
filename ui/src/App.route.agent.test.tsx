/**
 * CS-06b-2c-1 acceptance tests — `view.showWorkloads {route}` as an agent
 * would call it (cs-06b-2b security review L2/L3/L4 — these gate CS-20;
 * openspec/changes/cs-06b-2c-columns-autocomplete/design.md §Deep-link
 * hardening):
 * - every decode failure reports ONE generic message (codec messages can
 *   echo decoded values) — L3;
 * - control / bidi characters never reach a tab — L2;
 * - success is reported only when the canonical route is stored on the tab
 *   — L4;
 * - more than 6 namespaces never opens anything.
 *
 * Harness = App.route.test.tsx (controllable `watchPods` fake + the
 * window's command registry).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { CommandRegistry, DispatchResult } from "./lib/commands/registry";
import { INVALID_ROUTE_MESSAGE, ROUTE_NOT_STORED_MESSAGE, routeToFilter, toRouteQuery } from "./lib/filter/route";
import { MAX_ACTIVITY_ROUTE_LENGTH } from "./lib/shell/shellStore";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; unwatched: boolean; seq: number };

const fake = vi.hoisted(() => ({ subs: [] as unknown[], registry: null as unknown }));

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

vi.mock("./lib/commands/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/commands/registry")>();
  return {
    ...actual,
    createCommandRegistry: (...args: Parameters<typeof actual.createCommandRegistry>) => {
      const registry = actual.createCommandRegistry(...args);
      fake.registry = registry;
      return registry;
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];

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

const POD: PodRow = MOCK_PODS[1];
const upsert = (r: PodRow): PodDelta => ({
  op: "upsert",
  uid: `uid-${r.namespace}-${r.name}`,
  resourceVersion: "1",
  createdAt: null,
  row: r,
});

async function connected() {
  render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  emit(last(), [{ op: "resyncStart" }, upsert(POD), { op: "resyncDone" }], { state: "live" });
  await screen.findByText(POD.name);
}

function agent(args: Record<string, unknown>): DispatchResult {
  const registry = fake.registry as CommandRegistry | null;
  if (registry === null) throw new Error("registry not captured");
  let result: DispatchResult | null = null;
  act(() => {
    result = registry.dispatch({ id: "view.showWorkloads", args, source: "agent" }, { clusterConnected: true });
  });
  if (result === null) throw new Error("no dispatch result");
  return result;
}

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const tabs = () => screen.getAllByRole("tab").map((t) => t.textContent ?? "");

/** Nothing new opened: no new tab, no new watch request. */
async function nothingOpened(tabsBefore: number) {
  await flush();
  expect(subs()).toHaveLength(1);
  expect(tabs()).toHaveLength(tabsBefore);
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.registry = null;
});

describe("App — agent deep link hardening (CS-06b-2c-1)", () => {
  it("a route with more than 6 namespaces fails with the generic message and opens nothing", async () => {
    await connected();
    const before = tabs().length;
    const r = agent({ namespace: "web", route: "ns=a,b,c,d,e,f,g" });
    expect(r).toMatchObject({ ok: false, code: "failed", message: INVALID_ROUTE_MESSAGE });
    await nothingOpened(before);
  });

  it("decode errors never echo the route: one generic message for every failure (L3)", async () => {
    await connected();
    const before = tabs().length;
    for (const route of ["ns=Bad_NS", "L=SECRET%1B", "l=app%3D%25SECRET", "sort=.SECRET", "sl=yes", "l=a&l=b"]) {
      const r = agent({ namespace: "web", route });
      expect(r, route).toMatchObject({ ok: false, code: "failed", message: INVALID_ROUTE_MESSAGE });
      expect(JSON.stringify(r)).not.toContain("SECRET");
    }
    await nothingOpened(before);
  });

  it("control or bidi characters in a route never reach a tab (L2)", async () => {
    await connected();
    const before = tabs().length;
    for (const route of ["q=evil%E2%80%AEtxt", "q=a%1B%5B31mb", "fs=metadata.name%3Da%07"]) {
      const r = agent({ namespace: "web", route });
      expect(r, route).toMatchObject({ ok: false, code: "failed", message: INVALID_ROUTE_MESSAGE });
    }
    await nothingOpened(before);
    expect(document.body.innerHTML).not.toContain("‮");
  });

  it("a route whose canonical form cannot be stored on the tab fails before anything opens (L4)", async () => {
    await connected();
    const before = tabs().length;
    // `=` and `,` are re-encoded by toRouteQuery: a ≤ 8192 input grows past the tab limit.
    const l = Array.from({ length: 800 }, (_, i) => `k${i % 10}=v`).join(",").slice(0, 3990).replace(/,[^,]*$/, "");
    const fs = Array.from({ length: 300 }, () => "metadata.name=a").join(",").slice(0, 3990).replace(/,[^,]*$/, "");
    const route = `l=${l}&fs=${fs}`;
    expect(route.length).toBeLessThanOrEqual(MAX_ACTIVITY_ROUTE_LENGTH);
    const decoded = routeToFilter(route);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(toRouteQuery(decoded.ast).length).toBeGreaterThan(MAX_ACTIVITY_ROUTE_LENGTH);

    const r = agent({ namespace: "web", route });
    expect(r).toMatchObject({ ok: false, code: "failed", message: ROUTE_NOT_STORED_MESSAGE });
    await nothingOpened(before);
  });
});
