# CS-22 — Workload operations: rollout status / history / undo, node cordon / uncordon / drain — design (frozen interfaces)

> Planner: Claude (task-planner), 2026-11-16. Base `5f71a87` (`ai/cc/p1-integration`, CS-12 + cs-p1-hardening merged).
> Binding inputs: DECISIONS #29/#34 (never touch kubeconfig; agents never switch cluster/context), #33/#38 (no agent
> path for writes before UI approval exists), #40 (typed confirmation style, ticket TTL/caps), #41 (Zone A = Opus +
> Fable review), #28 (design gate before UI code), #31 (capped bodies, no new deps); CS-12 design D1–D13 (ticket
> machinery reused verbatim), CS-15 (`tauri::ipc::Channel` streaming under `core:default`), `docs/agent/03-security.md`
> (raw API GETs only via `discovery::fetch_capped`; writes only via capped senders).
> Everything under "Frozen" is pinned by the committed acceptance tests.

- Zone: **B** (22-1, 22-2, 22-3) + **C** (22-4, 22-5, 22-6) + one **A (docs)** line (22-0). **No Zone A code** (§0).
- Implementer: see §0 (22-3 drain: Claude Sonnet, not a cheap model).
- New dependencies: **NONE.** `Cargo.toml` / `Cargo.lock` / `ui/package.json` unchanged (cancellation uses
  `tokio::sync`/atomics already in the tree; Eviction bodies via `serde_json`; percent-encoding of `fieldSelector`
  by a tiny private function — node names are validated DNS subdomains anyway).

## 0. Zones, slices, implementer routing

| Slice | Part | Zone | Implementer | Depends on |
|---|---|---|---|---|
| **22-0** | `docs/agent/03-security.md`: one line "writes (delete/patch/evict) only through the capped senders in `mutation.rs` (`drain.rs` calls the `pub(crate)` eviction sender; `manifest.rs` keeps its own)"; reads via `fetch_capped` | A (docs) | Claude Opus (spec owner), Fable 5.2 review | — |
| **22-1** | `crates/k8x-kube/src/rollout.rs` (status + history, pure classifier) + IPC `workload_rollout_status|history` | B | Claude Sonnet or OpenCode on `ai/oc/cs-22-1-rollout` | — |
| **22-2** | `crates/k8x-kube/src/mutation.rs`: `Undo` / `Cordon` / `Uncordon`, `ops_access`, node target relaxation; `k8x-app` `workload_ops_access`; `ui/src/lib/bindings.ts` regen + the exhaustive `switch`es in `ui/src/lib/mutation/mutation.ts` | B (+1 C file) | Claude Sonnet, Opus review | 22-1 (history lookup helpers) |
| **22-3** | `crates/k8x-kube/src/drain.rs` + `k8x-app` `node_drain_*` + state/hooks; `pub(crate)` eviction sender in `mutation.rs` | B | **Claude Sonnet** (risk), Opus review + `security-reviewer` | 22-2 |
| **22-4** | UI: `workload.ts`, rollout panel, undo dialog, cordon/uncordon, `ResourceTable` toolbar wiring, 4 registry commands | C | OpenCode/Qwen, Sonnet review | 22-1, 22-2, design gate |
| **22-5** | UI: `DrainDialog` (preview, hints, progress, cancel, summary) | C | OpenCode/Qwen, Sonnet review | 22-3, 22-4, design gate |
| **22-6** | UI: ObjectInspector header actions | C | OpenCode/Qwen | **CS-21 merged** |

Why no Zone A **code**: tickets live in Zone B `k8x-kube` exactly as CS-12 (security-reviewed). `client.rs`, `auth/*`,
`kubeconfig/*`, capabilities, `tauri.conf.json`, `k8x-store`, `k8x-config` are untouched. Drain progress uses
`tauri::ipc::Channel` (CS-15 pattern) which needs no capability entry (`core:default` only). If review finds a
capability is required after all, that becomes its own Opus/Fable slice (stop and escalate — do not edit
`crates/k8x-app/capabilities/*` from Sonnet/Qwen).

## 1. Decisions

- **D1 — Reuse, do not parallel (single-request ops).** Undo, cordon and uncordon are one request each, so they ride
  the CS-12 `MutationSession` prepare → dry-run → ticket → execute path unchanged: `MutationAction` gains
  `Undo { revision }`, `Cordon`, `Uncordon`; `MutationKind` gains `Undo`, `Cordon`; same caps (4/window, 16/process),
  TTL 120 s, binding, error hygiene. `MutationAccess` and `MutationPlan` are **not** changed (CS-12 tests build them
  by literal); the new RBAC matrix is the separate `OpsAccess` / `ops_access`, and the undo plan's details (images of
  the target revision) come from `rollout_history`, not from the plan.
