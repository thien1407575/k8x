//! Pod log streaming (CS-04, Zone B).
//!
//! Built on `Api::<Pod>::log_stream` (kube-client): the apiserver does the
//! tailing/following — this module only splits lines and maps errors to the
//! shared taxonomy with actionable hints (D7, design.md error table).
//!
//! Security (threat model in the change design + CS-04 security review):
//! - pod/namespace/container names are interpolated into the URL path and
//!   kube-core does NOT percent-encode → they are validated as DNS-1123
//!   (subdomain/label) at the top of [`stream_logs`], before any request is
//!   built (M1: no path/query injection);
//! - log content is **untrusted data**: it goes to the caller's `on_line`
//!   sink only (CLI stdout, like kubectl) — never into `tracing`/audit — and
//!   is decoded lossily with a 1 MiB per-line cap, so neither a non-UTF-8
//!   byte nor a huge line can kill the stream or exhaust memory (M2);
//! - error messages never echo response bodies or `status.message`: the
//!   `--previous` 400 case uses a fixed reason (L1), and container names
//!   parsed from a 400 body must be valid DNS-1123 labels (max 32) before
//!   they may appear in a hint — anything else falls back to the generic
//!   mapping (L2);
//! - backpressure: `on_line` is synchronous, so a slow consumer stalls the
//!   stream naturally — no internal buffering (design.md hard limit: never
//!   buffer more than 10_000 unconsumed lines; we buffer none).

use futures::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt};
use k8s_openapi::api::core::v1::Pod;
use kube::api::{Api, LogParams};

use k8x_core::{K8sErrorCode, K8xError};

use crate::client::ClusterConnection;
use crate::error::map_kube_error;

/// What to stream (frozen interface, CS-04 design.md).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LogRequest {
    pub namespace: String,
    pub pod: String,
    /// `None` + multi-container pod → actionable error listing container names.
    pub container: Option<String>,
    /// `None` = all lines.
    pub tail: Option<u32>,
    pub follow: bool,
    pub previous: bool,
    pub since_secs: Option<i64>,
    pub timestamps: bool,
}

/// Pure mapping [`LogRequest`] → [`LogParams`] (unit-testable, design.md).
///
/// `tail: None` maps to `tail_lines: None` (all lines) — never `0`.
#[must_use]
pub fn log_params(req: &LogRequest) -> LogParams {
    LogParams {
        container: req.container.clone(),
        follow: req.follow,
        previous: req.previous,
        since_seconds: req.since_secs,
        tail_lines: req.tail.map(i64::from),
        timestamps: req.timestamps,
        // limit_bytes/pretty/since_time: not part of the frozen request.
        ..LogParams::default()
    }
}

/// Hard cap on the content of one emitted log line (bytes) — security review
/// M2. A longer physical line is NOT dropped: it is delivered as consecutive
/// chunks of at most this size, each non-final chunk suffixed
/// [`TRUNCATED_SUFFIX`] (B17). The per-line read is bounded too, so one huge
/// line without `\n` cannot exhaust memory.
const MAX_LINE_BYTES: usize = 1024 * 1024;

/// Suffix marking a non-final chunk of an over-cap line (B17).
const TRUNCATED_SUFFIX: &str = " …[truncated]";

/// Stream logs line by line; calls `on_line` for every line (newline stripped).
///
/// `follow=false`: runs until the stream ends, then returns `Ok(())`.
/// `follow=true`: runs until the caller cancels (drop the future, e.g. from
/// `tokio::select!` with `ctrl_c` in the CLI) or the stream errors.
///
/// # Errors
/// [`K8xError`] with an actionable hint (design.md error table):
/// invalid pod/namespace/container name (usage — [`K8xError::Config`],
/// CLI exit 1), 404 unknown pod, 400 multi-container without `-c`,
/// 401/403 RBAC, 400 `--previous` without a restarted container.
pub async fn stream_logs<F>(conn: &ClusterConnection, req: &LogRequest, on_line: F) -> Result<(), K8xError>
where
    F: FnMut(&str),
{
    // Security review M1: names go into the URL path (kube-core does NOT
    // percent-encode) — validate BEFORE `Api::namespaced` / `log_stream` so a
    // crafted name cannot inject path segments or query parameters.
    validate_log_request(req)?;

    let pods: Api<Pod> = Api::namespaced(conn.client().clone(), &req.namespace);
    let params = log_params(req);
    // Startup errors (404 pod, 400 multi-container/--previous, 401/403 RBAC)
    // surface here, before any byte is streamed.
    let reader = pods
        .log_stream(&req.pod, &params)
        .await
        .map_err(|e| map_log_error(&e, req))?;

    pump_lines(reader, on_line).await
}

