/**
 * CS-21-2c acceptance - Events section of the generic object panel.
 *
 * DOM contract (frozen here; copy from ui-ux.md section 5.2):
 *   root `<section data-testid="object-events" aria-label="Events">`;
 *   `object-events-loading` while the load is pending (also right after a retarget);
 *   `object-events-empty` text "No events found.";
 *   `object-events-list` (`<ul>`) with `<li data-testid="object-event-<i>">` in
 *   wire order; Warning items contain "Warning:" (text, not colour only);
 *   `object-events-truncated` text "Showing latest 200 events." when the server
 *   said truncated or more than 200 arrived (list capped at 200);
 *   `object-events-error` (role alert, static message, never the server text)
 *   + `object-events-retry` that re-calls the loader.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ObjectEvents from "./ObjectEvents";
import type { KubeEvent_Serialize, ResourceEvents_Serialize, ResourceRef } from "../../../lib/bindings";

const EVIL = "<img src=x onerror=alert(1)>";
const SERVER_ECHO = "server-said-hunter2";
const target: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "web" };

const ev = (over: Partial<KubeEvent_Serialize> = {}): KubeEvent_Serialize => ({
  type: "Normal",
  reason: "Scheduled",
  message: "assigned",
  count: 1,
  source: "scheduler",
  fieldPath: null,
  firstSeen: null,
  lastSeen: null,
  ageSecs: 30,
  firstAgeSecs: 30,
  ...over,
});
type Loader = (c: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>;
const loaderOf = (r: ResourceEvents_Serialize) => vi.fn<Loader>(async () => r);

describe("ObjectEvents", () => {
  it("loads once for (clusterId, target) and shows loading first", async () => {
    const load = loaderOf({ events: [ev()], truncated: false });
    render(<ObjectEvents clusterId="prod" target={target} loadEvents={load} />);
    expect(screen.getByTestId("object-events-loading")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("object-events-list")).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("prod", target);
    expect(screen.queryByTestId("object-events-loading")).toBeNull();
  });

  it("an inline (new identity every render) loader does not reload on re-render", async () => {
    const load = loaderOf({ events: [ev()], truncated: false });
    const { rerender } = render(<ObjectEvents clusterId="prod" target={target} loadEvents={(c, t) => load(c, t)} />);
    await screen.findByTestId("object-events-list");
    rerender(<ObjectEvents clusterId="prod" target={{ ...target }} loadEvents={(c, t) => load(c, t)} />);
    await new Promise((r) => setTimeout(r, 10));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("lists events in wire order; reason/message as text; Warning prefixed", async () => {
    const load = loaderOf({
      events: [
        ev({ type: "Warning", reason: "BackOff", message: "restarting failed container" }),
        ev({ type: "Normal", reason: "Pulled", message: "image present" }),
      ],
      truncated: false,
    });
    render(<ObjectEvents clusterId="prod" target={target} loadEvents={load} />);
    const first = await screen.findByTestId("object-event-0");
    const second = screen.getByTestId("object-event-1");
    expect(first.textContent).toContain("Warning:");
    expect(first.textContent).toContain("BackOff");
    expect(first.textContent).toContain("restarting failed container");
    expect(second.textContent).not.toContain("Warning:");
    expect(second.textContent).toContain("Pulled");
    expect(second.textContent).toContain("image present");
    expect(screen.queryByTestId("object-events-truncated")).toBeNull();
    expect(screen.queryByTestId("object-events-empty")).toBeNull();
  });

  it("renders hostile reason/message/source as literal text (no element injected)", async () => {
    const load = loaderOf({ events: [ev({ reason: EVIL, message: EVIL, source: EVIL })], truncated: false });
    const { container } = render(<ObjectEvents clusterId="prod" target={target} loadEvents={load} />);
    const item = await screen.findByTestId("object-event-0");
    expect(item.textContent).toContain(EVIL);
    expect(container.querySelector("img")).toBeNull();
  });

  it("null reason/message/source do not crash", async () => {
    const load = loaderOf({ events: [ev({ reason: null, message: null, source: null })], truncated: false });
    render(<ObjectEvents clusterId="prod" target={target} loadEvents={load} />);
    expect(await screen.findByTestId("object-event-0")).toBeTruthy();
  });

  it("empty -> 'No events found.' and no list", async () => {
    render(<ObjectEvents clusterId="prod" target={target} loadEvents={loaderOf({ events: [], truncated: false })} />);
    const empty = await screen.findByTestId("object-events-empty");
    expect(empty.textContent).toBe("No events found.");
    expect(screen.queryByTestId("object-events-list")).toBeNull();
  });

  it("caps the rendered list at 200 and shows the truncated note", async () => {
    const events = Array.from({ length: 230 }, (_, i) => ev({ reason: `R${i}` }));
    render(<ObjectEvents clusterId="prod" target={target} loadEvents={loaderOf({ events, truncated: false })} />);
    await screen.findByTestId("object-events-list");
    expect(screen.getByTestId("object-event-199").textContent).toContain("R199");
    expect(screen.queryByTestId("object-event-200")).toBeNull();
    expect(screen.getByTestId("object-events-truncated").textContent).toBe("Showing latest 200 events.");
  });

  it("server-side truncated=true shows the note too", async () => {
    render(<ObjectEvents clusterId="prod" target={target} loadEvents={loaderOf({ events: [ev()], truncated: true })} />);
    expect((await screen.findByTestId("object-events-truncated")).textContent).toBe("Showing latest 200 events.");
  });

  it("error -> role alert, static message (server text never echoed); Retry re-calls the loader", async () => {
    const load = vi
      .fn<Loader>()
      .mockRejectedValueOnce({ kind: "k8s", code: 500, reason: "InternalError", hint: SERVER_ECHO })
      .mockResolvedValueOnce({ events: [ev()], truncated: false });
    render(<ObjectEvents clusterId="prod" target={target} loadEvents={load} />);
    const err = await screen.findByTestId("object-events-error");
    expect(err.getAttribute("role")).toBe("alert");
    expect(err.textContent ?? "").not.toContain(SERVER_ECHO);
    expect((err.textContent ?? "").trim().length).toBeGreaterThan(0);
    fireEvent.click(screen.getByTestId("object-events-retry"));
    await waitFor(() => expect(screen.getByTestId("object-events-list")).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("object-events-error")).toBeNull();
  });

  it("a non-IpcError rejection also gets the static alert (no throw)", async () => {
    const load = vi.fn<Loader>().mockRejectedValue(new Error(SERVER_ECHO));
    render(<ObjectEvents clusterId="prod" target={target} loadEvents={load} />);
    const err = await screen.findByTestId("object-events-error");
    expect(err.textContent ?? "").not.toContain(SERVER_ECHO);
  });

  it("a result arriving after unmount is dropped (no React error)", async () => {
    let resolve: (r: ResourceEvents_Serialize) => void = () => {};
    const load = vi.fn<Loader>(() => new Promise((r) => (resolve = r)));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = render(<ObjectEvents clusterId="prod" target={target} loadEvents={load} />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    unmount();
    resolve({ events: [ev()], truncated: false });
    await new Promise((r) => setTimeout(r, 10));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("A -> B -> A without a remount: only the LAST request's result is shown (out-of-order guard, review A1)", async () => {
    const B: ResourceRef = { ...target, name: "api" };
    const pending: Array<{ name: string; resolve: (r: ResourceEvents_Serialize) => void }> = [];
    const load = vi.fn<Loader>((_c, t) => new Promise((resolve) => pending.push({ name: t.name, resolve })));
    const { rerender } = render(<ObjectEvents clusterId="prod" target={target} loadEvents={load} />);
    rerender(<ObjectEvents clusterId="prod" target={B} loadEvents={load} />);
    rerender(<ObjectEvents clusterId="prod" target={{ ...target }} loadEvents={load} />);
    await waitFor(() => expect(pending).toHaveLength(3));
    const [a1, b, a2] = pending;
    expect([a1.name, b.name, a2.name]).toEqual(["web", "api", "web"]);
    const one = (msg: string): ResourceEvents_Serialize => ({ events: [ev({ message: msg })], truncated: false });
    a2.resolve(one("FRESH-A"));
    await screen.findByText(/FRESH-A/);
    b.resolve(one("STALE-B"));
    a1.resolve(one("STALE-A"));
    await new Promise((r) => setTimeout(r, 20));
    const text = screen.getByTestId("object-events").textContent ?? "";
    expect(text).toContain("FRESH-A");
    expect(text).not.toContain("STALE-B");
    expect(text).not.toContain("STALE-A");
  });

  it("retargeting clears the previous object's events immediately (never shows A under B)", async () => {
    const B: ResourceRef = { ...target, name: "api" };
    const load = vi.fn<Loader>((_c, t) =>
      t.name === "web" ? Promise.resolve({ events: [ev({ message: "ONLY-A" })], truncated: false }) : new Promise(() => {}),
    );
    const { rerender } = render(<ObjectEvents clusterId="prod" target={target} loadEvents={load} />);
    await screen.findByText(/ONLY-A/);
    rerender(<ObjectEvents clusterId="prod" target={B} loadEvents={load} />);
    expect(screen.queryByText(/ONLY-A/)).toBeNull();
    expect(screen.getByTestId("object-events-loading")).toBeTruthy();
  });
});
