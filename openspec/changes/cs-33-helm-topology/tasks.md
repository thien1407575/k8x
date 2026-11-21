# Tasks — cs-33-helm-topology (P2-5: Helm releases + topology + multi-document YAML)

Branch `ai/cc/cs-33-helm-topology` (from `p1-integration`, includes CS-30/31/32). Never push. No new dependencies, no `unsafe`, no `unwrap`/`expect`/`panic!` in production paths, static errors only, never log text/bodies/values/argv. Escalate after 2 CI failures. Any Tauri capability / permission / `tauri.conf.json` / `k8x-config` / `k8x-app/Cargo.toml` need → **stop, Zone A** (see cs-33a below).

Acceptance tests are READ-ONLY for implementers. `design.md` §3/§4 interfaces and the committed stubs `crates/k8x-kube/src/{multidoc,topology}.rs` (signatures / types / constants) are FROZEN (bodies only). `manifest.rs` is frozen except the single zero-behaviour-change extraction allowed in slice 33-2a.

## Gates

- [x] G1: Opus answers "Open questions (planner)" + edits docs in ONE commit; `security-reviewer` reviews `design.md` §1 (Helm threat model) + frozen interfaces at that commit; Opus writes `design-review.md` in the next commit (Zone B ⇒ line `Security-Design-Review: APPROVED (<model>)`). Opus self-approves `ui-ux.md` + `mockup.html` (DECISIONS #52).
- [x] G1 is the start condition for 33-1 / 33-2 / 33-3.
- [ ] G2: one review of the whole-change diff (`security-reviewer` + conformance to the approved design); at most one fix round; MED/LOW → CS-H2.

## Slices

| Slice | Scope | Zone | Lane | Model | Depends on |
|---|---|---|---|---|---|
| 33-1 | `k8x-kube::multidoc` (pure) + `k8x-kube::topology` (pure + `topology_for` fetch) bodies | B | rust | Sonnet | G1 |
| 33-2a | `MultiDocSession` batch dry-run/apply (batch gate + tickets) + topology fixes (G2-33-1 F1 perf, F2 doc, N1 root error, N2 `as_str`) + `k8x-app` commands `manifest_docs_dry_run` / `manifest_docs_apply` / `topology_get` + registration + `gen-types` + `api.ts` | B | rust | Sonnet | 33-1 (done, G2 APPROVE-WITH-NITS); **no cs-33a** |
| 33-2b | `k8x-helm` (argv, env, runner, decode, masking, tickets, slots) + `k8x-app` Helm commands (6) + registration + `gen-types` + `api.ts` | B | rust | **Opus** (process spawn + env scrub + secret masking; the planner split it out, as the original row required) | **33-2a merged** (both touch `k8x-app/src/{lib,state}.rs`, `bindings.ts`, `api.ts` — never parallel) **and Zone A change cs-33a merged into this branch** (APPROVED; Opus merges it before 33-2b starts) |
| 33-3a | UI: Helm releases (list, detail tabs, rollback/uninstall dialog, Sidebar entry, `helm.*` commands) | C | ui | Sonnet | 33-2a + 33-2b (`bindings.ts` regenerated) |
| 33-3b | UI: Topology SVG (layout, hook, panel, Inspector tabs, `topology.open`) | C | ui | Sonnet | 33-3a merged (hot files: registry, `App.tsx`) |
| 33-3c | UI: Apply-documents editor (`lib/multidoc`, `components/yaml`, `yaml.applyDocuments`) | C | ui | Sonnet | 33-3b merged (hot files: registry, `App.tsx`) |

33-2 was split by the 2026-11-21 planner follow-up into 33-2a and 33-2b (see the table); 33-3 WAS split (planner pass, slice 33-3) into 33-3a releases / 33-3b topology / 33-3c apply-documents. They run strictly SEQUENTIAL 33-3a -> 33-3b -> 33-3c: all mount from `ui/src/App.tsx` / the command registry, so they must NOT run in parallel with each other or with another change touching those hot files.

## cs-33a — Zone A change (separate, small; Opus writes, `security-reviewer` on Fable 5.2 approves, G2 before any dependent slice)

- `crates/k8x-app/Cargo.toml`: add `k8x-helm = { path = "../k8x-helm" }` (workspace path dep, no new crate). `Cargo.lock`: the matching `k8x-app` dependency line only.
- Nothing else. No capability, no permission, no `tauri.conf.json`. Needed only by the Helm half of 33-2. If it is not merged when 33-2b starts, the fallback in design §1.6 (`k8x-kube::helm`) applies (Q2).

## Allowed files (exact)

### Slice 33-1 — Zone B, rust lane (Sonnet, ~90 min)
- `crates/k8x-kube/src/multidoc.rs` — replace every `// PLACEHOLDER (red)` body; types/constants/signatures frozen. Line scanner only for `split_documents` (no YAML parsing there); `parse_document` = `manifest::parse_manifest_text` + header; `resolve_target` pure over `ClusterDiscovery`. `Debug` of `DocSlice` omits the text (manual impl already stubbed — keep it).
- `crates/k8x-kube/src/topology.rs` — bodies of `TopoKind::layer` and `build_topology`; ADD `topology_for` + private typed list decodes (design §4 "Slice 33-1 adds"); reuse `discovery::fetch_capped`, `sanitize::sanitize_capped`, `logs::is_dns1123_subdomain` (all `pub(crate)`, no edit to those files).
- `crates/k8x-kube/tests/topology_net.rs` (NEW, implementer-written; loopback fake API server in the style of `node_metrics_net.rs`): one list GET per kind with `limit=500`, namespaced paths only, a 403 kind → listed in `unavailable` and the graph still built, hostile oversized body → capped, no marker string from a hostile body in any output/Debug.
- `openspec/changes/cs-33-helm-topology/tasks.md` (tick boxes only), `openspec/changes/cs-33-helm-topology/evidence/` (NEW, EVD notes).
- NOT in this slice: any `k8x-app` / `k8x-helm` file, `lib.rs` (modules already declared), `bindings.ts`.

### Slice 33-2a — Zone B, rust lane (Sonnet, ~100 min; NO cs-33a needed)
Start: the red commits of the 2026-11-21 planner pass (`test(k8x-kube): [red] batch gate/tickets, F1 perf, N2 …`). Goal: turn `tests/multidoc_batch.rs` + `tests/topology_perf.rs` green without touching any pre-existing test.
- `crates/k8x-kube/src/multidoc.rs` — replace the `// STUB (red)` bodies of `batch_gate` and `BatchTickets` (private fields only; every public signature / constant / type is **FROZEN**), and ADD `MultiDocSession` (+ its result wire types) per design §3: `dry_run` withholds the confirm id when `batch_gate` is false, `apply` takes the batch ticket with `BatchTickets::take`, continues past failures, reports per document. Session/result types are implementer-designed (no pinned test); the pure pieces they call are pinned.
- `crates/k8x-kube/src/manifest.rs` — ONLY a `pub(crate)` extraction of the SSA request + conflict/invalid mapping, zero behaviour change (`tests/manifest*.rs` untouched and green).
- `crates/k8x-kube/src/topology.rs` — bodies only, no public type change: `TopoKind::as_str` (N2) and `Graph::id` built from it; `build_topology` health pass + cap loop O(N+E) (F1; design §4 rule 10); `topology_for` keeps the failure class per kind so a 403 on the root's kind → `K8s { Forbidden }` and any other root-kind failure → `K8s { Unknown, "root kind unavailable" }` (N1; rule 11); the synchronous build runs off the async worker (`spawn_blocking`, in `topology_for` or the glue). F2 needs no code (rule 9 documents the behaviour; the perf test asserts it).
- `crates/k8x-kube/tests/multidoc_net.rs` (NEW, implementer-written, fake API server in the style of `topology_net.rs`: dry-run all / apply per document, partial failure, Secret refused, deferred namespace, **no confirm id unless every document is Ready/Deferred (A8)**, ticket single-use, caps, no marker in output) and `crates/k8x-kube/tests/topology_root_net.rs` (NEW, implementer-written: root kind 403 → `Forbidden`, other failure → `Unknown`; non-root 403 → still `unavailable`).
- `crates/k8x-app/src/{multidoc,topology}.rs` (NEW glue: validate → `resolve_cluster(` FIRST → clone `Arc<ClusterConnection>`, release lock → delegate → `IpcError::from`; window reload/destroy and cluster disconnect call `BatchTickets::close_window` / `close_cluster`) + `crates/k8x-app/src/{lib,state}.rs` (register ONLY `manifest_docs_dry_run`, `manifest_docs_apply`, `topology_get`; hold the `BatchTickets`).
- `crates/k8x-core/tests/wire_multidoc.rs`, `wire_topology.rs` (NEW, implementer-written: boundary validation + DTO shapes, mirrors `wire_prometheus.rs`).
- `ui/src/lib/bindings.ts` (generated by `just gen-types` only), `ui/src/lib/api.ts`, `ui/src/lib/api.multidoc.test.ts`, `ui/src/lib/api.topology.test.ts` (NEW: thin wrappers).
- **Escalation amendment (Opus, 2026-11-21 ops tick):** `crates/k8x-app/src/lifecycle.rs` (two hook lines: `multidoc::stop_window_multidoc_tickets` in `stop_window_sessions`, `multidoc::stop_cluster_multidoc_tickets` in `stop_cluster_sessions`) + `crates/k8x-core/tests/multidoc_lifecycle_guard.rs` (NEW, Opus-owned, READ-ONLY guard). Closes verifier MAJOR multidoc.rs:135,144 (hooks defined, never called).
- Integrity ack **IA-33-2-a** (below). NOT in this slice: any `crates/k8x-helm/**` file, `crates/k8x-app/Cargo.toml`, `crates/k8x-core/tests/window_f1_guard.rs`.

### Slice 33-2b — Zone B, rust lane (**Opus**, ~150 min; starts only after 33-2a is merged AND cs-33a is merged into this branch)
Start: the red commit `test(k8x-helm): [red] argv/env/runner/decode/mask/session …`. Goal: replace every `// STUB (red)` body so `cargo test -p k8x-helm` is green; signatures, types, constants and `lib.rs` re-exports are **FROZEN** (design §1.3 / §1.3a / §1.3b).
- `crates/k8x-helm/src/{lib,argv,env,runner,decode,mask,session}.rs` — bodies only (private fields / helpers may be added; `HelmSession`, `HelmSlots`, `SlotGuard` private state is theirs). `crates/k8x-helm/Cargo.toml` and the `k8x-helm` lines of `Cargo.lock` are **already final** (planner pass: path dep `k8x-kube`, workspace `serde`, `serde_json`, `thiserror`, `specta` — all in `[workspace.dependencies]` and already locked, no new crate; dev-dep `k8s-openapi` `v1_36`) — no further manifest edit.
- `crates/k8x-app/src/helm.rs` (NEW glue: validate → `resolve_cluster(` FIRST → clone `Arc<ClusterConnection>`, release lock → `locate_helm` + `scrub_env` + `build_argv` + `run_capped` via `spawn_blocking` → decode / mask → `IpcError::from`; reads poll the window's cancel flag, **mutations do not (A4)**; window destroy / cluster disconnect call `HelmSession::close_window` / `close_cluster`; every read returns `{state:"available",…} | {state:"unavailable",reason,hint}`) + `crates/k8x-app/src/{lib,state}.rs` (register ONLY the six `helm_*` commands, hold `HelmSession` + `Arc<HelmSlots>`, derive `conn_id`). `HelmPlan` has no `specta::Type` (`Risk`): add a wire DTO.
- `crates/k8x-core/tests/wire_helm.rs` (NEW, implementer-written: boundary validation + DTO shapes).
- `crates/k8x-helm/tests/helm_read_slots.rs` (NEW, Opus G2 fix round: read gate caps / release / independence from mutation slots).
- `ui/src/lib/bindings.ts` (generated only), `ui/src/lib/api.ts`, `ui/src/lib/api.helm.test.ts` (NEW: thin wrappers).
- NOT in this slice: any `crates/k8x-kube/**` file (33-2a owns them), `crates/k8x-app/Cargo.toml` (cs-33a), `window_f1_guard.rs`, `helm_*.rs` tests (except `helm_read_slots.rs`, Opus G2 fix round).
- **Escalation amendment (Opus, 33-2b):** `crates/k8x-app/src/lifecycle.rs` (two hook lines: `helm::stop_window_helm_tickets` in `stop_window_sessions`, `helm::stop_cluster_helm_tickets` in `stop_cluster_sessions` — drop helm tickets and set the cancel flags of in-flight reads; same pattern as the 33-2a multidoc amendment).
- **Amendment G2-33-2b MED-1 (Opus 2026-11-21):** reads gated by a separate read cap (4 app-wide / 2 per window), mutation slots unchanged (2/1); T4 reads as: mutations ≤2/≤1, reads ≤4/≤2. Same fix round: `HelmUnavailableReason::Busy` (wire `"busy"`) added; LOW-1 masked values compact + `tooLarge` over `MAX_OUTPUT_BYTES`; LOW-2 a non-absolute `KUBECONFIG` entry fails closed before spawn; NIT-3 non-size manifest split errors ⇒ `invalidOutput`.
- **Done (Opus, 2026-11-21):** `cargo test -p k8x-helm` 101/101, wire_helm 16/16, `just check` + `BASE_REF=ad3a092 just guard` + `just ui-check` green — `evidence/EVD-cs-33-helm-topology-2b.txt`.

### Integrity ack IA-33-2-a (Opus; the implementer never edits `crates/k8x-core/tests/window_f1_guard.rs`)
Every new cluster-scoped `#[tauri::command]` (all take `window: tauri::WebviewWindow`, call `resolve_cluster(` first) must be listed in `RESOLVED`. The guard compares the found set with the expected set **both ways**, so a name added before its command exists is as red as a command added before its name: Opus adds each batch **in the integration step of its own sub-slice** (same merge as the commands; IA-32-2-a precedent) — the implementer runs `just check` minus that guard until then and says so.
- **33-2a (3):** `manifest_docs_dry_run`, `manifest_docs_apply`, `topology_get`.
- **33-2b (6):** `helm_releases_list`, `helm_release_history`, `helm_release_values`, `helm_release_manifest`, `helm_mutation_prepare`, `helm_mutation_execute`.
(No existing command in `crates/k8x-app/src` uses any of these names — checked 2026-11-21.)

### Slice 33-3 — Zone C, ui lane (Sonnet; split into 33-3a / 33-3b / 33-3c, SEQUENTIAL in that order)
Starts only after 33-2 is merged (bindings). Red tests were written by the slice-33-3 planner pass (all three sub-slices, committed `[red]`). Shared rules: no `ui/package.json`, `ui/pnpm-lock.yaml`; no Rust file and no `bindings.ts` change in any 33-3 sub-slice (NIT-7 was done by Opus before 33-3a); every new command `agentAllowed: false`; no Storage; no `dangerouslySetInnerHTML`/`innerHTML`; no hex/rgb literals (tokens only); `mock-data.ts` is append-only. Registry: new ids are PREPENDED (existing tests pin positions from the END): 33-3a indices 0-2 (`helm.releases.open`, `helm.release.rollback`, `helm.release.uninstall`), 33-3b index 3 (`topology.open`), 33-3c index 4 (`yaml.applyDocuments`). `COMMAND_ID_PATTERN` (registry.ts) must gain `helm|topology|yaml` and `CommandCategory` must gain `"Helm" | "Topology" | "YAML"` (33-3a: pattern + "Helm"; 33-3b: "Topology"; 33-3c: "YAML").

#### 33-3a — Helm releases
Allowed files:
- `ui/src/lib/helm/{helm.ts,useReleases.ts,useReleaseDetail.ts,mask.ts}` (NEW).
- `ui/src/components/helm/{ReleasesTable,ReleaseInspector,ValuesView,ManifestDocs,HistoryTable,RollbackDialog,HelmPanel}.tsx` (NEW).
- `ui/src/lib/commands/helm.ts` (NEW) + `ui/src/lib/commands/registry.ts` (import, prepend 3 ids, pattern + "Helm" category).
- `ui/src/components/shell/Sidebar.tsx` (optional `helm?: {active; onOpen}` prop, `data-testid="nav-helm"`; `buildNavTree` stays frozen).
- `ui/src/App.tsx` (mount `HelmPanel`, wire Sidebar `helm`, command handlers).
- `ui/src/lib/mock-data.ts` (append-only `HELM_*` block).
Tasks:
- [x] Implement until the 33-3a READ-ONLY tests are green; states per `ui-ux.md` section 4; detail reads are SERIALIZED (read cap 2 per window): history, then values, then manifest on demand; `unavailable{busy}` renders the busy state with Retry after `BUSY_RETRY_MS`=500 (NIT-9).
- [x] The UI pretty-prints values from compact JSON (NIT-7); keys and values are rendered as text only; no Redacted toggle (A2); rollback dialog shows the plan summary (A3); uninstall needs the exact typed release name (A8).
- [x] (Opus, before 33-3a; NOT in the worker scope) NIT-7 doc: update the `HelmValuesResult` doc comment (compact JSON, at `crates/k8x-app/src/helm.rs:96`) in `crates/k8x-app/src/helm.rs` + `just gen-types` (the `bindings.ts` diff must be comment-only).

#### 33-3b — Topology
Allowed files:
- `ui/src/lib/topology/{layout.ts,useTopology.ts}` (NEW).
- `ui/src/components/topology/{TopologyGraph,TopologyLegend,TopologyPanel}.tsx` (NEW).
- `ui/src/lib/commands/topology.ts` (NEW) + `ui/src/lib/commands/registry.ts` (import, prepend `topology.open` at index 3, "Topology" category).
- `ui/src/components/inspector/InspectorView.tsx` (optional `topology` prop, Pod tab `inspector-topology-tab`) and `ui/src/components/inspector/ObjectInspector.tsx` (optional `topology` prop, tabs `object-inspector-tabs` / `-tab-overview` / `-tab-topology`, lazy mount).
- `ui/src/App.tsx` (pass `topology` props, command handler).
- `ui/src/lib/mock-data.ts` (append-only `TOPO_*` block).
Tasks:
- [ ] Implement until the 33-3b READ-ONLY tests are green; SVG only, `<title>`/aria-label per node, text only (no HTML injection), tokens only; zero API calls before the Topology tab is selected.

#### 33-3c — Apply documents
Allowed files:
- `ui/src/lib/multidoc/{docs.ts,useBatch.ts}` (NEW).
- `ui/src/components/yaml/{ApplyDocuments,DocumentList,DocumentResult}.tsx` (NEW).
- `ui/src/lib/commands/applyDocuments.ts` (NEW) + `ui/src/lib/commands/registry.ts` (import, prepend `yaml.applyDocuments` at index 4, "YAML" category).
- `ui/src/App.tsx` (mount, command handler, wire `ManifestDocs.onOpenInEditor` to `ApplyDocuments.initialText`).
- `ui/src/lib/mock-data.ts` (append-only `MDOC_*` block).
Tasks:
- [ ] Implement until the 33-3c READ-ONLY tests are green; v1 editor is a plain `<textarea data-testid="apply-docs-text">` (not Monaco); the apply gate is non-empty AND every doc Ready or Deferred (A8); the ticket is single-use (consumed even on a rejected apply); partial failure shows "No rollback: applied documents stay applied.".

## READ-ONLY (committed red, do not edit to pass)

- `crates/k8x-kube/tests/multidoc.rs`, `crates/k8x-kube/tests/topology.rs` — pure tests of slice 33-1.
- `crates/k8x-kube/src/multidoc.rs`, `crates/k8x-kube/src/topology.rs` — frozen stubs; signatures/types/constants are the contract. **FROZEN additions of the 33-2 planner pass** (bodies only): `multidoc::{BATCH_TICKET_TTL, BATCH_TICKETS_PER_WINDOW_CAP, BATCH_TICKETS_CAP, BATCH_TICKET_ID_PREFIX, MAX_BATCH_BODY_BYTES, DocDryRun, batch_gate, BatchLimits, BatchTicket, BatchTickets::{new, with_limits, issue, take, close_window, close_cluster, len, is_empty}}` and `topology::TopoKind::as_str`.
- 33-2a: `crates/k8x-kube/tests/multidoc_batch.rs` (18), `crates/k8x-kube/tests/topology_perf.rs` (4).
- 33-2b: `crates/k8x-helm/tests/{helm_argv,helm_env,helm_runner,helm_decode,helm_mask,helm_session}.rs` (21 + 9 + 13 + 11 + 28 + 19 = 101 test fns, one of which — `fake_helm_child` in `helm_runner.rs` — is the fake-`helm` entry point, a no-op unless `K8X_FAKE_HELM_MODE` is set) and ALL of `crates/k8x-helm/src/*.rs` signatures: **FROZEN** = every `pub` item, constant, enum variant, struct field, derive and `lib.rs` re-export (design §1.3 / §1.3a / §1.3b); bodies only. `crates/k8x-helm/Cargo.toml` + the `k8x-helm` `Cargo.lock` lines are final.
- Slice 33-3 (written by the slice-33-3 planner pass; the `fixtures.ts` files are types-only data):
  - 33-3a: `ui/src/lib/helm/{fixtures.ts,helm.test.ts,mask.test.ts,useReleases.test.tsx,useReleaseDetail.test.tsx}`, `ui/src/components/helm/{ReleasesTable,ValuesView,ManifestDocs,HistoryTable,RollbackDialog,ReleaseInspector,HelmPanel}.test.tsx`, `ui/src/lib/commands/helm.test.ts`, `ui/src/components/shell/Sidebar.helm.test.tsx`.
  - 33-3b: `ui/src/lib/topology/{fixtures.ts,layout.test.ts,useTopology.test.tsx}`, `ui/src/components/topology/{TopologyGraph,TopologyLegend,TopologyPanel}.test.tsx`, `ui/src/lib/commands/topology.test.ts`, `ui/src/components/inspector/{ObjectInspector,InspectorView}.topology.test.tsx`.
  - 33-3c: `ui/src/lib/multidoc/{fixtures.ts,docs.test.ts,useBatch.test.tsx}`, `ui/src/components/yaml/{DocumentList,DocumentResult,ApplyDocuments}.test.tsx`, `ui/src/lib/commands/applyDocuments.test.ts`.

## Red status — planner pass 2026-11-21 (slice 33-1)

Run: `cargo test -p k8x-kube --test multidoc --test topology --no-fail-fast`.

| File | red / total | guards that pass on the stub by design (must stay green once implemented) |
|---|---|---|
| `tests/multidoc.rs` | 27 / 33 | `split_empty_blank_and_comment_only_texts_have_no_documents`, `parse_document_two_documents_in_one_slice_is_a_parse_error`, `resolve_unknown_kind_version_case_and_stale_group_are_unknown_kind`, `invalid_reason_wire_tokens_are_camel_case_strings`, `split_limits_constants_are_the_documented_values`, `split_documents_equals_split_documents_with_editor_limits` |
| `tests/topology.rs` | 17 / 19 | `root_errors_name_root_and_never_echo_the_name`, `topology_root_rejects_unknown_fields_and_kinds_on_the_wire` |
| **Total** | **44 / 52** | 8 guards |

`cargo clippy -p k8x-kube --all-targets --locked -- -D warnings` (the `just check` command) is clean on the stubs and the tests. Helm-sized limits (reviewer note): `split_documents_with(text, &SplitLimits)` + `SplitLimits::{EDITOR, HELM}` — 51 documents / a 1.5 MB document pass with `HELM`, still fail with `EDITOR`; `HELM` still caps 500 documents / 8 MiB and names `documents` / `text`.

Contract notes (what the tests pin; implement to these, do not read more into them):
- **Split**: only column-0 `---` / `...` split; `----`, `---x`, indented `---` are content. `--- # c` ok, `--- k: v` → `IpcValidation` that does not echo. Empty / comment-only documents skipped; `index` counts non-empty documents; `start_line` is the 1-based line of the slice's first line in the original text (leading separator ⇒ 2). CRLF → LF, BOM stripped, no `\r` in a slice. Caps: whole text > 2 MiB → error naming `text` (checked before scanning); one document > 1 MiB → `text`; > 50 non-empty documents → `documents`; exactly 50 passes.
- **Parse/header**: precedence Parse → Secret → MissingApiVersion / MissingKind → GenerateName / MissingName / InvalidName → InvalidNamespace; value returned unchanged; two documents in one slice = `Parse`; Secret refused even with namespace + `stringData` and the marker never appears in any result/`Debug`.
- **Resolve**: exact group/version/kind (case-sensitive), stale group ⇒ `UnknownKind`, needs `create` and `patch` (`VerbNotAllowed`), namespaced ⇒ document namespace else default (invalid default ⇒ `InvalidNamespace`), cluster-scoped + namespace ⇒ `ClusterScopedHasNamespace`, result passes `ResourceRef::validate`.
- **Batch helpers**: `namespace_created_earlier` counts only an EARLIER `v1`/`Namespace` of that exact name (out-of-range position ⇒ false, no panic); `duplicate_indices` lists repeats only (first occurrence never), case-sensitive, `None` ns ≠ `Some`.
- **Topology**: see design §4 rules 1–8; tests assert invariants (unique ids, endpoints exist, edges go to a higher layer, `id == "<Kind>/<name>"`, layer == `kind.layer()`) plus the named scenarios; cap test: 302 pods → exactly `MAX_TOPOLOGY_NODES` nodes, non-pod nodes survive, `kept + omitted == 302`; order-independence; wire shape camelCase with Kubernetes kind strings; `TopologyRoot` rejects unknown fields and kinds (`Node`).
- **Not pinned**: error message wording beyond naming `root` / `text` / `documents`; node/edge ordering other than determinism; `Debug` text of non-text types.

## Red status — 33-2 planner pass

2026-11-21, Windows host (cfg(unix) branches compile-checked by construction only; `helm_env` = 9 tests here, 8 on Unix). Commits: `test(k8x-helm): [red] …`, `test(k8x-kube): [red] …`, `docs(cs-33): freeze helm argv table …`. Runs: `cargo test -p k8x-helm --no-fail-fast`, `cargo test -p k8x-kube --test multidoc_batch --test topology_perf --no-fail-fast`. `cargo test -p k8x-kube -p k8x-helm --no-run` compiles; `cargo clippy -p k8x-helm -p k8x-kube --all-targets --locked -- -D warnings` clean; `cargo fmt` clean; the pre-existing suites still pass (`multidoc` 33, `topology` 19, `topology_net` 14); `Cargo.lock` gained only the `k8x-helm` dependency lines (no new `[[package]]`).

| File | red / total | guards that pass on the stub by design (must stay green once implemented) |
|---|---|---|
| **33-2a** `k8x-kube/tests/multidoc_batch.rs` | 11 / 18 | `an_empty_batch_gets_no_ticket`, `bodies_and_outcomes_must_match_one_to_one`, `gate_refuses_an_empty_batch`, `gate_refuses_when_any_document_is_not_ready_or_deferred`, `no_ticket_unless_every_document_is_ready_or_deferred` (the stub refuses everything), `constants_and_defaults_are_the_documented_values`, `doc_dry_run_wire_shape_is_internally_tagged_camel_case` |
| 33-2a `k8x-kube/tests/topology_perf.rs` | 3 / 4 | `a_realistic_busy_namespace_is_instant` |
| **33-2a total** | **14 / 22** | 8 guards |
| **33-2b** `k8x-helm/tests/helm_argv.rs` | 18 / 21 | `locate_helm_relative_only_path_finds_nothing_even_if_everything_exists`, `parse_version_rejects_everything_else`, `release_ref_wire_shape_rejects_unknown_fields` |
| 33-2b `helm_decode.rs` | 9 / 11 | `classify_failure_never_looks_past_the_drain_cap_and_handles_binary`, `reason_wire_tokens_are_camel_case_strings` |
| 33-2b `helm_env.rs` | 6 / 9 | `allowlisted_variables_pass_through_unchanged`, `kubeconfig_passes_through_so_helm_reads_the_same_files_as_the_window`, `scrub_is_idempotent` (the stub is the identity function) |
| 33-2b `helm_mask.rs` | 21 / 28 | `debug_of_masked_manifest_prints_counts_only`, `empty_and_comment_only_manifests_have_no_documents`, `nested_items_keys_of_ordinary_objects_are_not_replaced`, `placeholder_and_mask_constants_are_pinned`, `summary_carries_no_names_or_values`, `summary_of_an_empty_manifest_is_the_default`, `values_detail_has_exactly_one_variant_structure` |
| 33-2b `helm_runner.rs` | 10 / 13 | `a_missing_program_is_a_spawn_error_not_a_panic`, `debug_of_raw_output_never_prints_bytes`; `fake_helm_child` is the fake-`helm` entry point (a no-op test), not a contract test |
| 33-2b `helm_session.rs` | 18 / 19 | `default_limits_are_the_documented_constants` |
| **33-2b total** | **82 / 101** | 19 passing (18 guards + the fake-child entry) |
| **Whole pass** | **96 / 123** | |

Why they fail (intended reasons): the 33-2b stubs return `Ok(vec![])` / `None` / `Err(Spawn)` / pass-through / `Err(IpcValidation("stub"))` / `UnknownTicket`; the 33-2a stubs refuse every batch and `as_str` returns `""`; `ReleaseRef::validate` accepts everything.

F1 timing (the only non-binary result): `build_topology` on 500 Services × 500 Pods (one Deployment → ReplicaSet → 500 Pods, every Service selecting all of them ⇒ ~250 000 `Selects` edges) takes **13.9 s** on the dev profile with the shipped O(N·E) code (`topology_perf`, 2-job build, otherwise idle box); the output-contract asserts of that test PASS on the shipped code, only the budget assert fails. Budget **4 s**: an O(N+E) build is a few hundred thousand BTree operations plus ~3 label-match passes over 250 000 (service, pod) pairs — estimated well under 1.5 s at opt-level 0 — so 4 s leaves ≥ 2.5× headroom for a slow CI box and still sits at 0.29× the measured quadratic cost. (Release builds are irrelevant: `just check` runs dev.) If a linear implementation still exceeds 4 s on CI, escalate to the planner to re-measure rather than raising the bound.

Planner notes for implementers (read before touching a failing test):
- **`KUBECONFIG`**: the brief for this pass said "KUBE*/KUBECONFIG overrides removed"; design §1.2 / §1.7 / T2 say `KUBECONFIG` must PASS (helm must read the same files as the window). The tests follow the design: `KUBECONFIG` passes, every other `KUBE*` and every `HELM_*` is dropped. Opus: confirm at 33-2b start.
- **Namespace errors never echo**: `k8x_kube::resources::validate_namespace` echoes a 64-char escaped preview; `helm_argv` forbids even that (design §1.3a) — `k8x-helm` needs its own static-text check.
- **Rollback typed name**: the Rust gate pins the exact typed name for UNINSTALL (A8). Rollback is `Risk::Destructive` (A8) so the UI shows the same typed-name friction; the tests pass a typed name for rollback too, so also requiring it in Rust is allowed.
- **Runner tests** use this test binary as the fake `helm` (`--exact fake_helm_child --nocapture`, `K8X_FAKE_HELM_MODE`); libtest prints its own banner on the child's stdout, hence caps/markers, never exact output. They were verified to compile and to fail against the stub, **not** against a reference runner; if one contradicts libtest behaviour, escalate as a planner bug — do not edit the test.
- **`window_f1_guard.rs` is bidirectional** (found == expected): see IA-33-2-a above.
- `HelmPlan` is serde-only (no `specta::Type`, `Risk` has none): wire DTO needed for bindings; `HelmPlan.risk` serializes as `"destructive"`.

## Open questions (planner) — each with a recommended answer

1. **Q1 — Spawn `helm` vs read release Secrets.** **Recommend: spawn** (design §1.1): Secrets need gzip, which is not in the runtime graph (a new dependency — never) and cannot do rollback/uninstall. Fallback if the maintainer rejects spawning processes: read-only Secret route behind a maintainer-approved dependency, mutations deferred.
2. **Q2 — Where does Helm code live / is a Zone A change acceptable?** **Recommend:** `k8x-helm` crate (ARCHITECTURE, keeps process spawning out of `k8x-kube`) + the one-line Zone A change **cs-33a**; start cs-33a now so it is merged before 33-2b. Fallback `k8x-kube::helm` (no Zone A) if cs-33a slips.
3. **Q3 — Topology rendering (PLAN names React Flow + dagre/elk).** React Flow is NOT installed; adding it is a manifest change. **Recommend:** hand-laid-out layered SVG (≤ 200 nodes, 5 fixed columns by `layer`, rows in stable order, cubic edge paths, tokens only; pure `layout.ts` is unit-testable). Revisit React Flow only if pan/zoom/drag of 1000+ nodes or arbitrary layouts become requirements — its own change, maintainer approving the manifest. **Dependency question recorded here for the maintainer.**
4. **Q4 — Values detail.** **Recommend:** default `Structure` (all string/number leaves masked); one opt-in `Redacted` mode (masks sensitive keys, `env`-style `{name: DB_PASSWORD, value: …}` values whose sibling name/key is sensitive, and credential URLs; shows the rest with a warning "secrets under innocuous keys may be visible"); **never raw**; mode is session-only. If the maintainer or the `security-reviewer` wants zero exposure: ship `Structure` only (no code change beyond removing the enum variant).
15. **Q15 — CRD + custom resource in one batch.** The CR is `UnknownKind` at validation (discovery does not know the CRD yet) and blocks Apply; the frozen `DocHeader` cannot express "kind defined by an earlier document". **Recommend:** document it as a v1 limitation — the UI hint says "apply CustomResourceDefinitions first, then the resources"; a `Deferred{kind}` extension is a follow-up if users hit it.
5. **Q5 — Helm binary path setting.** **Recommend:** none in v1 (PATH lookup, absolute, no cwd); a `helm.path` setting = Zone A `k8x-config` change `cs-33b`, only if users report `helm` outside PATH.
6. **Q6 — Residual R1 (context drift) and R4 (tree kill).** **Recommend:** accept R1 with the mitigations in design §1.7 T2 (best-effort pin, like #35) and show the pinned context in every Helm mutation dialog; a server-fingerprint pre-check would need `ClusterConnection` (Zone A `client.rs`) — defer unless the `security-reviewer` rates R1 HIGH. Accept R4. **Maintainer accepts residuals** (01-workflow rule).
7. **Q7 — EndpointSlice / Endpoints nodes.** PLAN says "Service→Endpoints/Pods by selector". **Recommend:** Service→Pod by selector now (one fewer list, same answer for the common case, pod readiness already on the node); EndpointSlice nodes (and Gateway API) in a follow-up if "why is my Service empty" needs readiness-gate detail.
8. **Q8 — IA-33-2-a and the `helm` feature flag.** **Recommend:** Opus commits IA-33-2-a (classify the new commands in `RESOLVED`) before 33-2; do **not** introduce the `helm` Cargo feature flag (a manifest change with no benefit while `k8x-helm` is small).
9. **Q9 — File open / drag-drop for multi-document YAML.** Reading a user file from the webview needs a Tauri fs/dialog capability = Zone A. **Recommend:** paste/typing only in v1; file open = a later Zone A change `cs-33c` if wanted. (The Helm manifest viewer and "copy to editor" cover the Helm case.)
10. **Q10 — Apply semantics.** **Recommend:** document order, continue-on-failure with per-document results, all-Ready (or Deferred) gate before apply, no rollback, no pruning, no delete; `force` is one flag for the batch (same meaning as CS-09). Documents applied are not tracked as a "release".
11. **Q11 — Deferred dry-run.** A document in a namespace created earlier in the same text cannot be dry-run. **Recommend:** mark it `Deferred` (visible, counted, allowed) rather than failing the batch; the apply result then reports the real outcome.
12. **Q12 — Helm uninstall options.** **Recommend:** plain `helm uninstall <release>` (history removed, as Helm's default); no `--keep-history`, no `--wait`; rollback without `--wait`/`--force`/`--recreate-pods`; both typed/confirm through the existing dialog. Add options only on request.
13. **Q13 — Commit trailer.** 00-rules requires `AI-Assisted: <tool>/<model>`; every planner commit here carries both it and `Co-Authored-By` (cs-32 Q15).
14. **Q14 — `docs/vi/TASKS.md` P2-5 row.** **Recommend:** Opus updates it to "CS-33 (`cs-33-helm-topology`; Zone A `cs-33a`)" — planners must not edit TASKS.md.

### G1 answers (Opus, 2026-11-21)

- Q1 spawn `helm`: **accepted** (no gzip dependency). Q2 `k8x-helm` crate + Zone A **cs-33a**: **accepted**; fallback `k8x-kube::helm` stays valid if cs-33a slips.
- Q3 layered SVG, no React Flow: **accepted**; no package change in cs-33. A React Flow request is its own change with maintainer approval of the manifest.
- Q4 values: **accepted** `Structure` default + opt-in `Redacted` with the warning, never raw, session-only — unless the `security-reviewer` rates `Redacted` MED+; then ship `Structure` only.
- Q5 no `helm.path` setting: accepted. Q7 Service→Pod by selector: accepted. Q8 IA-33-2-a by Opus ahead of 33-2, no `helm` feature flag: accepted. Q9 paste/typing only: accepted. Q10/Q11/Q12 as recommended: accepted. Q13 both trailers: yes. Q15 CRD+CR limitation with UI hint: accepted.
- Q6 residuals R1–R4: Opus accepts them for the spec (best-effort pin, same class as #35); they gate only the Helm half (33-2b), not 33-1 / 33-2a. Listed in the maintainer report as accepted residuals; a maintainer objection moves Helm mutations behind a follow-up, reads unaffected.
- Q14: Opus updated the `docs/vi/TASKS.md` P2-5 row (5007d02).

## Definition of Done (per slice)

- Slice tests green; `just check` (Rust slices) / `just ui-check` + `just guard` (UI slice); `just guard` vs `origin/main` (test-integrity) PASS; diff contains only the slice's Allowed files.
- 33-1: `cargo test -p k8x-kube --test multidoc --test topology --test topology_net` green; guards still green; the net test proves bounded requests, namespaced paths, 403 → `unavailable`, marker absent from all output.
- 33-2a: `cargo test -p k8x-kube --test multidoc_batch --test topology_perf` green and the three pre-existing suites (`multidoc` 33, `topology` 19, `topology_net` 14) still green; `multidoc_net` proves no confirm id without an all-Ready/Deferred batch; `topology_root_net` proves N1; `just gen-types` clean (`bindings.ts` only via the generator); IA-33-2-a (3 names) green; every new command starts with `resolve_cluster(`; `git diff` touches nothing under `crates/k8x-app/capabilities`, `permissions`, `tauri.conf.json`, `crates/k8x-app/Cargo.toml`, and nothing in `crates/k8x-helm`.
- 33-2b: `cargo test -p k8x-helm` green (101 tests); `just gen-types` clean; IA-33-2-a (6 names) green; every new command starts with `resolve_cluster(`; `git diff` touches nothing under `crates/k8x-app/capabilities`, `permissions`, `tauri.conf.json` and nothing in `crates/k8x-app/Cargo.toml` except cs-33a's one line (merged separately); argv/env/runner tests prove no shell, closed template, scrubbed env, cap + timeout + kill, stderr never surfaced; masking tests prove no raw value and no Secret payload; no file name contains `redact` (A10).
- 33-3a/b/c: all three red sets are committed together, so a lower sub-slice cannot reach a fully green `just ui-check`; scope the DoD by exact path:
  - 33-3a: its own READ-ONLY files green; the only remaining vitest load failures, tsc errors and (none expected) eslint errors are in the 33-3b and 33-3c READ-ONLY files listed above; all pre-existing tests still green.
  - 33-3b: 33-3a + 33-3b files green; remaining failures only in the 33-3c READ-ONLY files.
  - 33-3c: the whole suite, `just ui-check` and `just guard` fully green.
  - Every sub-slice: every state of `ui-ux.md` section 4 in its scope has a test; light + dark; no Storage use; all commands `agentAllowed: false`; no new package. The implementer must NOT add stub modules or edit READ-ONLY files to silence the other sub-slices' errors.
- Evidence plan EVD-cs-33-* recorded (capture deferred to the first demo, DECISIONS #32).

## Planner notes


## Red status — planner pass (slice 33-3)

Run: `cd ui && npx vitest run` (interactive). Files that import a module that does not exist yet fail to LOAD (no stubs were added, per the task rules): shown as "load error; N declared" (N = `it(` count). Three test files import modules that already exist and fail at runtime (Sidebar / ObjectInspector / InspectorView: optional props missing).

| Sub-slice | File (under `ui/src/`) | red / total |
|---|---|---|
| 33-3a | `lib/helm/helm.test.ts` | load error; 9 declared |
| 33-3a | `lib/helm/mask.test.ts` | load error; 11 declared |
| 33-3a | `lib/helm/useReleases.test.tsx` | load error; 7 declared |
| 33-3a | `lib/helm/useReleaseDetail.test.tsx` | load error; 11 declared |
| 33-3a | `components/helm/ReleasesTable.test.tsx` | load error; 14 declared |
| 33-3a | `components/helm/ValuesView.test.tsx` | load error; 10 declared |
| 33-3a | `components/helm/ManifestDocs.test.tsx` | load error; 10 declared |
| 33-3a | `components/helm/HistoryTable.test.tsx` | load error; 8 declared |
| 33-3a | `components/helm/RollbackDialog.test.tsx` | load error; 17 declared |
| 33-3a | `components/helm/ReleaseInspector.test.tsx` | load error; 8 declared |
| 33-3a | `components/helm/HelmPanel.test.tsx` | load error; 7 declared |
| 33-3a | `lib/commands/helm.test.ts` | load error; 11 declared |
| 33-3b | `lib/topology/layout.test.ts` | load error; 22 declared |
| 33-3b | `lib/topology/useTopology.test.tsx` | load error; 8 declared |
| 33-3b | `components/topology/TopologyGraph.test.tsx` | load error; 14 declared |
| 33-3b | `components/topology/TopologyLegend.test.tsx` | load error; 3 declared |
| 33-3b | `components/topology/TopologyPanel.test.tsx` | load error; 11 declared |
| 33-3b | `lib/commands/topology.test.ts` | load error; 6 declared |
| 33-3c | `lib/multidoc/docs.test.ts` | load error; 13 declared |
| 33-3c | `lib/multidoc/useBatch.test.tsx` | load error; 12 declared |
| 33-3c | `components/yaml/DocumentList.test.tsx` | load error; 7 declared |
| 33-3c | `components/yaml/DocumentResult.test.tsx` | load error; 5 declared |
| 33-3c | `components/yaml/ApplyDocuments.test.tsx` | load error; 13 declared |
| 33-3c | `lib/commands/applyDocuments.test.ts` | load error; 6 declared |
| 33-3a | `components/shell/Sidebar.helm.test.tsx` | 3 red / 6 (the other 3 are absence guards that pass today and must stay green) |
| 33-3b | `components/inspector/ObjectInspector.topology.test.tsx` | 3 red / 4 |
| 33-3b | `components/inspector/InspectorView.topology.test.tsx` | 3 red / 4 |

Full run: 27 files fail (all the files above), 284 pass; 9 tests fail at runtime (the 3 + 3 + 3 above), 2730 pass (counts taken before the lint-only edit of `ObjectInspector.topology.test.tsx`, which does not change them). Every existing test still passes. `npx tsc --noEmit` reports 47 errors, ALL inside the new red test files (missing modules, or props/exports not added yet: TS2307/TS2305/TS2339/TS2322/...): expected until implemented, so `just ui-check` fails (expected) until 33-3c lands. `npx eslint` on the 27 test files + 3 `fixtures.ts`: 0 errors (checked after fixing unused vars); import-resolution lint errors, if the config has any, are expected only for not-yet-existing modules.

## Planner notes (slice 33-3)

- Registry: new ids are PREPENDED (3a: 0-2, 3b: 3, 3c: 4) because existing tests pin positions from the END; `COMMAND_ID_PATTERN` and `CommandCategory` must be extended by the sub-slices (see Allowed files).
- The 33-3c editor is pinned as a plain `<textarea>`; a Monaco wrapper may come later but must keep the test-id contract.
- `App.tsx` wiring (Helm panel mount, `onOpenInEditor` -> `initialText`) has no unit test; it is covered by the command tests and the DoD `just ui-check`.

### G1 answers — slice 33-3 split (Opus, 2026-11-21, self-approved per DECISIONS #52)
- Split 33-3a -> 33-3b -> 33-3c and the red table: APPROVED (diff 2e45b2a..b11c054 is test files + types-only fixtures + tasks.md only).
- No stubs: accepted; the per-path DoD above covers the red tsc/vitest of later sub-slices.
- NIT-7: done by Opus (comment-only `helm.rs` + `just gen-types`, comment-only `bindings.ts` diff); 33-3a touches no Rust and no `bindings.ts`.
- 33-3c editor: plain `<textarea>` in v1; Monaco later only if the test-id contract stays.
- `App.tsx` wiring (Helm panel mount, `onOpenInEditor` -> `initialText`): no unit test; checked by hand in the first-demo evidence pass (DECISIONS #32).