/// Validate the request names before they reach the URL (security review M1).
///
/// pod = DNS-1123 subdomain (≤253); namespace + container = DNS-1123 label
/// (≤63). Invalid → [`K8xError::Config`] (usage class → CLI exit 1) with an
/// actionable message. Echoes only the user's own input, never cluster data.
pub(crate) fn validate_log_request(req: &LogRequest) -> Result<(), K8xError> {
    if !is_dns1123_subdomain(&req.pod) {
        return Err(K8xError::config(
            "pod",
            format!(
                "invalid pod name \"{}\" — must be a DNS-1123 subdomain: lowercase letters/digits, '-' or '.', first/last char alphanumeric, max 253 chars (check for typos: k8x get pods -n {})",
                k8x_core::echo::escaped_preview(&req.pod),
                k8x_core::echo::escaped_preview(&req.namespace)
            ),
        ));
    }
    if !is_dns1123_label(&req.namespace) {
        return Err(K8xError::config(
            "namespace",
            format!(
                "invalid namespace \"{}\" — must be a DNS-1123 label: lowercase letters/digits or '-', first/last char alphanumeric, max 63 chars",
                k8x_core::echo::escaped_preview(&req.namespace)
            ),
        ));
    }
    if let Some(c) = &req.container
        && !is_dns1123_label(c)
    {
        return Err(K8xError::config(
            "container",
            format!(
                "invalid container name \"{}\" — must be a DNS-1123 label: lowercase letters/digits or '-', first/last char alphanumeric, max 63 chars",
                k8x_core::echo::escaped_preview(c)
            ),
        ));
    }
    Ok(())
}

/// DNS-1123 label: ≤63 bytes, `[a-z0-9-]`, first/last char alphanumeric.
pub(crate) fn is_dns1123_label(s: &str) -> bool {
    let lc_alnum = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 63
        && lc_alnum(&b[0])
        && lc_alnum(&b[b.len() - 1])
        && b.iter().all(|c| lc_alnum(c) || *c == b'-')
}

/// DNS-1123 subdomain: ≤253 bytes, dot-separated DNS-1123 labels.
pub(crate) fn is_dns1123_subdomain(s: &str) -> bool {
    !s.is_empty() && s.len() <= 253 && s.split('.').all(is_dns1123_label)
}

