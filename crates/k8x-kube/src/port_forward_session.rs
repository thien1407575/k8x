//! Port-forward registry (CS-11-1, Zone B): local `127.0.0.1` listeners whose
//! accepted TCP connections are bridged to a pod port, one kube WebSocket per
//! connection (`crate::port_forward`).
//!
//! Frozen contract: `openspec/changes/cs-11-port-forward/design.md` §3.2 —
//! pinned by `crates/k8x-kube/tests/port_forward_session.rs`. Implementers
//! MUST NOT change signatures, constants, wire names or test ids.
//!
//! Rules (implementer):
//! - bind address is ALWAYS `Ipv4Addr::LOCALHOST` (never `0.0.0.0`/`::`);
//!   `local_port` 0 ⇒ OS-chosen; the reported `localAddress` is the
//!   listener's real `local_addr()`;
//! - `start` order: caps reserved (reservation keyed by id, owner + cancelled
//!   flag — CS-10b M1) → bind → `connector.preflight` → commit (fails when
//!   the reservation was cancelled) → spawn the accept loop. A refused or
//!   failed start calls nothing further, releases the listener and its slot;
//! - per accepted connection: reserve a connection slot (per-forward AND
//!   process caps) BEFORE `connector.connect`; over a cap ⇒ close the socket
//!   at once and count `rejectedConnections` (no handshake);
//! - bytes are counted live in both directions (manual read/write loop, not
//!   `copy_bidirectional`); a connection idle in both directions for
//!   `limits.idle_timeout` is closed;
//! - every `PortForwardStream::abort` is called exactly once on every path
//!   (normal end, error, idle, stop, window/cluster close, forward end);
//! - a connect that maps to `NotFound` / `Forbidden` ends the WHOLE forward
//!   (listener closed, entry removed, `Ended{podNotFound|forbidden}`); any
//!   other connect failure or an error-channel message closes only that TCP
//!   connection and counts `connectionErrors`;
//! - `stop` / `close_window` deliver no event; after they return no event is
//!   ever delivered. `close_cluster` delivers `Ended{clusterDisconnected}`
//!   (before it returns), then nothing;
//! - every per-forward call names the calling window; a foreign id is
//!   reported exactly like an unknown id; ended ids are remembered (bounded)
//!   so `stop` is idempotent;
//! - never log forwarded bytes or the kubelet error text; tracing = ids,
//!   ports and counts only.

use std::collections::{HashMap, VecDeque};
use std::future::Future;
use std::net::Ipv4Addr;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Notify, oneshot};

use crate::client::ClusterConnection;
use crate::port_forward::{
    MAX_POD_NAME_LEN, PORT_FORWARD_OPEN_TIMEOUT, PORT_FORWARD_PREFLIGHT_TIMEOUT, PortForwardErrorFuture,
    PortForwardStream, PortForwardTarget, open_port_forward, preflight_port_forward, validate_local_port,
    validate_subdomain,
};

/// Forward ids are `f-<n>`, never reused.
pub const PORT_FORWARD_ID_PREFIX: &str = "f-";
/// Live forwards per window.
pub const PORT_FORWARDS_PER_WINDOW_CAP: usize = 8;
/// Live forwards per process.
pub const PORT_FORWARDS_CAP: usize = 16;
/// Concurrent TCP connections (= kube WebSockets) per forward.
pub const PORT_FORWARD_CONNECTIONS_PER_FORWARD_CAP: usize = 16;
/// Concurrent TCP connections across all forwards (each holds ~2 MiB of kube
/// duplex buffers).
pub const PORT_FORWARD_CONNECTIONS_CAP: usize = 32;
/// A forwarded connection with no bytes in either direction for this long is closed.
pub const PORT_FORWARD_IDLE_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Ended ids remembered so `stop` stays idempotent (oldest dropped first).
pub const PORT_FORWARD_ENDED_IDS_RETAINED: usize = 256;
/// Longest accepted `clusterId` (same rule as `logs_start`/`pod_exec_open`).
pub const MAX_CLUSTER_ID_CHARS: usize = 253;

/// Argument of `port_forward_start`. Untrusted: names + two ports ONLY — never
/// a bind address/host, context, kubeconfig or container.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PortForwardStartRequest {
    pub cluster_id: String,
    pub namespace: String,
    pub pod: String,
    /// Pod port, 1..=65535.
    pub remote_port: u16,
    /// `0` = any free port; otherwise `MIN_LOCAL_PORT..=65535`.
    pub local_port: u16,
}

