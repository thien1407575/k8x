//! CS-32 32-2 wire-contract tests — `resource_pod_history` boundary + DTO
//! shapes (openspec/changes/cs-32-metrics/design.md §2). Lives in `k8x-core`
//! because `k8x-app` has no test targets (tauri#14580).

use k8x_app_lib::ipc_error::IpcError;
use k8x_app_lib::metrics::{
    MAX_CLUSTER_ID_LEN, PodHistoryRequest, dedupe_pods, validate_pod_history_request,
};
use k8x_kube::prometheus::{
    PromCandidate, PromDiscovery, PromDiscoveryState, PromUnavailableReason, parse_target, prom_hint,
};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

fn request(cluster: &str, target: &str, ns: &str, pods: &[&str]) -> PodHistoryRequest {
    serde_json::from_value(json!({
        "clusterId": cluster,
        "target": target,
        "request": {
            "selector": { "namespace": ns, "pods": pods },
            "metric": "cpuUsage",
            "window": "1h"
        }
    }))
    .expect("request json")
}

fn ok_request() -> PodHistoryRequest {
    request(
        "kind-k8x-test",
        "monitoring/prometheus-operated:9090",
        "checkout",
        &["api-0"],
    )
}

fn invalid_message(r: Result<(), IpcError>) -> String {
    match r {
        Err(IpcError::Invalid { message }) => message,
        other => panic!("expected IpcError::Invalid, got {other:?}"),
    }
}

#[test]
fn accepts_a_valid_request_and_a_set_of_pods() {
    assert!(validate_pod_history_request(&ok_request()).is_ok());
    let many = request("c", "m/prom:web", "ns", &["a-1", "a-2.x", "b"]);
    assert!(validate_pod_history_request(&many).is_ok());
    let id = "c".repeat(MAX_CLUSTER_ID_LEN);
    assert!(validate_pod_history_request(&request(&id, "m/prom:9090", "ns", &["p"])).is_ok());
}

#[test]
fn cluster_id_is_checked_first_and_named() {
    // Everything else is invalid too: the first error must be clusterId.
    for id in ["", "   "] {
        let m = invalid_message(validate_pod_history_request(&request(id, "bad", "BAD", &[])));
        assert!(m.contains("clusterId"), "{id:?}: {m}");
    }
    let long = "c".repeat(MAX_CLUSTER_ID_LEN + 1);
    let m = invalid_message(validate_pod_history_request(&request(&long, "bad", "BAD", &[])));
    assert!(m.contains("clusterId"), "{m}");
    assert!(m.len() < 400, "echo must be bounded: {m}");
}

#[test]
fn target_comes_second_is_named_and_never_echoed() {
    let hostile = "http://evil.example/../x?y=ZZ-TARGET-MARKER";
    for target in [
        hostile,
        "",
        "ns/svc",
        "ns/svc:0",
        "ns/svc:09090",
        "NS/svc:9090",
        "a/b/c:1",
    ] {
        let m = invalid_message(validate_pod_history_request(&request("c", target, "BAD", &[])));
        assert!(m.contains("target"), "{target:?}: {m}");
        assert!(
            !m.contains("ZZ-TARGET-MARKER"),
            "target must never be echoed: {m}"
        );
    }
}

#[test]
fn namespace_comes_third_is_named_and_echo_is_bounded_and_escaped() {
    let long_hostile = format!("\"}}{}", "x".repeat(500));
    let m = invalid_message(validate_pod_history_request(&request(
        "c",
        "m/prom:9090",
        &long_hostile,
        &[],
    )));
    assert!(m.contains("namespace"), "{m}");
    assert!(m.len() < 400, "echo must be bounded: {m}");
    // Escaped: the quote arrives as backslash + quote, never bare.
    assert!(m.contains("\\\"}"), "echo must be escaped: {m}");
    for ns in ["", "*", "NS", "a/b", "-a", "a_b"] {
        let m = invalid_message(validate_pod_history_request(&request(
            "c",
            "m/prom:9090",
            ns,
            &["p"],
        )));
        assert!(m.contains("namespace"), "{ns:?}: {m}");
    }
}

