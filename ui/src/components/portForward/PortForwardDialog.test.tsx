/**
 * CS-11-2 implementer tests — PortForwardDialog (ui-ux.md §2.1–2.4/§3–§6,
 * design-review R2/R3). Pure UI: containers come in as props (describePod),
 * the start goes out through `onStart` — the dialog never calls IPC itself.
 * Frames: skeleton while resolving, declared-port radios + free entry,
 * client-side validation (names 1024), Starting…, typed-IpcError frames
 * (verbatim message/hint, heading by kind), Retry, Cancel/Esc, Enter.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import PortForwardDialog from "./PortForwardDialog";
import {
  PORT_FORWARD_NEEDS_DESKTOP,
  type PortedContainer,
} from "../../lib/portForward/portForward";

const CONTAINERS: PortedContainer[] = [
  {
    name: "app",
    kind: "main",
    ports: [
      { name: "http", containerPort: 8080, protocol: "TCP" },
      { name: "metrics", containerPort: 9090, protocol: null },
      { name: "dns", containerPort: 53, protocol: "UDP" },
    ],
  },
  { name: "migrate", kind: "init", ports: [{ name: null, containerPort: 5432, protocol: null }] },
];

type StartArgs = { remotePort: number; localPort: number };

function mount(opts: {
  containers?: PortedContainer[] | null;
  pod?: string;
  activeCount?: number;
  onStart?: (args: StartArgs) => Promise<void>;
} = {}) {
  const onStart = opts.onStart ?? vi.fn(async () => undefined);
  const onCancel = vi.fn();
  const onOpenList = vi.fn();
  const view = render(
    <PortForwardDialog
      namespace="shop"
      pod={opts.pod ?? "web-0"}
      containers={opts.containers === undefined ? CONTAINERS : opts.containers}
      activeCount={opts.activeCount ?? 0}
      onStart={onStart}
      onCancel={onCancel}
      onOpenList={onOpenList}
    />,
  );
  return { ...view, onStart, onCancel, onOpenList };
}

const startButton = () => screen.getByRole("button", { name: "Start" }) as HTMLButtonElement;

describe("PortForwardDialog", () => {
  it("is a non-modal dialog naming the pod", () => {
    mount();
    const dialog = screen.getByTestId("port-forward-dialog");
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-label")).toBe("Port forward web-0");
    expect(dialog.textContent).toContain("web-0");
    expect(dialog.textContent).toContain("Listens on 127.0.0.1 only (this computer).");
  });

  it("renders the pod name as text, never HTML", () => {
    mount({ pod: "<b>x</b>" });
    const dialog = screen.getByTestId("port-forward-dialog");
    expect(dialog.textContent).toContain("<b>x</b>");
    expect(dialog.querySelector("b")).toBeNull();
    expect(dialog.getAttribute("aria-label")).toBe("Port forward <b>x</b>");
  });

  it("shows a skeleton and disables Start while containers resolve", () => {
    mount({ containers: null });
    expect(startButton().disabled).toBe(true);
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("offers declared TCP ports of main containers, first preselected and focused", () => {
    mount();
    const http = screen.getByDisplayValue("8080") as HTMLInputElement;
    const metrics = screen.getByDisplayValue("9090") as HTMLInputElement;
    expect(http.checked).toBe(true);
    expect(metrics.checked).toBe(false);
    expect(screen.queryByDisplayValue("53")).toBeNull(); // UDP
    expect(screen.queryByDisplayValue("5432")).toBeNull(); // init container
    expect(document.activeElement).toBe(http);
    const dialog = screen.getByTestId("port-forward-dialog");
    expect(dialog.textContent).toContain("app · http");
    expect(dialog.textContent).toContain("app · metrics");
  });

  it("no declared ports: note + free entry; Start waits for a valid remote port", () => {
    mount({ containers: [] });
    const note = screen.getByRole("status");
    expect(note.textContent).toContain("This pod declares no TCP ports.");
    expect(startButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Remote port"), { target: { value: "8080" } });
    expect(startButton().disabled).toBe(false);
  });

  it("invalid local port names 1024 and disables Start; empty means any free port", () => {
    mount();
    const local = screen.getByLabelText("Local port");
    fireEvent.change(local, { target: { value: "80" } });
    const err = screen.getByTestId("port-forward-field-error");
    expect(err.textContent).toContain("1024");
    expect(startButton().disabled).toBe(true);
    fireEvent.change(local, { target: { value: "" } });
    expect(screen.queryByTestId("port-forward-field-error")).toBeNull();
    expect(startButton().disabled).toBe(false);
  });

  it("invalid free-entry remote port disables Start", () => {
    mount();
    fireEvent.click(screen.getByDisplayValue("other"));
    fireEvent.change(screen.getByLabelText("Remote port"), { target: { value: "70000" } });
    expect(startButton().disabled).toBe(true);
    expect(screen.getByTestId("port-forward-field-error").textContent).toContain("65535");
  });

  it("Start sends the chosen ports and shows the Starting frame (Cancel stays enabled)", async () => {
    let settle: (() => void) | null = null;
    const onStart = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    mount({ onStart });
    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledWith({ remotePort: 8080, localPort: 0 });
    expect(screen.getByRole("status").textContent).toContain("Starting…");
    expect(startButton().disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);
    await act(async () => {
      settle?.();
    });
  });

  it("the other radio forwards the typed remote and local ports", () => {
    const { onStart } = mount();
    fireEvent.click(screen.getByDisplayValue("other"));
    fireEvent.change(screen.getByLabelText("Remote port"), { target: { value: "9999" } });
    fireEvent.change(screen.getByLabelText("Local port"), { target: { value: "8080" } });
    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledWith({ remotePort: 9999, localPort: 8080 });
  });

  it("a typed k8s start error keeps the dialog open with verbatim reason/hint and Retry", async () => {
    const err = { kind: "k8s", code: 403, reason: "Forbidden", hint: "needs create on pods/portforward" };
    const onStart = vi.fn().mockRejectedValueOnce(err).mockResolvedValueOnce(undefined);
    mount({ onStart });
    fireEvent.click(startButton());
    const frame = await screen.findByTestId("port-forward-error");
    expect(frame.getAttribute("role")).toBe("alert");
    expect(frame.textContent).toContain("Cannot forward to web-0");
    expect(frame.textContent).toContain("Forbidden");
    expect(frame.textContent).toContain("needs create on pods/portforward");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onStart).toHaveBeenCalledTimes(2);
    expect(onStart).toHaveBeenLastCalledWith({ remotePort: 8080, localPort: 0 });
  });

  it("an invalid start error uses the Check the port heading", async () => {
    const err = { kind: "invalid", message: "local port 8080 is already in use" };
    mount({ onStart: vi.fn(async () => Promise.reject(err)) });
    fireEvent.click(startButton());
    const frame = await screen.findByTestId("port-forward-error");
    expect(frame.textContent).toContain("Check the port");
    expect(frame.textContent).toContain("local port 8080 is already in use");
  });

  it("the mock-mode rejection is shown verbatim", async () => {
    mount({ onStart: vi.fn(async () => Promise.reject(new Error(PORT_FORWARD_NEEDS_DESKTOP))) });
    fireEvent.click(startButton());
    const frame = await screen.findByTestId("port-forward-error");
    expect(frame.textContent).toContain(PORT_FORWARD_NEEDS_DESKTOP);
  });

  it("Esc and Cancel cancel without starting", () => {
    const { onStart, onCancel } = mount();
    fireEvent.keyDown(screen.getByTestId("port-forward-dialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("Enter starts when the fields are valid", () => {
    const { onStart } = mount();
    fireEvent.keyDown(screen.getByTestId("port-forward-dialog"), { key: "Enter" });
    expect(onStart).toHaveBeenCalledWith({ remotePort: 8080, localPort: 0 });
  });

  it("offers the Active forwards link only when a forward exists", () => {
    const first = mount({ activeCount: 0 });
    expect(screen.queryByRole("button", { name: /Active forwards/ })).toBeNull();
    first.unmount();
    const second = mount({ activeCount: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Active forwards (2)" }));
    expect(second.onOpenList).toHaveBeenCalledTimes(1);
  });

  it("a late start failure after Cancel does not reopen the dialog", async () => {
    let fail: ((err: unknown) => void) | null = null;
    const onStart = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const { onCancel, unmount } = mount({ onStart });
    fireEvent.click(startButton());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => {
      fail?.({ kind: "invalid", message: "late" });
    });
    expect(screen.queryByTestId("port-forward-error")).toBeNull();
  });
});
