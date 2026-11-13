/**
 * CS-10a acceptance — terminal IPC adapter (design.md §4 `ipc.ts`).
 * Planner-owned — READ-ONLY for implementers.
 *
 * Mock mode = no Tauri (vitest default). Tauri mode is simulated by setting
 * `window.__TAURI_INTERNALS__` and replacing `../bindings` and the `Channel`
 * class of `@tauri-apps/api/core` with recording fakes (same pattern as
 * `api.logs.test.ts`) — no backend, no process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeChannel = { onmessage: (m: unknown) => void };

const fake = vi.hoisted(() => ({
  log: [] as string[],
  channels: [] as Array<{ onmessage: (m: unknown) => void }>,
  openArgs: [] as unknown[][],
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

vi.mock("../bindings", () => ({
  commands: {
    terminalOpen: (...args: unknown[]) => {
      fake.log.push("invoke:terminalOpen");
      fake.openArgs.push(args);
      return new Promise((resolve) => {
        fake.settle = resolve;
      });
    },
    terminalWrite: async (sessionId: string, data: string) => {
      fake.log.push(`write:${sessionId}:${data}`);
      return { status: "ok", data: null };
    },
    terminalResize: async (sessionId: string, cols: number, rows: number) => {
      fake.log.push(`resize:${sessionId}:${cols}x${rows}`);
      return { status: "ok", data: null };
    },
    terminalAck: async (sessionId: string, bytes: number) => {
      fake.log.push(`ack:${sessionId}:${bytes}`);
      if (fake.ackFails) throw new Error("window closing");
      return { status: "ok", data: null };
    },
    terminalClose: async (sessionId: string) => {
      fake.log.push(`close:${sessionId}`);
      return { status: "ok", data: null };
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import { TERMINAL_NEEDS_DESKTOP, openTerminal, type OpenTerminalArgs, type TerminalEvent } from "./ipc";

const ARGS: OpenTerminalArgs = { contextName: "kind-k8x-test", namespace: "checkout", cols: 120, rows: 30 };

async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

beforeEach(() => {
  fake.log.length = 0;
  fake.channels.length = 0;
  fake.openArgs.length = 0;
  fake.settle = null;
  fake.ackFails = false;
});

describe("mock mode", () => {
  it("rejects with TERMINAL_NEEDS_DESKTOP and never calls IPC", async () => {
    await expect(openTerminal(ARGS, () => undefined)).rejects.toThrow(TERMINAL_NEEDS_DESKTOP);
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

  async function open(onEvent: (e: TerminalEvent) => void = () => undefined, args: OpenTerminalArgs = ARGS) {
    const p = openTerminal(args, onEvent);
    await flush();
    fake.settle?.({ status: "ok", data: { sessionId: "t-1", pin: { state: "applied" } } });
    return p;
  }

  it("sends ONLY contextName/namespace/cols/rows and one Channel", async () => {
    const s = await open();
    expect(s.sessionId).toBe("t-1");
    expect(s.pin).toEqual({ state: "applied" });
    expect(fake.channels).toHaveLength(1);
    expect(fake.openArgs).toHaveLength(1);
    const [request, channel] = fake.openArgs[0];
    expect(request).toEqual({ contextName: "kind-k8x-test", namespace: "checkout", cols: 120, rows: 30 });
    expect(Object.keys(request as object).sort()).toEqual(["cols", "contextName", "namespace", "rows"]);
    expect(channel).toBe(fake.channels[0]);

    await open(() => undefined, { ...ARGS, namespace: null });
    expect((fake.openArgs[1][0] as { namespace: unknown }).namespace).toBeNull();
  });

  it("delivers events that arrive before the invoke resolves, in order", async () => {
    const got: TerminalEvent[] = [];
    const p = openTerminal(ARGS, (e) => got.push(e));
    await flush();
    const ch = fake.channels[0] as FakeChannel;
    ch.onmessage({ type: "pin", seq: 1, status: { state: "applied" } });
    ch.onmessage({ type: "output", seq: 2, data: "PS> ", bytes: 4 });
    fake.settle?.({ status: "ok", data: { sessionId: "t-1", pin: { state: "applied" } } });
    await p;
    ch.onmessage({ type: "exit", seq: 3, code: 0 });
    expect(got.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(got[1]).toEqual({ type: "output", seq: 2, data: "PS> ", bytes: 4 });
    expect(got[2]).toEqual({ type: "exit", seq: 3, code: 0 });
  });

  it("normalizes a missing exit code to null", async () => {
    const got: TerminalEvent[] = [];
    await open((e) => got.push(e));
    (fake.channels[0] as FakeChannel).onmessage({ type: "exit", seq: 1 });
    expect(got).toEqual([{ type: "exit", seq: 1, code: null }]);
  });

  it("write / resize / ack / close call the commands with the session id", async () => {
    const s = await open();
    await s.write("kubectl get pods\r");
    await s.resize(100, 40);
    await s.ack(70000);
    await s.close();
    expect(fake.log.slice(1)).toEqual([
      "write:t-1:kubectl get pods\r",
      "resize:t-1:100x40",
      "ack:t-1:70000",
      "close:t-1",
    ]);
  });

  it("close is idempotent and stops event delivery", async () => {
    const got: TerminalEvent[] = [];
    const s = await open((e) => got.push(e));
    await s.close();
    await s.close();
    expect(fake.log.filter((l) => l.startsWith("close:"))).toEqual(["close:t-1"]);
    (fake.channels[0] as FakeChannel).onmessage({ type: "output", seq: 1, data: "late", bytes: 4 });
    expect(got).toEqual([]);
  });

  it("ack failures are swallowed", async () => {
    const s = await open();
    fake.ackFails = true;
    await expect(s.ack(10)).resolves.toBeUndefined();
  });

  it("a typed IpcError from terminal_open is rethrown verbatim and nothing is delivered", async () => {
    const got: TerminalEvent[] = [];
    const p = openTerminal(ARGS, (e) => got.push(e));
    await flush();
    const err = { kind: "invalid", message: "unknown context" };
    fake.settle?.({ status: "error", error: err });
    await expect(p).rejects.toEqual(err);
    (fake.channels[0] as FakeChannel).onmessage({ type: "output", seq: 1, data: "x", bytes: 1 });
    expect(got).toEqual([]);
  });
});
