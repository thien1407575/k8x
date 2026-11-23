# cs-24-config-secret-data — design

- Zone: **A** for 24-0 (Opus writes, Fable 5.2 reviews — DECISIONS #41); **B** for 24-1; **C** for 24-2/24-3 (per `zones.toml`: `*redact*` = A; `crates/k8x-kube/*`, `crates/k8x-app/src/*` = B; `ui/*` = C)
- Implementer: 24-0 Claude Opus; 24-1 Sonnet or cheap model + `security-reviewer`; 24-2 cheap model; 24-3 cheap model
- New dependencies: NONE (base64 decode uses a crate already in `Cargo.lock` and already a dependency of the touched crate; otherwise STOP and ask — OQ-24-9)

## Context

The CS-21 object panel (`resource_object_view`, Secret `data` masked `<masked>`) and CS-08 `PodDescribe` (refs only) cannot show config values. This change adds read-only config-data commands and the one audited reveal path already reserved in ipc-contract §6.3. See `proposal.md`.

## Threat model (Zone A/B)

| Input / asset | Trust | Risk | Mitigation |
|---|---|---|---|
| Secret values (API response) | secret | leak via UI, logs, audit, MCP, LLM, screenshots, `IpcError` | Only `secret_reveal` ever returns a value, one key per call. The list DTO has no value field. Value never in `tracing`, `IpcError` or audit. The decoded value lives in a wrapper whose `Debug` prints `<redacted>`; zeroize on drop only if `zeroize` is already a dependency. |
| ConfigMap values | untrusted text (may hold misplaced secrets) | control/bidi spoofing, huge payload | `sanitize_text` + 64 KiB cap per value, 4 MiB per GET, 256 entries (`truncated`). Values shown as-is after sanitize (OQ-24-2); never logged. |
| `ResourceRef` / key from UI | untrusted | path injection, enumeration | Reuse `ResourceRef` validation (CS-09). Key must match `[-._a-zA-Z0-9]{1,253}` and exist in `data`; invalid -> 0 request. |
| Agent / MCP caller | untrusted | agent reads Secret | `secret.reveal` registered `agentAllowed:false`; absent from MCP tool list and from the "what the user is looking at" snapshot; a registry test asserts it. Window-bound `clusterId` only (DECISIONS #34). |
| Reveal state in UI | local | shoulder-surfing, leftovers | Session-only React state; re-mask on unmount, object or target switch, panel Refresh, stale/disconnect, pod section collapse, tab change and 30 s after each reveal; a reveal response that resolves under an older generation is dropped (see 24-2); never in route, history, persisted store, command args or mock fixtures. |
| Audit record | trusted sink | value leak, repudiation | Record `{ts, window, cluster, namespace, name, key, outcome}`. The key NAME is recorded (accountability; not secret). Value, length-of-value-derived hash and the value itself are never recorded. |
| RBAC | server | 403/404 | Static message "No permission to read <Kind>" / "<Kind> not found"; never echo the server message. Mapping rule: see "Error mapping" below. |

Mandatory tests (24-0): marker value `K8X-LEAK-MARKER-xyz` never appears in tracing output, audit record, `IpcError`, `Debug`/`Display` of any DTO or the serialized list DTO; reveal of missing key/object/forbidden gives static errors; non-UTF-8 gives the `binary` variant with length only; each reveal is audited (including repeats and failures); value > cap gives `tooLarge` without the value; the 31st reveal in a minute from one window gets the throttled error (and is audited with outcome `Throttled`); the audit record is written for every attempt, including failed and throttled ones.

## Frozen interfaces

### 24-0 (Zone A) — `crates/k8x-app/src/secret_reveal.rs` (new) + additive in `crates/k8x-core/src/redact.rs`

```rust
#[derive(Serialize, Type)] #[serde(tag = "type", rename_all = "camelCase")]
pub enum SecretReveal {
    Text { value: String, byte_len: u32 },   // UTF-8 only, decoded server side
    Binary { byte_len: u32 },                 // never carries bytes
    TooLarge { byte_len: u32 },               // > SECRET_REVEAL_MAX_BYTES
}

#[tauri::command] #[specta::specta]
pub async fn secret_reveal(state: State<'_, AppState>, window: Window,
    cluster_id: String, target: ResourceRef, key: String) -> Result<SecretReveal, IpcError>;

// k8x-core/src/redact.rs (Zone A) — additive
pub const SECRET_REVEAL_MAX_BYTES: usize = 64 * 1024;
pub enum RevealOutcome { Revealed, Binary, TooLarge, NotFound, Forbidden, Invalid, Throttled }
pub struct SecretAuditRecord<'a> { pub cluster: &'a str, pub namespace: &'a str, pub name: &'a str, pub key: &'a str, pub outcome: RevealOutcome }
pub fn audit_secret_reveal(rec: &SecretAuditRecord<'_>);   // value-free by construction
```
`ResourceRef` must be group `""`, version `v1`, resource `secrets`, namespaced; anything else -> `invalid`, 0 request. Registry id `secret.reveal`: `agentAllowed:false`, `mutating:false`, audited, no default keybinding (UI button only). Audit sink: `k8x-store` append-only audit if wired, else a dedicated `tracing` target `k8x::audit` with value-free fields (OQ-24-8).

### 24-1 (Zone B) — `crates/k8x-kube/src/config_data.rs` (new), `crates/k8x-app/src/config_data.rs` (new)

```rust
pub struct ConfigMapData { pub entries: Vec<ConfigEntry>, pub binary: Vec<BinaryEntry>, pub truncated: bool }
pub struct ConfigEntry { pub key: String, pub value: String, pub truncated: bool }   // sanitized, <= 64 KiB
pub struct BinaryEntry { pub key: String, pub byte_len: u32 }
pub struct SecretKeys { pub keys: Vec<SecretKeyInfo>, pub secret_type: String, pub truncated: bool }
pub struct SecretKeyInfo { pub key: String, pub byte_len: u32, pub binary: bool }    // NO value field, by construction
pub async fn get_configmap_data(client: &Client, ns: &str, name: &str) -> Result<ConfigMapData, K8xError>;
pub async fn get_secret_keys(client: &Client, ns: &str, name: &str) -> Result<SecretKeys, K8xError>;

pub enum ConfigKind { ConfigMap, Secret }
pub enum RefValue { Value { value: String, truncated: bool }, Masked { byte_len: u32, binary: bool }, NotFound, Forbidden }
pub enum KeyList { Keys { keys: Vec<String>, truncated: bool }, NotFound, Forbidden }
pub struct EnvRef { pub container: String, pub name: String, pub kind: ConfigKind, pub object: String, pub key: String, pub value: RefValue }
pub struct EnvFromRef { pub container: String, pub kind: ConfigKind, pub object: String, pub prefix: String, pub optional: bool, pub keys: KeyList }
pub struct VolumeRef { pub volume: String, pub kind: ConfigKind, pub object: String, pub optional: bool, pub keys: KeyList }
pub struct PodConfigRefs { pub env: Vec<EnvRef>, pub env_from: Vec<EnvFromRef>, pub volumes: Vec<VolumeRef>, pub truncated: bool }

// k8x-app commands (#[tauri::command] #[specta::specta]; cluster must be connected; window-bound)
pub async fn resource_configmap_data(state, cluster_id: String, namespace: String, name: String) -> Result<ConfigMapData, IpcError>;
pub async fn resource_secret_keys(state, cluster_id: String, namespace: String, name: String) -> Result<SecretKeys, IpcError>;
pub async fn resource_pod_config_refs(state, cluster_id: String, namespace: String, pod: String) -> Result<PodConfigRefs, IpcError>;
```
Wire camelCase, enum tag `type`. Narrow `Raw*` decode (no `Value`): for Secrets, only key names and base64 length are read; the value string is dropped immediately and the decoded length is computed without retaining the decoded bytes. `resource_pod_config_refs` returns `Masked` for every `secretKeyRef`; revealing goes through `secret_reveal`. Caps: 128 env, 64 envFrom, 64 volumes, 4 MiB per GET (`fetch_capped`), each distinct object fetched at most once per call, at most 16 distinct objects per call (rest -> `truncated`), 10 s per GET, 15 s total. Namespace is always the pod's namespace. 403 and 404 map to `Forbidden` / `NotFound` variants inside the DTO (not `Err`), so one bad ref never fails the panel. Existing `resource_describe_pod*`, `resource_object_view`, `resource_manifest_view` stay FROZEN.

### 24-2 (Zone C) — `ui/src/lib/configData/*`, `ui/src/components/inspector/object/{ConfigMapSection,SecretSection}.tsx`, pod-detail env/config section

```ts
export type RevealState = { key: string; status: "masked" | "revealing" | "revealed" | "error"; value?: string };
export function useSecretReveal(target: ResourceRef): {
  state: Record<string, RevealState>; reveal(key: string): Promise<void>; mask(key: string): void; maskAll(): void };
```
Re-mask on unmount, on `target` change, on stale/disconnect, on panel Refresh, on pod-section collapse, on tab change and 30 000 ms after each reveal (fake-timer testable). The hook keeps a generation counter per key (plus one for the whole hook). Every mask event above bumps it; `reveal(key)` captures the generation before calling `secret_reveal` and, when the response resolves under an older generation, drops it: the value is never stored in state and never rendered (the row stays `masked`). Collapsing the pod "Config & env" section counts as unmount for reveal state: all values re-mask and no value stays in the DOM; the cached masked refs (`PodConfigRefs`) may be reused on re-expand. Copy is disabled unless `revealed`. `binary` / `tooLarge` render a static label. Values render as text only (no HTML, no auto-links). A value is never stored outside the hook state and never passed to route, history, command registry or `console`. Mock mode: fixtures hold only obviously fake marker values.

### Error mapping (design-gate rulings 5, 6, 13)

The shared `IpcError` (`crates/k8x-app/src/ipc_error.rs:13-27`) has no `forbidden` kind. Its `NotFound { message }` kind (line 21) means "referenced cluster is not connected" and the UI treats it as connection-level (`ui/src/App.tsx:613-615`: `auth`/`notFound` -> banner `Disconnected`), so it MUST NOT be used for a missing ConfigMap/Secret. `K8xError::K8s` already carries the HTTP status (`K8sErrorCode::Forbidden` = 403, `NotFound` = 404, `crates/k8x-core/src/error.rs:68-69,82-83`) and maps 1-1 to `IpcError::K8s { code, reason, hint }`. This is the same mapping `resource_object_view` (CS-21) uses for an unknown object (`ui/src/lib/api.ts:970`, mock rejects `{ kind: "k8s", code: 404, reason: "NotFound", hint }`). Rule, no new `IpcError` variant:

- 24-1 maps a k8s 403 or 404 on `resource_configmap_data` / `resource_secret_keys` / `secret_reveal` to `Err(IpcError::K8s { code: 403 | 404, .. })` with the existing reason token and a static hint (server message never echoed).
- UI (24-2): `kind:"k8s"` and `code:403` -> "No permission to read <Kind>"; `code:404` -> "<Kind> not found" (`<Kind>` = `ConfigMap` or `Secret`). Any other `IpcError` -> the `ui-shell.md` §7 section template with `Retry`. `kind:"notFound"` stays connection-level (banner), unchanged.
- Row-level 403/404 inside `PodConfigRefs` stay DTO variants (`Forbidden` / `NotFound`), not `Err`.
- `secret_reveal` row errors: k8s 403 -> "No permission to read Secret"; k8s 404 (object or key) -> "Not found"; throttle -> `Err(IpcError::K8s { code: 429, reason: "RevealThrottled", hint: <static> })`, distinguished from a server 429 by the reason token, shown as "Too many reveals — wait a minute and try again" (proposed copy); `invalid` and every other failure (transport, auth) -> "Could not reveal this key."

Pod Secret reveal target (ruling 13): for a `secretKeyRef` row, the UI calls `secret_reveal(clusterId, target, key)` with `target = ResourceRef { group: "", version: "v1", resource: "secrets", namespace: <pod namespace>, name: EnvRef.object }` and `key = EnvRef.key`. The namespace is always the pod's namespace, never taken from the ref.

## Behaviour details

- Pod detail calls `resource_pod_config_refs` on first expand of the env/config section, not on panel open. Re-expand reuses the cached masked refs for the panel lifetime (collapse itself re-masks every revealed value); a refresh button re-fetches and re-masks.
- "Open in inspector" link uses existing `view.showResource {gvr, select}` (CS-21), same cluster pin.
- ConfigMap value in a wrapped `<pre>`; per-value expand above 2 KiB; "truncated" badge when the cap hits (object panel and pod env rows); per-value Copy for ConfigMap values (not secret; approved).
- `resource_object_view` is unchanged: a Secret never appears unmasked there.

## Evidence plan (docs/agent/04-evidence.md; first-demo deferral per DECISIONS #32 applies)

- EVD-cs-24-1: web demo (fixture mode) screenshots: ConfigMap with values; Secret masked, then one key revealed (fake marker value); binary key label; 403 and not-found states.
- EVD-cs-24-2: pod detail env section: configMapKeyRef value, secretKeyRef masked + reveal, envFrom/volume key lists + link.
- EVD-cs-24-3: Kiri k3s (v1.37.1) e2e log: `just kubeconfig=C:/Users/tutat/AppData/Local/Kiri/kubeconfig it config_data` and `it secret_reveal` green. Capture method: log only; the kubeconfig is never read or printed; fixture Secrets with marker values only; screenshots mask real hostnames.
- EVD-cs-24-4 (24-0): leak-test log showing the marker absent from tracing/audit/`IpcError`.