- **D2 — Cluster-scoped relaxation, exactly one.** CS-12 D3 refused every action on cluster-scoped targets. CS-22
  allows **only** `Cordon`/`Uncordon` on core `v1/nodes` with `namespace: None`. Node `Delete`/`Scale`/`Restart`,
  namespaces, CRDs, PVs… stay refused (`supports_matrix` of CS-12 still passes unchanged). `MutationPrepareRequest::
  validate` order is unchanged except: `Cordon`/`Uncordon` require `namespace` to be **absent** (error names
  `namespace`) and skip the "namespace required" step; every other action keeps it.
- **D3 — Undo (kubectl `rollout undo` semantics, safer wire).** Targets: apps/v1 deployments, statefulsets,
  daemonsets (`ROLLOUT_KINDS`); `revision >= 1` (error names `revision`; "previous" is resolved by the UI from
  history, never by the backend). Prepare: capped GET (uid, `spec.paused`, `spec.template`) → capped LIST of owned
  history objects (limit 500, ≤ 8 MiB; **ownerReferences uid == the workload uid**, not just the selector) → find
  `revision`:
  - Deployment: ReplicaSet with annotation `deployment.kubernetes.io/revision == N`; template = `spec.template`
    minus the label `pod-template-hash`.
  - StatefulSet / DaemonSet: ControllerRevision with `revision == N`; `data` must be an object whose **only** key is
    `spec` whose **only** key is `template` (object); the top-level `$patch` key of the template is dropped; any
    other `$`-prefixed key anywhere in the template ⇒ refused. Anything else ⇒ refused (static error, nothing sent,
    nothing echoed).
  - Template > 256 KiB serialized ⇒ refused. Revision not found, not owned, or equal to the current template
    (compared after the same strip) ⇒ `IpcValidation` naming `revision`, **no dry-run**. Paused Deployment ⇒
    `IpcValidation` containing "paused" (as restart). DaemonSet/StatefulSet `OnDelete` is allowed (undo only edits
    the template).
  Wire: `PATCH <collection>/<name>?[dryRun=All&]fieldManager=k8x`, `Content-Type: application/json-patch+json`, body
  exactly `[{"op":"test","path":"/metadata/uid","value":<uid>},{"op":"replace","path":"/spec/template","value":<tpl>}]`.
  JSON patch **replace** (what `kubectl rollout undo` does for Deployments) so a container removed since the
  revision does not survive a merge; the `test` op binds the patch to the reviewed object (a recreated same-name
  workload fails the test ⇒ 422/409, mapped by the existing static handlers). The ticket stores the exact bytes.
- **D4 — Cordon / uncordon.** `PATCH /api/v1/nodes/<name>?[dryRun=All&]fieldManager=k8x`,
  `application/merge-patch+json`, body exactly `{"metadata":{"uid":<uid>},"spec":{"unschedulable":true|false}}`
  (uid from the prepare GET, B1 pattern). Already in the requested state ⇒ prepare still succeeds (idempotent). The
  GET is narrow: `metadata.uid`, `spec.unschedulable`; node annotations/labels are never read into a String.
- **D5 — Rollout status/history = reads, no ticket.** New module `rollout.rs`; every GET through
  `discovery::fetch_capped`; narrow decode; messages are static templates + integers (`"2 of 3 replicas updated"`) —
  cluster text (condition messages) never reaches the DTO. Image strings ≤ 512 chars, ≤ 16 per revision;
  `kubernetes.io/change-cause` ≤ 256 chars; both pass `sanitize_capped` (controls/bidi stripped). History returns the
  newest 50 revisions (`truncated` also when the LIST has a `continue` token). Live "watch" of a rollout = UI polls
  `rollout_status` (2 s while the panel is open); no new watch machinery.
- **D6 — Drain is its own session (multi-request, long, cancellable).** It cannot be "one ticket replays one
  request". `DrainSession` **mirrors** the CS-12 binding semantics (window + cluster + connection `Weak`/`ptr_eq` +
  window/cluster epochs captured before the first await, single use, refusals keep the ticket, one static refusal
  text, TTL, per-window/process caps) in `drain.rs`; extracting a shared store from the security-reviewed
  `mutation.rs` is a follow-up with Fable review (proposal Q6). Writes go through `pub(crate)` capped senders made in
  `mutation.rs` (22-3 may add `pub(crate) fn`s and one `WireKind`; it may not change any existing signature).
