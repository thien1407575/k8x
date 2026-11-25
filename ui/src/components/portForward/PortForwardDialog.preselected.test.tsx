/**
 * CS-39 [red] — PortForwardDialog `preselected` prop
 * (openspec/changes/cs-39-inspector-port-forward/design.md §1.2).
 * Without the prop the dialog is unchanged (also pinned by PortForwardDialog.test.tsx).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PortForwardDialog from "./PortForwardDialog";
import type { PortedContainer } from "../../lib/portForward/portForward";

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
type Preselected = { container: string; port: number };

function propsOf(opts: {
  containers?: PortedContainer[] | null;
  preselected?: Preselected;
  onStart?: (a: StartArgs) => Promise<void>;
}) {
  return {
    namespace: "shop",
    pod: "web-0",
    containers: opts.containers === undefined ? CONTAINERS : opts.containers,
    activeCount: 0,
    onStart: opts.onStart ?? vi.fn(async () => undefined),
    onCancel: vi.fn(),
    onOpenList: vi.fn(),
    ...(opts.preselected !== undefined ? { preselected: opts.preselected } : {}),
  };
}

const start = () => screen.getByRole("button", { name: "Start" }) as HTMLButtonElement;
const radio = (port: number) => screen.getByDisplayValue(String(port)) as HTMLInputElement;

describe("PortForwardDialog — preselected (CS-39)", () => {
  it("checks and focuses the radio of the preselected declared port", () => {
    render(<PortForwardDialog {...propsOf({ preselected: { container: "app", port: 9090 } })} />);
    expect(radio(9090).checked).toBe(true);
    expect(radio(8080).checked).toBe(false);
    expect(document.activeElement).toBe(radio(9090));
  });

  it("Start sends the preselected remote port and localPort 0 (local-port default unchanged)", () => {
    const onStart = vi.fn<(args: StartArgs) => Promise<void>>(async () => undefined);
    render(<PortForwardDialog {...propsOf({ preselected: { container: "app", port: 9090 }, onStart })} />);
    const local = screen.getByLabelText("Local port") as HTMLInputElement;
    expect(local.value).toBe("");
    expect(local.getAttribute("placeholder")).toBe("any free port");
    fireEvent.click(start());
    expect(onStart).toHaveBeenCalledWith({ remotePort: 9090, localPort: 0 });
  });

  it("keeps the 1024 local-port validation", () => {
    render(<PortForwardDialog {...propsOf({ preselected: { container: "app", port: 8080 } })} />);
    fireEvent.change(screen.getByLabelText("Local port"), { target: { value: "80" } });
    expect(screen.getByTestId("port-forward-field-error").textContent).toContain("1024");
    expect(start().disabled).toBe(true);
  });

  it("applies the preselection when containers resolve after a skeleton", () => {
    const sel = { container: "app", port: 9090 };
    const { rerender } = render(<PortForwardDialog {...propsOf({ containers: null, preselected: sel })} />);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(start().disabled).toBe(true);
    rerender(<PortForwardDialog {...propsOf({ containers: CONTAINERS, preselected: sel })} />);
    expect(radio(9090).checked).toBe(true);
    expect(start().disabled).toBe(false);
  });

  it("never overrides a choice the user made", () => {
    const p = propsOf({ preselected: { container: "app", port: 9090 } });
    const { rerender } = render(<PortForwardDialog {...p} />);
    fireEvent.click(radio(8080));
    expect(radio(8080).checked).toBe(true);
    rerender(<PortForwardDialog {...p} containers={[...CONTAINERS]} />);
    expect(radio(8080).checked).toBe(true);
    expect(radio(9090).checked).toBe(false);
  });

  it("a port that is not declared selects `other` with the port prefilled", () => {
    const onStart = vi.fn<(args: StartArgs) => Promise<void>>(async () => undefined);
    render(<PortForwardDialog {...propsOf({ preselected: { container: "app", port: 7000 }, onStart })} />);
    expect((screen.getByLabelText("Remote port") as HTMLInputElement).value).toBe("7000");
    expect(radio(8080).checked).toBe(false);
    expect((screen.getByDisplayValue("other") as HTMLInputElement).checked).toBe(true);
    expect(start().disabled).toBe(false);
    fireEvent.click(start());
    expect(onStart).toHaveBeenCalledWith({ remotePort: 7000, localPort: 0 });
  });

  it("with no declared ports (or a failed describe) the free entry is prefilled", () => {
    render(<PortForwardDialog {...propsOf({ containers: [], preselected: { container: "app", port: 8080 } })} />);
    expect(screen.getByRole("status").textContent).toContain("This pod declares no TCP ports.");
    expect((screen.getByLabelText("Remote port") as HTMLInputElement).value).toBe("8080");
    expect(start().disabled).toBe(false);
  });

  it("without `preselected` the first declared port is checked and focused (unchanged)", () => {
    render(<PortForwardDialog {...propsOf({})} />);
    expect(radio(8080).checked).toBe(true);
    expect(document.activeElement).toBe(radio(8080));
  });
});
