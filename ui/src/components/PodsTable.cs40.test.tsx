/**
 * CS-40 acceptance tests (slices 40-2, 40-3) — PodsTable: Ports column, Logs
 * column visibility, short CPU/MEM headers, pod row menu wiring
 * (openspec/changes/cs-40-pod-columns-actions/design.md §3, §4). RED until
 * 40-2 / 40-3.
 *
 * New props are passed through a `Record<string, unknown>` spread so this file
 * type-checks before the props exist (planner convention for red UI tests); the
 * contract they follow is frozen in design.md §3.1 / §4.1:
 *   portsColumn?: { sortable?: { sort: "asc" | "desc" | null; onSort: () => void } }
 *   rowMenu.pod?: { safeCluster: boolean; onAction: (a: PodMenuAction, pod: { namespace; name }) => void }
 * `PodRow.ports / containers / defaultContainer` come from slice 40-1.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow } from "../lib/api";
import type { RowMenuConfig } from "./list/RowMenu";
import type { RowAccess } from "../lib/mutation/rowAccess";

const headerTexts = () => screen.getAllByRole("columnheader").map((h) => h.textContent);

const WEB = {
  ...MOCK_PODS[1],
  ports: [
    { container: "app", name: "http", port: 8080, protocol: "TCP" },
    { container: "app", name: null, port: 9090, protocol: "TCP" },
  ],
  containers: [
    { name: "app", state: "running" },
    { name: "sidecar", state: "running" },
  ],
  defaultContainer: "app",
} as unknown as PodRow;
const BARE = { ...MOCK_PODS[2], ports: [], containers: [{ name: "main", state: "running" }], defaultContainer: "main" } as unknown as PodRow;
const PODS: PodRow[] = [WEB, BARE];

const PORTS: Record<string, unknown> = { portsColumn: {} };

describe("PodsTable — Ports column (opt-in via portsColumn)", () => {
  it("guard: without portsColumn the table has no Ports header", () => {
    render(<PodsTable pods={PODS} />);
    expect(headerTexts()).not.toContain("Ports");
  });

  it("with portsColumn: header sits after Restarts and before Node; cells show the joined ports", () => {
    render(<PodsTable pods={PODS} {...PORTS} />);
    expect(headerTexts()).toEqual(["Status", "Name", "Ready", "Restarts", "Ports", "Node", "IP", "Age"]);
    expect(screen.getByTestId(`pod-ports-${WEB.name}`).textContent).toBe("8080, 9090");
    expect(screen.getByTestId(`pod-ports-${BARE.name}`).textContent).toBe("—");
  });

  it("cell tooltip lists name:port/PROTO per line; no ports → 'No declared ports'", () => {
    render(<PodsTable pods={PODS} {...PORTS} />);
    expect(screen.getByTestId(`pod-ports-${WEB.name}`).getAttribute("title")).toBe("http:8080/TCP\n9090/TCP");
    expect(screen.getByTestId(`pod-ports-${BARE.name}`).getAttribute("title")).toBe("No declared ports");
  });

  it("a row without a `ports` key at all (old payload) renders the dash, never throws", () => {
    const legacy = { ...MOCK_PODS[3] } as PodRow;
    render(<PodsTable pods={[legacy]} {...PORTS} />);
    expect(screen.getByTestId(`pod-ports-${legacy.name}`).textContent).toBe("—");
  });

  it("hidden via the column state: neither header nor cells", () => {
    const state: Record<string, unknown> = { columns: { hidden: ["ports"] } };
    render(<PodsTable pods={PODS} {...PORTS} {...state} />);
    expect(headerTexts()).not.toContain("Ports");
    expect(screen.queryByTestId(`pod-ports-${WEB.name}`)).toBeNull();
  });

  it("port names are text, never HTML", () => {
    const evil = {
      ...MOCK_PODS[1],
      ports: [{ container: "app", name: '<img src=x onerror="alert(1)">', port: 80, protocol: "TCP" }],
    } as unknown as PodRow;
    render(<PodsTable pods={[evil]} {...PORTS} />);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByTestId(`pod-ports-${evil.name}`).getAttribute("title")).toContain("<img");
  });

  it("is resizable (a separator handle); the Logs icon column is not", () => {
    render(
      <PodsTable
        pods={PODS}
        onOpenLogs={() => undefined}
        columns={{}}
        onColumnsChange={() => undefined}
        {...PORTS}
      />,
    );
    expect(screen.getByTestId("pods-resize-ports")).toBeTruthy();
    expect(screen.queryByTestId("pods-resize-logs")).toBeNull();
  });
});

describe("PodsTable — Ports header sort (App-owned, like the CS-29a usage sort)", () => {
  it("no sortable → plain header (no button, no aria-sort)", () => {
    render(<PodsTable pods={PODS} {...PORTS} />);
    expect(screen.queryByTestId("pods-sort-ports")).toBeNull();
  });

  it("sortable → button + aria-sort from `sort`; click calls onSort once", () => {
    const onSort = vi.fn();
    const props = (sort: "asc" | "desc" | null): Record<string, unknown> => ({ portsColumn: { sortable: { sort, onSort } } });
    const { rerender } = render(<PodsTable pods={PODS} {...props(null)} />);
    const th = () => screen.getByRole("columnheader", { name: "Ports" });
    expect(th().getAttribute("aria-sort")).toBe("none");
    fireEvent.click(screen.getByTestId("pods-sort-ports"));
    expect(onSort).toHaveBeenCalledTimes(1);
    rerender(<PodsTable pods={PODS} {...props("asc")} />);
    expect(th().getAttribute("aria-sort")).toBe("ascending");
    rerender(<PodsTable pods={PODS} {...props("desc")} />);
    expect(th().getAttribute("aria-sort")).toBe("descending");
  });
});

describe("PodsTable — Logs column is hideable", () => {
  it("guard: visible by default when onOpenLogs is given", () => {
    render(<PodsTable pods={PODS} onOpenLogs={() => undefined} />);
    expect(screen.getAllByRole("button", { name: /^Logs for / })).toHaveLength(2);
  });

  it("hidden → no Actions header, no per-row Logs button", () => {
    const state: Record<string, unknown> = { columns: { hidden: ["logs"] } };
    render(<PodsTable pods={PODS} onOpenLogs={() => undefined} {...state} />);
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /^Logs for / })).toHaveLength(0);
  });
});

describe("PodsTable — CPU / MEM without metrics (short headers, dash cells)", () => {
  const usageOf = (state: unknown): Record<string, unknown> => ({
    usage: { state, index: new Map(), elapsedMs: 0 },
  });
  const unavailable = usageOf({ state: "unavailable", reason: "metricsApiUnavailable", hint: "install metrics-server" });

  it("headers read 'CPU' / 'MEM'; unavailable → tooltip 'Requires metrics-server'; cells are dashes", () => {
    render(<PodsTable pods={PODS} {...unavailable} />);
    const cpu = screen.getByRole("columnheader", { name: "CPU" });
    const mem = screen.getByRole("columnheader", { name: "MEM" });
    expect(cpu.getAttribute("title")).toBe("Requires metrics-server");
    expect(mem.getAttribute("title")).toBe("Requires metrics-server");
    expect(screen.getByTestId(`pod-cpu-${WEB.name}`).textContent).toBe("—");
    expect(screen.getByTestId(`pod-mem-${WEB.name}`).textContent).toBe("—");
  });

  it("available metrics keep the source in the header tooltip", () => {
    render(<PodsTable pods={PODS} {...usageOf({ state: "available" })} />);
    expect(screen.getByRole("columnheader", { name: "CPU" }).getAttribute("title")).toBe(
      "Current CPU usage · source: metrics-server",
    );
    expect(screen.getByRole("columnheader", { name: "MEM" }).getAttribute("title")).toBe(
      "Current memory working set · source: metrics-server",
    );
  });

  it("order: Restarts, CPU, MEM, Ports, Node", () => {
    render(<PodsTable pods={PODS} {...unavailable} {...PORTS} />);
    expect(headerTexts()).toEqual(["Status", "Name", "Ready", "Restarts", "CPU", "MEM", "Ports", "Node", "IP", "Age"]);
  });
});

describe("PodsTable — pod row menu wiring (40-3)", () => {
  const access: RowAccess = { get: async () => "allowed", clear: () => undefined };

  function mount(safeCluster = false) {
    const onPodAction = vi.fn();
    const rowMenu = {
      clusterId: "c1",
      access,
      hover: "always",
      onAction: vi.fn(),
      pod: { safeCluster, onAction: onPodAction },
    } as unknown as RowMenuConfig;
    render(<PodsTable pods={PODS} rowMenu={rowMenu} />);
    const row = screen.getByTestId(`pod-row-${WEB.name}`);
    fireEvent.click(within(row).getByTestId("row-menu-trigger"));
    return { onPodAction };
  }

  it("the row menu is the pod menu: Logs, Shell, Port forward, Open, Describe, Edit YAML, Copy name, Delete", () => {
    mount();
    const ids = screen.getAllByRole("menuitem").map((el) => el.getAttribute("data-testid"));
    expect(ids).toEqual([
      "row-menu-logs",
      "row-menu-shell",
      "row-menu-portforward",
      "row-menu-open",
      "row-menu-describe",
      "row-menu-editYaml",
      "row-menu-copyName",
      "row-menu-delete",
    ]);
  });

  it("CS-49: Port-forward opens the dialog with the pod's coordinates (no quick-forward submenu)", () => {
    const { onPodAction } = mount();
    fireEvent.click(screen.getByTestId("row-menu-portforward"));
    expect(screen.queryByTestId("row-menu-portforward-8080-TCP")).toBeNull();
    expect(onPodAction).toHaveBeenCalledTimes(1);
    expect(onPodAction).toHaveBeenCalledWith(
      { kind: "portDialog" },
      { namespace: WEB.namespace, name: WEB.name },
    );
  });

  it("safe cluster: Shell is aria-disabled with a reason and does nothing; port forward stays enabled", () => {
    const { onPodAction } = mount(true);
    const shell = screen.getByTestId("row-menu-shell");
    expect(shell.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByTestId("row-menu-reason-shell").textContent).toMatch(/safe cluster/i);
    fireEvent.click(shell);
    expect(onPodAction).not.toHaveBeenCalled();
    expect(screen.getByTestId("row-menu-portforward").getAttribute("aria-disabled")).not.toBe("true");
  });
});
