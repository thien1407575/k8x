/**
 * CS-08b-1 acceptance tests — Events section of the pod Inspector
 * (openspec/changes/cs-08b-inspector-events/design.md §InspectorEvents;
 * ui-shell §5.2/§7/§9, PRINCIPLES D3).
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { Activity } from "../../lib/shell/activity";
import type { IpcError, PodDescribe, ResourceEvents } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { MOCK_POD_EVENTS } from "../../lib/inspect/events.fixtures";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const DESCRIBE = MOCK_POD_DESCRIBE[NAME];
const EVENTS = MOCK_POD_EVENTS[NAME];

const activity = (target = `pod/${NAME}`): Activity => ({
  id: "a-9",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target,
  zone: "right",
  pinned: false,
  sessionId: null,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const okDescribe = () => vi.fn<LoadDescribe>(async () => structuredClone(DESCRIBE));

async function withEvents(events: ResourceEvents = structuredClone(EVENTS)) {
  const loadDescribe = okDescribe();
  const loadEvents = vi.fn<LoadEvents>(async () => events);
  render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={loadEvents} />);
  await screen.findByTestId("inspector-events-list");
  return { loadDescribe, loadEvents };
}

describe("InspectorView events — loading", () => {
  it("loads events once, only after the describe snapshot is shown", async () => {
    const d = deferred<PodDescribe>();
    const loadEvents = vi.fn<LoadEvents>(async () => structuredClone(EVENTS));
    render(<InspectorView activity={activity()} loadDescribe={() => d.promise} loadEvents={loadEvents} />);
    expect(loadEvents).not.toHaveBeenCalled();
    expect(screen.queryByTestId("inspector-events")).toBeNull();
    await act(async () => d.resolve(structuredClone(DESCRIBE)));
    await screen.findByTestId("inspector-events-list");
    expect(loadEvents).toHaveBeenCalledTimes(1);
    expect(loadEvents).toHaveBeenCalledWith("prod-eu-west", "checkout", NAME);
  });

  it("makes no events call when the describe fails or the target is unsupported", async () => {
    const loadEvents = vi.fn<LoadEvents>(async () => structuredClone(EVENTS));
    const err: IpcError = { kind: "notFound", message: "cluster `prod-eu-west` is not connected" };
    const { unmount } = render(
      <InspectorView activity={activity()} loadDescribe={async () => Promise.reject(err)} loadEvents={loadEvents} />,
    );
    await screen.findByTestId("inspector-error");
    unmount();
    render(<InspectorView activity={activity("v1/pods")} loadDescribe={okDescribe()} loadEvents={loadEvents} />);
    await screen.findByTestId("inspector-error");
    expect(loadEvents).not.toHaveBeenCalled();
    expect(screen.queryByTestId("inspector-events")).toBeNull();
  });

  it("shows a loading line until the first events load resolves", async () => {
    const e = deferred<ResourceEvents>();
    render(<InspectorView activity={activity()} loadDescribe={okDescribe()} loadEvents={() => e.promise} />);
    expect(await screen.findByTestId("inspector-events-loading")).toBeTruthy();
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
    await act(async () => e.resolve(structuredClone(EVENTS)));
    expect(screen.queryByTestId("inspector-events-loading")).toBeNull();
    expect(screen.getByTestId("inspector-events-list")).toBeTruthy();
  });

  it("an events error shows reason — hint with its own Retry; the describe stays visible", async () => {
    const err: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: list events" };
    const loadDescribe = okDescribe();
    const loadEvents = vi
      .fn<LoadEvents>()
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce(structuredClone(EVENTS));
    render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={loadEvents} />);
    const box = await screen.findByTestId("inspector-events-error");
    expect(box.textContent).toContain("Forbidden");
    expect(box.textContent).toContain("check RBAC: list events");
    expect(screen.getByTestId("inspector-status").textContent).toContain("CrashLoopBackOff");
    expect(screen.queryByTestId("inspector-error")).toBeNull();
    fireEvent.click(screen.getByTestId("inspector-events-retry"));
    await screen.findByTestId("inspector-events-list");
    expect(loadEvents).toHaveBeenCalledTimes(2);
    expect(loadDescribe).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("inspector-events-error")).toBeNull();
  });

  it("Refresh reloads describe AND events, keeping the previous events visible meanwhile", async () => {
    const second = deferred<ResourceEvents>();
    const loadDescribe = okDescribe();
    const loadEvents = vi
      .fn<LoadEvents>()
      .mockResolvedValueOnce(structuredClone(EVENTS))
      .mockImplementationOnce(() => second.promise);
    render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={loadEvents} />);
    await screen.findByTestId("inspector-events-list");
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    await waitFor(() => expect(loadEvents).toHaveBeenCalledTimes(2));
    expect(loadDescribe).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("inspector-events-list")).toBeTruthy();
    expect(screen.queryByTestId("inspector-events-loading")).toBeNull();
    await act(async () => second.resolve({ events: [], truncated: false }));
    await screen.findByTestId("inspector-events-empty");
  });

  it("uses the fixture adapter when no loader is passed (App wiring unchanged)", async () => {
    render(<InspectorView activity={activity()} loadDescribe={okDescribe()} />);
    const first = await screen.findByTestId("inspector-event-0");
    expect(first.textContent).toContain("BackOff");
  });
});

describe("InspectorView events — content", () => {
  it("lists events newest first with type, reason, age (xN over), source and message", async () => {
    await withEvents();
    // CS-46 integrity-ack: Events is its own tab; the part is hidden until it is selected.
    fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const section = screen.getByTestId("inspector-events");
    expect(section.getAttribute("aria-label")).toBe("Events");
    expect(within(section).getByRole("heading").textContent).toBe("Events (4 · 2 warnings)");
    const items = within(screen.getByTestId("inspector-events-list")).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    const first = screen.getByTestId("inspector-event-0").textContent ?? "";
    expect(first).toContain("Warning");
    expect(first).toContain("BackOff");
    expect(first).toContain("2m (x12 over 1h)");
    expect(first).toContain("from kubelet, node-eu-1b-3");
    expect(first).toContain("Back-off restarting failed container api");
    const last = screen.getByTestId("inspector-event-3").textContent ?? "";
    expect(last).toContain("Scheduled");
    expect(last).toContain("1h");
    expect(last).not.toContain("(x");
    expect(last).toContain("from default-scheduler");
  });

  it("Warning is text + icon (never colour alone); Normal has no icon", async () => {
    await withEvents();
    const warn = screen.getByTestId("inspector-event-0");
    // cs-ui-q1 supersede S1 (design.md §Superseded tests): icon is an inline SVG, not the ⚠ glyph.
    expect(warn.querySelector('svg[data-icon="warning"][aria-hidden="true"]')).not.toBeNull();
    expect(warn.textContent).toContain("Warning");
    const normal = screen.getByTestId("inspector-event-1");
    expect(normal.textContent).toContain("Normal");
    expect(normal.querySelector("svg[data-icon]")).toBeNull(); // cs-ui-q1 supersede S1
  });

  it("empty list shows the retention hint", async () => {
    const loadEvents = vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }));
    render(<InspectorView activity={activity()} loadDescribe={okDescribe()} loadEvents={loadEvents} />);
    expect((await screen.findByTestId("inspector-events-empty")).textContent).toBe(
      "No events found — Kubernetes keeps events for about 1 hour by default.",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    expect(within(screen.getByTestId("inspector-events")).getByRole("heading").textContent).toBe("Events");
  });

  it("flags truncated lists", async () => {
    await withEvents({ ...structuredClone(EVENTS), truncated: true });
    expect(screen.getByTestId("inspector-events-truncated").textContent).toBe("Showing 4 events — more exist; the list may be incomplete.");
  });

  it("no truncated note when complete", async () => {
    await withEvents();
    expect(screen.queryByTestId("inspector-events-truncated")).toBeNull();
  });

  it("renders untrusted event strings as sanitized text only", async () => {
    const r = structuredClone(EVENTS);
    r.events[0].message = "<img src=x onerror=alert(1)> \u001b[31mred\u001b[0m ‮txt.exe";
    r.events[0].reason = "<marquee>Bold</marquee>";
    await withEvents(r);
    const section = screen.getByTestId("inspector-events");
    expect(section.querySelector("img")).toBeNull();
    expect(section.querySelector("marquee")).toBeNull();
    expect(section.textContent).not.toContain("\u001b");
    expect(section.textContent).not.toContain("‮");
    expect(screen.getByTestId("inspector-event-0").textContent).toContain("<img src=x onerror=alert(1)>");
    expect(screen.getByTestId("inspector-event-0").textContent).toContain("<marquee>Bold</marquee>");
  });
});
