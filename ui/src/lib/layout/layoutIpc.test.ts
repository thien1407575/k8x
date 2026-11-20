/**
 * CS-31 (31-3 wiring pass) acceptance — `layoutIpc.ts`, the ONLY UI module that
 * calls the `layout_*` commands and listens to the seed event (design.md §5;
 * security-design conditions LOW-4 and "layoutIpc.ts is the only module").
 * Planner-owned — READ-ONLY for implementers (escalate after 2 CI failures).
 *
 * Pinned (tasks.md OQ-20): `onLayoutSeed(handler)` is an additive export — it
 * calls `listen("k8x://layout-seed", …)` from `@tauri-apps/api/event` once,
 * forwards NO payload to `handler`, and resolves the unlisten function. Fixture
 * mode (no `window.__TAURI_INTERNALS__`): no IPC at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ipcSource from "./layoutIpc.ts?raw";
import {
  layoutGet,
  layoutPopOut,
  layoutRedock,
  layoutReload,
  layoutReset,
  layoutSave,
  layoutTakeSeed,
  onLayoutSeed,
} from "./layoutIpc";

const fake = vi.hoisted(() => ({
  calls: [] as Array<[string, unknown[]]>,
  results: {} as Record<string, unknown>,
  listens: [] as Array<{ name: string; cb: (event: unknown) => void }>,
  unlistened: 0,
}));

vi.mock("../bindings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../bindings")>();
  const rec =
    (name: string) =>
    async (...args: unknown[]) => {
      fake.calls.push([name, args]);
      return fake.results[name];
    };
  return {
    ...actual,
    commands: {
      ...actual.commands,
      layoutGet: rec("layoutGet"),
      layoutSave: rec("layoutSave"),
      layoutReload: rec("layoutReload"),
      layoutReset: rec("layoutReset"),
      layoutPopOut: rec("layoutPopOut"),
      layoutRedock: rec("layoutRedock"),
      layoutTakeSeed: rec("layoutTakeSeed"),
    },
  };
});

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, cb: (event: unknown) => void) => {
    fake.listens.push({ name, cb });
    return () => {
      fake.unlistened += 1;
    };
  },
}));

const VIEW = { role: "primary", status: "ok", layout: null, dropped: 0, generation: 3 } as const;
const SEED = { kind: "yaml", namespace: "checkout", target: "pod/api-1" };
const tauri = (on: boolean) => {
  const w = window as unknown as Record<string, unknown>;
  if (on) w.__TAURI_INTERNALS__ = {};
  else delete w.__TAURI_INTERNALS__;
};

beforeEach(() => {
  fake.calls.length = 0;
  fake.results = {};
  fake.listens.length = 0;
  fake.unlistened = 0;
});
afterEach(() => tauri(false));

describe("layoutIpc - tauri mode", () => {
  beforeEach(() => tauri(true));

  it("unwraps ok results of get / reload / reset / save / take-seed", async () => {
    fake.results = {
      layoutGet: { status: "ok", data: VIEW },
      layoutReload: { status: "ok", data: { ...VIEW, generation: 4 } },
      layoutReset: { status: "ok", data: { ...VIEW, generation: 5 } },
      layoutSave: { status: "ok", data: { saved: true, reason: null } },
      layoutTakeSeed: { status: "ok", data: SEED },
    };
    expect(await layoutGet()).toEqual(VIEW);
    expect((await layoutReload()).generation).toBe(4);
    expect((await layoutReset()).generation).toBe(5);
    const layout = { bottomVisible: true, rightVisible: false, split: null, tabs: [] };
    expect(await layoutSave(layout)).toEqual({ saved: true, reason: null });
    expect(fake.calls.find(([n]) => n === "layoutSave")?.[1]).toEqual([layout]);
    expect(await layoutTakeSeed()).toEqual(SEED);
    fake.results.layoutTakeSeed = { status: "ok", data: null };
    expect(await layoutTakeSeed()).toBeNull();
  });

  it("rethrows an IpcError as-is (never wraps or re-words it)", async () => {
    const error = { kind: "invalid", message: "Window limit reached (16). Close a window to open another." };
    fake.results = { layoutGet: { status: "error", error }, layoutPopOut: { status: "error", error } };
    await expect(layoutGet()).rejects.toEqual(error);
    await expect(layoutPopOut(SEED)).rejects.toEqual(error);
  });

  it("pop-out / re-dock send ONLY kind, namespace, target - no cluster, label or id (T6)", async () => {
    fake.results = { layoutPopOut: { status: "ok", data: null }, layoutRedock: { status: "ok", data: null } };
    const dirty = { ...SEED, clusterId: "prod-eu", cluster: "prod-eu", label: "cw-2", id: "a-7", sessionId: "s-1" };
    await layoutPopOut(dirty);
    await layoutRedock(dirty);
    expect(fake.calls.find(([n]) => n === "layoutPopOut")?.[1]).toEqual([SEED]);
    expect(fake.calls.find(([n]) => n === "layoutRedock")?.[1]).toEqual([SEED]);
  });

  it("onLayoutSeed listens once to k8x://layout-seed, forwards no payload, and resolves the unlisten function", async () => {
    const handler = vi.fn();
    const unlisten = await onLayoutSeed(handler);
    expect(fake.listens.map((l) => l.name)).toEqual(["k8x://layout-seed"]);
    fake.listens[0].cb({ event: "k8x://layout-seed", id: 1, payload: { kind: "yaml", target: "secret" } });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]).toEqual([]);
    unlisten();
    expect(fake.unlistened).toBe(1);
  });
});

describe("layoutIpc - fixture mode (no Tauri)", () => {
  it("never reaches IPC or the event bus and answers like an unbound primary window", async () => {
    expect(await layoutGet()).toEqual({ role: "primary", status: "ok", layout: null, dropped: 0, generation: 0 });
    expect(await layoutReload()).toMatchObject({ role: "primary", layout: null });
    expect(await layoutReset()).toMatchObject({ role: "primary", layout: null });
    expect(await layoutSave({ bottomVisible: true, rightVisible: true, split: null, tabs: [] })).toEqual({
      saved: false,
      reason: "unbound",
    });
    await expect(layoutPopOut(SEED)).resolves.toBeUndefined();
    await expect(layoutRedock(SEED)).resolves.toBeUndefined();
    expect(await layoutTakeSeed()).toBeNull();
    const unlisten = await onLayoutSeed(() => undefined);
    expect(typeof unlisten).toBe("function");
    unlisten();
    expect(fake.calls).toEqual([]);
    expect(fake.listens).toEqual([]);
  });
});

describe("layoutIpc - single boundary (source lint)", () => {
  it("wraps all seven commands, listens to the one event name and never emits", () => {
    for (const name of ["layoutGet", "layoutSave", "layoutReload", "layoutReset", "layoutPopOut", "layoutRedock", "layoutTakeSeed"]) {
      expect(ipcSource, name).toContain(`commands.${name}`);
    }
    expect(ipcSource.match(/k8x:\/\/layout-seed/g)).toHaveLength(1);
    expect(ipcSource).not.toMatch(/\bemit(To)?\s*\(/);
  });

  it("no other production module calls a layout command", () => {
    const sources = import.meta.glob(
      ["../../**/*.{ts,tsx}", "!../../**/*.test.{ts,tsx}", "!../../testing/**", "!../../lib/bindings.ts", "!../../lib/layout/layoutIpc.ts"],
      { query: "?raw", import: "default", eager: true },
    ) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    const offenders = Object.entries(sources)
      .filter(([, code]) => /commands\.layout[A-Z]|["'`]layout_(get|save|reload|reset|pop_out|redock|take_seed)["'`]|k8x:\/\/layout-seed/.test(code))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });
});
