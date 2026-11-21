/**
 * CS-33 33-2b — `helm*` adapters in fixture mode
 * (openspec/changes/cs-33-helm-topology/design.md §1.4).
 */
import { describe, expect, it } from "vitest";
import {
  MOCK_HELM_HINT,
  helmMutationExecute,
  helmMutationPrepare,
  helmReleaseHistory,
  helmReleaseManifest,
  helmReleaseValues,
  helmReleasesList,
} from "./api";

const release = { namespace: "shop", name: "web" };

describe("api.helm reads — fixture mode", () => {
  it("lists no releases", async () => {
    expect(await helmReleasesList("kind-k8x-test", null)).toEqual({ state: "available", releases: [] });
    expect(await helmReleasesList("kind-k8x-test", "shop")).toEqual({ state: "available", releases: [] });
  });

  it("returns an empty history", async () => {
    expect(await helmReleaseHistory("c", release)).toEqual({ state: "available", revisions: [] });
  });

  it("returns an empty masked values document", async () => {
    expect(await helmReleaseValues("c", release, null, false)).toEqual({
      state: "available",
      detail: "structure",
      values: "{}",
    });
  });

  it("returns an empty manifest", async () => {
    expect(await helmReleaseManifest("c", release, 2)).toEqual({
      state: "available",
      manifest: { text: "", docs: 0, maskedDocs: 0, unparsedDocs: 0 },
    });
  });
});

describe("api.helm mutations — fixture mode", () => {
  it("never issues a confirm id", async () => {
    const out = await helmMutationPrepare("c", { action: "uninstall", release, revision: null });
    expect(out).toEqual({ state: "unavailable", reason: "notInstalled", hint: MOCK_HELM_HINT });
    expect("plan" in out).toBe(false);
  });

  it("never runs anything", async () => {
    const out = await helmMutationExecute("c", "h-1", "web");
    expect(out.state).toBe("failed");
  });
});
