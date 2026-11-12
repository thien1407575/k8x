/**
 * CS-15 acceptance tests — `startLogs` / `podContainers` adapter
 * (openspec/changes/cs-15-logs-viewer/design.md §UI adapter).
 *
 * Fixture mode runs with no Tauri; Tauri mode is simulated by setting
 * `window.__TAURI_INTERNALS__` and replacing `./bindings` and the `Channel`
 * class of `@tauri-apps/api/core` with recording fakes — no backend.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import type { LogEvent } from "./api";

type FakeChannel = { onmessage: (m: unknown) => void };

const fake = vi.hoisted(() => ({
  log: [] as string[],
  channels: [] as Array<{ onmessage: (m: unknown) => void }>,
  startArgs: [] as unknown[],
  settle: null as null | ((r: unknown) => void),
  ackFails: false,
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

vi.mock("./bindings", () => ({
  commands: {
    logsStart: (request: unknown, channel: unknown) => {
      fake.log.push("invoke:logsStart");
      fake.startArgs.push({ request, channel });
      return new Promise((resolve) => {
        fake.settle = resolve;
      });
    },
    logsAck: async (sessionId: string, bytes: number) => {
      fake.log.push(`ack:${sessionId}:${bytes}`);
      if (fake.ackFails) throw new Error("window closing");
      return { status: "ok", data: null };
    },
    logsStop: async (sessionId: string) => {
      fake.log.push(`stop:${sessionId}`);
      return { status: "ok", data: null };
    },
    resourcePodContainers: async (clusterId: string, namespace: string, pod: string) => {
      fake.log.push(`containers:${clusterId}:${namespace}:${pod}`);
      return {
        status: "ok",
        data: { containers: [{ name: "api", kind: "main", restartCount: 2 }], defaultContainer: "api" },
      };
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import { podContainers, startLogs, type StartLogsArgs } from "./api";
import { MOCK_LOG_LINES, MOCK_POD_CONTAINERS, MOCK_PODS } from "./mock-data";

const ARGS: StartLogsArgs = {
  clusterId: "prod-eu-west",
  namespace: "checkout",
  pod: "checkout-api-6b8d7f5c9-q8f2j",
  container: "api",
  previous: false,
  follow: true,
  tailLines: 500,
  sinceSeconds: null,
};

async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

const lines = (seq: number, texts: string[], bytes: number): LogEvent => ({
  kind: "lines",
  seq,
  lines: texts.map((text) => ({ ts: null, text })),
  bytes,
});

beforeEach(() => {
  fake.log.length = 0;
  fake.channels.length = 0;
  fake.startArgs.length = 0;
  fake.settle = null;
  fake.ackFails = false;
});

describe("fixture (mock) mode", () => {
  it("podContainers resolves the fixture, a synthetic single container, or 404", async () => {
    const multi = await podContainers("prod-eu-west", "checkout", "checkout-api-7d9f8b6c4-x2k9p");
    expect(multi).toEqual(MOCK_POD_CONTAINERS["checkout-api-7d9f8b6c4-x2k9p"]);
    expect(multi).not.toBe(MOCK_POD_CONTAINERS["checkout-api-7d9f8b6c4-x2k9p"]);

    const plain = MOCK_PODS.find((p) => MOCK_POD_CONTAINERS[p.name] === undefined);
    if (plain === undefined) throw new Error("fixture needs a pod without explicit containers");
    expect(await podContainers("prod-eu-west", plain.namespace, plain.name)).toEqual({
      containers: [{ name: "app", kind: "main", restartCount: plain.restarts }],
      defaultContainer: "app",
    });

    await expect(podContainers("prod-eu-west", "checkout", "no-such-pod")).rejects.toMatchObject({
      kind: "k8s",
      code: 404,
      reason: "NotFound",
    });
    expect(fake.log).toEqual([]);
  });

  it("startLogs delivers live, then the tail of MOCK_LOG_LINES, and stays live when following", async () => {
    const got: LogEvent[] = [];
    const s = await startLogs({ ...ARGS, tailLines: 5 }, (e) => got.push(e));
    expect(s.sessionId).toMatch(/^mock-l-\d+$/);
    expect(got).toHaveLength(0); // delivered on a later macrotask
    await waitFor(() => expect(got).toHaveLength(2));
    expect(got[0]).toEqual({ kind: "status", seq: 1, status: { state: "live" } });
    const ev = got[1];
    if (ev.kind !== "lines") throw new Error("expected lines");
    expect(ev.seq).toBe(2);
    expect(ev.lines).toEqual(MOCK_LOG_LINES.slice(-5));
    expect(ev.bytes).toBe(ev.lines.reduce((n, l) => n + (l.ts?.length ?? 0) + l.text.length, 0));
    await new Promise((r) => setTimeout(r, 20));
    expect(got).toHaveLength(2);
    expect(fake.log).toEqual([]);
  });

  it("non-follow ends with eof; all lines when tailLines is null; stop cancels pending delivery", async () => {
    const got: LogEvent[] = [];
    await startLogs({ ...ARGS, follow: false, tailLines: null }, (e) => got.push(e));
    await waitFor(() => expect(got).toHaveLength(3));
    const ev = got[1];
    if (ev.kind !== "lines") throw new Error("expected lines");
    expect(ev.lines).toHaveLength(MOCK_LOG_LINES.length);
    expect(got[2]).toEqual({ kind: "status", seq: 3, status: { state: "ended", reason: "eof" } });

    const none: LogEvent[] = [];
    const a = await startLogs(ARGS, (e) => none.push(e));
    const b = await startLogs(ARGS, () => undefined);
    expect(b.sessionId).not.toBe(a.sessionId);
    await a.stop();
    await a.stop();
    await new Promise((r) => setTimeout(r, 20));
    expect(none).toHaveLength(0);
    await b.stop();
  });
});

describe("Tauri mode", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("podContainers calls the command and returns its data", async () => {
    const pc = await podContainers("prod-eu-west", "checkout", "api-1");
    expect(fake.log).toEqual(["containers:prod-eu-west:checkout:api-1"]);
    expect(pc.defaultContainer).toBe("api");
  });

  it("invokes logsStart with the request and ONE channel; forwards every message in order", async () => {
    const got: LogEvent[] = [];
    const pending = startLogs(ARGS, (e) => got.push(e));
    await flush();
    expect(fake.channels).toHaveLength(1);
    expect(fake.startArgs).toHaveLength(1);
    const { request, channel } = fake.startArgs[0] as { request: unknown; channel: FakeChannel };
    expect(channel).toBe(fake.channels[0]);
    expect(request).toEqual({
      clusterId: "prod-eu-west",
      namespace: "checkout",
      pod: "checkout-api-6b8d7f5c9-q8f2j",
      container: "api",
      previous: false,
      follow: true,
      tailLines: 500,
      sinceSeconds: null,
    });
    // Messages may arrive before the command resolves: delivered at once,
    // acks deferred until the id is known, then summed.
    channel.onmessage({ kind: "status", seq: 1, status: { state: "live" } });
    channel.onmessage(lines(2, ["a", "bb"], 3));
    channel.onmessage(lines(3, ["ccc"], 3));
    expect(got.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(fake.log.filter((l) => l.startsWith("ack"))).toEqual([]);

    fake.settle?.({ status: "ok", data: { sessionId: "l-7" } });
    const s = await pending;
    expect(s.sessionId).toBe("l-7");
    await flush();
    expect(fake.log.filter((l) => l.startsWith("ack"))).toEqual(["ack:l-7:6"]);

    channel.onmessage(lines(4, ["dddd"], 4));
    await flush();
    expect(got.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(fake.log.filter((l) => l.startsWith("ack"))).toEqual(["ack:l-7:6", "ack:l-7:4"]);
  });

  it("acks happen after onEvent returns and ack failures are swallowed", async () => {
    const order: string[] = [];
    const pending = startLogs(ARGS, (e) => order.push(`event:${e.seq}`));
    await flush();
    fake.settle?.({ status: "ok", data: { sessionId: "l-1" } });
    await pending;
    fake.ackFails = true;
    const channel = fake.channels[0];
    channel.onmessage(lines(1, ["x"], 1));
    await flush();
    expect(order).toEqual(["event:1"]);
    expect(fake.log).toContain("ack:l-1:1");
  });

  it("stop is idempotent: delivery stops at once, logsStop called once, never rejects", async () => {
    const got: LogEvent[] = [];
    const pending = startLogs(ARGS, (e) => got.push(e));
    await flush();
    fake.settle?.({ status: "ok", data: { sessionId: "l-3" } });
    const s = await pending;
    await s.stop();
    await s.stop();
    fake.channels[0].onmessage(lines(1, ["late"], 4));
    await flush();
    expect(got).toEqual([]);
    expect(fake.log.filter((l) => l.startsWith("stop"))).toEqual(["stop:l-3"]);
    expect(fake.log.filter((l) => l.startsWith("ack"))).toEqual([]);
  });

  it("a synchronous failure rejects with the typed IpcError and delivers nothing after", async () => {
    const got: LogEvent[] = [];
    const pending = startLogs(ARGS, (e) => got.push(e));
    await flush();
    const err = { kind: "invalid", message: "log session cap reached for cluster prod-eu-west (max 8)" };
    fake.settle?.({ status: "error", error: err });
    await expect(pending).rejects.toEqual(err);
    fake.channels[0].onmessage({ kind: "status", seq: 1, status: { state: "live" } });
    expect(got).toEqual([]);
  });
});