impl PortForwardStartRequest {
    /// Boundary validation: `clusterId` non-blank and ≤ [`MAX_CLUSTER_ID_CHARS`]
    /// chars (`IpcValidation` naming `clusterId`), then
    /// `PortForwardTarget::new`, then `validate_local_port`.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] naming the first invalid field.
    pub fn validate(&self) -> Result<(PortForwardTarget, u16), K8xError> {
        if self.cluster_id.trim().is_empty() || self.cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
            return Err(K8xError::IpcValidation(format!(
                "clusterId must be a non-empty cluster id (max {MAX_CLUSTER_ID_CHARS} characters)"
            )));
        }
        let target = PortForwardTarget::new(&self.namespace, &self.pod, self.remote_port)?;
        let local_port = validate_local_port(self.local_port)?;
        Ok((target, local_port))
    }
}

/// Argument of `service_port_forward_start` (CS-25). Untrusted: names + two
/// ports ONLY — never a bind address/host, context, kubeconfig or pod.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ServicePortForwardRequest {
    pub cluster_id: String,
    /// RFC 1123 label.
    pub namespace: String,
    /// RFC 1123 subdomain, <= 253.
    pub service: String,
    /// Must be declared in `Service.spec.ports`, 1..=65535.
    pub service_port: u16,
    /// `0` = any free port; otherwise `MIN_LOCAL_PORT..=65535`.
    pub local_port: u16,
}

impl ServicePortForwardRequest {
    /// Boundary validation (before any lock/network): `clusterId`, `namespace`,
    /// `service`, `servicePort` (non-zero), `localPort` — `IpcValidation`
    /// naming the first invalid field.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`].
    pub fn validate(&self) -> Result<(), K8xError> {
        if self.cluster_id.trim().is_empty() || self.cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
            return Err(K8xError::IpcValidation(format!(
                "clusterId must be a non-empty cluster id (max {MAX_CLUSTER_ID_CHARS} characters)"
            )));
        }
        crate::resources::validate_namespace(&self.namespace)?;
        validate_subdomain("service", &self.service, MAX_POD_NAME_LEN)?;
        if self.service_port == 0 {
            return Err(K8xError::IpcValidation(
                "invalid servicePort 0: must be between 1 and 65535 (a port declared on the Service)"
                    .to_owned(),
            ));
        }
        validate_local_port(self.local_port)?;
        Ok(())
    }
}

/// Which Service port a forward was started from (reported on [`PortForwardInfo`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServiceOrigin {
    pub service: String,
    pub service_port: u16,
}

/// Snapshot of one live forward (returned by `start` and `list`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PortForwardInfo {
    pub forward_id: String,
    pub cluster_id: String,
    pub namespace: String,
    pub pod: String,
    pub remote_port: u16,
    /// The bound local port (never `0`).
    pub local_port: u16,
    /// `listener.local_addr()` — always `127.0.0.1:<localPort>`.
    pub local_address: String,
    pub active_connections: u32,
    pub total_connections: u32,
    pub rejected_connections: u32,
    pub connection_errors: u32,
    /// Bytes written to the pod (all connections, live). specta forbids
    /// BigInt-family types (CS-05 rule); the override only changes the TS type
    /// to `number` — the JSON value is the full u64 integer (exact ≤ 2^53).
    #[specta(type = u32)]
    pub bytes_to_pod: u64,
    /// Bytes read from the pod (all connections, live). Same override.
    #[specta(type = u32)]
    pub bytes_from_pod: u64,
    /// CS-25: Service name when started from a Service port; omitted for pod forwards.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub service: Option<String>,
    /// CS-25: the Service port; omitted for pod forwards.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub service_port: Option<u16>,
}

/// Why a forward ended on its own (or by cluster disconnect).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum PortForwardEndReason {
    /// A connection handshake returned 404 (pod deleted / renamed).
    PodNotFound,
    /// A connection handshake returned 403/401 (`pods/portforward` RBAC).
    Forbidden,
    /// The local listener failed (accept error).
    ListenerFailed,
    /// The cluster was disconnected or replaced (`close_cluster`).
    ClusterDisconnected,
}

/// Owner-only event channel of one forward (per-start `Channel`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum PortForwardEvent {
    /// Last and only event of a forward that ended without `stop`/`close_window`.
    Ended { reason: PortForwardEndReason },
}

pub type PortForwardSink = Box<dyn FnMut(PortForwardEvent) + Send + 'static>;
pub type PortForwardPreflightFuture = Pin<Box<dyn Future<Output = Result<(), K8xError>> + Send>>;
pub type PortForwardConnectFuture = Pin<Box<dyn Future<Output = Result<PortForwardStream, K8xError>> + Send>>;

/// Where streams come from (fake in tests, kube in the app).
pub trait PortForwardConnector: Send + Sync {
    /// Called once per `start`, after bind (pod exists + Running + RBAC hint).
    fn preflight(&self, target: PortForwardTarget) -> PortForwardPreflightFuture;
    /// Called once per accepted TCP connection (one WebSocket each).
    fn connect(&self, target: PortForwardTarget) -> PortForwardConnectFuture;
}

/// The real connector: the window's connection, `PORT_FORWARD_PREFLIGHT_TIMEOUT`
/// and `PORT_FORWARD_OPEN_TIMEOUT`.
pub struct KubePortForwardConnector {
    conn: Arc<ClusterConnection>,
}

