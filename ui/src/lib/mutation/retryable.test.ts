/**
 * CS-49 [red] — `isRetryableError` (openspec/changes/cs-49-dialogs-interactions/design.md §2.2).
 * The mutation dialog shows Retry only for errors where trying again can succeed.
 * Fails today: `./retryable` does not exist.
 */
import { describe, expect, it } from "vitest";
import { isRetryableError } from "./retryable";

describe("isRetryableError", () => {
  it.each([409, 429, 500, 502, 503, 504])("k8s %i is retryable", (code) => {
    expect(isRetryableError({ kind: "k8s", code, reason: "X", hint: "" })).toBe(true);
  });

  it.each([400, 401, 403, 404, 405, 422])("k8s %i is not retryable", (code) => {
    expect(isRetryableError({ kind: "k8s", code, reason: "X", hint: "" })).toBe(false);
  });

  it("desktop-only / validation errors are not retryable", () => {
    expect(isRetryableError({ kind: "invalid", message: "Changing cluster objects needs the k8x desktop app." })).toBe(false);
  });

  it.each([
    { kind: "auth", message: "token expired" },
    { kind: "config", path: "p", message: "m" },
    { kind: "notFound", message: "Cluster is not connected" },
    { kind: "cancelled", message: "c" },
    { kind: "safeCluster", contextName: "prd", reason: "write" },
  ])("kind $kind is not retryable", (err) => {
    expect(isRetryableError(err)).toBe(false);
  });

  it("unknown shapes are not retryable (fail closed)", () => {
    for (const v of [null, undefined, "boom", 42, {}, new Error("x")]) expect(isRetryableError(v)).toBe(false);
  });
});
