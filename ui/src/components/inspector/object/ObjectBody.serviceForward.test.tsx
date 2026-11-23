/**
 * CS-25-2 acceptance (planner-owned, READ-ONLY) - Service port-forward UI in
 * the ObjectBody Service section (ui-ux.md of cs-25-service-port-forward).
 *
 * Contract pinned here (not internal structure):
 *   - `serviceForward?: ServiceForwardController` prop on ObjectBody (absent =>
 *     the section stays read-only: no buttons);
 *   - inside `object-body-section-service`: one `service-port-row` per spec
 *     port; its description is a button named `Forward port <port>/<proto> of
 *     Service <name>`; non-forwardable rows are `aria-disabled="true"` with
 *     the reason as visible text; header button `service-forward-header`
 *     (visible name "Port-forward");
 *   - popover: `role="dialog"` named `Port forward <service>`, a number input
 *     named "Local port", a `Start` and a `Cancel` button, an error frame with
 *     `role="alert"`; the header popover has a `radiogroup` (one radio per
 *     FORWARDABLE port); it states `127.0.0.1` and offers no host/bind field;
 *   - active forward row: `service-port-address` = `localhost:<localPort>`,
 *     buttons `Copy` and `Stop`; ended: `Ended: ...` label + `Restart` +
 *     `Dismiss`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ObjectBody from "./ObjectBody";
import type { ObjectView, ResourceEvents_Serialize, ResourceRef } from "../../../lib/bindings";
import type { PortForwardInfo } from "../../../lib/bindings";
import type { ServiceForwardController } from "../../../lib/portForward/service";

const copyText = vi.hoisted(() => vi.fn<(t: string) => Promise<void>>(async () => undefined));
vi.mock("../../../lib/clipboard", () => ({ copyText }));

const target: ResourceRef = { group: "", version: "v1", resource: "services", namespace: "shop", name: "web" };
const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };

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

const viewOf = (d: Record<string, unknown>): ObjectView => ({
  json: JSON.stringify(d),
  kind: String(d.kind),
  apiVersion: String(d.apiVersion),
  masked: false,
  truncated: false,
});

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

async function renderService(sf: ServiceForwardController | undefined, doc: Record<string, unknown> = SERVICE) {
  render(
    <ObjectBody
      clusterId="prod"
      target={target}
      loadView={async () => viewOf(doc)}
      loadEvents={async () => noEvents}
      serviceForward={sf}
    />,
  );
  return screen.findByTestId("object-body-section-service");
}

const rowOf = (sec: HTMLElement, port: number): HTMLElement => {
  const row = within(sec)
    .getAllByTestId("service-port-row")
    .find((r) => r.textContent?.includes(String(port)));
  if (!row) throw new Error(`no row for ${port}`);
  return row;
};

beforeEach(() => copyText.mockClear());

describe("read-only fallback", () => {
  it("without a controller the section has no forward buttons", async () => {
    const sec = await renderService(undefined);
    expect(within(sec).queryByTestId("service-forward-header")).toBeNull();
    expect(within(sec).queryByRole("button", { name: /forward port/i })).toBeNull();
  });
});

describe("port row -> popover -> start", () => {
  it("clicking a port row opens the popover named for the Service", async () => {
    const sec = await renderService(controller());
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 80/TCP of Service web" }));
    const dialog = await screen.findByRole("dialog", { name: "Port forward web" });
    expect(within(dialog).getByRole("button", { name: "Start" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("default local port: service port below 1024 => auto (0)", async () => {
    const sf = controller();
    const sec = await renderService(sf);
    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 80/TCP of Service web" }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByRole("spinbutton", { name: "Local port" }) as HTMLInputElement;
    expect(["", "0"]).toContain(input.value);
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(sf.start).toHaveBeenCalledTimes(1));
    expect(sf.start).toHaveBeenCalledWith({ namespace: "shop", service: "web", servicePort: 80, localPort: 0 });
  });

  it("default local port: service port >= 1024 and unused => the same port", async () => {
    const sf = controller();
    const sec = await renderService(sf);
    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 9100/TCP of Service web" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("spinbutton", { name: "Local port" }) as HTMLInputElement).value).toBe("9100");
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(sf.start).toHaveBeenCalledWith({ namespace: "shop", service: "web", servicePort: 9100, localPort: 9100 }));
  });

  it("default local port: service port used by ANOTHER active forward in this window => auto (0)", async () => {
    const other = info({ forwardId: "o", service: undefined, servicePort: undefined, pod: "db-0", remotePort: 5432, localPort: 9100 });
    const sf = controller({ forwards: [other] });
    const sec = await renderService(sf);
    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 9100/TCP of Service web" }));
    const dialog = await screen.findByRole("dialog");
    expect(["", "0"]).toContain((within(dialog).getByRole("spinbutton", { name: "Local port" }) as HTMLInputElement).value);
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(sf.start).toHaveBeenCalledWith({ namespace: "shop", service: "web", servicePort: 9100, localPort: 0 }));
  });

  it("an edited local port is what start receives", async () => {
    const sf = controller();
    const sec = await renderService(sf);
    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 80/TCP of Service web" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: "Local port" }), { target: { value: "18080" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(sf.start).toHaveBeenCalledWith({ namespace: "shop", service: "web", servicePort: 80, localPort: 18080 }));
  });

  it("binds 127.0.0.1 only: the popover says so and offers no host / bind / address field", async () => {
    const sec = await renderService(controller());
    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 80/TCP of Service web" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("127.0.0.1");
    expect(within(dialog).queryByLabelText(/host|bind|address|interface/i)).toBeNull();
    expect(within(dialog).getAllByRole("spinbutton")).toHaveLength(1);
  });

  it("a successful start closes the popover; Cancel closes it without starting", async () => {
    const sf = controller();
    const sec = await renderService(sf);
    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 80/TCP of Service web" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sf.start).not.toHaveBeenCalled();

    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 80/TCP of Service web" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("start failure copy (OQ-25-8/9/15)", () => {
  const open = async (err: unknown) => {
    const sf = controller({ start: vi.fn(async () => Promise.reject(err)) });
    const sec = await renderService(sf);
    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 80/TCP of Service web" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    return { dialog, alert: await within(dialog).findByRole("alert") };
  };

  it.each([
    "Port 81 is not declared on this Service",
    "ExternalName services cannot be port-forwarded",
    "Service has no selector, so there are no pods to forward to",
    "No ready endpoints",
  ])("pinned OQ-25-9 copy is shown verbatim and the popover stays open: %s", async (message) => {
    const { alert } = await open({ kind: "invalid", message });
    expect(alert.textContent).toContain(message);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("a Service-state invalid reads 'Cannot forward to web'", async () => {
    const { alert } = await open({ kind: "invalid", message: "No ready endpoints" });
    expect(alert.textContent).toContain("Cannot forward to web");
    expect(alert.textContent).not.toContain("Check the port");
  });

  it("a port invalid reads 'Check the port'", async () => {
    const { alert } = await open({ kind: "invalid", message: "Port 8080 is already in use" });
    expect(alert.textContent).toContain("Check the port");
    expect(alert.textContent).toContain("Port 8080 is already in use");
  });

  it("a k8s error shows reason and hint", async () => {
    const { alert } = await open({ kind: "k8s", code: 403, reason: "Forbidden", hint: "need create pods/portforward in shop" });
    expect(alert.textContent).toContain("Forbidden");
    expect(alert.textContent).toContain("need create pods/portforward in shop");
  });

  it("while a start is pending Start is disabled (no double start)", async () => {
    let release: () => void = () => undefined;
    const start = vi.fn(() => new Promise<void>((r) => (release = r)));
    const sec = await renderService(controller({ start }));
    fireEvent.click(within(sec).getByRole("button", { name: "Forward port 80/TCP of Service web" }));
    const dialog = await screen.findByRole("dialog");
    const startBtn = within(dialog).getByRole("button", { name: "Start" });
    fireEvent.click(startBtn);
    await waitFor(() => expect((startBtn as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(startBtn);
    expect(start).toHaveBeenCalledTimes(1);
    release();
  });
});

describe("header Port-forward button + picker", () => {
  it("opens the popover with a radio per FORWARDABLE port; the choice decides servicePort", async () => {
    const sf = controller();
    const sec = await renderService(sf);
    fireEvent.click(within(sec).getByTestId("service-forward-header"));
    const dialog = await screen.findByRole("dialog", { name: "Port forward web" });
    const group = within(dialog).getByRole("radiogroup");
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(2); // 80 and 9100; the UDP port is not offered
    expect((radios[0] as HTMLInputElement).checked).toBe(true);
    fireEvent.click(radios[1]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(sf.start).toHaveBeenCalledTimes(1));
    expect(sf.start).toHaveBeenCalledWith({ namespace: "shop", service: "web", servicePort: 9100, localPort: 9100 });
  });

  it("its visible name is Port-forward", async () => {
    const sec = await renderService(controller());
    expect(within(sec).getByTestId("service-forward-header").textContent).toContain("Port-forward");
  });
});

describe("non-forwardable Services and ports", () => {
  it("UDP row is aria-disabled with its reason visible; clicking opens nothing", async () => {
    const sec = await renderService(controller());
    const row = rowOf(sec, 53);
    expect(row.textContent).toContain("UDP is not supported");
    const btn = within(row).getByRole("button");
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(btn);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ExternalName: every row and the header button are disabled with the reason", async () => {
    const doc = {
      ...SERVICE,
      spec: { type: "ExternalName", externalName: "db.example.com", ports: [{ port: 5432 }] },
    };
    const sec = await renderService(controller(), doc);
    expect(rowOf(sec, 5432).textContent).toContain("ExternalName Services cannot be forwarded");
    const header = within(sec).getByTestId("service-forward-header");
    expect(header.getAttribute("aria-disabled") === "true" || (header as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(header);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("no selector: rows disabled with 'Service has no selector'", async () => {
    const doc = { ...SERVICE, spec: { ports: [{ port: 80 }] } };
    const sec = await renderService(controller(), doc);
    expect(rowOf(sec, 80).textContent).toContain("Service has no selector");
  });

  it("cap reached (8 forwards): every row and the header are disabled with the cap reason", async () => {
    const forwards = Array.from({ length: 8 }, (_, i) =>
      info({ forwardId: `f${i}`, service: undefined, servicePort: undefined, pod: `p${i}`, localPort: 30000 + i }),
    );
    const sec = await renderService(controller({ forwards }));
    expect(sec.textContent).toContain("Port-forward limit reached (8 per window)");
    for (const row of within(sec).getAllByTestId("service-port-row")) {
      expect(within(row).getByRole("button").getAttribute("aria-disabled")).toBe("true");
    }
    const header = within(sec).getByTestId("service-forward-header");
    expect(header.getAttribute("aria-disabled") === "true" || (header as HTMLButtonElement).disabled).toBe(true);
  });

  it("cluster not connected: forwarding is disabled", async () => {
    const sec = await renderService(controller({ connected: false }));
    const header = within(sec).getByTestId("service-forward-header");
    expect(header.getAttribute("aria-disabled") === "true" || (header as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("active and ended forwards on the row", () => {
  it("active row shows localhost:<port> with Copy and Stop", async () => {
    const f = info({ forwardId: "f-1", servicePort: 80, localPort: 8080 });
    const sf = controller({ forwards: [f] });
    const sec = await renderService(sf);
    const row = rowOf(sec, 80);
    expect(within(row).getByTestId("service-port-address").textContent).toBe("localhost:8080");
    fireEvent.click(within(row).getByRole("button", { name: /^copy/i }));
    await waitFor(() => expect(copyText).toHaveBeenCalledTimes(1));
    expect(copyText.mock.calls[0][0]).toMatch(/^(localhost|127\.0\.0\.1):8080$/);
    fireEvent.click(within(row).getByRole("button", { name: /^stop/i }));
    expect(sf.stop).toHaveBeenCalledWith("f-1");
    // The other port has no active forward: no address, no Stop.
    expect(within(rowOf(sec, 9100)).queryByTestId("service-port-address")).toBeNull();
    expect(within(rowOf(sec, 9100)).queryByRole("button", { name: /^stop/i })).toBeNull();
  });

  it("a forward of ANOTHER Service or a pod forward never decorates these rows", async () => {
    const sf = controller({
      forwards: [
        info({ forwardId: "x", service: "api", servicePort: 80, localPort: 7000 }),
        info({ forwardId: "y", service: undefined, servicePort: undefined, localPort: 7001 }),
      ],
    });
    const sec = await renderService(sf);
    expect(within(sec).queryByTestId("service-port-address")).toBeNull();
  });

  it("ended row: label, Restart (re-start with the same ports) and Dismiss", async () => {
    const sf = controller({
      ended: [
        {
          forwardId: "e-1",
          namespace: "shop",
          service: "web",
          servicePort: 80,
          localPort: 8080,
          reason: { kind: "podNotFound" },
        },
      ],
    });
    const sec = await renderService(sf);
    const row = rowOf(sec, 80);
    expect(row.textContent).toContain("Ended: pod no longer exists");
    fireEvent.click(within(row).getByRole("button", { name: "Restart" }));
    await waitFor(() => expect(sf.start).toHaveBeenCalledWith({ namespace: "shop", service: "web", servicePort: 80, localPort: 8080 }));
    fireEvent.click(within(row).getByRole("button", { name: "Dismiss" }));
    expect(sf.dismiss).toHaveBeenCalledWith("e-1");
  });
});
