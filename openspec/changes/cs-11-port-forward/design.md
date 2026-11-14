# CS-11 — Port-forward + statusbar badge: design (frozen interfaces)

> Planner: Claude (task-planner), 2026-11-14. Base `8d617ba` (integration). Binding inputs: DECISIONS #28, #29,
> #34, #35 (port-forward note — see D1), #37, #38; CS-10b (`openspec/changes/cs-10b-pod-exec/` design + security
> reviews: reservations with owner + cancelled flag (M1), caps, window ownership, cleanup hooks, `Arc::ptr_eq`
> re-check); kube-client 5.0.0 `api/portforward.rs` (read 2026-11-14). Everything under "Frozen" is pinned by the
> committed acceptance tests; changing it requires a new planner pass.

- Zone: **B** (11-1) + **C** (11-2). No Zone A code.
- Implementer: 11-1 → OpenCode (cheap model) on frozen interfaces, escalate to Claude Sonnet after 2 CI failures;
  11-2 → OpenCode after the design gate.
- New dependencies: **NONE** (tokio features `net`, `rt`, `io-util` on `k8x-kube` — already-locked crate; the `[red]`
  commit leaves `Cargo.lock` unchanged).

## 0. Zones, split, implementer routing

| Stage | Part | Zone | Implementer |
|---|---|---|---|
| **11-1** | `crates/k8x-kube/src/port_forward.rs` — target/port validation, preflight, error mapping, `open_port_forward` over kube `ws` | B | OpenCode on `ai/oc/cs-11-1-port-forward` (stacked on this branch), after the design gate |
| 11-1 | `crates/k8x-kube/src/port_forward_session.rs` — wire DTOs, `PortForwardManager` (listeners, caps, counters, idle, ownership), `KubePortForwardConnector` | B | same branch |
| 11-1 | `crates/k8x-app/src/{port_forward.rs,state.rs,lib.rs,commands.rs}` — 3 commands + 3 cleanup hooks | B | same branch |
| **11-2** | `ui/src/lib/portForward/portForward.ts`, registry + keybinding, dialog, statusbar badge, forwards list, App wiring | C | OpenCode on `ai/oc/cs-11-2-ui`, stacked on 11-1 green, after the design gate (`feature.md` + `ui-ux.md` approved) |

No Zone A part: the connection is `ClusterConnection::client()` (public); `client.rs`, `auth/*`, `kubeconfig/*`,
capabilities and `tauri.conf.json` are untouched. Spec-owner (Zone A) follow-up at merge: one "known uncapped" line
in `docs/agent/03-security.md` (R3) and, if the maintainer approves, the DECISIONS #35 wording (D1) + its
`docs/agent/` mirror.

## 1. Dependencies

