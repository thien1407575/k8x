/**
 * CS-11-2 acceptance — port-forward IPC adapter + pure helpers
 * (openspec/changes/cs-11-port-forward/design.md §4.1). Planner-owned —
 * READ-ONLY for implementers. Same fake pattern as `podExec.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeChannel = { onmessage: (m: unknown) => void };

const fake = vi.hoisted(() => ({
  log: [] as string[],
  channels: [] as Array<{ onmessage: (m: unknown) => void }>,
  startArgs: [] as unknown[][],
  settle: null as null | ((r: unknown) => void),
  list: { status: "ok", data: [] } as unknown,
}));

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tauri-apps/api/core")>();
  class Channel {
    onmessage: (m: unknown) => void = () => undefined;
    constructor() {
      fake.channels.push(this);
    }
  }
  return { ...actual, Channel };
});

vi.mock("../bindings", () => ({
  commands: {
    portForwardStart: (...args: unknown[]) => {
      fake.log.push("invoke:portForwardStart");
      fake.startArgs.push(args);
      return new Promise((resolve) => {
        fake.settle = resolve;
      });
    },
    portForwardStop: async (id: string) => {
      fake.log.push(`stop:${id}`);
      return { status: "error", error: { kind: "invalid", message: "unknown port-forward id" } };
    },
    portForwardList: async () => {
      fake.log.push("list");
      return fake.list;
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import {
  MIN_LOCAL_PORT,
  PORT_FORWARD_NEEDS_DESKTOP,
  activeForwardsLabel,
  declaredPorts,
  endedMessage,
  listPortForwards,
  localAddress,
  parseLocalPort,
  parseRemotePort,
  startPortForward,
  type PortForwardEndReason,
  type PortForwardInfo,
  type StartPortForwardArgs,
} from "./portForward";

const ARGS: StartPortForwardArgs = {
  clusterId: "kind-k8x-test",
  namespace: "shop",
  pod: "web-0",
  remotePort: 8080,
  localPort: 0,
};

const INFO: PortForwardInfo = {
  forwardId: "f-1",
  clusterId: "kind-k8x-test",
  namespace: "shop",
  pod: "web-0",
  remotePort: 8080,
  localPort: 49152,
  localAddress: "127.0.0.1:49152",
  activeConnections: 0,
  totalConnections: 0,
  rejectedConnections: 0,
  connectionErrors: 0,
  bytesToPod: 0,
  bytesFromPod: 0,
};

async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

beforeEach(() => {
  fake.log.length = 0;
  fake.channels.length = 0;
  fake.startArgs.length = 0;
  fake.settle = null;
  fake.list = { status: "ok", data: [] };
});

describe("mock mode", () => {
  it("start rejects with PORT_FORWARD_NEEDS_DESKTOP, list is empty, no IPC", async () => {
    await expect(startPortForward(ARGS, () => undefined)).rejects.toThrow(PORT_FORWARD_NEEDS_DESKTOP);
    await expect(listPortForwards()).resolves.toEqual([]);
    expect(fake.log).toEqual([]);
    expect(fake.channels).toHaveLength(0);
  });
});

describe("tauri mode", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("sends exactly the 5 request keys and one Channel; delivers the ended reason", async () => {
    const got: PortForwardEndReason[] = [];
    const p = startPortForward(ARGS, (r) => got.push(r));
    await flush();
    expect(fake.channels).toHaveLength(1);
    const [request, channel] = fake.startArgs[0];
    expect(request).toEqual(ARGS);
    expect(Object.keys(request as object).sort()).toEqual(["clusterId", "localPort", "namespace", "pod", "remotePort"]);
    expect(channel).toBe(fake.channels[0]);
    fake.settle?.({ status: "ok", data: INFO });
    const h = await p;
    expect(h.info).toEqual(INFO);
    (fake.channels[0] as FakeChannel).onmessage({ type: "ended", reason: { kind: "podNotFound" } });
    expect(got).toEqual([{ kind: "podNotFound" }]);
  });

  it("stop is idempotent, never rejects, and cuts event delivery", async () => {
    const got: PortForwardEndReason[] = [];
    const p = startPortForward(ARGS, (r) => got.push(r));
    await flush();
    fake.settle?.({ status: "ok", data: INFO });
    const h = await p;
    await expect(h.stop()).resolves.toBeUndefined(); // the fake rejects with an IpcError
    await h.stop();
    expect(fake.log).toEqual(["invoke:portForwardStart", "stop:f-1"]);
    (fake.channels[0] as FakeChannel).onmessage({ type: "ended", reason: { kind: "clusterDisconnected" } });
    expect(got).toEqual([]);
  });

  it("a typed IpcError (port in use, RBAC) is rethrown verbatim and nothing is delivered", async () => {
    const got: PortForwardEndReason[] = [];
    const p = startPortForward(ARGS, (r) => got.push(r));
    await flush();
    const err = { kind: "k8s", code: 403, reason: "Forbidden", hint: "needs create on pods/portforward" };
    fake.settle?.({ status: "error", error: err });
    await expect(p).rejects.toEqual(err);
    (fake.channels[0] as FakeChannel).onmessage({ type: "ended", reason: { kind: "forbidden" } });
    expect(got).toEqual([]);
  });

  it("listPortForwards returns the window's forwards; a typed error is rethrown", async () => {
    fake.list = { status: "ok", data: [INFO] };
    await expect(listPortForwards()).resolves.toEqual([INFO]);
    const err = { kind: "invalid", message: "boom" };
    fake.list = { status: "error", error: err };
    await expect(listPortForwards()).rejects.toEqual(err);
  });
});

describe("pure helpers", () => {
  it("parses local and remote ports", () => {
    expect(MIN_LOCAL_PORT).toBe(1024);
    expect(parseLocalPort("")).toEqual({ ok: true, port: 0 });
    expect(parseLocalPort("  ")).toEqual({ ok: true, port: 0 });
    expect(parseLocalPort("0")).toEqual({ ok: true, port: 0 });
    expect(parseLocalPort(" 8080 ")).toEqual({ ok: true, port: 8080 });
    expect(parseLocalPort("1024")).toEqual({ ok: true, port: 1024 });
    expect(parseLocalPort("65535")).toEqual({ ok: true, port: 65535 });
    for (const bad of ["80", "1023", "65536", "-1", "8o80", "1e4", "0x50", "8080.5"]) {
      const r = parseLocalPort(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.message, bad).toContain("1024");
    }
    expect(parseRemotePort("80")).toEqual({ ok: true, port: 80 });
    expect(parseRemotePort("65535")).toEqual({ ok: true, port: 65535 });
    for (const bad of ["", "0", "65536", "http", "-80"]) expect(parseRemotePort(bad).ok, bad).toBe(false);
  });

  it("declaredPorts offers TCP ports of main containers in spec order", () => {
    const p = (containerPort: number, name: string | null = null, protocol: string | null = null) => ({
      containerPort,
      name,
      protocol,
    });
    expect(
      declaredPorts([
        { name: "app", kind: "main", ports: [p(8080, "http"), p(9090, "metrics", "TCP"), p(53, "dns", "UDP")] },
        { name: "sidecar", kind: "main", ports: [p(8080, "dup"), p(15000, null, "SCTP"), p(15001)] },
        { name: "migrate", kind: "init", ports: [p(5432)] },
        { name: "debug", kind: "ephemeral", ports: [p(2345)] },
      ]),
    ).toEqual([
      { container: "app", name: "http", port: 8080 },
      { container: "app", name: "metrics", port: 9090 },
      { container: "sidecar", name: null, port: 15001 },
    ]);
    expect(declaredPorts([])).toEqual([]);
  });

  it("address, ended messages and badge label", () => {
    expect(localAddress({ localPort: 49152 })).toBe("127.0.0.1:49152");
    expect(endedMessage({ kind: "podNotFound" })).toMatch(/pod/i);
    expect(endedMessage({ kind: "forbidden" })).toContain("pods/portforward");
    expect(endedMessage({ kind: "clusterDisconnected" })).toMatch(/disconnect/i);
    expect(endedMessage({ kind: "listenerFailed" })).toContain("127.0.0.1");
    expect(activeForwardsLabel(0)).toBeNull();
    expect(activeForwardsLabel(1)).toBe("1 active port forward");
    expect(activeForwardsLabel(3)).toBe("3 active port forwards");
  });
});
