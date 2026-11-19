# Design — cs-13-monaco-schema

- Zone: **B** (Rust `k8x-kube`, `k8x-app/src`, `ui/package.json`) + **C** (UI lib/components, CLI). No Zone A file is edited. `crates/k8x-app/tauri.conf.json` (CSP) is Zone A: only *verified*, any change is a separate Opus follow-up (Q2).
- Implementer: slices 13-1..13-3, 13-5 (Zone B) -> claude/sonnet or a cheap model on the queue (rust lane for 13-1..13-3; 13-5 after Q1); 13-4, 13-6, 13-7, 13-2c (Zone C) -> cheap model (ui lane). Security review (security-reviewer, G2) is required for Zone B slices; Zone A none.
- New dependencies: **`monaco-editor` + `monaco-yaml` (ui/package.json) — NOT added by this planner; maintainer decision Q1.** Rust: NONE (serde_json already used by `k8x-kube`).

## 1. Context

PLAN ADR-007 + section 7 (OpenAPI v3 per cluster for validate/autocomplete), DECISIONS #39/#42/#46. CS-13a already gives cached aggregated discovery (`ApiResourceInfo`: group/version/resource/kind) and CS-09 gives `ResourceRef` (GVR) manifests with server-side dry-run. This change adds the schema source and the editor.

## 2. Architecture

```
ManifestEditor (C) --resourceSchema(clusterId,gvr)--> IPC resource_schema (B)
   |                                                     |
   | CodeEditor seam                                     +--> discovery cache: gvr -> kind
   |   lazy MonacoYamlEditor (B, dep)                    +--> openapi::fetch_kind_schema
   |   fallback <textarea>                                      GET /openapi/v3            (cap 1 MiB)
   +-- schemaCache (C, TTL 10 min)                              GET /openapi/v3/<gv>?hash= (cap 16 MiB)
                                                                schema_for_gvk -> KindSchema (<= 2 MiB)
```

Conversion happens in Rust, not TS: the cluster document is untrusted (CRD authors), so it is bounded and allowlisted before it reaches the WebView; the same function backs the CLI and a future MCP `explain`. One kind per editor (not the whole cluster): payload stays small, no prefetch, nothing downloaded until an editor opens.

## 3. Frozen interfaces — Rust (`crates/k8x-kube/src/openapi.rs`, stub committed)

```rust
pub const SCHEMA_TIMEOUT: Duration;                 // 20 s
pub const MAX_OPENAPI_INDEX_BYTES: usize;           // 1 MiB
pub const MAX_OPENAPI_DOC_BYTES: usize;             // 16 MiB
pub const MAX_SCHEMA_BYTES: usize;                  // 2 MiB (emitted schema_json)
pub const MAX_SCHEMA_DEPTH: usize;                  // 64
pub const MAX_SCHEMA_DEFINITIONS: usize;            // 512
pub const MAX_SCHEMA_PROPERTIES: usize;             // 512 per object
pub const MAX_DESCRIPTION_CHARS: usize;             // 600
pub const MAX_PATTERN_CHARS: usize;                 // 256
pub const MAX_ENUM_VALUES: usize;                   // 256

pub enum SchemaStatus { Available, Unavailable, TooLarge }               // camelCase wire
pub enum SchemaReason { NoOpenapi, KindNotFound, Forbidden, Timeout, Invalid }
pub struct KindSchema { status, reason: Option<SchemaReason>, schema_json: Option<String>,
                        crd: bool, group: String, version: String, kind: String }
pub struct OpenApiPath { key: String, url: String }

pub fn gv_index_key(group: &str, version: &str) -> String;              // "api/v1" | "apis/<g>/<v>"
pub fn parse_index(body: &[u8]) -> Result<Vec<OpenApiPath>, K8xError>;
pub fn schema_for_gvk(doc: &[u8], group: &str, version: &str, kind: &str) -> Result<KindSchema, K8xError>;
pub async fn fetch_kind_schema(conn: &ClusterConnection, group: &str, version: &str, kind: &str,
                               timeout: Duration) -> Result<KindSchema, K8xError>;
```

Conversion contract (`schema_for_gvk`, tests `crates/k8x-kube/tests/openapi.rs`):

