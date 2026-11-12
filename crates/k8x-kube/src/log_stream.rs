//! Pod log lines for the UI logs viewer (CS-15, Zone B).
//!
//! CS-04's [`crate::logs::stream_logs`] hands lines to a **synchronous**
//! callback (CLI stdout). The UI path needs an **async** sink so the IPC pump
//! can apply credit backpressure (ipc-contract §7.2): [`stream_log_lines`]
//! awaits a bounded `mpsc::Sender` per line, so a full queue stalls the HTTP
//! read (TCP backpressure to the apiserver) instead of buffering.
//!
//! Contract (openspec/changes/cs-15-logs-viewer/design.md §Rust — frozen):
//! - names validated exactly like CS-04 (DNS-1123; [`check_log_request`])
//!   BEFORE any request is built (M1: no path/query injection);
//! - lines decoded lossily, `\n`/`\r\n` stripped, physical lines longer than
//!   `max_line_bytes` delivered as consecutive chunks, every non-final chunk
//!   suffixed ` …[truncated]` — nothing silently dropped (CS-04 B17/M2);
//! - `req.timestamps == true` → the apiserver's leading RFC 3339 token of each
//!   physical line's FIRST chunk moves into [`LogLine::ts`]
//!   ([`split_timestamp`]); continuation chunks have `ts: None`;
//! - errors mapped like CS-04 (`404` actionable, `pods/log` RBAC hint, fixed
//!   `--previous` reason, never a response body / `status.message`);
//! - receiver dropped → returns `Ok(())` promptly (the session was stopped);
//! - log content is untrusted DATA: never logged, never in errors.
//!
//! [`pod_containers`] lists a pod's containers for the viewer's picker
//! (`GET pod`, bounded by `timeout`); names that are not DNS-1123 labels are
//! dropped (untrusted), at most [`MAX_CONTAINERS`] entries.

use std::time::Duration;

use futures::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt};
use k8s_openapi::api::core::v1::{ContainerStatus, Pod};
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::Api;
use serde::Serialize;
use tokio::sync::mpsc;

use crate::client::ClusterConnection;
use crate::error::map_kube_error;
use crate::logs::{LogRequest, is_dns1123_label, log_params, map_log_error, validate_log_request};

/// Per-chunk content cap on the IPC path (bytes). CS-04's CLI keeps 1 MiB;
/// the UI gets smaller chunks so one line can never dominate the credit
/// window or the UI ring.
pub const IPC_MAX_LINE_BYTES: usize = 16 * 1024;

/// Max containers returned by [`pod_containers`] (untrusted list size).
pub const MAX_CONTAINERS: usize = 64;

/// Default bound for [`pod_containers`] (`GET pod`).
pub const CONTAINERS_TIMEOUT: Duration = Duration::from_secs(10);

/// kubectl's default-container annotation (`kubectl logs` without `-c`).
pub const DEFAULT_CONTAINER_ANNOTATION: &str = "kubectl.kubernetes.io/default-container";

/// One delivered log line (or chunk of an over-cap line). Wire type.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    /// Apiserver RFC 3339 timestamp (only with `timestamps = true`, only on
    /// the first chunk of a physical line); `None` otherwise.
    pub ts: Option<String>,
    /// Line content, lossily decoded, terminator stripped. Untrusted.
    pub text: String,
}

impl LogLine {
    /// Bytes this line counts against the credit window:
    /// `ts.len() + text.len()` (UTF-8 bytes).
    #[must_use]
    pub fn wire_bytes(&self) -> usize {
        self.ts.as_ref().map_or(0, String::len) + self.text.len()
    }
}

/// Split the apiserver timestamp prefix (`<RFC3339> <text>`) off a line.
///
/// Recognised only when the token before the FIRST space is 20..=35 bytes,
/// starts with 4 ASCII digits and `-`, contains `T`, and consists only of
/// `[0-9TZ:.+-]`. Then returns `(Some(token), rest_after_that_space)`;
/// otherwise `(None, line)` unchanged.
#[must_use]
pub fn split_timestamp(line: &str) -> (Option<&str>, &str) {
    let Some(space) = line.find(' ') else {
        return (None, line);
    };
    let token = &line[..space];
    let b = token.as_bytes();
    // 20..=35 bytes ⇒ index 4 (the `-` after the year) is always in bounds.
    let recognised = (20..=35).contains(&b.len())
        && b[..4].iter().all(u8::is_ascii_digit)
        && b[4] == b'-'
        && token.contains('T')
        && b.iter()
            .all(|c| c.is_ascii_digit() || matches!(c, b'T' | b'Z' | b':' | b'.' | b'+' | b'-'));
    if recognised {
        (Some(token), &line[space + 1..])
    } else {
        (None, line)
    }
}

