/**
 * CS-39 [red] — port chip (quick forward) + forward icon button (popup) in the
 * pod Inspector Containers section (openspec/changes/cs-39-inspector-port-forward/
 * design.md §1.3, ui-ux.md §2; maintainer amendment 2026-11-25, Freelens-style).
 * Fixture: `api` (main: http 8080/TCP, metrics 9090/protocol absent, dns 53/UDP,
 * diameter 3868/SCTP), `istio-proxy` (main: 15090/TCP), `migrate` (init: 5432).
 *
 * Chip   `inspector-port-<c>-<p>-<proto>`        click -> onPortQuickForward(c, p)
 * Icon   `inspector-port-dialog-<c>-<p>-<proto>` click -> onPortForward(c, p)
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
const FORBIDDEN: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "cannot create pods/portforward" };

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
  onPortQuickForward?: (container: string, port: number) => Promise<void>;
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

/** A promise the test settles by hand (quick forward "pending"). */
function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const quickOk = () => vi.fn<(c: string, p: number) => Promise<void>>(async () => undefined);

const card = (name: string) => screen.getByTestId(`inspector-container-${name}`);
/** The port TEXT chip (quick forward). */
const chip = (container: string, port: number, proto = "tcp") =>
  screen.getByTestId(`inspector-port-${container}-${port}-${proto}`);
/** The forward ICON button (opens the dialog). */
const iconBtn = (container: string, port: number, proto = "tcp") =>
  screen.getByTestId(`inspector-port-dialog-${container}-${port}-${proto}`);
const errorOf = (container: string, port: number, proto = "tcp") =>
  screen.queryByTestId(`inspector-port-error-${container}-${port}-${proto}`);

