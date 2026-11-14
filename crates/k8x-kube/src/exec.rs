//! Pod exec over the API server WebSocket (CS-10b-1, Zone B).
//!
//! Frozen contract: `openspec/changes/cs-10b-pod-exec/design.md` §3.1 —
//! pinned by `crates/k8x-kube/tests/pod_exec.rs`. Implementers MUST NOT
//! change signatures, constants or wire names.
//!
//! Rules (implementer):
//! - the command is ALWAYS `ExecShell::argv()` — an argv array of one fixed
//!   absolute path; never a shell string, never built from IPC/cluster text;
//! - `AttachParams`: `stdin + stdout + tty`, `stderr = false` (tty merges
//!   stderr into stdout; kube rejects tty+stderr), `container = Some(..)`,
//!   `max_stdin_buf_size` / `max_stdout_buf_size` = [`EXEC_STDIO_BUF_BYTES`];
//! - the client is the window's existing [`ClusterConnection`] — never a new
//!   client, never kubeconfig `current-context`;
//! - the handshake is bounded by the caller's `timeout` (static `timeout`
//!   error); exactly ONE request per `open_exec` (no retry);
//! - errors are static / token-based (`map_exec_error`): never the server
//!   `Status.message`, never the request URL, never headers or tokens;
//! - nothing here logs stdin/stdout bytes or the exec URL.
//!
//! The `ws` feature of `kube` is NOT enabled yet (design.md §1 / Q1 — spec
//! owner decision). This file therefore names no `cfg(feature = "ws")` type
//! in its public interface; the stubs below compile on today's lockfile.

use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncWrite};

use crate::client::ClusterConnection;

/// Default handshake timeout used by the app (`k8x_term::pod_exec::KubeExecConnector`).
pub const EXEC_OPEN_TIMEOUT: Duration = Duration::from_secs(30);

/// Cap of kube's internal stdin/stdout buffers (`AttachParams::max_*_buf_size`).
/// Back-pressure: a full buffer stops reading the WebSocket.
pub const EXEC_STDIO_BUF_BYTES: usize = 64 * 1024;

/// Capacity of the resize queue in [`ExecChannels::resize`] (bounded; the
/// session manager `send`s with a timeout, never an unbounded queue).
pub const EXEC_RESIZE_QUEUE: usize = 4;

/// Max container name length (RFC 1123 label).
pub const MAX_CONTAINER_NAME_LEN: usize = 63;

/// Max pod name length (RFC 1123 subdomain).
pub const MAX_POD_NAME_LEN: usize = 253;

/// The shell to start. IPC carries this enum (`"sh"` | `"bash"`) — never a
/// path or a command string.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ExecShell {
    /// `/bin/sh` — the default.
    Sh,
    /// `/bin/bash` — only when the user explicitly picks it (no automatic fallback chain).
    Bash,
}

impl ExecShell {
    /// The exact argv sent as repeated `command=` query params:
    /// `Sh => ["/bin/sh"]`, `Bash => ["/bin/bash"]`.
    #[must_use]
    pub fn argv(self) -> &'static [&'static str] {
        // CS-10b stub — implementer replaces.
        &[]
    }
}

/// A validated exec target. Construct only via [`ExecTarget::new`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExecTarget {
    namespace: String,
    pod: String,
    container: String,
}

impl ExecTarget {
    /// Validate and build. `namespace` = RFC 1123 label (≤ 63,
    /// `resources::validate_namespace`); `pod` = RFC 1123 subdomain
    /// (≤ [`MAX_POD_NAME_LEN`]); `container` = RFC 1123 label
    /// (≤ [`MAX_CONTAINER_NAME_LEN`]). Rejections are
    /// `K8xError::IpcValidation` naming the field (`namespace` / `pod` /
    /// `container`) and never echo raw control characters.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] on any invalid name.
    pub fn new(namespace: &str, pod: &str, container: &str) -> Result<ExecTarget, K8xError> {
        // CS-10b stub — no validation yet; implementer replaces.
        Ok(ExecTarget {
            namespace: namespace.to_owned(),
            pod: pod.to_owned(),
            container: container.to_owned(),
        })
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
    pub fn container(&self) -> &str {
        &self.container
    }
}

/// Terminal size forwarded to the remote tty (`cols` = width, `rows` = height).
/// Callers pass a size already validated by `k8x_term::shell::PtySize::new`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExecSize {
    pub cols: u16,
    pub rows: u16,
}

