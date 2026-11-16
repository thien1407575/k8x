/**
 * CS-21-0/1 acceptance — build-time demo discovery flag (spec-owner ruling B,
 * 2026-11-16). `discoverResources()` mock branch serves `demoDiscovery()` ONLY
 * when `VITE_K8X_DEMO` is exactly "1"/"true"; the flag is read inside the
 * existing `isMockMode()` branch and never changes `isMockMode()` nor a real
 * Tauri build. Flag unset → `MOCK_DISCOVERY` is pinned by api.discovery.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands } from "./bindings";
import { discoverResources, isMockMode } from "./api";
import { MOCK_DISCOVERY } from "./discovery/fixtures";
import { demoDiscovery } from "./mock/demo";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("discoverResources — VITE_K8X_DEMO (ruling B)", () => {
  it("flag unset → MOCK_DISCOVERY verbatim", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "");
    expect(await discoverResources("kind-k8x-test")).toEqual(MOCK_DISCOVERY);
  });

  it.each(["1", "true"])("flag %j (mock mode) → the demo superset", async (v) => {
    vi.stubEnv("VITE_K8X_DEMO", v);
    const got = await discoverResources("kind-k8x-test");
    expect(got).toEqual(demoDiscovery());
    for (const r of MOCK_DISCOVERY.resources) expect(got.resources).toContainEqual(r);
    expect(got.resources.length).toBeGreaterThan(MOCK_DISCOVERY.resources.length);
  });

  it.each(["0", "false", "yes", "TRUE", " 1"])("flag %j is not an enable value → MOCK_DISCOVERY", async (v) => {
    vi.stubEnv("VITE_K8X_DEMO", v);
    expect(await discoverResources("kind-k8x-test")).toEqual(MOCK_DISCOVERY);
  });

  it("an unknown cluster still rejects notFound with the flag on, and the result is a deep copy", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    await expect(discoverResources("nope")).rejects.toMatchObject({ kind: "notFound" });
    const a = await discoverResources("kind-k8x-test");
    a.resources.pop();
    expect(await discoverResources("kind-k8x-test")).toEqual(demoDiscovery());
  });

  it("the flag never changes isMockMode()", () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    expect(isMockMode()).toBe(true); // jsdom: no Tauri
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    expect(isMockMode()).toBe(false); // real build stays real even with the flag
  });

  it("flag set but NOT mock mode (Tauri) → real IPC path, no demo", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const real = { ...MOCK_DISCOVERY, resources: MOCK_DISCOVERY.resources.slice(0, 1) };
    const spy = vi.spyOn(commands, "resourceDiscover").mockResolvedValue({ status: "ok", data: real });
    expect(await discoverResources("kind-k8x-test", true)).toEqual(real);
    expect(spy).toHaveBeenCalledWith("kind-k8x-test", true);
  });
});