/// The read loop, split out for byte-fixture unit tests (security review M2).
///
/// - invalid UTF-8 never kills the stream: bytes are decoded with
///   [`String::from_utf8_lossy`] (log content is untrusted data);
/// - `\n` and `\r\n` terminators are stripped;
/// - each read is bounded (`take` of [`MAX_LINE_BYTES`] + terminator room),
///   so one huge line without `\n` cannot exhaust memory;
/// - a physical line longer than [`MAX_LINE_BYTES`] is delivered as
///   consecutive chunks of at most [`MAX_LINE_BYTES`] content, each non-final
///   chunk suffixed [`TRUNCATED_SUFFIX`] — no content is silently dropped
///   (B17). Chunks are decoded independently, so a multi-byte UTF-8 char cut
///   at a chunk boundary becomes U+FFFD;
/// - a mid-stream read error (after M2 only real transport failures — never
///   invalid UTF-8) maps to [`stream_interrupted`] (B14);
/// - `on_line` is synchronous → a slow consumer stalls the stream (natural
///   backpressure, no buffering beyond the single current line).
async fn pump_lines<R, F>(mut reader: R, mut on_line: F) -> Result<(), K8xError>
where
    R: AsyncBufRead + Unpin,
    F: FnMut(&str),
{
    // +2 leaves room for a `\r\n` terminator on a line of exactly the cap,
    // so such a line is still recognised as complete (no spurious suffix).
    const READ_CAP: u64 = (MAX_LINE_BYTES + 2) as u64;
    // The current physical line: carried-over tail of an over-cap line plus
    // the bytes read in this iteration — bounded by MAX_LINE_BYTES + READ_CAP.
    let mut buf: Vec<u8> = Vec::new();
    loop {
        let n = {
            let mut limited = (&mut reader).take(READ_CAP);
            limited.read_until(b'\n', &mut buf).await
        };
        match n {
            Err(e) => return Err(stream_interrupted(&e)),
            Ok(0) => {
                // EOF: flush a trailing partial line (no terminator), if any.
                if !buf.is_empty() {
                    emit_line(&buf, &mut on_line);
                }
                return Ok(());
            }
            Ok(_) if buf.last() == Some(&b'\n') => {
                buf.pop();
                if buf.last() == Some(&b'\r') {
                    buf.pop();
                }
                emit_line(&buf, &mut on_line);
                buf.clear();
            }
            Ok(_) => {
                // Read cap hit before a terminator: the logical line
                // continues. Emit whole cap-sized chunks (all non-final →
                // suffix) and carry the remainder over to the next read.
                let mut start = 0;
                while buf.len() - start > MAX_LINE_BYTES {
                    let chunk = String::from_utf8_lossy(&buf[start..start + MAX_LINE_BYTES]);
                    on_line(&format!("{chunk}{TRUNCATED_SUFFIX}"));
                    start += MAX_LINE_BYTES;
                }
                buf.drain(..start);
            }
        }
    }
}

/// Emit one complete physical line (terminator already stripped) as chunks of
/// ≤ [`MAX_LINE_BYTES`] content: every non-final chunk carries
/// [`TRUNCATED_SUFFIX`], the final chunk is bare — no content is dropped
/// (B17). An empty line is emitted as `""`.
fn emit_line<F: FnMut(&str)>(line: &[u8], on_line: &mut F) {
    if line.len() <= MAX_LINE_BYTES {
        on_line(&String::from_utf8_lossy(line));
        return;
    }
    let mut rest = line;
    while rest.len() > MAX_LINE_BYTES {
        let (chunk, tail) = rest.split_at(MAX_LINE_BYTES);
        let text = String::from_utf8_lossy(chunk);
        on_line(&format!("{text}{TRUNCATED_SUFFIX}"));
        rest = tail;
    }
    on_line(&String::from_utf8_lossy(rest));
}

/// Mid-stream transport failure (follow mode: apiserver closed the connection,
/// network blip). io::Error display only — never log content.
fn stream_interrupted(e: &std::io::Error) -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: format!("log stream interrupted: {e}"),
        hint: "connection dropped mid-stream — re-run `k8x logs` (add -f to keep following)".to_owned(),
    }
}

