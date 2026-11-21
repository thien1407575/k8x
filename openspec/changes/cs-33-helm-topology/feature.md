# cs-33-helm-topology — Feature description

- Surfaces: UI (IPC commands behind it; no CLI / MCP / deep link in v1)
- Depends on: CS-09/09b (manifest + SSA), CS-12/22/28 (mutation approval UX), CS-23 (window-pinned context), CS-13a (discovery)
- Source of truth: proposal.md, design.md (frozen interfaces), tests: `crates/k8x-kube/tests/{multidoc,topology}.rs` (slice 33-1; later slices' tests are written at slice start)

## 1. Goal
From one window, on its pinned cluster, a user can see Helm releases (values, rendered manifest, history) and roll back or uninstall one with the usual approval; see how a workload, Service or Ingress is wired (`Ingress → Service → Pod`, `Deployment → ReplicaSet → Pod`); and paste a multi-document YAML file, see every document validated and dry-run, and apply them with a per-document result.

## 2. Users & entry points
- Who: cluster operator / developer. Not agents (all new commands are `agentAllowed: false`).
- Entry points: sidebar **Helm** item, palette `helm.releases.open`; inspector tab **Topology** (Pod, workload, Service, Ingress) and palette `topology.open`; palette `yaml.applyDocuments` ("Apply YAML documents…"). IPC: `helm_*`, `topology_get`, `manifest_docs_*` (design §1.4).

## 3. Behaviour (numbered, testable)
**Helm**
- B1. Given `helm` is on PATH and the cluster has releases, when the user opens Helm, then a table shows name, namespace, chart, app version, status, revision, updated (current namespace by default; "all namespaces" toggle; ≤ 500 rows + "more exist" note). → test: 33-2/33-3 (to be written)
- B2. Given `helm` is not installed / unsupported version / cluster unreachable / forbidden / storage not the Secret driver, then the view shows a static reason + fix (never helm's stderr). → test: 33-2 `classify_failure`/`hint`
- B3. Release **Values** show structure with every string/number leaf `<masked>`; an opt-in "Redacted" mode additionally shows non-sensitive leaves with a warning; no raw mode exists. → test: 33-2 `mask_values`
- B4. Release **Manifest** is shown as a document list; every Secret's `data`/`stringData` values are `<masked>`; an unparsable document is replaced by a placeholder (never raw). → test: 33-2 `mask_manifest`
- B5. **History** lists revisions (revision, status, chart, app version, updated, description ≤ 256 chars). → test: 33-2 `parse_history`, 33-3 `HistoryTable`
- B6. **Rollback** to revision N: prepare shows target revision (chart/status) + the pinned context; confirm executes once; the ticket is single-use (TTL 120 s). **Uninstall** additionally requires typing the release name. Both report only ok / a static reason. → test: 33-2 session tests
- B7. Argv is a closed template with the pinned context; the webview cannot pick context, kubeconfig, flags or binary. → test: 33-2 `build_argv`, `window_f1_guard`

**Topology**
- B8. Given a root (kind + name) in a namespace, the graph shows owner chain, Services selecting its pods, Ingresses routing to those Services; nodes are coloured by health (colour + text, never colour alone). → test: `topology.rs` (17 red)
- B9. Over 200 nodes: pods are dropped first and "N pods hidden" is shown. → test: `many_pods_are_capped_pods_first_and_flagged`
- B10. A namespace is required; there is no cluster-wide graph. A kind the user may not list is shown as "not visible (permission)" while the rest renders. → test: `topology_net.rs` (33-1 implementer)
- B11. Clicking a node opens that object's inspector in the same window. → test: 33-3 `TopologyGraph` (click/Enter opens inspector of the same cluster)

**Multi-document YAML**
- B12. Pasted text with `---` separators is split by column-0 markers only; empty/comment-only documents are skipped; positions (line numbers) are shown per document. → test: `multidoc.rs` split tests
- B13. Each document is validated (parse, apiVersion/kind/name, namespace); a Secret document is refused ("Secrets are view-only"); duplicates are flagged; unknown kinds / missing create+patch verbs are reported. → test: `parse_document`, `resolve_target`, `duplicate_indices`
- B14. Dry-run runs for every document; each shows Ready (changed / created) / Invalid / Conflict / Refused / Deferred (its namespace is created by an earlier document). → test: 33-2 `multidoc_net.rs`
- B15. **Apply** is enabled only when every document is Ready or Deferred; it applies in document order, continues after a failure, and reports each document (Applied / Conflict / Invalid / Failed + static reason). No rollback, no delete, no pruning — the UI says so. → test: 33-2

## 4. Flows
Helm: open → list → select release → tabs Values / Manifest / History → History row → Rollback → dialog (context, revision, chart) → Confirm → toast + list refresh. Uninstall: release header → Uninstall → type name → Confirm. Topology: Inspector → Topology tab → graph → click node. Multi-doc: palette → editor → Validate (auto) → Dry-run → review per-document diffs → Apply → result list; Cancel/close revokes the ticket; editing the text after dry-run invalidates it.

## 5. States & data
| State | Trigger | What user sees | IPC |
|---|---|---|---|
| loading | request in flight > 200 ms | skeleton rows / spinner + Cancel for helm | — |
| empty | no releases / no graph nodes beyond root | "No Helm releases in <ns>" / "Nothing else is connected to this object" | `available` + empty |
| ok | data | tables / graph / document list | `available` |
| unavailable | helm missing, version, unreachable, forbidden, storage, timeout, too large, cancelled | reason + hint (static) + Retry | `{state:"unavailable",reason,hint}` |
| not connected | window has no connection | existing "not connected" state | `IpcError::NotFound` |
| invalid input | bad name/namespace/text | field-named message, no echo | `IpcError::Invalid` |

## 6. Errors & messages
Template *what broke + why + next step*, static strings keyed by reason token (English + Vietnamese). Never echo helm stderr/stdout, server `message`, document text, release/chart strings inside error text, or labels. Examples: `notInstalled` → "Helm was not found on PATH — install Helm 3 or 4 and restart k8x."; `clusterUnreachable` → "Helm could not reach the cluster — check the kubeconfig context '<pinned context>' (Helm reads your kubeconfig)." (the context name is the user's own pinned id, escaped).

## 7. Security & privacy notes
Fixed argv, forced context, scrubbed env, capped/timeout/killed child, stderr discarded, values masked (no raw), Secret documents masked/refused, single-use tickets bound to window + connection + target, nothing logged beyond reason tokens/counts, nothing persisted, nothing reachable by agents, no new dependency, no capability/Zone A change inside cs-33 (cs-33a only wires the crate).

## 8. Out of scope
helm install/upgrade/repo/OCI/template; reading release Secrets; non-Secret storage drivers; raw values; user-set helm path; file open/drag-drop; whole-cluster / cross-namespace topology; EndpointSlice & Gateway API; pruning, delete, rollback of applied documents; deep links / CLI bar grammar / MCP tools for any of this.

## 9. Spec conflicts / open questions
None blocking. Design choices for the maintainer/Opus are in `tasks.md` "Open questions (planner)": Q1 spawn vs Secrets, Q2 cs-33a, Q3 no graph dependency, Q4 values detail, Q6 residuals R1/R4. PLAN text "Service→Endpoints/Pods" is narrowed to Service→Pods by selector (Q7); PLAN's React Flow is not used (Q3).
