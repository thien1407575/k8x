/**
 * CS-33 33-2a — `manifestDocsDryRun` / `manifestDocsApply` adapters in fixture
 * mode (openspec/changes/cs-33-helm-topology/design.md §3).
 */
import { describe, expect, it } from "vitest";
import { manifestDocsApply, manifestDocsDryRun } from "./api";

describe("api.manifestDocsDryRun — fixture mode", () => {
  it("reports no documents and never a confirm id", async () => {
    const out = await manifestDocsDryRun({
      clusterId: "kind-k8x-test",
      text: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n",
      defaultNamespace: "default",
      force: false,
    });
    expect(out.documents).toEqual([]);
    expect(out.canApply).toBe(false);
    expect(out.confirmId).toBeNull();
    expect(out.force).toBe(false);
  });

  it("echoes the force flag", async () => {
    const out = await manifestDocsDryRun({
      clusterId: "c",
      text: "a: b",
      defaultNamespace: "default",
      force: true,
    });
    expect(out.force).toBe(true);
  });
});

describe("api.manifestDocsApply — fixture mode", () => {
  it("applies nothing", async () => {
    const out = await manifestDocsApply({ clusterId: "kind-k8x-test", confirmId: "b-1" });
    expect(out).toEqual({ documents: [], applied: 0, failed: 0 });
  });
});
