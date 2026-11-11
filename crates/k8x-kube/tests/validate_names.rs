//! CS-05 security fix (security-reviewer M1/L2, 2026-11-12): namespace names
//! from untrusted callers (webview IPC, CLI `-n`) are interpolated into the
//! API server URL path by kube-core without percent-encoding, so they MUST be
//! validated as RFC 1123 labels before any request is built.

use k8x_core::K8xError;
use k8x_kube::resources::validate_namespace;

#[test]
fn accepts_rfc1123_labels() {
    let max = "a".repeat(63);
    for ns in ["default", "kube-system", "a", "ns-1", "0abc", max.as_str()] {
        assert!(validate_namespace(ns).is_ok(), "should accept {ns:?}");
    }
}

#[test]
fn rejects_path_injection_and_non_labels() {
    let too_long = "a".repeat(64);
    let bad = [
        "",
        " ",
        "default/secrets?",
        "../x",
        "a%2Fb",
        "a/b",
        "a?b",
        "a#b",
        "Default",
        "-a",
        "a-",
        "a.b",
        "a b",
        "a\nb",
        "ns\u{0}",
        too_long.as_str(),
    ];
    for ns in bad {
        match validate_namespace(ns) {
            Err(K8xError::IpcValidation(msg)) => {
                assert!(msg.contains("namespace"), "message names the field: {msg}");
                assert!(
                    !msg.contains('\n') && !msg.contains('\u{0}'),
                    "no raw control chars echoed: {msg:?}"
                );
            }
            other => panic!("expected IpcValidation for {ns:?}, got {other:?}"),
        }
    }
}