impl KubePortForwardConnector {
    #[must_use]
    pub fn new(conn: Arc<ClusterConnection>) -> Self {
        Self { conn }
    }
}

impl std::fmt::Debug for KubePortForwardConnector {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("KubePortForwardConnector")
            .field("cluster", self.conn.cluster_id())
            .finish()
    }
}

impl PortForwardConnector for KubePortForwardConnector {
    fn preflight(&self, target: PortForwardTarget) -> PortForwardPreflightFuture {
        let conn = Arc::clone(&self.conn);
        Box::pin(async move { preflight_port_forward(&conn, &target, PORT_FORWARD_PREFLIGHT_TIMEOUT).await })
    }

    fn connect(&self, target: PortForwardTarget) -> PortForwardConnectFuture {
        let conn = Arc::clone(&self.conn);
        Box::pin(async move { open_port_forward(&conn, &target, PORT_FORWARD_OPEN_TIMEOUT).await })
    }
}

/// Who owns a forward (window ownership + cluster cleanup).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PortForwardOwner {
    pub window_label: String,
    pub cluster_id: String,
}

/// Caps and timeouts (`Default` = the constants above; tests shrink them).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PortForwardLimits {
    pub forwards_per_window: usize,
    pub forwards_total: usize,
    pub connections_per_forward: usize,
    pub connections_total: usize,
    pub idle_timeout: Duration,
}

impl Default for PortForwardLimits {
    fn default() -> Self {
        Self {
            forwards_per_window: PORT_FORWARDS_PER_WINDOW_CAP,
            forwards_total: PORT_FORWARDS_CAP,
            connections_per_forward: PORT_FORWARD_CONNECTIONS_PER_FORWARD_CAP,
            connections_total: PORT_FORWARD_CONNECTIONS_CAP,
            idle_timeout: PORT_FORWARD_IDLE_TIMEOUT,
        }
    }
}

/// The registry (in `AppState.port_forwards`).
#[derive(Debug, Default)]
pub struct PortForwardManager {
    shared: Arc<Shared>,
    limits: PortForwardLimits,
}

/// Shared bookkeeping. The state lock is std (quick inserts/removes only) and
/// is NEVER held across an await. Lock order (never inverted):
/// `state` → `counters` → `aborts` → `conn.abort`; the `sink` lock is always
/// taken alone (finalize/emit), like CS-10b.
#[derive(Default)]
struct Shared {
    state: Mutex<State>,
}

// Manual `Debug`: ids/ports/counts only — never stream state, error text or
// forwarded bytes (T5; pinned by `connection_error_closes_only_that_connection`).
impl std::fmt::Debug for Shared {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let state = lock(&self.state);
        f.debug_struct("PortForwardManager")
            .field("live", &state.forwards.len())
            .field("reserved", &state.reserved.len())
            .finish_non_exhaustive()
    }
}

#[derive(Default)]
struct State {
    forwards: HashMap<String, Arc<Forward>>,
    /// Live forward ids in start order (`list` order).
    order: Vec<String>,
    /// Ended ids → owning window (bounded, oldest dropped first) so `stop`
    /// stays idempotent and a foreign window still gets the unknown-id error.
    ended: HashMap<String, String>,
    ended_order: VecDeque<String>,
    /// Slots reserved by in-flight `start` calls (cap TOCTOU + cleanup
    /// visibility — CS-10b M1).
    reserved: HashMap<String, Reserved>,
    next_id: u64,
    /// Reserved connection slots across ALL forwards (process cap).
    live_connections: usize,
}

/// An in-flight `start` (still in its preflight): who owns it, whether
/// `close_window` / `close_cluster` ran meanwhile (⇒ it must not go live),
/// and the signal that wakes the preflight race promptly (design D8).
struct Reserved {
    owner: PortForwardOwner,
    cancelled: bool,
    cancel: Arc<Notify>,
}

/// A cap slot reserved under the state lock; released on drop unless
/// committed (so every failing `start` path frees it — CS-10b M1).
struct Reservation {
    shared: Arc<Shared>,
    id: String,
    active: bool,
}

impl Reservation {
    /// Insert the forward and convert the reservation into a live entry.
    /// `false` = cleanup cancelled this start while it was in preflight:
    /// nothing is registered (the caller drops the listener, no event).
    fn commit(mut self, id: &str, forward: &Arc<Forward>) -> bool {
        let mut state = lock(&self.shared.state);
        self.active = false;
        match state.reserved.remove(id) {
            Some(r) if !r.cancelled => {
                state.forwards.insert(id.to_owned(), Arc::clone(forward));
                state.order.push(id.to_owned());
                true
            }
            _ => false,
        }
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        if self.active {
            lock(&self.shared.state).reserved.remove(&self.id);
        }
    }
}

