# CS-10b — Pod exec: design (frozen interfaces)

> Planner: Claude (task-planner), 2026-11-14. Base `5d07217` (integration). Binding inputs: DECISIONS #28, #29,
> #34, #35; CS-10a (`openspec/changes/cs-10a-local-shell/` design + security reviews A/B/C); CS-15 `logs.rs`
> (async credit/Notify registry pattern); CS-08a row keys. Everything under "Frozen" is pinned by the committed
> acceptance tests; changing it requires a new planner pass. This design **overrides** the proposal's
> "`terminal_open` gets a `pod` target variant" and "`SessionManager` gets a `PodExec` backend" (see §2).

## 0. Zones, split, implementer routing

| Stage | Part | Zone | Implementer |
|---|---|---|---|
| **10b-1** | `crates/k8x-kube/src/exec.rs` (+ `pub mod exec;`) — argv, target validation, status classification, error mapping, `open_exec` over kube `ws` | B | OpenCode on `ai/oc/cs-10b-1-exec`, **after Q1 is approved** (escalate to Sonnet after 2 CI failures) |
| 10b-1 | `crates/k8x-term/src/pod_exec.rs` — wire DTOs, `PodExecManager` (caps, credit, seq, ownership), `KubeExecConnector` | B | same branch |
| 10b-1 | `crates/k8x-app/src/{pod_exec.rs,state.rs,lib.rs,commands.rs}` — 5 commands + 3 cleanup hooks | B | same branch |
| 10b-1 | `Cargo.toml` (workspace `kube` features `+ "ws"`) + `Cargo.lock` | B (decision Q1) | spec owner applies after approval — NOT the implementer |
| **10b-2** | `ui/src/lib/terminal/podExec.ts`, registry + keybinding, PodsTable/Inspector entry, container/shell picker, TerminalView reuse, App wiring | C | OpenCode on `ai/oc/cs-10b-2-ui`, stacked on 10b-1, after the design gate (feature.md + ui-ux.md approved) |

**No Zone A part.** Exec uses `ClusterConnection::client()` (already public) — `client.rs`, `auth/*`, `kubeconfig/*`
are untouched. No overlay is written for pod exec (terminal-context-pin.md "out of scope": the remote shell has no
local `KUBECONFIG`). `zones.toml`, capabilities and `tauri.conf.json` are untouched.

## 1. Dependencies — decision Q1 (RESOLVED: approved, `ws` enabled in 3ef8933 — DECISIONS #37)

kube-rs exec (`Api::<Pod>::exec`, `AttachParams`, `AttachedProcess`, `TerminalSize`) exists only behind the `ws`
feature, which is **not enabled** (workspace `kube = { version = "5.0.0", features = ["runtime"] }`). Enabling it
pulls **new crates** into `Cargo.lock` — expected (to be confirmed by `cargo tree -i tungstenite` after enabling):
`tokio-tungstenite 0.30`, `tungstenite 0.30`, `data-encoding`, `sha1`, `utf-8`, `rand 0.9` + `rand_core`,
`rand_chacha`, `ppv-lite86` (digest/cpufeatures/block-buffer/generic-array/typenum/zerocopy/getrandom are already
locked). That violates "no new dependencies" unless the maintainer approves it, like DECISIONS #31.

- **Proposed ruling (for the spec owner):** approve `kube` feature `ws` (workspace dep, one line) — no direct new
  crate in any `Cargo.toml`; `cargo deny check` must be green (licences MIT/Apache; if a licence is missing from
  `deny.toml` that edit is Zone A). Record as a new DECISIONS row. Rejected alternative: a hand-written WebSocket /
  SPDY client (more code, higher risk than a mainstream crate kube already uses).
- The `[red]` commit is built **without** `ws`: no frozen signature names a `cfg(feature = "ws")` type; k8x-owned
  wrappers (`ExecTarget`, `ExecShell`, `ExecSize`, `ExecChannels`) are the public surface.
- `k8x-term` gains `tokio` (workspace crate, already locked; features `rt sync time io-util macros`) — the lockfile
  diff is one line in k8x-term's dependency list, no new crate.

## 2. Architecture

