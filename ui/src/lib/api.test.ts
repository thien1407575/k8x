/**
 * CS-05 acceptance test — api adapter in mock/fixture mode
 * (openspec/changes/cs-05-ipc-ui-pods/design.md §Acceptance tests).
 *
 * Vitest runs in jsdom without Tauri internals → the adapter must serve
 * fixtures whose shape matches the Rust wire types exactly (camelCase).
 */
import { describe, expect, it } from "vitest";
import { connect, disconnect, isTauri, listContexts, listPods } from "./api";

describe("api — fixture (mock) mode", () => {
  it("detects a non-Tauri environment", () => {
    expect(isTauri()).toBe(false);
  });

  it("listContexts returns fixture contexts with one marked current", async () => {
    const contexts = await listContexts();
    expect(contexts.length).toBeGreaterThan(0);
    expect(contexts.some((c) => c.current)).toBe(true);
    for (const c of contexts) {
      expect(typeof c.name).toBe("string");
      expect(typeof c.cluster).toBe("string");
    }
  });

  it("listPods returns PodRow fixtures in the camelCase wire shape", async () => {
    const rows = await listPods("kind-k8x-test");
    expect(rows).toHaveLength(10);
    const keys = Object.keys(rows[0]).sort();
    expect(keys).toEqual(
      ["ageSecs", "ip", "name", "namespace", "node", "ready", "restarts", "status"].sort(),
    );
    expect(rows[0]).not.toHaveProperty("age_secs");
    const statuses = rows.map((r) => r.status);
    expect(statuses).toContain("Running");
    expect(statuses).toContain("CrashLoopBackOff");
  });

  it("connect resolves a ClusterDto for a fixture context", async () => {
    const dto = await connect("prod-eu-west");
    expect(dto).toMatchObject({
      id: "prod-eu-west",
      contextName: "prod-eu-west",
      defaultNamespace: "checkout",
    });
  });

  it("connect without a context picks the current one", async () => {
    const dto = await connect();
    expect(dto).toMatchObject({ id: "kind-k8x-test", contextName: "kind-k8x-test" });
  });

  it("disconnect resolves in mock mode", async () => {
    await expect(disconnect("kind-k8x-test")).resolves.toBeUndefined();
  });
});