- Root = the entry of `components.schemas` whose `x-kubernetes-group-version-kind` contains exactly `{group,version,kind}`; output `{"$ref":"#/definitions/<name>","definitions":{...}}`, definitions = only schemas reachable from the root (refs rewritten from `#/components/schemas/` to `#/definitions/`; recursion terminates because refs are not inlined).
- Keyword allowlist (everything else dropped): `type format properties items required enum default description additionalProperties allOf anyOf oneOf not minimum maximum exclusiveMinimum exclusiveMaximum minLength maxLength minItems maxItems uniqueItems pattern title $ref definitions`. No `$id`, `$schema`, `externalDocs`, `markdownDescription`, `x-*`.
- Translations: `nullable: true` -> `type: [T, "null"]`; `x-kubernetes-preserve-unknown-fields: true` -> `additionalProperties: true`; `x-kubernetes-int-or-string` -> keep the server's `anyOf` (integer|string); embedded-resource and list-type extensions dropped.
- A `$ref` that is not `#/components/schemas/<existing name>` becomes `{}` (any); never emitted.
- `pattern` longer than 256 chars dropped; `enum` with more than 256 values dropped (no false errors); `description` plain text only: strip control, bidi and invisible chars, URL-like tokens (`scheme://...`, `command:...`) and `<`/`>`, then cap at 600 chars.
- Over a cap (depth, definitions, properties per object, total `schema_json` bytes, input doc bytes) => `Ok(KindSchema{status: TooLarge, schema_json: None})`. Missing kind/group-version => `Ok(Unavailable{KindNotFound|NoOpenapi})`. Only an unparseable document is `Err(K8s{Unknown,"invalid openapi response"})`. Never log or echo document text.
- `crd = !schema_name.starts_with("io.k8s.")`.
- `parse_index`: only server-relative `/openapi/v3/...` URLs with `?hash=[A-Za-z0-9]{1,128}` and no `..` are kept; the fetch never follows an absolute URL or another host.

`fetch_kind_schema` (13-2): `fetch_capped` on `/openapi/v3` then on the validated URL for `gv_index_key`; whole call under `timeout`; Forbidden/NotFound/timeout fold into `Ok(Unavailable{Forbidden|NoOpenapi|Timeout})` so the editor never needs an error path.

## 4. Frozen interfaces — IPC and UI

```rust
// crates/k8x-app/src/schema.rs (13-3)
#[tauri::command] #[specta::specta]
pub async fn resource_schema(state, window, cluster_id: String, group: String, version: String,
                             resource: String) -> Result<KindSchema, IpcError>;
```
Validates group/version/resource like `ResourceRef::validate`, binds to the window's cluster (same guard as `resource_manifest_view`), resolves GVR -> kind from the discovery cache (refresh=false; a miss runs discovery once), refuses `resource == "secrets"` core group with `Unavailable{KindNotFound}` (no schema is sent for Secrets), then `fetch_kind_schema(.., SCHEMA_TIMEOUT)`.

```ts
// ui/src/lib/schema/schemaEntry.ts (13-4, stub committed)
export const MAX_SCHEMA_JSON_BYTES: number;                       // 2 MiB
export type KindSchemaWire = { status: "available"|"unavailable"|"tooLarge"; reason: ...|null;
  schemaJson: string|null; crd: boolean; group: string; version: string; kind: string };
export function modelUri(editorId: number): string;               // inmemory://k8x/manifest-<n>.yaml
export function toSchemaEntry(editorId: number, wire: KindSchemaWire): SchemaEntry | null;
export function schemaChip(wire: KindSchemaWire | null): { state; label };
// ui/src/lib/schema/schemaCache.ts (13-4, stub committed)
export function createSchemaCache(opts: { fetch; ttlMs?; max?; now? }): SchemaCache;  // TTL 10 min, max 64, dedup, never rejects
```

`toSchemaEntry` is the second line of defence: JSON object, <= 2 MiB, every `$ref` starts with `#/definitions/`, no `$id`/`$schema`; otherwise `null` (editor runs schema-less).

Editor seam (13-5/13-6, signatures frozen here, bodies later):

```ts
// ui/src/components/yaml/CodeEditor.tsx
export type CodeEditorProps = { value: string; onChange: (v: string) => void; readOnly: boolean;
  ariaLabel: string; schema: SchemaEntry | null; editorId: number;
  describedBy?: string;                    // amendment 2026-11-19: forwarded as aria-describedby (textarea and Monaco)
  onProblemCount?: (n: number) => void };  // amendment 2026-11-19: Monaco marker count for U1; the textarea never calls it
export function CodeEditor(props: CodeEditorProps): JSX.Element;  // lazy-loads MonacoYamlEditor when `Worker` exists; else <textarea>
```
Amendment (Opus, 2026-11-19, planner open questions 3 and 5): both props are optional and backwards compatible. `describedBy` keeps the existing `manifest-stale` / `manifest-readonly` / `manifest-too-large` description on the editor. `onProblemCount` reports the number of Monaco validation markers for this editor's model only; `ManifestEditor` renders U1 ("N schema problems", plain text, polite live region, hidden at 0).
`ManifestEditor` keeps rendering a textarea through `CodeEditor`'s fallback in jsdom, so the ~640 lines of existing `ManifestEditor.*.test.tsx` stay valid (no integrity-ack). `monaco-yaml` is configured with remote schema fetching off (`enableSchemaRequest: false`), `validate`, `completion`, `hover`, `format: false`, and one `schemas[]` entry per open editor, `fileMatch` = that editor's model URI only. Monaco is a dynamic import (own chunk); `just ui-check` + `vite build` report must show JS core still <= 400 KB gz.

## 5. Mini threat model (Zone B)

