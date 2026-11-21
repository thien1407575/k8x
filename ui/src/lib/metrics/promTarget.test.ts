/**
 * CS-32 slice 32-3 acceptance tests — session-only Prometheus target store
 * and manual target parsing (design.md §1/§6, tasks.md Q4). READ-ONLY.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTarget, getTarget, parseTargetInput, resetTargets, setTarget } from "./promTarget";

beforeEach(() => resetTargets());
afterEach(() => vi.restoreAllMocks());

describe("parseTargetInput — same grammar as Rust parse_target", () => {
  it("accepts namespace/service:port and trims the input", () => {
    expect(parseTargetInput("monitoring/prometheus-operated:9090")).toEqual({
      ok: true,
      spec: "monitoring/prometheus-operated:9090",
    });
    expect(parseTargetInput("  monitoring/prom:9090  ")).toEqual({ ok: true, spec: "monitoring/prom:9090" });
  });

  it("accepts a numeric port 1..=65535 and an IANA service name", () => {
    for (const port of ["1", "80", "65535", "web", "http-web", "a1"]) {
      expect(parseTargetInput(`monitoring/prom:${port}`)).toEqual({ ok: true, spec: `monitoring/prom:${port}` });
    }
  });

  it("rejects everything outside the grammar", () => {
    const bad = [
      "",
      "   ",
      "monitoring",
      "monitoring/prom",
      "monitoring/prom:",
      "/prom:9090",
      "monitoring/:9090",
      "Monitoring/prom:9090", // uppercase
      "monitoring/Prom:9090",
      "mon_itoring/prom:9090",
      "-mon/prom:9090",
      "monitoring/-prom:9090",
      "monitoring/prom-:9090",
      "monitoring/1prom:9090", // DNS-1035 service starts with a letter
      "monitoring/prom.x:9090", // dot not allowed in a service name
      "monitoring/prom:0",
      "monitoring/prom:65536",
      "monitoring/prom:099", // leading zero
      "monitoring/prom:-1",
      "monitoring/prom:1234567",
      "monitoring/prom:-web",
      "monitoring/prom:web-",
      "monitoring/prom:we--b",
      "monitoring/prom:123456789012345", // all digits but out of range
      "monitoring/prom:abcdefghijklmnop", // 16 chars
      "http://monitoring/prom:9090",
      "https:monitoring/prom:9090",
      "monitoring/prom:9090/proxy",
      "monitoring/prom:9090?x=1",
      "monitoring/prom:9090#f",
      "monitoring/../prom:9090",
      "user@monitoring/prom:9090",
      "monitoring/prom:9090 extra",
      "monitoring//prom:9090",
      "a/b/c:9090",
      "monitoring/prom:90\n90",
      "a".repeat(64) + "/prom:9090", // label > 63
      "monitoring/" + "a".repeat(64) + ":9090",
    ];
    for (const raw of bad) {
      const r = parseTargetInput(raw);
      expect(r.ok, `should reject ${JSON.stringify(raw)}`).toBe(false);
    }
  });

  it("the error is static, non-empty and never echoes the input", () => {
    const marker = "SECRET-MARKER-<b>x</b>";
    const r = parseTargetInput(`${marker}/prom:9090`);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.trim().length).toBeGreaterThan(0);
    expect(r.error).not.toContain("SECRET");
    expect(r.error).not.toContain("<b>");
    expect(r.error).toContain("namespace/service:port");
    const r2 = parseTargetInput("other-garbage");
    expect(r2.ok === false && r2.error).toBe(r.error);
  });
});

describe("target store", () => {
  it("is per cluster", () => {
    expect(getTarget("c1")).toBeNull();
    expect(setTarget("c1", "monitoring/prom:9090")).toBe(true);
    expect(getTarget("c1")).toBe("monitoring/prom:9090");
    expect(getTarget("c2")).toBeNull();
    expect(setTarget("c2", "obs/thanos:web")).toBe(true);
    expect(getTarget("c1")).toBe("monitoring/prom:9090");
    expect(getTarget("c2")).toBe("obs/thanos:web");
  });

  it("overwrite and clear", () => {
    setTarget("c1", "a/b:1");
    setTarget("c1", "x/y:2");
    expect(getTarget("c1")).toBe("x/y:2");
    clearTarget("c1");
    expect(getTarget("c1")).toBeNull();
    clearTarget("never-set"); // no throw
  });

  it("an invalid spec is ignored and does not replace the stored one", () => {
    setTarget("c1", "a/b:1");
    expect(setTarget("c1", "http://evil/x:1")).toBe(false);
    expect(setTarget("c1", "")).toBe(false);
    expect(getTarget("c1")).toBe("a/b:1");
    expect(setTarget("c3", "nope")).toBe(false);
    expect(getTarget("c3")).toBeNull();
  });

  it("resetTargets forgets every cluster", () => {
    setTarget("c1", "a/b:1");
    setTarget("c2", "a/b:2");
    resetTargets();
    expect(getTarget("c1")).toBeNull();
    expect(getTarget("c2")).toBeNull();
  });

  it("never touches web storage, never persists across module instances", async () => {
    // Runner-independent: replace both web storages with spy-only stubs (the
    // runner's own jsdom/node storage is never consulted) and assert no use.
    const makeStorage = () => ({
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
      key: vi.fn(() => null),
      length: 0,
    });
    const local = makeStorage();
    const session = makeStorage();
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);
    try {
      setTarget("c1", "monitoring/prom:9090");
      getTarget("c1");
      clearTarget("c1");
      setTarget("c1", "monitoring/prom:9090");
      parseTargetInput("monitoring/prom:9090");
      for (const s of [local, session]) {
        expect(s.getItem).not.toHaveBeenCalled();
        expect(s.setItem).not.toHaveBeenCalled();
        expect(s.removeItem).not.toHaveBeenCalled();
        expect(s.clear).not.toHaveBeenCalled();
        expect(s.key).not.toHaveBeenCalled();
      }
    } finally {
      vi.unstubAllGlobals();
    }

    vi.resetModules();
    const fresh = await import("./promTarget");
    expect(fresh.getTarget("c1")).toBeNull(); // a new "window session" starts empty
  });
});
