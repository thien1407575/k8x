/**
 * CS-06b-2b acceptance tests — route → history / deep link
 * (openspec/changes/cs-06b-2b-columns-views/design.md §History, §Deep link):
 * - every applied pods filter is stored on its tab as `toRouteQuery(ast)`
 *   (never the raw text) and re-applied when the tab becomes live again
 *   (Alt+← / Alt+→, focus) — supersedes CS-18a ruling Q4 for tabs that HAD a
 *   filter; a tab without one still starts empty;
 * - `view.showWorkloads {route}` (palette/agent deep link) decodes the route
 *   as untrusted input, opens/dedupes the Pods tab and applies the filter —
 *   never `allowLarge`, never a connect.
 *
 * Controllable `watchPods` fake (as App.kubectl.test.tsx) + the window's
 * command registry captured from `createCommandRegistry`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { CommandRegistry, DispatchResult } from "./lib/commands/registry";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = {
  args: WatchPodsArgs;
  onBatch: (b: WatchBatch) => void;
  id: string;
  unwatched: boolean;
  seq: number;
};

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
const open = () => subs().filter((s) => !s.unwatched);

function upsert(r: PodRow): PodDelta {
  return { op: "upsert", uid: `uid-${r.namespace}-${r.name}`, resourceVersion: "1", createdAt: null, row: r };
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

const POD = MOCK_PODS[1];
const sync = (sub: Sub) =>
  emit(sub, [{ op: "resyncStart" }, upsert(POD), { op: "resyncDone" }], { state: "live" });

async function connected() {
  render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(last());
  await screen.findByText(POD.name);
}

async function applyFilter(text: string) {
  const input = screen.getByTestId("filter-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

function run(args: Record<string, unknown>, source: "palette" | "agent" = "agent"): DispatchResult {
  const registry = fake.registry as CommandRegistry | null;
  if (registry === null) throw new Error("registry not captured");
  let result: DispatchResult | null = null;
  act(() => {
    result = registry.dispatch({ id: "view.showWorkloads", args, source }, { clusterConnected: true });
  });
  if (result === null) throw new Error("no dispatch result");
  return result;
}

const filterText = () => (screen.getByTestId("filter-input") as HTMLInputElement).value;
const tabs = () => screen.getAllByRole("tab").map((t) => t.textContent ?? "");
const back = () => fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });

beforeEach(() => {
  fake.subs.length = 0;
  fake.registry = null;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("App — per-tab filter route + history (CS-06b-2b)", () => {
  it("a tab's filter comes back when history returns to it; a new tab starts empty", async () => {
    await connected();
    await applyFilter("-l app=web restarts>3 --sort-by=-.metadata.name");
    await waitFor(() => expect(subs()).toHaveLength(2));
    sync(last());

    expect(run({ namespace: "web" }, "palette")).toMatchObject({ ok: true });
    await waitFor(() => expect(last().args.namespace).toBe("web"));
    expect(last().args.labelSelector).toBeUndefined();
    sync(last());
    await waitFor(() => expect(filterText()).toBe(""));

    back();
    await waitFor(() => expect(last().args.namespace).toBe("checkout"));
    expect(last().args).toMatchObject({ labelSelector: "app=web", allowLarge: false });
    expect(open()).toHaveLength(1);
    await waitFor(() => expect(filterText()).toBe("-l app=web --sort-by=-.metadata.name restarts>3"));

    fireEvent.keyDown(window, { key: "ArrowRight", altKey: true });
    await waitFor(() => expect(last().args.namespace).toBe("web"));
    expect(last().args.labelSelector).toBeUndefined();
    await waitFor(() => expect(filterText()).toBe(""));
  });

  it("Esc clears the tab's stored filter too", async () => {
    await connected();
    await applyFilter("-l app=web");
    await waitFor(() => expect(subs()).toHaveLength(2));
    fireEvent.keyDown(screen.getByTestId("filter-input"), { key: "Escape" });
    await waitFor(() => expect(subs()).toHaveLength(3));
    run({ namespace: "web" }, "palette");
    await waitFor(() => expect(last().args.namespace).toBe("web"));
    back();
    await waitFor(() => expect(last().args.namespace).toBe("checkout"));
    expect(last().args.labelSelector).toBeUndefined();
    expect(filterText()).toBe("");
  });

  it("a pasted secret flag never reaches the stored route (only toRouteQuery is kept)", async () => {
    await connected();
    await applyFilter("kubectl get pods -n web --token=SECRET-TOKEN-1 -w");
    await waitFor(() => expect(subs()).toHaveLength(2));
    run({ namespace: "jobs" }, "palette");
    await waitFor(() => expect(last().args.namespace).toBe("jobs"));
    back();
    await waitFor(() => expect(filterText()).toBe("-n web"));
    expect(last().args).toMatchObject({ namespace: "web", allowLarge: false });
    expect(document.body.innerHTML).not.toContain("SECRET-TOKEN-1");
  });
});

describe("App — view.showWorkloads {route} deep link (CS-06b-2b)", () => {
  it("opens the Pods tab with the decoded filter (never allowLarge)", async () => {
    await connected();
    const r = run({ namespace: "web", route: "l=app%3Dweb&sort=-.metadata.name&q=restarts%3E3" });
    expect(r).toMatchObject({ ok: true });
    await waitFor(() => expect(last().args.namespace).toBe("web"));
    expect(last().args).toMatchObject({ clusterId: "prod-eu-west", labelSelector: "app=web", allowLarge: false });
    expect(open()).toHaveLength(1);
    await waitFor(() => expect(filterText()).toBe("-l app=web --sort-by=-.metadata.name restarts>3"));
    expect(tabs().some((t) => t.includes("Pods · web"))).toBe(true);
  });

  it("a route for the already-live tab re-applies its filter in place (no new tab)", async () => {
    await connected();
    const before = tabs().length;
    expect(run({ namespace: "checkout", route: "l=app%3Dapi" })).toMatchObject({ ok: true });
    await waitFor(() => expect(subs()).toHaveLength(2));
    expect(last().args).toMatchObject({ namespace: "checkout", labelSelector: "app=api" });
    expect(subs()[0].unwatched).toBe(true);
    await waitFor(() => expect(filterText()).toBe("-l app=api"));
    expect(tabs()).toHaveLength(before);
  });

  it("an invalid route fails before anything opens", async () => {
    await connected();
    const before = tabs().length;
    for (const route of ["ns=Bad_NS", "q=-l+app%3Dweb", "sl=yes", "l=a&l=b"]) {
      const r = run({ namespace: "web", route });
      expect(r, route).toMatchObject({ ok: false, code: "failed" });
    }
    await act(async () => {
      await Promise.resolve();
    });
    expect(subs()).toHaveLength(1);
    expect(tabs()).toHaveLength(before);
  });
});
