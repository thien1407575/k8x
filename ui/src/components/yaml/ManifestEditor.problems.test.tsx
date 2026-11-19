/**
 * CS-13 slice 13-6 — U1 "N schema problems" live region (design.md §4
 * amendment fee7656, ui-ux §2). Implementer-owned test: `CodeEditor` is
 * mocked so `onProblemCount` is observable; the real Monaco marker wiring
 * is pinned by `MonacoYamlEditor.test.tsx` (13-5).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ManifestEditor } from "./ManifestEditor";
import { createSchemaCache } from "../../lib/schema/schemaCache";
import type { KindSchemaWire } from "../../lib/schema/schemaEntry";
import type { ManifestView, ResourceRef } from "../../lib/manifest/manifest";

type EditorProps = {
  value: string;
  onChange: (v: string) => void;
  onProblemCount?: (n: number) => void;
};

const seen = vi.hoisted(() => ({ props: [] as unknown[] }));

vi.mock("./CodeEditor", async () => {
  const React = await import("react");
  const CodeEditor = (p: EditorProps) => {
    seen.props.push(p);
    return React.createElement("textarea", {
      "data-testid": "manifest-text",
      value: p.value,
      onChange: (e: { target: { value: string } }) => p.onChange(e.target.value),
    });
  };
  return { CodeEditor };
});

const lastProps = () => seen.props[seen.props.length - 1] as EditorProps;
const report = (n: number) => act(() => lastProps().onProblemCount?.(n));

const CM: ResourceRef = { group: "", version: "v1", resource: "configmaps", namespace: "shop", name: "app-config" };
const LIVE = "apiVersion: v1\nkind: ConfigMap\n";
const VIEW: ManifestView = { text: LIVE, format: "yaml", masked: false, editable: true, kind: "ConfigMap", apiVersion: "v1" };
const WIRE: KindSchemaWire = {
  status: "available",
  reason: null,
  schemaJson: '{"type":"object"}',
  crd: false,
  group: "",
  version: "v1",
  kind: "ConfigMap",
};

function setup(target: ResourceRef = CM) {
  const loadManifest = vi.fn(async () => structuredClone(VIEW));
  const cache = createSchemaCache({ fetch: vi.fn(async () => WIRE) });
  const utils = render(
    <ManifestEditor
      clusterId="kind"
      target={target}
      loadManifest={loadManifest}
      dryRun={vi.fn()}
      apply={vi.fn()}
      schemaCache={cache}
    />,
  );
  return { ...utils, loadManifest };
}

const count = () => screen.queryByTestId("manifest-problem-count");

beforeEach(() => {
  seen.props.length = 0;
});

describe("ManifestEditor — U1 problem count (CS-13-6)", () => {
  it("shows the count in a polite live region when the editor reports problems", async () => {
    setup();
    await waitFor(() => expect(screen.getByTestId("manifest-text")).toBeTruthy());
    expect(count()).toBeNull(); // hidden at 0
    await report(2);
    const region = count();
    expect(region).not.toBeNull();
    expect(region?.getAttribute("aria-live")).toBe("polite");
    expect(region?.textContent).toBe("2 schema problems");
  });

  it("uses the singular for one problem and hides again at 0", async () => {
    setup();
    await waitFor(() => expect(screen.getByTestId("manifest-text")).toBeTruthy());
    await report(1);
    expect(count()?.textContent).toBe("1 schema problem");
    await report(0);
    expect(count()).toBeNull();
  });

  it("never blocks Review — the server verdict stays the gate (ui-ux §2)", async () => {
    setup();
    await waitFor(() => expect(screen.getByTestId("manifest-text")).toBeTruthy());
    fireEvent.change(screen.getByTestId("manifest-text"), { target: { value: `${LIVE}data:\n  a: b\n` } });
    await report(3);
    expect(count()?.textContent).toBe("3 schema problems");
    expect(screen.getByTestId("manifest-review")).toHaveProperty("disabled", false);
  });

  it("resets the count when the target changes", async () => {
    const { rerender, loadManifest } = setup();
    await waitFor(() => expect(screen.getByTestId("manifest-text")).toBeTruthy());
    await report(4);
    expect(count()?.textContent).toBe("4 schema problems");
    const other: ResourceRef = { ...CM, name: "other-config" };
    rerender(
      <ManifestEditor
        clusterId="kind"
        target={other}
        loadManifest={loadManifest}
        dryRun={vi.fn()}
        apply={vi.fn()}
        schemaCache={createSchemaCache({ fetch: vi.fn(async () => WIRE) })}
      />,
    );
    await waitFor(() => expect(loadManifest).toHaveBeenCalledTimes(2));
    expect(count()).toBeNull();
  });
});