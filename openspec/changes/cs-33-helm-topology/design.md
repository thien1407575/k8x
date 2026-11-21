# cs-33-helm-topology — design (frozen interfaces + threat model)

Zone B (Rust: `k8x-kube`, `k8x-helm`, `k8x-app` src — all Zone B in `zones.toml`) + Zone C (UI). **No Zone A path is touched by cs-33.** The one Zone A need — wiring `k8x-helm` into the app — is the separate change **cs-33a** (§1.6, `tasks.md`).

> **G1 amendments:** `design-review.md` A1–A10 are binding and override this file where they conflict (notably: `ValuesDetail` = `Structure` only; Helm `List` docs fail closed; mutations not cancelled on window close).

Slice 33-1 (pure `multidoc` + `topology`) is committed as frozen stubs + red tests: `crates/k8x-kube/src/{multidoc,topology}.rs`, `crates/k8x-kube/tests/{multidoc,topology}.rs`. Slices 33-2 / 33-3 are specified here; their red tests are written by a planner follow-up at slice start (they need generated bindings), as CS-29 / CS-32 did.

## 1. Helm — how, and why not the release Secrets

### 1.1 Decision: spawn the `helm` binary (PLAN: "shell out to `helm` in the first stage")

| Option | Verdict |
|---|---|
| **A. Spawn `helm`, fixed argv, flags `--kube-context` / `--namespace`, user's own kubeconfig files** | **Chosen.** Reads, rollback and uninstall are all real Helm (hooks, resource ordering, history bookkeeping) — we reimplement nothing. |
| B. Read `sh.helm.release.v1.*` Secrets through the window's `ClusterConnection` | Keeps #34 by construction, but (1) release payload = base64 → gzip → JSON: gzip is **not** in the runtime dependency graph (`cargo tree -i flate2 -e normal` shows `png → tauri-codegen`, a build-time path only), so decoding needs a **new runtime dependency** (precedents #31 / #39 needed maintainer approval) — rejected under "never add one"; (2) rollback / uninstall cannot be done from Secrets without reimplementing Helm. |
| C. Temp minimal kubeconfig holding credentials | **Zone A** (00-rules, #29: any per-session kubeconfig with credentials needs a Zone A amendment). Rejected. |

Fallback if the maintainer forbids spawning processes: ship B read-only (list/history/values/manifest) behind a maintainer-approved gzip dependency; mutations deferred. Recorded as Q1.

### 1.2 Process contract (the threat model's spine)

- **No shell**: `std::process::Command` with an argv `Vec<OsString>`; the program is an **absolute path** resolved by `locate_helm` (§1.5). `current_dir` = an empty per-user temp dir (never the repo / app dir). stdin = null.
- **No `tokio::process`**: the workspace tokio has no `process` feature in the graph (`cargo tree -e features -i tokio` — verified); enabling it is a manifest decision. The runner is **blocking `std::process`** with a reader thread + `try_wait` loop (50 ms) + hard timeout + kill; the IPC layer calls it through `tokio::task::spawn_blocking`.
- **Argv is a closed template**: `["--kube-context=<ctx>", ("--namespace=<ns>" | "--all-namespaces"), <subcommand + fixed flags>]` (§1.3). `=`-joined so a value can never be parsed as a flag. Webview-supplied pieces: release name (Helm rule: DNS-1123 subdomain, ≤ 53, validated), namespace (`validate_namespace`), revision (`u32`, 1..=u32::MAX), bool/enum selectors. **No** `--kubeconfig`, `--kube-apiserver`, `--kube-token`, `--kube-as-*`, `--kube-ca-file`, `--post-renderer`, `--debug`, `--set*`, `-f`, `--repo`, `--plugins`.
- **Context forced**: `ctx` = the window's pinned cluster id from `resolve_cluster` (kubeconfig context name), validated (non-empty, ≤ 253, no control chars, must not start with `-`). The webview's claimed id is ignored (#34, pinned by `window_f1_guard.rs`).
- **Environment scrubbed** (`scrub_env`): start empty, copy only an allowlist: `PATH`, `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `SystemRoot`, `SYSTEMDRIVE`, `TEMP`, `TMP`, `TMPDIR`, `LANG`, `LC_*`, `KUBECONFIG`, `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` (+ lowercase), and the cloud-auth families needed by exec plugins (`AWS_*`, `AZURE_*`, `GOOGLE_*`, `CLOUDSDK_*`, `GCP_*`). **Every `HELM_*` is dropped** (`HELM_KUBEAPISERVER` / `HELM_KUBETOKEN` / `HELM_KUBEASUSER` / `HELM_KUBECONTEXT` / `HELM_PLUGINS` / `HELM_DRIVER` would otherwise override the pin) and every other `KUBE*`. Residual R2: exec-plugin auth needs the cloud families, so they pass through (allowlist is explicit and unit-tested).
- **Caps**: stdout ≤ `MAX_OUTPUT_BYTES` (8 MiB; exceed → kill + `TooLarge`); stderr read and **discarded** after a 64 KiB drain cap — never returned, never logged; timeouts `READ_TIMEOUT` 20 s, `MUTATE_TIMEOUT` 120 s; ≤ `MAX_CONCURRENT` (2) helm processes app-wide, ≤ 1 per window; window close / cluster disconnect / reload sets a cancel flag the runner polls (kill, no orphan).
- **stderr is classified, never echoed**: fixed lowercase substring probes (`unauthorized`/`forbidden`, `cluster unreachable`/`connection refused`/`no such host`, `not found`) + exit code → `HelmUnavailableReason`. Release names / chart strings / descriptions from helm JSON go through `sanitize_capped` (≤ 253; `description` ≤ 256).
- **Never logged**: argv beyond the subcommand token, stdout, stderr, values, manifest, release names are not in tracing; only reason token + counts + duration.
- **Storage driver**: v1 supports Helm's default **Secret** driver only; with `HELM_DRIVER` scrubbed, ConfigMap/SQL releases are invisible and the UI shows the hint "k8x lists releases stored by Helm's default Secret driver".
- **Tauri capabilities**: spawning a child from Rust needs **no** Tauri capability/permission (capabilities gate webview→core plugin APIs; custom `#[tauri::command]`s are not listed in `capabilities/default.json`). Stated explicitly so reviewers do not flag it.

### 1.3 Frozen Rust interfaces — crate `k8x-helm` (slice 33-2; red tests by planner follow-up)

```rust
pub const MAX_OUTPUT_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_STDERR_DRAIN_BYTES: usize = 64 * 1024;
pub const READ_TIMEOUT: Duration = Duration::from_secs(20);
pub const MUTATE_TIMEOUT: Duration = Duration::from_secs(120);
pub const MAX_RELEASES: usize = 500;     // helm list --max
pub const MAX_HISTORY: usize = 256;      // helm history --max
pub const MAX_CONCURRENT: usize = 2;
pub const TICKET_TTL: Duration = Duration::from_secs(120);
pub const TICKETS_PER_WINDOW_CAP: usize = 4;  pub const TICKETS_CAP: usize = 16;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReleaseRef { pub namespace: String, pub name: String }   // validate(): names `namespace` / `release`

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HelmOp {
    List { namespace: Option<String> },                  // None => --all-namespaces
    History(ReleaseRef),
    GetValues { release: ReleaseRef, revision: Option<u32>, all: bool },
    GetManifest { release: ReleaseRef, revision: Option<u32> },
    Rollback { release: ReleaseRef, revision: u32 },
    Uninstall(ReleaseRef),
    Version,
}
/// Closed template. Err = IpcValidation naming the field; never echoes input.
pub fn build_argv(op: &HelmOp, context: &str) -> Result<Vec<OsString>, K8xError>;
pub fn scrub_env(inherited: impl IntoIterator<Item = (OsString, OsString)>) -> Vec<(OsString, OsString)>;
/// Absolute PATH entries only, `.exe` only on Windows (never `.bat`/`.cmd`), never the cwd.
pub fn locate_helm(path_var: &OsStr, is_file: impl Fn(&Path) -> bool) -> Option<PathBuf>;
pub fn parse_version(stdout: &str) -> Option<u8>;        // major of `v3.x` / `v4.x`; else None

/// Blocking, capped runner (`std::process`). `program` is a parameter so tests can use any exe.
pub fn run_capped(program: &Path, args: &[OsString], env: &[(OsString, OsString)],
                  limits: &RunLimits, cancel: &AtomicBool) -> Result<RawOutput, HelmError>;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, specta::Type)] #[serde(rename_all = "camelCase")]
pub enum HelmUnavailableReason { NotInstalled, UnsupportedVersion, ClusterUnreachable, Forbidden,
                                 ReleaseNotFound, Timeout, TooLarge, InvalidOutput, Cancelled, Failed }
pub fn classify_failure(exit_ok: bool, stderr: &[u8]) -> HelmUnavailableReason;  // substring probes only
pub fn hint(reason: HelmUnavailableReason) -> &'static str;                       // static, actionable

// wire (camelCase): list / history rows — every string sanitized
pub struct ReleaseSummary { pub name: String, pub namespace: String, pub revision: u32, pub status: String,
                            pub chart: String, pub app_version: String, pub updated: String }
pub struct RevisionRow    { pub revision: u32, pub status: String, pub chart: String, pub app_version: String,
                            pub updated: String, pub description: String }
pub fn parse_list(stdout: &[u8]) -> Result<Vec<ReleaseSummary>, HelmUnavailableReason>;     // typed serde, ≤ MAX_RELEASES
pub fn parse_history(stdout: &[u8]) -> Result<Vec<RevisionRow>, HelmUnavailableReason>;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)] #[serde(rename_all = "camelCase")]
pub enum ValuesDetail { Structure, Redacted }   // default Structure; never "raw"
/// Structure: every string/number leaf -> "<masked>" (bool / null kept; keys + shape kept).
/// Redacted: leaf masked when ANY key on its path is_sensitive_key (k8x_core::redact, read-only use), or the
/// string is a URL with userinfo (`scheme://user[:pw]@`), or it is the `value` / `stringValue` of an object whose
/// sibling `name` / `key` string is_sensitive_key (the `env: [{name: DB_PASSWORD, value: …}]` shape);
/// everything else visible.
pub fn mask_values(v: &serde_json::Value, detail: ValuesDetail) -> serde_json::Value;
/// Split (k8x_kube::multidoc::split_documents) → per document `normalize_for_display` (Secrets masked) → rejoin with `---`.
/// A document that fails to parse is REPLACED by a placeholder comment (fail closed — never shown raw).
pub fn mask_manifest(text: &str) -> Result<MaskedManifest, K8xError>;   // { text, docs, masked_docs, unparsed_docs }
```

Tickets (`HelmSession`, same shape as `MutationSession`): `prepare_rollback(owner, conn_id, release, revision)` runs `History` first and refuses a revision that is not in the history; returns `HelmPlan { confirm_id, action, release, to_revision, to_chart, to_status }`. `prepare_uninstall(...)` → `HelmPlan { confirm_id, typed_name_required: true, ... }`. `execute(confirm_id, typed_name)` consumes the ticket (single-use, TTL, per-window and global caps, bound to window label + `Arc<ClusterConnection>` identity + release + revision), re-validates, spawns once. Result `HelmDone { ok: bool, reason: Option<HelmUnavailableReason> }` — helm's own output is never returned. `close_window` / `close_cluster` revoke. Risk: rollback = Mutating, uninstall = Destructive.

### 1.4 IPC commands (slice 33-2) — all take `window: tauri::WebviewWindow`, call `resolve_cluster(` first, run helm via `spawn_blocking`, never reachable by agents

`helm_releases_list(cluster_id, namespace: Option<String>)` · `helm_release_history(cluster_id, release)` · `helm_release_values(cluster_id, release, revision: Option<u32>, all: bool, detail: ValuesDetail)` · `helm_release_manifest(cluster_id, release, revision: Option<u32>)` · `helm_mutation_prepare(cluster_id, request)` · `helm_mutation_execute(cluster_id, confirm_id, typed_name: Option<String>)` · plus `manifest_docs_dry_run` / `manifest_docs_apply` (§3) and `topology_get(cluster_id, namespace, root)` (§4). Every read returns `{ state: "available", … } | { state: "unavailable", reason, hint }` — a helm failure is data, never an `Err`. Each new command turns `window_f1_guard.rs` red until classified: **IA-33-2-a** (Opus pre-classifies them in `RESOLVED`, IA-32-2-a precedent).

### 1.5 Binary lookup

`locate_helm` walks `PATH`, ignoring relative entries and the current directory (Windows `CreateProcess` would otherwise search the app dir / cwd — a planted `helm.exe`), accepting only `helm` (Unix) / `helm.exe` (Windows). A user-configurable path is a `k8x-config` setting = Zone A: not in this change (Q5). Residual R3: a malicious `helm` earlier in the user's own PATH is the user's own trust boundary.

### 1.6 cs-33a (Zone A, separate small change — Opus writes, `security-reviewer` on Fable 5.2 approves, G2 before any dependent slice)

`crates/k8x-app/Cargo.toml` gains `k8x-helm = { path = "../k8x-helm" }` (it is a workspace path dependency, no new crate). `Cargo.lock` gains the matching line. **Nothing else.** (`k8x-helm/Cargo.toml` — Zone B — gains path dep `k8x-kube` and workspace deps `serde`, `serde_json`, `thiserror`, `specta` already used by sibling crates: no new crate, no new lockfile package.) If cs-33a is delayed, fallback = put the module in `k8x-kube::helm` (cs-32 Q5 precedent; no Zone A at all) — Q2.

### 1.7 Threat model (Helm)

| # | Threat | Mitigation |
|---|---|---|
| T1 | Flag / argument injection into `helm` | Closed argv template, `=`-joined flags, validated release/namespace/context, numeric revision, no user flags; `build_argv` pinned by tests |
| T2 | Context drift: helm re-reads the kubeconfig from disk, so an edited/renamed context after connect could target another cluster | **Residual R1** (same class as the terminal pin, #35 — best-effort, never claimed guaranteed). Mitigations: every mutation dialog shows the pinned context name and requires the typed release name; UI states "Helm reads your kubeconfig"; `HELM_KUBE*` env cannot override. A server-fingerprint check would need `ClusterConnection` (Zone A `client.rs`) — deferred (Q6) |
| T3 | Secrets leak via values/manifest/stderr/logs | Values masked by default, no raw mode; Secret docs masked; unparsable manifest doc replaced (fail closed); stderr/stdout never logged or returned; `Debug` of types holding text is manual and omits it |
| T4 | Resource exhaustion (huge release, hung helm, fork storm) | stdout 8 MiB cap + kill; timeouts; ≤ 2 processes app-wide, ≤ 1 per window; cancel on window close; list/history `--max` |
| T5 | PATH hijack / planted binary | Absolute-path resolution, no cwd, `.exe` only; user PATH trust = R3 |
| T6 | Timeout kill leaves exec-plugin grandchildren | **Residual R4**: `Child::kill` does not kill the tree without `unsafe`/job objects; plugins are short-lived; documented |
| T7 | Replay / confused deputy of mutation approval | Single-use ticket bound to window, connection identity, release, revision; TTL; caps; typed name for uninstall; not reachable by agents (`agentAllowed: false`; no policy change needed) |
| T8 | Untrusted helm JSON (hostile chart strings) | Typed serde decode, caps, `sanitize_capped`, rendered as text only |
| T9 | Env-scrub breaks exec-plugin auth | Explicit allowlist incl. cloud families (R2); unit-tested both directions |

Checked while writing: `Kubeconfig::read()` in `ClusterConnection::connect` resolves `KUBECONFIG` (merge list) else `~/.kube/config` — the same resolution helm does — and `cluster_id` is the kubeconfig context name, so passing `KUBECONFIG` through (not rebuilding it) keeps helm and the window on the same files; no source-lint guard in `crates/k8x-core/tests` bans `std::process` / `Command::new` in production crates (`k8x-kube::auth` already spawns exec plugins), so no extra integrity-ack is expected for the runner.

Residuals R1–R4 are listed for the maintainer (Q6) and for the `security-reviewer`, who may still raise them.

## 2. Multi-document YAML and Helm manifest share one splitter

`k8x_kube::multidoc::split_documents_with` (§3). `mask_manifest` (§1.3) uses it with `SplitLimits::HELM` (500 documents, 8 MiB — a real chart renders more than the editor's 50 / 2 MiB; a document over 1 MiB fails `parse_manifest_text` and becomes a placeholder instead of failing the whole view), the editor batch uses `split_documents` (= `SplitLimits::EDITOR`), so there is one definition of "a document" and two explicit cap sets.

## 3. Multi-document YAML — frozen (committed) interfaces in `crates/k8x-kube/src/multidoc.rs`

Contract pinned by `tests/multidoc.rs` (33 tests): `SplitLimits { max_docs, max_text_bytes, max_doc_bytes }` with `EDITOR` / `HELM` constants and `split_documents_with(text, &limits)` (`split_documents(text)` = `EDITOR`); `split_documents` (column-0 `---` / `...` only — YAML's `c-forbidden` rule makes a column-0 line split exact, an indented `---` stays content; `--- # comment` ok, content after `---` rejected; CRLF → LF, BOM stripped; empty/comment-only documents skipped but positions kept; caps `MAX_BATCH_TEXT_BYTES` 2 MiB checked **first**, 1 MiB per document, `MAX_DOCS` 50), `parse_document` (frozen single-document `parse_manifest_text` + header + Secret refusal), `resolve_target` (discovery: exact group/version/kind, stale group ⇒ unknown, needs `create` + `patch`, namespace default, cluster-scoped must not carry a namespace), `namespace_created_earlier`, `duplicate_indices`.

`parse_manifest_text` and everything in `manifest.rs` stay **frozen and untouched** except the one allowed refactor below.

**Slice 33-2 adds (implementer, no pinned tests yet):** `MultiDocSession` in `multidoc.rs`:

- `dry_run(owner, conn, text, default_ns, force)`: split → per document `parse_document` → `duplicate_indices` → `resolve_target` (cached discovery) → `prepare_apply_body` → for each document in order a capped live GET (404 ⇒ create) + ONE `PATCH ?dryRun=All&fieldManager=k8x&fieldValidation=Strict` (reusing the CS-09 request code: the implementer may extract `send_apply_patch` / the conflict+invalid mapping from `manifest.rs` as `pub(crate)` **with zero behaviour change**; `tests/manifest*.rs` stay green and untouched). Per-document outcome: `Ready{changed, created}`, `Invalid{reason | causes}`, `Conflict{conflicts}`, `Refused{reason}`, `Deferred` (the document's namespace is created by an earlier document — `namespace_created_earlier`; dry-run cannot see it).
- ONE **batch ticket** (not one per document: the CS-09 caps are 4 per window) bound to window label, connection identity, cluster id, the exact ordered bodies and the `force` flag; TTL 10 min; per-window cap 2, global 8; ≤ `MAX_DOCS` bodies, ≤ 2 MiB total retained.
- `apply(owner, conn, ticket)`: consumes the ticket; applies in document order; **continues past failures**; reports per document `Applied | Conflict | Invalid | Failed{reason token}`; no rollback, no cross-document transaction (stated in the UI). Apply is offered only when every document is `Ready` or `Deferred` (no `Invalid` / `Refused` / `Conflict`).
- Secrets: `Refused{secret}` (view-only, CS-09). Never log text, bodies, URLs; the server `message` is never echoed (CS-09 rules).
- Cluster-scoped kinds create/patch go through the same SSA path; **no** delete. Not reachable by agents.

## 4. Topology — frozen (committed) interfaces in `crates/k8x-kube/src/topology.rs`

Pinned by `tests/topology.rs` (19 tests). Graph rules:

1. **Root** `(kind, name)` must exist in the input (else `IpcValidation` naming `root`, static). Name validated as DNS-1123 subdomain ≤ 253.
2. **Ownership**: links by `uid` only (dangling owners ignored; a same-name different-uid owner never links). From the root walk **up** the owner chain; walk **down** (owned objects) from the root only — so a ReplicaSet root shows its Deployment but not sibling revisions, and a Pod root shows no sibling pods.
3. **Services**: for a non-Service root, every Service whose non-empty `selector` ⊆ the labels of a pod in the graph, with `Selects` edges to those pods only. For a Service root: the Service + every pod it selects + the owner chain (up) of those pods.
4. **Ingresses**: for a non-Ingress root, every Ingress whose backend names an included Service (`Routes` edge). For an Ingress root: the Ingress + each backend Service that exists + their pods + owner chains. Missing backend service ⇒ no node, no edge.
5. **Layers** (`TopoKind::layer`): Ingress 0, Service 1, Deployment/StatefulSet/DaemonSet/CronJob 2, ReplicaSet/Job 3, Pod 4; every edge goes to a strictly higher layer.
6. **Health**: pod `Running`+ready / `Succeeded` ⇒ Ok; `Running` not ready / `Pending` ⇒ Warn; `Failed` / `Unknown` / other ⇒ Bad; other nodes = worst of descendant pods in the graph, `Unknown` when none.
7. **Caps**: ≤ `MAX_TOPOLOGY_NODES` (200) / `MAX_TOPOLOGY_EDGES` (600); pods are dropped first (stable order), `truncated`, `omitted` = exact dropped pod count; dangling edges removed. If the graph is still over `MAX_TOPOLOGY_EDGES` after the node cap (many Services selecting the same pods), keep dropping pods in the same stable order until edges ≤ 600, so `omitted` always means "pods dropped". Deterministic output independent of input order.
8. Output carries **no label/annotation values and no spec fields** — ids, kinds, names, layers, health only.

**Slice 33-1 adds (implementer):** `topology_for(conn, namespace, root, timeout)` — typed, hand-written minimal decodes of capped list GETs (`fetch_capped`; `limit=500` per kind; one namespace; `apps/v1` deployments/statefulsets/daemonsets/replicasets, `batch/v1` jobs/cronjobs, core pods/services, `networking.k8s.io/v1` ingresses), strings via `sanitize_capped`, `IgnoredAny` for the rest (no `serde_json::Value`, #31); a kind that fails (403/404/timeout) goes to `unavailable: Vec<TopoKind>` and the graph is built from the rest. No watch, no polling; the UI refetches on demand.

## 5. UI contract (slice 33-3; details in `ui-ux.md`)

New activities/tabs: **Helm releases** (table + inspector tabs Values / Manifest / History + Rollback / Uninstall via the existing mutation dialog), **Topology** (hand-laid-out layered SVG; click a node → open its inspector), **Apply documents** (multi-document editor + per-document result list). Command IDs (all `agentAllowed: false`, no deep link in v1, palette + cheatsheet entries): `helm.releases.open`, `helm.release.rollback`, `helm.release.uninstall`, `topology.open`, `yaml.applyDocuments`. No `localStorage` / `sessionStorage`; the values detail mode and the chosen release are session-only UI state. Untrusted text is rendered as text only.

## 6. Dependencies, flags, formats

None added. Root `Cargo.toml`, `ui/package.json`, `ui/pnpm-lock.yaml`, `crates/k8x-app/Cargo.toml` (except cs-33a's one line), `capabilities/*`, `tauri.conf.json` untouched. The `helm` Cargo feature flag named in conventions is **not** introduced (it would be a manifest change; Q8).

## 7. Evidence plan

EVD-cs-33-1..: Helm releases table (ok / not installed / cluster unreachable / forbidden / unsupported storage); Values masked + redacted mode; History + rollback dialog; uninstall typed-name; Topology (Deployment, Service, Ingress roots; truncated); multi-doc editor (ready / invalid / refused Secret / deferred / partial apply result). Capture deferred to the first demo (DECISIONS #32).
