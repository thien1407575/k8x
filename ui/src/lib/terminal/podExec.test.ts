/**
 * CS-10b-2 acceptance — pod exec IPC adapter + pure helpers
 * (openspec/changes/cs-10b-pod-exec/design.md §4). Planner-owned —
 * READ-ONLY for implementers. Same fake pattern as `ipc.test.ts`.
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
    podExecOpen: (...args: unknown[]) => {
      fake.log.push("invoke:podExecOpen");
      fake.openArgs.push(args);
      return new Promise((resolve) => {
        fake.settle = resolve;
      });
    },
    podExecWrite: async (id: string, data: string) => {
      fake.log.push(`write:${id}:${data}`);
      return { status: "ok", data: null };
    },
    podExecResize: async (id: string, cols: number, rows: number) => {
      fake.log.push(`resize:${id}:${cols}x${rows}`);
      return { status: "ok", data: null };
    },
    podExecAck: async (id: string, bytes: number) => {
      fake.log.push(`ack:${id}:${bytes}`);
      if (fake.ackFails) throw new Error("window closing");
      return { status: "ok", data: null };
    },
    podExecClose: async (id: string) => {
      fake.log.push(`close:${id}`);
      return { status: "ok", data: null };
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import {
  DEFAULT_EXEC_SHELL,
  POD_EXEC_NEEDS_DESKTOP,
  execContainers,
  execExitMessage,
  openPodExec,
  toTerminalEvent,
  type OpenPodExecArgs,
  type PodExecUiEvent,
} from "./podExec";

const ARGS: OpenPodExecArgs = {
  clusterId: "kind-k8x-test",
  namespace: "shop",
  pod: "web-0",
  container: "app",
  shell: "sh",
  cols: 120,
  rows: 30,
};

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
  it("rejects with POD_EXEC_NEEDS_DESKTOP and never calls IPC", async () => {
    await expect(openPodExec(ARGS, () => undefined)).rejects.toThrow(POD_EXEC_NEEDS_DESKTOP);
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

  it("sends exactly the 7 request keys, one Channel, and delivers early events in order", async () => {
    const got: PodExecUiEvent[] = [];
    const p = openPodExec(ARGS, (e) => got.push(e));
    await flush();
    expect(fake.channels).toHaveLength(1);
    const [request, channel] = fake.openArgs[0];
    expect(request).toEqual(ARGS);
    expect(Object.keys(request as object).sort()).toEqual([
      "clusterId",
      "cols",
      "container",
      "namespace",
      "pod",
      "rows",
      "shell",
    ]);
    expect(channel).toBe(fake.channels[0]);
    const ch = fake.channels[0] as FakeChannel;
    ch.onmessage({ type: "output", seq: 1, data: "/ # ", bytes: 4 });
    fake.settle?.({ status: "ok", data: { sessionId: "x-1" } });
    const s = await p;
    expect(s.sessionId).toBe("x-1");
    ch.onmessage({ type: "exit", seq: 2, exit: { kind: "failed" } });
    expect(got).toEqual([
      { type: "output", seq: 1, data: "/ # ", bytes: 4 },
      { type: "exit", seq: 2, exit: { kind: "failed", reason: null } },
    ]);
  });

  it("write / resize / ack / close use the session id; close is idempotent and cuts delivery", async () => {
    const got: PodExecUiEvent[] = [];
    const p = openPodExec(ARGS, (e) => got.push(e));
    await flush();
    fake.settle?.({ status: "ok", data: { sessionId: "x-7" } });
    const s = await p;
    await s.write("ls\r");
    await s.resize(100, 40);
    fake.ackFails = true;
    await expect(s.ack(70000)).resolves.toBeUndefined();
    await s.close();
    await s.close();
    expect(fake.log.slice(1)).toEqual(["write:x-7:ls\r", "resize:x-7:100x40", "ack:x-7:70000", "close:x-7"]);
    (fake.channels[0] as FakeChannel).onmessage({ type: "output", seq: 1, data: "late", bytes: 4 });
    expect(got).toEqual([]);
  });

  it("a typed IpcError (e.g. RBAC 403) is rethrown verbatim and nothing is delivered", async () => {
    const got: PodExecUiEvent[] = [];
    const p = openPodExec(ARGS, (e) => got.push(e));
    await flush();
    const err = { kind: "k8s", code: 403, reason: "Forbidden", hint: "needs create on pods/exec" };
    fake.settle?.({ status: "error", error: err });
    await expect(p).rejects.toEqual(err);
    (fake.channels[0] as FakeChannel).onmessage({ type: "output", seq: 1, data: "x", bytes: 1 });
    expect(got).toEqual([]);
  });
});

describe("pure helpers", () => {
  it("default shell is /bin/sh", () => {
    expect(DEFAULT_EXEC_SHELL).toBe("sh");
  });

  it("toTerminalEvent maps onto the CS-10a reducer contract", () => {
    expect(toTerminalEvent({ type: "output", seq: 3, data: "a", bytes: 1 })).toEqual({
      type: "output",
      seq: 3,
      data: "a",
      bytes: 1,
    });
    expect(toTerminalEvent({ type: "exit", seq: 4, exit: { kind: "exited", code: 3 } })).toEqual({
      type: "exit",
      seq: 4,
      code: 3,
    });
    for (const exit of [{ kind: "shellNotFound" }, { kind: "connectionLost" }, { kind: "failed", reason: null }] as const) {
      expect(toTerminalEvent({ type: "exit", seq: 5, exit })).toEqual({ type: "exit", seq: 5, code: null });
    }
  });

  it("execExitMessage explains non-normal endings", () => {
    expect(execExitMessage({ kind: "exited", code: 0 }, "sh")).toBeNull();
    expect(execExitMessage({ kind: "exited", code: 3 }, "sh")).toBeNull();
    const nf = execExitMessage({ kind: "shellNotFound" }, "bash") ?? "";
    expect(nf).toContain("/bin/bash");
    expect(nf).toContain("/bin/sh");
    expect(execExitMessage({ kind: "connectionLost" }, "sh")).toMatch(/connection/i);
    expect(execExitMessage({ kind: "failed", reason: "InternalError" }, "sh")).toContain("InternalError");
    expect(execExitMessage({ kind: "failed", reason: null }, "sh")).toMatch(/unknown/i);
  });

  it("execContainers lists main containers only and picks the default", () => {
    const c = (name: string, kind: "main" | "init" | "ephemeral") => ({ name, kind, restartCount: 0 });
    expect(
      execContainers({
        containers: [c("app", "main"), c("sidecar", "main"), c("migrate", "init"), c("debug", "ephemeral")],
        defaultContainer: "sidecar",
      }),
    ).toEqual({ names: ["app", "sidecar"], defaultName: "sidecar", pick: true });
    expect(
      execContainers({ containers: [c("app", "main"), c("migrate", "init")], defaultContainer: "migrate" }),
    ).toEqual({ names: ["app"], defaultName: "app", pick: false });
    expect(execContainers({ containers: [c("migrate", "init")], defaultContainer: null })).toEqual({
      names: [],
      defaultName: null,
      pick: false,
    });
  });
});
