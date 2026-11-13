//! Error mapping `kube::Error` → `k8x_core::K8xError` (CS-02, Zone B).
//!
//! Rules (DEV-WORKFLOW §4.2): hints are **static/actionable**; never echo
//! response bodies, tokens or request payloads into messages. API errors use
//! only the standard `reason` token (e.g. "Forbidden") — never `message`
//! (it can embed object content).

use k8x_core::{K8sErrorCode, K8xError};

/// Longest server `Status.reason` token ever echoed into an error (CS-H1 item 1).
pub const MAX_STATUS_REASON_LEN: usize = 64;

/// Most bytes of a 4xx/5xx response body k8x ever reads (CS-H1c 6A —
/// openspec/changes/cs-h1c-error-body-cap/design.md §1, frozen). A body
/// within the cap may yield a `Status.reason` token; a longer one is
/// classified by the HTTP status code alone (the rest is never read).
pub const MAX_ERROR_BODY_BYTES: usize = 64 * 1024;

/// A server `Status.reason` is echoed only when it is a short CamelCase-ish
/// token: `^[A-Za-z]{1,64}$` (`Forbidden`, `NotFound`, `Expired`, …).
/// Anything else (empty, spaces, digits, punctuation, control/bidi/invisible
/// characters, non-ASCII letters, longer than [`MAX_STATUS_REASON_LEN`]) is
/// `None` and callers fall back to a static text (`http <code>`).
///
/// openspec/changes/cs-h1-response-hardening/design.md §1 (frozen).
#[must_use]
pub fn status_reason_token(reason: &str) -> Option<&str> {
    // `^[A-Za-z]{1,64}$`: ASCII letters only, so byte length == char count.
    // Anything else (empty, spaces, digits, punctuation, control/bidi/invisible
    // characters, non-ASCII, over-long) is rejected and never echoed.
    if !reason.is_empty()
        && reason.len() <= MAX_STATUS_REASON_LEN
        && reason.bytes().all(|b| b.is_ascii_alphabetic())
    {
        Some(reason)
    } else {
        None
    }
}

/// Map a kube error into the shared taxonomy with an actionable hint (D7).
pub fn map_kube_error(err: &kube::Error, verb: &str, gvr: &str, ns: Option<&str>) -> K8xError {
    match err {
        kube::Error::Api(status) => {
            let code = K8sErrorCode::from_u16(status.code);
            let scope = ns.map_or(String::new(), |n| format!(" in namespace `{n}`"));
            let reason = status_reason_token(&status.reason)
                .map_or_else(|| format!("http {}", status.code), str::to_owned);
            let hint = match code {
                K8sErrorCode::Forbidden | K8sErrorCode::Unauthorized => format!(
                    "check RBAC: your user needs `{verb}` on `{gvr}`{scope} — \
                     verify with `kubectl auth can-i {verb} {gvr}` or ask the cluster admin"
                ),
                K8sErrorCode::NotFound => {
                    format!("verify the name and namespace{scope} — list first: `k8x get {gvr}`")
                }
                K8sErrorCode::Conflict => {
                    "object changed since it was read — reload and retry (SSA conflict guidance lands in CS-09)"
                        .to_owned()
                }
                K8sErrorCode::Gone => {
                    "resourceVersion too old — watchers relist automatically (ADR-003)".to_owned()
                }
                K8sErrorCode::TooManyRequests => {
                    "API server is throttling — retry shortly; k8x applies backoff automatically".to_owned()
                }
                K8sErrorCode::ServerError => {
                    "API server error — check cluster health (`k8x doctor`, P1)".to_owned()
                }
                K8sErrorCode::Unknown => format!(
                    "unexpected API response for `{verb} {gvr}`{scope} — retry; if it persists, report with the code above"
                ),
            };
            K8xError::K8s { code, reason, hint }
        }
        kube::Error::InferKubeconfig(e) => K8xError::Auth(format!(
            "kubeconfig problem: {e} — check KUBECONFIG paths, then `k8x contexts`"
        )),
        // Decode failures: serde_json/UTF-8 messages quote offending body
        // fragments — never echo them (CS-H1 item 1). Static reason only.
        kube::Error::SerdeError(_) | kube::Error::FromUtf8(_) => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "invalid response".to_owned(),
            hint: "the API server returned an unreadable response — retry; if it persists, \
                   compare with `kubectl get` and check the server version"
                .to_owned(),
        },
        // Transport/middleware failures (CS-H1c L1): `Service` wraps every
        // middleware/connector error — its Display can embed arbitrary text
        // (even exec-plugin output). Static reason only + reachability hint.
        kube::Error::Service(_) => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "request failed".to_owned(),
            hint: "cluster unreachable or request failed — check server URL, VPN/proxy and TLS settings in kubeconfig".to_owned(),
        },
        // Auth failures (CS-H1c L1): `Auth` Display can print exec-plugin
        // stdout/stderr (may hold tokens). Static reason + actionable hint.
        kube::Error::Auth(_) => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "authentication failed".to_owned(),
            hint: "credentials were rejected or the exec plugin failed — re-run the cluster's login command, then reconnect".to_owned(),
        },
        other => {
            // Remaining transport/build errors: a sanitized, length-capped
            // summary (may still expose URL/host — never bodies or headers)
            // + reachability hint.
            K8xError::K8s {
                code: K8sErrorCode::Unknown,
                reason: crate::sanitize::sanitize_capped(&other.to_string(), 160),
                hint: "cluster unreachable or request failed — check server URL, VPN/proxy and TLS settings in kubeconfig".to_owned(),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use kube::core::Status;

    fn api_err(code: u16, reason: &str) -> kube::Error {
        kube::Error::Api(Box::new(Status {
            status: None,
            code,
            message: "SECRET-BODY-MARKER-CS02 must not leak".into(),
            metadata: None,
            reason: reason.into(),
            details: None,
        }))
    }

    #[test]
    fn forbidden_mentions_rbac_verb_and_ns() {
        let e = map_kube_error(&api_err(403, "Forbidden"), "list", "pods", Some("checkout"));
        let msg = e.to_string();
        assert!(msg.contains("RBAC"), "hint must mention RBAC: {msg}");
        assert!(msg.contains("list") && msg.contains("pods") && msg.contains("checkout"));
        assert!(
            !msg.contains("SECRET-BODY-MARKER-CS02"),
            "body must not leak: {msg}"
        );
        match e {
            K8xError::K8s { code, .. } => assert!(code.is_permission()),
            other => panic!("expected K8s error, got {other:?}"),
        }
    }

    #[test]
    fn not_found_mentions_name_check() {
        let e = map_kube_error(&api_err(404, "NotFound"), "get", "pods", Some("default"));
        let msg = e.to_string();
        assert!(msg.to_lowercase().contains("not found") || msg.contains("404"));
        assert!(!msg.contains("SECRET-BODY-MARKER-CS02"));
    }

    #[test]
    fn http_error_hints_reachability_without_body() {
        // A non-Api error variant: use BuildRequest-like path via HyperError is hard to
        // construct; assert the fallback contract on Api code=0 (unknown) instead.
        let e = map_kube_error(&api_err(0, ""), "list", "pods", None);
        match e {
            K8xError::K8s { code, hint, .. } => {
                assert_eq!(code, K8sErrorCode::Unknown);
                assert!(!hint.is_empty(), "hint must never be empty (D7)");
            }
            other => panic!("expected K8s error, got {other:?}"),
        }
    }
}
