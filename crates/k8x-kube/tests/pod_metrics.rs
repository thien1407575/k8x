//! CS-17 acceptance tests — pod resource usage via metrics-server
//! (openspec/changes/cs-17-pod-metrics/design.md §Frozen interfaces; module
//! contract in `crates/k8x-kube/src/metrics.rs`).
//!
//! No cluster needed: pure functions + a loopback path-routing fake API server
//! on `std::net` (no new deps). `e2e_*` tests are gated by `K8X_E2E=1`
//! (`just it "-E 'binary(pod_metrics)'"`).

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::metrics::{
    ContainerRole, ContainerUsage, MAX_POD_METRICS_BYTES, MAX_POD_METRICS_ITEMS, MAX_POD_METRICS_LIST_BYTES,
    MAX_QUANTITY_LEN, MAX_USAGE_CONTAINERS, METRICS_API_PATH, METRICS_GROUP, MetricsListState, MetricsSample,
    NEW_POD_GRACE_SECS, Percentages, PodMetrics, ResourceAmounts, STALE_AFTER_SECS, USAGE_TIMEOUT,
    UnavailableReason, UsageFigures, UsageSource, classify_metrics_error, fetch_pod_metrics,
    parse_cpu_millis, parse_memory_bytes, parse_window_secs, percent_of, pod_usage, pod_usage_list,
    pod_usage_of, unavailable_hint, usage_summary_of,
};
use serde_json::{Value, json};

const BOUND: Duration = Duration::from_secs(10);
const MARKER: &str = "SECRET-BODY-MARKER-CS17";
const MI: u64 = 1024 * 1024;