- **D7 — Drain prepare = preview, still safe.** (1) validate; (2) capped GET of the node (uid, `unschedulable`);
  (3) ONE capped LIST `GET /api/v1/pods?fieldSelector=spec.nodeName%3D<node>&limit=201`, all namespaces, ≤ 16 MiB,
  narrow decode (`metadata.{name,namespace,uid,deletionTimestamp,annotations[mirror],ownerReferences[controller]}`,
  `spec.volumes[].emptyDir` presence, `status.phase` — nothing else becomes a String); more than `MAX_DRAIN_PODS`
  (200) pods ⇒ `IpcValidation` containing "too many" (zero writes); (4) pure `classify_pod`; (5) server dry-run of
  the cordon PATCH (1 request); (6) for every **evictable** pod, one dry-run eviction (sequential, bounded by the
  prepare budget; 201 ⇒ `Allowed`, 429 ⇒ `Blocked`, anything else/over budget ⇒ `Unknown`); (7) ticket only when
  `blocked_count == 0`. **Every write in prepare carries the dry-run flag in BOTH the query (`?dryRun=All`) and the
  body (`deleteOptions.dryRun:["All"]`)** — an eviction that honoured only one of them would really evict (pinned by
  tests; verified on kind by `e2e_kind_drain_dry_run_eviction_leaves_the_pod_alone`, implementer must run it).
- **D8 — Classification (pure, pinned).** Priority: terminating ⇒ `SkipTerminating`; mirror pod (annotation
  `kubernetes.io/config.mirror`) ⇒ `SkipMirror`; controller kind `DaemonSet` ⇒ `SkipDaemonSet` (there is **no**
  ignore-daemonsets option: they are always skipped, evicting them is pointless); phase `Succeeded`/`Failed` ⇒
  `Evict`; no controller ⇒ `BlockedUnmanaged` unless `options.force`; any `emptyDir` volume ⇒ `BlockedEmptyDir`
  unless `options.deleteEmptydirData`; else `Evict`. The two options are independent, **default off**, and echoed in
  the plan; execute takes them from the ticket (never from the request).
- **D9 — Drain execute.** Take the ticket → register the run (cancel flag; **one running drain per cluster+node**:
  a second execute ⇒ `IpcValidation` containing "already running") → `PATCH` cordon (real, same body as the dry-run;
  failure ⇒ `Aborted`, `cordoned:false`, zero evictions) → for each frozen pod, in listing order, sequentially:
  `POST /api/v1/namespaces/<ns>/pods/<name>/eviction` (`policy/v1`, body `{"apiVersion":"policy/v1","kind":"Eviction",
  "metadata":{name,namespace},"deleteOptions":{"preconditions":{"uid":<uid>}}}`, **no dry-run flag**). Status map:
  201/200 ⇒ `Evicted`; 404 ⇒ `Gone` (success); 409 ⇒ `Changed` (uid precondition — skipped, never retried);
  **429 ⇒ retry** with doubling backoff `retry_initial` (1 s) … `retry_max` (16 s) until the overall deadline
  (`min(options.timeoutSecs or 300, 1800)` s, also capped by `limits.timeout_cap`) — pod ends `Blocked`, remaining
  pods `NotAttempted`, state `TimedOut`; **403 ⇒ `Failed` + `Aborted`** (RBAC will not improve; remaining
  `NotAttempted`); other errors ⇒ `Failed` and continue. The pod set is **frozen at prepare**: execute never lists
  pods, so a pod scheduled onto the node later is never touched; execute never sends `DELETE`, never uncordons, never
  `--force`-deletes. The node **stays cordoned** whatever the outcome (state text says so). Cancel (flag set by
  `cancel(window, id)`, `close_window`, `close_cluster`) is checked before every request and during backoff sleeps
  (poll ≤ 50 ms): no further evictions, state `Cancelled`, the in-flight pod stays `Blocked` if it was retrying.
  Final state: all `Evicted|Gone` ⇒ `Completed`; otherwise `Incomplete` (some `Changed|Blocked|Failed` without
  timeout/cancel/abort).
- **D10 — Progress.** `execute(.., on_event: &mut (dyn FnMut(DrainEvent) + Send))` calls back for `Started{total}`,
  `Cordoned`, `PodRetrying{attempt = attempts made so far}`, `PodDone{result}`, `Finished{summary}`. The `k8x-app`
  glue forwards to a `tauri::ipc::Channel<DrainEvent>` (CS-15 pattern, never the event bus); a `Channel::send` failure
  (window gone) sets the cancel flag. The command returns the final `DrainSummary` as well.
