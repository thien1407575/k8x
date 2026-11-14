//! Pod port-forward over the API server WebSocket (CS-11-1, Zone B).
//!
//! Frozen contract: `openspec/changes/cs-11-port-forward/design.md` §3.1 —
//! pinned by `crates/k8x-kube/tests/port_forward.rs`. Implementers MUST NOT
//! change signatures, constants or wire names.
//!
//! Rules (implementer):
//! - the client is the window's existing [`ClusterConnection`] — never a new
//!   client, never kubeconfig `current-context`, never a `kubectl` child;
//! - ONE WebSocket per accepted TCP connection: `open_port_forward` calls
//!   `Api::<Pod>::portforward(pod, &[remote_port])` exactly once (no retry)
//!   and hands back that port's stream (kube-rs gives one stream per port per
//!   call);
//! - kube's `Portforwarder` has NO `Drop` that stops its task — the
//!   [`PortForwardStream::abort`] closure MUST own the forwarder and call
//!   `abort()` (no orphan WebSocket on any teardown path);
//! - `preflight_port_forward`: one capped pod GET (via
//!   `discovery::fetch_capped`, never a typed uncapped `Api<Pod>::get`), then
//!   one SelfSubjectAccessReview POST for `create pods/portforward` with a
//!   capped response read; an SSAR that cannot be evaluated fails OPEN (the
//!   handshake itself is authorized by the API server);
//! - every await bounded by the caller's `timeout` (static `timeout` error);
//! - errors are static / token-based: never the server `Status.message`, the
//!   request URL, headers, tokens, or the kubelet error-channel text;
//! - nothing here logs forwarded bytes.

use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use tokio::io::DuplexStream;

use crate::client::ClusterConnection;

/// Bound on one per-connection WebSocket handshake (`open_port_forward`).
pub const PORT_FORWARD_OPEN_TIMEOUT: Duration = Duration::from_secs(30);

/// Bound on the whole start preflight (pod GET + SSAR).
pub const PORT_FORWARD_PREFLIGHT_TIMEOUT: Duration = Duration::from_secs(15);

/// Lowest accepted non-ephemeral local port (privileged ports are refused;
/// `0` = let the OS pick a free port).
pub const MIN_LOCAL_PORT: u16 = 1024;

/// Max pod name length (RFC 1123 subdomain).
pub const MAX_POD_NAME_LEN: usize = 253;

/// Cap on the pod GET body read by the preflight (only `status.phase` is used).
pub const PREFLIGHT_POD_BODY_CAP: usize = 1024 * 1024;

/// Cap on the SelfSubjectAccessReview response body.
pub const PREFLIGHT_SSAR_BODY_CAP: usize = 64 * 1024;

/// A validated port-forward target. Construct only via [`PortForwardTarget::new`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PortForwardTarget {
    namespace: String,
    pod: String,
    remote_port: u16,
}

impl PortForwardTarget {
    /// Validate and build. `namespace` = RFC 1123 label
    /// (`resources::validate_namespace`); `pod` = RFC 1123 subdomain
    /// (≤ [`MAX_POD_NAME_LEN`]); `remote_port` = 1..=65535 (any port: the
    /// spec's `containerPort` list is informational — design §2 D2).
    /// Rejections are `K8xError::IpcValidation` naming the field
    /// (`namespace` / `pod` / `remotePort`), never echoing control characters.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] on any invalid value.
    pub fn new(namespace: &str, pod: &str, remote_port: u16) -> Result<PortForwardTarget, K8xError> {
        let _ = (namespace, pod, remote_port);
        Err(not_implemented())
    }

    #[must_use]
    pub fn namespace(&self) -> &str {
        &self.namespace
    }

    #[must_use]
    pub fn pod(&self) -> &str {
        &self.pod
    }

    #[must_use]
    pub fn remote_port(&self) -> u16 {
        self.remote_port
    }
}

/// Local port rule: `0` (ephemeral) or `MIN_LOCAL_PORT..=65535`. Returns the
/// port unchanged. Rejection = `IpcValidation` naming `localPort`.
///
/// # Errors
/// [`K8xError::IpcValidation`] for `1..MIN_LOCAL_PORT`.
pub fn validate_local_port(port: u16) -> Result<u16, K8xError> {
    let _ = port;
    Err(not_implemented())
}

/// Resolves when the port's error channel closes: `None` = closed without an
/// error (normal end), `Some(_)` = the kubelet reported an error (e.g. the
/// container port refused). The text is for classification ONLY — never
/// echoed, logged or sent over IPC.
pub type PortForwardErrorFuture = Pin<Box<dyn Future<Output = Option<String>> + Send>>;

/// One forwarded TCP connection's remote side. Never crosses IPC; never logged.
pub struct PortForwardStream {
    /// Bytes to/from the pod port (kube's per-port duplex).
    pub io: DuplexStream,
    /// See [`PortForwardErrorFuture`].
    pub error: PortForwardErrorFuture,
    /// Stops the WebSocket task. Owns the kube `Portforwarder`; MUST be called
    /// exactly once on every teardown path (kube has no abort-on-drop).
    pub abort: Box<dyn FnOnce() + Send>,
}

impl std::fmt::Debug for PortForwardStream {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PortForwardStream").finish_non_exhaustive()
    }
}

/// Map a kube error from the pod GET / SSAR / handshake to a static
/// `K8xError` (design §3.1 table): 403/401 ⇒ `Forbidden` + hint naming
/// `pods/portforward`, the namespace and
/// `kubectl auth can-i create pods/portforward -n <ns>`; 404 ⇒ `NotFound` +
/// hint naming pod and namespace; other ⇒ `Unknown` with static text.
#[must_use]
pub fn map_port_forward_error(err: &kube::Error, target: &PortForwardTarget) -> K8xError {
    let _ = (err, target);
    not_implemented()
}

/// Start preflight (design §3.1): capped pod GET (404 ⇒ `NotFound`; phase not
/// `Running` ⇒ `K8s{Unknown, "PodNotRunning"}`), then SSAR `create
/// pods/portforward` in the namespace (`allowed: false` ⇒ `Forbidden`; any
/// SSAR failure ⇒ fail open). Bounded by `timeout`. Exactly 2 requests on the
/// happy path, 1 when the pod GET fails.
///
/// # Errors
/// Mapped, static [`K8xError`]s only.
pub async fn preflight_port_forward(
    conn: &ClusterConnection,
    target: &PortForwardTarget,
    timeout: Duration,
) -> Result<(), K8xError> {
    let _ = (conn, target, timeout);
    Err(not_implemented())
}

/// Open ONE port-forward WebSocket to `target` (one request, no retry),
/// bounded by `timeout`. Wire: `GET …/pods/<pod>/portforward?ports=<remote>`.
///
/// # Errors
/// Mapped, static [`K8xError`]s only (see [`map_port_forward_error`]).
pub async fn open_port_forward(
    conn: &ClusterConnection,
    target: &PortForwardTarget,
    timeout: Duration,
) -> Result<PortForwardStream, K8xError> {
    let _ = (conn, target, timeout);
    Err(not_implemented())
}

fn not_implemented() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "port-forward is not implemented yet".to_owned(),
    }
}
