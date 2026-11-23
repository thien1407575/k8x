# CS-37 — Design: Safe cluster (read-only guard per cluster)

Inputs (binding): `proposal.md`, `feature.md`, `ui-ux.md`, `design-review.md` (APPROVED @ bd5a484, OQ-37-1..9 as recommended), DECISIONS #54 (amends #40(1)), #29 (never write the kubeconfig), #34 (cluster per window), #41 (Zone A: Opus writes, Fable reviews).

Not a security boundary: RBAC and credentials are unchanged. It is a guard against mistakes that the backend enforces, so a UI bug or a stale tab cannot write.

## 0. Slices

| Slice | Zone | Lane | Implementer | Depends on | Summary |
|---|---|---|---|---|---|
| 37-1 | **A** | Rust | Claude Opus writes; `security-reviewer` on Fable 5.2 (#41) | — | `k8x-config::safe_cluster`: keys, detector, precedence, pure guard, store read/write, audit record, list builder |
| 37-2 | **B** | Rust | Sonnet `implementer`; `security-reviewer` before merge | 37-1 | App guard wired into the 12 write commands; `IpcError::SafeCluster`; `safe_cluster_list/set/set_auto_detect`; session teardown on flag-on; audit sink; `just gen-types` |
| 37-3a | C | UI | cheap model / Sonnet | 37-2 (bindings) | `ui/src/lib/safeCluster/*`, api adapter, bottom-bar item, Settings › Clusters, titlebar/tab mark |
| 37-3b | C | UI | cheap model / Sonnet | 37-3a | Disabled actions with reason everywhere, read-only YAML, terminal/exec refusal + notice, refusal banner, bulk bar (after CS-35 35-8) |

37-3a can start its pure modules (`sourceText`, `writeGate`) in parallel with 37-1 because they use the local `types.ts` mirror; wiring to `bindings.ts` waits for 37-2.

## 1. Decisions (planner, inside the approved scope)

- **D-1 Storage outside `SettingKey`.** `safeCluster.autoDetect` (bool, default `true`) and `safeCluster.overrides` (object: context name -> bool) are flat root keys of the existing `settings.json` (per-user config dir, same file, same atomic/comment-preserving writer, same trust checks). They are **not** `SettingKey`s and not fields of `SettingsPatch`/`Settings`, because:
  - `config_set` / `config_reset` (including reset-all `keys: []`) would otherwise clear or flip the flag without the `cluster.safe.*` audit;
  - CS-35 pins `SettingKey::ALL.len() == 13` with a fixed tail order (merge conflict).
  `parse_settings` treats both keys as known (no `UnknownKey` warning). Only `set_safe_cluster_override` / `set_safe_cluster_auto_detect` write them. See OQ-A1.
- **D-2 Fail closed.** Missing file or missing keys = defaults. An invalid value (wrong type, empty / control-char / > 253-char key, > 512 entries), a corrupt file, an oversized or untrusted file = `SafeClusterLoad::Invalid`; the guard then refuses writes on **every** cluster (`reason: configInvalid`), and Settings › Clusters shows every row safe with source "config invalid". No set call writes on top of an invalid config (the user fixes `settings.json`).
- **D-3 cluster_id == context name.** The guard keys on the resolved `cluster_id` (the kube context name, CS-23). Detection also reads the kubeconfig cluster name, captured at `cluster_connect` from `k8x_kube::kubeconfig::list_contexts()`. The kubeconfig is read only; nothing is ever written into it (#29).
- **D-4 One in-memory index in the app.** `AppState.safe_cluster: std::sync::Mutex<SafeClusterIndex>` holds the last `SafeClusterLoad` plus `context -> Option<kube cluster name>` for connected contexts. It is refreshed at app start (lazy, first use), after every successful safe-cluster set, and at `cluster_connect`. The guard is a sync read of this index: no file I/O, no await, no network on the hot path. A missing context entry or a poisoned lock refuses (`unavailable`).
- **D-5 Guard order.** In each GUARDED command: boundary validation -> `crate::window::resolve_cluster(...)` -> `crate::safe_cluster::require_writable(&state, &cluster_id)?` -> anything else (connection lookup, ticket stores, runtimes, `.await`). The guard checks the **resolved** id, never the client claim. Prepare **and** execute are both guarded (a ticket prepared before the flag turned on cannot execute after).
- **D-6 Flag-on teardown (OQ-37-1).** When a context becomes safe (set, reset, or auto-detect on), 37-2 closes for that cluster id: pod exec sessions (`pod_execs.close_cluster`), terminals whose context equals it (new `context` field in `terminal::SessionOwner`), and revokes pending tickets (`mutations`, `manifests`, `multidocs`, `helm`, `drains` `close_cluster`). In-flight requests are not recalled (design-review). Port-forwards and watches/logs stay.
- **D-7 Audit.** One JSON line per effective change in `<audit_dir>/cluster-safe.jsonl` (rotating 4 MiB, same sink style as `secret-reveal`). `event` = resulting state (`cluster.safe.set` if safe after, `cluster.safe.clear` if not). `via` = `manual` | `reset` | `autoDetect`; `context` = name, or `null` for `autoDetect` (one line per toggle, not per cluster). No other fields (no kubeconfig data, no user). No-op changes (same effective value) write no line.
- **D-8 Agents (OQ-37-7).** CS-19/CS-20 are on hold. Carry-forward, same as `secret_reveal`: when the MCP/ACP surfaces land, the safe state is exposed read-only in cluster info and `safe_cluster_set` / `safe_cluster_set_auto_detect` are `agentAllowed: false` and absent from MCP tool lists. 37-3a registers the UI commands (`cluster.toggleSafe`, `settings.openClusters`) with `agentAllowed: false`.

## 2. Frozen interface — `crates/k8x-config/src/safe_cluster.rs` (37-1, Zone A)

Stub committed in the red commit; 37-1 replaces bodies only. Pinned by `crates/k8x-config/tests/safe_cluster.rs`.

```rust
pub const SAFE_CLUSTER_AUTO_DETECT_KEY: &str = "safeCluster.autoDetect";
pub const SAFE_CLUSTER_OVERRIDES_KEY: &str = "safeCluster.overrides";
pub const SAFE_CLUSTER_MAX_OVERRIDES: usize = 512;
pub const SAFE_CLUSTER_MAX_NAME_LEN: usize = 253; // chars
pub const SAFE_CLUSTER_AUDIT_FILE_NAME: &str = "cluster-safe.jsonl";
pub const SAFE_CLUSTER_AUDIT_MAX_BYTES: u64 = 4 * 1024 * 1024;

#[serde(rename_all = "camelCase")] pub enum NameSource { Context, Cluster }
#[serde(rename_all = "camelCase")] pub struct NameMatch { pub source: NameSource, pub token: String }

pub fn detect_token(name: &str) -> Option<String>;                      // §2.1
pub fn detect(context_name: &str, kube_cluster: Option<&str>) -> Option<NameMatch>; // context first

#[derive(Default)] // Default MUST be auto_detect = true (manual impl)
pub struct SafeClusterConfig { pub auto_detect: bool, pub overrides: BTreeMap<String, bool> }

#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SafeSource { Auto { matched: NameMatch }, ManualOn,
    ManualOff { #[serde(rename = "wouldMatch")] would_match: Option<NameMatch> },
    NotFlagged, ConfigInvalid }
pub struct SafeState { pub safe: bool, pub source: SafeSource }
pub fn evaluate(cfg: &SafeClusterConfig, context_name: &str, kube_cluster: Option<&str>) -> SafeState;

pub enum SafeClusterLoad { Loaded(SafeClusterConfig), Invalid }
#[serde(rename_all = "camelCase")] pub enum SafeClusterReason { Flagged, ConfigInvalid, Unavailable }
pub struct SafeClusterRefusal { pub context_name: String, pub reason: SafeClusterReason }
pub fn require_writable(load: Option<&SafeClusterLoad>, context_name: &str, kube_cluster: Option<&str>)
    -> Result<(), SafeClusterRefusal>;

pub fn validate_context_name(name: &str) -> Result<(), ConfigError>;
pub fn load_safe_cluster(store: &SettingsStore) -> SafeClusterLoad;
pub fn set_safe_cluster_override(store: &SettingsStore, context_name: &str, value: Option<bool>)
    -> Result<SafeClusterConfig, ConfigError>;
pub fn set_safe_cluster_auto_detect(store: &SettingsStore, enabled: bool) -> Result<SafeClusterConfig, ConfigError>;

pub enum SafeAuditEvent { Set, Clear }          // as_str(): "cluster.safe.set" / "cluster.safe.clear"
pub enum SafeAuditVia { Manual, Reset, AutoDetect }
pub struct SafeClusterAuditRecord<'a> { pub event: SafeAuditEvent, pub context: Option<&'a str>, pub via: SafeAuditVia }
impl SafeClusterAuditRecord<'_> { pub fn json_line(&self, unix_ms: u64) -> String; }

#[serde(rename_all = "camelCase")] pub struct SafeClusterEntry { pub context_name: String, pub kube_cluster: Option<String>, pub state: SafeState }
#[serde(rename_all = "camelCase")] pub struct SafeClusterList { pub auto_detect: bool, pub config_invalid: bool, pub entries: Vec<SafeClusterEntry> }
pub fn build_list(load: &SafeClusterLoad, contexts: &[(String, Option<String>)]) -> SafeClusterList;

#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SafeClusterSetRequest { pub context_name: String, pub safe: Option<bool> }
```

### 2.1 Token rule (feature.md §3)
Split on every character that is not ASCII alphanumeric; lower-case each token; a token matches when it is `prod`, `prd`, `production`, or `prod`/`prd` followed by one or more ASCII digits only. Return the first matching token (lower-cased). No substring match (`product`, `reproduce`, `preprod`, `prodx`, `prod2a` do not match).

### 2.2 Precedence
`overrides[context]` (true => `ManualOn`; false => `ManualOff { would_match: detect(..) }`, computed even when auto-detect is off) > `auto_detect && detect(..)` => `Auto` > `NotFlagged`. Overrides are keyed by **context name** only (OQ-37-2).

### 2.3 Guard
`None` => `Unavailable`; `Invalid` => `ConfigInvalid`; `evaluate(..).safe` => `Flagged`; else `Ok`. `context_name` in the refusal = the input.

### 2.4 Store
- `load_safe_cluster` reads through the same trust/size/JSONC path as `SettingsStore::load` and never writes or backs up.
- Setters: take the same advisory path as `apply` (load raw, verify, `set_path_preserve`/`remove_key_preserve` on the root key only, atomic write, 0600). They refuse when the current safe-cluster config is `Invalid`, when the name fails `validate_context_name`, or when a **new** key would exceed 512 entries (updating an existing key at the cap is allowed). `None` removes the key; removing the last override leaves `{}` or removes the root key (implementer's choice; the test reads back through `load_safe_cluster`).
- The settings directory holds only `settings.json` after these calls (no extra files).
- `settings.rs` change: `parse_settings` must not warn `UnknownKey` for the two root keys; `SettingsStore::apply` / `reset` must keep them byte-for-byte (they already keep unknown root keys; pinned by test).

### 2.5 Audit line
`{"ts":<unix_ms>,"event":"cluster.safe.set|cluster.safe.clear","context":<string|null>,"via":"manual|reset|autoDetect"}` — exactly these keys, one line, no trailing newline, built with `serde_json` (escaping).

## 3. Zone B — app wiring (37-2)

### 3.1 New `crates/k8x-app/src/safe_cluster.rs`
```rust
pub struct SafeClusterIndex { /* load: Option<SafeClusterLoad>, clusters: HashMap<String, Option<String>> */ }
pub(crate) fn require_writable(state: &AppState, cluster_id: &str) -> Result<(), IpcError>; // sync; delegates to k8x_config::safe_cluster::require_writable(
pub(crate) fn record_connected(state: &AppState, context_name: &str, kube_cluster: Option<String>);
#[tauri::command] #[specta::specta] pub async fn safe_cluster_list(state) -> Result<SafeClusterList, IpcError>;
#[tauri::command] #[specta::specta] pub async fn safe_cluster_set(app, state, request: SafeClusterSetRequest) -> Result<SafeClusterList, IpcError>;
#[tauri::command] #[specta::specta] pub async fn safe_cluster_set_auto_detect(app, state, enabled: bool) -> Result<SafeClusterList, IpcError>;
```
- `safe_cluster_list` enumerates kubeconfig contexts (`list_contexts` in `spawn_blocking`, same as `cluster_list_contexts`) and calls `build_list`.
- Set commands: validate -> take `settings.write_lock` -> compute old effective states -> write audit lines for each effective change (weakening: audit **before** the write and abort on audit failure; strengthening: write first, audit best-effort with a `tracing::warn!` without names) -> store setter in `spawn_blocking` -> refresh index -> teardown (D-6) for every context that became safe -> broadcast via a helper in `settings.rs` (`emit_safe_cluster_changed`, payload-free; the f1 test bans `.emit(` outside `settings.rs`).
- These commands take a context **name** (Settings acts on any kubeconfig context, not only the window's). They are classified `SAFE_CLUSTER_SETTINGS` in `window_f1_guard.rs` and NOT_GUARDED in `safe_cluster_guard.rs` (turning the flag off must stay possible).

### 3.2 `IpcError`
New variant `SafeCluster { context_name: String, reason: SafeClusterReason }` (serde `kind: "safeCluster"`). `context_name` is the kube context (cluster key, not secret). `From<SafeClusterRefusal>`.

### 3.3 GUARDED commands (12) — exact list, pinned by `crates/k8x-config/tests/safe_cluster_guard.rs`
`resource_manifest_dry_run`, `resource_manifest_apply`, `resource_mutation_prepare`, `resource_mutation_execute` (covers delete/scale/restart/rollback/cordon/uncordon/force delete), `node_drain_prepare`, `node_drain_execute`, `manifest_docs_dry_run`, `manifest_docs_apply`, `helm_mutation_prepare`, `helm_mutation_execute`, `pod_exec_open`, `terminal_open`.

Not guarded: reads (incl. `resource_mutation_access`, `workload_ops_access`, rollout status/history, helm reads, `secret_reveal` under CS-24 rules), logs, watches, port-forward (allowed, OQ-37-2/proposal), session-scoped writes (`pod_exec_write`, `terminal_write`, `node_drain_cancel` — their sessions are torn down by D-6), settings/layout/window commands.

Dry-run is guarded too: server-side dry-run is a write-path request and the UI disables it (ui-ux §2(c)).

### 3.4 Mini threat model (Zone A/B)
| Threat | Mitigation |
|---|---|
| UI bug / stale tab / devtools call sends a write to a safe cluster | Backend guard first in every write command (D-5); inventory test fails if a new write command is unclassified |
| Client claims another cluster id to dodge the flag | Guard runs on the `resolve_cluster` result (window binding), not the claim |
| Ticket prepared before flag-on executes after | Execute is guarded too; tickets revoked on flag-on (D-6) |
| Open shell keeps writing after flag-on | Terminals and pod execs closed on flag-on; `*_open` guarded |
| `config_reset` / `config_set` silently drop the flag | Keys outside `SettingKey`/`SettingsPatch` (D-1); pinned by test |
| Tampered/corrupt `settings.json` disables the flag | Invalid => every cluster refuses (D-2); untrusted file => Invalid |
| Huge overrides map / odd keys (DoS, log injection) | 512 entries, 253 chars, no control chars; audit via serde_json |
| Guard state lost (poisoned lock, connect race) | Missing entry / poison => `Unavailable` refusal |
| Audit tampering / leakage | Context name only, value-free; weakening is fail-closed on audit failure |
| Kubeconfig modified | Never written (#29); read via existing `list_contexts` only |
| Agent turns the flag off | Set commands `agentAllowed:false`, absent from MCP/ACP (D-8) |

Residual risks: a later successful `config_set` on a **corrupt** file follows the existing CS-07 path (backup + rewrite) and drops `safeCluster.*` (OQ-A3). The flag is a mistake guard; a user with file access can edit it.

## 4. Zone C — UI (37-3a/b)

- `ui/src/lib/safeCluster/types.ts` local mirror; 37-3a re-points to `bindings.ts` types.
- Bottom-bar item (`components/statusbar/SafeClusterItem.tsx`, rendered next to `PortForwardBadge` in `App.tsx`), Settings › Clusters (`components/settings/ClustersSection.tsx` inside `SettingsPanel.tsx`), titlebar toggle + tab menu entry, context picker lock mark.
- 37-3b: every write control uses `writeGate(safe, action)`; disabled controls stay focusable with `aria-describedby` reason and Settings link; YAML editor read-only; `NewTerminalButton`/`PodExecPicker` disabled; `TerminalView` notice; `ipcErrorCopy.ts` maps `safeCluster` to `refusalText` (never `.message`); CS-35 bulk bar disabled once 35-8 lands (if CS-35 merges after, CS-35 picks it up — note in its tasks via Opus).

## 5. Frozen interface — UI pure modules (stubs committed)

```ts
// ui/src/lib/safeCluster/sourceText.ts
export function sourceText(state: SafeState): string;
export type SafeStatusItem = { label: string; autoTag: boolean; ariaLabel: string };
export function safeStatusItem(state: SafeState): SafeStatusItem | null;
// ui/src/lib/safeCluster/writeGate.ts
export type WriteAction = "edit"|"apply"|"delete"|"scale"|"restart"|"rollback"|"cordon"|"drain"|"helmMutation"|"podExec"|"terminal"|"bulk";
export const SAFE_REASON = "Safe cluster: read-only. Turn off in Settings › Clusters";
export const SAFE_ANNOUNCE = "Safe cluster: read-only.";
export type WriteGate = { disabled: false } | { disabled: true; reason: string };
export function writeGate(safe: boolean, action: WriteAction): WriteGate;
// ui/src/lib/safeCluster/refusalCopy.ts
export type SafeRefusalReason = "flagged" | "configInvalid" | "unavailable";
export function refusalText(contextName: string, reason: SafeRefusalReason): string; // control chars stripped, name capped
export function terminalClosedNotice(contextName: string): string;
```
Copy for `configInvalid` source / refusal: implementer's wording, must mention `settings.json` (source) and end with "Nothing was sent to the cluster." (refusal).

## 6. Open questions for Opus (not the maintainer)

| ID | Question | Recommendation |
|---|---|---|
| OQ-A1 | Store the flag as new `SettingKey`s (one settings surface) or as separate root keys (D-1)? | **Separate root keys.** `config_reset` reset-all and `config_set` would bypass the audit, and CS-35 pins `SettingKey::ALL.len()`. Settings › Clusters is a dedicated section anyway. |
| OQ-A2 | Invalid `safeCluster.*` (or corrupt file): refuse writes on every cluster, or ignore and fall back to defaults? | **Refuse everywhere** (fail closed); Settings shows "config invalid — fix settings.json"; set commands refuse until fixed. A silent fallback would drop manual-on flags without the user noticing. |
| OQ-A3 | A `config_set` on a corrupt file backs it up and rewrites it, dropping `safeCluster.*`. Block that? | **Accept for now** (residual, documented): the backup keeps the values and Settings shows them as gone; the user restores. Blocking would make the existing CS-07 recovery path depend on CS-37. Revisit if it bites. |
| OQ-A4 | Audit failure: fail the change or apply anyway? | **Asymmetric:** weakening (safe -> not safe) audits first and aborts on audit failure; strengthening applies and audits best-effort. Never leave the user less protected because the disk is full. |
| OQ-A5 | Auto-detect toggle audit: one line, or one line per affected cluster? | **One line**, `context: null`, `via: "autoDetect"`, event = `set` when turned on, `clear` when off. Per-cluster lines would depend on the kubeconfig at that moment. |
| OQ-A6 | Kubeconfig cluster name for detection: read at connect, or on each guard call? | **At connect** (`record_connected` from `cluster_connect`); `safe_cluster_list` reads all contexts fresh. The guard never does I/O. A kubeconfig edit after connect takes effect on reconnect. |
| OQ-A7 | Terminal context: terminals are not tied to a cluster id today. How to close them on flag-on? | Add `context: String` (the resolved id) to `terminal::SessionOwner` at `terminal_open`; close where it equals the flagged id. |
| OQ-A8 | Guard dry-run too? | **Yes** — UI disables it; guarding keeps the inventory simple ("every write-path command"). |
| OQ-A9 | Bulk bar (CS-35) disable ordering? | Whichever of CS-35 35-8 / CS-37 37-3b merges second wires `writeGate(safe, "bulk")`; the gate is exported already. |
| OQ-A10 | Agent exposure now? | **Carry-forward** (D-8) like `secret_reveal`: CS-19/20 on hold; record in their specs when they resume. |