/// Validate a log request's names (CS-04 rules, DNS-1123) without touching
/// the network — for IPC boundaries.
///
/// # Errors
/// [`K8xError::Config`] naming the offending field (`pod`, `namespace`,
/// `container`).
pub fn check_log_request(req: &LogRequest) -> Result<(), K8xError> {
    validate_log_request(req)
}

/// Stream log lines into `tx` (awaiting each send — backpressure).
///
/// `Ok(())` on EOF (non-follow end, container terminated) or when the
/// receiver is dropped.
///
/// # Errors
/// Invalid names ([`K8xError::Config`], before any request); startup API
/// errors mapped like CS-04; mid-stream transport failure →
/// `K8xError::K8s { reason: "log stream interrupted: …" }`.
pub async fn stream_log_lines(
    conn: &ClusterConnection,
    req: &LogRequest,
    max_line_bytes: usize,
    tx: mpsc::Sender<LogLine>,
) -> Result<(), K8xError> {
    let reader = open_log_stream(conn, req).await?;
    pump_log_lines(reader, req.timestamps, max_line_bytes, &tx).await
}

/// Validate the names and open the log stream, returning the byte reader
/// (CS-15: lets the IPC pump observe startup success/failure separately from
/// the line flow — the first Channel event is `live` only once this returns
/// `Ok`). Same validation and error mapping as [`stream_log_lines`].
///
/// # Errors
/// Invalid names ([`K8xError::Config`], before any request); startup API
/// errors mapped like CS-04.
pub async fn open_log_stream(
    conn: &ClusterConnection,
    req: &LogRequest,
) -> Result<impl AsyncBufRead + Unpin, K8xError> {
    // M1: validate BEFORE any request is built (no path/query injection).
    check_log_request(req)?;
    let pods: Api<Pod> = Api::namespaced(conn.client().clone(), &req.namespace);
    let params = log_params(req);
    // Startup errors (404 pod, 400 multi-container/--previous, 401/403 RBAC)
    // surface here, before any byte is streamed — mapped like CS-04.
    pods.log_stream(&req.pod, &params)
        .await
        .map_err(|e| map_log_error(&e, req))
}

/// Suffix marking a non-final chunk of an over-cap line (same contract as
/// CS-04 B17; the CLI constant stays private to `logs.rs`).
const TRUNCATED_SUFFIX: &str = " …[truncated]";

