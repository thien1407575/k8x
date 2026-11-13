//! CS-06b-2a wire-contract tests — `WatchPodsRequest.includeLabels` is
//! additive and defaults to `false`
//! (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Rust — frozen).
//!
//! Lives in `k8x-core` because `k8x-app` has no test targets (tauri#14580).

use k8x_app_lib::watch::WatchPodsRequest;
use serde_json::json;

#[test]
fn watch_pods_request_without_include_labels_defaults_to_false() {
    let req: WatchPodsRequest = serde_json::from_value(json!({
        "clusterId": "kind-k8x-test",
        "namespace": "web",
        "allNamespaces": false,
        "labelSelector": null,
        "fieldSelector": null,
        "allowLarge": false
    }))
    .expect("a CS-06 request (no includeLabels) still deserializes");
    assert!(!req.include_labels);
}

#[test]
fn watch_pods_request_include_labels_true_is_camel_case() {
    let req: WatchPodsRequest = serde_json::from_value(json!({
        "clusterId": "kind-k8x-test",
        "namespace": null,
        "allNamespaces": true,
        "labelSelector": null,
        "fieldSelector": null,
        "allowLarge": false,
        "includeLabels": true
    }))
    .expect("camelCase includeLabels deserializes");
    assert!(req.include_labels);
}
