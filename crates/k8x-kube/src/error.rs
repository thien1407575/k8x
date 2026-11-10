//! Error mapping `kube::Error` → `k8x_core::K8xError` (CS-02, Zone B).
//!
//! Rules (DEV-WORKFLOW §4.2): hints are **static/actionable**; never echo
//! response bodies, tokens or request payloads into messages.

use k8x_core::{K8sErrorCode, K8xError};

/// Map a kube error into the shared taxonomy with an actionable hint (D7).
pub fn map_kube_error(err: &kube::Error, verb: &str, gvr: &str, ns: Option<&str>) -> K8xError {
    let _ = (err, verb, gvr, ns);
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "CS-02 stub: map_kube_error not implemented".to_owned(),
        hint: String::new(),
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
