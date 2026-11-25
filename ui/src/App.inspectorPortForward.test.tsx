/**
 * CS-39 (39-2) — App wiring of the Inspector port buttons
 * (openspec/changes/cs-39-inspector-port-forward/design.md §1.4, tasks 2.3).
 * Clicking a port opens the CS-11 dialog with that remote port preselected,
 * Esc returns focus to the port button, and a successful Start flips the same
 * button to `active`. `watchPods` / `describePod` / `startPortForward` are
 * controllable fakes; the rest runs in fixture mode (as App.inspector.test.tsx).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, PodDescribe, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { StartPortForwardArgs } from "./lib/portForward/portForward";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  starts: [] as unknown[],
  infos: [] as unknown[],
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
    describePod: async (_clusterId: string, namespace: string, pod: string): Promise<PodDescribe> => {
      const d = structuredClone(MOCK_POD_DESCRIBE["checkout-api-7d9f8b6c4-x2k9p"]);
      d.containers[0].ports = [
        { name: "http", containerPort: 8080, protocol: "TCP" },
        { name: "metrics", containerPort: 9090, protocol: "TCP" },
      ];
      return { ...d, name: pod, namespace };
    },
  };
});

vi.mock("./lib/portForward/portForward", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/portForward/portForward")>();
  return {
    ...actual,
    // the post-start refresh reconciles with this list (as the backend would).
    listPortForwards: async () => [...fake.infos],
    startPortForward: async (args: StartPortForwardArgs) => {
      fake.starts.push(args);
      const info = {
        forwardId: `f-${fake.starts.length}`,
        clusterId: args.clusterId,
        namespace: args.namespace,
        pod: args.pod,
        remotePort: args.remotePort,
        localPort: 50123,
        localAddress: "127.0.0.1:50123",
        activeConnections: 0,
        totalConnections: 0,
        rejectedConnections: 0,
        connectionErrors: 0,
        bytesToPod: 0,
        bytesFromPod: 0,
      };
      fake.infos.push(info);
      return { info, stop: async () => undefined };
    },
  };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map(
      (r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r }),
    ),
    { op: "resyncDone" },
  ];
  sub.seq += 1;
  act(() =>
    sub.onBatch({
      clusterId: sub.args.clusterId,
      subscriptionId: sub.id,
      gvr: "v1/pods",
      seq: sub.seq,
      deltas,
      status: { state: "live" },
    }),
  );
}

const POD = MOCK_PODS[1];
const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const grid = () => within(zone("main")).getByTestId("pods-scroll");
/** The port TEXT chip (quick forward). */
const portBtn = (port: number) => within(zone("right")).getByTestId(`inspector-port-api-${port}-tcp`);
/** The forward ICON button (opens the dialog). */
const iconBtn = (port: number) => within(zone("right")).getByTestId(`inspector-port-dialog-api-${port}-tcp`);

async function openInspector() {
  render(<App />);
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(lastSub(), [POD]);
  await screen.findByText(POD.name);
  fireEvent.click(within(zone("main")).getByText(POD.name));
  fireEvent.keyDown(grid(), { key: "Enter" });
  return within(zone("right")).findByTestId("inspector-port-api-8080-tcp");
}

beforeEach(() => {
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.starts.length = 0;
  fake.infos.length = 0;
});

describe("App — Inspector port-forward wiring (CS-39)", () => {
  it("a port text click quick-forwards with localPort 0, no dialog, and the chip turns active", async () => {
    const chip = await openInspector();
    expect(chip.getAttribute("data-state")).toBe("enabled");
    fireEvent.click(chip);
    await waitFor(() => expect(fake.starts).toHaveLength(1));
    expect(fake.starts[0]).toEqual({
      clusterId: "prod-eu-west",
      namespace: POD.namespace,
      pod: POD.name,
      remotePort: 8080,
      localPort: 0,
    });
    expect(screen.queryByTestId("port-forward-dialog")).toBeNull();
    await waitFor(() => expect(chip.getAttribute("data-state")).toBe("active"));
    expect(portBtn(8080)).toBe(chip);
    expect(chip.textContent).toContain("127.0.0.1:50123");
    expect(screen.queryByTestId("port-forward-dialog")).toBeNull();
  });

  it("a forward icon click opens the dialog with that radio checked; Esc returns focus to the icon button", async () => {
    const btn = await openInspector();
    expect(btn.getAttribute("data-state")).toBe("enabled");
    fireEvent.click(iconBtn(9090));
    const dialog = await screen.findByTestId("port-forward-dialog");
    await waitFor(() =>
      expect((within(dialog).getByRole("radio", { name: /9090/ }) as HTMLInputElement).checked).toBe(true),
    );
    expect(fake.starts).toHaveLength(0);
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("port-forward-dialog")).toBeNull());
    expect(document.activeElement).toBe(iconBtn(9090));
    expect(fake.starts).toHaveLength(0);
  });

  it("dialog Start success keeps the icon button and flips the chip to active", async () => {
    const chip = await openInspector();
    const icon = iconBtn(8080);
    fireEvent.click(icon);
    const dialog = await screen.findByTestId("port-forward-dialog");
    await waitFor(() =>
      expect((within(dialog).getByRole("radio", { name: /8080/ }) as HTMLInputElement).checked).toBe(true),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /^Start/ }));
    await waitFor(() => expect(fake.starts).toHaveLength(1));
    expect(fake.starts[0]).toMatchObject({
      clusterId: "prod-eu-west",
      namespace: POD.namespace,
      pod: POD.name,
      remotePort: 8080,
      localPort: 0,
    });
    await waitFor(() => expect(chip.getAttribute("data-state")).toBe("active"));
    expect(portBtn(8080)).toBe(chip);
    expect(chip.textContent).toContain("127.0.0.1:50123");
    await waitFor(() => expect(screen.queryByTestId("port-forward-dialog")).toBeNull());
    expect(icon.isConnected).toBe(true);
    expect(iconBtn(8080)).toBe(icon);
  });
});