/// Live counters of one forward (std mutex; quick updates only).
#[derive(Default)]
struct Counters {
    active: u32,
    total: u32,
    rejected: u32,
    errors: u32,
    bytes_to_pod: u64,
    bytes_from_pod: u64,
}

/// One reserved connection slot. Registered BEFORE `connector.connect` so
/// teardown always finds it; the abort closure is stored once the stream
/// exists (take-once — whichever path takes it first calls it, T7).
#[derive(Default)]
struct Conn {
    abort: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    /// Permit-semantics wake: teardown fires it; the copy loop selects on it.
    wake: Notify,
    /// The slot is released exactly once (by the task OR by teardown).
    released: AtomicBool,
}

/// One live forward. Never crosses IPC; never logged beyond ids/ports/counts.
struct Forward {
    id: String,
    owner: PortForwardOwner,
    target: PortForwardTarget,
    /// CS-25: the Service port this forward was started from (reported only).
    origin: Option<ServiceOrigin>,
    local_port: u16,
    local_address: String,
    idle_timeout: Duration,
    counters: Mutex<Counters>,
    /// Connection slots keyed by connection number (counters.total).
    aborts: Mutex<HashMap<u64, Arc<Conn>>>,
    /// Dropping the sender ends the accept loop (its select exits).
    stop: Mutex<Option<oneshot::Sender<()>>>,
    /// The accept loop owns no streams — aborting its handle is safe
    /// (connection task handles are NEVER aborted: that would drop a
    /// just-connected stream without calling its abort, T7).
    accept: Mutex<Option<tokio::task::JoinHandle<()>>>,
    sink: Arc<Mutex<PortForwardSink>>,
    /// Set under the sink lock by teardown; no event follows it.
    finalized: AtomicBool,
    /// Set by teardown; connection tasks check it after connect and the
    /// copy loop wakes on `Conn::wake`.
    stopped: AtomicBool,
}

// Manual `Debug`: ids and ports only.
impl std::fmt::Debug for Forward {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PortForward")
            .field("id", &self.id)
            .field("local_port", &self.local_port)
            .field("remote_port", &self.target.remote_port())
            .finish_non_exhaustive()
    }
}

impl Forward {
    fn info(&self) -> PortForwardInfo {
        let c = lock(&self.counters);
        PortForwardInfo {
            forward_id: self.id.clone(),
            cluster_id: self.owner.cluster_id.clone(),
            namespace: self.target.namespace().to_owned(),
            pod: self.target.pod().to_owned(),
            remote_port: self.target.remote_port(),
            local_port: self.local_port,
            local_address: self.local_address.clone(),
            active_connections: c.active,
            total_connections: c.total,
            rejected_connections: c.rejected,
            connection_errors: c.errors,
            bytes_to_pod: c.bytes_to_pod,
            bytes_from_pod: c.bytes_from_pod,
            service: self.origin.as_ref().map(|o| o.service.clone()),
            service_port: self.origin.as_ref().map(|o| o.service_port),
        }
    }
}

/// Read/write chunk of the counted copy loop (per direction, per connection).
const COPY_CHUNK: usize = 16 * 1024;

impl PortForwardManager {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_limits(limits: PortForwardLimits) -> Self {
        Self {
            shared: Arc::new(Shared::default()),
            limits,
        }
    }

    /// CS-25: like [`PortForwardManager::start`] for a target resolved from a
    /// Service port; same caps/ownership/events. `origin` is reported as
    /// `PortForwardInfo.service` / `service_port` by `start` and `list`.
    ///
    /// # Errors
    /// As [`PortForwardManager::start`].
    pub async fn start_service(
        &self,
        connector: Arc<dyn PortForwardConnector>,
        owner: PortForwardOwner,
        target: PortForwardTarget,
        local_port: u16,
        origin: ServiceOrigin,
        sink: PortForwardSink,
    ) -> Result<PortForwardInfo, K8xError> {
        self.start_inner(connector, owner, target, local_port, Some(origin), sink)
            .await
    }

    /// Start a forward (design §3.2 order). Returns the live snapshot.
    ///
    /// # Errors
    /// `IpcValidation` (cap reached, local port unavailable, cancelled while
    /// starting); mapped preflight errors (`NotFound`, `Forbidden`, `PodNotRunning`, timeout).
    pub async fn start(
        &self,
        connector: Arc<dyn PortForwardConnector>,
        owner: PortForwardOwner,
        target: PortForwardTarget,
        local_port: u16,
        sink: PortForwardSink,
    ) -> Result<PortForwardInfo, K8xError> {
        self.start_inner(connector, owner, target, local_port, None, sink)
            .await
    }

