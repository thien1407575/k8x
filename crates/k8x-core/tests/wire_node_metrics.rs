//! CS-29a wire-contract tests — `resource_node_usage_list` boundary + DTO
//! shape (openspec/changes/cs-29-metrics/design.md §29a). Lives in `k8x-core`
//! because `k8x-app` has no test targets (tauri#14580).

use k8x_app_lib::ipc_error::IpcError;
use k8x_app_lib::metrics::{MAX_CLUSTER_ID_LEN, validate_node_usage_args};
use k8x_kube::metrics::{MetricsListState, MetricsSample, Percentages, ResourceAmounts, UsageSource};
use k8x_kube::node_metrics::{NodeUsageList, NodeUsageSummary};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

fn invalid_message(r: Result<(), IpcError>) -> String {
    match r {
        Err(IpcError::Invalid { message }) => message,
        other => panic!("expected IpcError::Invalid, got {other:?}"),
    }
}

#[test]
fn node_usage_list_wire_shape() {
    assert_specta_type::<NodeUsageList>();
    assert_specta_type::<NodeUsageSummary>();
    let list = NodeUsageList {
        source: UsageSource::MetricsServer,
        state: MetricsListState::Available,
        items: vec![NodeUsageSummary {
            name: "n1".into(),
            usage: ResourceAmounts {
                cpu_millis: Some(500),
                memory_bytes: None,
            },
            allocatable: ResourceAmounts {
                cpu_millis: Some(2000),
                memory_bytes: Some(4_294_967_296),
            },
            pct_of_allocatable: Percentages {
                cpu: Some(25),
                memory: None,
            },
            sample: MetricsSample::Available {
                timestamp: "2026-11-19T09:59:50Z".into(),
                window_secs: Some(20),
                age_secs: 10,
            },
        }],
        truncated: false,
    };
    let v = serde_json::to_value(&list).expect("json");
    assert_eq!(
        v,
        json!({
            "source": "metricsServer",
            "state": { "state": "available" },
            "items": [{
                "name": "n1",
                "usage": { "cpuMillis": 500, "memoryBytes": null },
                "allocatable": { "cpuMillis": 2000, "memoryBytes": 4_294_967_296_u64 },
                "pctOfAllocatable": { "cpu": 25, "memory": null },
                "sample": { "state": "available", "timestamp": "2026-11-19T09:59:50Z",
                            "windowSecs": 20, "ageSecs": 10 }
            }],
            "truncated": false
        })
    );
}

#[test]
fn validate_node_usage_args_accepts_opaque_cluster_ids() {
    assert!(validate_node_usage_args("kind-k8x-test").is_ok());
    assert!(validate_node_usage_args("arn:aws:eks:eu-west-1:1:cluster/prod").is_ok());
    assert!(validate_node_usage_args(&"c".repeat(MAX_CLUSTER_ID_LEN)).is_ok());
}

#[test]
fn validate_node_usage_args_rejects_blank_and_oversized_cluster_id() {
    for id in ["", "   ", "\t"] {
        let m = invalid_message(validate_node_usage_args(id));
        assert!(m.contains("clusterId"), "{id:?}: {m}");
    }
    let m = invalid_message(validate_node_usage_args(&"c".repeat(MAX_CLUSTER_ID_LEN + 1)));
    assert!(m.contains("clusterId"), "{m}");
    // The echo is bounded (<= 64 chars of input) and escaped.
    assert!(m.len() < 400, "{m}");
}
