# Tasks — cs-33-helm-topology (P2-5: Helm releases + topology + multi-document YAML)

Branch `ai/cc/cs-33-helm-topology` (from `p1-integration`, includes CS-30/31/32). Never push. No new dependencies, no `unsafe`, no `unwrap`/`expect`/`panic!` in production paths, static errors only, never log text/bodies/values/argv. Escalate after 2 CI failures. Any Tauri capability / permission / `tauri.conf.json` / `k8x-config` / `k8x-app/Cargo.toml` need → **stop, Zone A** (see cs-33a below).

Acceptance tests are READ-ONLY for implementers. `design.md` §3/§4 interfaces and the committed stubs `crates/k8x-kube/src/{multidoc,topology}.rs` (signatures / types / constants) are FROZEN (bodies only). `manifest.rs` is frozen except the single zero-behaviour-change extraction allowed in slice 33-2.

## Gates

- [ ] G1: Opus answers "Open questions (planner)" + edits docs in ONE commit; `security-reviewer` reviews `design.md` §1 (Helm threat model) + frozen interfaces at that commit; Opus writes `design-review.md` in the next commit (Zone B ⇒ line `Security-Design-Review: APPROVED (<model>)`). Opus self-approves `ui-ux.md` + `mockup.html` (DECISIONS #52).
- [ ] G1 is the start condition for 33-1 / 33-2 / 33-3.
- [ ] G2: one review of the whole-change diff (`security-reviewer` + conformance to the approved design); at most one fix round; MED/LOW → CS-H2.

## Slices

| Slice | Scope | Zone | Lane | Model | Depends on |
|---|---|---|---|---|---|
| 33-1 | `k8x-kube::multidoc` (pure) + `k8x-kube::topology` (pure + `topology_for` fetch) bodies | B | rust | Sonnet | G1 |
| 33-2 | `k8x-helm` crate (argv, env, runner, decode, masking, tickets) + `MultiDocSession` batch dry-run/apply + `k8x-app` commands (helm, multidoc, topology) + registration + `gen-types` + `api.ts` | B | rust | Sonnet (Opus if the planner follow-up splits Helm out) | 33-1 (blocking: defines splitter/types 33-2 uses; Zone B ⇒ security-reviewer in that review); **cs-33a G2** for the Helm commands |
| 33-3 | UI: Helm releases + Topology SVG + Apply-documents editor | C | ui | Sonnet | 33-2 (`bindings.ts` regenerated) |

33-2 is the largest slice. A planner follow-up at slice start MAY split it into **33-2a** (multidoc session + topology IPC — needs no cs-33a) and **33-2b** (Helm — needs cs-33a); 33-3 MAY split into 33-3a releases / 33-3b topology / 33-3c apply-documents (three independent components, but all mount from `ui/src/App.tsx` / the command registry ⇒ they must NOT run in parallel with each other or with another change touching those hot files).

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

### Slice 33-2 — Zone B, rust lane (Sonnet, ~120 min; may split, see above)
- `crates/k8x-helm/src/{lib,argv,env,runner,decode,mask,session}.rs` (NEW modules; `lib.rs` re-exports) + `crates/k8x-helm/Cargo.toml` (path dep `k8x-kube`; workspace deps `serde`, `serde_json`, `thiserror`, `specta` — already locked, no new crate; dev-dependency `k8s-openapi` with `features = ["v1_36"]`, as `k8x-kube` does, so a standalone `cargo test -p k8x-helm` links — the version feature is deliberately off in libs) + `Cargo.lock` (the `k8x-helm` dependency lines only) + `crates/k8x-helm/tests/*.rs` (planner follow-up writes the red core tests at slice start; implementer adds `helm_runner.rs`: re-invoke the test binary as the fake `helm` via an env-var-gated test fn — flood stdout > cap, hang > timeout, big stderr, exit codes — no `#[ignore]`).
- `crates/k8x-kube/src/multidoc.rs` — add `MultiDocSession` + batch types (design §3); `crates/k8x-kube/src/manifest.rs` — ONLY a `pub(crate)` extraction of the SSA request + conflict/invalid mapping, zero behaviour change (`tests/manifest*.rs` untouched and green); `crates/k8x-kube/tests/multidoc_net.rs` (NEW, implementer-written: dry-run all / apply per document, partial failure, Secret refused, deferred namespace, ticket single-use, caps, no marker in output).
- `crates/k8x-app/src/{helm,multidoc,topology}.rs` (NEW glue: validate → `resolve_cluster(` FIRST → clone `Arc<ClusterConnection>`, release lock → delegate → `IpcError::from`; window reload/destroy and cluster disconnect revoke tickets and cancel helm) + `crates/k8x-app/src/{lib,state}.rs` (register commands, hold sessions).
- `crates/k8x-core/tests/wire_helm.rs`, `wire_multidoc.rs`, `wire_topology.rs` (NEW, implementer-written: boundary validation + DTO shapes, mirrors `wire_prometheus.rs`).
- `ui/src/lib/bindings.ts` (generated by `just gen-types` only), `ui/src/lib/api.ts`, `ui/src/lib/api.helm.test.ts`, `api.topology.test.ts`, `api.multidoc.test.ts` (NEW: thin wrappers).
- Integrity ack **IA-33-2-a** (Opus, committed ahead of 33-2, Q8): `crates/k8x-core/tests/window_f1_guard.rs` lists every new cluster-scoped command in `RESOLVED`. The implementer does not edit this file.

### Slice 33-3 — Zone C, ui lane (Sonnet, ~150 min; may split)
Starts only after 33-2 is merged (bindings) and a planner follow-up has written its red tests at slice start.
- `ui/src/lib/helm/{helm.ts,useReleases.ts,mask.ts}` + tests; `ui/src/components/helm/{ReleasesTable,ReleaseInspector,ValuesView,ManifestDocs,HistoryTable,RollbackDialog}.tsx` + tests.
- `ui/src/lib/topology/{layout.ts,useTopology.ts}` + tests (pure layered layout: column per `layer`, row order stable, edge routing as cubic paths); `ui/src/components/topology/{TopologyGraph,TopologyLegend}.tsx` + tests (SVG only, `<title>`/`aria-label`, no HTML injection, tokens only).
- `ui/src/lib/multidoc/{docs.ts,useBatch.ts}` + tests; `ui/src/components/yaml/{ApplyDocuments,DocumentList,DocumentResult}.tsx` + tests.
- Mount points + command registration: `ui/src/App.tsx`, `ui/src/components/shell/Sidebar.tsx` ("Helm" item), `ui/src/lib/commands/{helm,topology,applyDocuments}.ts` (NEW) + registry import, `ui/src/components/inspector/InspectorView.tsx` (Topology tab for Pod) and `ui/src/components/inspector/ObjectInspector.tsx` (Topology tab for workloads / Service / Ingress) — **hot files**: must not run in parallel with another change editing `App.tsx` / the registry.
- `ui/src/lib/mock-data.ts` (append-only `HELM_*`, `TOPO_*`, `MDOC_*` blocks).
- No `ui/package.json`, `ui/pnpm-lock.yaml` or `bindings.ts` in this slice (UI-lane rule). Every command `agentAllowed: false`.

## READ-ONLY (committed red, do not edit to pass)

- `crates/k8x-kube/tests/multidoc.rs`, `crates/k8x-kube/tests/topology.rs` — pure tests of slice 33-1.
- `crates/k8x-kube/src/multidoc.rs`, `crates/k8x-kube/src/topology.rs` — frozen stubs; signatures/types/constants are the contract.
- Slice 33-2 / 33-3 tests are written by a planner follow-up at slice start (33-3 needs the generated bindings; 33-2's red core tests need the `k8x-helm` module skeleton).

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
- 33-2: `just gen-types` clean (`bindings.ts` only via the generator); IA-33-2-a inventory green; every new command starts with `resolve_cluster(`; `git diff` touches nothing under `crates/k8x-app/capabilities`, `permissions`, `tauri.conf.json` and nothing in `crates/k8x-app/Cargo.toml` except cs-33a's one line (merged separately); argv/env/runner tests prove no shell, closed template, scrubbed env, cap + timeout + kill, stderr never surfaced; masking tests prove no raw value and no Secret payload.
- 33-3: every state of `ui-ux.md` §4 has a test; light + dark; no Storage use; all commands `agentAllowed: false`; no new package.
- Evidence plan EVD-cs-33-* recorded (capture deferred to the first demo, DECISIONS #32).

## Planner notes

- Slice 33-3 UI tests are NOT written yet (they need `bindings.ts` from 33-2); when written by a headless planner they cannot be run (`vitest` is not runnable headless) — note "not run" in that pass.
- This pass wrote no UI code or UI tests, so nothing in this change is "not run" yet.
