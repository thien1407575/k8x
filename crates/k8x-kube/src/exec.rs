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
//! Q1 resolved: the `ws` feature of `kube` is enabled (3ef8933, DECISIONS #37).
//! The public interface still names no `cfg(feature = "ws")` type; k8x-owned
//! wrappers are the surface.

use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

use futures::SinkExt;
use k8s_openapi::api::core::v1::Pod;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::{Api, AttachParams, TerminalSize};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncWrite};

use crate::client::ClusterConnection;
use crate::error::status_reason_token;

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
        match self {
            ExecShell::Sh => &["/bin/sh"],
            ExecShell::Bash => &["/bin/bash"],
        }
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
        // kube-core builds `/namespaces/{ns}/pods/{pod}/exec` WITHOUT
        // percent-encoding — validate before any request is built (T1).
        crate::resources::validate_namespace(namespace)?;
        validate_subdomain("pod", pod, MAX_POD_NAME_LEN)?;
        validate_label("container", container, MAX_CONTAINER_NAME_LEN)?;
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
    let Some(status) = status else {
        return ExecExit::ConnectionLost;
    };
    if status.is_success() {
        return ExecExit::Exited { code: 0 };
    }
    if status.reason == "NonZeroExitCode"
        && let Some(code) = status
            .details
            .as_ref()
            .and_then(|d| d.causes.iter().find(|c| c.reason == "ExitCode"))
            .and_then(|c| c.message.parse::<u32>().ok())
    {
        return ExecExit::Exited { code };
    }
    // The message is used ONLY to classify a missing shell binary — it is
    // never echoed (it can embed container output).
    if status.message.contains("no such file or directory")
        || status.message.contains("executable file not found")
    {
        return ExecExit::ShellNotFound;
    }
    ExecExit::Failed {
        reason: status_reason_token(&status.reason).map(str::to_owned),
    }
}

/// Map an exec handshake error. `403` ⇒ `K8s{Forbidden}` whose hint names
/// `pods/exec` and the namespace; `404` ⇒ `K8s{NotFound}` naming the pod;
/// `UpgradeConnection` / `Service` / `Auth` / anything else ⇒ static text
/// (never the server message, URL, headers or tokens).
#[must_use]
pub fn map_exec_error(err: &kube::Error, target: &ExecTarget) -> K8xError {
    match err {
        kube::Error::Api(status) => {
            // Unparseable 4xx bodies arrive as a reconstructed `Status` whose
            // reason is not a token — classify by the HTTP code alone (§3.1).
            let code = K8sErrorCode::from_u16(status.code);
            let reason = status_reason_token(&status.reason)
                .map_or_else(|| format!("http {}", status.code), str::to_owned);
            let ns = target.namespace();
            let hint = match code {
                K8sErrorCode::Forbidden | K8sErrorCode::Unauthorized => format!(
                    "check RBAC: pod exec needs `create` on `pods/exec` in namespace `{ns}` \
                     (clusters without AuthorizePodWebsocketUpgradeCreatePermission authorize `get`) — \
                     verify with `kubectl auth can-i create pods/exec -n {ns}` or ask the cluster admin"
                ),
                K8sErrorCode::NotFound => format!(
                    "pod `{}` was not found in namespace `{ns}` — verify the pod name and namespace, then retry",
                    target.pod()
                ),
                _ => format!(
                    "unexpected API response for `pods/exec` in namespace `{ns}` — retry; \
                     if it persists, check cluster health"
                ),
            };
            K8xError::K8s { code, reason, hint }
        }
        // Static text only below: the source error's Display can carry the
        // exec URL, headers, bearer tokens or exec-plugin output (T4).
        kube::Error::Auth(_) => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "authentication failed".to_owned(),
            hint: "credentials were rejected or the exec plugin failed — re-run the cluster's login command, then reconnect".to_owned(),
        },
        kube::Error::UpgradeConnection(_) => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "websocket upgrade failed".to_owned(),
            hint: "the API server or a proxy rejected the exec WebSocket upgrade — check cluster connectivity and any proxy in front of the API server".to_owned(),
        },
        kube::Error::SerdeError(_) | kube::Error::FromUtf8(_) => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "invalid response".to_owned(),
            hint: "the API server returned an unreadable response — retry; if it persists, check the server version".to_owned(),
        },
        _ => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "request failed".to_owned(),
            hint: "cluster unreachable or request failed — check server URL, VPN/proxy and TLS settings in kubeconfig".to_owned(),
        },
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
    // Exactly ONE request (no retry); the window's existing client — never a
    // new client, never kubeconfig current-context (T2).
    let handshake = async {
        let pods: Api<Pod> = Api::namespaced(conn.client().clone(), target.namespace());
        let params = AttachParams {
            stdin: true,
            stdout: true,
            // tty merges stderr into stdout; kube rejects tty+stderr.
            stderr: false,
            tty: true,
            container: Some(target.container().to_owned()),
            max_stdin_buf_size: Some(EXEC_STDIO_BUF_BYTES),
            max_stdout_buf_size: Some(EXEC_STDIO_BUF_BYTES),
            max_stderr_buf_size: None,
        };
        // argv is ALWAYS the fixed absolute shell path — never a string built
        // from user/cluster text (T1).
        pods.exec(target.pod(), shell.argv().iter().copied(), &params)
            .await
    };
    let mut attached = match tokio::time::timeout(timeout, handshake).await {
        Ok(Ok(attached)) => attached,
        Ok(Err(err)) => return Err(map_exec_error(&err, target)),
        Err(_) => {
            return Err(K8xError::K8s {
                code: K8sErrorCode::Unknown,
                reason: "timeout".to_owned(),
                hint: "the exec handshake timed out — check cluster connectivity, then retry".to_owned(),
            });
        }
    };

    // All four are `Some` because stdin/stdout/tty were requested; a `None`
    // would mean the kube contract changed — fail closed (dropping `attached`
    // aborts its background task).
    let (Some(stdin), Some(stdout), Some(resize_out), Some(status)) = (
        attached.stdin(),
        attached.stdout(),
        attached.terminal_size(),
        attached.take_status(),
    ) else {
        return Err(K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "exec streams unavailable".to_owned(),
            hint: "the exec session could not be opened — retry".to_owned(),
        });
    };

    // Bridge the bounded tokio resize queue onto kube's futures sink. The
    // forwarder ends when the session drops `ExecChannels::resize`.
    let (resize, mut resize_rx) = tokio::sync::mpsc::channel::<ExecSize>(EXEC_RESIZE_QUEUE);
    // Initial tty size (kubectl parity): the queue is fresh, so this cannot
    // fail; a later UI fit re-sizes anyway.
    let _ = resize.try_send(size);
    tokio::spawn(async move {
        let mut resize_out = resize_out;
        while let Some(size) = resize_rx.recv().await {
            let term_size = TerminalSize {
                width: size.cols,
                height: size.rows,
            };
            if resize_out.send(term_size).await.is_err() {
                break;
            }
        }
    });

    // `attached` MUST stay alive: its `Drop` aborts the WebSocket message
    // loop. The abort closure owns it, so aborting (or dropping the channels
    // without aborting) always tears the connection down — no orphan (T6).
    let abort = Box::new(move || {
        attached.abort();
        drop(attached);
    });

    Ok(ExecChannels {
        stdin: Box::pin(stdin),
        stdout: Box::pin(stdout),
        resize,
        status: Box::pin(async move {
            // kube deserializes the status frame into the k8s-openapi
            // `Status`; the frozen surface names `kube::core::Status`. Both
            // are serde shapes of metav1.Status — round-trip once per session.
            let raw = status.await?;
            serde_json::to_value(raw)
                .ok()
                .and_then(|v| serde_json::from_value::<kube::core::Status>(v).ok())
        }),
        abort,
    })
}

