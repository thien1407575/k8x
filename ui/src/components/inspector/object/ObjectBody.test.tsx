/**
 * CS-21-2c acceptance - body of the generic object panel (Overview + JSON +
 * Events) driven by `ObjectView` / `ResourceEvents`.
 *
 * DOM contract (frozen here):
 *   root `object-body`; document order Overview -> JSON -> Events.
 *   - `object-body-loading` (aria-busy) until the view settles;
 *   - ok: `object-body-overview` with `object-body-name`, `object-body-namespace`
 *     (omitted when cluster-scoped), `object-body-deleted` (only when terminating),
 *     `object-body-labels` holding one `object-body-label` chip per shown label
 *     (first 3) + `object-body-labels-more` "+N more" when more exist;
 *     `object-body-json` = `<pre>` with `jsonText` as a text node;
 *     `object-body-masked` "Secret values are hidden" when `masked`;
 *   - `truncated`: `object-body-toolarge` (text matches /too large/i and /YAML/),
 *     no `object-body-json`;
 *   - unparsable json: `object-body-invalid` (role alert), no throw;
 *   - load error: `object-body-error` (role alert, static message, server text never
 *     echoed) + `object-body-retry`;
 *   - `ObjectEvents` is always mounted below (the view failing/too large never
 *     hides or blocks events), fed by `loadEvents`.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ObjectBody from "./ObjectBody";
import type { ObjectView, ResourceEvents_Serialize, ResourceRef } from "../../../lib/bindings";

const EVIL = "<img src=x onerror=alert(1)>";
const SERVER_ECHO = "server-said-hunter2";
const target: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "web" };
const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };

const doc = (over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => ({
  apiVersion: "apps/v1",
  kind: "Deployment",
  metadata: { name: "web", namespace: "checkout", creationTimestamp: "2026-11-13T09:14:00Z", ...meta },
  spec: { replicas: 2 },
  ...over,
});
const view = (d: unknown, over: Partial<ObjectView> = {}): ObjectView => ({
  json: JSON.stringify(d),
  kind: "Deployment",
  apiVersion: "apps/v1",
  masked: false,
  truncated: false,
  ...over,
});
type ViewLoader = (c: string, t: ResourceRef) => Promise<ObjectView>;
type EventsLoader = (c: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>;
const eventsOk = () => vi.fn<EventsLoader>(async () => noEvents);

describe("ObjectBody", () => {
  it("loading -> overview + JSON + events, view loaded once for (clusterId, target)", async () => {
    const loadView = vi.fn<ViewLoader>(async () => view(doc({}, { labels: { app: "web" } })));
    const loadEvents = eventsOk();
    render(<ObjectBody clusterId="prod" target={target} loadView={loadView} loadEvents={loadEvents} />);
    expect(screen.getByTestId("object-body-loading")).toBeTruthy();
    await screen.findByTestId("object-body-overview");
    expect(screen.queryByTestId("object-body-loading")).toBeNull();
    expect(screen.getByTestId("object-body-name").textContent).toContain("web");
    expect(screen.getByTestId("object-body-namespace").textContent).toContain("checkout");
    expect(screen.getAllByTestId("object-body-label").map((e) => e.textContent)).toEqual([expect.stringContaining("app")]);
    expect(screen.getByTestId("object-body-json").textContent).toContain('"replicas"');
    await screen.findByTestId("object-events-empty");
    expect(loadView).toHaveBeenCalledTimes(1);
    expect(loadView).toHaveBeenCalledWith("prod", target);
    expect(loadEvents).toHaveBeenCalledTimes(1);
    expect(loadEvents).toHaveBeenCalledWith("prod", target);
  });

  it("document order is Overview -> JSON -> Events", async () => {
    render(<ObjectBody clusterId="prod" target={target} loadView={async () => view(doc())} loadEvents={eventsOk()} />);
    const overview = await screen.findByTestId("object-body-overview");
    const json = screen.getByTestId("object-body-json");
    const events = await screen.findByTestId("object-events");
    const before = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(before(overview, json)).toBe(true);
    expect(before(json, events)).toBe(true);
  });

  it("labels: first 3 chips and '+N more' for the rest", async () => {
    const labels = { a: "1", b: "2", c: "3", d: "4", e: "5" };
    render(<ObjectBody clusterId="prod" target={target} loadView={async () => view(doc({}, { labels }))} loadEvents={eventsOk()} />);
    await screen.findByTestId("object-body-overview");
    expect(screen.getAllByTestId("object-body-label")).toHaveLength(3);
    expect(screen.getByTestId("object-body-labels-more").textContent).toBe("+2 more");
  });

  it("cluster-scoped object: no namespace row; terminating object shows a Deleted row", async () => {
    const node: ResourceRef = { group: "", version: "v1", resource: "nodes", namespace: null, name: "n1" };
    const d = { apiVersion: "v1", kind: "Node", metadata: { name: "n1", deletionTimestamp: "2026-11-16T00:00:00Z" } };
    render(<ObjectBody clusterId="prod" target={node} loadView={async () => view(d, { kind: "Node", apiVersion: "v1" })} loadEvents={eventsOk()} />);
    await screen.findByTestId("object-body-overview");
    expect(screen.queryByTestId("object-body-namespace")).toBeNull();
    expect(screen.getByTestId("object-body-deleted").textContent).toContain("2026-11-16");
  });

  it("cluster text is rendered as literal text, never HTML (JSON, labels, name)", async () => {
    const d = doc({ spec: { note: EVIL } }, { labels: { tier: EVIL }, annotations: { x: EVIL } });
    const { container } = render(
      <ObjectBody clusterId="prod" target={target} loadView={async () => view(d)} loadEvents={eventsOk()} />,
    );
    await screen.findByTestId("object-body-overview");
    expect(screen.getByTestId("object-body-json").textContent).toContain(EVIL);
    expect(screen.getByTestId("object-body-labels").textContent).toContain(EVIL);
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toContain("<img");
  });

  it("masked Secret shows the masked note", async () => {
    const secret: ResourceRef = { group: "", version: "v1", resource: "secrets", namespace: "checkout", name: "s" };
    const d = { apiVersion: "v1", kind: "Secret", metadata: { name: "s", namespace: "checkout" }, data: { k: "<masked>" } };
    render(<ObjectBody clusterId="prod" target={secret} loadView={async () => view(d, { masked: true, kind: "Secret", apiVersion: "v1" })} loadEvents={eventsOk()} />);
    const note = await screen.findByTestId("object-body-masked");
    expect(note.textContent).toContain("Secret values are hidden");
    expect(screen.getByTestId("object-body-json").textContent).toContain("<masked>");
  });

  it("truncated + empty json -> 'too large - open YAML' notice, no JSON, events still load", async () => {
    const loadEvents = eventsOk();
    render(
      <ObjectBody clusterId="prod" target={target} loadView={async () => view(null, { truncated: true, json: "" })} loadEvents={loadEvents} />,
    );
    const notice = await screen.findByTestId("object-body-toolarge");
    expect(notice.textContent).toMatch(/too large/i);
    expect(notice.textContent).toMatch(/YAML/);
    expect(screen.queryByTestId("object-body-json")).toBeNull();
    expect(screen.queryByTestId("object-body-error")).toBeNull();
    await screen.findByTestId("object-events-empty");
    expect(loadEvents).toHaveBeenCalledTimes(1);
  });

  it.each(["{not json", "[]", ""])("unparsable json %j -> invalid alert, no throw", async (json) => {
    render(<ObjectBody clusterId="prod" target={target} loadView={async () => view(null, { json })} loadEvents={eventsOk()} />);
    const bad = await screen.findByTestId("object-body-invalid");
    expect(bad.getAttribute("role")).toBe("alert");
    expect(screen.queryByTestId("object-body-json")).toBeNull();
  });

  it("view error -> static alert (server text never echoed), events section still present; Retry reloads the view only", async () => {
    const loadView = vi
      .fn<ViewLoader>()
      .mockRejectedValueOnce({ kind: "k8s", code: 500, reason: "InternalError", hint: SERVER_ECHO })
      .mockResolvedValueOnce(view(doc()));
    const loadEvents = eventsOk();
    render(<ObjectBody clusterId="prod" target={target} loadView={loadView} loadEvents={loadEvents} />);
    const err = await screen.findByTestId("object-body-error");
    expect(err.getAttribute("role")).toBe("alert");
    expect(err.textContent ?? "").not.toContain(SERVER_ECHO);
    await screen.findByTestId("object-events-empty");
    fireEvent.click(screen.getByTestId("object-body-retry"));
    await screen.findByTestId("object-body-overview");
    expect(loadView).toHaveBeenCalledTimes(2);
    expect(loadEvents).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("object-body-error")).toBeNull();
  });

  it("a non-IpcError rejection also gets the static alert (no throw)", async () => {
    const loadView = vi.fn<ViewLoader>().mockRejectedValue(new Error(SERVER_ECHO));
    render(<ObjectBody clusterId="prod" target={target} loadView={loadView} loadEvents={eventsOk()} />);
    const err = await screen.findByTestId("object-body-error");
    expect(err.textContent ?? "").not.toContain(SERVER_ECHO);
  });

  it("an events failure does not hide the loaded object", async () => {
    const loadEvents = vi.fn<EventsLoader>().mockRejectedValue({ kind: "k8s", code: 403, reason: "Forbidden", hint: SERVER_ECHO });
    render(<ObjectBody clusterId="prod" target={target} loadView={async () => view(doc())} loadEvents={loadEvents} />);
    await screen.findByTestId("object-body-overview");
    expect(await screen.findByTestId("object-events-error")).toBeTruthy();
    expect(screen.getByTestId("object-body-json")).toBeTruthy();
  });

  it("A -> B -> A without a remount: shows A's FRESH view, never B's nor A's stale response (review A1)", async () => {
    const B: ResourceRef = { ...target, name: "api" };
    const pending: Array<{ name: string; resolve: (v: ObjectView) => void }> = [];
    const loadView = vi.fn<ViewLoader>((_c, t) => new Promise((resolve) => pending.push({ name: t.name, resolve })));
    const { rerender } = render(<ObjectBody clusterId="prod" target={target} loadView={loadView} loadEvents={eventsOk()} />);
    rerender(<ObjectBody clusterId="prod" target={B} loadView={loadView} loadEvents={eventsOk()} />);
    rerender(<ObjectBody clusterId="prod" target={{ ...target }} loadView={loadView} loadEvents={eventsOk()} />);
    await waitFor(() => expect(pending).toHaveLength(3));
    const [a1, b, a2] = pending;
    expect([a1.name, b.name, a2.name]).toEqual(["web", "api", "web"]);
    const of = (tag: string, name: string) => view(doc({ spec: { tag } }, { name }));
    a2.resolve(of("FRESH-A", "web"));
    await screen.findByTestId("object-body-json");
    b.resolve(of("STALE-B", "api"));
    a1.resolve(of("STALE-A", "web"));
    await new Promise((r) => setTimeout(r, 20));
    const body = screen.getByTestId("object-body").textContent ?? "";
    expect(body).toContain("FRESH-A");
    expect(body).not.toContain("STALE-B");
    expect(body).not.toContain("STALE-A");
  });

  it("retargeting drops the previous object immediately and shows loading (never A's data under B)", async () => {
    const B: ResourceRef = { ...target, name: "api" };
    const loadView = vi.fn<ViewLoader>((_c, t) =>
      t.name === "web" ? Promise.resolve(view(doc({ spec: { tag: "ONLY-A" } }))) : new Promise(() => {}),
    );
    const { rerender } = render(<ObjectBody clusterId="prod" target={target} loadView={loadView} loadEvents={eventsOk()} />);
    await screen.findByText(/ONLY-A/);
    rerender(<ObjectBody clusterId="prod" target={B} loadView={loadView} loadEvents={eventsOk()} />);
    expect(screen.queryByText(/ONLY-A/)).toBeNull();
    expect(screen.getByTestId("object-body-loading")).toBeTruthy();
  });
});
