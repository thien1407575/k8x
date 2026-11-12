# cs-13a-discovery-generic-table — Feature description

- Surfaces: **UI** (pure library + adapter only — **no rendered view in this slice**) + Rust IPC backend. No CLI change.
- Depends on: base `ai/cc/p1-integration` @ `389acea` (CS-01..06, CS-15, CS-18a, CS-18b — design.md §Base). Reuses, call-only: CS-02 `error::map_kube_error`, CS-06 `pod_table::{validate_selector, refine_selector_error}`, and the `WatchBatch.gvr` key convention (`"v1/pods"`). Those files are FORBIDDEN to edit (tasks.md §FORBIDDEN).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces), `tasks.md`, `specs/resource-discovery/spec.md`; acceptance tests committed at `2916340` `[red]`, contract pinned at `973db6a` (HEAD):
  - Rust: `crates/k8x-kube/tests/discovery.rs` (20 tests), `crates/k8x-kube/tests/resource_table.rs` (27), shared loopback fake apiserver `crates/k8x-kube/tests/support/mod.rs` (records method + path?query + Accept).
  - UI: `ui/src/lib/discovery/kinds.test.ts` (17), `ui/src/lib/discovery/table.test.ts` (11), `ui/src/lib/api.discovery.test.ts` (10), `ui/src/lib/api.discovery.tauri.test.ts` (3); fixtures `ui/src/lib/discovery/fixtures.ts` (planner-owned, READ-ONLY).
