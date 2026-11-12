/**
 * CS-H1 item 5 (CS-08b L3) acceptance tests — at most ONE events request in
 * flight per Inspector (openspec/changes/cs-h1-response-hardening/design.md
 * §5 "Events in-flight cap").
 *
 * Contract: while an events load is pending, a Refresh (reloadToken change)
 * does NOT start another `loadEvents` call; it is remembered and exactly one
 * follow-up load runs after the pending one settles (so the result is never
 * stale). Repeated Refresh clicks while pending coalesce into that single
 * follow-up. The Refresh button itself keeps its CS-08a behaviour.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { Activity } from "../../lib/shell/activity";
import type { ResourceEvents } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { MOCK_POD_EVENTS } from "../../lib/inspect/events.fixtures";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const DESCRIBE = MOCK_POD_DESCRIBE[NAME];
const EVENTS = MOCK_POD_EVENTS[NAME];

const activity = (): Activity => ({
  id: "a-h1",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function clickRefreshWhenEnabled() {
  const button = await screen.findByTestId("inspector-refresh");
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
}

describe("InspectorEvents — in-flight cap", () => {
  it("Refresh while the first events load is pending starts no second call; one follow-up after it settles", async () => {
    const first = deferred<ResourceEvents>();
    const loadDescribe = vi.fn<LoadDescribe>(async () => structuredClone(DESCRIBE));
    const loadEvents = vi
      .fn<LoadEvents>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementation(async () => structuredClone(EVENTS));
    render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={loadEvents} />);
    await screen.findByTestId("inspector-events-loading");
    expect(loadEvents).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 5; i++) {
      await clickRefreshWhenEnabled();
    }
    await waitFor(() => expect(loadDescribe).toHaveBeenCalledTimes(6));
    expect(loadEvents, "no stacking while a load is pending").toHaveBeenCalledTimes(1);

    await act(async () => first.resolve({ events: [], truncated: false }));
    await screen.findByTestId("inspector-events-list");
    expect(loadEvents, "exactly one coalesced follow-up").toHaveBeenCalledTimes(2);
  });

  it("a Refresh after the load settled reloads immediately (unchanged)", async () => {
    const loadDescribe = vi.fn<LoadDescribe>(async () => structuredClone(DESCRIBE));
    const loadEvents = vi.fn<LoadEvents>(async () => structuredClone(EVENTS));
    render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={loadEvents} />);
    await screen.findByTestId("inspector-events-list");
    expect(loadEvents).toHaveBeenCalledTimes(1);
    await clickRefreshWhenEnabled();
    await waitFor(() => expect(loadEvents).toHaveBeenCalledTimes(2));
  });
});
