/**
 * CS-11-2 implementer tests — PortForwardList (ui-ux.md §2.5/§3/§6/§7,
 * design-review R1): decimal byte formatter (`0 B`, `1.2 KB`, `48 KB`,
 * `3.4 MB`, `1.1 GB`, one decimal below 10 — NOT formatMemoryBytes),
 * row text `pod:remote -> 127.0.0.1:<local>`, counters, Copy address
 * (copies ONLY the loopback address), Stop, ended rows + Dismiss, empty
 * state naming the next action. Names are cluster data → text only.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import PortForwardList, { formatBytes, type EndedForward } from "./PortForwardList";
import { endedMessage, type PortForwardInfo } from "../../lib/portForward/portForward";

const INFO: PortForwardInfo = {
  forwardId: "f-1",
  clusterId: "kind-k8x-test",
  namespace: "shop",
  pod: "web-0",
  remotePort: 8080,
  localPort: 49152,
  localAddress: "127.0.0.1:49152",
  activeConnections: 2,
  totalConnections: 14,
  rejectedConnections: 0,
  connectionErrors: 1,
  bytesToPod: 1200,
  bytesFromPod: 48000,
};

const ENDED: EndedForward = {
  info: { ...INFO, forwardId: "f-9", pod: "db-0", remotePort: 5432, localPort: 6000 },
  reason: { kind: "podNotFound" },
};

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});

function mount(forwards: PortForwardInfo[] = [INFO], ended: EndedForward[] = []) {
  const onStop = vi.fn();
  const onDismiss = vi.fn();
  const view = render(
    <PortForwardList forwards={forwards} ended={ended} onStop={onStop} onDismiss={onDismiss} />,
  );
  return { ...view, onStop, onDismiss };
}

describe("formatBytes (design-review R1: decimal units)", () => {
  it("formats the authoritative mockup values", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1200)).toBe("1.2 KB");
    expect(formatBytes(48000)).toBe("48 KB");
    expect(formatBytes(3400000)).toBe("3.4 MB");
    expect(formatBytes(1100000000)).toBe("1.1 GB");
  });

  it("keeps bytes integral and one decimal only below 10", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(1000)).toBe("1.0 KB");
    expect(formatBytes(10240)).toBe("10 KB");
    expect(formatBytes(15360)).toBe("15 KB");
  });
});

describe("PortForwardList", () => {
  it("is a labelled region and names the next action when empty", () => {
    mount([], []);
    const list = screen.getByTestId("port-forward-list");
    expect(list.getAttribute("role")).toBe("region");
    expect(list.getAttribute("aria-label")).toBe("Port forwards");
    expect(list.textContent).toContain("No active port forwards. Press Shift+F on a pod to start one.");
  });

  it("shows the row text, counters and decimal byte counts", () => {
    mount();
    const list = screen.getByTestId("port-forward-list");
    expect(list.textContent).toContain("web-0:8080 -> 127.0.0.1:49152");
    expect(list.textContent).toContain("2 active");
    expect(list.textContent).toContain("14 total");
    expect(list.textContent).toContain("0 rejected");
    expect(list.textContent).toContain("1 errors");
    expect(list.textContent).toContain("sent 1.2 KB");
    expect(list.textContent).toContain("recv 48 KB");
  });

  it("Copy address copies exactly 127.0.0.1:<port> and confirms with Copied", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("127.0.0.1:49152");
    await waitFor(() => expect(screen.getByRole("button", { name: /Copied/ })).toBeTruthy());
  });

  it("a refused clipboard write shows Copy failed", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Copy failed/ })).toBeTruthy());
  });

  it("Stop reports the forward id", () => {
    const { onStop } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onStop).toHaveBeenCalledWith("f-1");
  });

  it("an ended forward shows its reason until Dismiss", () => {
    const { onDismiss } = mount([], [ENDED]);
    const list = screen.getByTestId("port-forward-list");
    expect(list.textContent).toContain("db-0:5432 -> 127.0.0.1:6000");
    expect(list.textContent).toContain(endedMessage({ kind: "podNotFound" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledWith("f-9");
  });

  it("renders pod names as text, never HTML", () => {
    mount([{ ...INFO, pod: "<b>x</b>" }]);
    const list = screen.getByTestId("port-forward-list");
    expect(list.textContent).toContain("<b>x</b>:8080");
    expect(list.querySelector("b")).toBeNull();
  });
});
