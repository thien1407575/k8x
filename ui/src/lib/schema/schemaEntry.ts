/**
 * Wire DTO + pure helpers that turn a cluster kind schema into a
 * `monaco-yaml` schema entry (CS-13, slice 13-4, Zone C).
 * openspec/changes/cs-13-monaco-schema/design.md section 4 (frozen).
 *
 * STUB: signatures and constants are frozen; bodies are placeholders so the
 * acceptance tests (`schemaEntry.test.ts`) compile and fail. The implementer
 * replaces the bodies. `KindSchemaWire` mirrors the Rust `KindSchema`
 * (camelCase) and is replaced by the generated binding in slice 13-3.
 */

export const MAX_SCHEMA_JSON_BYTES = 2 * 1024 * 1024;

export type SchemaWireStatus = "available" | "unavailable" | "tooLarge";
export type SchemaWireReason = "noOpenapi" | "kindNotFound" | "forbidden" | "timeout" | "invalid";

export type KindSchemaWire = {
  status: SchemaWireStatus;
  reason: SchemaWireReason | null;
  schemaJson: string | null;
  crd: boolean;
  group: string;
  version: string;
  kind: string;
};

/** One `monaco-yaml` `schemas[]` entry; `fileMatch` is exactly one model URI. */
export type SchemaEntry = { uri: string; fileMatch: string[]; schema: Record<string, unknown> };

export type SchemaChipState = "loading" | "loaded" | "crd" | "unavailable" | "tooLarge";
export type SchemaChip = { state: SchemaChipState; label: string };

/** Opaque, cluster-name-free model URI of editor `n`: `inmemory://k8x/manifest-<n>.yaml`. */
export function modelUri(_editorId: number): string {
  return "";
}

/**
 * `null` unless `wire.status === "available"` and `schemaJson` is a JSON
 * object <= MAX_SCHEMA_JSON_BYTES whose every `$ref` starts with
 * `#/definitions/` and which has no `$id` / `$schema` key (defence in depth
 * against Rust bugs: monaco-yaml must never fetch a remote schema).
 */
export function toSchemaEntry(_editorId: number, _wire: KindSchemaWire): SchemaEntry | null {
  return { uri: "", fileMatch: [], schema: {} };
}

/** Status chip next to the editor note (ui-ux.md): `null` wire = loading. */
export function schemaChip(_wire: KindSchemaWire | null): SchemaChip {
  return { state: "loaded", label: "" };
}
