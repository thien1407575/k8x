/**
 * Wire DTO + pure helpers that turn a cluster kind schema into a
 * `monaco-yaml` schema entry (CS-13, slice 13-4, Zone C).
 * openspec/changes/cs-13-monaco-schema/design.md section 4 (frozen).
 *
 * Signatures and constants are frozen. `KindSchemaWire` mirrors the Rust
 * `KindSchema` (camelCase) and is replaced by the generated binding in
 * slice 13-3. Pure module: no IPC, no DOM, no side effects.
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
export function modelUri(editorId: number): string {
  return `inmemory://k8x/manifest-${editorId}.yaml`;
}

/**
 * Iterative (no recursion, so hostile depth cannot overflow the stack) walk
 * asserting the schema is self-contained and local: no `$id` / `$schema` key
 * anywhere, and every `$ref` is a string starting with `#/definitions/`.
 * Anything else could make monaco-yaml reach for a remote schema (design T4).
 */
function isLocalSchema(root: Record<string, unknown>): boolean {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (Array.isArray(cur)) {
      for (const item of cur) stack.push(item);
      continue;
    }
    if (cur === null || typeof cur !== "object") continue;
    for (const [key, val] of Object.entries(cur as Record<string, unknown>)) {
      if (key === "$id" || key === "$schema") return false;
      if (key === "$ref") {
        if (typeof val !== "string" || !val.startsWith("#/definitions/")) return false;
        continue;
      }
      if (val !== null && typeof val === "object") stack.push(val);
    }
  }
  return true;
}

/**
 * `null` unless `wire.status === "available"` and `schemaJson` is a JSON
 * object <= MAX_SCHEMA_JSON_BYTES whose every `$ref` starts with
 * `#/definitions/` and which has no `$id` / `$schema` key (defence in depth
 * against Rust bugs: monaco-yaml must never fetch a remote schema).
 */
export function toSchemaEntry(editorId: number, wire: KindSchemaWire): SchemaEntry | null {
  if (wire.status !== "available") return null;
  const json = wire.schemaJson;
  if (json === null) return null;
  // UTF-8 bytes >= UTF-16 code units, so an over-cap length is already over
  // cap; bail before allocating an encoder buffer for a hostile huge string.
  if (json.length > MAX_SCHEMA_JSON_BYTES) return null;
  if (new TextEncoder().encode(json).length > MAX_SCHEMA_JSON_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const schema = parsed as Record<string, unknown>;
  if (!isLocalSchema(schema)) return null;
  const uri = modelUri(editorId);
  return { uri, fileMatch: [uri], schema };
}

/**
 * Chip fields come from cluster data (CRD names): strip markup brackets and
 * control/bidi/invisible characters so the label is always plain text (T8).
 */
function sanitizeChipField(s: string): string {
  return s.replace(/[<>]/g, "").replace(/[\p{Cc}\p{Cf}]/gu, "");
}

/** Status chip next to the editor note (ui-ux.md): `null` wire = loading. */
export function schemaChip(wire: KindSchemaWire | null): SchemaChip {
  if (wire === null) return { state: "loading", label: "Schema: loading" };
  if (wire.status === "unavailable") return { state: "unavailable", label: "Schema unavailable" };
  if (wire.status === "tooLarge") return { state: "tooLarge", label: "Schema too large - validation off" };
  const kind = sanitizeChipField(wire.kind);
  const group = sanitizeChipField(wire.group);
  const version = sanitizeChipField(wire.version);
  const gv = group === "" ? version : `${group}/${version}`;
  if (wire.crd) return { state: "crd", label: `Schema: ${kind} (CRD ${gv})` };
  return { state: "loaded", label: `Schema: ${kind} (${gv})` };
}