    /// Shared body of `start` / `start_service` (caps, ownership, events).
    async fn start_inner(
        &self,
        connector: Arc<dyn PortForwardConnector>,
        owner: PortForwardOwner,
        target: PortForwardTarget,
        local_port: u16,
        origin: Option<ServiceOrigin>,
        sink: PortForwardSink,
    ) -> Result<PortForwardInfo, K8xError> {
        validate_local_port(local_port)?;

        // (1) Cap check + slot reservation under ONE lock (concurrent starts
        // cannot overshoot); a never-reused id. No bind/preflight on refusal.
        let (id, reservation, cancel) = {
            let mut state = lock(&self.shared.state);
            if state.forwards.len() + state.reserved.len() >= self.limits.forwards_total {
                return Err(K8xError::IpcValidation(format!(
                    "port forward limit reached ({} per process) — stop a forward and retry",
                    self.limits.forwards_total
                )));
            }
            let window_used = state
                .forwards
                .values()
                .filter(|f| f.owner.window_label == owner.window_label)
                .count()
                + state
                    .reserved
                    .values()
                    .filter(|r| r.owner.window_label == owner.window_label)
                    .count();
            if window_used >= self.limits.forwards_per_window {
                return Err(K8xError::IpcValidation(format!(
                    "port forward limit reached ({} per window) — stop a forward and retry",
                    self.limits.forwards_per_window
                )));
            }
            state.next_id += 1;
            let id = format!("{PORT_FORWARD_ID_PREFIX}{}", state.next_id);
            let cancel = Arc::new(Notify::new());
            state.reserved.insert(
                id.clone(),
                Reserved {
                    owner: owner.clone(),
                    cancelled: false,
                    cancel: Arc::clone(&cancel),
                },
            );
            (
                id.clone(),
                Reservation {
                    shared: Arc::clone(&self.shared),
                    id,
                    active: true,
                },
                cancel,
            )
        };

        // (2) Bind BEFORE any API request (D3): loopback ONLY, never
        // 0.0.0.0/::. Any bind failure (in use, Windows excluded range,
        // permission) is one static IpcValidation naming the port.
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, local_port))
            .await
            .map_err(|_| {
                K8xError::IpcValidation(format!(
                    "localPort {local_port} is not available — the port may be in use or reserved \
                     by the system; pick another port (0 = any free port)"
                ))
            })?;
        let local_addr = listener.local_addr().map_err(|_| {
            K8xError::IpcValidation(format!(
                "localPort {local_port} is not available — pick another port (0 = any free port)"
            ))
        })?;
        let local_address = local_addr.to_string();

        // (3) ONE preflight, raced against the reservation's cancel signal
        // (D8): close_window/close_cluster wake a pending start promptly.
        // `notify_one` has permit semantics — a cancel between the reserve
        // and this select is never lost. On any failure the reservation and
        // the listener drop: nothing further is called.
        let preflight = connector.preflight(target.clone());
        let outcome = tokio::select! {
            r = preflight => r,
            () = cancel.notified() => {
                return Err(K8xError::IpcValidation(
                    "port forward was closed while starting — retry".to_owned(),
                ));
            }
        };
        outcome?;

        // (4) Commit (fails when cleanup cancelled the reservation).
        let (stop_tx, stop_rx) = oneshot::channel();
        let forward = Arc::new(Forward {
            id: id.clone(),
            owner,
            target,
            origin,
            local_port: local_addr.port(),
            local_address,
            idle_timeout: self.limits.idle_timeout,
            counters: Mutex::new(Counters::default()),
            aborts: Mutex::new(HashMap::new()),
            stop: Mutex::new(Some(stop_tx)),
            accept: Mutex::new(None),
            sink: Arc::new(Mutex::new(sink)),
            finalized: AtomicBool::new(false),
            stopped: AtomicBool::new(false),
        });
        if !reservation.commit(&id, &forward) {
            return Err(K8xError::IpcValidation(
                "port forward was closed while starting — retry".to_owned(),
            ));
        }

        // (5) Spawn the accept loop (registered BEFORE any connection can be
        // bridged; a teardown racing the spawn finds the stop sender dropped).
        let handle = tokio::spawn(accept_loop(
            Arc::clone(&forward),
            Arc::clone(&self.shared),
            connector,
            listener,
            self.limits,
            stop_rx,
        ));
        *lock(&forward.accept) = Some(handle);

        Ok(forward.info())
    }

    /// Stop one forward of `window_label`. Idempotent for ended ids.
    ///
    /// # Errors
    /// `IpcValidation` on an unknown or foreign id.
    pub async fn stop(&self, window_label: &str, forward_id: &str) -> Result<(), K8xError> {
        let forward = {
            let mut state = lock(&self.shared.state);
            take_live(&mut state, window_label, forward_id)?
        };
        if let Some(forward) = forward {
            teardown(&forward, &self.shared, None);
        }
        Ok(())
    }

    /// Live forwards of `window_label` only, in start order.
    #[must_use]
    pub fn list(&self, window_label: &str) -> Vec<PortForwardInfo> {
        let state = lock(&self.shared.state);
        state
            .order
            .iter()
            .filter_map(|id| state.forwards.get(id))
            .filter(|f| f.owner.window_label == window_label)
            .map(|f| f.info())
            .collect()
    }

    /// Stop every forward (and pending start) of a window. No event. Returns the count.
    pub async fn close_window(&self, window_label: &str) -> usize {
        self.close_where(|owner| owner.window_label == window_label, None)
    }

    /// Stop every forward (and pending start) of a cluster; each committed
    /// forward gets `Ended{clusterDisconnected}`. Returns the count.
    pub async fn close_cluster(&self, cluster_id: &str) -> usize {
        self.close_where(
            |owner| owner.cluster_id == cluster_id,
            Some(PortForwardEndReason::ClusterDisconnected),
        )
    }

    /// Live forwards (all windows).
    #[must_use]
    pub fn len(&self) -> usize {
        lock(&self.shared.state).forwards.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Remove + tear down every live forward whose owner matches and cancel
    /// matching in-flight starts (their `commit` then fails). The state lock
    /// is released before any teardown runs; events (if any) are delivered
    /// synchronously before this returns.
    fn close_where(
        &self,
        matches: impl Fn(&PortForwardOwner) -> bool,
        event: Option<PortForwardEndReason>,
    ) -> usize {
        let taken = {
            let mut state = lock(&self.shared.state);
            for reserved in state.reserved.values_mut() {
                if matches(&reserved.owner) {
                    reserved.cancelled = true;
                    reserved.cancel.notify_one();
                }
            }
            let ids: Vec<String> = state
                .forwards
                .iter()
                .filter(|(_, f)| matches(&f.owner))
                .map(|(id, _)| id.clone())
                .collect();
            let mut taken = Vec::with_capacity(ids.len());
            for id in ids {
                if let Some(forward) = state.forwards.remove(&id) {
                    state.order.retain(|x| x != &id);
                    remember_ended(&mut state, &id, &forward.owner.window_label);
                    taken.push(forward);
                }
            }
            taken
        };
        let count = taken.len();
        for forward in taken {
            teardown(&forward, &self.shared, event);
        }
        count
    }
}

