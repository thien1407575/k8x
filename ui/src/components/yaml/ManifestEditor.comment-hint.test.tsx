/**
 * CS-09b implementer test — the R1 comment-drop hint (design-review.md R1).
 * "Comments are not kept when you review." is shown as static muted text next
 * to Review, ONLY when the loaded view's `format === "yaml"` and the view is
 * editable. It is absent for JSON (mock mode), for read-only/masked views and
 * while the object is still loading. Implementer-owned (not an acceptance test).
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ManifestEditor } from "./ManifestEditor";
import type { ManifestView, ResourceRef } from "../../lib/manifest/manifest";

const REF: ResourceRef = { group: "", version: "v1", resource: "configmaps", namespace: "shop", name: "app-config" };
const HINT = "Comments are not kept when you review.";
const YAML_TEXT = "apiVersion: v1\nkind: ConfigMap\ndata:\n  mode: blue\n";

function view(overrides: Partial<ManifestView>): ManifestView {
  return { text: YAML_TEXT, format: "yaml", masked: false, editable: true, kind: "ConfigMap", apiVersion: "v1", ...overrides };
}

function mount(loadManifest: () => Promise<ManifestView>) {
  const dryRun = vi.fn(async () => {
    throw new Error("unexpected dry-run");
  });
  const apply = vi.fn(async () => {
    throw new Error("unexpected apply");
  });
  render(<ManifestEditor clusterId="kind" target={REF} loadManifest={loadManifest} dryRun={dryRun} apply={apply} />);
}

const hint = () => screen.queryByTestId("manifest-comment-hint");

describe("ManifestEditor comment-drop hint (CS-09b R1)", () => {
  it("shows the hint for an editable YAML view", async () => {
    mount(async () => view({}));
    await waitFor(() => expect((screen.getByTestId("manifest-text") as HTMLTextAreaElement).value).toBe(YAML_TEXT));
    expect(hint()).toBeTruthy();
    expect(hint()?.textContent).toBe(HINT);
  });

  it("hides the hint for a JSON view (mock mode stays JSON)", async () => {
    mount(async () => view({ format: "json" }));
    await waitFor(() => expect((screen.getByTestId("manifest-text") as HTMLTextAreaElement).value).toBe(YAML_TEXT));
    expect(hint()).toBeNull();
  });

  it("hides the hint for a read-only (masked) YAML view", async () => {
    mount(async () => view({ masked: true, editable: false }));
    await waitFor(() => expect(screen.getByTestId("manifest-readonly")).toBeTruthy());
    expect(hint()).toBeNull();
  });

  it("hides the hint while the object is loading", () => {
    mount(() => new Promise<ManifestView>(() => undefined));
    expect(screen.getByTestId("manifest-loading")).toBeTruthy();
    expect(hint()).toBeNull();
  });
});
