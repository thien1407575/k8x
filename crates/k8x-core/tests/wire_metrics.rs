//! CS-17 wire-contract tests — pod usage IPC (`resource_pod_usage`,
//! `resource_pod_usage_list`) + boundary validation
//! (openspec/changes/cs-17-pod-metrics/design.md §Frozen interfaces).
//!
//! Lives in `k8x-core` because `k8x-app` has no test targets (tauri#14580).

use k8x_app_lib::ipc_error::IpcError;
use k8x_app_lib::metrics::{
    MAX_CLUSTER_ID_LEN, PodUsageListRequest, validate_usage_args, validate_usage_list_request,
};
use k8x_kube::metrics::{
    ContainerRole, ContainerUsage, MetricsListState, MetricsSample, Percentages, PodUsage, PodUsageList,
    PodUsageSummary, ResourceAmounts, UnavailableReason, UsageFigures, UsageSource,
};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

const GIB8: u64 = 8 * 1024 * 1024 * 1024;

fn figures() -> UsageFigures {
    UsageFigures {
        usage: ResourceAmounts {
            cpu_millis: Some(125),
            memory_bytes: Some(GIB8),
        },
        requests: ResourceAmounts {
            cpu_millis: Some(250),
            memory_bytes: None,
        },
        limits: ResourceAmounts::default(),
        pct_of_request: Percentages {
            cpu: Some(50),
            memory: None,
        },
        pct_of_limit: Percentages::default(),
    }
}

#[test]
fn pod_usage_wire_shape() {
    assert_specta_type::<PodUsage>();
    let usage = PodUsage {
        namespace: "shop".into(),
        name: "web-1".into(),
        source: UsageSource::MetricsServer,
        sample: MetricsSample::Available {
            timestamp: "2026-11-12T09:59:30Z".into(),
            window_secs: Some(15),
            age_secs: 30,
        },
        containers: vec![ContainerUsage {
            name: "log-shipper".into(),
            role: ContainerRole::Sidecar,
            figures: figures(),
        }],
        total: figures(),
        truncated: false,
    };
    let fig = json!({
        "usage": { "cpuMillis": 125, "memoryBytes": 8_589_934_592_u64 },
        "requests": { "cpuMillis": 250, "memoryBytes": null },
        "limits": { "cpuMillis": null, "memoryBytes": null },
        "pctOfRequest": { "cpu": 50, "memory": null },
        "pctOfLimit": { "cpu": null, "memory": null }
    });
    assert_eq!(
        serde_json::to_value(&usage).expect("ser"),
        json!({
            "namespace": "shop",
            "name": "web-1",
            "source": "metricsServer",
            "sample": { "state": "available", "timestamp": "2026-11-12T09:59:30Z", "windowSecs": 15, "ageSecs": 30 },
            "containers": [ { "name": "log-shipper", "role": "sidecar", "figures": fig } ],
            "total": fig,
            "truncated": false
        })
    );
}

#[test]
fn memory_above_4_gib_is_an_exact_json_number() {
    let v = serde_json::to_value(ResourceAmounts {
        cpu_millis: None,
        memory_bytes: Some(GIB8),
    })
    .expect("ser");
    assert_eq!(v["memoryBytes"].as_u64(), Some(GIB8));
}

#[test]
fn unavailable_sample_and_reason_strings() {
    assert_specta_type::<MetricsSample>();
    let v = serde_json::to_value(MetricsSample::Unavailable {
        reason: UnavailableReason::MetricsApiUnavailable,
        hint: "install metrics-server".into(),
    })
    .expect("ser");
    assert_eq!(
        v,
        json!({ "state": "unavailable", "reason": "metricsApiUnavailable", "hint": "install metrics-server" })
    );
    let names: Vec<String> = [
        UnavailableReason::MetricsApiUnavailable,
        UnavailableReason::Forbidden,
        UnavailableReason::PodTooNew,
        UnavailableReason::PodNotRunning,
        UnavailableReason::NoSample,
        UnavailableReason::Stale,
        UnavailableReason::Timeout,
        UnavailableReason::TooLarge,
        UnavailableReason::InvalidResponse,
        UnavailableReason::Error,
    ]
    .iter()
    .map(|r| {
        serde_json::to_value(r)
            .expect("ser")
            .as_str()
            .unwrap_or_default()
            .to_owned()
    })
    .collect();
    assert_eq!(
        names,
        [
            "metricsApiUnavailable",
            "forbidden",
            "podTooNew",
            "podNotRunning",
            "noSample",
            "stale",
            "timeout",
            "tooLarge",
            "invalidResponse",
            "error"
        ]
    );
    assert_eq!(
        serde_json::to_value(ContainerRole::Main).expect("ser"),
        json!("main")
    );
}

