/**
 * CS-24 24-2 [red] — api wrappers for the config-data commands (OQ-24-24):
 * Tauri path delegates to `commands.*` and rejects IpcError as-is; browser mock
 * without the demo flag rejects `invalid`; with `VITE_K8X_DEMO=1` serves demo
 * data where Secret values exist ONLY via secretReveal (fake marker).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "./api";
import { commands } from "./bindings";
import { cmTarget, secretTarget } from "./configData/configData.fixtures";

type W = { __TAURI_INTERNALS__?: unknown };
afterEach(() => {
  delete (window as unknown as W).__TAURI_INTERNALS__;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Tauri path", () => {
  const ok = <T,>(data: T) => ({ status: "ok" as const, data });
  it("delegates all four commands and passes arguments through", async () => {
    (window as unknown as W).__TAURI_INTERNALS__ = {};
    const cm = vi.spyOn(commands, "resourceConfigmapData").mockResolvedValue(ok({ entries: [], binary: [], truncated: false }));
    const sk = vi.spyOn(commands, "resourceSecretKeys").mockResolvedValue(ok({ keys: [], secretType: "Opaque", truncated: false }));
    const pr = vi.spyOn(commands, "resourcePodConfigRefs").mockResolvedValue(ok({ env: [], envFrom: [], volumes: [], truncated: false }));
    const rv = vi.spyOn(commands, "secretReveal").mockResolvedValue(ok({ type: "text", value: "v", byteLen: 1 }));
    await api.resourceConfigmapData("c", "demo", "app-config");
    await api.resourceSecretKeys("c", "demo", "db-creds");
    await api.resourcePodConfigRefs("c", "demo", "p");
    expect(await api.secretReveal("c", secretTarget, "k")).toEqual({ type: "text", value: "v", byteLen: 1 });
    expect(cm).toHaveBeenCalledWith("c", "demo", "app-config");
    expect(sk).toHaveBeenCalledWith("c", "demo", "db-creds");
    expect(pr).toHaveBeenCalledWith("c", "demo", "p");
    expect(rv).toHaveBeenCalledWith("c", secretTarget, "k");
  });

  it("an IpcError result rejects with that error unchanged", async () => {
    (window as unknown as W).__TAURI_INTERNALS__ = {};
    const err = { kind: "k8s", code: 403, reason: "Forbidden", hint: "h" } as const;
    vi.spyOn(commands, "secretReveal").mockResolvedValue({ status: "error", error: err });
    await expect(api.secretReveal("c", secretTarget, "k")).rejects.toEqual(err);
  });
});

describe("browser mock", () => {
  it("without the demo flag all four reject {kind:'invalid'}", async () => {
    for (const p of [
      api.resourceConfigmapData("c", "demo", "x"),
      api.resourceSecretKeys("c", "demo", "x"),
      api.resourcePodConfigRefs("c", "demo", "x"),
      api.secretReveal("c", secretTarget, "k"),
    ]) {
      await expect(p).rejects.toMatchObject({ kind: "invalid" });
    }
  });

  it("demo flag: ConfigMap data, Secret keys WITHOUT values, reveal returns the fake marker", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    const cm = await api.resourceConfigmapData("c", cmTarget.namespace ?? "demo", cmTarget.name);
    expect(Array.isArray(cm.entries)).toBe(true);
    const keys = await api.resourceSecretKeys("c", secretTarget.namespace ?? "demo", secretTarget.name);
    expect(keys.keys.length).toBeGreaterThan(0);
    expect(JSON.stringify(keys)).not.toContain("K8X-FAKE-MARKER");
    const first = keys.keys[0];
    const rv = await api.secretReveal("c", secretTarget, first?.key ?? "k");
    expect(rv.type).toBe("text");
    expect(JSON.stringify(rv)).toContain("K8X-FAKE-MARKER");
    const refs = await api.resourcePodConfigRefs("c", "demo", "p");
    expect(Array.isArray(refs.env)).toBe(true);
    expect(Array.isArray(refs.envFrom)).toBe(true);
    expect(Array.isArray(refs.volumes)).toBe(true);
  });
});
