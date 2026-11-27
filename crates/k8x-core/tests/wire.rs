//! CS-05 wire-contract acceptance tests
//! (`openspec/changes/cs-05-ipc-ui-pods/design.md` §Acceptance tests).
//!
//! Lives in `k8x-core` because `k8x-app` cannot have test targets on Windows
//! (test executables linking tauri fail to load — tauri-apps/tauri#14580).
//! The first test is the linkage probe proving this workaround still holds.
//!
//! These tests pin the IPC wire shape (Rust = single source for the TS
//! bindings): drift between serde/specta output and `ui/src/lib/bindings.ts`
//! must fail here first.

use k8x_app_lib::ipc_error::IpcError;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::kubeconfig::ContextInfo;
use k8x_kube::resources::PodRow;
use serde_json::json;

/// Compile-time proof that a wire type implements `specta::Type`
/// (required for the tauri-specta export).
fn assert_specta_type<T: specta::Type>() {}

#[test]
fn probe_link_k8x_app() {
    // tauri#14580 probe: can a k8x-core test exe link k8x-app on Windows?
    let info = k8x_app_lib::AppInfo {
        name: "k8x".to_owned(),
        version: "0".to_owned(),
        scaffold: true,
    };
    assert_eq!(info.name, "k8x");
}

#[test]
fn context_info_specta_shape() {
    assert_specta_type::<ContextInfo>();
    let info = ContextInfo {
        name: "kind-k8x-test".to_owned(),
        current: true,
        cluster: "kind-k8x-test".to_owned(),
        server: Some("https://127.0.0.1:6443".to_owned()),
        namespace: Some("default".to_owned()),
        user: Some("kind-k8x-test".to_owned()),
        source: None,
    };
    let value = serde_json::to_value(&info).expect("test-only");
    let obj = value
        .as_object()
        .expect("test-only: ContextInfo must serialize as an object");
    let mut keys: Vec<&str> = obj.keys().map(String::as_str).collect();
    keys.sort_unstable();
    let mut expected = ["name", "current", "cluster", "server", "namespace", "user"];
    expected.sort_unstable();
    assert_eq!(
        keys, expected,
        "wire keys drifted — regenerate bindings (`just gen-types`)"
    );
    assert_eq!(value["current"], json!(true));
}

#[test]
fn pod_row_wire_shape_is_camel_case() {
    assert_specta_type::<PodRow>();
    let row = PodRow {
        name: "checkout-api-6b8d7f5c9-q8f2j".to_owned(),
        namespace: "checkout".to_owned(),
        ready: "1/1".to_owned(),
        status: "Running".to_owned(),
        restarts: 0,
        age_secs: Some(42),
        ip: Some("10.244.3.18".to_owned()),
        node: Some("node-eu-1a-1".to_owned()),
        ports: Vec::new(),
        containers: Vec::new(),
        default_container: None,
    };
    let value = serde_json::to_value(&row).expect("test-only");
    assert_eq!(
        value["ageSecs"],
        json!(42),
        "PodRow must serialize age_secs as camelCase `ageSecs`"
    );
    assert!(
        value.get("age_secs").is_none(),
        "snake_case leaked into the wire contract"
    );
}

#[test]
fn ipc_error_serializes_tagged() {
    assert_specta_type::<IpcError>();
    let err = IpcError::K8s {
        code: 403,
        reason: "Forbidden".to_owned(),
        hint: "check RBAC".to_owned(),
    };
    let value = serde_json::to_value(&err).expect("test-only");
    assert_eq!(
        value,
        json!({ "kind": "k8s", "code": 403, "reason": "Forbidden", "hint": "check RBAC" })
    );
}

#[test]
fn ipc_error_maps_k8x_error_taxonomy() {
    let cases = vec![
        (
            K8xError::K8s {
                code: K8sErrorCode::Forbidden,
                reason: "Forbidden".to_owned(),
                hint: "check RBAC".to_owned(),
            },
            json!({ "kind": "k8s", "code": 403, "reason": "Forbidden", "hint": "check RBAC" }),
        ),
        (
            K8xError::Auth("token expired".to_owned()),
            json!({ "kind": "auth", "message": "token expired" }),
        ),
        (
            K8xError::config("settings.json", "expected one of: compact, comfortable"),
            json!({ "kind": "config", "path": "settings.json", "message": "expected one of: compact, comfortable" }),
        ),
        (
            K8xError::IpcValidation("cluster_id must not be empty".to_owned()),
            json!({ "kind": "invalid", "message": "cluster_id must not be empty" }),
        ),
    ];
    for (err, expected) in cases {
        let value = serde_json::to_value(IpcError::from(err)).expect("test-only");
        assert_eq!(value, expected);
    }
}