/// Take a live forward of `window_label` out of the map (remembering its id
/// so `stop` stays idempotent). `Ok(None)` = already ended (idempotent); a
/// foreign window's id is reported exactly like an unknown id.
fn take_live(
    state: &mut State,
    window_label: &str,
    forward_id: &str,
) -> Result<Option<Arc<Forward>>, K8xError> {
    if let Some(forward) = state.forwards.get(forward_id) {
        if forward.owner.window_label != window_label {
            return Err(unknown_forward(forward_id));
        }
        let forward = Arc::clone(forward);
        state.forwards.remove(forward_id);
        state.order.retain(|id| id != forward_id);
        remember_ended(state, forward_id, window_label);
        return Ok(Some(forward));
    }
    match state.ended.get(forward_id) {
        Some(owner) if owner == window_label => Ok(None),
        _ => Err(unknown_forward(forward_id)),
    }
}

/// Remember an ended id (bounded; oldest dropped first).
fn remember_ended(state: &mut State, forward_id: &str, window_label: &str) {
    if state.ended.contains_key(forward_id) {
        return;
    }
    state.ended.insert(forward_id.to_owned(), window_label.to_owned());
    state.ended_order.push_back(forward_id.to_owned());
    while state.ended_order.len() > PORT_FORWARD_ENDED_IDS_RETAINED {
        if let Some(old) = state.ended_order.pop_front() {
            state.ended.remove(&old);
        }
    }
}

/// A forward ended on its own (handshake 404/403, listener failure): remove
/// it from the registry FIRST — only the removing path may deliver the one
/// `Ended` event; a racing second end finds nothing and stays silent.
fn end_forward(forward: &Forward, shared: &Shared, reason: PortForwardEndReason) {
    let removed = {
        let mut state = lock(&shared.state);
        if state.forwards.remove(&forward.id).is_none() {
            false
        } else {
            state.order.retain(|id| id != &forward.id);
            remember_ended(&mut state, &forward.id, &forward.owner.window_label);
            true
        }
    };
    if removed {
        teardown(forward, shared, Some(reason));
    }
}