```
UI (C)                                k8x-app (B, glue only)                   k8x-term::pod_exec (B)              k8x-kube::exec (B)
 row key s / Inspector "Shell"
  → container picker (resource_pod_containers, main only)
  → openPodExec(args) ─────────────► pod_exec_open(req, Channel) ─ validate ─► PodExecManager::open ─ caps ─► KubeExecConnector
 TerminalView (xterm, CS-10a)          conn = state.connections[clusterId]         pump: stdout → Utf8Carry →          → open_exec(conn, target,
   onData → pod_exec_write                                                          credit-gated Output, then Exit       shell, size, 30 s)
   fit    → pod_exec_resize                                                                                              → Api::<Pod>::exec(argv,
   ack    → pod_exec_ack (after xterm parse)                                                                                AttachParams tty)
 close tab → pod_exec_close            window destroy/reload, cluster_disconnect, reconnect-replace → close_window / close_cluster
```

- **Separate registry, separate commands** (`pod_exec_*`, ids `x-<n>`). Reasons: `TerminalOpenRequest` is
  `deny_unknown_fields` and pinned by `wire_terminal.rs`; the CS-10a `SessionManager` is thread/pty/overlay-bound and
  security-approved — extending it reopens 10a. The exec registry is async (tokio), modelled on CS-15 logs.
- **Context pin = the window's connection.** The request names `clusterId` (the window's connected cluster, same rule
  as logs/describe); the app clones `Arc<ClusterConnection>` from `state.connections`. Never a new client, never
  kubeconfig `current-context`. Not connected ⇒ `IpcError::NotFound`.
- **Reuse from 10a:** `PtySize::new` (size bounds), `Utf8Carry`, `TERMINAL_CREDIT_WINDOW_BYTES` (256 KiB),
  `TERMINAL_READ_CHUNK` (16 KiB), `TERMINAL_MAX_WRITE_BYTES` (64 KiB), `CLOSE_EXIT_TIMEOUT` (5 s); UI reuses
  `TerminalView` + `reduceTerminalEvent` (via `toTerminalEvent`) and its ack-after-xterm-parse rule.
- **tty:** `AttachParams { stdin: true, stdout: true, stderr: false, tty: true, container: Some(..),
  max_stdin_buf_size / max_stdout_buf_size: Some(EXEC_STDIO_BUF_BYTES) }` — the runtime merges stderr into stdout;
  kube rejects tty+stderr. Wire request = `GET …/pods/<pod>/exec?stdin=true&stdout=true&tty=true&container=<c>&command=<argv[0]>`.
- **Shell:** IPC carries `shell: "sh" | "bash"`; argv is `["/bin/sh"]` or `["/bin/bash"]` — one fixed absolute path,
  no `-c`, no string built from user/cluster text. Default `sh`; bash only when explicitly chosen; **no automatic
  fallback chain** (a missing shell ends the session with `ShellNotFound` and the UI offers "Open with /bin/sh").
  Verified on kind 1.33 (2026-11-14): the upgrade succeeds, then the status frame says `InternalError … exec: "<path>":
  stat <path>: no such file or directory`.

## 3. Frozen interfaces — Rust

### 3.1 `k8x_kube::exec` (`crates/k8x-kube/src/exec.rs`) — pinned by `crates/k8x-kube/tests/pod_exec.rs`

```rust
pub const EXEC_OPEN_TIMEOUT: Duration = Duration::from_secs(30);
pub const EXEC_STDIO_BUF_BYTES: usize = 64 * 1024;
pub const EXEC_RESIZE_QUEUE: usize = 4;
pub const MAX_CONTAINER_NAME_LEN: usize = 63;
pub const MAX_POD_NAME_LEN: usize = 253;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ExecShell { Sh, Bash }
impl ExecShell { pub fn argv(self) -> &'static [&'static str]; } // ["/bin/sh"] | ["/bin/bash"]

pub struct ExecTarget { /* private */ }            // Debug, Clone, PartialEq, Eq
impl ExecTarget {
    /// ns = RFC 1123 label (validate_namespace); pod = RFC 1123 subdomain ≤ 253; container = label ≤ 63.
    /// IpcValidation naming `namespace` | `pod` | `container`; never echoes control chars.
    pub fn new(namespace: &str, pod: &str, container: &str) -> Result<ExecTarget, K8xError>;
    pub fn namespace(&self) -> &str; pub fn pod(&self) -> &str; pub fn container(&self) -> &str;
}
pub struct ExecSize { pub cols: u16, pub rows: u16 }   // Debug, Clone, Copy, PartialEq, Eq
pub type ExecStatusFuture = Pin<Box<dyn Future<Output = Option<kube::core::Status>> + Send>>;
pub struct ExecChannels {
    pub stdin: Pin<Box<dyn AsyncWrite + Send>>,
    pub stdout: Pin<Box<dyn AsyncRead + Send>>,
    pub resize: tokio::sync::mpsc::Sender<ExecSize>,
    pub status: ExecStatusFuture,
    pub abort: Box<dyn FnOnce() + Send>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ExecExit { Exited { code: u32 }, ShellNotFound, Failed { reason: Option<String> }, ConnectionLost }

pub fn classify_exec_status(status: Option<&kube::core::Status>) -> ExecExit;
pub fn map_exec_error(err: &kube::Error, target: &ExecTarget) -> K8xError;
pub async fn open_exec(conn: &ClusterConnection, target: &ExecTarget, shell: ExecShell,
                       size: ExecSize, timeout: Duration) -> Result<ExecChannels, K8xError>;
```