kube-rs `Api::<Pod>::portforward` / `Portforwarder` exist behind `ws`, already enabled (DECISIONS #37). The manager
needs tokio `net` (TcpListener/TcpStream), `rt` (spawn) and `io-util` (duplex, AsyncRead/WriteExt) in `k8x-kube` —
features of the locked `tokio`, no new crate (`git diff Cargo.lock` empty, verified in `[red]`). No `tokio-util`,
no `bytes`, no `socket2` as direct deps: use `Notify`/`JoinSet`/`AbortHandle` and a manual counted copy loop.

## 2. Architecture and decisions

```
UI (C)                               k8x-app (B, glue)                         k8x-kube::port_forward_session (B)          k8x-kube::port_forward (B)
 Shift+F / palette resource.portForward
  → dialog: declared TCP ports (describePod, main containers) + free entry, local port ("" = any)
  → startPortForward(args) ─────────► port_forward_start(req, Channel) ─ validate ─► PortForwardManager::start           KubePortForwardConnector
 statusbar badge (active count)        conn = state.connections[clusterId]         reserve → bind 127.0.0.1:<p> →           preflight → capped pod GET
 forwards list: copy 127.0.0.1:<p>,    Arc::ptr_eq re-check after start           preflight → commit → accept loop          + SSAR (fail-open)
   Stop → port_forward_stop            port_forward_list (this window only)       per TCP conn: reserve slot → connect ──►  open_port_forward → 1 WebSocket
 ended event → toast/list state        window destroy/reload, disconnect, reconnect-replace → close_window / close_cluster
```

- **D1 — Native, window-pinned (DECISIONS #29/#34/#37).** Port-forward uses kube-rs on the window's
  `Arc<ClusterConnection>` (`state.connections[clusterId]`); never a new client, never kubeconfig
  `current-context`, never a `kubectl` child (03-security: "no new shell-out"). DECISIONS #35 says "CS-11
  port-forward dùng tham số `--context`/`--namespace`, không dùng overlay" — written when CS-11 was assumed to wrap
  kubectl. The "no overlay" half holds; **proposed amendment (maintainer):** "CS-11 port-forward chạy native bằng
  kube-rs trên connection của window (không overlay, không gọi kubectl)". Open question Q1; not blocking `[red]`.
- **D2 — Remote port: any 1–65535, declared or typed.** `containerPort` is informational in Kubernetes (a container
  can listen on undeclared ports; kubectl forwards to any port). The security boundary is RBAC
  `create pods/portforward`, not the spec. The backend therefore accepts any remote port; the UI *suggests* declared
  TCP ports of main containers (`declaredPorts`, from the existing `describePod` payload) and allows free entry.
  Port-forward has no container parameter (it targets the pod network namespace) and is TCP only (UDP/SCTP
  declarations are not offered).
- **D3 — Local listener.** Bind address is always `Ipv4Addr::LOCALHOST` (never `0.0.0.0`/`::`; the request has no
  host field and rejects unknown fields). Local port `0` = OS-chosen (reported back), otherwise `1024..=65535`
  (privileged ports refused). Bind happens before any API request; `AddrInUse` and `PermissionDenied` (Windows
  Hyper-V excluded ranges, WSAEACCES) map to one static `IpcValidation` that names the port.
- **D4 — One WebSocket per TCP connection.** kube-rs returns one stream per port per `portforward()` call, so every
  accepted connection performs its own handshake. A connection slot (per-forward and process caps) is reserved
  **before** the handshake; over a cap the socket is closed at once (no handshake, `rejectedConnections += 1`).
  Each kube connection holds two 1 MiB duplex buffers, hence the process cap of 32 connections (≈ 64 MiB worst case).
  kube's `Portforwarder` has **no abort-on-drop**: the k8x `PortForwardStream::abort` closure owns it and is called
  exactly once on every teardown path.
- **D5 — Start preflight, no probe handshake.** A probe WebSocket would make the kubelet dial the app port (a visible
  connect/close on the app). Instead `start` does a capped pod GET (`discovery::fetch_capped`, cap
  `PREFLIGHT_POD_BODY_CAP`): 404 ⇒ `NotFound`; `status.phase != Running` ⇒ `K8s{Unknown, "PodNotRunning"}` (kubectl
  parity), then one SelfSubjectAccessReview `create pods/portforward` (03-security "SSAR before acting"), read with
  `PREFLIGHT_SSAR_BODY_CAP`: `allowed: false` ⇒ `Forbidden` + hint. An SSAR that cannot be evaluated (any error)
  **fails open** — the handshake is authorized server-side anyway, the SSAR only gives a fast, clear error.
- **D6 — When a forward ends.** A handshake that maps to `NotFound` (pod deleted/replaced under another name) or
  `Forbidden` (RBAC revoked) ends the whole forward: listener closed, entry removed, one `Ended{podNotFound|forbidden}`
  event. Any other handshake failure (timeout, transport) or a kubelet error-channel message (e.g. "connection
  refused" inside the pod) closes only that TCP connection and counts `connectionErrors`. A pod deleted while the
  forward is idle is detected on the next connection (residual R4; a StatefulSet pod recreated under the same name is
  reached again — kubectl behaves the same per connection).
- **D7 — Events and counters.** Each `start` gets its own `Channel<PortForwardEvent>` (owner window only, CS-10b
  pattern — never the global bus). The only event is `ended` (state transition). Counters
  (`active/total/rejected` connections, `connectionErrors`, `bytesToPod/bytesFromPod`) are read through
  `port_forward_list` (the UI polls it ≤ 1/s only while the forwards list is open; the badge count comes from the
  UI store, refreshed by `list` on mount, after start/stop/ended and after cluster connect/disconnect).
- **D8 — Lifecycle (interim window-scoped rule, 02-conventions).** Forwards belong to the window that started them
  (until the W7 SessionManager). `close_window` on reload/destroy; `close_cluster` on `cluster_disconnect` and
  reconnect-replace; in-flight starts are cancelled like CS-10b M1 (reservation keyed by id with owner +
  `cancelled` flag; `commit` fails when cancelled; `port_forward_start` re-checks `Arc::ptr_eq` of the connection
  after `start` returns) **plus an active wake-up**: each reservation carries a cancel signal (`Notify` or oneshot)
  and `start` races `connector.preflight` against it, so `close_window`/`close_cluster` make a pending `start` return
  `Err` promptly (listener dropped, slot freed, no event). Deliberate difference from CS-10b, where the pending step
  was bounded by the 30 s handshake timeout; here the test uses a preflight that never resolves.
- **D9 — Command.** `resource.portForward`: `mutating: true` (it opens a network path into the pod — RBAC verb
  `create`, same class as exec; it is approval-gated for agents once CS-20 exists), `agentAllowed: false` (no
  MCP/ACP/agent path; A1 gate before CS-19/20, DECISIONS #37/#38).

## 3. Frozen interfaces — Rust

### 3.1 `k8x_kube::port_forward` (`crates/k8x-kube/src/port_forward.rs`) — pinned by `tests/port_forward.rs`

```rust
pub const PORT_FORWARD_OPEN_TIMEOUT: Duration = Duration::from_secs(30);
pub const PORT_FORWARD_PREFLIGHT_TIMEOUT: Duration = Duration::from_secs(15);
pub const MIN_LOCAL_PORT: u16 = 1024;
pub const MAX_POD_NAME_LEN: usize = 253;
pub const PREFLIGHT_POD_BODY_CAP: usize = 1024 * 1024;
pub const PREFLIGHT_SSAR_BODY_CAP: usize = 64 * 1024;

pub struct PortForwardTarget { /* private */ }        // Debug, Clone, PartialEq, Eq
impl PortForwardTarget {
    /// ns = RFC 1123 label (validate_namespace); pod = RFC 1123 subdomain ≤ 253; remote_port 1..=65535.
    /// IpcValidation naming `namespace` | `pod` | `remotePort`; never echoes control chars.
    pub fn new(namespace: &str, pod: &str, remote_port: u16) -> Result<PortForwardTarget, K8xError>;
    pub fn namespace(&self) -> &str; pub fn pod(&self) -> &str; pub fn remote_port(&self) -> u16;
}
pub fn validate_local_port(port: u16) -> Result<u16, K8xError>;   // 0 | 1024..=65535; else IpcValidation naming `localPort` + "1024"
pub type PortForwardErrorFuture = Pin<Box<dyn Future<Output = Option<String>> + Send>>;
pub struct PortForwardStream {                         // manual Debug (no fields)
    pub io: tokio::io::DuplexStream,
    pub error: PortForwardErrorFuture,                 // Some(text) = kubelet error — classification only, never echoed
    pub abort: Box<dyn FnOnce() + Send>,               // owns kube's Portforwarder; call exactly once
}
pub fn map_port_forward_error(err: &kube::Error, target: &PortForwardTarget) -> K8xError;
pub async fn preflight_port_forward(conn: &ClusterConnection, target: &PortForwardTarget,
                                    timeout: Duration) -> Result<(), K8xError>;
pub async fn open_port_forward(conn: &ClusterConnection, target: &PortForwardTarget,
                               timeout: Duration) -> Result<PortForwardStream, K8xError>;
```

| Situation | Result |
|---|---|
| 403/401 on the handshake | `K8s{Forbidden, reason token}`; hint names `pods/portforward`, the namespace and `kubectl auth can-i create pods/portforward -n <ns>` |
| 403/401 on the preflight pod GET | `K8s{Forbidden}`; hint: port-forward needs `get pods` and `create pods/portforward` in the namespace (not pinned beyond `Forbidden`) |
| 403/401 on the SSAR HTTP call itself | fail open (as any SSAR failure) |
| SSAR `status.allowed == false` | `K8s{Forbidden}` with the same hint; SSAR `reason`/`evaluationError` never echoed |
| SSAR request/parse failure | fail open → `Ok(())` |
| 404 | `K8s{NotFound}`; hint names pod + namespace |
| pod `status.phase` ≠ `Running` | `K8s{Unknown, reason "PodNotRunning"}`; hint names pod + namespace |
| unparseable 4xx body | classified by HTTP code |
| `Service`/`Auth`/`UpgradeConnection`/other | `K8s{Unknown}` static text (never Display of the source: URL, headers, plugin output) |
| over `timeout` | `K8s{Unknown, reason "timeout"}` |

Wire: preflight = `GET /api/v1/namespaces/<ns>/pods/<pod>` then `POST
/apis/authorization.k8s.io/v1/selfsubjectaccessreviews` with `spec.resourceAttributes = {namespace, verb:"create",
resource:"pods", subresource:"portforward", name:<pod>}` (exactly these keys); handshake = `GET
…/pods/<pod>/portforward?ports=<remote>` (kube emits a leading `&`; one request, no retry). The SSAR POST uses a
private capped send/read helper in the same file (`Client::send` + body read ≤ cap, like `fetch_capped`) — never
`Client::request`/typed `Api::create` (uncapped, logs bodies on decode errors).

### 3.2 `k8x_kube::port_forward_session` (`crates/k8x-kube/src/port_forward_session.rs`) — pinned by `tests/port_forward_session.rs`

```rust
pub const PORT_FORWARD_ID_PREFIX: &str = "f-";
pub const PORT_FORWARDS_PER_WINDOW_CAP: usize = 8;
pub const PORT_FORWARDS_CAP: usize = 16;
pub const PORT_FORWARD_CONNECTIONS_PER_FORWARD_CAP: usize = 16;
pub const PORT_FORWARD_CONNECTIONS_CAP: usize = 32;
pub const PORT_FORWARD_IDLE_TIMEOUT: Duration = Duration::from_secs(15 * 60);
pub const PORT_FORWARD_ENDED_IDS_RETAINED: usize = 256;
pub const MAX_CLUSTER_ID_CHARS: usize = 253;

#[serde(rename_all = "camelCase", deny_unknown_fields)]          // Deserialize, specta
pub struct PortForwardStartRequest { cluster_id, namespace, pod: String, remote_port: u16, local_port: u16 }
impl PortForwardStartRequest { pub fn validate(&self) -> Result<(PortForwardTarget, u16), K8xError>; }
#[serde(rename_all = "camelCase")]                                // Serialize, specta, PartialEq
pub struct PortForwardInfo { forward_id, cluster_id, namespace, pod: String, remote_port: u16, local_port: u16,
    local_address: String /* listener.local_addr(): "127.0.0.1:<p>" */, active_connections: u32,
    total_connections: u32, rejected_connections: u32, connection_errors: u32,
    #[specta(type = u32)] bytes_to_pod: u64, #[specta(type = u32)] bytes_from_pod: u64 }  // TS number, JSON full u64
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum PortForwardEndReason { PodNotFound, Forbidden, ListenerFailed, ClusterDisconnected }
#[serde(rename_all = "camelCase", tag = "type")]
pub enum PortForwardEvent { Ended { reason: PortForwardEndReason } }
pub type PortForwardSink = Box<dyn FnMut(PortForwardEvent) + Send + 'static>;
pub type PortForwardPreflightFuture = Pin<Box<dyn Future<Output = Result<(), K8xError>> + Send>>;
pub type PortForwardConnectFuture = Pin<Box<dyn Future<Output = Result<PortForwardStream, K8xError>> + Send>>;
pub trait PortForwardConnector: Send + Sync {
    fn preflight(&self, target: PortForwardTarget) -> PortForwardPreflightFuture;   // once per start
    fn connect(&self, target: PortForwardTarget) -> PortForwardConnectFuture;       // once per TCP connection
}
pub struct KubePortForwardConnector { /* Arc<ClusterConnection> */ }
impl KubePortForwardConnector { pub fn new(conn: Arc<ClusterConnection>) -> Self; } // PREFLIGHT/OPEN timeouts
pub struct PortForwardOwner { pub window_label: String, pub cluster_id: String }
pub struct PortForwardLimits { pub forwards_per_window, forwards_total, connections_per_forward,
                               connections_total: usize, pub idle_timeout: Duration }  // Default = constants
pub struct PortForwardManager { /* private */ }        // Debug, Default
impl PortForwardManager {
    pub fn new() -> Self; pub fn with_limits(limits: PortForwardLimits) -> Self;
    pub async fn start(&self, connector: Arc<dyn PortForwardConnector>, owner: PortForwardOwner,
                       target: PortForwardTarget, local_port: u16, sink: PortForwardSink) -> Result<PortForwardInfo, K8xError>;
    pub async fn stop(&self, window_label: &str, forward_id: &str) -> Result<(), K8xError>;
    pub fn list(&self, window_label: &str) -> Vec<PortForwardInfo>;
    pub async fn close_window(&self, window_label: &str) -> usize;
    pub async fn close_cluster(&self, cluster_id: &str) -> usize;
    pub fn len(&self) -> usize; pub fn is_empty(&self) -> bool;
}
```

Manager rules (all pinned): `start` order = reserve (window + process caps, no TOCTOU) → bind `127.0.0.1:<p>` →
`connector.preflight` raced against the reservation's cancel signal (D8) → commit (fails when cancelled) → spawn the
accept loop; a refused/failed/cancelled start calls nothing further and frees listener + slot.
**Abort ownership:** each live connection's `PortForwardStream::abort` sits in a shared take-once slot (e.g.
`Arc<Mutex<Option<Box<dyn FnOnce() + Send>>>>`) registered with its forward; whichever path takes it first — the
connection task on normal end/error/idle, or `stop`/`close_*`/forward end synchronously under the registry — calls
it. Aborting a task or a `JoinSet` alone is NOT enough: it drops the closure without calling it and orphans kube's
`Portforwarder` (T7). `stop` returns only after every abort of that forward has been called (pinned:
`stop_closes_listener_aborts_streams_and_is_idempotent`). Per accepted connection: reserve slot → `connector.connect` → counted
bidirectional copy (live counters) with idle timeout → `abort()` once → release slot. `stop`/`close_window`: no event,
and none after they return; `close_cluster`: `Ended{clusterDisconnected}` delivered before it returns. `stop` of an
ended id is `Ok`; a foreign id gets exactly the unknown-id error; `list` returns only the caller's forwards in start
order. Tracing: ids, ports and counts only — never bytes, URL, tokens or the kubelet error text.

### 3.3 `k8x-app` (`crates/k8x-app/src/port_forward.rs`) — commands (tauri-specta; bindings committed in `[red]`)

| Command | Args | Returns | Rules |
|---|---|---|---|
| `port_forward_start` | `window`, `request: PortForwardStartRequest`, `onEvent: Channel<PortForwardEvent>` | `PortForwardInfo` | `request.validate()` first; `state.connections[clusterId]` (NotFound if absent); `KubePortForwardConnector::new(conn)`; owner = `{window.label(), clusterId}`; after `start`, `Arc::ptr_eq` re-check ⇒ stop + `Invalid` |
| `port_forward_stop` | `window`, `forwardId` | `null` | `forwardId` non-blank, ≤ `MAX_SESSION_ID_LEN`; `manager.stop(label, ..)`; idempotent |
| `port_forward_list` | `window` | `PortForwardInfo[]` | `manager.list(label)` |

`AppState.port_forwards: Arc<PortForwardManager>` (eager, cheap). Hooks: `stop_window_port_forwards` next to
`stop_window_pod_execs` (both `lib.rs` sites); `stop_cluster_port_forwards` next to both `stop_cluster_pod_execs`
calls in `commands.rs` (disconnect + reconnect-replace). The sink only does `on_event.send(..)`; a failed send is
ignored (window hooks clean up).

## 4. Frozen interfaces — TypeScript (11-2, Zone C)

### 4.1 `ui/src/lib/portForward/portForward.ts` — pinned by `portForward.test.ts`

`startPortForward(args: StartPortForwardArgs, onEnded: (reason) => void): Promise<PortForwardHandle>` (`{info,
stop()}`; one Channel set before the invoke; exactly the 5 request keys; `stop()` idempotent, never rejects, cuts
delivery; typed `IpcError` rethrown verbatim; mock mode ⇒ `PORT_FORWARD_NEEDS_DESKTOP = "Port forwarding needs the
k8x desktop app."`); `listPortForwards()` (mock ⇒ `[]`); `MIN_LOCAL_PORT = 1024`; `parseLocalPort(text)` (`""`/`"0"`
⇒ 0, else digits 1024–65535, message names 1024); `parseRemotePort(text)` (1–65535); `declaredPorts(containers)`
(main only, TCP only, spec order, first occurrence of a port wins); `localAddress(info)` = `127.0.0.1:<localPort>`;
`endedMessage(reason)`; `activeForwardsLabel(n)` (`null` at 0, `"1 active port forward"`, `"N active port forwards"`).

### 4.2 Registry / keybinding (frozen-contract evolution, planner edit of CS-16a/CS-16b tests)

- `resource.portForward` appended after `resource.shell` in `COMMAND_IDS` (22 ids): title `Port Forward`, category
  `Resource`, when `clusterConnected`, **`mutating: true`**, **`agentAllowed: false`**, args `POD_ARGS`,
  `cliEquivalent: null`.
- Keybinding `{ key: "shift+f", command: "resource.portForward", when: "tableFocus", handledBy: "view" }` appended
  after `s` (cheat sheet row `Shift+F` / `Port Forward`). PodsTable already maps Shift+F → `"portForward"`; App
  passes `rowActions.portForward`, so the "not available yet" hint disappears in App (PodsTable alone keeps it).

### 4.3 UI surfaces (details by the designer in `ui-ux.md`, design gate #28)

- Entry points: row `Shift+F`, palette `Port Forward`, (optional, ui-ux decides) Inspector header button.
- Dialog — `data-testid="port-forward-dialog"`, shows the pod name; remote port = declared TCP ports picker + free
  entry; local port field (empty = any free port); Start; errors shown verbatim from the typed `IpcError`
  (403 hint, port in use, pod not running). Nothing is forwarded before Start. The dialog opens in mock mode too
  (pinned by `App.inspector.test.tsx`, which runs in jsdom = mock mode); only Start surfaces
  `PORT_FORWARD_NEEDS_DESKTOP`. Declared ports come from the existing `describePod` (mock data in mock mode).
- Statusbar badge — `data-testid="port-forward-badge"`, hidden when no forward is active (keeps App.icons statusbar
  assertions intact), shows the count, `aria-label = activeForwardsLabel(n)`, opens the forwards list.
- Forwards list — per forward: `pod:remote → 127.0.0.1:<local>`, live counters, Copy address, Stop; ended forwards
  show `endedMessage` until dismissed.

## 5. Acceptance tests (committed `[red]`)

| File | Tests | Red on stubs |
|---|---|---|
| `crates/k8x-kube/tests/port_forward.rs` | 14 (13 unit/fake-API + `e2e_kind_port_forward_preflight_missing_pod_is_not_found`) | 13 fail; e2e skips |
| `crates/k8x-kube/tests/port_forward_session.rs` | 20 (18 unit + `e2e_kind_port_forward_http_round_trip`, `e2e_kind_port_forward_pod_deleted_ends_forward`) | 17 fail; `info_and_event_wire_shape` passes (types frozen in stub); e2e skip |
| `ui/src/lib/portForward/portForward.test.ts` | 8 | 8 fail |
| `ui/src/lib/commands/registry.test.ts` (1 new + 2 evolved), `registry.goto.test.ts` (1 evolved), `keybindings.test.ts` (1 evolved), `cheatsheet.test.ts` (1 evolved) | 6 | 6 fail |
| `ui/src/App.inspector.test.tsx` (1 new + 1 evolved) | 2 | new fails (no dialog); evolved passes |

Total 50 tests. Test support change: `crates/k8x-kube/tests/support/mod.rs` now drains the request body and records it
as `Seen.body` (needed for the SSAR POST; other suites unaffected).

**Superseded / evolved merged tests (planner edits, reasons):**
- `ui/src/App.inspector.test.tsx` "y / Shift+F show a not-available hint and open nothing" (CS-08a freeze, evolved by
  CS-10b) → "y shows a not-available hint and opens nothing": the Shift+F press and its "Port forward (Shift+F) is not
  available yet" assertion are removed; the new behaviour is pinned by "Shift+F opens the port-forward dialog for the
  selected pod". Reason: §4.2 — App passes `rowActions.portForward`.
- `registry.test.ts` "the only mutating command is resource.shell" → `["resource.shell", "resource.portForward"]`
  (D9). "only switchContext and toggleTerminal are closed to agents" → + `resource.portForward` (T2).
- `registry.goto.test.ts` (CS-16b freeze, evolved by CS-10b: 21 ids / 3 agent-forbidden) → 22 ids / 4 agent-forbidden.
- `keybindings.test.ts` frozen P1 table → + `["shift+f", "resource.portForward", "view"]`.
- `cheatsheet.test.ts` Table section → + `["Shift+F", "Port Forward"]` (last; declaration order).
- Unaffected (checked): `PodsTable.select.test.tsx` (renders PodsTable without a `portForward` action — hint still
  shows), `rowKeys.test.ts` (pure), palette and `App.icons.test.tsx` (badge hidden at 0).

e2e: `just kind-up`, then `just it "-E 'test(e2e_kind_port_forward)'"` — busybox:1.36 `httpd` on :8080 serving a
marker (`IfNotPresent`, NOT preloaded on kind: pulled on first use, network required for e2e); per-test namespaces
`k8x-e2e-pf-*`, deleted with `--wait=false`. Fixture smoke-checked by the planner on kind v1.33.12 (2026-11-14:
pod Ready, `wget -qO- 127.0.0.1:8080` inside the pod returns `k8x-pf-ok`); the e2e helper reads until the marker
(or EOF), so it does not depend on the in-pod close propagating as EOF through the WebSocket.

## 6. Mini threat model (Zone B)

| # | Input / asset | Trust | Threat | Control |
|---|---|---|---|---|
| T1 | IPC `PortForwardStartRequest` | untrusted webview | path injection into `/namespaces/{ns}/pods/{pod}/portforward` (kube-core does not percent-encode); bind-address/host/context smuggling | DNS-1123 ns/pod validation; ports are `u16` + range rules; `deny_unknown_fields`; bind address hard-coded `127.0.0.1` (tests `start_request_wire_shape_and_validation`, `start_binds_loopback…`, `target_rejects…`) |
| T2 | Cluster choice | window state | forwarding into a cluster the user does not see; agent hopping (#34) | `state.connections[clusterId]` only; never current-context/kubectl; `resource.portForward` `agentAllowed:false`; no MCP/ACP path (A1 gate) |
| T3 | Local exposure | local machine | LAN peers reach the pod through the forward | loopback-only bind; privileged local ports refused. Residual R1: any local process/user can connect to `127.0.0.1:<p>` (kubectl parity) |
| T4 | Resource exhaustion | local clients / API server | connect storm → handshake storm; memory (2 MiB per kube connection) | slot reserved before the handshake; caps 16/forward, 32/process; 8/window, 16/process forwards; idle 15 min; handshake 30 s; preflight 15 s; capped preflight bodies |
| T5 | Errors / logs | — | leaking URL, bearer token, Status message, SSAR reason, kubelet error text (pod UID, netns path), forwarded bytes | static/token-only errors; kubelet text classification-only; tracing ids/ports/counts; manual `Debug` on streams; tests with MARKER/`Bearer` |
| T6 | RBAC | API server | retry storm, confusing error | one request per handshake, no retry; SSAR preflight gives the `pods/portforward` hint; 403 on a later handshake ends the forward (`forbidden`) |
| T7 | Lifecycle | — | orphan listener/WebSocket after stop, window close, disconnect, reconnect-replace, pod deletion; cancelled start leaking a listener | explicit `abort` on every path (kube has no abort-on-drop); `close_window`/`close_cluster` incl. pending starts (M1 pattern); `Arc::ptr_eq` re-check; 404 ⇒ forward ends |
| T8 | Port-forward is data-plane access | — | user exposes a prod DB locally | `mutating:true` (approval-gated for agents at CS-20); no prod confirmation in CS-11 (same ruling as exec, #37) |

Residuals (accepted, recorded): **R1** loopback is reachable by any local process/user (no per-user auth on the
socket; Windows has no `SO_EXCLUSIVEADDRUSE` without a new dep). **R2** any first-party webview can forward on any
connected `clusterId` (same as logs/exec, CS-10b R1). **R3** the handshake goes through kube `Client::connect`,
which reads a 4xx body uncapped (bounded by the 30 s timeout) and tungstenite's 16/64 MiB frame/message defaults
apply — add `port_forward.rs` to the tracked uncapped list in `docs/agent/03-security.md` (Zone A, spec owner at
merge). **R4** a pod deleted while the forward is idle is detected on the next connection only. **R5** A1 gate:
before CS-19/20, `port_forward_*` joins `terminal_*`/`pod_exec_*` in the explicit agent-exclusion allowlist.

Round-1 security review additions (Zone B, 2026-11-15; see `security-review-zone-b.md`):

| # | Threat | Control |
|---|---|---|
| T4b (M1) | double release of a connection slot when teardown races a closing connection task drifts `live_connections` low and lifts the 32-connection process cap | `teardown` drains `forward.aborts` under the state lock (state, counters, aborts) and releases each conn once via `released.swap(true)`; `release_conn` swaps after taking the state lock, so both paths serialize; wake/abort run outside the lock |
| T4c (L1) | a local SYN+RST makes `accept()` fail and kills the forward | `ConnectionAborted`/`ConnectionReset`/`Interrupted` continue the accept loop; any other error ends the forward (`listenerFailed`), no retry loop |

Residuals added: **R6 (L2)** handshakes in flight after a teardown may briefly exceed 32 WebSockets for at most 30 s
(`PORT_FORWARD_OPEN_TIMEOUT`); abort-once stays correct. **R7 (L3)** a window destroyed between validation and
reservation can leave an orphan forward until cluster disconnect/app exit (same as CS-10b).

## 7. Evidence plan

- EVD-cs-11-port-forward-1: `just it "-E 'test(e2e_kind_port_forward)'"` log (HTTP round trip ×2, byte counters,
  pod deleted ⇒ `podNotFound`, missing pod preflight) — mandatory.
- EVD-cs-11-port-forward-2: `just check` + `just ui-check` + `just guard` logs — mandatory.
- EVD-cs-11-port-forward-3: GUI video ≤ 90 s (Shift+F → dialog → Start → badge 1 → curl `127.0.0.1:<p>` → copy →
  Stop → badge hidden; RBAC 403 message) — `deferred (pre-demo)` per DECISIONS #32.

## 8. Open questions

- **Q1 (maintainer, non-blocking for `[red]`):** amend DECISIONS #35's "CS-11 dùng `--context`/`--namespace`" to
  "native kube-rs on the window's connection" (D1) — plus the `docs/agent/` mirror in the same PR (CLAUDE.md rule).
- **Q2 (maintainer):** caps 8 forwards/window, 16/process, 16 connections/forward, 32/process, idle 15 min — default
  proposed; same "no prod confirmation" ruling as exec (#37)?
- **Q3 (spec owner, at merge):** R3 line in `docs/agent/03-security.md` (Zone A).