describe("InspectorView — two controls per TCP port (CS-39 amendment)", () => {
  it("renders the port text chip and the forward icon button side by side", async () => {
    await setup({ onPortForward: vi.fn(), onPortQuickForward: quickOk() });
    const c = within(card("api")).getByRole("button", {
      name: "Forward 8080/TCP of container api to a free local port",
    });
    expect(c).toBe(chip("api", 8080));
    expect(c.getAttribute("title")).toBe("Forward 8080/TCP of container api to a free local port");
    expect(c.getAttribute("data-state")).toBe("enabled");
    expect(c.getAttribute("aria-disabled")).not.toBe("true");
    expect(c.textContent).toContain("8080/TCP");
    // the icon lives on the icon button, not inside the chip.
    expect(c.querySelector('svg[data-icon="port-forward"]')).toBeNull();

    const i = within(card("api")).getByRole("button", { name: "Port-forward 8080/TCP of container api" });
    expect(i).toBe(iconBtn("api", 8080));
    expect(i).not.toBe(c);
    expect(i.getAttribute("title")).toBe("Port-forward 8080/TCP of container api");
    expect(i.getAttribute("data-state")).toBe("enabled");
    expect(i.getAttribute("aria-disabled")).not.toBe("true");
    expect(i.querySelector('svg[data-icon="port-forward"]')).not.toBeNull();
    expect(i.textContent?.trim()).toBe(""); // icon-only (DECISIONS #57)

    // protocol absent = TCP; other main container too.
    expect(
      within(card("api")).getByRole("button", { name: "Forward 9090/TCP of container api to a free local port" }),
    ).toBeTruthy();
    expect(within(card("api")).getByRole("button", { name: "Port-forward 9090/TCP of container api" })).toBeTruthy();
    expect(
      within(card("istio-proxy")).getByRole("button", { name: "Port-forward 15090/TCP of container istio-proxy" }),
    ).toBeTruthy();
    // the port name stays visible as text next to the controls.
    expect(card("api").textContent).toContain("http");
  });

  it("init container ports stay plain text", async () => {
    await setup({ onPortForward: vi.fn(), onPortQuickForward: quickOk() });
    expect(card("migrate").querySelector('[data-testid^="inspector-port-"]')).toBeNull();
    expect(card("migrate").textContent).toContain("5432/TCP");
  });

  it("renders cluster-provided names as text, never HTML", async () => {
    const d = describeWithPorts((x) => {
      x.containers[0].ports = [{ name: "<img src=x onerror=alert(1)>", containerPort: 8080, protocol: "TCP" }];
    });
    await setup({ onPortForward: vi.fn(), onPortQuickForward: quickOk() }, d);
    expect(card("api").querySelector("img")).toBeNull();
    expect(card("api").textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("keeps the Ports line as plain text, unchanged, when neither handler is given", async () => {
    await setup({});
    expect(card("api").querySelector('[data-testid^="inspector-port-"]')).toBeNull();
    expect(within(card("api")).queryByRole("button", { name: /forward/i })).toBeNull();
    expect(card("api").textContent).toContain("Ports http 8080/TCP, metrics 9090/TCP, dns 53/UDP, diameter 3868/SCTP");
  });
});

describe("InspectorView — port text = quick forward (CS-39 amendment)", () => {
  it("a click calls onPortQuickForward(container, port) once and NOT onPortForward", async () => {
    const onPortQuickForward = quickOk();
    const onPortForward = vi.fn();
    await setup({ onPortForward, onPortQuickForward });
    fireEvent.click(chip("api", 9090));
    expect(onPortQuickForward).toHaveBeenCalledTimes(1);
    expect(onPortQuickForward).toHaveBeenCalledWith("api", 9090);
    expect(onPortForward).not.toHaveBeenCalled();
    await waitFor(() => expect(chip("api", 9090).getAttribute("data-state")).toBe("enabled"));
    fireEvent.click(chip("istio-proxy", 15090));
    expect(onPortQuickForward).toHaveBeenLastCalledWith("istio-proxy", 15090);
    expect(onPortForward).not.toHaveBeenCalled();
  });

  it("is `starting` + aria-busy while pending, ignores a second click, then returns to enabled", async () => {
    const d = deferred();
    const onPortQuickForward = vi.fn<(c: string, p: number) => Promise<void>>(() => d.promise);
    await setup({ onPortForward: vi.fn(), onPortQuickForward });
    const c = chip("api", 8080);
    fireEvent.click(c);
    expect(c.getAttribute("data-state")).toBe("starting");
    expect(c.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(c);
    fireEvent.click(c);
    expect(onPortQuickForward).toHaveBeenCalledTimes(1);
    // another port is independent.
    expect(chip("api", 9090).getAttribute("data-state")).toBe("enabled");
    d.resolve();
    await waitFor(() => expect(c.getAttribute("data-state")).toBe("enabled"));
    expect(c.getAttribute("aria-busy")).not.toBe("true");
    expect(errorOf("api", 8080)).toBeNull();
    // same DOM node throughout.
    expect(chip("api", 8080)).toBe(c);
  });

  it("a rejection shows the dialog's error text as an alert, and the next attempt clears it", async () => {
    const second = deferred();
    const onPortQuickForward = vi
      .fn<(c: string, p: number) => Promise<void>>()
      .mockRejectedValueOnce(FORBIDDEN)
      .mockImplementationOnce(() => second.promise);
    await setup({ onPortForward: vi.fn(), onPortQuickForward });
    fireEvent.click(chip("api", 8080));
    const alert = await screen.findByTestId("inspector-port-error-api-8080-tcp");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toBe("Forbidden — cannot create pods/portforward");
    expect(screen.getByRole("alert")).toBe(alert);
    expect(chip("api", 8080).getAttribute("data-state")).toBe("enabled");
    expect(chip("api", 8080).getAttribute("aria-busy")).not.toBe("true");
    // retry: alert disappears as soon as the attempt starts.
    fireEvent.click(chip("api", 8080));
    expect(onPortQuickForward).toHaveBeenCalledTimes(2);
    expect(chip("api", 8080).getAttribute("data-state")).toBe("starting");
    expect(errorOf("api", 8080)).toBeNull();
    second.resolve();
    await waitFor(() => expect(chip("api", 8080).getAttribute("data-state")).toBe("enabled"));
    expect(errorOf("api", 8080)).toBeNull();
  });

  it("renders the rejection message as text, never HTML", async () => {
    const evil: IpcError = { kind: "invalid", message: "<img src=x onerror=alert(1)>" };
    const onPortQuickForward = vi.fn<(c: string, p: number) => Promise<void>>().mockRejectedValue(evil);
    await setup({ onPortForward: vi.fn(), onPortQuickForward });
    fireEvent.click(chip("api", 8080));
    const alert = await screen.findByTestId("inspector-port-error-api-8080-tcp");
    expect(alert.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(card("api").querySelector("img")).toBeNull();
  });

  it("is not gated by a safe cluster (no effect on either control)", async () => {
    const onPortQuickForward = quickOk();
    const onPortForward = vi.fn();
    await setup({ onPortForward, onPortQuickForward, safeCluster: true });
    expect(chip("api", 8080).getAttribute("aria-disabled")).not.toBe("true");
    expect(iconBtn("api", 8080).getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(chip("api", 8080));
    expect(onPortQuickForward).toHaveBeenCalledWith("api", 8080);
    fireEvent.click(iconBtn("api", 8080));
    expect(onPortForward).toHaveBeenCalledWith("api", 8080);
  });
});

describe("InspectorView — forward icon = popup (CS-39 amendment)", () => {
  it("a click calls onPortForward(container, port) once and NOT onPortQuickForward", async () => {
    const onPortForward = vi.fn();
    const onPortQuickForward = quickOk();
    await setup({ onPortForward, onPortQuickForward });
    fireEvent.click(iconBtn("api", 9090));
    expect(onPortForward).toHaveBeenCalledTimes(1);
    expect(onPortForward).toHaveBeenCalledWith("api", 9090);
    expect(onPortQuickForward).not.toHaveBeenCalled();
    fireEvent.click(iconBtn("istio-proxy", 15090));
    expect(onPortForward).toHaveBeenLastCalledWith("istio-proxy", 15090);
    expect(onPortQuickForward).not.toHaveBeenCalled();
  });
});

describe("InspectorView — non-actionable ports (CS-39)", () => {
  it.each([
    ["dns", 53, "udp", "53/UDP"],
    ["diameter", 3868, "sctp", "3868/SCTP"],
  ])("%s: %i/%s disables BOTH controls with the reason and starts nothing", async (_n, port, proto, text) => {
    const onPortForward = vi.fn();
    const onPortQuickForward = quickOk();
    await setup({ onPortForward, onPortQuickForward });
    const c = chip("api", port, proto);
    const i = iconBtn("api", port, proto);
    const reason = screen.getByTestId(`inspector-port-reason-api-${port}-${proto}`);
    expect(reason.textContent).toBe("Only TCP ports can be forwarded");
    for (const b of [c, i]) {
      expect(b.getAttribute("aria-disabled")).toBe("true");
      expect(b.getAttribute("data-state")).toBe("disabled");
      expect(b.getAttribute("aria-describedby")).toBe(reason.id);
      fireEvent.click(b);
    }
    expect(c.textContent).toContain(text);
    expect(onPortForward).not.toHaveBeenCalled();
    expect(onPortQuickForward).not.toHaveBeenCalled();
  });

  it("a pod that is not Running disables both controls of every port with `Pod is not running`", async () => {
    const onPortForward = vi.fn();
    const onPortQuickForward = quickOk();
    await setup({ onPortForward, onPortQuickForward }, describeWithPorts((d) => void (d.phase = "Pending")));
    for (const [c, p] of [
      ["api", 8080],
      ["api", 9090],
      ["istio-proxy", 15090],
    ] as const) {
      for (const b of [chip(c, p), iconBtn(c, p)]) {
        expect(b.getAttribute("aria-disabled")).toBe("true");
        fireEvent.click(b);
      }
    }
    expect(onPortForward).not.toHaveBeenCalled();
    expect(onPortQuickForward).not.toHaveBeenCalled();
    expect(screen.getByTestId("inspector-ports-reason-api").textContent).toBe("Pod is not running");
    expect(screen.getByTestId("inspector-ports-reason-istio-proxy").textContent).toBe("Pod is not running");
  });

  it("a deleted pod disables both controls with `The pod was deleted`", async () => {
    const onPortForward = vi.fn();
    const onPortQuickForward = quickOk();
    const load = vi.fn<LoadDescribe>().mockResolvedValueOnce(describeWithPorts()).mockRejectedValue(NOT_FOUND);
    await setup({ onPortForward, onPortQuickForward }, undefined, load);
    await waitFor(() => expect((screen.getByTestId("inspector-refresh") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    await waitFor(() => expect(chip("api", 8080).getAttribute("aria-disabled")).toBe("true"));
    expect(iconBtn("api", 8080).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByTestId("inspector-ports-reason-api").textContent).toBe("The pod was deleted");
    fireEvent.click(chip("api", 8080));
    fireEvent.click(iconBtn("api", 8080));
    expect(onPortForward).not.toHaveBeenCalled();
    expect(onPortQuickForward).not.toHaveBeenCalled();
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

  it("chip shows the local address and opens the forwards list instead of starting anything", async () => {
    const onPortForward = vi.fn();
    const onPortQuickForward = quickOk();
    const onOpenPortForwards = vi.fn();
    await setup({ onPortForward, onPortQuickForward, onOpenPortForwards, portForwards: [fwd()] });
    const c = chip("api", 8080);
    expect(c.getAttribute("data-state")).toBe("active");
    expect(c.textContent).toContain("127.0.0.1:50123");
    expect(screen.getByTestId("inspector-port-active-api-8080-tcp").textContent).toContain("127.0.0.1:50123");
    expect(c.getAttribute("aria-label")).toBe(
      "Forward 8080/TCP of container api: active on 127.0.0.1:50123, open forwards",
    );
    fireEvent.click(c);
    expect(onOpenPortForwards).toHaveBeenCalledTimes(1);
    expect(onPortQuickForward).not.toHaveBeenCalled();
    expect(onPortForward).not.toHaveBeenCalled();
    // the other port is unaffected.
    expect(chip("api", 9090).getAttribute("data-state")).toBe("enabled");
  });

  it("the icon button stays available when the port is active (second local port)", async () => {
    const onPortForward = vi.fn();
    const onPortQuickForward = quickOk();
    const onOpenPortForwards = vi.fn();
    await setup({ onPortForward, onPortQuickForward, onOpenPortForwards, portForwards: [fwd()] });
    const i = iconBtn("api", 8080);
    expect(i.getAttribute("data-state")).toBe("enabled");
    expect(i.getAttribute("aria-disabled")).not.toBe("true");
    expect(i.getAttribute("aria-label")).toBe("Port-forward 8080/TCP of container api");
    fireEvent.click(i);
    expect(onPortForward).toHaveBeenCalledTimes(1);
    expect(onPortForward).toHaveBeenCalledWith("api", 8080);
    expect(onOpenPortForwards).not.toHaveBeenCalled();
    expect(onPortQuickForward).not.toHaveBeenCalled();
  });

  it.each([
    ["another pod", { pod: "other-pod" }],
    ["another namespace", { namespace: "payments" }],
    ["another cluster", { clusterId: "staging" }],
    ["another port", { remotePort: 8081 }],
  ])("a forward of %s does not mark the port active", async (_n, over) => {
    await setup({ onPortForward: vi.fn(), onPortQuickForward: quickOk(), portForwards: [fwd(over)] });
    expect(chip("api", 8080).getAttribute("data-state")).toBe("enabled");
    expect(screen.queryByTestId("inspector-port-active-api-8080-tcp")).toBeNull();
  });

  it("keeps the same DOM nodes when the port flips to active (focus survives the dialog)", async () => {
    const load = vi.fn<LoadDescribe>(async () => describeWithPorts());
    const base = {
      activity,
      loadDescribe: load,
      onPortForward: vi.fn(),
      onPortQuickForward: quickOk(),
    } as unknown as Props;
    const { rerender } = render(<InspectorView {...base} />);
    await screen.findByTestId("inspector-status");
    const chipBefore = chip("api", 8080);
    const iconBefore = iconBtn("api", 8080);
    iconBefore.focus();
    rerender(<InspectorView {...base} {...({ portForwards: [fwd()] } as unknown as Partial<Props>)} />);
    expect(chip("api", 8080)).toBe(chipBefore);
    expect(chipBefore.getAttribute("data-state")).toBe("active");
    expect(iconBtn("api", 8080)).toBe(iconBefore);
    expect(document.activeElement).toBe(iconBefore);
  });
});