`classify_exec_status`:

| Status | Result |
|---|---|
| `None` | `ConnectionLost` |
| `status: Success` | `Exited { code: 0 }` |
| `Failure`, reason `NonZeroExitCode`, cause `ExitCode` parses as u32 | `Exited { code }` |
| `Failure`, message contains `no such file or directory` or `executable file not found` | `ShellNotFound` (message used for classification only, never echoed) |
| any other `Failure` | `Failed { reason: status_reason_token(reason) }` |

`map_exec_error` / `open_exec`: 403 ⇒ `K8s{Forbidden, reason token}`, hint names `pods/exec` and the namespace and a
`kubectl auth can-i create pods/exec -n <ns>` check (WebSocket exec authorizes as `create` on clusters with
`AuthorizePodWebsocketUpgradeCreatePermission`, `get` on older ones — the hint must not claim only one verb);
404 ⇒ `K8s{NotFound}`, hint names the pod and namespace; unparseable 4xx body ⇒ classified by HTTP code;
`Service`/`Auth`/`UpgradeConnection`/other ⇒ `K8s{Unknown}` with **static** text (never Display of the source error:
it can carry URL, headers, plugin output); handshake over `timeout` ⇒ `K8s{Unknown, reason "timeout"}`. Exactly one
request, no retry. kube reads the 4xx body before returning (uncapped — see §6 R3).

### 3.2 `k8x_term::pod_exec` (`crates/k8x-term/src/pod_exec.rs`) — pinned by `crates/k8x-term/tests/pod_exec.rs`

```rust
pub const POD_EXEC_SESSION_ID_PREFIX: &str = "x-";
pub const POD_EXEC_SESSIONS_CAP: usize = 16;            // per process — separate from TERMINAL_SESSIONS_CAP (16)
pub const POD_EXEC_SESSIONS_PER_WINDOW_CAP: usize = 8;  // separate from the 8 local shells per window
pub const POD_EXEC_WRITE_TIMEOUT: Duration = Duration::from_secs(5);
pub const POD_EXEC_EXITED_IDS_RETAINED: usize = 256;
pub const MAX_CLUSTER_ID_CHARS: usize = 253;

#[serde(rename_all = "camelCase", deny_unknown_fields)]   // Deserialize, specta
pub struct PodExecOpenRequest { cluster_id, namespace, pod, container: String, shell: ExecShell, cols: u16, rows: u16 }
impl PodExecOpenRequest { pub fn validate(&self) -> Result<(ExecTarget, PtySize), K8xError>; }
pub struct PodExecHandle { pub session_id: String }      // Serialize camelCase
#[serde(rename_all = "camelCase", tag = "type")]
pub enum PodExecEvent { Output { seq: u32, data: String, bytes: u32 }, Exit { seq: u32, exit: ExecExit } }
pub type PodExecSink = Box<dyn FnMut(PodExecEvent) + Send + 'static>;
pub type ExecConnectFuture = Pin<Box<dyn Future<Output = Result<ExecChannels, K8xError>> + Send>>;
pub trait ExecConnector: Send + Sync { fn connect(&self, target: ExecTarget, shell: ExecShell, size: ExecSize) -> ExecConnectFuture; }
pub struct KubeExecConnector { /* Arc<ClusterConnection> */ }
impl KubeExecConnector { pub fn new(conn: Arc<ClusterConnection>) -> Self; }   // open_exec(.., EXEC_OPEN_TIMEOUT)
pub struct PodExecOwner { pub window_label: String, pub cluster_id: String }
pub struct PodExecManager { /* private */ }               // Debug, Default
impl PodExecManager {
    pub fn new() -> Self;
    pub async fn open(&self, connector: &dyn ExecConnector, owner: PodExecOwner, target: ExecTarget,
                      shell: ExecShell, size: PtySize, sink: PodExecSink) -> Result<String, K8xError>;
    pub async fn write(&self, window_label: &str, session_id: &str, data: &[u8]) -> Result<(), K8xError>;
    pub async fn resize(&self, window_label: &str, session_id: &str, size: PtySize) -> Result<(), K8xError>;
    pub fn ack(&self, window_label: &str, session_id: &str, bytes: u32) -> Result<(), K8xError>;
    pub async fn close(&self, window_label: &str, session_id: &str) -> Result<(), K8xError>;
    pub async fn close_window(&self, window_label: &str) -> usize;
    pub async fn close_cluster(&self, cluster_id: &str) -> usize;
    pub fn len(&self) -> usize; pub fn is_empty(&self) -> bool;
}
```

