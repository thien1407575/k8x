//! Pod exec sessions (CS-10b-1, Zone B): an async session registry over
//! `k8x_kube::exec` WebSocket streams, separate from the pty
//! [`crate::session::SessionManager`] (design.md §2/§3.2).
//!
//! Frozen contract: `openspec/changes/cs-10b-pod-exec/design.md` §3.2 —
//! pinned by `crates/k8x-term/tests/pod_exec.rs`. Implementers MUST NOT
//! change signatures, constants, wire names or test ids.
//!
//! Rules (implementer):
//! - caps are checked BEFORE the connector is called (a refused open never
//!   reaches the API server); a failed connect frees its slot; ONE connect
//!   per `open` (no retry);
//! - output is credit-gated exactly like CS-10a (`TERMINAL_CREDIT_WINDOW_BYTES`
//!   in flight, reads of ≤ `TERMINAL_READ_CHUNK`, UTF-8 carried across reads
//!   with `Utf8Carry`); `bytes` = UTF-8 length of `data`;
//! - `seq` starts at 1, +1 per event; `Exit` is the last event of a session;
//!   after `close*` returns no event is ever delivered for that session;
//! - every per-session call names the calling window; an id owned by another
//!   window is reported exactly like an unknown id;
//! - stdin/stdout bytes are never logged; tracing = ids + counts only.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use k8x_core::K8xError;
use k8x_kube::client::ClusterConnection;
use k8x_kube::exec::{ExecChannels, ExecExit, ExecShell, ExecSize, ExecTarget};
use serde::{Deserialize, Serialize};

use crate::shell::PtySize;

/// Session ids are `x-<n>`, never reused (distinct from local shells `t-<n>`).
pub const POD_EXEC_SESSION_ID_PREFIX: &str = "x-";
/// Live pod exec sessions per process (separate from `TERMINAL_SESSIONS_CAP`).
pub const POD_EXEC_SESSIONS_CAP: usize = 16;
/// Live pod exec sessions per window.
pub const POD_EXEC_SESSIONS_PER_WINDOW_CAP: usize = 8;
/// Bound on one stdin write / resize send to the remote stream.
pub const POD_EXEC_WRITE_TIMEOUT: Duration = Duration::from_secs(5);
/// Exited ids remembered so `close` stays idempotent (oldest dropped first).
pub const POD_EXEC_EXITED_IDS_RETAINED: usize = 256;
/// Longest accepted `clusterId` (same rule as `logs_start`).
pub const MAX_CLUSTER_ID_CHARS: usize = 253;

/// Argument of `pod_exec_open`. Untrusted: names + shell enum + size ONLY —
/// never a command, argv, env, context or kubeconfig.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PodExecOpenRequest {
    pub cluster_id: String,
    pub namespace: String,
    pub pod: String,
    pub container: String,
    pub shell: ExecShell,
    pub cols: u16,
    pub rows: u16,
}

impl PodExecOpenRequest {
    /// Boundary validation: `clusterId` non-blank and ≤ [`MAX_CLUSTER_ID_CHARS`]
    /// chars (`IpcValidation` naming `clusterId`), then `ExecTarget::new`,
    /// then `PtySize::new`.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] naming the first invalid field.
    pub fn validate(&self) -> Result<(ExecTarget, PtySize), K8xError> {
        // CS-10b stub — implementer replaces.
        Err(K8xError::IpcValidation(
            "CS-10b stub: pod exec not implemented".to_owned(),
        ))
    }
}

/// Result of `pod_exec_open`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodExecHandle {
    pub session_id: String,
}

/// One event on the session Channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum PodExecEvent {
    /// `bytes` = UTF-8 length of `data` (credit unit for `pod_exec_ack`).
    Output { seq: u32, data: String, bytes: u32 },
    /// Last event of the session.
    Exit { seq: u32, exit: ExecExit },
}

/// Receives the session's events (runs on a runtime task; must not block).
pub type PodExecSink = Box<dyn FnMut(PodExecEvent) + Send + 'static>;

/// Future returned by [`ExecConnector::connect`].
pub type ExecConnectFuture = Pin<Box<dyn Future<Output = Result<ExecChannels, K8xError>> + Send>>;

