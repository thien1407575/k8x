# cs-28-cluster-scoped-delete — Delete for cluster-scoped resources

- Zone: **B** (`crates/k8x-kube/src/mutation.rs`, `crates/k8x-app/src/mutation.rs`) + **C** (`ui/`); 28-5 is **Zone A** docs only
- Implementer: 28-1a/1b/2 Sonnet (frozen interfaces, Zone B); 28-3 cheap model (Zone C); 28-4 cheap model; 28-5 Claude Opus, Fable 5.2 review (DECISIONS #41). `security-reviewer` runs before merge of 28-1/28-2 (Zone B).
- New dependencies: NONE
- Wire changes: NONE (`bindings.ts` untouched; `namespace` is `""` for cluster-scoped, no new fields)

## 1. Context
CS-12 (`openspec/changes/cs-12-mutations/design.md`) pins that `supports`, `validate` and `mutation_access` refuse `namespace: None`. Those tests stay GREEN and unmodified: cluster-scoped delete is a separate entry point, so no existing test is loosened (the red tests include regression guards that the namespaced entry points still refuse). Typed `delete` confirm: DECISIONS #40.

## 2. Decisions
- **D1 Scope is proven, not claimed.** `ClusterScopeProof::verify(&ClusterDiscovery, &ResourceRef)` is pure, fail closed, private-field token. It checks: target `validate()`; `namespace` is None; exact GVR present in discovery and its group/version NOT stale; `namespaced == false`; `delete` in verbs; not protected. A namespaced kind with a missing namespace is therefore refused (`namespace`), never turned into a cluster-wide request.
- **D2 Parallel path.** `prepare_cluster_scoped(conn, owner, request, &proof, timeout)` shares the ticket store; `execute` is unchanged and still taken by `{clusterId, confirmId}` + window. The three existing Tauri commands branch inside k8x-app when `namespace` is None, using `discovery_for` (fail closed when discovery is unavailable). No new IPC commands.
- **D3 Frozen shapes.** `MutationPlan.namespace == ""`, `MutationDone.namespace == ""`; `controller`/`current_replicas` None.
- **D4 Protected objects** refused before any request: namespaces `default`, `kube-system`, `kube-public`, `kube-node-lease`; clusterroles/clusterrolebindings in group `rbac.authorization.k8s.io` named `cluster-admin` or starting `system:`. Match is on group+resource+name, ignoring version; lookalike groups are not protected. Hard refusal, no override in v1.
- **D5 RBAC preflight** `mutation_access_cluster_scoped`: one SSAR, attributes `{verb:"delete", [group], resource, name}` with NO `namespace` key; scale/restart `NotApplicable`; any failure -> `Unknown` (fail-open for display, as CS-12; the API server still authorizes).
- **D6 Defence in depth.** If the GET on the cluster path returns an object with `metadata.namespace` set, refuse (no dry-run, no ticket).
- **D7 Impact copy** derives from group+resource only (UI `clusterImpact`): namespace, crd, node, volume (persistentvolumes), webhook (validating/mutating), apiService, accessControl (clusterroles/bindings). Lookalike groups -> null.
- **D8** Cluster path accepts `Delete` only; `ForceDelete`/`Scale`/`Restart` -> `action` error, zero requests.

## 3. Frozen interfaces (Rust, `k8x_kube::mutation`; stubs committed)
```rust
pub const PROTECTED_NAMESPACES: [&str; 4];
pub fn protected_cluster_object(target: &ResourceRef) -> bool;
pub struct ClusterScopeProof { /* private target */ }
impl ClusterScopeProof {
    pub fn verify(d: &ClusterDiscovery, t: &ResourceRef) -> Result<Self, K8xError>; // IpcValidation naming: namespace|resource|action|name|<validate field>
    pub fn target(&self) -> &ResourceRef;
}
pub async fn mutation_access_cluster_scoped(conn: &ClusterConnection, proof: &ClusterScopeProof, timeout: Duration) -> MutationAccess;
impl MutationSession {
    pub async fn prepare_cluster_scoped(&self, conn: &Arc<ClusterConnection>, owner: ManifestOwner,
        request: &MutationPrepareRequest, proof: &ClusterScopeProof, timeout: Duration) -> Result<MutationPlan, K8xError>;
        // errors: `target` (request != proof), `action` (not Delete), `clusterId`; all with zero requests
}
```

## 4. Frozen interfaces (UI, `ui/src/lib/mutation/mutation.ts`; stubs committed)
```ts
export type ClusterImpact = "namespace"|"crd"|"node"|"volume"|"webhook"|"apiService"|"accessControl";
export function clusterActionsFor(target: ResourceRef): MutationKind[];       // ["delete"] if namespace null/"" else []
export function isProtectedClusterObject(target: ResourceRef): boolean;       // mirrors D4
export function clusterImpact(target: ResourceRef): ClusterImpact | null;     // D7
// accessReason("delete", clusterTarget) === "Not allowed: RBAC denies delete <resource>" (no namespace part)
// ResourceActions gains optional `scope?: "namespaced" | "cluster"` (default namespaced = CS-12 behaviour)
```
- 4.2 `ResourceActions scope="cluster"`: Delete… only; protected -> disabled + `resource-actions-protected` text "Protected: k8x does not delete system namespaces or system RBAC objects." and no access check.
- 4.3 `MutationDialog`: cluster-scope copy (kube context + kind + name, no namespace row), impact warning lines per `ClusterImpact` (copy in `ui-ux.md`), typed phrase `delete` (Q2 ruling). Dialog tests are written after the mockup approval.

## 5. Threat model (Zone B)
| Threat | Mitigation | Test |
|---|---|---|
| Namespaced object deleted as "cluster-wide" because `namespace` was omitted | scope proof from discovery (D1), stale/unknown fail closed, response-namespace check (D6) | `proof_refusals_name_the_field`, `an_object_that_comes_back_with_a_namespace...` |
| Deleting kube-system / default / cluster-admin | protected list, refused before any request (D4) | `protected_list_is_pinned`, proof refusals |
| Wrong or recreated object deleted (confirm TOCTOU) | uid precondition + exact request replay + single-use 120 s ticket bound to window/cluster | execute test, e2e uid-conflict |
| Wrong cluster/window | ticket binds window+cluster+connection (CS-12, unchanged) | `a_cluster_scoped_ticket_is_bound_to_its_window` |
| Agent/MCP triggers it | commands stay `agentAllowed:false`, `mutating:true`; no new commands | CS-12 AppWiring tests (unchanged) |
| Blast-radius surprise (Namespace/CRD/Node/webhook/RBAC) | impact warning for high-impact kinds; typed `delete` as for every delete (Q2 ruling); server dry-run first | UI tests (28-3) |
| Lockout via RBAC/webhook/APIService delete | system RBAC protected; webhooks/APIService carry an explicit warning; RBAC preflight shows denial | UI tests |
| Server text/secret leakage in errors | static error mapping, no body echo (CS-12 helpers) | `cluster_scoped_errors_are_static...` |
| Dialog says "namespace" for a node | `namespace ""` handled in copy | dialog tests |

Input trust: `ResourceRef` from UI = untrusted (re-validated, proven); discovery = cluster output = DATA, used only to *refuse*; object body = DATA.

## 6. Open questions (maintainer rulings)
Q1 protected list + no override; Q2 RULED 2026-11-19: high-impact kinds keep typed `delete` (no typed name; #40 unchanged), warning block only; Q3 RULED 2026-11-19: deleting the window's pinned namespace resets it to All namespaces with a one-line notice; Q4 palette stays closed; Q5 namespace content counts (follow-up); Q6 discovery staleness fail-closed.

## 7. Evidence plan
- EVD-cs-28-1: screenshot of the Namespace delete dialog (warning + typed `delete`) on the Kiri fixture.
- EVD-cs-28-2: screenshot of a protected-namespace disabled Delete….
- EVD-cs-28-3: e2e output (`e2e_kind_mutation_cluster_scoped_*`). Deferred until first demo (DECISIONS #32).