- Companion doc: `ui-ux.md` (display conventions, wireframes of the future view, adapter/mock copy). This doc owns behaviour, the test index, and the architect rulings (§9).
- **Scope = CS-13a-1 only** (proposal.md §Tách, tasks.md header): discovery + Table API in `k8x-kube`, 2 IPC commands in `k8x-app`, pure UI libs `lib/discovery/{kinds,table}.ts`, `api.ts` adapter + fixture mock. `ResourceTable.tsx`, `App.tsx` wiring, nav/kind-list entry = **CS-13a-2** (future work, §8; design.md §Bước 2 — testids not frozen). Code stays `[red]` until Claude approves this gate (DECISIONS #28, tasks.md step 1).

## 1. Goal

After this change k8x can enumerate **every API resource type of a connected cluster — built-in and CRD — with two capped read-only requests** (aggregated discovery), and list any listable type as a **server-rendered Table page** (the apiserver applies printer columns, including CRD `additionalPrinterColumns`) with `limit`/`continue` pagination, without ever downloading full objects (proposal.md §Why; specs/resource-discovery/spec.md). This removes the confirmed CRD discovery pain (UXR-26/27/28, P0) and provides the kind list that CS-16's unified palette needs; the visible table view follows in CS-13a-2.

## 2. Users & entry points

- Who: cluster operator / maintainer (CRD find-and-open is a confirmed pain point — proposal.md §Why, research/user-habits §2.1). Downstream consumers: CS-13a-2 `ResourceTable` view, CS-16 palette. No AI-agent/MCP surface in this change.
- Entry points (all frozen — design.md §Frozen interfaces; ipc-contract.md §18):
  - IPC `resource_discover(clusterId: string, refresh: boolean) → ClusterDiscovery` (TS binding `commands.resourceDiscover`).
  - IPC `resource_list_table(request: TableListRequest) → ResourceTablePage` (TS binding `commands.resourceListTable`).
  - UI adapter `ui/src/lib/api.ts` (append-only CS-13a-1 block): `discoverResources(clusterId, refresh = false)`, `listResourceTable(args: ListTableArgs)` — Tauri mode or fixture mock mode (`VITE_K8X_MOCK` / `!isTauri()`, ipc-contract.md §8.7), no network in mock.
  - Pure libs: `ui/src/lib/discovery/kinds.ts` (index/search/resolve), `ui/src/lib/discovery/table.ts` (table state). No I/O, no DOM.
  - **No UI activity, button or keybinding is added in 13a-1.** The activity `resources` (ui-shell.md §13.1) and its entry points are wired in 13a-2.

## 3. Behaviour (numbered, testable)

Every acceptance test maps to ≥1 B-item via the index in §3.1. B-items without an automated test cite an evidence ID (design.md §Evidence plan; `k8x-app` has no test targets — tauri#14580, so the two command bodies are verified by review + EVD).

- **B1 — Aggregated discovery fetch.** Given a connected cluster, when discovery runs, then exactly two GETs are issued — `/api` and `/apis`, no query params, `Accept: ACCEPT_AGGREGATED_DISCOVERY` (v2, v2beta1, then plain JSON so legacy servers answer instead of a bare 406) — concurrently, bodies read only through `fetch_capped` (`Client::request_stream` + `take(cap+1)`), the whole run bounded by `timeout` (default `DISCOVERY_TIMEOUT` 15 s); `fetchedAt` is an RFC 3339 timestamp. On kind v1.33, core (`pods` with `po`, preferred), `apps/deployments` (list verb) and `apiextensions.k8s.io/customresourcedefinitions` are present, not truncated. → tests: D15, D19, D20; constants D1.
- **B2 — Parse order & normalization.** Given the two documents, when parsed, then order is `/api` (group `""`) first then `/apis` in document order (groups → versions → resources); `preferred` = the **first listed version** of a group; group/version/resource/kind names are validated (DNS-1123 subdomain / DNS-1035 label / DNS-1123 label / `[A-Za-z][A-Za-z0-9]*` ≤ 63) before anything is kept; scope `Namespaced`/`Cluster` only; `verbs` filtered to `KNOWN_VERBS` in that order, deduped; missing/invalid `singular` → kind lowercased; `shortNames`/`categories` drop invalid items individually, dedupe, cap 16; subresources never become entries; `freshness: "Stale"` versions keep their resources and add `"<g>/<v>"` (core `"<v>"`) to `staleGroupVersions` (≤ 64). → tests: D2, D3, D4, D5, D8; constants D1.
- **B3 — Invalid entries dropped, counted, never echoed.** Given hostile discovery entries (path traversal names, uppercase, bad scope, missing `responseKind`, duplicate `(g,v,r)`, invalid group/version, kind > 63), when parsed, then each dropped entry counts once in `skipped` (first duplicate wins), valid DNS-1123 names are kept even if odd-looking, and no dropped text is echoed; > 5 000 entries ⇒ first 5 000 kept in document order, `truncated = true`, truncation is **not** counted in `skipped`. → tests: D6, D7.
- **B4 — Legacy & garbage rejection (ruling Q1).** Given a server without aggregated discovery (`kind: APIVersions`/`APIGroupList` in either document), when discovery runs, then it fails with `k8s {0, "aggregated discovery unsupported"}` and a hint mentioning "aggregated discovery" — **no legacy per-group fallback**. Non-JSON / wrong shape ⇒ `k8s {0, "invalid discovery response"}`; no server text appears in any error. → tests: D9, D10, D17 (garbage half), D18.
- **B5 — Discovery bounds & error mapping.** Each document body is capped at 16 MiB (`MAX_DISCOVERY_BYTES`); over-cap ⇒ `k8s {0, "response too large"}` with a hint containing "MiB"; a hung server ⇒ `k8s {0, "timeout"}` within the timeout; API errors map through `map_kube_error` (403 ⇒ `Forbidden` + RBAC hint) **without the body** (kube's uncapped `Client::request` path is never used — design.md §"Sự thật đã kiểm" 1). → tests: D1, D16, D17, D19.
- **B6 — Cache per cluster + connection.** `DiscoveryCache` hits only for the same cluster id, entry younger than TTL 300 s, and the **same live connection** (`Weak` pointer equality — reconnect replaces the `Arc` ⇒ miss; disconnect ⇒ miss; no ABA because `Weak` keeps the allocation). `insert` replaces, prunes dead/expired entries first, then evicts the oldest when a new key exceeds `max_clusters` (32; 0 behaves as 1); `invalidate` drops one id. No disconnect hook in `commands.rs` is needed (design.md §Lệch 4). → tests: D12, D13, D14.
- **B7 — Discovery wire shape.** `ClusterDiscovery` serializes camelCase: `resources, staleGroupVersions, skipped, truncated, fetchedAt`; each `ApiResourceInfo`: `group, version, resource, kind, singular, namespaced, verbs, shortNames, categories, preferred`. → test: D11.
- **B8 — `resource_discover` command.** Given an IPC call, then: `clusterId` non-blank ≤ 253 chars (`MAX_CLUSTER_ID_LEN`) else `invalid` naming `clusterId`; connection looked up by cloning the `Arc` and releasing the `connections` lock — unknown ⇒ `notFound` "cluster `<id>` is not connected", **never auto-connect**; `!refresh` ⇒ cache hit returns immediately; miss/`refresh` ⇒ `discover` runs **holding no lock**, success inserts under the same `Arc`, failure leaves the cache untouched. Lock order `connections` (released) → `discovery` (released), never nested, never held across a network await; no `tracing` of names/selectors/tokens/bodies. → manual: EVD-cs-13a-1, EVD-cs-13a-2 + review (k8x-app has no test target); TS side: A1, M1, M2. Contract: `crates/k8x-app/src/discovery.rs` module doc (frozen).
- **B9 — Table request validation.** Given any `TableListRequest`, when validated, then fields are checked in order `clusterId → group → version → resource → allNamespaces+namespace conflict → namespace → labelSelector → fieldSelector → limit → continueToken`; rules: `clusterId` non-blank ≤ 253; `group` `""` or DNS-1123 subdomain; `version` DNS-1035 label; `resource` DNS-1123 label (no `/`, no `?`); `allNamespaces` together with `namespace` ⇒ invalid (`allNamespaces`); `namespace` DNS-1123 label; selectors per `pod_table::validate_selector` (non-blank, ≤ 4 096 bytes, no control chars); `limit` 1..=500; `continueToken` non-empty, ≤ 8 192 bytes, ASCII graphic only. Errors are `IpcValidation` naming the camelCase field, never echoing control characters. → tests: R4, R5.
- **B10 — Planning: scope & path from discovery, never from the caller.** Given a validated request, when planned, then the exact `(group, version, resource)` must exist in discovery else `k8s {404, "resource type not found"}` with a hint containing "refresh"; it must have the `list` verb else `invalid` containing `list`; scope comes from discovery. Namespaced: `allNamespaces` ⇒ all namespaces; else `namespace` or the connection default (default validated as a label **only when actually used**). Cluster-scoped: namespace arguments ignored (kubectl parity). Paths: core `/api/<v>/…`, grouped `/apis/<g>/<v>/…`, namespaced+ns ⇒ `…/namespaces/<ns>/<resource>`; `gvr` = `"<g>/<v>/<r>"` (core `"<v>/<r>"`, same as `WatchBatch.gvr`). → tests: R6, R7, R8.
- **B11 — Zero requests on bad input.** Given an invalid argument or an unknown/non-listable GVR, when `list_table` runs, then **no apiserver request is sent** (validate → plan before any network). → test: R21.
- **B12 — Table fetch.** Given a valid plan, when `list_table` runs, then exactly one GET `plan.path` with `Accept: application/json;as=Table;v=v1;g=meta.k8s.io` (**no plain-JSON fallback** — a server without Table support answers 406, it never sends full objects; `includeObject` is never set), query params `limit` (default 500 pushed to the server), `continue`, `labelSelector`, `fieldSelector` url-encoded by kube-core; body capped 16 MiB, whole page bounded by `TABLE_TIMEOUT` 30 s; rows beyond `limit` are dropped client-side and flagged `truncatedRows`; a full 500-row × 8-column page parses in < 2 s (loopback, debug build — the Rust share of the UXR-28 #5 end-to-end < 1 s budget measured in EVD-cs-13a-2). On kind: `apps/v1/deployments` in `kube-system` carries server columns `Name`/`Ready` and row identity; `v1/nodes` is cluster-scoped with no row namespaces. → tests: R19, R20, R22, R25, R26, R27; constants R1.
- **B13 — Table parse: columns, cells, identity.** Given a `kind: "Table"` body, when parsed, then: columns ≤ 32 (`truncatedColumns` when more), `name`/`description` sanitized + capped (64 / 256 chars, `…` marker), `type`/`format` kept only as lowercase ASCII words ≤ 32 chars else `""`, negative/missing `priority` ⇒ 0; rows ≤ `max_rows` (`truncatedRows` when more); `cells` padded with `null` / cut to the column count, each through `cell_text`; row identity from `rows[].object.metadata` via a **narrow struct**: `name` sanitized ≤ 253 (missing ⇒ `""`, row kept), `namespace` only if a DNS-1123 label, `uid`/`resourceVersion` only if ASCII graphic ≤ 64, `createdAt` RFC 3339 when parseable else `null`. → tests: R9, R11, R12, R13.
- **B14 — Secrets never leak through metadata.** Given a Secret table row whose `PartialObjectMetadata` carries labels, annotations (incl. `kubectl.kubernetes.io/last-applied-configuration` with data), managedFields, ownerReferences — or a server that wrongly returns a full `SecretList` — then none of it reaches the wire: only uid/name/namespace/resourceVersion/creationTimestamp are read; a non-Table body is rejected outright. → tests: R10, R15.
- **B15 — List metadata bounded.** `metadata.continue`: missing/`""` ⇒ `null` (last page); invalid (non-graphic or > 8 192) ⇒ `null` **and** `truncatedRows = true`; `remainingItemCount` negative ⇒ `null`, oversized ⇒ saturated `u32::MAX`; page `resourceVersion` kept like a row rv (carried on the wire, **unused in 13a-1** — ruling Q8). → test: R14.
- **B16 — Non-Table bodies rejected.** Anything that is not a JSON object with `kind == "Table"` (HTML, `SecretList`, arrays, wrong shape) ⇒ `k8s {0, "invalid table response"}` with a static hint; no server text. → test: R15.
- **B17 — Cell text & sanitization.** `cell_text`: `null` ⇒ `None`; string ⇒ sanitized; number ⇒ its JSON text; bool ⇒ `"true"`/`"false"`; array/object ⇒ compact JSON then sanitized; longer than `max_chars` **characters** ⇒ first `max_chars − 1` chars + `…` (256 for cells). `sanitize_text`: `\t \n \r` ⇒ space; other C0, DEL, C1, bidi U+202A–202E / U+2066–2069 ⇒ U+FFFD; everything else (Unicode text included) kept. → tests: R16, R17, R18, R13.
- **B18 — Table API error mapping without bodies.** 406 ⇒ `k8s {0, "table not supported"}` hint containing "kubectl"; 410 ⇒ `k8s {410, server's standard reason token ("Expired"), hint containing "reload"}`; 400 ⇒ `pod_table::refine_selector_error` (reason `BadRequest`, hint containing "selector"); 403 ⇒ `Forbidden` + RBAC hint naming `list <resource>` (+ namespace); over-cap ⇒ `response too large`; garbage ⇒ `invalid table response`; hung ⇒ `timeout`. No error carries `Status.message`, a body, a selector or a continue token. → tests: R23, R24, R25.
- **B19 — Table wire shape.** Request deserializes from camelCase (all 10 fields); page serializes camelCase `clusterId, gvr, namespaced, namespace, columns, rows, continueToken, resourceVersion, remainingItemCount, truncatedRows, truncatedColumns`; column `type_` serializes as `type`; row = `uid, name, namespace, resourceVersion, createdAt, cells` with `cells: (string | null)[]` — **cells stay display strings** (ruling Q6). → tests: R2, R3.
- **B20 — `resource_list_table` command.** Given an IPC call, then: validate (B9) → connection lookup (B8 rules) → discovery with `refresh = false` (cache) → `list_table`. If it fails with `k8s {404, "resource type not found"}` **and** the discovery came from the cache ⇒ run discovery once more (refresh, insert) and retry `list_table` **once** (a CRD installed after the cached run — ruling Q2); never more than one retry. Same lock discipline and no-tracing rules as B8. → manual: EVD-cs-13a-1, EVD-cs-13a-2 + review; TS side: A2, A3, M8. Contract: `crates/k8x-app/src/discovery.rs` module doc (frozen).
- **B21 — GVR keys & built-in classification.** `gvrKey`: core `"<version>/<resource>"`, grouped `"<group>/<version>/<resource>"`; `parseGvrKey` is the strict inverse (2 segments = core, 3 = grouped; same DNS rules as Rust; anything else ⇒ `null`); `isBuiltInGroup`: `""`, dot-less groups (`apps`, `batch`) or ending `.k8s.io` — `k8s.io.evil.com` is **not** built-in. → tests: K1, K2, K3, K4.
- **B22 — Kind index.** `buildKindIndex`: `entries` = **preferred and listable** resources in tie order (built-in first, then lowercased kind, then group — plain code-unit `<`, never `localeCompare`; entries pre-sorted at build, pinned `973db6a`); `byKey` = **every listable version**; `label` = `kind`, or `"<kind> (<group>)"` when another entry shares the kind case-insensitively (core group labeled `core`); `builtIn` flag per entry. Non-listable kinds (e.g. `bindings`) never appear. → tests: K5, K6, K7.
- **B23 — Kind search.** `searchKinds(index, query, limit = 50)`: query trimmed + lowercased; score 0 = exact plural/singular/lowercased kind/short name/`"<plural>.<group>"`/gvr key · 1 = prefix of those · 2 = group or group-dot-segment prefix · 3 = substring of kind/plural/group; order = score then tie order; empty query ⇒ first `limit` entries in tie order; `limit ≤ 0` ⇒ `[]`; **< 50 ms per query over 3 000 kinds** (a query only buckets pre-sorted entries by score — no per-query sort). → tests: K8, K9, K10, K11, K12, K13.
- **B24 — kubectl token resolution.** `resolveResource(index, token)` (case-insensitive, trimmed): token with `/` ⇒ exact `byKey` lookup; else plural/singular/kind/short-name match on preferred entries ⇒ all of them (ambiguous names return every group); `"<name>.<version>.<group>"` with that exact version existing ⇒ that listable entry of any version; else `"<name>.<group>"` ⇒ the preferred entry of that group; unknown or non-listable ⇒ `[]`. → tests: K14, K15, K16, K17.
- **B25 — Table state lib.** `startTable(page, maxRows = 50 000)`: copies columns/rows (inputs never mutated), dedupes by `rowKey` (first wins), caps rows ⇒ `truncated`, `continueToken = null` when capped; `truncated = page.truncatedRows || capped`. `appendTablePage`: a page of another `clusterId`/`gvr`/`namespace` ⇒ returns the **same state object**; else rows re-mapped onto the first page's columns **by column name** (missing ⇒ `null`, extra page columns dropped), duplicates skipped, cap enforced; `continueToken`/`remainingItemCount` from the page; `columns`/`resourceVersion`/`truncatedColumns` stay the state's. `shouldAutoLoad`: token present ∧ not truncated ∧ rows < 2 000 (UXR-10). `visibleColumns`: `priority === 0` indexes, all when wide. `showNamespaceColumn`: namespaced ∧ all-namespaces only. `rowKey`: `uid` else `"<namespace or ''>/<name>"`. `cellText`: `null` ⇒ `"<none>"`, else unchanged (already sanitized in Rust). → tests: T1–T11.
- **B26 — Adapter, Tauri mode.** `discoverResources(clusterId, refresh = false)` ⇒ `commands.resourceDiscover(clusterId, refresh)`; `listResourceTable(args)` ⇒ `commands.resourceListTable` with **exactly** the 10 `ListTableArgs` fields; results unwrapped; `IpcError` rethrown **verbatim** (typed union, no string parsing). → tests: A1, A2, A3.
- **B27 — Adapter, fixture mock mode (no network).** `discoverResources`: cluster id must be an **own key** of `MOCK_DISCOVERY_CLUSTERS` (`kind-k8x-test`, `prod-eu-west`; prototype keys like `constructor`/`__proto__` rejected) else `notFound` "cluster `<id>` is not connected"; else a **deep copy** of `MOCK_DISCOVERY` (`refresh` ignored). `listResourceTable`: unknown cluster ⇒ `notFound`; GVR not a listable resource of `MOCK_DISCOVERY` ⇒ `k8s {404, "resource type not found", hint: MOCK_RESOURCE_NOT_FOUND_HINT}`; rows from `MOCK_TABLES[gvrKey]` (else `MOCK_DEFAULT_COLUMNS` + no rows); namespaced: `allNamespaces` ⇒ all rows + `namespace: null`, else `namespace ?? "default"` filtered; cluster-scoped ⇒ all rows, namespace args ignored; paging `limit ?? 500`, `continueToken` must be `"mock-<offset>"` else `k8s {410, "Expired", hint: MOCK_EXPIRED_HINT}`; `remainingItemCount` = rows left (`null` when 0); `resourceVersion: "1"`, truncated flags false; deep copies — fixtures never mutated; selectors ignored in mock. → tests: M1–M10.

### 3.1 Test → B-item index (names only)

File keys: **D** = `crates/k8x-kube/tests/discovery.rs` · **R** = `crates/k8x-kube/tests/resource_table.rs` · **K** = `ui/src/lib/discovery/kinds.test.ts` · **T** = `ui/src/lib/discovery/table.test.ts` · **M** = `ui/src/lib/api.discovery.test.ts` · **A** = `ui/src/lib/api.discovery.tauri.test.ts`.

| # | Test name | B |
|---|---|---|
| D1 | frozen_constants | B1, B2, B5 |
| D2 | core_first_then_groups_in_document_order_with_preferred_versions | B1, B2 |
| D3 | entries_are_normalized | B2 |
| D4 | subresources_never_become_entries | B2 |
| D5 | stale_aggregated_apis_are_listed_but_kept | B2 |
| D6 | invalid_entries_are_skipped_and_counted_never_echoed | B2, B3 |
| D7 | resource_count_is_capped | B3 |
| D8 | short_names_and_categories_are_capped | B2 |
| D9 | legacy_discovery_documents_are_reported_as_unsupported | B4 |
| D10 | garbage_is_an_invalid_response_without_server_text | B4 |
| D11 | wire_shape_is_camel_case | B7 |
| D12 | cache_hits_within_ttl_for_the_same_connection | B6 |
| D13 | cache_misses_after_a_reconnect_or_disconnect | B6 |
| D14 | cache_prunes_dead_entries_and_evicts_the_oldest | B6 |
| D15 | discover_issues_two_aggregated_gets | B1 |
| D16 | discover_maps_api_errors_without_the_body | B5 |
| D17 | oversized_discovery_is_too_large_and_garbage_is_invalid | B4, B5 |
| D18 | legacy_servers_are_unsupported | B4 |
| D19 | hung_discovery_times_out | B1, B5 |
| D20 | e2e_kind_serves_aggregated_discovery_with_core_and_apps (`K8X_E2E`, `just it "-E 'binary(discovery)'"`) | B1 |
| R1 | frozen_constants | B12 |
| R2 | request_deserializes_from_camel_case | B19 |
| R3 | page_wire_shape_is_camel_case_with_a_type_field | B19 |
| R4 | valid_requests_pass | B9 |
| R5 | each_bad_field_is_rejected_by_name | B9 |
| R6 | plan_takes_scope_from_discovery_and_builds_the_path | B10 |
| R7 | plan_rejects_unknown_types_and_unlistable_resources | B10 |
| R8 | plan_validates_the_default_namespace_only_when_used | B10 |
| R9 | parse_keeps_printer_columns_cells_and_row_identity | B13 |
| R10 | row_metadata_beyond_identity_never_reaches_the_wire | B14 |
| R11 | cells_are_padded_or_cut_and_columns_are_capped | B13 |
| R12 | rows_beyond_max_rows_are_dropped_and_flagged | B13 |
| R13 | untrusted_strings_are_sanitized_and_capped | B13, B17 |
| R14 | list_metadata_is_bounded | B15 |
| R15 | non_tables_are_invalid_without_server_text | B14, B16 |
| R16 | cell_text_renders_every_json_type | B17 |
| R17 | cell_text_sanitizes_and_caps_by_chars | B17 |
| R18 | sanitize_text_neutralizes_controls_and_bidi_only | B17 |
| R19 | list_gets_one_table_page_with_params_and_table_accept | B12 |
| R20 | default_page_limit_is_pushed_to_the_server | B12 |
| R21 | bad_arguments_and_unknown_types_send_no_request | B11 |
| R22 | server_limit_is_enforced_client_side | B12 |
| R23 | api_errors_are_mapped_without_the_body | B18 |
| R24 | oversized_or_garbage_pages_are_rejected | B18 |
| R25 | hung_pages_time_out | B12, B18 |
| R26 | a_full_500_row_page_is_parsed_quickly | B12 |
| R27 | e2e_kind_lists_built_in_tables_with_server_columns (`K8X_E2E`, `just it "-E 'binary(resource_table)'"`) | B12 |
| K1 | formats core and grouped resources like WatchBatch.gvr | B21 |
| K2 | parses valid keys and round-trips | B21 |
| K3 | rejects anything that could not have come from discovery | B21 |
| K4 | classifies built-in groups | B21 |
| K5 | indexes preferred listable kinds and keeps every listable version by key | B22 |
| K6 | orders built-in first, then kind, then group | B22 |
| K7 | labels an ambiguous core kind as core | B22 |
| K8 | ranks exact short names, plurals and kinds first | B23 |
| K9 | puts the exact short-name owner before prefix matches of the same name | B23 |
| K10 | breaks ties built-in first, then by kind | B23 |
| K11 | matches groups and substrings | B23 |
| K12 | returns tie-ordered entries for an empty query and honours limit | B23 |
| K13 | answers within the UXR-28 budget over 3 000 kinds | B23 |
| K14 | resolves plural, singular, kind and short names (case-insensitive) | B24 |
| K15 | returns every group for an ambiguous name | B24 |
| K16 | supports name.group, name.version.group and gvr keys | B24 |
| K17 | never resolves unknown or non-listable resources | B24 |
| T1 | constants › are frozen | B25 |
| T2 | startTable › copies the first page and dedupes its rows | B25 |
| T3 | startTable › caps rows and stops paging | B25 |
| T4 | appendTablePage › appends new rows mapped onto the first page's columns by name | B25 |
| T5 | appendTablePage › ignores a page of another cluster, kind or namespace | B25 |
| T6 | appendTablePage › dedupes uid-less rows by namespace/name and honours the row cap | B25 |
| T7 | helpers › auto-loads only below the UXR-10 threshold while more pages exist | B25 |
| T8 | helpers › selects default or wide columns | B25 |
| T9 | helpers › shows a namespace column only for namespaced kinds across all namespaces | B25 |
| T10 | helpers › keys rows by uid, else namespace/name | B25 |
| T11 | helpers › renders missing cells as <none> | B25 |
| M1 | returns a deep copy of the fixture discovery | B27, B8 |
| M2 | rejects an unknown cluster (or prototype key) with notFound — never auto-connects | B27, B8 |
| M3 | serves one namespace of a CRD table with server columns | B27 |
| M4 | lists all namespaces, or the default namespace when none is given | B27 |
| M5 | ignores namespace arguments for cluster-scoped kinds | B27 |
| M6 | pages with continue tokens | B27 |
| M7 | rejects a foreign continue token as expired | B27 |
| M8 | rejects unknown or non-listable kinds with a typed 404 | B27, B20 |
| M9 | serves default columns and no rows for a listable kind without a fixture | B27 |
| M10 | rejects an unknown cluster with notFound | B27 |
| A1 | calls resourceDiscover with the refresh flag (default false) | B26, B8 |
| A2 | passes exactly the request fields to resourceListTable | B26, B20 |
| A3 | rethrows the typed IpcError verbatim | B26, B20 |

Coverage: 47 Rust + 41 UI = **88 acceptance tests**, each mapped above. Old suites (Rust 211, UI 287) are regression guards and must stay green unmodified; totals after implementation: Rust 258/258, UI 328/328 (tasks.md §"Trạng thái test" — counts verified against the committed files).

## 4. Flows

Main flow (data path of this slice; the visible view is 13a-2):
1. Caller invokes `discoverResources(clusterId)` → `resource_discover`: validate id → clone connection `Arc` (release lock; `notFound` if absent, no auto-connect) → cache `get` (TTL 300 s, same connection) → hit: return; miss: two capped GETs `/api` + `/apis` (15 s bound) → parse/validate → `insert` → `ClusterDiscovery` (B1–B8).
2. `buildKindIndex(discovery)` → `searchKinds` / `resolveResource` pick a GVR key (B21–B24). No object is listed or counted before the user opens a table (demand-driven — proposal.md §Why, ADR-003/R5).
3. `listResourceTable(args)` → `resource_list_table`: validate → connection → discovery (cache, `refresh = false`) → plan (0 requests on error) → one capped GET as Table (30 s bound, `limit` default 500) → narrow parse → `ResourceTablePage` (B9–B19).
4. `startTable(page)` → `appendTablePage` while `shouldAutoLoad` (auto-page up to 2 000 rows, UXR-10); beyond that the view asks "Load more" (13a-2); hard cap 50 000 rows (B25).

Alternative flows:
- **Manual refresh:** `discoverResources(id, true)` bypasses the cache (ruling Q2); in 13a-2 the `resource type not found` error offers a "Refresh resource list" button that calls it (design.md §Bước 2).
- **New CRD installed:** `resource_list_table` hits `resource type not found` on **cached** discovery ⇒ one automatic discovery refresh + one retry (B20); a fresh (miss) discovery that still lacks the type does not retry.
- **Reconnect / disconnect:** a reconnect replaces the connection `Arc` ⇒ cache miss ⇒ next call refetches; no stale cross-connection data, no disconnect hook needed (B6; design.md §Lệch 4).
- **Expired continue token (410):** the page chain is broken ⇒ caller reloads the table from the first page without a token (hint "reload"; B18). The mock mirrors this with foreign `mock-` tokens (B27).
- **Retry after error:** timeout / too large / invalid response / unsupported are terminal typed errors — retry is a new call (manual or via the view's refresh); nothing is cached on failure (B8).
- **Cancel / Ctrl+C:** no CLI surface; the commands are request/response with **no cancel command, no task, no event** — a closed/reloaded window simply drops the pending invoke and there is nothing to clean up (k8x-app discovery.rs module doc; ipc-contract §13.3 precedent). Late results are ignored by the caller (13a-2 concern).

## 5. States & data

13a-1 has no rendered UI; "what the caller observes" is the IPC payload / lib state. The 13a-2 rendering of each state is wireframed in `ui-ux.md` §2/§4.

| State | Trigger | What the caller observes | IPC error |
|---|---|---|---|
| loading | invoke pending | — (13a-2: skeleton per ui-shell.md §7; discovery ≤ 15 s, page ≤ 30 s bounds) | — |
| cache hit | same id + connection, age < 300 s, `!refresh` | `ClusterDiscovery` returned with **0 requests** | — |
| cache miss / refresh | first call, TTL expired, reconnect, `refresh: true` | fresh `ClusterDiscovery` after 2 GETs | — |
| ok (discovery) | parse success | `resources` (≤ 5 000, validated), `staleGroupVersions`, `skipped`, `truncated`, `fetchedAt` | — |
| empty (table) | list success, 0 rows | `columns` present, `rows: []`, `continueToken: null` (13a-2: "0 \<resource\> in ns \<ns\>" — ui-shell.md §7) | — |
| ok (table page) | parse success | columns ≤ 32, rows ≤ limit, sanitized string cells, identity, `continueToken`/`remainingItemCount` when more | — |
| paging / capped | `shouldAutoLoad` false at 2 000, or 50 000 cap, or `truncatedRows`/`truncatedColumns` | `TableState.truncated`, token cleared when capped; flags visible to the view | — |
| error: invalid input | any B9 field bad; `clusterId` blank/>253 | field named in message, 0 requests | `invalid` |
| error: not connected | unknown cluster id | "cluster `<id>` is not connected"; never auto-connects | `notFound` |
| error: type not found | GVR absent from discovery | reason + "refresh" hint; one auto-retry only on cached discovery (B20) | `k8s` 404 |
| error: not listable | GVR lacks `list` verb | message contains `list`; 0 requests | `invalid` |
| error: forbidden / unauthorized | apiserver 403/401 | reason token + RBAC hint (`list <resource>` [+ ns]) | `k8s` 403/401 |
| error: table unsupported | apiserver 406 | "table not supported" + kubectl hint; no full objects read | `k8s` 0 |
| error: expired token | apiserver 410 | reason token ("Expired") + "reload" hint | `k8s` 410 |
| error: bad selector | apiserver 400 | `BadRequest` + selector hint | `k8s` 0 |
| error: legacy server | discovery kind ≠ `APIGroupDiscoveryList` | "aggregated discovery unsupported" + hint (ruling Q1) | `k8s` 0 |
| error: oversized | body > 16 MiB | "response too large" + MiB hint | `k8s` 0 |
| error: unusable body | non-JSON / wrong shape / non-Table | "invalid discovery response" / "invalid table response", static hints | `k8s` 0 |
| error: timeout | 15 s / 30 s bound exceeded | "timeout" + static hint | `k8s` 0 |

## 6. Errors & messages

Rendering rule (ipc-contract.md §3.5, §5.1): `IpcError.kind === "k8s"` → show `reason` + `hint`; every other kind → show `message`; unknown kinds fall to the default branch. These commands produce `invalid` / `notFound` / `k8s` only (design.md §Error mapping); the frozen union also carries `auth`/`config`/`cancelled` (CS-05/CS-18b) which the UI must keep handling.

Exact static reasons (frozen by tests — do not reword) and pinned hint content:

| Situation | `IpcError` | reason (exact) | hint (pinned content) |
|---|---|---|---|
| Bad argument | `invalid` | — (message names the camelCase field: `clusterId`, `group`, `version`, `resource`, `allNamespaces`, `namespace`, `labelSelector`, `fieldSelector`, `limit`, `continueToken`; no control chars echoed) | — |
| Cluster not connected | `notFound` | message: ``cluster `<id>` is not connected`` | — |
| GVR not in discovery | `k8s` 404 | `resource type not found` | contains `refresh` |
| No `list` verb | `invalid` | message contains `list` | — |
| 401/403 | `k8s` 401/403 | server's standard reason token (e.g. `Forbidden`) | contains `RBAC`, `` `list` on `<resource>` `` (+ `` in namespace `<ns>` `` when namespaced) — `map_kube_error` |
| 400 selector | `k8s` 0 | `BadRequest` | contains `selector` (`pod_table::SELECTOR_HINT`: "the API server rejected the label/field selector — check the syntax (same as kubectl -l / --field-selector) and retry") |
| 406 | `k8s` 0 | `table not supported` | contains `kubectl` |
| 410 continue expired | `k8s` 410 | server's standard reason token (fixture: `Expired`) | contains `reload` |
| Legacy discovery | `k8s` 0 | `aggregated discovery unsupported` | contains `aggregated discovery` |
| Body > 16 MiB | `k8s` 0 | `response too large` | contains `MiB` — full static text: "the discovery document / table page is larger than 16 MiB — narrow the request (namespace, label selector) and retry" |
| Unusable discovery body | `k8s` 0 | `invalid discovery response` | static: "the API server returned an unusable discovery document — retry; if it persists, check the cluster's aggregated API services (`kubectl get apiservices`)" |
| Unusable table body | `k8s` 0 | `invalid table response` | static: "the API server returned an unusable table — retry; if it persists, open the resource with `kubectl get` to compare" |
| Timeout | `k8s` 0 | `timeout` | static, non-empty (exact wording not frozen; must carry no server text) |
| Other transport/API errors | `k8s` | reason token, or ≤ 160-char transport summary (URL/host only) | reachability hint — `map_kube_error` (error.rs) |

Mock-mode hints are frozen verbatim in `ui/src/lib/discovery/fixtures.ts`: `MOCK_RESOURCE_NOT_FOUND_HINT` = "this resource type is not served by the cluster — refresh the resource list (discovery) and retry"; `MOCK_EXPIRED_HINT` = "the list changed since the first page — reload the table".

**Never** echo `Status.message`, response bodies, selectors, continue tokens, or discovery names into errors or logs; `tracing` may carry only cluster id + counters + latency (design.md §Error mapping, tasks.md §Constraints; marker tests D6/D10/D16/D17, R10/R15/R23/R24 use `SECRET-BODY-MARKER-CS13A`). Reason tokens come from the standard Kubernetes `Status.reason` vocabulary via the frozen CS-02 mapping — never free-form server text.

## 7. Security & privacy notes

Per design.md §Threat model (Zone B), ipc-contract.md §8/§18.3, ui-shell.md §9, and the architect's security directive:

- **API-server bodies are untrusted and read only through the capped path:** `discovery::fetch_capped` = `kube::core::Request` + `Client::request_stream` + `AsyncReadExt::take(cap + 1)`, 16 MiB per document/page. `Client::request`, `request_text`, `Api::list/get`, `Client::list_api_groups_aggregated`, `Discovery::run_aggregated` are **forbidden** for discovery/Table (kube reads bodies unbounded and logs them at `warn` on decode errors — design.md §"Sự thật đã kiểm" 1; tasks.md §FORBIDDEN). No plain-JSON fallback for Table (406 instead of full objects); `includeObject` never set.
- **Untrusted IPC args:** every path segment validated (DNS-1123/1035) before use — kube-core does not url-encode paths; the GVR must exist in discovery with the `list` verb; scope comes from discovery, never the caller; selectors ≤ 4 KB, `continueToken` ASCII graphic ≤ 8 KiB both directions; `limit` ≤ 500; **0 requests** when validation/planning fails (R21); unknown cluster ⇒ `notFound`, never auto-connect.
- **Untrusted discovery documents:** names validated before storage (path-injection defense), ≤ 5 000 entries, shortNames/categories/stale lists capped; invalid entries counted, never echoed.
- **Untrusted table pages:** row metadata deserialized into a **narrow struct** (uid/name/namespace/resourceVersion/creationTimestamp only — labels/annotations incl. `last-applied-configuration`/managedFields never read; Secret data cannot leak, R10); cells/column names/descriptions sanitized (C0/DEL/C1/bidi → U+FFFD, `\t\n\r` → space) and capped (256/64/256 chars, row name 253) in Rust; ≤ 32 columns; UI renders text only (13a-2; ESLint bans `dangerouslySetInnerHTML`).
- **Errors & logs:** static reasons/hints only (§6); no `tracing` of names, selectors, continue tokens or bodies. Residual risk (accepted, shared with CS-17): kube's `handle_api_errors` reads error bodies uncapped and may log at `debug` — timeout bounds the request; common follow-up (design.md §Threat model row 5).
- **Cache isolation:** keyed by cluster id + `Weak` connection identity; TTL 300 s; ≤ 32 clusters; reconnect ⇒ miss (no cross-connection or stale-after-reconnect data).
- **Read-only & bounded:** GET only; no watch, no background task, no event; timeouts 15 s / 30 s; no lock held across a network await; no new dependencies; no kubeconfig writes (DECISIONS #29); mock fixtures are fake data only, no network (ipc-contract.md §8.7).

## 8. Out of scope

Implementer must not build (proposal.md §Tách, design.md §Lệch/§Bước 2, tasks.md §FORBIDDEN, rulings §9):

- **CS-13a-2 (future work, described only):** `ui/src/components/ResourceTable.tsx` (virtualized, server columns, `-o wide` toggle, namespace chip, freshness "updated Xs ago" + `r`, "Load more" beyond 2 000), activity `resources` wiring in `App.tsx`, temporary kind-list/nav entry, filter bar `/` for generic kinds, sorting by re-parsing cells per `column.type` (ruling Q6), local CRD field-selector filtering with chip notes (ruling Q7). Testids for that view are **not frozen** yet.
- **CS-16 / CS-07:** unified palette (`:po`, quick-open), sidebar pinning of kinds, settings persistence.
- Legacy per-group discovery fallback (Q1); CRD watch / background refresh (Q2); live generic table / watch-as-Table (Q3 → CS-13b); per-cluster single-flight discovery (Q4); moving logic to `k8x-registry` (Q5 → may come with CS-13); typed cells or Rust-side sorting (Q6); `selectableFields` discovery additions (Q7, additive later); using the page `resourceVersion` for watch resume (Q8).
- Any mutation, watch, task, event, `includeObject`, full-object download; changes to `commands.rs`, `pod_table.rs`, `error.rs`, `client.rs`, Zone A paths, `mock-data.ts`, `App.tsx`, `components/**`, `shell/**`, `filter/**`; new dependencies; editing acceptance tests or fixtures.

## 9. Spec conflicts / open questions

### 9.1 Resolved — architect rulings (Claude review of this design gate; treated as decided)

The eight open questions of design.md §"Câu hỏi mở cho architect" are ruled as follows (recorded from the review dispatch). They confirm the frozen defaults — no interface changes:

- **Q1:** no legacy discovery fallback; servers without aggregated discovery get the static "aggregated discovery unsupported" error with a hint. → B4, §8.
- **Q2:** no CRD watch; TTL 300 s + manual refresh + one automatic refresh on "resource type not found". → B6, B20, §8.
- **Q3:** generic table = snapshot + pagination with freshness and `r` to refresh (13a-2); live generic table is CS-13b. → B12, B25, §8.
- **Q4:** no per-cluster single-flight in 13a-1 (two parallel misses ⇒ two capped discovery runs — accepted). → §8; design.md §Lệch 5.
- **Q5:** code lives in `k8x-kube` (move to `k8x-registry` may come with CS-13). → §9.2.3.
- **Q6:** cells stay strings; 13a-2 sorts by re-parsing per `column.type` (`integer`/`number` → number, `date` → RFC 3339, else string compare). → B19, §8.
- **Q7:** CRD field selectors other than `metadata.name`/`metadata.namespace` filter locally (13a-2 view rule; aggregated discovery v2 does not carry `selectableFields`). In 13a-1 any valid `fieldSelector` is validated and pushed down unchanged (R19). → §8.
- **Q8:** page `resourceVersion` is carried on the wire, unused in 13a-1. → B15.

### 9.2 Accepted deviations (decided — not open)

These are the deliberate divergences from older foundation docs, accepted by the architect; the frozen design.md + committed tests are authoritative:

1. **Legacy discovery fallback.** ui-shell.md §5.1 (UXR-28 #2) asks for "fallback discovery cũ"; superseded by ruling Q1 and ui-shell.md §18.1 — legacy servers get the typed unsupported error instead.
2. **CRD watch / background refresh.** ui-shell.md §5.1 asks for "refresh nền (watch `customresourcedefinitions`)"; superseded by ruling Q2 and ui-shell.md §18.2 — TTL + manual refresh + one automatic refresh on missing type.
3. **Registry crate placement.** ARCHITECTURE.md (§crate table: `k8x-registry` "Cache OpenAPI v3 + CRD + printer columns"; diagram "discovery, OpenAPI, CRD, columns") anticipates discovery in `k8x-registry`; design.md §"Sự thật đã kiểm" 7 + ruling Q5 place it in `k8x-kube` (`k8x-registry` depends only on `k8x-core`; adding `kube` there would change a manifest). A move may come with CS-13 as a separate refactor.
4. **CI-measured performance budgets.** ui-shell.md §5.1 / research/user-habits §2.1 (UXR-28 #5) say budgets are "đo trong CI/benchmark CS-13a"; this change enforces them via committed acceptance tests instead of a dedicated CI benchmark job: kind search < 50 ms over 3 000 kinds (K13, vitest) and 500-row page < 2 s loopback/debug (R26), plus **EVD-cs-13a-2** measuring the end-to-end first page (< 1 s target, 500 CRD objects) through the real app on kind. No CI perf job is added here.
5. **Generic command names / `resource_watch {gvr}`.** ARCHITECTURE.md §5.2 and ipc-contract.md §10.6/§11.6 anticipate a generic `resource_watch {gvr}` at CS-08/CS-13, and ui-shell.md §5.1 names a generic `resource_list`; CS-13a-1 freezes `resource_discover` + `resource_list_table` (request/response, **no watch** — ruling Q3) with the `gvr` wire format already matching `WatchBatch.gvr` (`"v1/pods"`). A generic watch remains future work (CS-13b); `resource_watch_pods` (CS-06) stays frozen and untouched.

### 9.3 Remaining notes

- **Open questions: none.** All design.md questions are ruled (§9.1); the five foundation-doc deviations are accepted (§9.2).
- The tasks.md test-count table matches the committed tests (verified: D 20, R 27, K 17, T 11, M 10, A 3; totals Rust 258 / UI 328) — no discrepancy to report.
- The two command bodies (B8, B20) have no automated tests by design (`k8x-app` has no test target, tauri#14580); they are covered by the frozen module doc contract, review, and EVD-cs-13a-1/2 — planned evidence, not a gap to replan.
