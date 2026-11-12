//! CS-18b wire-contract tests — `cluster-connect-progress` event + `cancelled`
//! IpcError (openspec/changes/cs-18b-auth-wait/design.md §IPC — frozen).
//!
//! Lives in `k8x-core` because `k8x-app` has no test targets (tauri#14580).

use k8x_app_lib::connect::{CLUSTER_CONNECT_PROGRESS_EVENT, ClusterConnectProgress};
use k8x_app_lib::ipc_error::IpcError;
use k8x_kube::auth::ConnectPhase;
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

#[test]
fn progress_event_name_is_kebab_case_without_dots() {
    assert_eq!(CLUSTER_CONNECT_PROGRESS_EVENT, "cluster-connect-progress");
}

#[test]
fn progress_wire_shape() {
    assert_specta_type::<ClusterConnectProgress>();
    let p = ClusterConnectProgress {
        context: Some("eks-prod".to_owned()),
        phase: ConnectPhase::AwaitingCredentials,
        timeout_secs: 120,
    };
    assert_eq!(
        serde_json::to_value(&p).expect("ser"),
        json!({ "context": "eks-prod", "phase": "awaitingCredentials", "timeoutSecs": 120 })
    );
    let current = ClusterConnectProgress {
        context: None,
        phase: ConnectPhase::AwaitingCredentials,
        timeout_secs: 120,
    };
    assert_eq!(
        serde_json::to_value(&current).expect("ser")["context"],
        serde_json::Value::Null
    );
}

#[test]
fn ipc_error_cancelled_is_additive_and_tagged() {
    let err = IpcError::Cancelled {
        message: "connect to `eks-prod` was cancelled".to_owned(),
    };
    assert_eq!(
        serde_json::to_value(err).expect("ser"),
        json!({ "kind": "cancelled", "message": "connect to `eks-prod` was cancelled" })
    );
}