/// Map a kube log error to the actionable taxonomy (design.md error table).
///
/// `status.message` is only ever *classified*, never echoed (security review
/// L1 removed the former `--previous` exception — a fixed reason is used
/// instead). Container names parsed out of a 400 message are filtered by
/// [`parse_container_choices`] (L2) before they may appear in a hint.
pub(crate) fn map_log_error(err: &kube::Error, req: &LogRequest) -> K8xError {
    if let kube::Error::Api(status) = err {
        let msg: &str = &status.message;
        match status.code {
            404 => {
                return K8xError::K8s {
                    code: K8sErrorCode::NotFound,
                    reason: "NotFound".to_owned(),
                    hint: format!(
                        "pod \"{}\" not found in ns \"{}\" — check name/namespace (k8x get pods -n {})",
                        req.pod, req.namespace, req.namespace
                    ),
                };
            }
            401 | 403 => {
                return K8xError::K8s {
                    code: K8sErrorCode::from_u16(status.code),
                    reason: crate::error::status_reason_token(&status.reason)
                        .map_or_else(|| format!("http {}", status.code), str::to_owned),
                    hint: format!(
                        "missing pods/log in ns \"{}\" — ask admin for RBAC",
                        req.namespace
                    ),
                };
            }
            400 => {
                if let Some(names) = parse_container_choices(msg) {
                    return K8xError::K8s {
                        code: K8sErrorCode::Unknown,
                        reason: "http 400".to_owned(),
                        hint: format!(
                            "pod \"{}\" has {} containers ({}) — re-run with -c <name>",
                            req.pod,
                            names.len(),
                            names.join(", ")
                        ),
                    };
                }
                if req.previous && msg.contains("previous terminated container") {
                    // Fixed reason — status.message is classified, never
                    // echoed (security review L1).
                    return K8xError::K8s {
                        code: K8sErrorCode::Unknown,
                        reason: "previous terminated container not found".to_owned(),
                        hint: "--previous requires a restarted container — check RESTARTS in `k8x get pods`"
                            .to_owned(),
                    };
                }
            }
            _ => {}
        }
    }
    map_kube_error(err, "logs", "pods/log", Some(&req.namespace))
}