/// Resolves once with the final remote status (`None` = the stream ended
/// without a status frame, e.g. connection lost).
pub type ExecStatusFuture = Pin<Box<dyn Future<Output = Option<kube::core::Status>> + Send>>;

/// The live streams of one exec. Never crosses IPC; never logged.
pub struct ExecChannels {
    /// Remote stdin (tty input).
    pub stdin: Pin<Box<dyn AsyncWrite + Send>>,
    /// Remote stdout (tty: stderr is merged into it by the runtime).
    pub stdout: Pin<Box<dyn AsyncRead + Send>>,
    /// Resize requests (bounded, [`EXEC_RESIZE_QUEUE`]).
    pub resize: tokio::sync::mpsc::Sender<ExecSize>,
    /// Final status (exit code / failure).
    pub status: ExecStatusFuture,
    /// Abort the WebSocket now (idempotent by construction: called at most once).
    pub abort: Box<dyn FnOnce() + Send>,
}

// Manual `Debug`: never expose stream state.
impl std::fmt::Debug for ExecChannels {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ExecChannels").finish_non_exhaustive()
    }
}

/// How an exec ended (wire type — part of `PodExecEvent::Exit`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ExecExit {
    /// `Success` ⇒ 0; `Failure` + reason `NonZeroExitCode` + cause `ExitCode` ⇒ that code.
    Exited { code: u32 },
    /// The chosen shell binary does not exist in the container.
    ShellNotFound,
    /// Any other `Failure`; `reason` = `status_reason_token(Status.reason)` (never `message`).
    Failed { reason: Option<String> },
    /// Stream ended without a status (connection lost / aborted remotely).
    ConnectionLost,
}

/// Pure classification of the final status (design.md §3.1 table).
#[must_use]
pub fn classify_exec_status(status: Option<&kube::core::Status>) -> ExecExit {
    // CS-10b stub — implementer replaces.
    let _ = status;
    ExecExit::Failed {
        reason: Some("CS-10b stub: classify_exec_status not implemented".to_owned()),
    }
}

/// Map an exec handshake error. `403` ⇒ `K8s{Forbidden}` whose hint names
/// `pods/exec` and the namespace; `404` ⇒ `K8s{NotFound}` naming the pod;
/// `UpgradeConnection` / `Service` / `Auth` / anything else ⇒ static text
/// (never the server message, URL, headers or tokens).
#[must_use]
pub fn map_exec_error(err: &kube::Error, target: &ExecTarget) -> K8xError {
    // CS-10b stub — implementer replaces.
    let _ = (err, target);
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "CS-10b stub: map_exec_error not implemented".to_owned(),
        hint: String::new(),
    }
}

/// Open an interactive tty exec of `shell` in `target` on the window's
/// connection. Exactly one request; bounded by `timeout` (⇒ `K8s{Unknown,
/// reason "timeout"}`); errors via [`map_exec_error`].
///
/// # Errors
/// Mapped [`K8xError`] (see [`map_exec_error`]) or the static timeout error.
pub async fn open_exec(
    conn: &ClusterConnection,
    target: &ExecTarget,
    shell: ExecShell,
    size: ExecSize,
    timeout: Duration,
) -> Result<ExecChannels, K8xError> {
    // CS-10b stub — implementer replaces (requires the `ws` feature, design.md Q1).
    let _ = (conn, target, shell, size, timeout);
    Err(K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "CS-10b stub: open_exec not implemented".to_owned(),
        hint: String::new(),
    })
}
