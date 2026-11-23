/**
 * CS-25-2 acceptance (planner-owned, READ-ONLY) - `startServicePortForward`
 * in `lib/api.ts` (tasks.md "25-2 kickoff"). Same handle rules as CS-11
 * `startPortForward` (portForward.test.ts), different command + request shape.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  log: [] as string[],
  channels: [] as Array<{ onmessage: (m: unknown) => void }>,
  startArgs: [] as unknown[][],
  channelAtInvoke: [] as unknown[],
  result: null as unknown,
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

vi.mock("./bindings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./bindings")>();
  return {
    ...actual,
    commands: {
      ...actual.commands,
      servicePortForwardStart: async (...args: unknown[]) => {
        fake.log.push("invoke:servicePortForwardStart");
        fake.startArgs.push(args);
        fake.channelAtInvoke.push((args[1] as { onmessage: unknown }).onmessage);
        return fake.result;
      },
      portForwardStop: async (id: string) => {
        fake.log.push(`stop:${id}`);
        return { status: "ok", data: null };
      },
    },
  };
});

import { startServicePortForward } from "./api";

const ARGS = { clusterId: "kind-k8x-test", namespace: "shop", service: "web", servicePort: 80, localPort: 8080 };
const INFO = {
  forwardId: "f-7",
  clusterId: "kind-k8x-test",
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
};

const setTauri = (on: boolean): void => {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
};

beforeEach(() => {
  fake.log.length = 0;
  fake.channels.length = 0;
  fake.startArgs.length = 0;
  fake.channelAtInvoke.length = 0;
  fake.result = { status: "ok", data: INFO };
});
afterEach(() => setTauri(false));

describe("startServicePortForward (desktop)", () => {
  beforeEach(() => setTauri(true));

  it("invokes servicePortForwardStart with EXACTLY the five request keys and ONE channel", async () => {
    await startServicePortForward(ARGS, () => undefined);
    expect(fake.log).toEqual(["invoke:servicePortForwardStart"]);
    expect(fake.startArgs).toHaveLength(1);
    expect(fake.startArgs[0][0]).toEqual({
      clusterId: "kind-k8x-test",
      namespace: "shop",
      service: "web",
      servicePort: 80,
      localPort: 8080,
    });
    expect(Object.keys(fake.startArgs[0][0] as object).sort()).toEqual([
      "clusterId",
      "localPort",
      "namespace",
      "service",
      "servicePort",
    ]);
    expect(fake.channels).toHaveLength(1);
    expect(fake.startArgs[0][1]).toBe(fake.channels[0]);
  });

  it("never forwards extra caller fields (no host/bind/pod/context/kubeconfig crosses the boundary)", async () => {
    const hostile = { ...ARGS, host: "0.0.0.0", bind: "0.0.0.0", pod: "x", context: "prod", kubeconfig: "/x" };
    await startServicePortForward(hostile, () => undefined);
    const req = fake.startArgs[0][0] as Record<string, unknown>;
    for (const k of ["host", "bind", "pod", "context", "kubeconfig"]) expect(req).not.toHaveProperty(k);
  });

  it("sets channel.onmessage BEFORE the invoke and resolves a handle with the snapshot", async () => {
    const handle = await startServicePortForward(ARGS, () => undefined);
    expect(typeof fake.channelAtInvoke[0]).toBe("function");
    expect(handle.info).toEqual(INFO);
  });

  it("delivers the `ended` reason; nothing after stop()", async () => {
    const seen: unknown[] = [];
    const handle = await startServicePortForward(ARGS, (r) => seen.push(r));
    fake.channels[0].onmessage({ type: "ended", reason: { kind: "podNotFound" } });
    expect(seen).toEqual([{ kind: "podNotFound" }]);
    await handle.stop();
    fake.channels[0].onmessage({ type: "ended", reason: { kind: "forbidden" } });
    expect(seen).toEqual([{ kind: "podNotFound" }]);
  });

  it("stop() calls portForwardStop(forwardId) once; a second call is a no-op and never rejects", async () => {
    const handle = await startServicePortForward(ARGS, () => undefined);
    await handle.stop();
    await handle.stop();
    expect(fake.log.filter((l) => l.startsWith("stop:"))).toEqual(["stop:f-7"]);
  });

  it("a typed IpcError from the start is rethrown verbatim and nothing is delivered after", async () => {
    const err = { kind: "invalid", message: "No ready endpoints" };
    fake.result = { status: "error", error: err };
    const seen: unknown[] = [];
    await expect(startServicePortForward(ARGS, (r) => seen.push(r))).rejects.toBe(err);
    fake.channels[0].onmessage({ type: "ended", reason: { kind: "podNotFound" } });
    expect(seen).toEqual([]);
  });
});

describe("startServicePortForward (mock mode, OQ-25-17)", () => {
  beforeEach(() => setTauri(false));

  it("makes no IPC call and resolves a synthetic handle for the web demo", async () => {
    const handle = await startServicePortForward(ARGS, () => undefined);
    expect(fake.log).toEqual([]);
    expect(handle.info).toMatchObject({
      namespace: "shop",
      service: "web",
      servicePort: 80,
      clusterId: "kind-k8x-test",
    });
    expect(handle.info.localPort).toBeGreaterThanOrEqual(1024);
    expect(handle.info.localAddress).toBe(`127.0.0.1:${handle.info.localPort}`);
    await expect(handle.stop()).resolves.toBeUndefined();
    expect(fake.log).toEqual([]);
  });

  it("honours a requested local port", async () => {
    const handle = await startServicePortForward({ ...ARGS, localPort: 8080 }, () => undefined);
    expect(handle.info.localPort).toBe(8080);
  });
});