/// The IPC read loop — NEW code (CS-15), not CS-04's synchronous `pump_lines`.
///
/// Same lossy/bounded/chunked contract as CS-04 M2/B17, but every chunk is
/// handed to an async `mpsc::Sender`: `send().await` on a full queue stalls
/// the HTTP read (TCP backpressure to the apiserver) instead of buffering.
/// `req.timestamps` moves the apiserver prefix of each physical line's FIRST
/// chunk into [`LogLine::ts`]; continuation chunks carry `ts: None`.
///
/// Returns `Ok(())` on EOF or when the receiver is dropped (session stopped);
/// a mid-stream transport failure maps to [`interrupted`].
pub async fn pump_log_lines<R>(
    mut reader: R,
    timestamps: bool,
    max_line_bytes: usize,
    tx: &mpsc::Sender<LogLine>,
) -> Result<(), K8xError>
where
    R: AsyncBufRead + Unpin,
{
    // A zero cap would loop forever emitting empty chunks; clamp like
    // CreditWindow::new (never a dead stream).
    let cap = max_line_bytes.max(1);
    // +2 leaves room for a `\r\n` terminator on a line of exactly the cap,
    // so such a line is still recognised as complete (no spurious suffix).
    let read_cap = (cap + 2) as u64;
    let mut buf: Vec<u8> = Vec::new();
    // Whether the next chunk sent is the FIRST of its physical line (the only
    // chunk that may carry a timestamp).
    let mut first = true;
    loop {
        let n = {
            let mut limited = (&mut reader).take(read_cap);
            limited.read_until(b'\n', &mut buf).await
        };
        match n {
            Err(e) => return Err(interrupted(&e)),
            Ok(0) => {
                // EOF: flush a trailing partial line (no terminator), if any.
                if !buf.is_empty() {
                    send_physical_line(&buf, timestamps, cap, &mut first, tx).await?;
                }
                return Ok(());
            }
            Ok(_) if buf.last() == Some(&b'\n') => {
                buf.pop();
                if buf.last() == Some(&b'\r') {
                    buf.pop();
                }
                if !send_physical_line(&buf, timestamps, cap, &mut first, tx).await? {
                    return Ok(()); // receiver gone — session stopped
                }
                buf.clear();
                first = true;
            }
            Ok(_) => {
                // Read cap hit before a terminator: the logical line
                // continues. Emit whole cap-sized chunks (all non-final →
                // suffix) and carry the remainder over to the next read.
                let mut start = 0;
                while buf.len() - start > cap {
                    let chunk = String::from_utf8_lossy(&buf[start..start + cap]);
                    let text = format!("{chunk}{TRUNCATED_SUFFIX}");
                    if !send_chunk(tx, text, first, timestamps).await? {
                        return Ok(()); // receiver gone — session stopped
                    }
                    first = false;
                    start += cap;
                }
                buf.drain(..start);
            }
        }
    }
}

/// Send one complete physical line (terminator already stripped) as chunks of
/// ≤ `cap` content: every non-final chunk carries [`TRUNCATED_SUFFIX`], the
/// final chunk is bare — no content is dropped (B17). An empty line is sent
/// as `""`. `Ok(false)` when the receiver is gone.
async fn send_physical_line(
    line: &[u8],
    timestamps: bool,
    cap: usize,
    first: &mut bool,
    tx: &mpsc::Sender<LogLine>,
) -> Result<bool, K8xError> {
    if line.len() <= cap {
        let text = String::from_utf8_lossy(line).into_owned();
        return send_chunk(tx, text, *first, timestamps).await;
    }
    let mut rest = line;
    while rest.len() > cap {
        let (chunk, tail) = rest.split_at(cap);
        let text = format!("{}{TRUNCATED_SUFFIX}", String::from_utf8_lossy(chunk));
        if !send_chunk(tx, text, *first, timestamps).await? {
            return Ok(false);
        }
        *first = false;
        rest = tail;
    }
    send_chunk(tx, String::from_utf8_lossy(rest).into_owned(), *first, timestamps).await
}

/// Send one chunk, splitting the apiserver timestamp off when it is the first
/// chunk of a physical line and timestamps were requested. `Ok(false)` when
/// the receiver is dropped (the session was stopped) — never an error.
async fn send_chunk(
    tx: &mpsc::Sender<LogLine>,
    text: String,
    first: bool,
    timestamps: bool,
) -> Result<bool, K8xError> {
    let (ts, text) = if first && timestamps {
        let (ts, rest) = split_timestamp(&text);
        (ts.map(str::to_owned), rest.to_owned())
    } else {
        (None, text)
    };
    match tx.send(LogLine { ts, text }).await {
        Ok(()) => Ok(true),
        Err(_) => Ok(false),
    }
}

/// Mid-stream transport failure (apiserver closed the connection, network
/// blip). io::Error display only — never log content.
fn interrupted(e: &std::io::Error) -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: format!("log stream interrupted: {e}"),
        hint: "connection dropped mid-stream — use Restart in the logs viewer".to_owned(),
    }
}

/// Container kind in the picker. Wire: `"main" | "init" | "ephemeral"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ContainerKind {
    Main,
    Init,
    Ephemeral,
}

/// One container of a pod (names only + restart count — no image, env, args).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContainerInfo {
    pub name: String,
    pub kind: ContainerKind,
    /// From the matching container status; `0` when absent (negative → 0).
    pub restart_count: u32,
}

