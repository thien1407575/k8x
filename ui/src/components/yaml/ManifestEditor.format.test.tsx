/**
 * CS-09b acceptance — the editor edits YAML: the toolbar format label follows
 * the backend's `format`, and while the object is still loading it already
 * says YAML (never JSON). Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ManifestEditor } from "./ManifestEditor";
import type { ManifestView, ResourceRef } from "../../lib/manifest/manifest";

const REF: ResourceRef = { group: "", version: "v1", resource: "configmaps", namespace: "shop", name: "app-config" };
const YAML_TEXT = "apiVersion: v1\nkind: ConfigMap\ndata:\n  mode: blue\n";
const VIEW: ManifestView = { text: YAML_TEXT, format: "yaml", masked: false, editable: true, kind: "ConfigMap", apiVersion: "v1" };

function mount(loadManifest: () => Promise<ManifestView>) {
  const dryRun = vi.fn(async () => {
    throw new Error("unexpected dry-run");
  });
  const apply = vi.fn(async () => {
    throw new Error("unexpected apply");
  });
  render(<ManifestEditor clusterId="kind" target={REF} loadManifest={loadManifest} dryRun={dryRun} apply={apply} />);
}

const toolbar = () => screen.getByTestId("manifest-editor").textContent ?? "";

describe("ManifestEditor format label (CS-09b)", () => {
  it("says YAML while the object is loading", () => {
    mount(() => new Promise<ManifestView>(() => undefined));
    expect(screen.getByTestId("manifest-loading")).toBeTruthy();
    expect(toolbar()).toContain("YAML");
    expect(toolbar()).not.toContain("JSON");
  });

  it("shows the format the backend reports once loaded", async () => {
    mount(async () => structuredClone(VIEW));
    await waitFor(() => expect((screen.getByTestId("manifest-text") as HTMLTextAreaElement).value).toBe(YAML_TEXT));
    expect(toolbar()).toContain("YAML");
    expect(toolbar()).not.toContain("JSON");
  });
});
