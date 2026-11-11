//! CS-06 wire-contract tests — `watch-batch` event + watch commands
//! (openspec/changes/cs-06-live-table/design.md §Frozen interfaces).
//!
//! Lives in `k8x-core` because `k8x-app` has no test targets (tauri#14580);
//! linking `k8x_app_lib` from here is proven by `wire.rs::probe_link_k8x_app`.

use k8x_app_lib::ipc_error::IpcError;
use k8x_app_lib::watch::{
    PODS_GVR, WATCH_BATCH_EVENT, WatchBatch, WatchHandle, WatchPodsRequest, WatchStatus,
};
use k8x_kube::pod_table::{PodDelta, PodKey};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

#[test]
fn watch_batch_event_name_is_kebab_case_without_dots() {
    // ipc-contract §2/§11.1: tauri-specta default naming, no `.` (Tauri 2).
    assert_eq!(WATCH_BATCH_EVENT, "watch-batch");
}

#[test]
fn watch_batch_wire_shape() {
    assert_specta_type::<WatchBatch>();
    let batch = WatchBatch {
        cluster_id: "kind-k8x-test".to_owned(),
        subscription_id: "w-1".to_owned(),
        gvr: PODS_GVR.to_owned(),
        seq: 1,
        deltas: vec![
            PodDelta::ResyncStart,
            PodDelta::Delete(PodKey { uid: "u1".to_owned() }),
        ],
        status: Some(WatchStatus::Syncing),
    };
    assert_eq!(
        serde_json::to_value(&batch).expect("ser"),
        json!({
            "clusterId": "kind-k8x-test",
            "subscriptionId": "w-1",
            "gvr": "v1/pods",
            "seq": 1,
            "deltas": [{ "op": "resyncStart" }, { "op": "delete", "uid": "u1" }],
            "status": { "state": "syncing" }
        })
    );
}

#[test]
fn watch_status_variants_are_state_tagged() {
    assert_specta_type::<WatchStatus>();
    let cases = vec![
        (WatchStatus::Live, json!({ "state": "live" })),
        (
            WatchStatus::Reconnecting { attempt: 2 },
            json!({ "state": "reconnecting", "attempt": 2 }),
        ),
        (
            WatchStatus::TooLarge {
                count: 5000,
                limit: 2000,
            },
            json!({ "state": "tooLarge", "count": 5000, "limit": 2000 }),
        ),
        (
            WatchStatus::Failed {
                error: IpcError::K8s {
                    code: 0,
                    reason: "BadRequest".to_owned(),
                    hint: "check the label/field selector".to_owned(),
                },
            },
            json!({
                "state": "failed",
                "error": { "kind": "k8s", "code": 0, "reason": "BadRequest", "hint": "check the label/field selector" }
            }),
        ),
        (WatchStatus::Stopped, json!({ "state": "stopped" })),
    ];
    for (status, expected) in cases {
        assert_eq!(serde_json::to_value(&status).expect("ser"), expected);
    }
}

#[test]
fn watch_handle_and_request_shapes() {
    assert_specta_type::<WatchHandle>();
    assert_specta_type::<WatchPodsRequest>();
    let h = WatchHandle {
        subscription_id: "w-9".to_owned(),
    };
    assert_eq!(
        serde_json::to_value(&h).expect("ser"),
        json!({ "subscriptionId": "w-9" })
    );

    let req: WatchPodsRequest = serde_json::from_value(json!({
        "clusterId": "kind-k8x-test",
        "namespace": null,
        "allNamespaces": true,
        "labelSelector": "app=web",
        "fieldSelector": null,
        "allowLarge": false
    }))
    .expect("camelCase request deserializes");
    assert_eq!(req.cluster_id, "kind-k8x-test");
    assert!(req.all_namespaces);
    assert_eq!(req.label_selector.as_deref(), Some("app=web"));
    assert!(req.namespace.is_none() && req.field_selector.is_none() && !req.allow_large);
}
