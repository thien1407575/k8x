/**
 * CS-H1c L3 acceptance tests — `InspectorEvents` under React `StrictMode`
 * (openspec/changes/cs-h1c-error-body-cap/design.md §8).
 *
 * StrictMode (dev) mounts, runs the effect cleanups, then re-runs the effects.
 * Today the cleanup bumps the request id, so the first load's result is
 * dropped WITHOUT clearing the in-flight flag: the re-run effect sees "a load
 * is pending", only remembers a reload, and the section stays on
 * "Loading events…" forever (and every Refresh is swallowed).
 *
 * Contract: under StrictMode the section behaves like in production — the
 * mount shows the events (at most 2 `loadEvents` calls for the double mount),
 * the in-flight cap still holds (Refresh while pending ⇒ no extra call, one
 * coalesced follow-up), and a Refresh after it settled reloads at once.
 */
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import InspectorEvents, { type LoadEvents } from "./InspectorEvents";
import type { ResourceEvents } from "../../lib/api";
import { MOCK_POD_EVENTS } from "../../lib/inspect/events.fixtures";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const EVENTS = MOCK_POD_EVENTS[NAME];
/** Fail (not hang) when the section never leaves the loading state. */
const FIND = { timeout: 1500 };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function view(loadEvents: LoadEvents, reloadToken: number) {
  return (
    <StrictMode>
      <InspectorEvents
        clusterId="prod-eu-west"
        namespace="checkout"
        pod={NAME}
        loadEvents={loadEvents}
        reloadToken={reloadToken}
      />
    </StrictMode>
  );
}

describe("InspectorEvents — React StrictMode", () => {
  it("the first load is shown (no stuck 'Loading events…')", async () => {
    const loadEvents = vi.fn<LoadEvents>(async () => structuredClone(EVENTS));
    render(view(loadEvents, 0));
    await screen.findByTestId("inspector-events-list", undefined, FIND);
    expect(screen.queryByTestId("inspector-events-loading")).toBeNull();
    expect(loadEvents.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("Refresh after the load settled reloads immediately", async () => {
    const loadEvents = vi.fn<LoadEvents>(async () => structuredClone(EVENTS));
    const { rerender } = render(view(loadEvents, 0));
    await screen.findByTestId("inspector-events-list", undefined, FIND);
    const before = loadEvents.mock.calls.length;
    rerender(view(loadEvents, 1));
    await vi.waitFor(() => expect(loadEvents.mock.calls.length).toBe(before + 1), FIND);
  });

  it("the in-flight cap still holds: Refresh while pending coalesces into one follow-up", async () => {
    const pending: Array<ReturnType<typeof deferred<ResourceEvents>>> = [];
    const loadEvents = vi.fn<LoadEvents>(() => {
      const d = deferred<ResourceEvents>();
      pending.push(d);
      return d.promise;
    });
    const { rerender } = render(view(loadEvents, 0));
    const mountCalls = loadEvents.mock.calls.length;
    expect(mountCalls).toBeGreaterThanOrEqual(1);
    expect(mountCalls).toBeLessThanOrEqual(2);

    // Refresh ×3 while the mount load is pending: no new call.
    rerender(view(loadEvents, 1));
    rerender(view(loadEvents, 2));
    rerender(view(loadEvents, 3));
    expect(loadEvents.mock.calls.length, "no stacking while a load is pending").toBe(mountCalls);

    // Settle everything pending: exactly ONE coalesced follow-up starts.
    await act(async () => {
      for (const d of pending.splice(0)) d.resolve({ events: [], truncated: false });
    });
    await vi.waitFor(() => expect(loadEvents.mock.calls.length).toBe(mountCalls + 1), FIND);

    // The follow-up's result is shown.
    await act(async () => {
      for (const d of pending.splice(0)) d.resolve(structuredClone(EVENTS));
    });
    await screen.findByTestId("inspector-events-list", undefined, FIND);
    expect(loadEvents.mock.calls.length).toBe(mountCalls + 1);
  });
});
