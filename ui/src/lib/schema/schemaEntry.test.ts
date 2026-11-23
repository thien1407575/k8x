/**
 * CS-13 slice 13-4 acceptance tests — schema entry + status chip
 * (openspec/changes/cs-13-monaco-schema/design.md section 4; contract in `schemaEntry.ts`).
 */
import { describe, expect, it } from "vitest";
import { MAX_SCHEMA_JSON_BYTES, modelUri, schemaChip, toSchemaEntry, type KindSchemaWire } from "./schemaEntry";

const wire = (over: Partial<KindSchemaWire> = {}): KindSchemaWire => ({
  status: "available",
  reason: null,
  schemaJson: JSON.stringify({ $ref: "#/definitions/A", definitions: { A: { type: "object" } } }),
  crd: false,
  group: "apps",
  version: "v1",
  kind: "Deployment",
  ...over,
});

describe("modelUri", () => {
  it("is opaque and per editor", () => {
    expect(modelUri(3)).toBe("inmemory://k8x/manifest-3.yaml");
    expect(modelUri(4)).not.toBe(modelUri(3));
  });
});

describe("toSchemaEntry", () => {
  it("binds the parsed schema to exactly its own model uri", () => {
    const e = toSchemaEntry(3, wire());
    expect(e).not.toBeNull();
    expect(e?.fileMatch).toEqual([modelUri(3)]);
    expect(e?.uri).toContain("3");
    expect(e?.schema).toEqual({ $ref: "#/definitions/A", definitions: { A: { type: "object" } } });
  });

  it("is null unless available with a schema", () => {
    expect(toSchemaEntry(1, wire({ status: "unavailable", reason: "kindNotFound", schemaJson: null }))).toBeNull();
    expect(toSchemaEntry(1, wire({ status: "tooLarge", schemaJson: null }))).toBeNull();
    expect(toSchemaEntry(1, wire({ schemaJson: null }))).toBeNull();
  });

  it("rejects malformed, non-object and oversize JSON", () => {
    expect(toSchemaEntry(1, wire({ schemaJson: "{" }))).toBeNull();
    expect(toSchemaEntry(1, wire({ schemaJson: "[]" }))).toBeNull();
    expect(toSchemaEntry(1, wire({ schemaJson: "null" }))).toBeNull();
    const big = JSON.stringify({ type: "object", description: "x".repeat(MAX_SCHEMA_JSON_BYTES) });
    expect(toSchemaEntry(1, wire({ schemaJson: big }))).toBeNull();
  });

  it("rejects any remote or non-local reference and any $id / $schema", () => {
    const bad = [
      { properties: { a: { $ref: "http://evil.example/s.json" } } },
      { properties: { a: { $ref: "other.json#/definitions/A" } } },
      { properties: { a: { $ref: "#/components/schemas/A" } } },
      { $id: "https://evil.example/s" },
      { definitions: { A: { $schema: "http://json-schema.org/draft-07/schema#" } } },
    ];
    for (const s of bad) expect(toSchemaEntry(1, wire({ schemaJson: JSON.stringify(s) }))).toBeNull();
  });
});

describe("schemaChip", () => {
  it("maps every state to a label", () => {
    expect(schemaChip(null)).toEqual({ state: "loading", label: "Schema: loading" });
    expect(schemaChip(wire()).state).toBe("loaded");
    expect(schemaChip(wire()).label).toBe("Schema: Deployment (apps/v1)");
    expect(schemaChip(wire({ crd: true, group: "example.io", kind: "Widget" }))).toEqual({
      state: "crd",
      label: "Schema: Widget (CRD example.io/v1)",
    });
    expect(schemaChip(wire({ status: "unavailable", reason: "kindNotFound", schemaJson: null }))).toEqual({
      state: "unavailable",
      label: "Schema unavailable",
    });
    expect(schemaChip(wire({ status: "tooLarge", schemaJson: null }))).toEqual({
      state: "tooLarge",
      label: "Schema too large - validation off",
    });
  });

  it("renders core-group kinds without a leading slash and never echoes markup", () => {
    expect(schemaChip(wire({ group: "", kind: "Pod" })).label).toBe("Schema: Pod (v1)");
    const hostile = schemaChip(wire({ kind: "<img src=x onerror=1>" }));
    expect(hostile.label).not.toContain("<");
  });
});