Manager rules: caps checked (with a reservation, no TOCTOU — 10a L3) before `connect`; a refused/failed open never
retries and frees its slot; output read only while `CreditWindow::can_send()` (outstanding ≤ window + one chunk);
`seq` from 1, +1 per event; `Exit` is last; stdout EOF ⇒ await status ≤ `CLOSE_EXIT_TIMEOUT` (none ⇒
`ConnectionLost`); `close*` calls `abort`, stops the pump, and no event is delivered after it returns; exited ids are
remembered (bounded `POD_EXEC_EXITED_IDS_RETAINED`, 10a L7) so `close` is idempotent; a foreign window's id gets the
same error text as an unknown id; write/resize bounded by `POD_EXEC_WRITE_TIMEOUT` (10a L5 — never block a pool
thread). Tracing: ids + counts only.

### 3.3 `k8x-app` (`crates/k8x-app/src/pod_exec.rs`) — commands (tauri-specta; bindings committed in `[red]`)

| Command | Args | Returns | Rules |
|---|---|---|---|
| `pod_exec_open` | `window`, `request: PodExecOpenRequest`, `onEvent: Channel<PodExecEvent>` | `PodExecHandle` | `request.validate()` first; `state.connections[clusterId]` (NotFound if absent); `KubeExecConnector::new(conn)`; owner = `{window.label(), clusterId}`; sink failure ⇒ close off-thread |
| `pod_exec_write` | `window`, `sessionId`, `data: string` | `null` | `manager.write(label, ..)` |
| `pod_exec_resize` | `window`, `sessionId`, `cols`, `rows` | `null` | `PtySize::new` then `manager.resize` |
| `pod_exec_ack` | `window`, `sessionId`, `bytes: u32` | `null` | `manager.ack` |
| `pod_exec_close` | `window`, `sessionId` | `null` | `manager.close`; idempotent |

`AppState.pod_execs: Arc<PodExecManager>` (eager, cheap). Hooks: `stop_window_pod_execs` next to
`stop_window_terminals` (both `lib.rs` sites); `stop_cluster_pod_execs` next to both `stop_cluster_logs` calls in
`commands.rs` (disconnect + reconnect-replace).

## 4. Frozen interfaces — TypeScript (10b-2, Zone C)

### 4.1 `ui/src/lib/terminal/podExec.ts` — pinned by `podExec.test.ts`

`openPodExec(args: OpenPodExecArgs, onEvent: (e: PodExecUiEvent) => void): Promise<PodExecSession>` (same Channel /
mock-mode / idempotent close / swallowed ack / verbatim IpcError rules as CS-10a `openTerminal`; `exit.failed.reason`
normalized to `null` when absent); `POD_EXEC_NEEDS_DESKTOP = "Pod shell needs the k8x desktop app."`;
`DEFAULT_EXEC_SHELL = "sh"`; `toTerminalEvent(e)`; `execExitMessage(exit, shell)`; `execContainers(podContainers)`
(main containers only; init + ephemeral excluded — open question Q4).

### 4.2 Registry / keybinding (frozen-contract evolution, planner edit of CS-16a tests)

- New command `resource.shell`: title `Shell`, category `Resource`, when `clusterConnected`, **`mutating: true`**,
  **`agentAllowed: false`**, args = `POD_ARGS`, `cliEquivalent: null`. Agents get `agentForbidden` before args are
  read. It is the first mutating command (test "P1 registers no mutating command" evolved accordingly).
