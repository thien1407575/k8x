# CS-12 — Mutations with confirm: delete / scale / rollout restart + RBAC check — design (frozen interfaces)

> Planner: Claude (task-planner), 2026-11-15. Base `0431968` (integration, CS-09 + CS-11 merged). Binding inputs:
> DECISIONS #28 (design gate), #29/#34 (window connection; agents never switch cluster), #31 (capped bodies, no new
> deps), #33 (destructive actions need UI approval; app-control never exceeds the user), #36 (no icon libs), #37/#38
> (agent gate before CS-19/20); ui-shell D5 (destructive dialog: typed name + blast radius + dry-run, no direct key,
> §177/§279), D6 (no permission ⇒ disabled + reason, never hidden), §108 (read-only profile — enforce "from CS-12");
> ipc-contract §6.3 (planned names); 03-security (`fetch_capped`, no `Client::request`, never log bodies);
> CS-09 (tickets bound to window/cluster/connection `Weak`+`ptr_eq` and window/cluster epochs, capped PATCH sender,
> static 409/422/403); CS-11 (SSAR preflight, fail-open); CS-08a D5 (`Delete`/`Backspace` never act on a row).
> kube-core 5.0.0 `Request::delete` (body = `DeleteParams` JSON, query empty) read 2026-11-15.
> Everything under "Frozen" is pinned by the committed acceptance tests.
>
> **Ruling 2026-11-15 (maintainer, DECISIONS #40):** typed confirmation is the literal word `delete`, not the object
> name (skippable by an option); scale (incl. 0) and restart need Confirm only; pod **force delete** (grace 0) is in
> scope and always needs the typed phrase `force delete`. D3, D6, §3.1, §4, §5, T4 and §8 below carry the ruling.

- Zone: **B** (12-1) + **C** (12-2). **No Zone A code** (§0). Spec-owner doc follow-ups only.
- Implementer: 12-1 → OpenCode (cheap model) on the frozen interfaces, escalate to Claude Sonnet after 2 CI
  failures; 12-2 → OpenCode after the design gate (`feature.md` + `ui-ux.md` incl. the D5 mockup, approved).
- New dependencies: **NONE**. `Cargo.lock` / `ui/package.json` unchanged.

## 0. Zones, split, implementer routing

| Stage | Part | Zone | Implementer |
|---|---|---|---|
| **12-0** | none in code. Spec-owner docs at merge: ipc-contract §30 (`resource_mutation_*`), 03-security line "writes (delete/patch) only through `mutation.rs` / `manifest.rs` capped senders" (`docs/agent/` = Zone A, Claude) | A (docs) | Claude (spec owner) |
| **12-1** | `crates/k8x-kube/src/mutation.rs` — supports matrix, SSAR access, prepare (GET + dry-run), confirm tickets, execute, static errors | B | OpenCode on `ai/oc/cs-12-1-mutations` (stacked on this branch), after the design gate |
| 12-1 | `crates/k8x-app/src/{mutation.rs,state.rs,lib.rs,commands.rs}` — 3 commands + 2 cleanup hooks | B | same branch |
| **12-2** | `ui/src/lib/mutation/mutation.ts`, `ui/src/components/mutation/{MutationDialog,ResourceActions}.tsx`, registry (3 commands), App + Inspector + ResourceTable wiring | C | OpenCode on `ai/oc/cs-12-2-ui`, stacked on 12-1 green, after the design gate |

Why no Zone A part: the confirm tickets live in Zone B `k8x-kube` exactly like CS-09 (security-reviewed, APPROVE);
`crates/k8x-agent/src/{policy,approval}/*` belong to the in-app agent that DECISIONS #33 dropped — reviving them to
host UI confirms would couple the UI to a deferred crate. `client.rs`, `auth/*`, `kubeconfig/*`, capabilities and
`tauri.conf.json` are untouched (Tauri app commands need no capability entry: no app manifest in `build.rs`).

## 1. Decisions

- **D1 — Prepare → confirm → execute (tickets).** `prepare` = validate → ONE capped GET of the object (narrow decode)
  → ONE server-side **dry-run of the exact mutation request** → issue a single-use **confirm ticket** holding the
  exact method, path, content type and body. `execute` takes only `{clusterId, confirmId}` and sends the same bytes
  without the dry-run flag. This satisfies ui-shell D5 "dry-run" (admission, RBAC, validation are evaluated before
  the dialog shows Confirm) and CS-09's T4 rule (the user confirms exactly what is sent). Ticket binding = window +
  cluster + connection identity (`Weak`, `ptr_eq`) + window/cluster epochs captured before the first await (CS-09 M1/L1
  pattern verbatim); refusals send nothing and keep the ticket; expired ⇒ discarded; every execute attempt with a
  valid ticket consumes it. **TTL 120 s** (short: the dialog is read and confirmed in one sitting; CS-09 used 10 min
  for an edit/diff session), 4/window, 16/process (evict window-oldest, then process-oldest). The IPC layer re-checks
  `state.connections[clusterId]` after prepare and revokes on mismatch.
- **D2 — RBAC preflight = display only, fail-open.** `resource_mutation_access` POSTs one SelfSubjectAccessReview per
  applicable action (pods: 1; deployments/statefulsets: 3) for the exact verb/group/resource/subresource/namespace/
  name; `allowed:false` ⇒ `denied` ⇒ button disabled + static reason (D6); any failure (non-2xx, timeout, undecodable,
  over 64 KiB, missing `allowed`) ⇒ `unknown` ⇒ enabled + "could not be checked" note. **Not fail-closed** because the
  SSAR is not the control: the API server authorizes the dry-run and the real request, and the dry-run runs before
  the confirm is offered — a denied user sees a 403 in the dialog instead of a Confirm button. Fail-closed would
  lock users out on clusters where SSAR creation is restricted or slow, with no security gain. Same rule as CS-11.
  The attributes (pinned): delete ⇒ `delete <resource>`; scale ⇒ `patch <resource>` subresource `scale`; restart ⇒
  `patch <resource>`.
- **D3 — Delete.** Any **namespaced** GVR (CS-09 `ResourceRef`, validated by `ResourceRef::validate`); cluster-scoped
  targets (namespaces, nodes, CRDs, PVs, ClusterRoles…) are refused for every action — their blast radius needs its
  own design. `DELETE <collection>/<name>`, `Content-Type: application/json`, body `DeleteOptions`
  `{propagationPolicy:"Background", preconditions:{uid:<uid from the GET>}}` (+ `dryRun:["All"]` on the dry-run only —
  kube-core puts `DeleteParams` in the body). The **uid precondition** guarantees the user deletes the object they
  reviewed, not a same-name object recreated meanwhile (StatefulSet pods, GitOps) ⇒ 409. Grace period = the object's
  default. **Force delete (ruling 2026-11-15): pods only** (`v1/pods`) — `MutationAction::ForceDelete`, the same
  request plus `gracePeriodSeconds: 0` (uid precondition and Background propagation kept), dry-run first like every
  action. A non-pod force is refused statically (`IpcValidation` naming `action`, zero requests). The ticket stores
  the exact body, so the force flag is bound to it: execute carries no action, a normal-delete ticket can never be
  sent as force (nor the reverse). Background = kubectl's default cascade. Secrets may be deleted; their GET is narrow-decoded (values never read).
- **D4 — Scale.** Only `apps/v1` `deployments | statefulsets | replicasets` (`SCALABLE`). `PATCH <collection>/<name>/scale
  ?[dryRun=All&]fieldManager=k8x`, `application/merge-patch+json`, body exactly `{"spec":{"replicas":N}}` — what
  `kubectl scale` sends. `0 ≤ N ≤ 1000` (`MAX_SCALE_REPLICAS`, fat-finger guard — Q4). No `resourceVersion`
  precondition: the target is absolute (idempotent), and status updates bump `resourceVersion` constantly (a
  precondition would fail spuriously during every rollout). `currentReplicas` = `spec.replicas` from the GET.
  HPA-managed workloads are not detected (residual R4).
- **D5 — Rollout restart.** Only `apps/v1` `deployments | statefulsets | daemonsets` (`RESTARTABLE`). **Strategic merge
  patch**, not SSA: `PATCH <collection>/<name>?[dryRun=All&]fieldManager=k8x`,
  `application/strategic-merge-patch+json`, body exactly
  `{"spec":{"template":{"metadata":{"annotations":{"kubectl.kubernetes.io/restartedAt":"<UTC RFC 3339 seconds, Z>"}}}}}`.
  Why not SSA: `kubectl rollout restart` writes the same annotation as an Update manager (`kubectl-rollout`); an SSA
  apply with `force=false` would 409 on every workload ever restarted by kubectl (CS-09 D7 lesson), and `force=true`
  would silently take ownership — a strategic merge of one annotation is what kubectl does and conflicts with nobody.
  The timestamp is taken once in `prepare` (`k8s_openapi::jiff::Timestamp::now()`, formatted `%Y-%m-%dT%H:%M:%SZ`) and
  stored in the ticket, so execute sends byte-for-byte the reviewed body. A **paused Deployment** (`spec.paused`) is
  refused after the GET (static error naming "paused", no dry-run) — kubectl refuses too.
- **D6 — Typed confirmation (ui-shell D5, ruled 2026-11-15, DECISIONS #40).** The typed text is the **literal
  word**, not the object name: **delete** (any namespaced resource) requires exactly `delete`; **force delete** (pods)
  requires exactly `force delete`; **scale (including 0) and restart** need only pressing Confirm after the dry-run
  summary (maintainer: "tất cả chỉ gõ delete, có option cho phép chỉ cần bấm confirm"; "đúng force luôn bắt gõ").
  Comparison is exact, case-sensitive, untrimmed. **Skip option:** a flag `typedDeleteConfirm` (default `true`;
  prop of `MutationDialog`, constant `true` threaded from App until CS-07 wires the setting `confirm.typedDelete`)
  lets plain delete need Confirm only; it **never** applies to force delete. **No "production-like" context
  pattern** (no special handling of prod contexts; a name regex would need a setting and DECISIONS #37 declined a
  prod-only confirm for exec). The dialog always shows context, namespace and kind/name as text (UXR-1) — that is the
  cluster-confusion control now that the typed text no longer repeats the name.
- **D7 — No direct keys; menu entries only.** Destructive actions never get a key (ui-shell D5/§279, CS-08a `rowKeys`:
  `Delete`/`Backspace` ⇒ null). The palette cannot host them (it lists only commands without required args). Entry
  points: `ResourceActions` buttons in the **pod Inspector** header (pods: Delete…) and in the **generic
  `ResourceTable`** toolbar for the selected row (deployments/statefulsets/replicasets/daemonsets and any namespaced
  kind: Delete… / Scale… / Restart…). Buttons dispatch `resource.delete|scale|restart` with `source: "menu"`.
  The merged test "no destructive or chord key does anything on a selected row" stays **unchanged** as a guard.
- **D8 — Commands.** `resource.delete` "Delete Resource…", `resource.scale` "Scale Workload…", `resource.restart`
  "Restart Workload…": category `Resource`, when `clusterConnected`, **`mutating: true`, `agentAllowed: false`**
  (#33/#38: no agent path until CS-20 ships UI approval, A1), args `TARGET_ARGS = {gvr (GVR_KEY_PATTERN, ≤ 317),
  namespace (DNS-1123 label), name (OBJECT_NAME_PATTERN, ≤ 253)}` all required, closed, `cliEquivalent: null`, no
  keybinding. Appended last to `COMMAND_IDS` (26 ids).
- **D9 — Bulk: out of scope.** `selection.ts` is single-key; multi-select needs its own selection model, and bulk
  delete needs per-item reporting + a blast-radius summary. Follow-up (cap ≤ 20, all-or-report-per-item).
- **D10 — Audit.** No persisted audit: `k8x-store` is a Zone A skeleton without SQLite (adding it = new dependency).
  The registry's in-memory audit already records every dispatch (id, source, outcome); the backend traces confirm id,
  GVR, namespace, name, action and outcome (no bodies). Persistent mutation audit = follow-up when `k8x-store` lands (Q3).
- **D11 — Read-only profile (ui-shell §108).** Blocked on CS-07 (`cluster.profiles.<ctx>.readOnly`, Zone A config,
  not built). When it lands, `ResourceActions` shows the same disabled state with reason "read-only profile" — a
  follow-up, not a gap of this change.
- **D12 — CLI-first deviation.** No `k8x delete|scale|rollout restart` in this change: the CLI has no window/ticket/
  confirm model and reads the user's context (#29 for CLI needs its own design). Follow-up.
- **D13 — Names vs ipc-contract §6.3.** The contract draft listed `resource_delete · workload_scale · workload_restart
  · auth_can_i`. The ticket model needs prepare/execute, so the commands are `resource_mutation_access` (= the
  `auth_can_i` role, scoped to one object), `resource_mutation_prepare`, `resource_mutation_execute`. Spec-owner
  updates §6.3 → new §30 at merge.

## 2. Architecture

```
UI (C)                                  k8x-app (B, glue)                      k8x-kube::mutation (B)
 Inspector / ResourceTable toolbar
  ResourceActions ──── access ────────► resource_mutation_access(clusterId,t) ► mutation_access: 1..3 SSAR POST (capped)
  [Delete…|Scale…|Restart…] (disabled+reason when denied)
  click → dispatch resource.delete|scale|restart (menu) → App opens MutationDialog (modal)
  MutationDialog ─ prepare ───────────► resource_mutation_prepare(window,req)  ► MutationSession::prepare:
                                         conn = state.connections[clusterId]      validate → GET (capped, narrow)
                                                                                  → dry-run (DELETE|PATCH) → ticket
  summary + blast radius + typed name
  Confirm ─────── execute ────────────► resource_mutation_execute(window,req)  ► MutationSession::execute: take ticket
                                                                                  → same request, no dry-run flag
```

## 3. Frozen interfaces — Rust

### 3.1 `k8x_kube::mutation` (`crates/k8x-kube/src/mutation.rs`) — pinned by `tests/mutation.rs`

```rust
pub const MUTATION_TIMEOUT: Duration = Duration::from_secs(15);   // per GET / dry-run / execute request
pub const ACCESS_TIMEOUT: Duration = Duration::from_secs(10);     // whole access check
pub const MAX_MUTATION_GET_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_MUTATION_RESPONSE_BYTES: usize = 4 * 1024 * 1024;  // 2xx bodies: drained, never decoded
pub const MAX_SSAR_RESPONSE_BYTES: usize = 64 * 1024;
pub const MAX_SCALE_REPLICAS: u32 = 1000;
pub const FIELD_MANAGER: &str = "k8x";
pub const RESTARTED_AT_ANNOTATION: &str = "kubectl.kubernetes.io/restartedAt";
pub const CONFIRM_ID_PREFIX: &str = "c-"; pub const MAX_CONFIRM_ID_LEN: usize = 64;
pub const CONFIRM_TTL: Duration = Duration::from_secs(120);
pub const CONFIRMS_PER_WINDOW_CAP: usize = 4; pub const CONFIRMS_CAP: usize = 16;
pub const MAX_CLUSTER_ID_CHARS: usize = 253;
pub const MAX_OWNER_KIND_CHARS: usize = 63; pub const MAX_OWNER_NAME_CHARS: usize = 253;
pub const OBJECT_CHANGED_HINT: &str = "the object changed since it was reviewed (updated, or deleted and recreated) — review again";
pub const SCALABLE: [(&str, &str, &str); 3];     // apps/v1 deployments, statefulsets, replicasets
pub const RESTARTABLE: [(&str, &str, &str); 3];  // apps/v1 deployments, statefulsets, daemonsets

#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum MutationAction { Delete, ForceDelete, Scale { replicas: u32 }, Restart }   // {"type":"scale","replicas":3} | {"type":"forceDelete"}
pub enum MutationKind { Delete, Scale, Restart }                        // camelCase; MutationAction::kind() (ForceDelete ⇒ Delete)
pub enum Access { Allowed, Denied, Unknown, NotApplicable }             // "allowed" | … | "notApplicable"
pub struct MutationAccess { pub delete: Access, pub scale: Access, pub restart: Access }
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MutationPrepareRequest { pub cluster_id: String, pub target: ResourceRef, pub action: MutationAction }
impl MutationPrepareRequest { pub fn validate(&self) -> Result<(), K8xError>; }
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MutationExecuteRequest { pub cluster_id: String, pub confirm_id: String }  // no target/action/params
pub struct OwnerSummary { pub kind: String, pub name: String }
pub struct MutationPlan { confirm_id, action, kind, namespace, name, controller: Option<OwnerSummary>,
                          current_replicas: Option<u32>, terminating: bool, expires_in_secs: u32 }  // camelCase
pub struct MutationDone { pub action: MutationAction, pub namespace: String, pub name: String }
pub struct MutationLimits { pub confirms_per_window: usize, pub confirms_total: usize, pub confirm_ttl: Duration } // Default = consts

pub fn supports(target: &ResourceRef, kind: MutationKind) -> bool;
pub fn supports_force_delete(target: &ResourceRef) -> bool;   // namespaced core v1 pods only
pub async fn mutation_access(conn: &ClusterConnection, target: &ResourceRef, timeout: Duration)
    -> Result<MutationAccess, K8xError>;                 // Err only on validation (zero requests)
pub struct MutationSession { /* private */ }             // Debug (never bodies), Default
impl MutationSession {
    pub fn new() -> Self; pub fn with_limits(limits: MutationLimits) -> Self;
    pub async fn prepare(&self, conn: &Arc<ClusterConnection>, owner: ManifestOwner,
                         request: &MutationPrepareRequest, timeout: Duration) -> Result<MutationPlan, K8xError>;
    pub async fn execute(&self, conn: &Arc<ClusterConnection>, window_label: &str,
                         request: &MutationExecuteRequest, timeout: Duration) -> Result<MutationDone, K8xError>;
    pub fn revoke(&self, confirm_id: &str) -> bool;
    pub fn close_window(&self, window_label: &str) -> usize; pub fn close_cluster(&self, cluster_id: &str) -> usize;
    pub fn len(&self) -> usize; pub fn is_empty(&self) -> bool;
}
```

`ManifestOwner {window_label, cluster_id}` and `ResourceRef` are reused from `k8x_kube::manifest` (no new owner type).
serde note: `deny_unknown_fields` does not reject extra keys on the parameterless `delete`/`restart` variants of an
internally tagged enum (serde limitation); nothing reads them, so nothing can be smuggled (context/cluster keys on
the request itself ARE rejected — pinned).

Rules (all pinned unless marked):

| Topic | Rule |
|---|---|
| `supports` | delete: `namespace.is_some()`; scale: `(group, version, resource) ∈ SCALABLE` && namespaced; restart: `∈ RESTARTABLE` && namespaced. Lookalikes (`extensions/v1beta1`, `apps/v1beta2`) ⇒ delete only. |
| Validation | `validate()` order: `clusterId` non-blank ≤ 253 chars → `target.validate()` (CS-09 T1, names the field) → `namespace` present (message names `namespace`) → `supports` (names `action`) → `ForceDelete` ⇒ `supports_force_delete` (names `action`) → scale `replicas ≤ MAX_SCALE_REPLICAS` (names `replicas`). `prepare` also requires `owner.cluster_id == request.cluster_id` (names `clusterId`). Zero requests on any refusal. |
| Access | Validation as above (cluster-scoped ⇒ `IpcValidation` naming `namespace`); per applicable action one `POST /apis/authorization.k8s.io/v1/selfsubjectaccessreviews` with `spec.resourceAttributes {namespace, verb, group, resource, subresource?, name}` (core: group `""`/absent; delete/restart: no subresource; scale: `subresource: "scale"`); capped read (`MAX_SSAR_RESPONSE_BYTES`); narrow decode of `status.allowed` only (`reason`/`evaluationError` drained); not applicable ⇒ `NotApplicable`, no request; the whole check bounded by `timeout` (on timeout every pending review is `Unknown`). Body built with `serde_json` (never string concat). |
| GET | ONE `discovery::fetch_capped(.., CappedGet::Get(name), None, MAX_MUTATION_GET_BYTES)`; narrow decode: `kind`, `metadata.{uid, deletionTimestamp, ownerReferences[controller==true] (kind,name)}`, `spec.{replicas, paused}` — nothing else becomes a String (Secret data is drained). Missing `uid` ⇒ `invalid response`. `kind`/owner sanitized + capped (`sanitize_capped`). |
| Force delete | `ForceDelete` = the delete request of D3 with `gracePeriodSeconds: 0` added to `DeleteOptions` (dry-run body and real body identical apart from `dryRun`); normal `Delete` never carries `gracePeriodSeconds`. Pods only; the ticket holds the exact body (execute has no action ⇒ no upgrade/downgrade); `MutationDone.action` echoes `forceDelete`. |
| Dry-run / execute requests | As D3/D4/D5. Built with `kube::core::Request` (or `http::Request`) and sent with `Client::send`; bodies read by a private capped reader (2xx ≤ 4 MiB drained and discarded; 4xx/5xx ≤ 64 KiB, `reason` token only). Queries exactly `dryRun=All&fieldManager=k8x` / `fieldManager=k8x` for PATCH (strip kube-core's `?&` artifact like CS-09); DELETE: dry-run in the body (`dryRun:["All"]`), never in the query of the real call. Never `Client::request`, typed `Api::delete/patch`, `kubectl`. |
| Errors | 409 ⇒ `K8s{Conflict, reason token, hint: OBJECT_CHANGED_HINT}`; 422 ⇒ `K8s{Unknown, "Invalid", static hint}`; other API errors ⇒ `map_kube_error` on a rebuilt `Status` with an EMPTY message (verb `delete`/`patch` for the dry-run/execute, `get` for the GET; hint names verb, resource, namespace); over-cap GET ⇒ `response too large` (no dry-run); timeout ⇒ `K8s{Unknown,"timeout"}`; paused ⇒ `IpcValidation` containing "paused". No ticket on any error. |
| Tickets | `c-<n>`; refusal message for unknown/foreign/expired = ONE static `IpcValidation` containing "confirm" (e.g. "unknown or expired confirmation — review again"); blank / > 64 chars id ⇒ `IpcValidation` naming `confirmId`. `expires_in_secs` = TTL at issue. |
| Debug/logs | `MutationSession` Debug = limits + count only. Tracing: confirm id, GVR, ns, name, action, outcome — never bodies, URLs, tokens. |

### 3.2 `k8x-app` (`crates/k8x-app/src/mutation.rs`) — commands (registered; bindings committed in `[red]`)

| Command | Args | Returns | Rules |
|---|---|---|---|
| `resource_mutation_access` | `clusterId`, `target: ResourceRef` | `MutationAccess` | `target.validate()` + namespaced first; `state.connections[clusterId]` (NotFound if absent); `mutation_access(.., ACCESS_TIMEOUT)` |
| `resource_mutation_prepare` | `window`, `request: MutationPrepareRequest` | `MutationPlan` | `request.validate()` first; connection as above; `state.mutations.prepare(conn, {window.label(), clusterId}, .., MUTATION_TIMEOUT)`; then `Arc::ptr_eq` re-check, revoke + `Invalid("cluster connection changed — review again")` on mismatch |
| `resource_mutation_execute` | `window`, `request: MutationExecuteRequest` | `MutationDone` | confirm id non-blank ≤ 64; connection by `request.cluster_id`; `state.mutations.execute(conn, window.label(), ..)` |

`AppState.mutations: Arc<MutationSession>` (eager). Hooks: `mutation::stop_window_mutation_confirms(&app, &label)` next
to both `manifest::stop_window_manifest_tickets` calls in `lib.rs`; `crate::mutation::stop_cluster_mutation_confirms`
next to both `stop_cluster_manifest_tickets` calls in `commands.rs`.

## 4. Frozen interfaces — TypeScript (12-2, Zone C)

### 4.1 `ui/src/lib/mutation/mutation.ts` — pinned by `mutation.test.ts`

Types from bindings (`MutationAccess`, `MutationAction`, `MutationDone`, `MutationPlan`); `ResourceRef` from
`lib/manifest`. `MutationKind`, `MUTATION_KINDS = ["delete","scale","restart"]`, `MUTATION_NEEDS_DESKTOP =
"Changing cluster objects needs the k8x desktop app."`, `MAX_SCALE_REPLICAS = 1000`, `PrepareArgs`, `ExecuteArgs`.

| Function | Pinned behaviour |
|---|---|
| `targetFromGvr(gvr, ns, name)` | `v/r` (core) or `g/v/r` → ref; other segment counts / empty segment → `null` |
| `actionsFor(target)` | mirrors `supports` (order delete, scale, restart; cluster-scoped → `[]`) |
| `requiredPhrase(action, typedDeleteConfirm = true)` | delete → `"delete"` (`null` when `typedDeleteConfirm` is false); forceDelete → `"force delete"` always (the option never applies); scale (any N incl. 0), restart → `null`. Constants `CONFIRM_PHRASE_DELETE`, `CONFIRM_PHRASE_FORCE` |
| `supportsForceDelete(target)` | namespaced `v1/pods` only (mirrors the backend) |
| `planSummary(plan, ctx)` | `Delete <Kind> <name> in namespace <ns> on context <ctx>`; `Force delete <Kind> <name> in namespace <ns> on context <ctx>`; `Scale … on context <ctx> from <cur> to <n> replicas` (cur null → `… to <n> replicas`); `Restart <Kind> <name> in namespace <ns> on context <ctx>` |
| `blastRadius(plan)` | in order when applicable: `Already being deleted`; delete/forceDelete+controller → `Managed by <Kind> <name> — it may be recreated`; delete (not force)+kind≠Pod → `Objects it owns are deleted too (background cascade)`; forceDelete → `Grace period 0: the pod is removed immediately, without a clean shutdown`; scale 0 → `Scaling to 0 stops every pod`; restart → `Pods are replaced one by one according to the rollout strategy` |
| `accessReason(kind, target)` | `Not allowed: RBAC denies <delete <res> \| patch <res>/scale \| patch <res>> in namespace <ns>` |
| `doneText(done)` | `Deleted` (delete and forceDelete) / `Scaled` / `Restart requested` |
| `mutationAccess`, `prepareMutation`, `executeMutation` | exact args `(clusterId, target)` / `{clusterId,target,action}` / `{clusterId,confirmId}`; typed `IpcError` rethrown verbatim; mock mode: access = `allowed` per `actionsFor` else `notApplicable`; prepare/execute reject `{kind:"invalid", message: MUTATION_NEEDS_DESKTOP}`; no IPC in mock mode |

### 4.2 Registry (frozen-contract evolution, planner edits)

`resource.delete`, `resource.scale`, `resource.restart` appended LAST to `COMMAND_IDS` (26 ids) with the D8
descriptors; **no keybinding** (cheat sheet unchanged).

### 4.3 `ui/src/components/mutation/MutationDialog.tsx` — pinned by `MutationDialog.test.tsx`

Props `{clusterId, contextName, target, kind, typedDeleteConfirm?, prepare?, execute?, onClose, onDone?}` (defaults = the adapter; `typedDeleteConfirm` default `true`).

| Element | Id | Behaviour |
|---|---|---|
| root | `mutation-dialog` | `role="dialog"`; Escape ⇒ `onClose` |
| summary | `mutation-summary` | `planSummary(plan, contextName)` as text (cluster strings never HTML) |
| blast radius | `mutation-blast` | one item per `blastRadius(plan)` line |
| replicas (scale) | `mutation-replicas` + `mutation-review` | Review disabled unless an integer 0..1000; prepare only on Review |
| typed phrase | `mutation-confirm-phrase` | only when `requiredPhrase(action, typedDeleteConfirm)` is non-null; label `Type delete to confirm` / `Type force delete to confirm` (accessible label, pinned); exact, case-sensitive, no trim |
| force (pods, kind delete) | `mutation-force` | checkbox "Force delete (grace period 0)", unchecked by default, only for `supportsForceDelete(target)`; toggling runs a NEW prepare (`forceDelete` / `delete`, new confirm id, dry-run first), Confirm disabled meanwhile; the typed field resets to the new phrase |
| confirm | `mutation-confirm` | disabled until the required phrase matches (none ⇒ enabled once the plan is ready); executes the CURRENT plan's ticket once `execute({clusterId, confirmId})` (double click ignored) |
| cancel | `mutation-cancel` | `onClose`, no execute |
| status | `mutation-status` | `role="status"`, `doneText`; then `onDone(done)` |
| error | `mutation-error` | `role="alert"`, `errorText(IpcError)`; prepare error ⇒ no confirm; execute error ⇒ confirm gone/disabled + `mutation-retry` "Review again" (new prepare) |

Delete / restart prepare once on mount. Not pinned (ui-ux decides): layout, focus trap/return, button styling
(destructive tone), expiry countdown, copy beyond the pinned strings.

### 4.4 `ui/src/components/mutation/ResourceActions.tsx` — pinned by `ResourceActions.test.tsx`

Props `{clusterId, target, checkAccess?, onAction}`. Buttons `resource-action-<kind>` ("Delete…", "Scale…",
"Restart…") per `actionsFor`; disabled while the single check is pending; `denied` ⇒ disabled +
`resource-action-<kind>-reason` (visible `accessReason`); `unknown` or a rejected check ⇒ enabled +
`resource-actions-unverified`; empty `actionsFor` ⇒ renders nothing, no check.

### 4.5 App wiring — pinned by `App.mutation.test.tsx`

- Pod inspector header renders `ResourceActions` for `v1/pods` of the inspector's pinned cluster (additive Inspector
  prop, name per ui-ux, e.g. `actions?: ReactNode`); access is checked with the window's `clusterId`.
- `ResourceTable` toolbar renders `ResourceActions` for the selected row (additive prop; implementer tests).
- Handlers `resource.delete|scale|restart` (args `{gvr, namespace, name}`, `targetFromGvr`) open ONE modal
  `MutationDialog` with `clusterId` = the window's connected cluster and `contextName` = its context; refuse
  (`unavailable`) when no cluster is connected or the tab is stale. After a delete the inspector tab may close or
  show the pod as terminating (ui-ux decides; not pinned).
- No keyboard path opens the dialog (`Delete`, `Backspace`, `Ctrl+D`, `Ctrl+K`, `Shift+D` on a selected row).

## 5. Acceptance tests (committed `[red]`)

| File | Tests | Red on stubs |
|---|---|---|
| `crates/k8x-kube/tests/mutation.rs` | 26 (23 unit/fake-API incl. 4 force-delete + 3 `e2e_kind_mutation_*`) | 22 fail; `frozen_constants_and_wire_shapes` passes (frozen in stub); e2e skip without `K8X_E2E` |
| `ui/src/lib/mutation/mutation.test.ts` | 9 (typed phrases, force matrix evolved/added) | 9 fail |
| `ui/src/components/mutation/MutationDialog.test.tsx` | 11 (4 new: skip option, force flow, force toggle back, force vs skip + non-pod) | 11 fail |
| `ui/src/components/mutation/ResourceActions.test.tsx` | 4 | 3 fail (cluster-scoped renders nothing — passes on the stub by design) |
| `ui/src/lib/commands/registry.test.ts` (1 new + 2 evolved), `registry.goto.test.ts` (1 evolved) | 4 | 4 fail |
| `ui/src/App.mutation.test.tsx` | 2 | 2 fail |

Total **56** (Rust 26, UI 30) after the 2026-11-15 ruling (original 46 verified below on `86ecdc6`; ruling commit: Rust 22 fail / 4 pass, UI 25 fail in the 4 mutation files + 1 pass by design): `cargo nextest -p k8x-kube -E 'binary(mutation)'`
18 fail / 4 pass (frozen + 3 e2e skip); rest of k8x-kube 481/481; `pnpm -C ui test --run` all suites: exactly these
23 fail (1457 pass); `tsc`, `eslint`, `cargo fmt --check`, `cargo clippy --workspace --all-targets -D warnings`
clean; `BASE_REF=0431968 just guard`: changed=21, zoneA=0, zoneB=6, test-integrity OK. Test support: `tests/support/mod.rs` route keys may be `"<METHOD> <path>?<query>"`
(exact target, wins over method/path keys) — other suites unaffected (k8x-kube 481/481).

**Evolved merged tests (planner edits):**
- `registry.test.ts` "the only mutating commands are …" → + `resource.delete|scale|restart`; "only switchContext and
  toggleTerminal are closed to agents" → + the same 3.
- `registry.goto.test.ts` (CS-16b freeze, evolved by CS-10b/CS-11/CS-09: 23 ids / 5 agent-forbidden) → 26 / 8.
- **Unchanged on purpose:** `App.inspector.test.tsx` "no destructive or chord key does anything on a selected row"
  (guard for D7), `keybindings.test.ts`, `cheatsheet.test.ts`, `rowKeys.test.ts` (no new key), palette tests
  (commands with required args never appear), `InspectorView*.test.tsx` / `ResourceTable*.test.tsx` (additive props,
  absent ⇒ unchanged render).

e2e: `just kind-up`, then `just it "-E 'test(e2e_kind_mutation)'"` — namespaces `k8x-e2e-mut-*` (recreated, deleted
with `--wait=false`); every kubectl call has `--request-timeout=20s`/`--timeout`; no image pulls needed (assertions
read API objects: `spec.replicas`, template annotation + `metadata.generation`, pod gone/terminating, ConfigMap
uid-precondition 409; pods use `registry.k8s.io/pause:3.10` `IfNotPresent` — Pending is fine). **Fixtures NOT smoke-checked on kind by the planner** (fix commit allowed if a kubectl detail
is wrong — the assertions stay).

## 6. Mini threat model (Zone B)

| # | Input / asset | Trust | Threat | Control |
|---|---|---|---|---|
| T1 | IPC `ResourceRef` / requests | untrusted webview | path injection, cluster-scoped blast radius, context smuggling | CS-09 `validate` before any request; namespaced only; `supports` allow-lists; `deny_unknown_fields` on requests; connection by `clusterId` from window state |
| T2 | Cluster choice | window state | mutating a cluster the user does not see; agent hopping (#34) | `state.connections[clusterId]`; tickets bound to window + cluster + connection `ptr_eq` + epochs; dialog shows context/namespace/kind/name; commands `agentAllowed:false`; no MCP/ACP path (A1) |
| T3 | Confirm integrity | user intent | executing something other than what was reviewed; replay; stale object | single-use ticket holding the exact request; execute has no target/action/params; TTL 120 s; uid precondition (delete); restart timestamp fixed at prepare |
| T4 | Destructive misclick | user | delete/force delete by accident | no keys; typed `delete` (skippable by option) / typed `force delete` (never skippable); scale/restart Confirm only (ruling); dry-run before Confirm; blast-radius lines; force is pods-only and a separate checkbox |
| T5 | Exhaustion | API server / webview | huge objects, ticket hoarding, slow SSAR | 4 MiB GET cap (narrow decode), 4 MiB/64 KiB response caps, 64 KiB SSAR cap, timeouts, 4/16 tickets |
| T6 | Errors / logs | — | echo of server `message`, Secret values in GET | static/token errors (MARKER tests); narrow decode never reads Secret data; no body logging |
| T7 | RBAC display | API server | misleading "allowed" | SSAR is display-only (fail-open documented); the dry-run is authorized by the API server before Confirm |

Residuals (accepted, recorded): **R1** any first-party webview can prepare/execute on any connected `clusterId` (same
as logs/exec/port-forward/apply). **R2** scale and restart have no uid/resourceVersion precondition (absolute target;
a same-name recreated workload within 120 s receives the change). **R3** fail-open access display (D2). **R4** HPA /
GitOps controllers may revert a scale (not detected). **R5** A1 gate: before CS-19/20 `resource_mutation_*` joins the
explicit agent-exclusion allowlist. **R6** no persisted audit (D10).

## 7. Evidence plan

- EVD-cs-12-1: `just it "-E 'test(e2e_kind_mutation)'"` log — mandatory.
- EVD-cs-12-2: `just check` + `just ui-check` + `just guard` logs — mandatory.
- EVD-cs-12-3: GUI video ≤ 90 s (inspector Delete… typed `delete` → terminating; Force delete checkbox → `force delete`; deployment Scale… 1→2; Restart…;
  denied button with reason) — `deferred (pre-demo)` per DECISIONS #32.

## 8. Open questions

- **Q1 — RESOLVED 2026-11-15 (maintainer, DECISIONS #40):** typed confirmation is the literal word `delete` (any
  namespaced resource), not the object name; scale (incl. to 0) and restart need only Confirm after the dry-run; no
  "production-like" context handling. Option `typedDeleteConfirm` (default true) lets plain delete need Confirm only
  (CS-12 prop, CS-07 setting `confirm.typedDelete`). Quotes: "tất cả chỉ gõ delete, có option cho phép chỉ cần bấm
  confirm".
- **Q2 — RESOLVED 2026-11-15 (maintainer):** **force delete is in scope — pods only**, `gracePeriodSeconds: 0` (+ uid
  precondition, Background), ALWAYS typing exactly `force delete` (the skip option never applies; "cho phép force
  delete pod nhưng cần gõ đủ force delete"; "đúng force luôn bắt gõ"). **Bulk delete stays out of scope for P1.**
- **Q3 (maintainer):** no persisted audit of mutations until `k8x-store` exists (in-memory registry audit + tracing
  only) — OK, or should CS-12 wait for an audit slice?
- **Q4 (maintainer):** caps — confirm TTL 120 s, 4/window, 16/process; `MAX_SCALE_REPLICAS = 1000`.
- **Q5 (spec owner, at merge):** ipc-contract §30 `resource_mutation_*` + §6.3 row update (D13); 03-security line
  (Zone A); ui-shell §181 note (no `auth_can_i` batch command — per-object access).
