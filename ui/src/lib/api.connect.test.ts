/**
 * CS-18b acceptance tests — `connect(context, onProgress)` / `cancelConnect`
 * adapter (openspec/changes/cs-18b-auth-wait/design.md §UI adapter).
 *
 * Tauri mode is simulated: `window.__TAURI_INTERNALS__` is set and the
 * generated `./bindings` module is replaced by a recording fake — no real
 * backend, no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectProgress } from "./api";

type Listener = (event: { payload: ConnectProgress }) => void;

const fake = vi.hoisted(() => ({
  log: [] as string[],
  listeners: [] as Array<(event: { payload: unknown }) => void>,
  unlistened: 0,
  settle: null as null | ((r: unknown) => void),
  cancelResult: { status: "ok", data: null } as unknown,
}));

vi.mock("./bindings", () => ({
  commands: {
    clusterConnect: (context: string | null) => {
      fake.log.push(`invoke:connect:${String(context)}`);
      return new Promise((resolve) => {
        fake.settle = resolve;
      });
    },
    clusterConnectCancel: async (context: string | null) => {
      fake.log.push(`invoke:cancel:${String(context)}`);
      if (fake.cancelResult instanceof Error) throw fake.cancelResult;
      return fake.cancelResult;
    },
  },
  events: {
    clusterConnectProgress: {
      listen: async (cb: Listener) => {
        fake.log.push("listen");
        fake.listeners.push(cb as (event: { payload: unknown }) => void);
        return () => {
          fake.unlistened += 1;
          fake.listeners = fake.listeners.filter((l) => l !== cb);
        };
      },
    },
    watchBatch: { listen: async () => () => undefined },
  },
}));

import { cancelConnect, connect } from "./api";

const DTO = { id: "eks-prod", contextName: "eks-prod", defaultNamespace: "default" };

function emitProgress(payload: ConnectProgress) {
  for (const l of [...fake.listeners]) l({ payload });
}

async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

function setTauri(on: boolean) {
  if (on) {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  } else {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  }
}

beforeEach(() => {
  fake.log.length = 0;
  fake.listeners = [];
  fake.unlistened = 0;
  fake.settle = null;
  fake.cancelResult = { status: "ok", data: null };
});
afterEach(() => setTauri(false));

describe("connect — Tauri mode (CS-18b)", () => {
  beforeEach(() => setTauri(true));

  it("listens for progress BEFORE invoking and forwards only this context's payloads", async () => {
    const seen: ConnectProgress[] = [];
    const pending = connect("eks-prod", (p) => seen.push(p));
    await flush();
    expect(fake.log).toEqual(["listen", "invoke:connect:eks-prod"]);

    emitProgress({ context: "eks-prod", phase: "awaitingCredentials", timeoutSecs: 120 });
    emitProgress({ context: "other-ctx", phase: "awaitingCredentials", timeoutSecs: 120 });
    emitProgress({ context: null, phase: "awaitingCredentials", timeoutSecs: 120 });
    expect(seen).toEqual([{ context: "eks-prod", phase: "awaitingCredentials", timeoutSecs: 120 }]);

    fake.settle?.({ status: "ok", data: DTO });
    await expect(pending).resolves.toEqual(DTO);
    expect(fake.unlistened).toBe(1);
  });

  it("current-context connect matches progress with context null", async () => {
    const seen: ConnectProgress[] = [];
    const pending = connect(undefined, (p) => seen.push(p));
    await flush();
    expect(fake.log).toEqual(["listen", "invoke:connect:null"]);
    emitProgress({ context: "eks-prod", phase: "awaitingCredentials", timeoutSecs: 120 });
    emitProgress({ context: null, phase: "awaitingCredentials", timeoutSecs: 90 });
    expect(seen).toEqual([{ context: null, phase: "awaitingCredentials", timeoutSecs: 90 }]);
    fake.settle?.({ status: "ok", data: DTO });
    await pending;
  });

  it("rethrows the typed cancelled error and unlistens", async () => {
    const pending = connect("eks-prod", () => undefined);
    await flush();
    const err = { kind: "cancelled", message: "connect to `eks-prod` was cancelled" };
    fake.settle?.({ status: "error", error: err });
    await expect(pending).rejects.toEqual(err);
    expect(fake.unlistened).toBe(1);
    emitProgress({ context: "eks-prod", phase: "awaitingCredentials", timeoutSecs: 120 });
  });

  it("cancelConnect invokes the cancel command and never rejects", async () => {
    await expect(cancelConnect("eks-prod")).resolves.toBeUndefined();
    await expect(cancelConnect()).resolves.toBeUndefined();
    expect(fake.log).toEqual(["invoke:cancel:eks-prod", "invoke:cancel:null"]);

    fake.cancelResult = { status: "error", error: { kind: "invalid", message: "`context` is too long" } };
    await expect(cancelConnect("x")).resolves.toBeUndefined();
    fake.cancelResult = new Error("window closing");
    await expect(cancelConnect("y")).resolves.toBeUndefined();
  });
});

describe("connect / cancelConnect — mock mode (CS-18b)", () => {
  it("connect never reports progress; cancelConnect resolves without a backend", async () => {
    const seen: ConnectProgress[] = [];
    const dto = await connect("prod-eu-west", (p) => seen.push(p));
    expect(dto.id).toBe("prod-eu-west");
    expect(seen).toEqual([]);
    await expect(cancelConnect("prod-eu-west")).resolves.toBeUndefined();
    expect(fake.log).toEqual([]);
  });
});