- **D11 — Typed confirmation (DECISIONS #40 style; proposal Q1).** `undo`, `cordon`, `uncordon`: Confirm only after
  the dry-run summary (like scale/restart). **`drain` is also Confirm-only, risk options included
  (maintainer ruling 2026-11-16, overrides the original typed-phrase proposal).** The dialog always shows
  context + node + the pod preview as text (cluster-confusion control, UXR-1). Drain's options live in the dialog;
  toggling an option runs a NEW prepare (new drain id, dry-runs again), Confirm disabled meanwhile.
- **D12 — No direct keys, no agent path.** Four new commands appended last to `COMMAND_IDS` (26 → 30):
  `resource.rolloutUndo` (args `TARGET_ARGS`), `resource.cordon`, `resource.uncordon`, `resource.drain` (args
  `{name}` only — closed, `OBJECT_NAME_PATTERN`; the node is cluster-scoped). All `mutating: true`,
  `agentAllowed: false`, `cliEquivalent: null`, **no keybinding**; entries via `ResourceTable` toolbar buttons (and the
  ObjectInspector header in 22-6). Rollout status/history are a panel, not commands (no agent surface; Q7).
- **D13 — IPC names** (Tauri app commands need no capability entry — no app manifest in `build.rs`):
  `workload_rollout_status(clusterId, target)`, `workload_rollout_history(clusterId, target)`,
  `workload_ops_access(clusterId, target)`, `node_drain_prepare(window, request)`, `node_drain_execute(window,
  request, onEvent)`, `node_drain_cancel(window, drainId)`. Undo/cordon/uncordon use the existing
  `resource_mutation_prepare|execute`. The connection comes from `state.connections[clusterId]` (never a context
  parameter, DECISIONS #34); `Arc::ptr_eq` re-check after prepare as CS-12 §3.2; ids shown to the UI are the only
  handle.
- **D14 — Out of scope (recorded).** CLI-first, bulk, `rollout -w` watch, waiting for pod termination, persisted audit,
  read-only profile, `kubectl drain` extras (grace period, pod selector, chunk size), pause/resume, RC/CRD scale
  (proposal Q3/Q5/Q8).

## 2. Architecture

```
UI (C)                          k8x-app (B, glue)                         k8x-kube (B)
 ResourceTable toolbar
  Rollout panel ── status ───► workload_rollout_status ──────────────► rollout::rollout_status (GET)
                 ── history ──► workload_rollout_history ─────────────► rollout::rollout_history (GET + LIST)
  buttons (access) ─ access ──► workload_ops_access ──────────────────► mutation::ops_access (SSAR)
  Undo… / Cordon… ─ prepare ──► resource_mutation_prepare ────────────► MutationSession::prepare (CS-12 path)
                  ─ execute ──► resource_mutation_execute ────────────► MutationSession::execute
  Drain… ───────── prepare ──► node_drain_prepare ───────────────────► DrainSession::prepare (preview + ticket)
         ───────── execute ──► node_drain_execute(Channel) ───────────► DrainSession::execute (cordon, evict…)
         ───────── cancel  ──► node_drain_cancel ─────────────────────► DrainSession::cancel
```

## 3. Frozen interfaces — Rust

### 3.1 `k8x_kube::rollout` (`crates/k8x-kube/src/rollout.rs`) — pinned by `tests/rollout.rs`

Constants/types/signatures are in the committed stub (constants: `ROLLOUT_TIMEOUT` 15 s, `MAX_ROLLOUT_GET_BYTES`
4 MiB, `MAX_HISTORY_LIST_BYTES` 8 MiB, `HISTORY_LIST_LIMIT` 500, `MAX_HISTORY_REVISIONS` 50,
`MAX_CHANGE_CAUSE_CHARS` 256, `MAX_REVISION_IMAGES` 16, `MAX_IMAGE_CHARS` 512, `ROLLOUT_KINDS`).

```rust
pub fn supports_rollout(target: &ResourceRef) -> bool;
pub fn classify_rollout(obs: &RolloutObservation) -> RolloutStatus;           // pure
pub async fn rollout_status(conn: &ClusterConnection, target: &ResourceRef, timeout: Duration) -> Result<RolloutStatus, K8xError>;
pub async fn rollout_history(conn: &ClusterConnection, target: &ResourceRef, timeout: Duration) -> Result<RolloutHistory, K8xError>;
```

Classification (first match wins; messages are exact):

| Kind | Rule ⇒ phase, message |
|---|---|
| Deployment | `paused` ⇒ Paused, `"Deployment is paused"` · `deadline_exceeded` ⇒ Stalled, `"progress deadline exceeded"` · `generation > observed_generation` ⇒ InProgress, `"waiting for the controller to observe the new spec"` · `updated < desired` ⇒ InProgress `"{updated} of {desired} replicas updated"` · `total > updated` ⇒ InProgress `"{total-updated} old replicas pending termination"` · `available < updated` ⇒ InProgress `"{available} of {updated} updated replicas are available"` · else Complete `"successfully rolled out"` |
| StatefulSet | `on_delete` ⇒ NotTracked `"update strategy is OnDelete"` · generation ⇒ InProgress (as above) · `ready < desired` ⇒ InProgress `"{ready} of {desired} replicas ready"` · `partition > 0`: `updated < desired-partition` ⇒ InProgress `"partitioned roll out: {updated} of {desired-partition} new pods updated"` else Complete `"partitioned roll out complete"` · `partition == 0`: `!revisions_converged` ⇒ InProgress `"waiting for the update revision to become current"` else Complete `"successfully rolled out"` |
| DaemonSet | `on_delete` ⇒ NotTracked · generation ⇒ InProgress · `updated < desired` ⇒ InProgress `"{updated} of {desired} pods updated"` · `available < desired` ⇒ InProgress `"{available} of {desired} updated pods are available"` · else Complete |

History: Deployment ⇒ `GET <ns>/replicasets` (limit 500) filtered by `ownerReferences[].uid == deployment uid` and the
revision annotation; `current` = the Deployment's own `deployment.kubernetes.io/revision`. StatefulSet ⇒
ControllerRevisions owned (uid) by it, `current` = the one named `status.updateRevision`. DaemonSet ⇒
ControllerRevisions owned by it, `current` = the highest revision. Newest first, 50 max. Errors: `IpcValidation` with zero
requests naming the field (`ResourceRef::validate` field first, then `namespace` for a cluster-scoped target, then
`resource` for an unsupported kind), mapped API errors (verb `get`/`list`, no message echo), `response too large`,
`timeout`.

### 3.2 Undo / cordon / uncordon — `crates/k8x-kube/src/mutation.rs` (pinned by `tests/workload_ops.rs`)

```rust
pub enum MutationAction { Delete, ForceDelete, Scale { replicas: u32 }, Restart,
                          Undo { revision: u64 }, Cordon, Uncordon }   // {"type":"undo","revision":3} | {"type":"cordon"} | {"type":"uncordon"}
pub enum MutationKind   { Delete, Scale, Restart, Undo, Cordon }       // Uncordon.kind() == Cordon
```

`supports`: `Undo` ⇒ namespaced and `∈ ROLLOUT_KINDS`; `Cordon` ⇒ exactly `("", "v1", "nodes")` with
`namespace == None`; Delete/Scale/Restart unchanged (nodes ⇒ false). `validate` additions: undo `revision >= 1`
(names `revision`); `supports` failure names `action`; cordon with a namespace names `namespace`. Zero requests on any
refusal. Request shapes: D3/D4 (the committed tests pin methods, paths, queries, content types and bodies).
`WireKind` gains `PatchJson` (undo) and a node merge variant (private to `mutation.rs`).

### 3.3 `ops_access`

```rust
pub struct OpsAccess { pub undo: Access, pub cordon: Access, pub drain: Access }   // camelCase; separate from MutationAccess
pub async fn ops_access(conn: &ClusterConnection, target: &ResourceRef, timeout: Duration) -> Result<OpsAccess, K8xError>;
```

Rules: `target.validate()`; rollout target ⇒ `undo` = SSAR `patch <resource>` (group, namespace, name exact), `cordon`/`drain`
`NotApplicable`; node (`v1/nodes`, `namespace None`) ⇒ `cordon` = SSAR `patch nodes` (name exact), `drain` = AND of
`patch nodes`, `list pods` (all namespaces: no namespace attribute), `create pods/eviction` (all namespaces) — any
`Denied` ⇒ `Denied`, all `Allowed` ⇒ `Allowed`, else `Unknown`; the `patch nodes` review is shared (3 SSARs per node);
anything else ⇒ all `NotApplicable`, no request. Same rules as CS-12 D2: capped 64 KiB, fail-open `Unknown`, whole
check bounded by `timeout`; `Err` only on validation (zero requests).

### 3.4 `k8x_kube::drain` (`crates/k8x-kube/src/drain.rs`) — pinned by `tests/drain.rs`

Constants/types/signatures are in the committed stub (`DRAIN_ID_PREFIX "d-"`, `DRAIN_TICKET_TTL` 300 s, caps 2/window
8/process, `MAX_DRAIN_PODS` 200, `MAX_DRAIN_LIST_BYTES` 16 MiB, `DRAIN_PREPARE_TIMEOUT` 30 s, `DRAIN_REQUEST_TIMEOUT` 15 s,
`DRAIN_DEFAULT_TIMEOUT_SECS` 300, `DRAIN_MAX_TIMEOUT_SECS` 1800, retry 1 s … 16 s, `MIRROR_POD_ANNOTATION`).

```rust
pub fn classify_pod(pod: &PodFacts, options: &DrainOptions) -> PodDisposition;   // pure, D8
impl DrainPrepareRequest { pub fn validate(&self) -> Result<(), K8xError>; }     // clusterId → node → timeoutSecs
impl DrainSession {
    pub fn new() -> Self; pub fn with_limits(limits: DrainLimits) -> Self;
    pub async fn prepare(&self, conn: &Arc<ClusterConnection>, owner: ManifestOwner,
                         request: &DrainPrepareRequest, timeout: Duration) -> Result<DrainPlan, K8xError>;
    pub async fn execute(&self, conn: &Arc<ClusterConnection>, window_label: &str, request: &DrainExecuteRequest,
                         on_event: &mut (dyn FnMut(DrainEvent) + Send)) -> Result<DrainSummary, K8xError>;
    pub fn cancel(&self, window_label: &str, drain_id: &str) -> bool;   // true iff a drain of THIS window is running
    pub fn revoke(&self, drain_id: &str) -> bool;
    pub fn close_window(&self, window_label: &str) -> usize;            // drops tickets, cancels running drains
    pub fn close_cluster(&self, cluster_id: &str) -> usize;
    pub fn len(&self) -> usize; pub fn is_empty(&self) -> bool;
}
```

Rules table:

| Topic | Rule |
|---|---|
| Validation | `clusterId` non-blank ≤ 253 → `node` (object-name rules; names `node`) → `options.timeoutSecs ∈ 1..=1800` (names `timeoutSecs`); `prepare` also requires `owner.cluster_id == request.cluster_id` (names `clusterId`). `deny_unknown_fields` on every request/option struct (no context/kubeconfig/cluster/namespace keys). Zero requests on refusal. |
| Plan | `drain_id: Some` iff `blocked_count == 0`; `evict_count + skip_count + blocked_count == pods.len()`; `pods` in listing order; `expires_in_secs = ticket_ttl`; plan never contains cluster text beyond sanitized pod names/namespaces. |
| Tickets | `d-<n>`; ≤ 64 chars id (`drainId` named on blank/long); unknown/foreign/expired = ONE static `IpcValidation` containing "confirm"; refusals send nothing and keep the ticket; every valid execute consumes it; per-window cap evicts the window-oldest. |
| Writes | cordon PATCH (D4 body) and evictions (D9 body) only; sender = capped `pub(crate)` helpers of `mutation.rs`; response bodies drained/capped (2xx 4 MiB, errors 64 KiB, `reason` token only); every request bounded by `DRAIN_REQUEST_TIMEOUT`. |
| Errors in summary | `Failed` carries no text — only the outcome token; server `message`, URLs and bodies never appear in events, summary, Debug or logs (MARKER tests). |
| Debug/logs | `DrainSession` Debug = counts only. Tracing (in `k8x-app` glue): drain id, node, counts, outcome tokens — never pod specs, bodies, tokens. |

### 3.5 `k8x-app` glue — slices 22-1/22-2/22-3 (no test targets; logic stays in the domain crates)

`workload_*` commands validate with the domain functions first, then use `state.connections[clusterId]` (NotFound if
absent). `AppState` gains `pub drains: Arc<k8x_kube::drain::DrainSession>` (eager); hooks next to the CS-12 ones:
window close/reload ⇒ `drains.close_window`, cluster close/reconnect ⇒ `drains.close_cluster`. `node_drain_execute`
spawns no detached task: it awaits `DrainSession::execute` inside the command future, forwards events to the
`Channel`, and sets the cancel flag (via `cancel`) when `Channel::send` fails.

## 4. Frozen interfaces — TypeScript (22-4 / 22-5, Zone C)

### 4.1 `ui/src/lib/workload/workload.ts` — pinned by `workload.test.ts`

Hand-written wire types mirror the Rust DTOs until `just gen-types` emits them (then swap to the generated types; no
field changes). Constants: `WORKLOAD_NEEDS_DESKTOP = "Workload operations need the k8x desktop app."`,
`DRAIN_MAX_TIMEOUT_SECS = 1800`. (No typed drain phrase — maintainer ruling 2026-11-16, proposal "Đã chốt".)

| Function | Pinned behaviour |
|---|---|
| `nodeTarget(name)` | `{group:"",version:"v1",resource:"nodes",namespace:null,name}` |
| `rolloutSupported(t)` | namespaced apps/v1 deployments\|statefulsets\|daemonsets only |
| `opsActionsFor(t, unschedulable?)` | rollout kinds ⇒ `["undo"]`; nodes: `false` ⇒ `["cordon","drain"]`, `true` ⇒ `["uncordon","drain"]`, unknown ⇒ `["cordon","uncordon","drain"]`; else `[]` |
| `requiredDrainPhrase(o)` | always `null` — drain is Confirm-only, risk options included (ruling 2026-11-16) |
| `requiredOpsPhrase(a)` | undo / cordon / uncordon ⇒ `null` |
| `rolloutBadge(s)` | complete ⇒ ok `Rolled out`; inProgress ⇒ progress `Rolling out: <message>`; stalled ⇒ warn `Stalled: <message>`; paused ⇒ warn `Paused`; notTracked ⇒ muted `Not tracked (OnDelete)` |
| `revisionLabel(r)` | `#<n>` + ` <images, ", ">` + ` — <changeCause>` + ` (current)` (each part only when present) |
| `undoSummary(t, kind, rev, ctx)` | `Undo <Kind> <name> in namespace <ns> on context <ctx> to revision <n>` + ` (<images>)` when any |
| `cordonSummary(k, node, ctx)` | `Cordon node <n> on context <ctx>` / `Uncordon node …` |
| `drainPodLine(p)` | `ns/name — will be evicted` (+ ` (a PodDisruptionBudget blocks it right now; k8x retries)` when `pdb == blocked`) · `skipped (DaemonSet pod\|static pod\|already terminating)` · `blocked (not managed by a controller; needs Force)` · `blocked (uses emptyDir; needs Delete emptyDir data)` |
| `drainBlockerHints(plan)` | per blocked pod: `ns/name is not managed by a controller — enable "Force" to evict it (it will not be recreated)` / `ns/name uses emptyDir — enable "Delete emptyDir data" to evict it (its data is lost)` |
| `drainSummaryText(s)` | completed ⇒ `Drain complete: <n> pod(s) evicted. Node stays cordoned.` (n = evicted+gone); other states ⇒ `Drain <incomplete\|cancelled\|timed out\|aborted>: <e> evicted, <r> not evicted. Node stays cordoned.`; aborted with `cordoned == false` ⇒ `Drain aborted: the node could not be cordoned. Nothing was evicted.` |
| `opsAccessReason(k, t)` | undo ⇒ `Not allowed: RBAC denies patch <resource> in namespace <ns>`; cordon/uncordon ⇒ `… patch nodes`; drain ⇒ `… patch nodes, list pods, create pods/eviction` |
| `opsAccess`, `rolloutStatus`, `rolloutHistory`, `prepareDrain`, `cancelDrain` | exact args `(clusterId, target)` ×3 / `{clusterId,node,options}` / `(drainId)`; typed `IpcError` rethrown verbatim; mock mode: access = `allowed`/`notApplicable` per `opsActionsFor`, the rest reject `{kind:"invalid", message: WORKLOAD_NEEDS_DESKTOP}`, no IPC |

`executeDrain(args, onEvent)` (Channel wiring) and the components are implementer-tested at the design gate; the
adapter for it is not pinned here because `Channel` needs the generated bindings.

### 4.2 Registry (frozen-contract evolution, planner edits at the design gate)

`resource.rolloutUndo`, `resource.cordon`, `resource.uncordon`, `resource.drain` appended LAST to `COMMAND_IDS`
(26 → 30), `mutating: true`, `agentAllowed: false`, no keybinding (D12). This evolves three merged tests
(`registry.test.ts` ×2, `registry.goto.test.ts` ×1: counts 26→30, mutating set, agent-forbidden 8→12); the planner
performs that edit in a separate `test(cs-22): evolve registry [red]` commit **when the design gate opens** (not in
this change's first red commit, to keep merged suites green until then). Cheat sheet, palette and `rowKeys` tests stay
unchanged.

### 4.3 Components (design gate)

`RolloutPanel`, `UndoDialog` (reuse `MutationDialog` shell where possible), `NodeActions`, `DrainDialog`: layout,
states and copy are decided by `feature.md` + `ui-ux.md` (designer writes, Claude reviews, DECISIONS #28). Pinned by
behaviour in this document only: D11 typed phrases, option toggle ⇒ new prepare, Confirm disabled until the phrase
matches exactly (case-sensitive, untrimmed), Cancel button live during execute, summary text from
`drainSummaryText`, cluster strings rendered as text nodes only, no keyboard path opens any of these dialogs
(`Delete`, `Backspace`, `Ctrl+D`, `Shift+D` on a selected row stay inert — the merged guard test is unchanged).

## 5. Acceptance tests (committed `[red]`)

| File | Tests | Red on stubs |
|---|---|---|
| `crates/k8x-kube/tests/rollout.rs` | 14 (13 unit/fake-API + 1 e2e kind) | 12 fail; frozen-constants test passes; e2e skips |
| `crates/k8x-kube/tests/workload_ops.rs` | 18 (16 unit/fake-API + 2 e2e kind) | 15 fail; 2 e2e skip without `K8X_E2E` (pass); frozen-shape test passes |
| `crates/k8x-kube/tests/drain.rs` | 18 (17 unit/fake-API + 1 e2e kind) | 16 fail; frozen-constants test passes; e2e skips |
| `ui/src/lib/workload/workload.test.ts` | 10 | all 10 fail |

Total **60** (Rust 50, UI 10): **53 red**, 7 green by design (3 frozen-surface tests, 4 e2e that skip without
`K8X_E2E`). Verified: `cargo nextest run -p k8x-kube` (whole crate) ⇒ 583 run, 540 pass, **43 fail** (exactly the new
red tests; CS-12 `mutation.rs` and every other suite green); `pnpm -C ui exec vitest run src/lib/workload` ⇒ 10/10 fail.
Shared test-support change (additive, other suites unaffected): `crates/k8x-kube/tests/support/mod.rs`: several
routes with the SAME key now answer successive requests in order (the last repeats) for 429-then-201 flows; unique
keys behave exactly as before (no new pub item, no `#[allow]`).
e2e (`K8X_E2E=1`, `just it`): cordon→uncordon round-trip with a revert guard, undo on a Deployment, and the dry-run
eviction inertness probe; **the kind node is never drained by a test** (`justfile` is Zone A; a drain e2e on a
single-node kind would evict system pods). Fixtures are **not** smoke-checked on kind by the planner (a fix commit is
allowed if a kubectl detail is wrong; assertions stay).

**Evolved merged tests:** none in this change's first red commit (CS-12 suites are untouched — see D1/D2). Pending at
the design gate: the registry evolution of §4.2.

## 6. Mini threat model (Zone B)

| # | Input / asset | Trust | Threat | Control |
|---|---|---|---|---|
| T1 | IPC targets / requests | untrusted webview | path injection, cluster-scoped blast radius, context smuggling, wrong node | `ResourceRef::validate`; `supports`/`supports_rollout` allow-lists; node relaxation only for Cordon/Uncordon on `v1/nodes`; `deny_unknown_fields`; node name validated before it enters a path or `fieldSelector`; connection from `clusterId` of window state |
| T2 | Drain scope | user intent | evicting more than reviewed; pods that appear later; unmanaged/emptyDir data loss | pod set (ns/name/uid) frozen at prepare; execute never lists; eviction `preconditions.uid`; blockers prevent the ticket; both risk options default off (explicit checkboxes, Confirm-only per 2026-11-16 ruling); DaemonSet/mirror/terminating always skipped |
| T3 | PDB / availability | cluster policy | bypassing PDBs (`delete` instead of evict), retry storms | Eviction API only (never `DELETE`, no force-delete); 429 retried with bounded doubling backoff inside a hard deadline; one drain per node; sequential evictions |
| T4 | Confirm integrity | user intent | executing something other than reviewed; replay; stale object | single-use tickets bound to window + cluster + connection `ptr_eq` + epochs; execute carries no target/options; TTL; uid `test`/precondition on undo/cordon; undo patch stored byte-exact |
| T5 | Cluster-supplied template / revision data (undo) | untrusted cluster data | smuggling fields into a PATCH via `ControllerRevision.data` (replicas, metadata, `$patch` directives), huge templates, foreign owners | `data` must be `{spec:{template}}` only; other `$` directives refused; 256 KiB template cap; ownerReferences uid check; template stripped of `pod-template-hash`; body built with `json!` from decoded values, never concatenated |
| T6 | Cancel / lifetime | user, app | drain keeps running after window close; node left in a surprising state | `close_window`/`close_cluster`/`Channel` failure cancel; cancel checked before each request and in backoff; node stays cordoned and the summary says so (never silently uncordoned) |
| T7 | Exhaustion | API server / webview | huge pod/RS lists, ticket hoarding, slow servers | caps: GET 4 MiB, LIST 8 MiB / 16 MiB, `limit=` on LISTs, ≤ 200 pods, ≤ 50 revisions, 64 KiB SSAR/error bodies, timeouts everywhere, 2/8 drain tickets |
| T8 | Errors / logs | — | echo of server `message`, annotations, Secret-ish text | static/token errors (MARKER tests on every suite); narrow decodes (annotations other than the mirror key never read); plans/summaries carry only sanitized names + enums |
| T9 | RBAC display | API server | misleading "allowed" | SSAR display-only, fail-open as CS-12 D2; the dry-runs (cordon + every eviction) are authorized by the API server before Confirm is offered |
| T10 | Agent reach | other agents | an agent evicting pods or undoing rollouts | all four commands `agentAllowed:false`; no MCP/ACP path in this change (DECISIONS #33/#34/#38) |

Residuals (accepted, recorded): **R1** any first-party webview can prepare/execute on any connected `clusterId` (same
as CS-12 R1); **R2** `OnDelete` workloads are not tracked by status; **R3** HPA/GitOps controllers may revert an undo or
reschedule drained pods — the blast-radius text says "may be recreated/reverted"; **R4** eviction acceptance (201) is
reported as `Evicted` without waiting for termination (Q3); **R5** the eviction dry-run assumes the API server honours
`dryRun` for Eviction creates — verified by the kind e2e probe, implementer must run it before 22-3 review.

## 7. Evidence plan (docs/agent/04-evidence.md; DECISIONS #32: GUI evidence `deferred (pre-demo)`)

- EVD-cs-22-1: video ≤ 90 s — rollout status → history → Undo… on a Deployment (fixture cluster).
- EVD-cs-22-2: video ≤ 60 s — Cordon… / Uncordon… on a node (denied state screenshot with RBAC-restricted user).
- EVD-cs-22-3: video ≤ 90 s — Drain… preview (skipped DaemonSet/mirror pods, blocker hints), PDB retry, Cancel, summary,
  on a **throwaway multi-node kind cluster** the maintainer creates (not CI; `justfile` is Zone A).
- Automated evidence (mandatory): `just check`, `just ui-check`, `just guard`, `just it` log excerpts in the PR.
- Capture method: manual on the fixture cluster; AI-agent features: none (no agent path).
