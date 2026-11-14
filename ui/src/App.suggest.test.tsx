/**
 * CS-06b-2c-3 acceptance tests — App wiring
 * (openspec/changes/cs-06b-2c-3-autocomplete-views/design.md §App wiring, §CS-20 gate):
 * - FilterBar autocomplete is fed from the CACHE only (namespaces from rows +
 *   pins; label keys only while `-L` / `--show-labels` is applied) and typing
 *   never sends a request;
 * - the `workbench.switchNamespace` HANDLER validates `args.namespace` itself
 *   (defence in depth for CS-20: the registry schema already filters
 *   dispatches, so the test calls the registered handler directly).
 *
 * Harness = App.nspicker.test.tsx plus a `setHandlers` capture.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodLabels, PodRow_Serialize as PodRow } from "./lib/bindings";
import type { CommandHandlers } from "./lib/commands/registry";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; unwatched: boolean; seq: number };

const fake = vi.hoisted(() => ({ subs: [] as unknown[], handlers: null as unknown }));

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
      const setHandlers = registry.setHandlers.bind(registry);
      registry.setHandlers = (h: CommandHandlers) => {
        fake.handlers = h;
        setHandlers(h);
      };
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
const LABELS: PodLabels = { items: [{ key: "app", value: "checkout" }], truncated: false };
function sync(sub: Sub, labels?: PodLabels) {
  const upsert: PodDelta = {
    op: "upsert",
    uid: `uid-${POD.namespace}-${POD.name}`,
    resourceVersion: "1",
    createdAt: null,
    row: POD,
    ...(labels ? { labels } : {}),
  };
  emit(sub, [{ op: "resyncStart" }, upsert, { op: "resyncDone" }], { state: "live" });
}

async function connected(labels?: PodLabels) {
  render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(last(), labels);
  await screen.findByTestId("pods-table");
}

const input = () => screen.getByTestId("filter-input") as HTMLInputElement;
const typeText = (text: string) => fireEvent.change(input(), { target: { value: text } });
const optionTexts = () => screen.queryAllByTestId("filter-suggestion").map((o) => o.textContent);

beforeEach(() => {
  fake.subs.length = 0;
  fake.handlers = null;
});

describe("App — filter autocomplete (cache only)", () => {
  it("suggests cached namespaces after `-n` and typing sends no request", async () => {
    await connected();
    const before = subs().length;
    typeText("-n ");
    expect(optionTexts()).toEqual([POD.namespace]);
    typeText("-n zzz");
    expect(optionTexts()).toEqual([]);
    expect(subs()).toHaveLength(before);
  });

  it("suggests label keys only once labels are enabled (`--show-labels` applied), still with no new request", async () => {
    await connected();
    typeText("--show-labels");
    fireEvent.keyDown(input(), { key: "Enter" });
    await waitFor(() => expect(subs()).toHaveLength(2)); // resubscribed with includeLabels
    sync(last(), LABELS);
    await screen.findByTestId("pods-table");
    const before = subs().length;
    typeText("-l ap");
    expect(optionTexts()).toEqual(["app"]);
    expect(subs()).toHaveLength(before);
  });

  it("does not suggest label keys while labels are not enabled, even if rows in the cache carry labels", async () => {
    await connected(LABELS);
    typeText("-l ap");
    expect(optionTexts()).toEqual([]);
  });
});

describe("App — workbench.switchNamespace handler validates its argument (CS-20 gate)", () => {
  const handler = () => {
    const h = fake.handlers as CommandHandlers | null;
    if (h === null || h["workbench.switchNamespace"] === undefined) throw new Error("handler not captured");
    return h["workbench.switchNamespace"];
  };

  it("rejects an invalid namespace with a fixed message that never echoes it; no tab, no request", async () => {
    await connected();
    const before = subs().length;
    for (const bad of ["Bad_NS", "a‮b", "", "x".repeat(64), "a,b", "../x", "<b>x</b>"]) {
      let result: unknown;
      act(() => {
        result = handler()({ namespace: bad }, "agent");
      });
      expect(result, JSON.stringify(bad)).toEqual({ ok: false, code: "failed", message: "invalid namespace" });
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(subs()).toHaveLength(before);
  });

  it("still accepts a valid name and the all-namespaces sentinel `*`", async () => {
    await connected();
    let result: unknown;
    act(() => {
      result = handler()({ namespace: "payments" }, "menu");
    });
    expect(result).toEqual({ ok: true, value: { namespace: "payments" } });
    await waitFor(() => expect(last().args.namespace).toBe("payments"));
    act(() => {
      result = handler()({ namespace: "*" }, "palette");
    });
    expect(result).toEqual({ ok: true, value: { namespace: "*" } });
  });
});