#[test]
fn pods_come_last_and_are_named() {
    let m = invalid_message(validate_pod_history_request(&request(
        "c",
        "m/prom:9090",
        "ns",
        &[],
    )));
    assert!(m.contains("pods"), "{m}");
    let many: Vec<String> = (0..33).map(|i| format!("p-{i}")).collect();
    let refs: Vec<&str> = many.iter().map(String::as_str).collect();
    let m = invalid_message(validate_pod_history_request(&request(
        "c",
        "m/prom:9090",
        "ns",
        &refs,
    )));
    assert!(m.contains("pods"), "{m}");
    for pod in ["", "Pod", "a..b", "a|b", "a\"b", "p}{", "a b", "a\nb"] {
        let m = invalid_message(validate_pod_history_request(&request(
            "c",
            "m/prom:9090",
            "ns",
            &["ok", pod],
        )));
        assert!(m.contains("pod"), "{pod:?}: {m}");
        assert!(m.len() < 600, "echo must be bounded: {m}");
    }
    // Validation order: a bad namespace wins over a bad pod.
    let m = invalid_message(validate_pod_history_request(&request(
        "c",
        "m/prom:9090",
        "BAD",
        &["Pod"],
    )));
    assert!(m.contains("namespace"), "{m}");
}

#[test]
fn duplicate_pod_names_are_collapsed_before_the_count_cap() {
    // g2-review N2: 33 copies of one pod are ONE pod, not "too many".
    let same: Vec<&str> = vec!["api-0"; 33];
    assert!(validate_pod_history_request(&request("c", "m/prom:9090", "ns", &same)).is_ok());
    let deduped = dedupe_pods(&["a".into(), "b".into(), "a".into(), "c".into(), "b".into()]);
    assert_eq!(deduped, vec!["a".to_owned(), "b".to_owned(), "c".to_owned()]);
}

#[test]
fn request_json_shape_is_camel_case_and_rejects_unknown_enums() {
    assert_specta_type::<PodHistoryRequest>();
    let bad = serde_json::from_value::<PodHistoryRequest>(json!({
        "clusterId": "c", "target": "m/p:1",
        "request": { "selector": { "namespace": "n", "pods": ["p"] }, "metric": "bogus", "window": "1h" }
    }));
    assert!(bad.is_err());
    let bad = serde_json::from_value::<PodHistoryRequest>(json!({
        "clusterId": "c", "target": "m/p:1",
        "request": { "selector": { "namespace": "n", "pods": ["p"] }, "metric": "cpuUsage", "window": "7d" }
    }));
    assert!(bad.is_err());
}

#[test]
fn discovery_wire_shape() {
    assert_specta_type::<PromDiscovery>();
    assert_specta_type::<PromCandidate>();
    assert_specta_type::<PromDiscoveryState>();
    let d = PromDiscovery {
        state: PromDiscoveryState::Available,
        candidates: vec![PromCandidate {
            target: parse_target("monitoring/prometheus-operated:9090").expect("target"),
        }],
        truncated: false,
    };
    assert_eq!(
        serde_json::to_value(&d).expect("json"),
        json!({
            "state": { "state": "available" },
            "candidates": [{ "target": {
                "namespace": "monitoring", "service": "prometheus-operated", "port": "9090" } }],
            "truncated": false
        })
    );
    let u = PromDiscovery {
        state: PromDiscoveryState::Unavailable {
            reason: PromUnavailableReason::Forbidden,
            hint: prom_hint(PromUnavailableReason::Forbidden).to_owned(),
        },
        candidates: vec![],
        truncated: false,
    };
    let v = serde_json::to_value(&u).expect("json");
    assert_eq!(v["state"]["state"], "unavailable");
    assert_eq!(v["state"]["reason"], "forbidden");
    assert!(v["state"]["hint"].as_str().is_some_and(|h| h.len() >= 20));
}
