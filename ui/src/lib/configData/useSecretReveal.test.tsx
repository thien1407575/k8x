/**
 * CS-24 24-2 [red] — `useSecretReveal` (design.md "24-2 (Zone C)"; feature B10,
 * B28; OQ-24-19..): one reveal per key, per-key 30 s re-mask, generation guard
 * that drops a response resolving after ANY mask event.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { REVEAL_TTL_MS, useSecretReveal } from "./useSecretReveal";
import type { RevealSecret } from "./types";
import { MARKER, MARKER2, deferred, otherSecretTarget, secretTarget, textReveal } from "./configData.fixtures";
import type { ResourceRef, SecretReveal } from "../bindings";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Hook = { current: ReturnType<typeof useSecretReveal> };
const statusOf = (r: Hook, key: string) => r.current.state[key]?.status ?? "masked";
const valueOf = (r: Hook, key: string) => r.current.state[key]?.value;

function setup(revealSecret: RevealSecret, target: ResourceRef = secretTarget) {
  const h = renderHook(({ t }: { t: ResourceRef }) => useSecretReveal(t, { clusterId: "prod", revealSecret }), {
    initialProps: { t: target },
  });
  return {
    get current() {
      return h.result.current;
    },
    rerender: h.rerender,
    unmount: h.unmount,
  };
}

describe("useSecretReveal - basics", () => {
  it("is masked with no value before any reveal; 30 s constant", () => {
    const rs = vi.fn<RevealSecret>(async () => textReveal());
    const r = setup(rs);
    expect(statusOf(r, "k")).toBe("masked");
    expect(valueOf(r, "k")).toBeUndefined();
    expect(rs).not.toHaveBeenCalled();
    expect(REVEAL_TTL_MS).toBe(30_000);
  });

  it("reveal(key) calls revealSecret(clusterId, target, key) once and stores the text", async () => {
    const rs = vi.fn<RevealSecret>(async () => textReveal());
    const r = setup(rs);
    await act(async () => {
      await r.current.reveal("k");
    });
    expect(rs).toHaveBeenCalledTimes(1);
    expect(rs).toHaveBeenCalledWith("prod", secretTarget, "k");
    expect(statusOf(r, "k")).toBe("revealed");
    expect(valueOf(r, "k")).toBe(MARKER);
  });

  it("is `revealing` while in flight", async () => {
    const d = deferred<SecretReveal>();
    const r = setup(() => d.promise);
    act(() => {
      void r.current.reveal("k");
    });
    expect(statusOf(r, "k")).toBe("revealing");
    expect(valueOf(r, "k")).toBeUndefined();
    await act(async () => d.resolve(textReveal()));
    expect(statusOf(r, "k")).toBe("revealed");
  });

  it("a rejected reveal => status error, no value; another key can still reveal", async () => {
    const rs = vi.fn<RevealSecret>(async (_c, _t, key) => {
      if (key === "bad") throw { kind: "k8s", code: 403, reason: "Forbidden", hint: "x" };
      return textReveal();
    });
    const r = setup(rs);
    await act(async () => {
      await r.current.reveal("bad");
      await r.current.reveal("good");
    });
    expect(statusOf(r, "bad")).toBe("error");
    expect(valueOf(r, "bad")).toBeUndefined();
    expect(statusOf(r, "good")).toBe("revealed");
  });

  it.each<[string, SecretReveal]>([
    ["binary", { type: "binary", byteLen: 512 }],
    ["tooLarge", { type: "tooLarge", byteLen: 512 }],
  ])("%s outcome is never `revealed` and carries no value", async (_n, out) => {
    const r = setup(async () => out);
    await act(async () => {
      await r.current.reveal("k");
    });
    expect(statusOf(r, "k")).not.toBe("revealed");
    expect(valueOf(r, "k")).toBeUndefined();
  });

  it("mask(key) masks one key; maskAll() masks all", async () => {
    const r = setup(async (_c, _t, key) => textReveal(`${MARKER}-${key}`));
    await act(async () => {
      await r.current.reveal("a");
      await r.current.reveal("b");
    });
    act(() => r.current.mask("a"));
    expect(statusOf(r, "a")).toBe("masked");
    expect(valueOf(r, "a")).toBeUndefined();
    expect(statusOf(r, "b")).toBe("revealed");
    act(() => r.current.maskAll());
    expect(statusOf(r, "b")).toBe("masked");
    expect(valueOf(r, "b")).toBeUndefined();
  });

  it("a reveal AFTER a mask event works (generation only guards older responses)", async () => {
    const r = setup(async () => textReveal());
    act(() => r.current.maskAll());
    await act(async () => {
      await r.current.reveal("k");
    });
    expect(valueOf(r, "k")).toBe(MARKER);
  });
});

describe("useSecretReveal - re-mask events (B10)", () => {
  it("re-masks 30 000 ms after the reveal (not 29 999)", async () => {
    const r = setup(async () => textReveal());
    await act(async () => {
      await r.current.reveal("k");
    });
    act(() => {
      vi.advanceTimersByTime(29_999);
    });
    expect(statusOf(r, "k")).toBe("revealed");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(statusOf(r, "k")).toBe("masked");
    expect(valueOf(r, "k")).toBeUndefined();
  });

  it("each key has its own 30 s timer", async () => {
    const r = setup(async (_c, _t, key) => textReveal(key === "a" ? MARKER : MARKER2));
    await act(async () => {
      await r.current.reveal("a");
    });
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    await act(async () => {
      await r.current.reveal("b");
    });
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(statusOf(r, "a")).toBe("masked");
    expect(statusOf(r, "b")).toBe("revealed");
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(statusOf(r, "b")).toBe("masked");
  });

  it("a target change re-masks every key at once", async () => {
    const r = setup(async () => textReveal());
    await act(async () => {
      await r.current.reveal("k");
    });
    r.rerender({ t: otherSecretTarget });
    expect(statusOf(r, "k")).toBe("masked");
    expect(valueOf(r, "k")).toBeUndefined();
  });

  it("unmount clears the timers: no state update or console error afterwards", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = setup(async () => textReveal());
    await act(async () => {
      await r.current.reveal("k");
    });
    r.unmount();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(err).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("useSecretReveal - stale response dropped (generation per key)", () => {
  type R = ReturnType<typeof setup>;
  const events: Array<[string, (r: R) => void]> = [
    ["maskAll", (r) => r.current.maskAll()],
    ["mask(key)", (r) => r.current.mask("k")],
    ["target change", (r) => r.rerender({ t: otherSecretTarget })],
    ["unmount", (r) => r.unmount()],
  ];
  it.each(events)("a response resolving after %s is discarded", async (name, fire) => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const d = deferred<SecretReveal>();
    const r = setup(() => d.promise);
    act(() => {
      void r.current.reveal("k");
    });
    expect(statusOf(r, "k")).toBe("revealing");
    act(() => fire(r));
    await act(async () => d.resolve(textReveal()));
    if (name !== "unmount") {
      expect(statusOf(r, "k")).toBe("masked");
      expect(valueOf(r, "k")).toBeUndefined();
      expect(JSON.stringify(r.current.state)).not.toContain(MARKER);
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(valueOf(r, "k")).toBeUndefined();
    }
    expect(err).not.toHaveBeenCalled();
  });

  it("a reveal started AFTER maskAll still lands; the older response does not", async () => {
    const first = deferred<SecretReveal>();
    const second = deferred<SecretReveal>();
    const queue = [first, second];
    const r = setup(() => {
      const next = queue.shift();
      if (next === undefined) throw new Error("unexpected extra reveal");
      return next.promise;
    });
    act(() => {
      void r.current.reveal("k");
    });
    act(() => r.current.maskAll());
    act(() => {
      void r.current.reveal("k");
    });
    await act(async () => first.resolve(textReveal(MARKER)));
    expect(valueOf(r, "k")).toBeUndefined();
    await act(async () => second.resolve(textReveal(MARKER2)));
    expect(valueOf(r, "k")).toBe(MARKER2);
  });
});