- Keybinding `{ key: "s", command: "resource.shell", when: "tableFocus", handledBy: "view" }` — PodsTable already maps
  `s` → `"shell"`; App passes `rowActions.shell`, so the "not available yet" hint disappears.
- Entry points: row key `s`, Inspector header button "Shell", palette. Flow and states (container picker when > 1 main
  container, shell choice `/bin/sh` default + "/bin/bash" option, tab title, exit/error banners, ShellNotFound
  "Open with /bin/sh" action, RBAC error with hint) are specified by the designer in `ui-ux.md` (design gate #28).

## 5. Acceptance tests (committed `[red]`)

| File | Tests | Red on stubs |
|---|---|---|
| `crates/k8x-kube/tests/pod_exec.rs` | 14 (13 unit/fake-API + `e2e_kind_exec_missing_pod_is_not_found`) | 10 fail; `exec_target_accepts_valid_names`, `shell_wire_is_sh_or_bash_only`, `transport_errors_map_to_static_text` pass on stubs (guards); e2e skips |
| `crates/k8x-term/tests/pod_exec.rs` | 17 (15 unit + `e2e_kind_exec_sh_roundtrip_resize_and_exit_code`, `e2e_kind_exec_bash_missing_reports_shell_not_found`) | 13 fail; 2 wire-shape tests pass (types are frozen in the stub); e2e skip |
| `ui/src/lib/terminal/podExec.test.ts` | 8 | 7 fail |
| `ui/src/lib/commands/registry.test.ts` (1 new + 2 evolved), `keybindings.test.ts` (1 evolved) | 4 | 4 fail |

Total 43 tests (≤ 50).

**Superseded / evolved merged tests (spec-owner ruling, with reasons):**
- `registry.test.ts` "only switchContext and toggleTerminal are closed to agents" — evolved: `resource.shell` is
  agent-forbidden (exec is never agent-reachable, T2), so the closed set becomes switchContext, toggleTerminal, resource.shell.
- `registry.test.ts` "P1 registers no mutating command" — evolved: the only mutating command is `resource.shell`.
- `ui/src/lib/commands/registry.goto.test.ts` (CS-16b freeze: 20 ids, exactly 2 agent-forbidden) — evolved to 21 ids
  incl. `resource.shell` and 3 agent-forbidden. Reason: the new command is the 21st id and is `agentAllowed:false`.
- `ui/src/lib/commands/cheatsheet.test.ts` (Table section frozen as `/ Esc R Enter D L`) — evolved to add the
  `S` / `Shell` row last (order = keybinding declaration order, `cheatsheet.ts`). Reason: new `s` → `resource.shell` binding when `tableFocus`.
- `ui/src/App.inspector.test.tsx` (CS-08a freeze: "s / y / Shift+F show a not-available hint and open nothing") —
  evolved to "y / Shift+F show a not-available hint and open nothing": the `s` keypress and the
  "Shell (s) is not available yet" assertion are removed; `y`/Shift+F assertions unchanged. Reason: §4.2 freezes
  that App passes `rowActions.shell`, so the `s` hint disappears; the new behaviour is pinned by the 10b-2 tests
  (podExec/PodExecPicker/registry). Round-2 verifier BLOCKER (2026-11-14). Ruled by the spec owner (Claude) in the commit that
  adds this entry; the edit was drafted by the implementer (which must not edit tests) and adopted after review. `PodsTable.select.test.tsx` is unaffected (it renders
  PodsTable without a `shell` action, so the hint still shows there).

e2e run: `just it "-E 'test(e2e_kind_exec)'"` (busybox:1.36, `IfNotPresent` — NOT preloaded on kind: pulled on first use, network required for e2e; per-test
namespace `k8x-e2e-exec-*`, deleted with `--wait=false`).

## 6. Mini threat model (Zone B)

| # | Input / asset | Trust | Threat | Control |
|---|---|---|---|---|
| T1 | IPC `PodExecOpenRequest` | untrusted webview | command injection, path injection into `/namespaces/{ns}/pods/{pod}/exec` (kube-core does not percent-encode), extra fields (command/env/context) | enum shell → fixed argv; DNS-1123 validation of ns/pod/container; `deny_unknown_fields`; tests T-kube `exec_target_rejects…`, T-term `open_request_wire_shape…` |
| T2 | Cluster choice | window state | exec on a different cluster than the user sees; agent hopping clusters (#34) | uses `state.connections[clusterId]` only; never kubeconfig current-context; no MCP/ACP/agent path; `resource.shell` `agentAllowed:false` |
| T3 | Remote stdout | untrusted container | memory exhaustion, slow consumer | credit window 256 KiB + kube buffers 64 KiB (back-pressure to the socket); `Utf8Carry`; xterm escapes per 10a (OSC 52/8 off) |
| T4 | Errors / logs | — | leaking exec URL, bearer token, Status message, plugin output | static/token-only errors; tracing ids + counts; manual `Debug` on `ExecChannels`; tests with MARKER/`Bearer` |
| T5 | RBAC 403 | API server | retry storm, confusing error | one request, mapped `Forbidden` + `pods/exec` hint |
| T6 | Lifecycle | — | orphaned WebSocket after window close / disconnect; session cap exhaustion | `close_window` (reload/destroy), `close_cluster` (disconnect/replace), caps 8/16, sink-failure self-heal; **in-flight cancellation (security review M1):** reservations carry the owner (window + cluster) and a cancelled flag, `close_where` cancels matching pending opens, `commit` fails (channels aborted, "pod exec session was closed while connecting") when cancelled, and `pod_exec_open` re-checks `Arc::ptr_eq` of `state.connections[clusterId]` after `open`; **stdin lock bound (L1):** `write` acquires the stdin lock inside `POD_EXEC_WRITE_TIMEOUT` |
| T7 | Exec is a write | — | user runs commands in prod pods (mutation-capable) | `mutating:true`; prod confirmation is open question Q3 (no confirmation in 10b) |

Residual (accepted for 10b, recorded): **R1** any first-party webview can exec on any connected `clusterId` (no
server-side window→cluster binding — same as logs today). **R2 / A1 gate:** before CS-19/CS-20, `pod_exec_*` (with
`terminal_*`) MUST be excluded from MCP/ACP/app-control by an explicit capability or `app_manifest` allowlist.
**R3:** kube `Client::connect` reads 4xx bodies uncapped before `open_exec` returns — add `exec.rs` to the tracked
uncapped list (ipc-contract §20.8 / `docs/agent/03-security.md`, Zone A — spec owner).

Residuals recorded by security review round 1 (accepted for 10b-1): **I1** tungstenite defaults (16 MiB frame / 64 MiB
message) apply and kube exposes no hook to lower them, so a hostile API server can force a transient allocation up to
that bound per message (same family as R3; also listed in ipc-contract §20.8). **I2** the exit status code is read from
the Status frame body, not the HTTP status — residual; a lying server can only mislabel the exit of its own session.
**I5** no pong/keep-alive deadline: a silent half-open connection is detected only by TCP/kube timeouts or by the user
closing the session — residual.

## 7. Evidence plan

- EVD-cs-10b-pod-exec-1: `just it "-E 'test(e2e_kind_exec)'"` log (sh round trip, resize, exit code, bash
  ShellNotFound, missing pod) — mandatory.
- EVD-cs-10b-pod-exec-2: `just check` + `just ui-check` + `just guard` logs — mandatory.
- EVD-cs-10b-pod-exec-3: GUI video ≤ 90 s (row `s` → picker → shell → resize → exit; RBAC 403 message) —
  `deferred (pre-demo)` per DECISIONS #32.

## 8. Open questions (Q1–Q5 all RESOLVED per DECISIONS #37)

- **Q1 — RESOLVED:** `kube` feature `ws` approved and enabled in 3ef8933 (DECISIONS #37).
- **Q2 — RESOLVED (#37):** caps separate from local shells (8/window, 16/process each) — chosen because exec holds a WebSocket, not a
  process/pty; shared caps would let pod shells starve local shells.
- **Q3 — RESOLVED (#37: no prod confirm):** confirm before exec into "production" namespaces/contexts? Default: no confirmation in 10b (no prod marker
  exists yet); revisit with context colours/UXR.
- **Q4 — RESOLVED (#37: excluded):** ephemeral (debug) containers excluded from the picker. Default: excluded.
- **Q5 — RESOLVED (#37; CS-19/20 on hold since 2026-11-14 per DECISIONS #38, so A1 is non-blocking for now):** record A1 (capability/app_manifest allowlist excluding `terminal_*` and `pod_exec_*` from agent paths) as a
  DECISIONS row gating CS-19/CS-20.