fn now() -> Timestamp {
    "2026-11-12T10:00:00Z".parse().expect("valid ts")
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

fn resources(
    req_cpu: Option<&str>,
    req_mem: Option<&str>,
    lim_cpu: Option<&str>,
    lim_mem: Option<&str>,
) -> Value {
    let mut requests = serde_json::Map::new();
    let mut limits = serde_json::Map::new();
    if let Some(v) = req_cpu {
        requests.insert("cpu".into(), json!(v));
    }
    if let Some(v) = req_mem {
        requests.insert("memory".into(), json!(v));
    }
    if let Some(v) = lim_cpu {
        limits.insert("cpu".into(), json!(v));
    }
    if let Some(v) = lim_mem {
        limits.insert("memory".into(), json!(v));
    }
    json!({ "requests": requests, "limits": limits })
}

/// The reference pod: 2 main containers, 1 plain init, 1 native sidecar, 1 ephemeral.
fn web_pod_json(phase: &str, start: &str) -> Value {
    json!({
        "apiVersion": "v1",
        "kind": "Pod",
        "metadata": { "name": "web-1", "namespace": "shop", "creationTimestamp": start },
        "spec": {
            "containers": [
                { "name": "app", "image": "app:1", "resources": resources(Some("250m"), Some("256Mi"), Some("500m"), Some("512Mi")) },
                { "name": "proxy", "image": "proxy:1", "resources": resources(Some("100m"), Some("64Mi"), None, Some("128Mi")) }
            ],
            "initContainers": [
                { "name": "migrate", "image": "migrate:1", "resources": resources(Some("1"), Some("1Gi"), None, None) },
                { "name": "log-shipper", "image": "ship:1", "restartPolicy": "Always",
                  "resources": resources(Some("50m"), Some("32Mi"), Some("100m"), Some("64Mi")) }
            ],
            "ephemeralContainers": [ { "name": "debugger", "image": "busybox" } ]
        },
        "status": { "phase": phase, "startTime": start }
    })
}

fn web_pod() -> Pod {
    serde_json::from_value(web_pod_json("Running", "2026-11-12T09:00:00Z")).expect("pod fixture")
}

fn pod_from(v: Value) -> Pod {
    serde_json::from_value(v).expect("pod fixture")
}

fn web_metrics_json(timestamp: &str) -> Value {
    json!({
        "kind": "PodMetrics",
        "apiVersion": "metrics.k8s.io/v1beta1",
        "metadata": { "name": "web-1", "namespace": "shop" },
        "timestamp": timestamp,
        "window": "15.003s",
        "containers": [
            { "name": "app", "usage": { "cpu": "125000000n", "memory": "128Mi" } },
            { "name": "proxy", "usage": { "cpu": "10000000n", "memory": "32Mi" } },
            { "name": "log-shipper", "usage": { "cpu": "5000000n", "memory": "16Mi" } },
            { "name": "migrate", "usage": { "cpu": "1", "memory": "1Gi" } },
            { "name": "ghost", "usage": { "cpu": "1", "memory": "1Gi" } }
        ]
    })
}

fn metrics_from(v: Value) -> PodMetrics {
    serde_json::from_value(v).expect("metrics fixture")
}

fn amounts(cpu: Option<u64>, mem: Option<u64>) -> ResourceAmounts {
    ResourceAmounts {
        cpu_millis: cpu,
        memory_bytes: mem,
    }
}

fn pct(cpu: Option<u32>, mem: Option<u32>) -> Percentages {
    Percentages { cpu, memory: mem }
}

fn api_error(body: Value) -> kube::Error {
    kube::Error::Api(Box::new(serde_json::from_value(body).expect("status fixture")))
}

fn unavailable_reason(sample: &MetricsSample) -> Option<UnavailableReason> {
    match sample {
        MetricsSample::Unavailable { reason, .. } => Some(*reason),
        MetricsSample::Available { .. } => None,
    }
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

#[test]
fn frozen_constants() {
    assert_eq!(METRICS_API_PATH, "/apis/metrics.k8s.io/v1beta1");
    assert_eq!(METRICS_GROUP, "metrics.k8s.io");
    assert_eq!(USAGE_TIMEOUT, Duration::from_secs(10));
    assert_eq!(MAX_POD_METRICS_BYTES, 256 * 1024);
    assert_eq!(MAX_POD_METRICS_LIST_BYTES, 8 * 1024 * 1024);
    assert_eq!(MAX_POD_METRICS_ITEMS, 2000);
    assert_eq!(MAX_USAGE_CONTAINERS, 64);
    assert_eq!(MAX_QUANTITY_LEN, 64);
    assert_eq!(STALE_AFTER_SECS, 300);
    assert_eq!(NEW_POD_GRACE_SECS, 90);
}

// ---------------------------------------------------------------------------
// Quantities (pure)
// ---------------------------------------------------------------------------

#[test]
fn cpu_quantities_parse_to_millicores_rounding_up() {
    let cases: &[(&str, u64)] = &[
        ("250m", 250),
        ("1", 1000),
        ("1.5", 1500),
        ("0.1", 100),
        ("0", 0),
        ("0m", 0),
        ("+1", 1000),
        ("123456789n", 124),
        ("1500000n", 2),
        ("1u", 1),
        ("0.0001", 1),
        ("2k", 2_000_000),
        ("1e3", 1_000_000),
        ("5e-3", 5),
        ("1E2", 100_000),
        ("1Ki", 1_024_000),
    ];
    for (q, want) in cases {
        assert_eq!(parse_cpu_millis(q), Some(*want), "cpu quantity {q:?}");
    }
}

#[test]
fn memory_quantities_parse_to_bytes_rounding_up() {
    let cases: &[(&str, u64)] = &[
        ("128Mi", 128 * MI),
        ("1Gi", 1024 * MI),
        ("1Ti", 1_099_511_627_776),
        ("1.5Ki", 1536),
        ("12345Ki", 12_641_280),
        ("0.5", 1),
        ("100m", 1),
        ("1k", 1000),
        ("1M", 1_000_000),
        ("1e3", 1000),
        ("1e-30", 1),
        ("15Ei", 17_293_822_569_102_704_640),
        ("0", 0),
    ];
    for (q, want) in cases {
        assert_eq!(parse_memory_bytes(q), Some(*want), "memory quantity {q:?}");
    }
}

#[test]
fn invalid_or_overflowing_quantities_are_none() {
    let too_long = "1".repeat(MAX_QUANTITY_LEN + 1);
    let invalid = [
        "",
        "-1",
        "-0.5",
        " 1",
        "1 ",
        "abc",
        "1.2.3",
        "1mm",
        "1Kii",
        "Mi",
        "1x",
        "1e",
        "1ki",
        "--1",
        "1/2",
        too_long.as_str(),
    ];
    for q in invalid {
        assert_eq!(parse_cpu_millis(q), None, "cpu {q:?} must be rejected");
        assert_eq!(parse_memory_bytes(q), None, "memory {q:?} must be rejected");
    }
    // Overflow of u64 after scaling → None (never wraps, never saturates silently).
    assert_eq!(parse_cpu_millis("18446744073709552"), None);
    assert_eq!(parse_cpu_millis("1E"), None);
    assert_eq!(parse_memory_bytes("16Ei"), None);
    assert_eq!(parse_memory_bytes("99999999999999999999"), None);
    // Huge exponents end quickly without allocating per exponent unit.
    let start = Instant::now();
    assert_eq!(parse_memory_bytes("1e999999999"), None);
    assert_eq!(parse_cpu_millis("1e999999999"), None);
    assert!(
        start.elapsed() < Duration::from_secs(1),
        "exponent handling must be O(len)"
    );
}

#[test]
fn percent_of_rounds_half_up_and_needs_a_positive_reference() {
    assert_eq!(percent_of(Some(50), Some(200)), Some(25));
    assert_eq!(percent_of(Some(1), Some(3)), Some(33));
    assert_eq!(percent_of(Some(2), Some(3)), Some(67));
    assert_eq!(percent_of(Some(1), Some(200)), Some(1));
    assert_eq!(percent_of(Some(1), Some(201)), Some(0));
    assert_eq!(percent_of(Some(0), Some(100)), Some(0));
    assert_eq!(percent_of(Some(300), Some(100)), Some(300));
    assert_eq!(
        percent_of(Some(5), Some(0)),
        None,
        "no division by a zero request"
    );
    assert_eq!(percent_of(None, Some(100)), None);
    assert_eq!(percent_of(Some(5), None), None);
}

#[test]
fn percent_of_saturates_instead_of_overflowing() {
    assert_eq!(percent_of(Some(u64::MAX), Some(1)), Some(u32::MAX));
    assert_eq!(percent_of(Some(u64::MAX), Some(u64::MAX)), Some(100));
}

#[test]
fn window_parses_go_durations_to_whole_seconds() {
    let ok: &[(&str, u32)] = &[
        ("30s", 30),
        ("15.003s", 15),
        ("1m0s", 60),
        ("1m30.5s", 91),
        ("1h", 3600),
        ("500ms", 1),
        ("400ms", 0),
    ];
    for (w, want) in ok {
        assert_eq!(parse_window_secs(w), Some(*want), "window {w:?}");
    }
    for w in ["", "-5s", "abc", "5", "5d", "s", "99999999h"] {
        assert_eq!(parse_window_secs(w), None, "window {w:?} must be rejected");
    }
}

// ---------------------------------------------------------------------------
// Error classification + hints (pure)
// ---------------------------------------------------------------------------

#[test]
fn metrics_errors_are_classified_on_the_raw_http_status() {
    let forbidden = api_error(json!({ "code": 403, "reason": "Forbidden", "message": MARKER }));
    assert_eq!(classify_metrics_error(&forbidden), UnavailableReason::Forbidden);
    let unauthorized = api_error(json!({ "code": 401, "reason": "Unauthorized" }));
    assert_eq!(
        classify_metrics_error(&unauthorized),
        UnavailableReason::Forbidden
    );

    // metrics-server's own NotFound: `podmetrics.metrics.k8s.io "web-1" not found`.
    let no_sample = api_error(json!({
        "code": 404, "reason": "NotFound", "message": MARKER,
        "details": { "name": "web-1", "group": "metrics.k8s.io", "kind": "pods" }
    }));
    assert_eq!(classify_metrics_error(&no_sample), UnavailableReason::NoSample);

    // API group not served: generic JSON NotFound without metrics details …
    let generic_404 = api_error(json!({ "code": 404, "reason": "NotFound", "details": {} }));
    assert_eq!(
        classify_metrics_error(&generic_404),
        UnavailableReason::MetricsApiUnavailable
    );
    // … or kube's reconstruction of a plain-text `404 page not found` body.
    let plain_404 = api_error(
        json!({ "code": 404, "reason": "Failed to parse error data", "message": "404 page not found" }),
    );
    assert_eq!(
        classify_metrics_error(&plain_404),
        UnavailableReason::MetricsApiUnavailable
    );
    // Core-group NotFound is not metrics-server's.
    let core_404 = api_error(
        json!({ "code": 404, "reason": "NotFound", "details": { "name": "x", "group": "", "kind": "pods" } }),
    );
    assert_eq!(
        classify_metrics_error(&core_404),
        UnavailableReason::MetricsApiUnavailable
    );

    let not_ready = api_error(json!({ "code": 503, "reason": "ServiceUnavailable" }));
    assert_eq!(
        classify_metrics_error(&not_ready),
        UnavailableReason::MetricsApiUnavailable
    );
    let server_error = api_error(json!({ "code": 500, "reason": "InternalError" }));
    assert_eq!(classify_metrics_error(&server_error), UnavailableReason::Error);
    let throttled = api_error(json!({ "code": 429, "reason": "TooManyRequests" }));
    assert_eq!(classify_metrics_error(&throttled), UnavailableReason::Error);
}

const ALL_REASONS: [UnavailableReason; 10] = [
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
];

#[test]
fn every_reason_has_a_static_actionable_hint() {
    for reason in ALL_REASONS {
        let hint = unavailable_hint(reason);
        assert!(
            hint.len() >= 10,
            "{reason:?}: hint must be actionable, got {hint:?}"
        );
    }
    let forbidden = unavailable_hint(UnavailableReason::Forbidden);
    assert!(forbidden.contains("metrics.k8s.io"), "{forbidden}");
    assert!(forbidden.contains("RBAC"), "{forbidden}");
    let missing = unavailable_hint(UnavailableReason::MetricsApiUnavailable);
    assert!(missing.contains("metrics-server"), "{missing}");
}

// ---------------------------------------------------------------------------
// Join spec + sample (pure)
// ---------------------------------------------------------------------------

#[test]
fn pod_usage_joins_spec_and_sample_per_container_and_total() {
    let pod = web_pod();
    let metrics = metrics_from(web_metrics_json("2026-11-12T09:59:30Z"));
    let usage = pod_usage_of(&pod, Ok(&metrics), now());

    assert_eq!(usage.namespace, "shop");
    assert_eq!(usage.name, "web-1");
    assert_eq!(usage.source, UsageSource::MetricsServer);
    assert!(!usage.truncated);
    assert_eq!(
        usage.sample,
        MetricsSample::Available {
            timestamp: "2026-11-12T09:59:30Z".to_owned(),
            window_secs: Some(15),
            age_secs: 30,
        }
    );

    let expected = vec![
        ContainerUsage {
            name: "app".into(),
            role: ContainerRole::Main,
            figures: UsageFigures {
                usage: amounts(Some(125), Some(128 * MI)),
                requests: amounts(Some(250), Some(256 * MI)),
                limits: amounts(Some(500), Some(512 * MI)),
                pct_of_request: pct(Some(50), Some(50)),
                pct_of_limit: pct(Some(25), Some(25)),
            },
        },
        ContainerUsage {
            name: "proxy".into(),
            role: ContainerRole::Main,
            figures: UsageFigures {
                usage: amounts(Some(10), Some(32 * MI)),
                requests: amounts(Some(100), Some(64 * MI)),
                limits: amounts(None, Some(128 * MI)),
                pct_of_request: pct(Some(10), Some(50)),
                pct_of_limit: pct(None, Some(25)),
            },
        },
        ContainerUsage {
            name: "log-shipper".into(),
            role: ContainerRole::Sidecar,
            figures: UsageFigures {
                usage: amounts(Some(5), Some(16 * MI)),
                requests: amounts(Some(50), Some(32 * MI)),
                limits: amounts(Some(100), Some(64 * MI)),
                pct_of_request: pct(Some(10), Some(50)),
                pct_of_limit: pct(Some(5), Some(25)),
            },
        },
    ];
    assert_eq!(
        usage.containers, expected,
        "main (spec order) → native sidecar; init/ephemeral/unknown excluded"
    );

    // Totals: plain init `migrate` and unknown `ghost` from the sample are NOT counted.
    assert_eq!(
        usage.total,
        UsageFigures {
            usage: amounts(Some(140), Some(176 * MI)),
            requests: amounts(Some(400), Some(352 * MI)),
            // `proxy` has no CPU limit → the pod has no CPU limit.
            limits: amounts(None, Some(704 * MI)),
            pct_of_request: pct(Some(35), Some(50)),
            pct_of_limit: pct(None, Some(25)),
        }
    );
}

#[test]
fn missing_request_counts_zero_but_missing_limit_makes_the_pod_unbounded() {
    let pod = pod_from(json!({
        "metadata": { "name": "mixed", "namespace": "shop" },
        "spec": { "containers": [
            { "name": "a", "resources": resources(Some("200m"), Some("100Mi"), Some("400m"), Some("200Mi")) },
            { "name": "b" }
        ] },
        "status": { "phase": "Running", "startTime": "2026-11-12T09:00:00Z" }
    }));
    let metrics = metrics_from(json!({
        "metadata": { "name": "mixed", "namespace": "shop" },
        "timestamp": "2026-11-12T09:59:50Z", "window": "30s",
        "containers": [
            { "name": "a", "usage": { "cpu": "100m", "memory": "50Mi" } },
            { "name": "b", "usage": { "cpu": "300m", "memory": "10Mi" } }
        ]
    }));
    let usage = pod_usage_of(&pod, Ok(&metrics), now());
    let b = usage.containers.iter().find(|c| c.name == "b").expect("row b");
    assert_eq!(b.figures.requests, amounts(None, None));
    assert_eq!(b.figures.limits, amounts(None, None));
    assert_eq!(
        b.figures.pct_of_request,
        pct(None, None),
        "no request → no % (UI: \"no request\")"
    );
    assert_eq!(b.figures.pct_of_limit, pct(None, None));
    assert_eq!(usage.total.usage, amounts(Some(400), Some(60 * MI)));
    assert_eq!(usage.total.requests, amounts(Some(200), Some(100 * MI)));
    assert_eq!(usage.total.limits, amounts(None, None));
    assert_eq!(usage.total.pct_of_request, pct(Some(200), Some(60)));
    assert_eq!(usage.total.pct_of_limit, pct(None, None));
}

#[test]
fn unavailable_sample_keeps_spec_numbers_and_never_reports_zero_usage() {
    let pod = web_pod();
    let usage = pod_usage_of(&pod, Err(UnavailableReason::Forbidden), now());
    match &usage.sample {
        MetricsSample::Unavailable { reason, hint } => {
            assert_eq!(*reason, UnavailableReason::Forbidden);
            assert_eq!(hint, unavailable_hint(UnavailableReason::Forbidden));
        }
        other => panic!("expected unavailable, got {other:?}"),
    }
    assert_eq!(usage.containers.len(), 3);
    for row in &usage.containers {
        assert_eq!(
            row.figures.usage,
            amounts(None, None),
            "{}: usage must be unknown, not 0",
            row.name
        );
        assert_eq!(row.figures.pct_of_request, pct(None, None));
        assert_eq!(row.figures.pct_of_limit, pct(None, None));
    }
    assert_eq!(
        usage.containers[0].figures.requests,
        amounts(Some(250), Some(256 * MI))
    );
    assert_eq!(usage.total.usage, amounts(None, None));
    assert_eq!(usage.total.requests, amounts(Some(400), Some(352 * MI)));
}

#[test]
fn no_sample_is_refined_from_the_pod_phase_and_age() {
    // Started 60 s ago (< 90 s grace) → too new.
    let young = pod_from(web_pod_json("Running", "2026-11-12T09:59:00Z"));
    let u = pod_usage_of(&young, Err(UnavailableReason::NoSample), now());
    assert_eq!(unavailable_reason(&u.sample), Some(UnavailableReason::PodTooNew));

    // Not running → not running (regardless of age).
    let pending = pod_from(web_pod_json("Pending", "2026-11-12T09:00:00Z"));
    let u = pod_usage_of(&pending, Err(UnavailableReason::NoSample), now());
    assert_eq!(
        unavailable_reason(&u.sample),
        Some(UnavailableReason::PodNotRunning)
    );

    // Running for an hour without a sample → no sample.
    let old = web_pod();
    let u = pod_usage_of(&old, Err(UnavailableReason::NoSample), now());
    assert_eq!(unavailable_reason(&u.sample), Some(UnavailableReason::NoSample));

    // No startTime → creationTimestamp is the fallback.
    let mut v = web_pod_json("Running", "2026-11-12T09:59:30Z");
    v["status"].as_object_mut().expect("status").remove("startTime");
    let u = pod_usage_of(&pod_from(v), Err(UnavailableReason::NoSample), now());
    assert_eq!(unavailable_reason(&u.sample), Some(UnavailableReason::PodTooNew));
}

#[test]
fn stale_and_future_samples() {
    let pod = web_pod();
    // 360 s old > 300 s → stale, no usage.
    let stale = metrics_from(web_metrics_json("2026-11-12T09:54:00Z"));
    let u = pod_usage_of(&pod, Ok(&stale), now());
    assert_eq!(unavailable_reason(&u.sample), Some(UnavailableReason::Stale));
    assert_eq!(u.total.usage, amounts(None, None));
    assert!(
        u.containers
            .iter()
            .all(|c| c.figures.usage == amounts(None, None))
    );

    // Exactly 300 s old → still available.
    let edge = metrics_from(web_metrics_json("2026-11-12T09:55:00Z"));
    let u = pod_usage_of(&pod, Ok(&edge), now());
    assert!(
        matches!(u.sample, MetricsSample::Available { age_secs: 300, .. }),
        "{:?}",
        u.sample
    );

    // Clock skew: a sample from the future has age 0.
    let future = metrics_from(web_metrics_json("2026-11-12T10:00:05Z"));
    let u = pod_usage_of(&pod, Ok(&future), now());
    assert!(
        matches!(u.sample, MetricsSample::Available { age_secs: 0, .. }),
        "{:?}",
        u.sample
    );
}

#[test]
fn invalid_samples_are_invalid_response() {
    let pod = web_pod();
    let mut bad_ts = web_metrics_json("yesterday");
    let u = pod_usage_of(&pod, Ok(&metrics_from(bad_ts.clone())), now());
    assert_eq!(
        unavailable_reason(&u.sample),
        Some(UnavailableReason::InvalidResponse)
    );

    bad_ts.as_object_mut().expect("obj").remove("timestamp");
    let u = pod_usage_of(&pod, Ok(&metrics_from(bad_ts)), now());
    assert_eq!(
        unavailable_reason(&u.sample),
        Some(UnavailableReason::InvalidResponse)
    );

    let mut other_pod = web_metrics_json("2026-11-12T09:59:30Z");
    other_pod["metadata"]["name"] = json!("db-0");
    let u = pod_usage_of(&pod, Ok(&metrics_from(other_pod)), now());
    assert_eq!(
        unavailable_reason(&u.sample),
        Some(UnavailableReason::InvalidResponse),
        "a sample for another pod is never shown"
    );
    assert_eq!(u.total.usage, amounts(None, None));

    // Unparsable usage quantity → that figure is unknown, the rest stays.
    let mut bad_q = web_metrics_json("2026-11-12T09:59:30Z");
    bad_q["containers"][0]["usage"]["cpu"] = json!("lots");
    let u = pod_usage_of(&pod, Ok(&metrics_from(bad_q)), now());
    assert!(matches!(u.sample, MetricsSample::Available { .. }));
    assert_eq!(u.containers[0].figures.usage, amounts(None, Some(128 * MI)));
    assert_eq!(u.containers[0].figures.pct_of_request, pct(None, Some(50)));
}

#[test]
fn container_rows_are_filtered_and_capped() {
    let mut containers: Vec<Value> = (0..70).map(|i| json!({ "name": format!("c{i}") })).collect();
    containers.insert(0, json!({ "name": "Bad_Name" }));
    let pod = pod_from(json!({
        "metadata": { "name": "wide", "namespace": "shop" },
        "spec": { "containers": containers },
        "status": { "phase": "Running", "startTime": "2026-11-12T09:00:00Z" }
    }));
    let u = pod_usage_of(&pod, Err(UnavailableReason::MetricsApiUnavailable), now());
    assert_eq!(u.containers.len(), MAX_USAGE_CONTAINERS);
    assert!(u.truncated);
    assert_eq!(u.containers[0].name, "c0", "invalid names are dropped");
    assert!(u.containers.iter().all(|c| c.name != "Bad_Name"));
}

#[test]
fn list_item_summary_sums_every_sample_container() {
    let item = metrics_from(json!({
        "metadata": { "name": "web-1", "namespace": "shop" },
        "timestamp": "2026-11-12T09:59:30Z", "window": "30s",
        "containers": [
            { "name": "app", "usage": { "cpu": "125m", "memory": "128Mi" } },
            { "name": "log-shipper", "usage": { "cpu": "5m", "memory": "16Mi" } }
        ]
    }));
    let s = usage_summary_of(&item, now()).expect("valid item");
    assert_eq!(s.namespace, "shop");
    assert_eq!(s.name, "web-1");
    assert_eq!(s.usage, amounts(Some(130), Some(144 * MI)));
    assert_eq!(
        s.sample,
        MetricsSample::Available {
            timestamp: "2026-11-12T09:59:30Z".to_owned(),
            window_secs: Some(30),
            age_secs: 30,
        }
    );

    let mut stale = json!({
        "metadata": { "name": "web-2", "namespace": "shop" },
        "timestamp": "2026-11-12T09:00:00Z", "window": "30s",
        "containers": [ { "name": "app", "usage": { "cpu": "1", "memory": "1Gi" } } ]
    });
    let s = usage_summary_of(&metrics_from(stale.clone()), now()).expect("stale item kept");
    assert_eq!(unavailable_reason(&s.sample), Some(UnavailableReason::Stale));
    assert_eq!(s.usage, amounts(None, None));

    stale["metadata"]["name"] = json!("Web_2");
    assert!(
        usage_summary_of(&metrics_from(stale.clone()), now()).is_none(),
        "invalid name dropped"
    );
    stale["metadata"]["name"] = json!("web-2");
    stale["metadata"]
        .as_object_mut()
        .expect("meta")
        .remove("namespace");
    assert!(
        usage_summary_of(&metrics_from(stale), now()).is_none(),
        "missing namespace dropped"
    );
}

// ---------------------------------------------------------------------------
// Fake API server (path routing, request log)
// ---------------------------------------------------------------------------

#[derive(Clone)]
enum Reply {
    Respond {
        status: &'static str,
        content_type: &'static str,
        body: Vec<u8>,
    },
    Hang,
}

fn json_reply(status: &'static str, body: &Value) -> Reply {
    Reply::Respond {
        status,
        content_type: "application/json",
        body: body.to_string().into_bytes(),
    }
}

struct Fake {
    port: u16,
    /// `"<METHOD> <path?query>"` per request.
    requests: Arc<Mutex<Vec<String>>>,
}

/// Routes on the exact path (query ignored); unknown paths → plain-text 404
/// (what an apiserver answers for an API group it does not serve).
fn fake_api(routes: Vec<(&'static str, Reply)>) -> Fake {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&requests);
    let routes = Arc::new(routes);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let log = Arc::clone(&log);
            let routes = Arc::clone(&routes);
            std::thread::spawn(move || serve(stream, &log, &routes));
        }
    });
    Fake { port, requests }
}

