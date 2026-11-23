/**
 * CS-34-1c [red] — Service Ports as columns inside the frame's `ports`
 * section (ui-ux §4 "Service ports", §3.3; design.md §34-1c). CS-25 forward
 * behaviour and test ids stay (`service-port-row`, `service-forward-header`,
 * `service-port-address`, popover, aria-labels) — covered in full by the frozen
 * `object/ObjectBody.serviceForward.test.tsx`; this file only pins the new
 * layout and that the wiring survives the frame.
 *
 * Planner pins (design.md leaves the markup open):
 * - the column header row has exactly four `role="columnheader"` elements:
 *   name | port | target | action (case-insensitive text);
 * - each `service-port-row` has four `role="cell"` children in that order:
 *   name, `<port>/<PROTO>`, target, action. The action cell holds the CS-25
 *   button (accessible name `Forward port <port>/<PROTO> of Service <name>`,
 *   VISIBLE text "Port-forward") or the disabled reason / active / ended UI.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ObjectInspector from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type {
  ManifestView,
  ObjectView,
  PortForwardInfo,
  ResourceEvents_Serialize,
  ResourceRef,
} from "../../lib/bindings";
import type { ServiceForwardController } from "../../lib/portForward/service";
import { sectionMemory } from "../../lib/inspect/sectionState";

const copyText = vi.hoisted(() => vi.fn<(t: string) => Promise<void>>(async () => undefined));
vi.mock("../../lib/clipboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/clipboard")>()),
  copyText,
}));

beforeEach(() => {
  sectionMemory.clear();
  copyText.mockClear();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

const activity: Activity = {
  id: "a-34c-ports",
  kind: "inspector",
  clusterId: "prod",
  namespace: "shop",
  target: "obj/v1/services@web",
  zone: "right",
  pinned: false,
  sessionId: null,
};

const SERVICE = {
  apiVersion: "v1",
  kind: "Service",
  metadata: { name: "web", namespace: "shop" },
  spec: {
    type: "ClusterIP",
    clusterIP: "10.0.0.10",
    selector: { app: "web" },
    ports: [
      { name: "http", port: 80, targetPort: 8080 },
      { name: "metrics", port: 9100, protocol: "TCP", targetPort: "metrics" },
      { name: "dns", port: 53, protocol: "UDP", targetPort: 53 },
    ],
  },
};

const info = (over: Partial<PortForwardInfo> & { forwardId: string }): PortForwardInfo => ({
  clusterId: "prod",
  namespace: "shop",
  pod: "web-abc",
  remotePort: 8080,
  localPort: 8080,
  localAddress: "127.0.0.1:8080",
  activeConnections: 0,
  totalConnections: 0,
  rejectedConnections: 0,
  connectionErrors: 0,
  bytesToPod: 0,
  bytesFromPod: 0,
  service: "web",
  servicePort: 80,
  ...over,
});

function controller(over: Partial<ServiceForwardController> = {}): ServiceForwardController {
  return {
    forwards: [],
    ended: [],
    connected: true,
    start: vi.fn(async () => undefined),
    stop: vi.fn(),
    dismiss: vi.fn(),
    ...over,
  };
}

async function ready(sf: ServiceForwardController, doc: Record<string, unknown> = SERVICE) {
  const view: ObjectView = {
    json: JSON.stringify(doc),
    kind: "Service",
    apiVersion: "v1",
    masked: false,
    truncated: false,
  };
  const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
  render(
    <ObjectInspector
      activity={activity}
      loadManifest={vi.fn<(c: string, t: ResourceRef) => Promise<ManifestView>>()}
      loadObject={vi.fn<(c: string, t: ResourceRef) => Promise<ObjectView>>(async () => view)}
      loadEvents={vi.fn<(c: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>>(async () => noEvents)}
      serviceForward={sf}
      onClose={() => undefined}
    />,
  );
  return within(await screen.findByTestId("section-ports"));
}

const rowOf = (ports: ReturnType<typeof within>, name: string): HTMLElement => {
  const row = ports
    .getAllByTestId("service-port-row")
    .find((r: HTMLElement) => within(r).getAllByRole("cell")[0]?.textContent?.trim() === name);
  if (!row) throw new Error(`no row for ${name}`);
  return row;
};
const cells = (row: HTMLElement): HTMLElement[] => within(row).getAllByRole("cell");

describe("Service Ports columns", () => {
  it("renders a header row name | port | target | action", async () => {
    const ports = await ready(controller());
    const heads = ports.getAllByRole("columnheader").map((h) => (h.textContent ?? "").trim().toLowerCase());
    expect(heads).toEqual(["name", "port", "target", "action"]);
  });

  it("one row per spec port, four cells each", async () => {
    const ports = await ready(controller());
    expect(ports.getAllByTestId("service-port-row")).toHaveLength(3);
    for (const r of ports.getAllByTestId("service-port-row")) expect(cells(r)).toHaveLength(4);
  });

  it("cells: name, port/protocol (default TCP), numeric or named target", async () => {
    const ports = await ready(controller());
    const http = cells(rowOf(ports, "http"));
    expect(http[1].textContent?.trim()).toBe("80/TCP");
    expect(http[2].textContent?.trim()).toBe("8080");
    const metrics = cells(rowOf(ports, "metrics"));
    expect(metrics[1].textContent?.trim()).toBe("9100/TCP");
    expect(metrics[2].textContent?.trim()).toBe("metrics");
    const dns = cells(rowOf(ports, "dns"));
    expect(dns[1].textContent?.trim()).toBe("53/UDP");
    expect(dns[2].textContent?.trim()).toBe("53");
  });

  it("the action cell holds the CS-25 button: frozen accessible name, visible text Port-forward", async () => {
    const ports = await ready(controller());
    const action = cells(rowOf(ports, "http"))[3];
    const btn = within(action).getByRole("button", { name: "Forward port 80/TCP of Service web" });
    expect(btn.textContent?.trim()).toBe("Port-forward");
    expect(btn.getAttribute("aria-disabled")).toBeNull();
  });

  it("the header Port-forward button stays inside the ports section", async () => {
    const ports = await ready(controller());
    expect(ports.getByTestId("service-forward-header").textContent?.trim()).toBe("Port-forward");
  });

  it("a UDP row is aria-disabled with its reason visible in the action cell", async () => {
    const ports = await ready(controller());
    const action = cells(rowOf(ports, "dns"))[3];
    expect(action.textContent).toContain("UDP is not supported");
    const btn = within(action).getByRole("button", { name: "Forward port 53/UDP of Service web" });
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(btn);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("no ports: the empty copy is shown in the section", async () => {
    const doc = { ...SERVICE, spec: { ...SERVICE.spec, ports: [] } };
    const ports = await ready(controller(), doc);
    expect(ports.getByText(/No ports declared/)).toBeTruthy();
    expect(ports.queryAllByTestId("service-port-row")).toHaveLength(0);
  });
});

describe("Service Ports — CS-25 forward behaviour through the frame", () => {
  it("clicking the row button opens the popover and Start calls the controller", async () => {
    const sf = controller();
    const ports = await ready(sf);
    fireEvent.click(
      within(cells(rowOf(ports, "metrics"))[3]).getByRole("button", { name: "Forward port 9100/TCP of Service web" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Port forward web" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() =>
      expect(sf.start).toHaveBeenCalledWith({ namespace: "shop", service: "web", servicePort: 9100, localPort: 9100 }),
    );
  });

  it("an active forward shows localhost:N, Copy and Stop in the action cell", async () => {
    const sf = controller({ forwards: [info({ forwardId: "f1", servicePort: 80, localPort: 18080 })] });
    const ports = await ready(sf);
    const action = cells(rowOf(ports, "http"))[3];
    expect(within(action).getByTestId("service-port-address").textContent).toBe("localhost:18080");
    fireEvent.click(within(action).getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("localhost:18080"));
    fireEvent.click(within(action).getByRole("button", { name: "Stop" }));
    expect(sf.stop).toHaveBeenCalledWith("f1");
  });
});