/// Tear a forward down (idempotent, no awaits): finalize under the sink lock
/// (+ the one optional event, delivered before this returns), flag the
/// connection tasks, release their slots once each, call every registered
/// abort exactly once, then end the accept loop. `stop`/`close_window` pass
/// `None` (no event, ever); `close_cluster`/self-end pass the reason.
fn teardown(forward: &Forward, shared: &Shared, event: Option<PortForwardEndReason>) {
    {
        let mut sink = lock(&forward.sink);
        if !forward.finalized.swap(true, Ordering::SeqCst)
            && let Some(reason) = event
        {
            (sink)(PortForwardEvent::Ended { reason });
        }
    }
    forward.stopped.store(true, Ordering::SeqCst);
    // Release each registered connection's slot ONCE, under the state lock
    // (order state -> counters -> aborts): `released.swap` is the single
    // arbiter shared with `release_conn`, which swaps under the same state
    // lock, so a closing task and teardown can never both subtract (M1).
    let conns: Vec<Arc<Conn>> = {
        let mut state = lock(&shared.state);
        let mut counters = lock(&forward.counters);
        let mut aborts = lock(&forward.aborts);
        let drained: Vec<Arc<Conn>> = aborts.drain().map(|(_, conn)| conn).collect();
        for conn in &drained {
            if !conn.released.swap(true, Ordering::SeqCst) {
                state.live_connections = state.live_connections.saturating_sub(1);
                counters.active = counters.active.saturating_sub(1);
            }
        }
        drained
    };
    // Wake every connection and call every registered abort exactly once,
    // outside the locks. A task storing its abort after the drain sees
    // `stopped` (set above, before the drain) under the same `conn.abort`
    // lock and calls it itself.
    for conn in conns {
        conn.wake.notify_one();
        if let Some(abort) = lock(&conn.abort).take() {
            abort();
        }
    }
    // End the accept loop: drop the stop sender (its select exits) and abort
    // the handle — it owns no streams, so this cannot orphan a WebSocket.
    drop(lock(&forward.stop).take());
    if let Some(handle) = lock(&forward.accept).take() {
        handle.abort();
    }
}

/// Accept loop: one TCP client at a time; each accepted connection reserves
/// a slot (per-forward AND process caps) BEFORE any handshake. Over a cap the
/// socket is closed at once (`rejectedConnections`, no handshake — D4/T4).
async fn accept_loop(
    forward: Arc<Forward>,
    shared: Arc<Shared>,
    connector: Arc<dyn PortForwardConnector>,
    listener: TcpListener,
    limits: PortForwardLimits,
    mut stop_rx: oneshot::Receiver<()>,
) {
    loop {
        let accepted = tokio::select! {
            _ = &mut stop_rx => break,
            r = listener.accept() => r,
        };
        let (tcp, _peer) = match accepted {
            Ok(pair) => pair,
            // A peer that resets before accept (SYN+RST) must not kill the
            // forward (L1); any other error still ends it (no retry loop).
            Err(err)
                if matches!(
                    err.kind(),
                    std::io::ErrorKind::ConnectionAborted
                        | std::io::ErrorKind::ConnectionReset
                        | std::io::ErrorKind::Interrupted
                ) =>
            {
                continue;
            }
            Err(_) => {
                end_forward(&forward, &shared, PortForwardEndReason::ListenerFailed);
                break;
            }
        };
        // Reserve under the state lock: the forward must still be live
        // (removal and reservation serialize — no slot can be reserved for a
        // forward that teardown already drained).
        let reserved = {
            let mut state = lock(&shared.state);
            if !state.forwards.contains_key(&forward.id) {
                None
            } else {
                let mut counters = lock(&forward.counters);
                if counters.active as usize >= limits.connections_per_forward
                    || state.live_connections >= limits.connections_total
                {
                    counters.rejected = counters.rejected.saturating_add(1);
                    drop(tcp); // close at once — no handshake
                    continue;
                }
                state.live_connections += 1;
                counters.total = counters.total.saturating_add(1);
                counters.active = counters.active.saturating_add(1);
                let key = u64::from(counters.total);
                drop(counters);
                let conn = Arc::new(Conn::default());
                lock(&forward.aborts).insert(key, Arc::clone(&conn));
                Some((key, conn))
            }
        };
        let Some((key, conn)) = reserved else { break };
        tokio::spawn(connection_task(
            Arc::clone(&forward),
            Arc::clone(&shared),
            Arc::clone(&connector),
            tcp,
            key,
            conn,
        ));
    }
}

/// One accepted TCP connection: ONE handshake, then the counted copy loop.
/// The slot was reserved by the accept loop; every exit path calls the
/// stream's abort exactly once and releases the slot exactly once.
async fn connection_task(
    forward: Arc<Forward>,
    shared: Arc<Shared>,
    connector: Arc<dyn PortForwardConnector>,
    tcp: TcpStream,
    key: u64,
    conn: Arc<Conn>,
) {
    if forward.stopped.load(Ordering::SeqCst) {
        release_conn(&forward, &shared, key, &conn);
        return;
    }
    let stream = match connector.connect(forward.target.clone()).await {
        Ok(stream) => stream,
        Err(err) => {
            // 404/403 end the WHOLE forward (D6); anything else closes only
            // this connection and counts `connectionErrors`.
            let end = match &err {
                K8xError::K8s {
                    code: K8sErrorCode::NotFound,
                    ..
                } => Some(PortForwardEndReason::PodNotFound),
                K8xError::K8s {
                    code: K8sErrorCode::Forbidden,
                    ..
                } => Some(PortForwardEndReason::Forbidden),
                _ => None,
            };
            if end.is_none() {
                let mut counters = lock(&forward.counters);
                counters.errors = counters.errors.saturating_add(1);
            }
            release_conn(&forward, &shared, key, &conn);
            if let Some(reason) = end {
                end_forward(&forward, &shared, reason);
            }
            return;
        }
    };
    let PortForwardStream { io, error, abort } = stream;
    // Store the take-once abort, then re-check `stopped` UNDER the same lock
    // teardown drains: exactly one of the two paths calls the abort (T7).
    let stopped = {
        let mut slot = lock(&conn.abort);
        *slot = Some(abort);
        forward.stopped.load(Ordering::SeqCst)
    };
    if stopped {
        if let Some(abort) = lock(&conn.abort).take() {
            abort();
        }
        release_conn(&forward, &shared, key, &conn);
        return;
    }
    copy_loop(&forward, &conn, io, error, tcp).await;
    // Normal end / error channel / idle / teardown wake: abort once, release.
    if let Some(abort) = lock(&conn.abort).take() {
        abort();
    }
    release_conn(&forward, &shared, key, &conn);
}