fn serve(mut stream: std::net::TcpStream, log: &Mutex<Vec<String>>, routes: &[(&'static str, Reply)]) {
    let mut head = Vec::new();
    let mut buf = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => return,
            Ok(n) => head.extend_from_slice(&buf[..n]),
        }
        if head.len() > 64 * 1024 {
            return;
        }
    }
    let text = String::from_utf8_lossy(&head);
    let first = text.lines().next().unwrap_or_default().to_owned();
    let mut parts = first.split(' ');
    let method = parts.next().unwrap_or_default().to_owned();
    let target = parts.next().unwrap_or_default().to_owned();
    log.lock().expect("lock").push(format!("{method} {target}"));
    let path = target.split('?').next().unwrap_or_default();
    let reply = routes
        .iter()
        .find(|(p, _)| *p == path)
        .map(|(_, r)| r.clone())
        .unwrap_or(Reply::Respond {
            status: "404 Not Found",
            content_type: "text/plain",
            body: b"404 page not found".to_vec(),
        });
    match reply {
        Reply::Hang => {
            std::thread::sleep(Duration::from_secs(30));
        }
        Reply::Respond {
            status,
            content_type,
            body,
        } => {
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
            let _ = stream.flush();
        }
    }
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    // Mirror production (`auth::connect_kubeconfig`): no kube default retry —
    // a 503 must surface at once, not after backed-off retries.
    let mut config = kube::Config::new(uri);
    config.default_retry = false;
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "metrics-test")
}