#[test]
fn pod_usage_list_wire_shape() {
    assert_specta_type::<PodUsageList>();
    let list = PodUsageList {
        source: UsageSource::MetricsServer,
        state: MetricsListState::Available,
        items: vec![PodUsageSummary {
            namespace: "shop".into(),
            name: "web-1".into(),
            usage: ResourceAmounts {
                cpu_millis: Some(130),
                memory_bytes: Some(1024),
            },
            sample: MetricsSample::Unavailable {
                reason: UnavailableReason::Stale,
                hint: "h".into(),
            },
        }],
        truncated: true,
    };
    assert_eq!(
        serde_json::to_value(&list).expect("ser"),
        json!({
            "source": "metricsServer",
            "state": { "state": "available" },
            "items": [ {
                "namespace": "shop", "name": "web-1",
                "usage": { "cpuMillis": 130, "memoryBytes": 1024 },
                "sample": { "state": "unavailable", "reason": "stale", "hint": "h" }
            } ],
            "truncated": true
        })
    );
    assert_eq!(
        serde_json::to_value(MetricsListState::Unavailable {
            reason: UnavailableReason::Forbidden,
            hint: "h".into()
        })
        .expect("ser"),
        json!({ "state": "unavailable", "reason": "forbidden", "hint": "h" })
    );
}

#[test]
fn list_request_deserializes_camel_case() {
    assert_specta_type::<PodUsageListRequest>();
    let req: PodUsageListRequest = serde_json::from_value(json!({
        "clusterId": "kind-k8x-test", "namespace": null, "allNamespaces": true, "labelSelector": "app=web"
    }))
    .expect("de");
    assert_eq!(req.cluster_id, "kind-k8x-test");
    assert!(req.all_namespaces);
    assert_eq!(req.namespace, None);
    assert_eq!(req.label_selector.as_deref(), Some("app=web"));
}

fn invalid_message(r: Result<(), IpcError>) -> String {
    match r {
        Err(IpcError::Invalid { message }) => message,
        other => panic!("expected Invalid, got {other:?}"),
    }
}

#[test]
fn validate_usage_args_accepts_valid_names() {
    assert_eq!(MAX_CLUSTER_ID_LEN, 253);
    assert!(validate_usage_args("kind-k8x-test", "shop", "web-1").is_ok());
    assert!(
        validate_usage_args(
            "arn:aws:eks:eu-west-1:1:cluster/prod",
            "kube-system",
            "coredns-7c65d6cfc9-abcde"
        )
        .is_ok()
    );
    assert!(validate_usage_args("c", "a", "db-0.replica").is_ok());
}

#[test]
fn validate_usage_args_names_the_field_in_order() {
    let m = invalid_message(validate_usage_args("  ", "shop", "web-1"));
    assert!(m.contains("clusterId"), "{m}");
    let m = invalid_message(validate_usage_args(
        &"c".repeat(MAX_CLUSTER_ID_LEN + 1),
        "shop",
        "web-1",
    ));
    assert!(m.contains("clusterId"), "{m}");
    // clusterId checked before namespace.
    let m = invalid_message(validate_usage_args("", "*", "web-1"));
    assert!(m.contains("clusterId"), "{m}");
    for ns in ["", "*", "Shop", "a/b", &"n".repeat(64)] {
        let m = invalid_message(validate_usage_args("c", ns, "web-1"));
        assert!(m.contains("namespace"), "{ns:?}: {m}");
    }
    for pod in ["", "web..1", "web?x=1", "Web-1", &"p".repeat(254)] {
        let m = invalid_message(validate_usage_args("c", "shop", pod));
        assert!(m.contains("pod"), "{pod:?}: {m}");
    }
}

#[test]
fn validate_never_echoes_long_input() {
    let long = format!("{}\u{1b}[31m{}", "x".repeat(100), "y".repeat(100));
    let m = invalid_message(validate_usage_args("c", "shop", &long));
    assert!(!m.contains('\u{1b}'), "control chars escaped: {m:?}");
    assert!(!m.contains(&"y".repeat(10)), "echo capped at 64 chars: {m}");
}

fn list_req(ns: Option<&str>, all: bool, sel: Option<&str>) -> PodUsageListRequest {
    PodUsageListRequest {
        cluster_id: "c".into(),
        namespace: ns.map(str::to_owned),
        all_namespaces: all,
        label_selector: sel.map(str::to_owned),
    }
}

#[test]
fn validate_usage_list_request_rules() {
    assert!(validate_usage_list_request(&list_req(Some("shop"), false, None)).is_ok());
    assert!(
        validate_usage_list_request(&list_req(None, false, None)).is_ok(),
        "default namespace"
    );
    assert!(validate_usage_list_request(&list_req(None, true, Some("app=web,tier!=db"))).is_ok());

    let mut blank = list_req(None, true, None);
    blank.cluster_id = " ".into();
    assert!(invalid_message(validate_usage_list_request(&blank)).contains("clusterId"));
    let m = invalid_message(validate_usage_list_request(&list_req(Some("shop"), true, None)));
    assert!(m.contains("allNamespaces"), "{m}");
    let m = invalid_message(validate_usage_list_request(&list_req(Some("*"), false, None)));
    assert!(m.contains("namespace"), "{m}");
    for sel in [" ", "app=web\u{0}", &"a".repeat(4097)] {
        let m = invalid_message(validate_usage_list_request(&list_req(
            Some("shop"),
            false,
            Some(sel),
        )));
        assert!(m.contains("labelSelector"), "{sel:?}: {m}");
    }
}