/// Extract container names from the apiserver 400 message
/// `... choose one of: [api sidecar] ...` — names only (design.md: never the
/// rest of the message).
///
/// The message is untrusted response content: only tokens that are valid
/// DNS-1123 labels are accepted, at most [`MAX_CONTAINER_CHOICES`] of them
/// (security review L2). Anything else → `None`, i.e. the caller falls back
/// to the generic mapping instead of echoing attacker-influenced text.
fn parse_container_choices(msg: &str) -> Option<Vec<String>> {
    const MARKER: &str = "choose one of: [";
    const MAX_CONTAINER_CHOICES: usize = 32;
    let start = msg.find(MARKER)? + MARKER.len();
    let rest = &msg[start..];
    let end = rest.find(']')?;
    let names: Vec<String> = rest[..end].split_whitespace().map(str::to_owned).collect();
    if names.is_empty() || names.len() > MAX_CONTAINER_CHOICES || !names.iter().all(|n| is_dns1123_label(n)) {
        return None;
    }
    Some(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full_req() -> LogRequest {
        LogRequest {
            namespace: "checkout".to_owned(),
            pod: "api-6b8d7f5c9-q8f2j".to_owned(),
            container: Some("api".to_owned()),
            tail: Some(50),
            follow: true,
            previous: true,
            since_secs: Some(600),
            timestamps: true,
        }
    }

    #[test]
    fn log_params_mapping() {
        let p = log_params(&full_req());
        assert_eq!(p.container.as_deref(), Some("api"));
        assert_eq!(p.tail_lines, Some(50));
        assert!(p.follow);
        assert!(p.previous);
        assert_eq!(p.since_seconds, Some(600));
        assert!(p.timestamps);
    }

    #[test]
    fn log_params_default() {
        let p = log_params(&LogRequest {
            namespace: "default".to_owned(),
            pod: "solo".to_owned(),
            ..Default::default()
        });
        assert_eq!(p.tail_lines, None, "tail None must stay None (all), not 0");
        assert!(!p.follow);
        assert!(!p.previous);
        assert!(!p.timestamps);
        assert_eq!(p.since_seconds, None);
        assert_eq!(p.container, None);
    }

    fn api_err(code: u16, reason: &str, message: &str) -> kube::Error {
        kube::Error::Api(Box::new(kube::core::Status {
            status: None,
            code,
            message: message.to_owned(),
            metadata: None,
            reason: reason.to_owned(),
            details: None,
        }))
    }

    const MARKER: &str = "SECRET-BODY-MARKER-CS04";

    fn req_for_err() -> LogRequest {
        LogRequest {
            namespace: "checkout".to_owned(),
            pod: "api-123".to_owned(),
            ..Default::default()
        }
    }

    #[test]
    fn not_found_error_is_actionable() {
        let e = map_log_error(&api_err(404, "NotFound", MARKER), &req_for_err());
        let msg = e.to_string();
        assert!(msg.contains("api-123"), "names the pod: {msg}");
        assert!(msg.contains("checkout"), "names the namespace: {msg}");
        assert!(msg.to_lowercase().contains("not found"), "{msg}");
        assert!(msg.contains("k8x get pods -n checkout"), "next step: {msg}");
        assert!(!msg.contains(MARKER), "body must not leak: {msg}");
    }

    #[test]
    fn multi_container_error_lists_names_and_dash_c() {
        let err = api_err(
            400,
            "BadRequest",
            &format!(
                "a container name must be specified for pod api-123, choose one of: [api sidecar] {MARKER}"
            ),
        );
        let e = map_log_error(&err, &req_for_err());
        let msg = e.to_string();
        assert!(msg.contains("2 containers"), "counts containers: {msg}");
        assert!(msg.contains("api, sidecar"), "lists container names only: {msg}");
        assert!(msg.contains("-c"), "tells the user to re-run with -c: {msg}");
        assert!(!msg.contains(MARKER), "rest of the body must not leak: {msg}");
    }

    #[test]
    fn forbidden_mentions_pods_log_rbac() {
        let e = map_log_error(&api_err(403, "Forbidden", MARKER), &req_for_err());
        let msg = e.to_string();
        assert!(msg.contains("403"), "{msg}");
        assert!(msg.contains("pods/log"), "names the missing permission: {msg}");
        assert!(msg.contains("checkout"), "names the namespace: {msg}");
        assert!(msg.contains("RBAC"), "{msg}");
        assert!(!msg.contains(MARKER), "body must not leak: {msg}");
    }

    #[test]
    fn previous_error_adds_restarted_container_hint() {
        let err = api_err(
            400,
            "BadRequest",
            &format!("previous terminated container not found for container api — {MARKER}"),
        );
        let e = map_log_error(
            &err,
            &LogRequest {
                previous: true,
                ..req_for_err()
            },
        );
        let msg = e.to_string();
        assert!(
            msg.contains("--previous requires a restarted container"),
            "design.md hint: {msg}"
        );
        assert!(
            msg.contains("previous terminated container not found"),
            "fixed reason text (security review L1): {msg}"
        );
        assert!(
            !msg.contains(MARKER),
            "status.message must NOT be echoed (L1): {msg}"
        );
        assert!(
            !msg.contains("for container api"),
            "no tail of the apiserver message (L1): {msg}"
        );
    }

    #[test]
    fn previous_hint_requires_previous_flag() {
        // Security review L1: the --previous branch only applies when the
        // caller actually asked for --previous.
        let err = api_err(
            400,
            "BadRequest",
            &format!("previous terminated container not found {MARKER}"),
        );
        let e = map_log_error(&err, &req_for_err()); // previous = false
        let msg = e.to_string();
        assert!(
            !msg.contains("--previous requires"),
            "no restart hint without req.previous (L1): {msg}"
        );
        assert!(!msg.contains(MARKER), "body must not leak: {msg}");
    }

    #[test]
    fn other_api_errors_fall_back_to_cs02_mapping() {
        let e = map_log_error(&api_err(500, "InternalError", MARKER), &req_for_err());
        let msg = e.to_string();
        assert!(!msg.contains(MARKER), "body must not leak: {msg}");
        match e {
            K8xError::K8s { code, hint, .. } => {
                assert_eq!(code, K8sErrorCode::ServerError);
                assert!(!hint.is_empty(), "hint must never be empty (D7)");
            }
            other => panic!("expected K8s error, got {other:?}"),
        }
    }

    // --- Security review M1: name validation (URL path/query injection) ---

    #[test]
    fn validation_rejects_injection_pod_names() {
        let long = "a".repeat(254);
        for bad in [
            "../x",
            "a/b",
            "a?b",
            "a#b",
            "a%2F",
            "",
            "UPPER",
            "a b",
            long.as_str(),
        ] {
            let req = LogRequest {
                namespace: "default".to_owned(),
                pod: bad.to_owned(),
                ..Default::default()
            };
            assert!(
                validate_log_request(&req).is_err(),
                "pod {bad:?} must be rejected (M1)"
            );
        }
    }

    #[test]
    fn validation_error_is_usage_class_and_actionable() {
        let req = LogRequest {
            namespace: "default".to_owned(),
            pod: "../x".to_owned(),
            ..Default::default()
        };
        let e = validate_log_request(&req).expect_err("must reject");
        assert!(
            matches!(e, K8xError::Config { .. }),
            "usage/config class → CLI exit 1 (M1): {e}"
        );
        let msg = e.to_string();
        assert!(msg.contains("DNS-1123"), "actionable message: {msg}");
        assert!(msg.contains("pod"), "names the offending field: {msg}");
    }

    #[test]
    fn validation_rejects_bad_namespace_and_container() {
        let long64 = "a".repeat(64);
        for bad in ["../ns", "a/b", "NS", "", "a?b", long64.as_str()] {
            let ns_req = LogRequest {
                namespace: bad.to_owned(),
                pod: "ok".to_owned(),
                ..Default::default()
            };
            assert!(
                validate_log_request(&ns_req).is_err(),
                "namespace {bad:?} must be rejected (M1)"
            );
            let c_req = LogRequest {
                namespace: "default".to_owned(),
                pod: "ok".to_owned(),
                container: Some(bad.to_owned()),
                ..Default::default()
            };
            assert!(
                validate_log_request(&c_req).is_err(),
                "container {bad:?} must be rejected (M1)"
            );
        }
    }

    #[test]
    fn validation_accepts_legal_names() {
        let label63 = "b".repeat(63);
        // 253-char subdomain: 63+1+63+1+63+1+61 (each label ≤63).
        let sub253 = format!(
            "{}.{}.{}.{}",
            "a".repeat(63),
            "a".repeat(63),
            "a".repeat(63),
            "a".repeat(61)
        );
        assert_eq!(sub253.len(), 253);
        let req = LogRequest {
            namespace: label63,
            pod: sub253,
            container: Some("api-1".to_owned()),
            ..Default::default()
        };
        assert!(validate_log_request(&req).is_ok());
        assert!(is_dns1123_subdomain("a.b-c9"));
        assert!(!is_dns1123_subdomain("a..b"), "empty label");
        assert!(!is_dns1123_subdomain(".a"), "leading dot");
        assert!(!is_dns1123_label("-a"), "leading dash");
        assert!(!is_dns1123_label("a-"), "trailing dash");
    }

    // --- Security review M2: lossy, bounded line pump (byte fixtures) ---

    async fn pump(data: &[u8]) -> (Vec<String>, Result<(), K8xError>) {
        let mut out = Vec::new();
        let r = pump_lines(data, |l| out.push(l.to_owned())).await;
        (out, r)
    }

    #[tokio::test]
    async fn pump_lines_is_lossy_and_strips_crlf() {
        let mut data: Vec<u8> = b"plain\n".to_vec();
        data.extend_from_slice(&[0xFF, 0xFE, b'\n']); // invalid UTF-8 line
        data.extend_from_slice(b"crlf\r\n");
        data.extend_from_slice(b"no-newline-at-eof");
        let (out, r) = pump(&data).await;
        assert!(
            r.is_ok(),
            "one non-UTF-8 byte must not kill the stream (M2): {r:?}"
        );
        assert_eq!(out.len(), 4, "all lines delivered: {out:?}");
        assert_eq!(out[0], "plain");
        assert_eq!(out[1], "\u{FFFD}\u{FFFD}", "lossy decode");
        assert_eq!(out[2], "crlf", "\\r\\n stripped");
        assert_eq!(out[3], "no-newline-at-eof", "last line without \\n");
    }

    #[tokio::test]
    async fn pump_lines_caps_huge_line() {
        let mut data = vec![b'x'; MAX_LINE_BYTES + 500];
        data.push(b'\n');
        data.extend_from_slice(b"after\n");
        let (out, r) = pump(&data).await;
        assert!(r.is_ok(), "{r:?}");
        assert!(
            out[0].ends_with(" …[truncated]"),
            "oversized line is capped with suffix (M2): len={}",
            out[0].len()
        );
        assert_eq!(out.last().map(String::as_str), Some("after"), "stream continues");
        let xs: usize = out.iter().map(|l| l.chars().filter(|c| *c == 'x').count()).sum();
        assert_eq!(xs, MAX_LINE_BYTES + 500, "no content silently dropped");
        for l in &out {
            assert!(
                l.chars().count() <= MAX_LINE_BYTES + " …[truncated]".chars().count(),
                "every emitted line stays within the cap"
            );
        }
    }

    // --- Gap G1 (design review, B14): mid-stream transport failure ---

    #[tokio::test]
    async fn pump_lines_surfaces_mid_stream_transport_failure() {
        /// Serves one line, then fails with a transport error that is NOT
        /// `InvalidData` — after M2 only real I/O failures reach this path.
        struct FlakyReader {
            served: bool,
        }

        impl futures::AsyncRead for FlakyReader {
            fn poll_read(
                mut self: std::pin::Pin<&mut Self>,
                _cx: &mut std::task::Context<'_>,
                buf: &mut [u8],
            ) -> std::task::Poll<std::io::Result<usize>> {
                if self.served {
                    return std::task::Poll::Ready(Err(std::io::Error::new(
                        std::io::ErrorKind::ConnectionReset,
                        "connection reset by peer",
                    )));
                }
                self.served = true;
                let data = b"first-line\n";
                let n = data.len().min(buf.len());
                buf[..n].copy_from_slice(&data[..n]);
                std::task::Poll::Ready(Ok(n))
            }
        }

        let mut out = Vec::new();
        let reader = futures::io::BufReader::new(FlakyReader { served: false });
        let err = pump_lines(reader, |l| out.push(l.to_owned()))
            .await
            .expect_err("a transport failure must surface (G1/B14)");
        assert_eq!(
            out,
            vec!["first-line".to_owned()],
            "lines read before the failure are still delivered"
        );
        match err {
            K8xError::K8s { code, reason, hint } => {
                assert_eq!(code, K8sErrorCode::Unknown, "B14 taxonomy");
                assert!(reason.starts_with("log stream interrupted:"), "{reason}");
                assert!(
                    reason.contains("connection reset by peer"),
                    "renders the io::Error display, never log content: {reason}"
                );
                assert!(hint.contains("re-run"), "actionable hint (D7): {hint}");
            }
            other => panic!("expected K8s error, got {other:?}"),
        }
    }

    // --- Security review L2: container choices are filtered ---

    #[test]
    fn container_choices_only_valid_labels_max_32() {
        assert_eq!(
            parse_container_choices("x choose one of: [api side-car9] y"),
            Some(vec!["api".to_owned(), "side-car9".to_owned()])
        );
        assert_eq!(
            parse_container_choices("choose one of: [a/b c]"),
            None,
            "invalid label → generic hint (L2)"
        );
        assert_eq!(parse_container_choices("choose one of: [UP]"), None);
        assert_eq!(parse_container_choices("choose one of: []"), None);
        let max = (0..32).map(|i| format!("c{i}")).collect::<Vec<_>>().join(" ");
        assert!(
            parse_container_choices(&format!("choose one of: [{max}]")).is_some(),
            "32 names still listed"
        );
        let over = (0..33).map(|i| format!("c{i}")).collect::<Vec<_>>().join(" ");
        assert_eq!(
            parse_container_choices(&format!("choose one of: [{over}]")),
            None,
            ">32 names → generic hint (L2)"
        );
    }

    #[test]
    fn multi_container_with_suspicious_names_falls_back_generic() {
        let err = api_err(
            400,
            "BadRequest",
            &format!(
                "a container name must be specified for pod api-123, choose one of: [../../etc INJECT] {MARKER}"
            ),
        );
        let e = map_log_error(&err, &req_for_err());
        let msg = e.to_string();
        assert!(!msg.contains("INJECT"), "untrusted names not echoed (L2): {msg}");
        assert!(!msg.contains(MARKER), "body must not leak: {msg}");
    }
}