const POD_PATH: &str = "/api/v1/namespaces/shop/pods/web-1";
const METRICS_PATH: &str = "/apis/metrics.k8s.io/v1beta1/namespaces/shop/pods/web-1";

fn fresh_metrics() -> Value {
    // Timestamp relative to the real clock: pod_usage uses `Timestamp::now()`.
    let ts = Timestamp::now().to_string();
    web_metrics_json(&ts)
}

fn requests_of(fake: &Fake) -> Vec<String> {
    fake.requests.lock().expect("lock").clone()
}

// ---------------------------------------------------------------------------
// Network — pod_usage
// ---------------------------------------------------------------------------

#[tokio::test]
async fn pod_usage_reads_the_pod_and_its_metrics_with_get_only() {
    let fake = fake_api(vec![
        (
            POD_PATH,
            json_reply("200 OK", &web_pod_json("Running", "2026-01-01T00:00:00Z")),
        ),
        (METRICS_PATH, json_reply("200 OK", &fresh_metrics())),
    ]);
    let conn = conn_for(fake.port);
    let usage = tokio::time::timeout(BOUND, pod_usage(&conn, "shop", "web-1", USAGE_TIMEOUT))
        .await
        .expect("bounded")
        .expect("usage");
    assert!(
        matches!(usage.sample, MetricsSample::Available { .. }),
        "{:?}",
        usage.sample
    );
    assert_eq!(usage.total.usage, amounts(Some(140), Some(176 * MI)));
    assert_eq!(usage.containers.len(), 3);

    let mut reqs = requests_of(&fake);
    reqs.sort();
    assert_eq!(
        reqs,
        vec![format!("GET {POD_PATH}"), format!("GET {METRICS_PATH}")]
    );
}

