/**
 * CS-13 slice 13-6 acceptance — ManifestEditor schema wiring
 * (openspec/changes/cs-13-monaco-schema/design.md §4/§7, ui-ux §4/§5, U1-U3
 * of design-review.md). Planner-owned — READ-ONLY for implementers.
 *
 * Frozen here: `ManifestEditor` takes an optional `schemaCache` prop (absent ⇒
 * no request, no chip); the schema is requested in parallel with the manifest
 * load, never for core `secrets` and never while `locked`; the chip is
 * `data-testid="schema-chip"`, `role="status"`, `data-state`, with text,
 * `title` and `aria-label` all equal to the ui-ux §4 label; the editor gets a
 * `SchemaEntry` (or `null`) through `CodeEditor`. `CodeEditor` is mocked so
 * the props it receives are observable. Existing ManifestEditor.*.test.tsx
 * files stay valid and unchanged.
 * NOT pinned (see tasks.md Open questions): U1 "N schema problems" live
 * region (needs a marker-count callback that `CodeEditorProps` lacks).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ManifestEditor } from "./ManifestEditor";
import { createSchemaCache } from "../../lib/schema/schemaCache";
import { modelUri, type KindSchemaWire } from "../../lib/schema/schemaEntry";
import type { ManifestView, ResourceRef } from "../../lib/manifest/manifest";

type EditorProps = {
  value: string;
  schema: { uri: string; fileMatch: string[]; schema: Record<string, unknown> } | null;
  editorId: number;
  readOnly: boolean;
};

const seen = vi.hoisted(() => ({ props: [] as unknown[] }));

vi.mock("./CodeEditor", async () => {
  const React = await import("react");
  const CodeEditor = (p: {
    value: string;
    onChange: (v: string) => void;
    readOnly: boolean;
    ariaLabel: string;
  }) => {
    seen.props.push(p);
    return React.createElement("textarea", {
      "data-testid": "manifest-text",
      value: p.value,
      readOnly: p.readOnly,
      "aria-label": p.ariaLabel,
      onChange: (e: { target: { value: string } }) => p.onChange(e.target.value),
    });
  };
  return { CodeEditor };
});

const lastProps = () => seen.props[seen.props.length - 1] as EditorProps;

const CM: ResourceRef = { group: "", version: "v1", resource: "configmaps", namespace: "shop", name: "app-config" };
const LIVE = "apiVersion: v1\nkind: ConfigMap\n";
const VIEW: ManifestView = { text: LIVE, format: "yaml", masked: false, editable: true, kind: "ConfigMap", apiVersion: "v1" };

const SCHEMA_JSON = '{"$ref":"#/definitions/X","definitions":{"X":{"type":"object"}}}';
const wire = (over: Partial<KindSchemaWire> = {}): KindSchemaWire => ({
  status: "available",
  reason: null,
  schemaJson: SCHEMA_JSON,
  crd: false,
  group: "",
  version: "v1",
  kind: "ConfigMap",
  ...over,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function setup(
  opts: {
    target?: ResourceRef;
    schema?: KindSchemaWire | "pending";
    locked?: string | null;
    deferLoad?: boolean;
    withCache?: boolean;
    onDirtyChange?: (d: boolean) => void;
  } = {},
) {
  const load = deferred<ManifestView>();
  const schemaGate = deferred<KindSchemaWire>();
  const loadManifest = vi.fn(() => (opts.deferLoad ? load.promise : Promise.resolve(structuredClone(VIEW))));
  const fetchSchema = vi.fn(async () => (opts.schema === "pending" ? schemaGate.promise : (opts.schema ?? wire())));
  const cache = createSchemaCache({ fetch: fetchSchema });
  render(
    <ManifestEditor
      clusterId="kind"
      target={opts.target ?? CM}
      loadManifest={loadManifest}
      dryRun={vi.fn()}
      apply={vi.fn()}
      locked={opts.locked ?? null}
      onDirtyChange={opts.onDirtyChange}
      schemaCache={opts.withCache === false ? undefined : cache}
    />,
  );
  return { loadManifest, fetchSchema, load, schemaGate };
}

const textarea = () => screen.getByTestId("manifest-text") as HTMLTextAreaElement;

beforeEach(() => {
  seen.props.length = 0;
});

describe("ManifestEditor — schema request (CS-13-6)", () => {
  it("asks for the schema in parallel with the manifest load", async () => {
    const { fetchSchema, load } = setup({ deferLoad: true });
    await waitFor(() => expect(fetchSchema).toHaveBeenCalledTimes(1));
    expect(fetchSchema).toHaveBeenCalledWith("kind", { group: "", version: "v1", resource: "configmaps" });
    expect(screen.getByTestId("manifest-loading")).toBeTruthy(); // manifest still pending
    await act(async () => load.resolve(structuredClone(VIEW)));
    await waitFor(() => expect(textarea().value).toBe(LIVE));
  });

  it("never asks for core-group Secrets", async () => {
    const secret = setup({ target: { ...CM, resource: "secrets", name: "tls" } });
    await waitFor(() => expect(textarea().value).toBe(LIVE));
    expect(secret.fetchSchema).not.toHaveBeenCalled();
  });

  it("asks for a non-core group named secrets (a CR is not a Secret)", async () => {
    const cr = setup({ target: { group: "example.io", version: "v1", resource: "secrets", namespace: "shop", name: "x" } });
    await waitFor(() => expect(cr.fetchSchema).toHaveBeenCalledTimes(1));
    expect(cr.fetchSchema).toHaveBeenCalledWith("kind", { group: "example.io", version: "v1", resource: "secrets" });
  });

  it("never asks while the tab is locked", async () => {
    const { fetchSchema, loadManifest } = setup({ locked: "This tab belongs to another cluster." });
    await act(async () => {
      await Promise.resolve();
    });
    expect(loadManifest).not.toHaveBeenCalled();
    expect(fetchSchema).not.toHaveBeenCalled();
  });

  it("without a schemaCache there is no request and no chip", async () => {
    const { fetchSchema } = setup({ withCache: false });
    await waitFor(() => expect(textarea().value).toBe(LIVE));
    expect(fetchSchema).not.toHaveBeenCalled();
    expect(screen.queryByTestId("schema-chip")).toBeNull();
  });
});

describe("ManifestEditor — schema chip (ui-ux §4)", () => {
  const chip = () => screen.getByTestId("schema-chip");

  it("shows 'Schema: loading' until the schema settles", async () => {
    const { schemaGate } = setup({ schema: "pending" });
    await waitFor(() => expect(textarea().value).toBe(LIVE));
    expect(chip().getAttribute("role")).toBe("status");
    expect(chip().getAttribute("data-state")).toBe("loading");
    expect(chip().textContent).toContain("Schema: loading");
    await act(async () => schemaGate.resolve(wire()));
    await waitFor(() => expect(chip().getAttribute("data-state")).toBe("loaded"));
  });

  const cases: Array<[string, KindSchemaWire, string, string]> = [
    ["loaded", wire(), "loaded", "Schema: ConfigMap (v1)"],
    [
      "crd",
      wire({ crd: true, group: "example.io", version: "v1", kind: "Widget" }),
      "crd",
      "Schema: Widget (CRD example.io/v1)",
    ],
    [
      "unavailable",
      wire({ status: "unavailable", reason: "noOpenapi", schemaJson: null }),
      "unavailable",
      "Schema unavailable",
    ],
    [
      "tooLarge",
      wire({ status: "tooLarge", reason: null, schemaJson: null }),
      "tooLarge",
      "Schema too large - validation off",
    ],
  ];

  it.each(cases)("%s: label, role, title and aria-label agree", async (_name, w, state, label) => {
    setup({ schema: w });
    await waitFor(() => expect(chip().getAttribute("data-state")).toBe(state));
    expect(chip().getAttribute("role")).toBe("status");
    expect(chip().textContent).toContain(label);
    expect(chip().getAttribute("title")).toBe(label);
    expect(chip().getAttribute("aria-label")).toBe(label);
  });

  it("builds the label from sanitized fields only (hostile kind)", async () => {
    setup({ schema: wire({ kind: '<img src=x onerror="alert(1)">', crd: true, group: "evil.io" }) });
    await waitFor(() => expect(chip().getAttribute("data-state")).toBe("crd"));
    expect(chip().querySelector("img")).toBeNull();
    expect(chip().textContent).not.toContain("<");
  });
});

describe("ManifestEditor — schema handed to the editor (CS-13-6)", () => {
  it("passes null first, then a SchemaEntry bound to this editor's model URI", async () => {
    const { schemaGate } = setup({ schema: "pending" });
    await waitFor(() => expect(textarea().value).toBe(LIVE));
    expect(lastProps().schema).toBeNull();
    await act(async () => schemaGate.resolve(wire()));
    await waitFor(() => expect(lastProps().schema).not.toBeNull());
    const { schema, editorId } = lastProps();
    expect(schema?.fileMatch).toEqual([modelUri(editorId)]);
    expect(schema?.fileMatch[0]).toMatch(/^inmemory:\/\/k8x\/manifest-\d+\.yaml$/);
    expect(schema?.schema).toEqual(JSON.parse(SCHEMA_JSON));
  });

  it.each([
    ["unavailable", wire({ status: "unavailable", reason: "kindNotFound", schemaJson: null })],
    ["tooLarge", wire({ status: "tooLarge", reason: null, schemaJson: null })],
    ["a schema with a remote $ref", wire({ schemaJson: '{"$ref":"https://evil.example/s.json"}' })],
  ])("%s runs the editor schema-less", async (_name, w) => {
    setup({ schema: w });
    await waitFor(() => expect(textarea().value).toBe(LIVE));
    await act(async () => {
      await Promise.resolve();
    });
    expect(lastProps().schema).toBeNull();
  });

  it("gives every mounted editor its own editorId", async () => {
    setup();
    await waitFor(() => expect(textarea().value).toBe(LIVE));
    const first = lastProps().editorId;
    setup();
    await waitFor(() => expect(lastProps().editorId).not.toBe(first));
  });
});

describe("ManifestEditor — text and dirty tracking are unaffected (CS-13-6)", () => {
  it("a schema that lands after the user typed keeps the text and the dirty flag", async () => {
    const onDirtyChange = vi.fn();
    const { schemaGate } = setup({ schema: "pending", onDirtyChange });
    await waitFor(() => expect(textarea().value).toBe(LIVE));
    fireEvent.change(textarea(), { target: { value: `${LIVE}data:\n  a: b\n` } });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    await act(async () => schemaGate.resolve(wire()));
    await waitFor(() => expect(lastProps().schema).not.toBeNull());
    expect(textarea().value).toBe(`${LIVE}data:\n  a: b\n`);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByTestId("manifest-review")).toHaveProperty("disabled", false);
  });
});