| # | Threat / input | Trust | Mitigation | Test |
|---|---|---|---|---|
| T1 | Hostile CRD schema: huge/deep/recursive/fat | cluster = untrusted data | caps (bytes in/out, depth, definitions, properties), refs not inlined, `TooLarge` result | `depth_cap_*`, `definition_cap_*`, `output_never_exceeds_the_byte_cap`, `recursive_types_terminate` |
| T2 | ReDoS via `pattern` run in the WebView worker | CRD author | patterns > 256 chars dropped; schema is advisory and in a worker (UI thread unaffected) | `pattern_enum_and_description_*` |
| T3 | Markdown/link/command injection via `description` rendered in Monaco hovers | CRD author | plain text only, URL-like and `<>` stripped, control/bidi stripped, 600 chars; `markdownDescription` dropped | same test |
| T4 | Remote schema fetch (SSRF/exfil) via `$ref`/`$id`/`$schema` | CRD author | non-local `$ref` -> `{}`; `$id`/`$schema` not in allowlist; TS `toSchemaEntry` re-checks; `enableSchemaRequest:false`; CSP `connect-src` already blocks | `external_and_malformed_refs_*`, `extensions_are_*`, `schemaEntry.test.ts` |
| T5 | Index URL pointing at another path/host (request smuggling) | cluster response | `parse_index` accepts only `/openapi/v3/` relative, hash `[A-Za-z0-9]{1,128}`, no `..` | `index_key_and_validated_urls` |
| T6 | Secret exposure | user data | no schema request for Secrets; Secret view stays masked + read-only (CS-09-1 unchanged); schema carries no object data; nothing logged | 13-3 review checklist; `ManifestEditor` Secret tests unchanged |
| T7 | Cross-window/cluster schema leakage | internal | IPC binds to the window's cluster; UI cache keyed by clusterId; model URI is opaque (no cluster name) | `schemaCache.test.ts` (per cluster), 13-3 review |
| T8 | Error/echo of server text | cluster | static `SchemaReason` tokens only; chip label built from sanitized fields | `schemaChip` hostile-kind test |
| T9 | Enum/property explosion causing slow completion | CRD author | enum > 256 dropped, properties per object <= 512 | `pattern_enum_*`, depth/def tests |

Out of model: cluster operator already controls the server; the schema cannot execute code and cannot cause a write (apply path is CS-09 SSA with Strict validation).

## 6. Slices

See tasks.md (13-1 Rust converter, 13-2 fetch + CLI, 13-3 IPC, 13-4 UI lib, 13-5 editor [Q1], 13-6 ManifestEditor wiring, 13-7 any-kind editor entry).

## 7. Performance

Schema fetched only when an editor opens and only for that kind; UI cache 10 min / 64 entries; Monaco in a lazy chunk, loaded on first editor open (skeleton while loading, textarea never flashed for > 150 ms); schema request runs in parallel with the manifest load.

## 8. Open questions (recommendation first)

- **Q1 (maintainer, blocks 13-5) — dependencies.** Add `monaco-editor` and `monaco-yaml` to `ui/package.json` (both MIT; `monaco-yaml` pulls `yaml` (ISC) and VS Code language-service packages, MIT). Both already named in the locked stack (ADR-007). Recommendation: **approve**, exact-pinned versions chosen at install time and recorded in the PR; lazy chunk only. Alternative (rejected): hand-written completion/lint over a textarea — large, poor UX.
- **Q2 (maintainer/Opus, Zone A) — CSP.** Current CSP has `worker-src 'self' blob:`, `script-src 'self'` (no `unsafe-eval`), `style-src 'unsafe-inline'`, `font-src 'self' data:`. Monaco + monaco-yaml workers bundled by Vite should run under it. Recommendation: **13-5 verifies in a real WebView build; if a directive is missing Opus makes a minimal separate Zone A edit — never `unsafe-eval`/`unsafe-inline` scripts.**
- **Q3 — conversion in Rust vs TS.** Recommendation: Rust (design section 2).
- **Q4 — enable the editor for any kind (13-7)?** Today only Pods open the editor (CS-09-2); CRDs would otherwise be unreachable. Recommendation: **yes**, behind the existing `resource.editYaml` (`agentAllowed:false`) via the generic table row action; backend `ResourceRef` is already GVR-generic.
- **Q5 — schema failure UX.** Recommendation: never a blocking error: chip shows "Schema unavailable" / "too large - validation off", editor stays fully editable, server dry-run remains authoritative.
- **Q6 — Rust-side cache.** Recommendation: none (UI cache only; discovery cache already exists); revisit if the CLI/MCP need it.
- **Q7 — diffEditor for the dry-run diff.** Recommendation: **defer** (TS line diff stays; separate follow-up) to keep this change one vertical slice.
- **Q8 — UI mockup.** Needed for maintainer approval (squiggles, hover, completion list, schema chip states): see ui-ux.md; the mockup is the only maintainer gate besides Q1.