#[tokio::test]
async fn pod_usage_rejects_bad_names_before_any_request() {
    let fake = fake_api(vec![]);
    let conn = conn_for(fake.port);
    for (ns, pod, field) in [
        ("default/secrets?", "web-1", "namespace"),
        ("*", "web-1", "namespace"),
        ("Shop", "web-1", "namespace"),
        ("shop", "web-1/../../secrets", "pod"),
        ("shop", "web..1", "pod"),
        ("shop", "", "pod"),
    ] {
        match pod_usage(&conn, ns, pod, USAGE_TIMEOUT).await {
            Err(K8xError::IpcValidation(msg)) => assert!(msg.contains(field), "{ns}/{pod}: {msg}"),
            other => panic!("{ns}/{pod}: expected IpcValidation naming {field}, got {other:?}"),
        }
    }
    assert!(
        requests_of(&fake).is_empty(),
        "no request may be sent for invalid names"
    );
}

#[tokio::test]
async fn forbidden_metrics_are_unavailable_not_an_error_and_never_echo_the_body() {
    let fake = fake_api(vec![
        (
            POD_PATH,
            json_reply("200 OK", &web_pod_json("Running", "2026-01-01T00:00:00Z")),
        ),
        (
            METRICS_PATH,
            json_reply(
                "403 Forbidden",
                &json!({ "kind": "Status", "code": 403, "reason": "Forbidden", "message": MARKER }),
            ),
        ),
    ]);
    let conn = conn_for(fake.port);
    let usage = pod_usage(&conn, "shop", "web-1", USAGE_TIMEOUT)
        .await
        .expect("pod readable");
    assert_eq!(
        unavailable_reason(&usage.sample),
        Some(UnavailableReason::Forbidden)
    );
    assert_eq!(
        usage.containers[0].figures.requests,
        amounts(Some(250), Some(256 * MI))
    );
    let wire = serde_json::to_string(&usage).expect("ser");
    assert!(!wire.contains(MARKER), "server text must never cross IPC: {wire}");
}