/// Opens the remote streams. Production: [`KubeExecConnector`]; tests inject fakes.
pub trait ExecConnector: Send + Sync {
    fn connect(&self, target: ExecTarget, shell: ExecShell, size: ExecSize) -> ExecConnectFuture;
}

/// Connector over the window's existing connection
/// (`k8x_kube::exec::open_exec(.., EXEC_OPEN_TIMEOUT)`).
pub struct KubeExecConnector {
    conn: Arc<ClusterConnection>,
}

impl KubeExecConnector {
    #[must_use]
    pub fn new(conn: Arc<ClusterConnection>) -> Self {
        Self { conn }
    }
}

impl ExecConnector for KubeExecConnector {
    fn connect(&self, target: ExecTarget, shell: ExecShell, size: ExecSize) -> ExecConnectFuture {
        // CS-10b stub — implementer replaces.
        let _ = (&self.conn, target, shell, size);
        Box::pin(async {
            Err(K8xError::IpcValidation(
                "CS-10b stub: pod exec not implemented".to_owned(),
            ))
        })
    }
}

/// Who owns a session: the webview window and the cluster it runs on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PodExecOwner {
    pub window_label: String,
    pub cluster_id: String,
}

/// Registry of live pod exec sessions (one per process, in `AppState`).
#[derive(Debug, Default)]
pub struct PodExecManager {
    _private: (),
}

fn stub_err() -> K8xError {
    K8xError::IpcValidation("CS-10b stub: pod exec not implemented".to_owned())
}

impl PodExecManager {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Steps: (1) caps (process [`POD_EXEC_SESSIONS_CAP`], window
    /// [`POD_EXEC_SESSIONS_PER_WINDOW_CAP`]) are checked before connecting;
    /// (2) `connector.connect(target, shell, size)` once (error returned
    /// verbatim, slot freed); (3) register `x-<n>` and spawn the pump
    /// (stdout as credit-gated `Output`, then status as the last `Exit`).
    ///
    /// # Errors
    /// `IpcValidation` on cap; the connector's error verbatim.
    pub async fn open(
        &self,
        connector: &dyn ExecConnector,
        owner: PodExecOwner,
        target: ExecTarget,
        shell: ExecShell,
        size: PtySize,
        sink: PodExecSink,
    ) -> Result<String, K8xError> {
        let _ = (connector, owner, target, shell, size, sink);
        Err(stub_err())
    }

    /// ≤ `TERMINAL_MAX_WRITE_BYTES` else `IpcValidation`; bounded by
    /// [`POD_EXEC_WRITE_TIMEOUT`].
    ///
    /// # Errors
    /// `IpcValidation` (too large, unknown/foreign id, timeout, stream closed).
    pub async fn write(&self, window_label: &str, session_id: &str, data: &[u8]) -> Result<(), K8xError> {
        let _ = (window_label, session_id, data);
        Err(stub_err())
    }

    /// Forward a new size to the remote tty.
    ///
    /// # Errors
    /// `IpcValidation` (unknown/foreign id, timeout).
    pub async fn resize(&self, window_label: &str, session_id: &str, size: PtySize) -> Result<(), K8xError> {
        let _ = (window_label, session_id, size);
        Err(stub_err())
    }

    /// Release credit (clamped to outstanding) and wake the pump.
    ///
    /// # Errors
    /// `IpcValidation` (unknown/foreign id).
    pub fn ack(&self, window_label: &str, session_id: &str, bytes: u32) -> Result<(), K8xError> {
        let _ = (window_label, session_id, bytes);
        Err(stub_err())
    }

    /// Abort the stream and stop the pump; no event is delivered afterwards.
    /// `Ok` for an id of this window that already exited (idempotent).
    ///
    /// # Errors
    /// `IpcValidation` (unknown/foreign id).
    pub async fn close(&self, window_label: &str, session_id: &str) -> Result<(), K8xError> {
        let _ = (window_label, session_id);
        Err(stub_err())
    }

    /// Close every live session of a window (reload/destroy). Returns how many.
    pub async fn close_window(&self, window_label: &str) -> usize {
        let _ = window_label;
        0
    }

    /// Close every live session on a cluster (disconnect / reconnect-replace).
    pub async fn close_cluster(&self, cluster_id: &str) -> usize {
        let _ = cluster_id;
        0
    }

    /// Live sessions (exited ones do not count).
    #[must_use]
    pub fn len(&self) -> usize {
        0
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
