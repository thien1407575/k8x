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

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::port_forward::{PortForwardStream, PortForwardTarget};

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
        Err(not_implemented())
    }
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
        let _ = target;
        Box::pin(async { Err(not_implemented()) })
    }

    fn connect(&self, target: PortForwardTarget) -> PortForwardConnectFuture {
        let _ = target;
        Box::pin(async { Err(not_implemented()) })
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
    limits: PortForwardLimits,
}

impl PortForwardManager {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_limits(limits: PortForwardLimits) -> Self {
        Self { limits }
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
        let _ = (connector, owner, target, local_port, sink, self.limits);
        Err(not_implemented())
    }

    /// Stop one forward of `window_label`. Idempotent for ended ids.
    ///
    /// # Errors
    /// `IpcValidation` on an unknown or foreign id.
    pub async fn stop(&self, window_label: &str, forward_id: &str) -> Result<(), K8xError> {
        let _ = (window_label, forward_id);
        Err(not_implemented())
    }

    /// Live forwards of `window_label` only, in start order.
    #[must_use]
    pub fn list(&self, window_label: &str) -> Vec<PortForwardInfo> {
        let _ = window_label;
        Vec::new()
    }

    /// Stop every forward (and pending start) of a window. No event. Returns the count.
    pub async fn close_window(&self, window_label: &str) -> usize {
        let _ = window_label;
        0
    }

    /// Stop every forward (and pending start) of a cluster; each committed
    /// forward gets `Ended{clusterDisconnected}`. Returns the count.
    pub async fn close_cluster(&self, cluster_id: &str) -> usize {
        let _ = cluster_id;
        0
    }

    /// Live forwards (all windows).
    #[must_use]
    pub fn len(&self) -> usize {
        0
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

fn not_implemented() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "port-forward is not implemented yet".to_owned(),
    }
}