#[tokio::test]
async fn missing_metrics_api_is_reported_as_such() {
    // No route for the metrics path → plain-text 404 (group not served).
    let fake = fake_api(vec![(
        POD_PATH,
        json_reply("200 OK", &web_pod_json("Running", "2026-01-01T00:00:00Z")),
    )]);
    let conn = conn_for(fake.port);
    let usage = pod_usage(&conn, "shop", "web-1", USAGE_TIMEOUT)
        .await
        .expect("pod readable");
    assert_eq!(
        unavailable_reason(&usage.sample),
        Some(UnavailableReason::MetricsApiUnavailable)
    );

    let fake = fake_api(vec![
        (
            POD_PATH,
            json_reply("200 OK", &web_pod_json("Running", "2026-01-01T00:00:00Z")),
        ),
        (
            METRICS_PATH,
            json_reply(
                "503 Service Unavailable",
                &json!({ "kind": "Status", "code": 503, "reason": "ServiceUnavailable" }),
            ),
        ),
    ]);
    let conn = conn_for(fake.port);
    let usage = pod_usage(&conn, "shop", "web-1", USAGE_TIMEOUT)
        .await
        .expect("pod readable");
    assert_eq!(
        unavailable_reason(&usage.sample),
        Some(UnavailableReason::MetricsApiUnavailable)
    );
}

#[tokio::test]
async fn metrics_server_not_found_is_refined_with_the_pod_age() {
    let not_found = json!({
        "kind": "Status", "code": 404, "reason": "NotFound", "message": MARKER,
        "details": { "name": "web-1", "group": "metrics.k8s.io", "kind": "pods" }
    });
    let young_start = Timestamp::now().to_string();
    let fake = fake_api(vec![
        (
            POD_PATH,
            json_reply("200 OK", &web_pod_json("Running", &young_start)),
        ),
        (METRICS_PATH, json_reply("404 Not Found", &not_found)),
    ]);
    let conn = conn_for(fake.port);
    let usage = pod_usage(&conn, "shop", "web-1", USAGE_TIMEOUT)
        .await
        .expect("pod readable");
    assert_eq!(
        unavailable_reason(&usage.sample),
        Some(UnavailableReason::PodTooNew)
    );

    let fake = fake_api(vec![
        (
            POD_PATH,
            json_reply("200 OK", &web_pod_json("Running", "2026-01-01T00:00:00Z")),
        ),
        (METRICS_PATH, json_reply("404 Not Found", &not_found)),
    ]);
    let conn = conn_for(fake.port);
    let usage = pod_usage(&conn, "shop", "web-1", USAGE_TIMEOUT)
        .await
        .expect("pod readable");
    assert_eq!(
        unavailable_reason(&usage.sample),
        Some(UnavailableReason::NoSample)
    );
}

