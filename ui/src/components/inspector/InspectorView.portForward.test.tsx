/**
 * CS-39 [red] — port buttons in the pod Inspector Containers section
 * (openspec/changes/cs-39-inspector-port-forward/design.md §1.3, ui-ux.md §2).
 * Fixture: `api` (main: http 8080/TCP, metrics 9090/protocol absent, dns 53/UDP,
 * diameter 3868/SCTP), `istio-proxy` (main: 15090/TCP), `migrate` (init: 5432).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { Activity } from "../../lib/shell/activity";
import type { IpcError, PodDescribe } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const FIXTURE = MOCK_POD_DESCRIBE[NAME];

const activity: Activity = {
  id: "a-39",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

const NOT_FOUND: IpcError = { kind: "k8s", code: 404, reason: "NotFound", hint: "the pod no longer exists" };

function describeWithPorts(over: (d: PodDescribe) => void = () => undefined): PodDescribe {
  const d = structuredClone(FIXTURE);
  d.containers[0].ports = [
    { name: "http", containerPort: 8080, protocol: "TCP" },
    { name: "metrics", containerPort: 9090, protocol: null },
    { name: "dns", containerPort: 53, protocol: "UDP" },
    { name: "diameter", containerPort: 3868, protocol: "SCTP" },
  ];
  d.containers[1].ports = [{ name: null, containerPort: 15090, protocol: "TCP" }];
  d.containers[2].ports = [{ name: null, containerPort: 5432, protocol: null }]; // init
  over(d);
  return d;
}

type Props = React.ComponentProps<typeof InspectorView>;
type PortProps = {
  safeCluster?: boolean;
  onPortForward?: (container: string, port: number) => void;
  portForwards?: ReadonlyArray<{
    clusterId: string;
    namespace: string;
    pod: string;
    remotePort: number;
    localPort: number;
  }>;
  onOpenPortForwards?: () => void;
};

async function setup(props: PortProps, d: PodDescribe = describeWithPorts(), load?: LoadDescribe) {
  const loadDescribe = load ?? vi.fn<LoadDescribe>(async () => d);
  const merged = { activity, loadDescribe, ...props } as unknown as Props;
  render(<InspectorView {...merged} />);
  await screen.findByTestId("inspector-status");
}

const card = (name: string) => screen.getByTestId(`inspector-container-${name}`);
const portBtn = (container: string, port: number, proto = "tcp") =>
  screen.getByTestId(`inspector-port-${container}-${port}-${proto}`);

describe("InspectorView — TCP port buttons (CS-39)", () => {
  it("renders each TCP port of a main container as a button with name, tooltip and icon", async () => {
    await setup({ onPortForward: vi.fn() });
    const http = within(card("api")).getByRole("button", { name: "Port-forward 8080/TCP of container api" });
    expect(http).toBe(portBtn("api", 8080));
    expect(http.getAttribute("title")).toBe("Port-forward 8080/TCP of container api");
    expect(http.getAttribute("data-state")).toBe("enabled");
    expect(http.getAttribute("aria-disabled")).not.toBe("true");
    expect(http.textContent).toContain("8080/TCP");
    expect(http.querySelector('svg[data-icon="port-forward"]')).not.toBeNull();
    // protocol absent = TCP; other main container too.
    expect(within(card("api")).getByRole("button", { name: "Port-forward 9090/TCP of container api" })).toBeTruthy();
    expect(
      within(card("istio-proxy")).getByRole("button", { name: "Port-forward 15090/TCP of container istio-proxy" }),
    ).toBeTruthy();
    // the port name stays visible as text next to the button.
    expect(card("api").textContent).toContain("http");
  });

  it("a click calls onPortForward(container, port) once", async () => {
    const onPortForward = vi.fn();
    await setup({ onPortForward });
    fireEvent.click(portBtn("api", 9090));
    expect(onPortForward).toHaveBeenCalledTimes(1);
    expect(onPortForward).toHaveBeenCalledWith("api", 9090);
    fireEvent.click(portBtn("istio-proxy", 15090));
    expect(onPortForward).toHaveBeenLastCalledWith("istio-proxy", 15090);
  });

  it("renders plain text (no buttons) when onPortForward is absent", async () => {
    await setup({});
    expect(card("api").querySelector('[data-testid^="inspector-port-"]')).toBeNull();
    expect(card("api").textContent).toContain("8080/TCP");
    expect(card("api").textContent).toContain("53/UDP");
  });

  it("init container ports stay plain text", async () => {
    await setup({ onPortForward: vi.fn() });
    expect(card("migrate").querySelector('[data-testid^="inspector-port-"]')).toBeNull();
    expect(card("migrate").textContent).toContain("5432/TCP");
  });

  it("is not gated by a safe cluster", async () => {
    const onPortForward = vi.fn();
    await setup({ onPortForward, safeCluster: true });
    const btn = portBtn("api", 8080);
    expect(btn.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(btn);
    expect(onPortForward).toHaveBeenCalledWith("api", 8080);
  });

  it("renders cluster-provided names as text, never HTML", async () => {
    const d = describeWithPorts((x) => {
      x.containers[0].ports = [{ name: "<img src=x onerror=alert(1)>", containerPort: 8080, protocol: "TCP" }];
    });
    await setup({ onPortForward: vi.fn() }, d);
    expect(card("api").querySelector("img")).toBeNull();
    expect(card("api").textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("InspectorView — non-actionable ports (CS-39)", () => {
  it.each([
    ["dns", 53, "udp", "53/UDP"],
    ["diameter", 3868, "sctp", "3868/SCTP"],
  ])("%s: %i/%s is aria-disabled with the reason and starts nothing", async (_n, port, proto, text) => {
    const onPortForward = vi.fn();
    await setup({ onPortForward });
    const btn = portBtn("api", port, proto);
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(btn.getAttribute("data-state")).toBe("disabled");
    expect(btn.textContent).toContain(text);
    const reason = screen.getByTestId(`inspector-port-reason-api-${port}-${proto}`);
    expect(reason.textContent).toBe("Only TCP ports can be forwarded");
    expect(btn.getAttribute("aria-describedby")).toBe(reason.id);
    fireEvent.click(btn);
    expect(onPortForward).not.toHaveBeenCalled();
  });

  it("a pod that is not Running disables every port with `Pod is not running`", async () => {
    const onPortForward = vi.fn();
    await setup({ onPortForward }, describeWithPorts((d) => void (d.phase = "Pending")));
    for (const [c, p] of [
      ["api", 8080],
      ["api", 9090],
      ["istio-proxy", 15090],
    ] as const) {
      expect(portBtn(c, p).getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(portBtn(c, p));
    }
    expect(onPortForward).not.toHaveBeenCalled();
    expect(screen.getByTestId("inspector-ports-reason-api").textContent).toBe("Pod is not running");
    expect(screen.getByTestId("inspector-ports-reason-istio-proxy").textContent).toBe("Pod is not running");
  });

  it("a deleted pod disables the ports with `The pod was deleted`", async () => {
    const onPortForward = vi.fn();
    const load = vi.fn<LoadDescribe>().mockResolvedValueOnce(describeWithPorts()).mockRejectedValue(NOT_FOUND);
    await setup({ onPortForward }, undefined, load);
    await waitFor(() => expect((screen.getByTestId("inspector-refresh") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    await waitFor(() => expect(portBtn("api", 8080).getAttribute("aria-disabled")).toBe("true"));
    expect(screen.getByTestId("inspector-ports-reason-api").textContent).toBe("The pod was deleted");
    fireEvent.click(portBtn("api", 8080));
    expect(onPortForward).not.toHaveBeenCalled();
  });
});

describe("InspectorView — active forward (CS-39)", () => {
  const fwd = (over: Partial<{ clusterId: string; namespace: string; pod: string; remotePort: number }> = {}) => ({
    clusterId: "prod-eu-west",
    namespace: "checkout",
    pod: NAME,
    remotePort: 8080,
    localPort: 50123,
    ...over,
  });

  it("shows the local address and opens the forwards list instead of a duplicate start", async () => {
    const onPortForward = vi.fn();
    const onOpenPortForwards = vi.fn();
    await setup({ onPortForward, onOpenPortForwards, portForwards: [fwd()] });
    const btn = portBtn("api", 8080);
    expect(btn.getAttribute("data-state")).toBe("active");
    expect(btn.textContent).toContain("127.0.0.1:50123");
    expect(screen.getByTestId("inspector-port-active-api-8080-tcp").textContent).toContain("127.0.0.1:50123");
    expect(btn.getAttribute("aria-label")).toBe(
      "Port-forward 8080/TCP of container api: active on 127.0.0.1:50123, open forwards",
    );
    fireEvent.click(btn);
    expect(onOpenPortForwards).toHaveBeenCalledTimes(1);
    expect(onPortForward).not.toHaveBeenCalled();
    // the other port is unaffected.
    expect(portBtn("api", 9090).getAttribute("data-state")).toBe("enabled");
  });

  it.each([
    ["another pod", { pod: "other-pod" }],
    ["another namespace", { namespace: "payments" }],
    ["another cluster", { clusterId: "staging" }],
    ["another port", { remotePort: 8081 }],
  ])("a forward of %s does not mark the port active", async (_n, over) => {
    await setup({ onPortForward: vi.fn(), portForwards: [fwd(over)] });
    expect(portBtn("api", 8080).getAttribute("data-state")).toBe("enabled");
    expect(screen.queryByTestId("inspector-port-active-api-8080-tcp")).toBeNull();
  });

  it("keeps the same DOM node when the port flips to active (focus survives the dialog)", async () => {
    const load = vi.fn<LoadDescribe>(async () => describeWithPorts());
    const base = { activity, loadDescribe: load, onPortForward: vi.fn() } as unknown as Props;
    const { rerender } = render(<InspectorView {...base} />);
    await screen.findByTestId("inspector-status");
    const before = portBtn("api", 8080);
    before.focus();
    rerender(<InspectorView {...base} {...({ portForwards: [fwd()] } as unknown as Partial<Props>)} />);
    const after = portBtn("api", 8080);
    expect(after).toBe(before);
    expect(after.getAttribute("data-state")).toBe("active");
    expect(document.activeElement).toBe(after);
  });
});