// ---------------------------------------------------------------------------
// Private helpers (same file only — tasks.md)
// ---------------------------------------------------------------------------

fn is_alnum(b: u8) -> bool {
    b.is_ascii_lowercase() || b.is_ascii_digit()
}

/// Escaped, truncated preview — never echoes raw control characters (T1).
fn preview(value: &str) -> String {
    value.chars().take(64).flat_map(char::escape_default).collect()
}

/// RFC 1123 label: lowercase alphanumeric + '-', start/end alphanumeric,
/// ≤ `max_len` (same shape as `resources::validate_namespace`).
fn validate_label(field: &str, value: &str, max_len: usize) -> Result<(), K8xError> {
    let bytes = value.as_bytes();
    let valid = !bytes.is_empty()
        && bytes.len() <= max_len
        && bytes.iter().all(|&b| is_alnum(b) || b == b'-')
        && bytes.first().is_some_and(|&b| is_alnum(b))
        && bytes.last().is_some_and(|&b| is_alnum(b));
    if valid {
        return Ok(());
    }
    Err(K8xError::IpcValidation(format!(
        "invalid {field} \"{}\": must be a lowercase RFC 1123 label \
         (a-z, 0-9, '-', start/end alphanumeric, max {max_len} chars)",
        preview(value)
    )))
}

/// RFC 1123 subdomain: labels separated by '.', overall ≤ `max_len`,
/// start/end alphanumeric. Rejects empty labels (`web..0`), path characters
/// and traversal (`../secrets`). The overall length cap (253 for a pod name)
/// is the bound that matters here; individual labels are not separately
/// capped (a 253-char single-label pod name is valid — pinned by
/// `exec_target_accepts_valid_names`).
fn validate_subdomain(field: &str, value: &str, max_len: usize) -> Result<(), K8xError> {
    let bytes = value.as_bytes();
    let valid = !bytes.is_empty()
        && bytes.len() <= max_len
        && bytes.iter().all(|&b| is_alnum(b) || b == b'-' || b == b'.')
        && bytes.first().is_some_and(|&b| is_alnum(b))
        && bytes.last().is_some_and(|&b| is_alnum(b))
        && value.split('.').all(|label| {
            let lb = label.as_bytes();
            !lb.is_empty()
                && is_alnum(lb[0])
                && is_alnum(lb[lb.len() - 1])
                && lb.iter().all(|&b| is_alnum(b) || b == b'-')
        });
    if valid {
        return Ok(());
    }
    Err(K8xError::IpcValidation(format!(
        "invalid {field} \"{}\": must be a lowercase RFC 1123 subdomain \
         (a-z, 0-9, '-', '.', start/end alphanumeric, max {max_len} chars)",
        preview(value)
    )))
}