#[tokio::test]
async fn oversized_metrics_body_is_too_large_and_garbage_is_invalid() {
    let mut big = fresh_metrics();
    big["padding"] = json!("x".repeat(MAX_POD_METRICS_BYTES + 1024));
    let fake = fake_api(vec![(METRICS_PATH, json_reply("200 OK", &big))]);
    let conn = conn_for(fake.port);
    let got = tokio::time::timeout(BOUND, fetch_pod_metrics(&conn, "shop", "web-1", USAGE_TIMEOUT))
        .await
        .expect("bounded");
    assert_eq!(got, Err(UnavailableReason::TooLarge));

    let fake = fake_api(vec![(
        METRICS_PATH,
        Reply::Respond {
            status: "200 OK",
            content_type: "application/json",
            body: format!("{{\"containers\": \"{MARKER}\"").into_bytes(),
        },
    )]);
    let conn = conn_for(fake.port);
    let got = fetch_pod_metrics(&conn, "shop", "web-1", USAGE_TIMEOUT).await;
    assert_eq!(got, Err(UnavailableReason::InvalidResponse));
}

#[tokio::test]
async fn fetch_pod_metrics_uses_the_metrics_path_and_parses_the_sample() {
    let fake = fake_api(vec![(
        METRICS_PATH,
        json_reply("200 OK", &web_metrics_json("2026-11-12T09:59:30Z")),
    )]);
    let conn = conn_for(fake.port);
    let got = fetch_pod_metrics(&conn, "shop", "web-1", USAGE_TIMEOUT)
        .await
        .expect("sample");
    assert_eq!(got.metadata.name.as_deref(), Some("web-1"));
    assert_eq!(got.containers.len(), 5);
    assert_eq!(requests_of(&fake), vec![format!("GET {METRICS_PATH}")]);
}

#[tokio::test]
async fn fetch_pod_metrics_revalidates_names_before_any_request() {
    let fake = fake_api(vec![(
        METRICS_PATH,
        json_reply("200 OK", &web_metrics_json("2026-11-12T09:59:30Z")),
    )]);
    let conn = conn_for(fake.port);
    for (ns, pod) in [
        ("default/secrets?", "web-1"),
        ("*", "web-1"),
        ("shop", "web-1/../x"),
        ("shop", ""),
    ] {
        assert_eq!(
            fetch_pod_metrics(&conn, ns, pod, USAGE_TIMEOUT).await,
            Err(UnavailableReason::Error),
            "{ns}/{pod}"
        );
    }
    assert!(
        requests_of(&fake).is_empty(),
        "no request may be sent for invalid names"
    );
    // A valid name still reaches the server (not a blanket refusal).
    assert!(
        fetch_pod_metrics(&conn, "shop", "web-1", USAGE_TIMEOUT)
            .await
            .is_ok()
    );
    assert_eq!(requests_of(&fake).len(), 1);
}

#[tokio::test]
async fn hung_metrics_time_out_without_failing_the_pod() {
    let fake = fake_api(vec![
        (
            POD_PATH,
            json_reply("200 OK", &web_pod_json("Running", "2026-01-01T00:00:00Z")),
        ),
        (METRICS_PATH, Reply::Hang),
    ]);
    let conn = conn_for(fake.port);
    let start = Instant::now();
    let usage = tokio::time::timeout(
        BOUND,
        pod_usage(&conn, "shop", "web-1", Duration::from_millis(300)),
    )
    .await
    .expect("bounded by the timeout argument")
    .expect("pod readable");
    assert_eq!(
        unavailable_reason(&usage.sample),
        Some(UnavailableReason::Timeout)
    );
    assert!(start.elapsed() < Duration::from_secs(5));
}