/// Picker data for one pod.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodContainers {
    /// Order: main (spec order), then init, then ephemeral. ≤ [`MAX_CONTAINERS`].
    pub containers: Vec<ContainerInfo>,
    /// [`DEFAULT_CONTAINER_ANNOTATION`] when it names a listed container,
    /// else the first `main` container, else `None`.
    pub default_container: Option<String>,
}

/// Pure extraction of [`PodContainers`] from a pod object (untrusted).
#[must_use]
pub fn containers_of(pod: &Pod) -> PodContainers {
    let spec = pod.spec.as_ref();
    let status = pod.status.as_ref();
    let main_statuses = status
        .and_then(|s| s.container_statuses.as_deref())
        .unwrap_or(&[]);
    let init_statuses = status
        .and_then(|s| s.init_container_statuses.as_deref())
        .unwrap_or(&[]);
    let ephemeral_statuses = status
        .and_then(|s| s.ephemeral_container_statuses.as_deref())
        .unwrap_or(&[]);

    let mut containers: Vec<ContainerInfo> = Vec::new();
    if let Some(spec) = spec {
        // Order: main (spec order) → init → ephemeral. Names that are not
        // DNS-1123 labels are dropped (untrusted); the total is capped.
        let mut push = |name: &str, kind: ContainerKind, statuses: &[ContainerStatus]| {
            if containers.len() >= MAX_CONTAINERS || !is_dns1123_label(name) {
                return;
            }
            containers.push(ContainerInfo {
                name: name.to_owned(),
                kind,
                restart_count: restart_count_of(statuses, name),
            });
        };
        for c in &spec.containers {
            push(&c.name, ContainerKind::Main, main_statuses);
        }
        for c in spec.init_containers.iter().flatten() {
            push(&c.name, ContainerKind::Init, init_statuses);
        }
        for c in spec.ephemeral_containers.iter().flatten() {
            push(&c.name, ContainerKind::Ephemeral, ephemeral_statuses);
        }
    }

    // Default: the kubectl annotation when it names a listed container,
    // else the first main container, else None.
    let annotated = pod
        .metadata
        .annotations
        .as_ref()
        .and_then(|a| a.get(DEFAULT_CONTAINER_ANNOTATION))
        .filter(|name| is_dns1123_label(name) && containers.iter().any(|c| c.name == **name))
        .cloned();
    let default_container = annotated.or_else(|| {
        containers
            .iter()
            .find(|c| c.kind == ContainerKind::Main)
            .map(|c| c.name.clone())
    });

    PodContainers {
        containers,
        default_container,
    }
}

/// Restart count of the status entry named `name` (absent → 0, negative → 0).
fn restart_count_of(statuses: &[ContainerStatus], name: &str) -> u32 {
    statuses
        .iter()
        .find(|s| s.name == name)
        .map_or(0, |s| u32::try_from(s.restart_count).unwrap_or(0))
}

/// `GET` the pod via `Api::get` and return its containers, bounded by
/// `timeout`. No k8x byte cap — bounded by the call timeout only; kube logs
/// the whole body at `warn` on a decode error (CS-08a M2).
///
/// # Errors
/// Invalid names → [`K8xError::Config`] (before any request); elapsed →
/// `K8xError::K8s { code: Unknown, reason: "timeout", hint }`; API errors via
/// `error::map_kube_error(err, "get", "pods", Some(namespace))` (no body in
/// k8x errors).
pub async fn pod_containers(
    conn: &ClusterConnection,
    namespace: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodContainers, K8xError> {
    // M1: validate names BEFORE any request (CS-04 rules; Config errors
    // naming `namespace`/`pod`).
    check_log_request(&LogRequest {
        namespace: namespace.to_owned(),
        pod: pod.to_owned(),
        ..LogRequest::default()
    })?;

    let pods: Api<Pod> = Api::namespaced(conn.client().clone(), namespace);
    match tokio::time::timeout(timeout, pods.get(pod)).await {
        Err(_elapsed) => Err(K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "timeout".to_owned(),
            hint: format!(
                "reading pod \"{pod}\" in ns \"{namespace}\" timed out — check cluster connectivity and retry"
            ),
        }),
        Ok(Err(e)) => Err(map_kube_error(&e, "get", "pods", Some(namespace))),
        Ok(Ok(pod)) => Ok(containers_of(&pod)),
    }
}