/// Release one connection slot exactly once (this task OR teardown). The
/// `released.swap` happens UNDER the state lock — the same lock teardown
/// holds while it swaps — so the two paths serialize (M1). Lock order:
/// state → counters → aborts.
fn release_conn(forward: &Forward, shared: &Shared, key: u64, conn: &Conn) {
    let mut state = lock(&shared.state);
    if conn.released.swap(true, Ordering::SeqCst) {
        return;
    }
    state.live_connections = state.live_connections.saturating_sub(1);
    let mut counters = lock(&forward.counters);
    counters.active = counters.active.saturating_sub(1);
    drop(counters);
    lock(&forward.aborts).remove(&key);
}

/// Manual counted bidirectional copy (NOT `copy_bidirectional` — bytes are
/// counted live in both directions, D7). A connection idle in both directions
/// for `idle_timeout` is closed. The kubelet error text is classification
/// only: `Some(_)` counts one `connectionErrors`, never echoed (T5).
async fn copy_loop(
    forward: &Forward,
    conn: &Conn,
    io: tokio::io::DuplexStream,
    mut error: PortForwardErrorFuture,
    tcp: TcpStream,
) {
    let (mut tcp_r, mut tcp_w) = tcp.into_split();
    let (mut pod_r, mut pod_w) = tokio::io::split(io);
    // Pending buffers: read only while empty (backpressure), write until
    // drained — at most COPY_CHUNK bytes per direction in flight here.
    let mut to_pod: Vec<u8> = Vec::new();
    let mut from_pod: Vec<u8> = Vec::new();
    let mut tcp_buf = [0u8; COPY_CHUNK];
    let mut pod_buf = [0u8; COPY_CHUNK];
    let idle = tokio::time::sleep(forward.idle_timeout);
    tokio::pin!(idle);
    loop {
        tokio::select! {
            () = conn.wake.notified() => break,
            // The error future resolves at most once; both outcomes end the
            // connection, so it is never polled again after resolution.
            r = error.as_mut() => {
                match r {
                    Some(_) => {
                        // kubelet reported an error (e.g. the container port
                        // refused): count it, close this connection only.
                        let mut counters = lock(&forward.counters);
                        counters.errors = counters.errors.saturating_add(1);
                        break;
                    }
                    None => break, // error channel closed without an error
                }
            }
            () = &mut idle => break,
            r = tcp_r.read(&mut tcp_buf), if to_pod.is_empty() => match r {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    to_pod.extend_from_slice(&tcp_buf[..n]);
                    idle.as_mut().reset(tokio::time::Instant::now() + forward.idle_timeout);
                }
            },
            r = pod_r.read(&mut pod_buf), if from_pod.is_empty() => match r {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    from_pod.extend_from_slice(&pod_buf[..n]);
                    let mut counters = lock(&forward.counters);
                    counters.bytes_from_pod = counters.bytes_from_pod.saturating_add(n as u64);
                    drop(counters);
                    idle.as_mut().reset(tokio::time::Instant::now() + forward.idle_timeout);
                }
            },
            w = pod_w.write(&to_pod), if !to_pod.is_empty() => match w {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    to_pod.drain(..n);
                    let mut counters = lock(&forward.counters);
                    counters.bytes_to_pod = counters.bytes_to_pod.saturating_add(n as u64);
                    drop(counters);
                    idle.as_mut().reset(tokio::time::Instant::now() + forward.idle_timeout);
                }
            },
            w = tcp_w.write(&from_pod), if !from_pod.is_empty() => match w {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    from_pod.drain(..n);
                    idle.as_mut().reset(tokio::time::Instant::now() + forward.idle_timeout);
                }
            },
        }
    }
}

fn unknown_forward(forward_id: &str) -> K8xError {
    K8xError::IpcValidation(format!("unknown port forward `{forward_id}`"))
}

/// Recover a mutex guard even if a previous holder panicked (no `unwrap`).
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}
