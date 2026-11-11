/**
 * CS-18a acceptance test — `serverVersion` adapter in mock/fixture mode
 * (openspec/changes/cs-18a-shell-foundation/design.md §UI adapter).
 */
import { describe, expect, it } from "vitest";
import { serverVersion } from "./api";
import { MOCK_SERVER_VERSIONS } from "./mock-data";

describe("api.serverVersion — fixture mode", () => {
  it("resolves the fixture version in the camelCase wire shape", async () => {
    const v = await serverVersion("prod-eu-west");
    expect(v).toEqual({ gitVersion: MOCK_SERVER_VERSIONS["prod-eu-west"] });
    expect(Object.keys(v)).toEqual(["gitVersion"]);
  });

  it("rejects an unknown cluster with a typed notFound error (never auto-connects)", async () => {
    await expect(serverVersion("no-such-cluster")).rejects.toMatchObject({ kind: "notFound" });
  });
});