#[tokio::test]
async fn pod_errors_are_mapped_errors() {
    let fake = fake_api(vec![(
        POD_PATH,
        json_reply(
            "404 Not Found",
            &json!({ "kind": "Status", "code": 404, "reason": "NotFound", "message": MARKER }),
        ),
    )]);
    let conn = conn_for(fake.port);
    match pod_usage(&conn, "shop", "web-1", USAGE_TIMEOUT).await {
        Err(
            e @ K8xError::K8s {
                code: K8sErrorCode::NotFound,
                ..
            },
        ) => {
            assert!(!e.to_string().contains(MARKER), "{e}");
        }
        other => panic!("expected mapped NotFound, got {other:?}"),
    }

    let fake = fake_api(vec![
        (POD_PATH, Reply::Hang),
        (METRICS_PATH, json_reply("200 OK", &fresh_metrics())),
    ]);
    let conn = conn_for(fake.port);
    let got = tokio::time::timeout(
        BOUND,
        pod_usage(&conn, "shop", "web-1", Duration::from_millis(300)),
    )
    .await
    .expect("bounded");
    match got {
        Err(K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason,
            hint,
        }) => {
            assert_eq!(reason, "timeout");
            assert!(!hint.is_empty());
        }
        other => panic!("expected timeout, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// Network — pod_usage_list
// ---------------------------------------------------------------------------

const LIST_NS_PATH: &str = "/apis/metrics.k8s.io/v1beta1/namespaces/shop/pods";
const LIST_ALL_PATH: &str = "/apis/metrics.k8s.io/v1beta1/pods";

fn list_item(ns: &str, name: &str, cpu: &str, mem: &str) -> Value {
    json!({
        "metadata": { "name": name, "namespace": ns },
        "timestamp": Timestamp::now().to_string(), "window": "30s",
        "containers": [ { "name": "app", "usage": { "cpu": cpu, "memory": mem } } ]
    })
}

#[tokio::test]
async fn list_reads_one_namespace_with_the_selector_passed_through() {
    let body = json!({ "kind": "PodMetricsList", "items": [
        list_item("shop", "web-1", "125m", "128Mi"),
        list_item("shop", "Bad_Name", "1", "1Gi"),
        list_item("shop", "web-2", "1", "1Gi")
    ] });
    let fake = fake_api(vec![(LIST_NS_PATH, json_reply("200 OK", &body))]);
    let conn = conn_for(fake.port);
    let list = pod_usage_list(&conn, Some("shop"), Some("app=web"), USAGE_TIMEOUT)
        .await
        .expect("list");
    assert_eq!(list.source, UsageSource::MetricsServer);
    assert_eq!(list.state, MetricsListState::Available);
    assert!(!list.truncated);
    let names: Vec<&str> = list.items.iter().map(|i| i.name.as_str()).collect();
    assert_eq!(names, vec!["web-1", "web-2"], "invalid names dropped, order kept");
    assert_eq!(list.items[0].usage, amounts(Some(125), Some(128 * MI)));

    let reqs = requests_of(&fake);
    assert_eq!(reqs.len(), 1);
    assert!(reqs[0].starts_with(&format!("GET {LIST_NS_PATH}?")), "{reqs:?}");
    assert!(reqs[0].contains("labelSelector=app%3Dweb"), "{reqs:?}");
}

#[tokio::test]
async fn list_all_namespaces_and_item_cap() {
    let items: Vec<Value> = (0..=MAX_POD_METRICS_ITEMS)
        .map(|i| list_item("shop", &format!("p{i}"), "1m", "1Mi"))
        .collect();
    let fake = fake_api(vec![(
        LIST_ALL_PATH,
        json_reply("200 OK", &json!({ "items": items })),
    )]);
    let conn = conn_for(fake.port);
    let list = pod_usage_list(&conn, None, None, USAGE_TIMEOUT)
        .await
        .expect("list");
    assert_eq!(list.items.len(), MAX_POD_METRICS_ITEMS);
    assert!(list.truncated);
    assert_eq!(
        requests_of(&fake)[0].split('?').next(),
        Some(format!("GET {LIST_ALL_PATH}").as_str())
    );
}

#[tokio::test]
async fn list_failures_are_an_unavailable_state_not_an_error() {
    // Group not served (plain-text 404).
    let fake = fake_api(vec![]);
    let conn = conn_for(fake.port);
    let list = pod_usage_list(&conn, Some("shop"), None, USAGE_TIMEOUT)
        .await
        .expect("never Err");
    match &list.state {
        MetricsListState::Unavailable { reason, hint } => {
            assert_eq!(*reason, UnavailableReason::MetricsApiUnavailable);
            assert!(!hint.is_empty());
        }
        other => panic!("expected unavailable, got {other:?}"),
    }
    assert!(list.items.is_empty());

    // RBAC.
    let fake = fake_api(vec![(
        LIST_NS_PATH,
        json_reply(
            "403 Forbidden",
            &json!({ "kind": "Status", "code": 403, "reason": "Forbidden", "message": MARKER }),
        ),
    )]);
    let conn = conn_for(fake.port);
    let list = pod_usage_list(&conn, Some("shop"), None, USAGE_TIMEOUT)
        .await
        .expect("never Err");
    assert!(matches!(
        list.state,
        MetricsListState::Unavailable {
            reason: UnavailableReason::Forbidden,
            ..
        }
    ));
    assert!(!serde_json::to_string(&list).expect("ser").contains(MARKER));

    // Hung server → timeout.
    let fake = fake_api(vec![(LIST_NS_PATH, Reply::Hang)]);
    let conn = conn_for(fake.port);
    let list = tokio::time::timeout(
        BOUND,
        pod_usage_list(&conn, Some("shop"), None, Duration::from_millis(300)),
    )
    .await
    .expect("bounded")
    .expect("never Err");
    assert!(matches!(
        list.state,
        MetricsListState::Unavailable {
            reason: UnavailableReason::Timeout,
            ..
        }
    ));
}

#[tokio::test]
async fn list_rejects_bad_arguments_before_any_request() {
    let fake = fake_api(vec![]);
    let conn = conn_for(fake.port);
    match pod_usage_list(&conn, Some("a/b"), None, USAGE_TIMEOUT).await {
        Err(K8xError::IpcValidation(msg)) => assert!(msg.contains("namespace"), "{msg}"),
        other => panic!("expected IpcValidation, got {other:?}"),
    }
    match pod_usage_list(&conn, Some("shop"), Some("app=web\u{7}"), USAGE_TIMEOUT).await {
        Err(K8xError::IpcValidation(msg)) => assert!(msg.contains("labelSelector"), "{msg}"),
        other => panic!("expected IpcValidation, got {other:?}"),
    }
    assert!(requests_of(&fake).is_empty());
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1)
// ---------------------------------------------------------------------------

fn e2e() -> bool {
    std::env::var("K8X_E2E").is_ok()
}

#[tokio::test]
async fn e2e_coredns_usage_has_spec_requests_and_a_labelled_sample_state() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'binary(pod_metrics)'\"`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let pods = k8x_kube::resources::list_pod_rows(
        &conn,
        &k8x_kube::resources::ListRequest {
            namespace: Some("kube-system".into()),
            label_selector: Some("k8s-app=kube-dns".into()),
            ..Default::default()
        },
    )
    .await
    .expect("list coredns");
    let pod = pods.first().expect("kind runs coredns");
    let usage = pod_usage(&conn, "kube-system", &pod.name, USAGE_TIMEOUT)
        .await
        .expect("usage");
    let coredns = usage
        .containers
        .iter()
        .find(|c| c.name == "coredns")
        .expect("coredns row");
    // kind's coredns manifest requests 100m CPU / 70Mi memory.
    assert_eq!(coredns.figures.requests, amounts(Some(100), Some(70 * MI)));
    // Default kind has no metrics-server; with one installed the sample is available.
    match &usage.sample {
        MetricsSample::Available { .. } => {}
        MetricsSample::Unavailable { reason, .. } => assert!(
            matches!(
                reason,
                UnavailableReason::MetricsApiUnavailable | UnavailableReason::PodTooNew
            ),
            "unexpected reason on kind: {reason:?}"
        ),
    }
    let list = pod_usage_list(&conn, Some("kube-system"), None, USAGE_TIMEOUT)
        .await
        .expect("list never Err");
    if let MetricsListState::Unavailable { reason, .. } = list.state {
        assert_eq!(reason, UnavailableReason::MetricsApiUnavailable);
    }
}
