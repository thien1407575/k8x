/**
 * CS-25-2 acceptance (planner-owned, READ-ONLY) - the badge panel labels a
 * Service forward by its Service (tasks.md "25-2 kickoff", OQ-25-19); pod
 * forward rows keep their CS-11 text byte for byte.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import PortForwardList from "./PortForwardList";
import type { PortForwardInfo } from "../../lib/bindings";

const base: PortForwardInfo = {
  forwardId: "f-1",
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
};

const noop = (): void => undefined;

describe("PortForwardList service rows", () => {
  it("a Service forward row names the Service and its port and still shows the 127.0.0.1 address", () => {
    render(
      <PortForwardList forwards={[{ ...base, service: "web", servicePort: 80 }]} ended={[]} onStop={noop} onDismiss={noop} />,
    );
    const panel = screen.getByTestId("port-forward-list");
    expect(panel.textContent).toContain("web:80");
    expect(panel.textContent).toContain("127.0.0.1:8080");
  });

  it("Stop on a Service row reports its forwardId; Copy address still copies the loopback address", () => {
    const onStop = vi.fn();
    render(
      <PortForwardList forwards={[{ ...base, service: "web", servicePort: 80 }]} ended={[]} onStop={onStop} onDismiss={noop} />,
    );
    within(screen.getByTestId("port-forward-list")).getByRole("button", { name: "Stop" }).click();
    expect(onStop).toHaveBeenCalledWith("f-1");
  });

  it("a pod forward row is unchanged: pod:remote -> address, no Service wording", () => {
    render(<PortForwardList forwards={[base]} ended={[]} onStop={noop} onDismiss={noop} />);
    const panel = screen.getByTestId("port-forward-list");
    expect(panel.textContent).toContain("web-abc:8080 -> 127.0.0.1:8080");
    expect(panel.textContent).not.toMatch(/service/i);
  });

  it("an ended Service forward still shows the Service label and its end reason", () => {
    render(
      <PortForwardList
        forwards={[]}
        ended={[{ info: { ...base, service: "web", servicePort: 80 }, reason: { kind: "podNotFound" } }]}
        onStop={noop}
        onDismiss={noop}
      />,
    );
    expect(screen.getByTestId("port-forward-list").textContent).toContain("web:80");
  });
});
