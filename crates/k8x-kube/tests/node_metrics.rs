//! CS-29a acceptance tests — node usage via metrics-server
//! (openspec/changes/cs-29-metrics/design.md §29a; module contract in
//! `crates/k8x-kube/src/node_metrics.rs`). Pure functions only; the loopback
//! fake-server tests (caps, 403/404/503, no body logging) are written by the
//! implementer in `tests/node_metrics_net.rs` (new file) per tasks.md 29-1.

use k8s_openapi::api::core::v1::Node;
use k8s_openapi::jiff::Timestamp;
use k8x_kube::metrics::{
    MetricsListState, MetricsSample, Percentages, ResourceAmounts, STALE_AFTER_SECS, UnavailableReason,
    UsageSource,
};
use k8x_kube::node_metrics::{
    MAX_NODE_METRICS_ITEMS, NODE_METRICS_PATH, NodeMetricsList, NodeSample, join_node_usage,
    parse_node_metrics_list,
};
use serde_json::{Value, json};

const GI: u64 = 1024 * 1024 * 1024;

fn now() -> Timestamp {
    "2026-11-19T10:00:00Z".parse().expect("valid ts")
}

fn node(name: &str, alloc_cpu: Option<&str>, alloc_mem: Option<&str>) -> Node {
    let mut alloc = serde_json::Map::new();
    if let Some(c) = alloc_cpu {
        alloc.insert("cpu".into(), json!(c));
    }
    if let Some(m) = alloc_mem {
        alloc.insert("memory".into(), json!(m));
    }
    serde_json::from_value(json!({
        "apiVersion": "v1", "kind": "Node",
        "metadata": { "name": name },
        "status": { "allocatable": Value::Object(alloc) }
    }))
    .expect("node")
}

fn sample(name: &str, ts: &str, cpu: &str, mem: &str) -> NodeSample {
    NodeSample {
        name: name.into(),
        timestamp: Some(ts.into()),
        window: Some("20s".into()),
        cpu: Some(cpu.into()),
        memory: Some(mem.into()),
    }
}

fn list_of(items: Vec<NodeSample>) -> NodeMetricsList {
    NodeMetricsList {
        items,
        truncated: false,
    }
}

#[test]
fn path_is_the_metrics_nodes_collection() {
    assert_eq!(NODE_METRICS_PATH, "/apis/metrics.k8s.io/v1beta1/nodes");
}

// ---- parse_node_metrics_list ----------------------------------------------

#[test]
fn parse_decodes_items() {
    let body = json!({
        "kind": "NodeMetricsList",
        "items": [
            { "metadata": { "name": "n1", "labels": { "x": "y" } },
              "timestamp": "2026-11-19T09:59:50Z", "window": "20s",
              "usage": { "cpu": "250m", "memory": "2Gi", "pods": 3 } },
            { "metadata": { "name": "n2" }, "usage": { "cpu": "1" } }
        ]
    })
    .to_string();
    let list = parse_node_metrics_list(body.as_bytes()).expect("decodes");
    assert!(!list.truncated);
    assert_eq!(list.items.len(), 2);
    assert_eq!(list.items[0].name, "n1");
    assert_eq!(list.items[0].cpu.as_deref(), Some("250m"));
    assert_eq!(list.items[0].memory.as_deref(), Some("2Gi"));
    assert_eq!(list.items[0].window.as_deref(), Some("20s"));
    assert_eq!(list.items[1].timestamp, None);
    assert_eq!(list.items[1].memory, None);
}

#[test]
fn parse_drops_invalid_names_and_rejects_garbage() {
    let body = json!({ "items": [
        { "metadata": { "name": "Bad_Name" }, "usage": { "cpu": "1" } },
        { "metadata": { "name": "../x" }, "usage": { "cpu": "1" } },
        { "metadata": { "name": "ok-1" }, "usage": { "cpu": "1" } }
    ]})
    .to_string();
    let list = parse_node_metrics_list(body.as_bytes()).expect("decodes");
    assert_eq!(list.items.len(), 1);
    assert_eq!(list.items[0].name, "ok-1");
    assert_eq!(
        parse_node_metrics_list(b"not json").unwrap_err(),
        UnavailableReason::InvalidResponse
    );
    assert_eq!(
        parse_node_metrics_list(b"[1,2]").unwrap_err(),
        UnavailableReason::InvalidResponse
    );
}

#[test]
fn parse_caps_items_and_flags_truncated() {
    let items: Vec<Value> = (0..MAX_NODE_METRICS_ITEMS + 5)
        .map(|i| json!({ "metadata": { "name": format!("n{i}") }, "usage": { "cpu": "1" } }))
        .collect();
    let body = json!({ "items": items }).to_string();
    let list = parse_node_metrics_list(body.as_bytes()).expect("decodes");
    assert_eq!(list.items.len(), MAX_NODE_METRICS_ITEMS);
    assert!(list.truncated);
}

// ---- join_node_usage ------------------------------------------------------

#[test]
fn join_computes_percent_of_allocatable_not_capacity() {
    let nodes = [node("n1", Some("2"), Some("4Gi"))];
    let samples = list_of(vec![sample("n1", "2026-11-19T09:59:50Z", "500m", "1Gi")]);
    let out = join_node_usage(&nodes, &samples, now());
    assert_eq!(out.source, UsageSource::MetricsServer);
    assert_eq!(out.state, MetricsListState::Available);
    assert!(!out.truncated);
    assert_eq!(out.items.len(), 1);
    let row = &out.items[0];
    assert_eq!(row.name, "n1");
    assert_eq!(
        row.usage,
        ResourceAmounts {
            cpu_millis: Some(500),
            memory_bytes: Some(GI)
        }
    );
    assert_eq!(
        row.allocatable,
        ResourceAmounts {
            cpu_millis: Some(2000),
            memory_bytes: Some(4 * GI)
        }
    );
    assert_eq!(
        row.pct_of_allocatable,
        Percentages {
            cpu: Some(25),
            memory: Some(25)
        }
    );
    assert_eq!(
        row.sample,
        MetricsSample::Available {
            timestamp: "2026-11-19T09:59:50Z".into(),
            window_secs: Some(20),
            age_secs: 10
        }
    );
}

#[test]
fn join_percent_may_exceed_100_and_missing_allocatable_is_none_not_zero() {
    let nodes = [node("hot", Some("1"), None), node("bare", None, None)];
    let samples = list_of(vec![
        sample("hot", "2026-11-19T09:59:50Z", "1500m", "1Gi"),
        sample("bare", "2026-11-19T09:59:50Z", "100m", "1Mi"),
    ]);
    let out = join_node_usage(&nodes, &samples, now());
    let hot = out.items.iter().find(|r| r.name == "hot").expect("hot");
    assert_eq!(hot.pct_of_allocatable.cpu, Some(150));
    assert_eq!(hot.pct_of_allocatable.memory, None);
    assert_eq!(hot.allocatable.memory_bytes, None);
    let bare = out.items.iter().find(|r| r.name == "bare").expect("bare");
    assert_eq!(
        bare.pct_of_allocatable,
        Percentages {
            cpu: None,
            memory: None
        }
    );
    assert_eq!(bare.usage.cpu_millis, Some(100));
}

#[test]
fn join_node_without_sample_is_listed_as_no_sample() {
    let nodes = [
        node("n1", Some("2"), Some("4Gi")),
        node("n2", Some("2"), Some("4Gi")),
    ];
    let samples = list_of(vec![sample("n1", "2026-11-19T09:59:50Z", "100m", "1Gi")]);
    let out = join_node_usage(&nodes, &samples, now());
    assert_eq!(out.items.len(), 2);
    let n2 = out.items.iter().find(|r| r.name == "n2").expect("n2");
    assert_eq!(n2.usage, ResourceAmounts::default());
    assert_eq!(n2.pct_of_allocatable, Percentages::default());
    assert!(matches!(
        &n2.sample,
        MetricsSample::Unavailable { reason: UnavailableReason::NoSample, hint } if !hint.is_empty()
    ));
    // Allocatable is spec data: still shown without a sample.
    assert_eq!(n2.allocatable.cpu_millis, Some(2000));
}

#[test]
fn join_ignores_samples_of_unknown_nodes_and_sorts_by_name() {
    let nodes = [
        node("b", Some("1"), Some("1Gi")),
        node("a", Some("1"), Some("1Gi")),
    ];
    let samples = list_of(vec![
        sample("ghost", "2026-11-19T09:59:50Z", "1", "1Gi"),
        sample("b", "2026-11-19T09:59:50Z", "100m", "1Mi"),
        sample("a", "2026-11-19T09:59:50Z", "100m", "1Mi"),
    ]);
    let out = join_node_usage(&nodes, &samples, now());
    let names: Vec<&str> = out.items.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, ["a", "b"]);
}

#[test]
fn join_stale_and_invalid_samples_carry_no_numbers() {
    let nodes = [
        node("old", Some("1"), Some("1Gi")),
        node("bad", Some("1"), Some("1Gi")),
    ];
    let stale_ts = Timestamp::from_second(now().as_second() - i64::from(STALE_AFTER_SECS) - 1)
        .expect("ts")
        .to_string();
    let samples = list_of(vec![
        sample("old", &stale_ts, "100m", "1Mi"),
        sample("bad", "yesterday", "100m", "1Mi"),
    ]);
    let out = join_node_usage(&nodes, &samples, now());
    let old = out.items.iter().find(|r| r.name == "old").expect("old");
    assert!(matches!(
        &old.sample,
        MetricsSample::Unavailable {
            reason: UnavailableReason::Stale,
            ..
        }
    ));
    assert_eq!(old.usage, ResourceAmounts::default());
    let bad = out.items.iter().find(|r| r.name == "bad").expect("bad");
    assert!(matches!(
        &bad.sample,
        MetricsSample::Unavailable {
            reason: UnavailableReason::InvalidResponse,
            ..
        }
    ));
}

#[test]
fn join_unparseable_quantity_is_none_not_zero() {
    let nodes = [node("n1", Some("2"), Some("4Gi"))];
    let samples = list_of(vec![sample("n1", "2026-11-19T09:59:50Z", "lots", "1Gi")]);
    let out = join_node_usage(&nodes, &samples, now());
    let row = &out.items[0];
    assert_eq!(row.usage.cpu_millis, None);
    assert_eq!(row.pct_of_allocatable.cpu, None);
    assert_eq!(row.usage.memory_bytes, Some(GI));
}

#[test]
fn join_caps_node_rows() {
    let nodes: Vec<Node> = (0..MAX_NODE_METRICS_ITEMS + 3)
        .map(|i| node(&format!("n{i:05}"), Some("1"), Some("1Gi")))
        .collect();
    let out = join_node_usage(&nodes, &list_of(vec![]), now());
    assert_eq!(out.items.len(), MAX_NODE_METRICS_ITEMS);
    assert!(out.truncated);
}

#[test]
fn join_serializes_camel_case() {
    let nodes = [node("n1", Some("2"), Some("4Gi"))];
    let samples = list_of(vec![sample("n1", "2026-11-19T09:59:50Z", "500m", "1Gi")]);
    let v = serde_json::to_value(join_node_usage(&nodes, &samples, now())).expect("json");
    assert_eq!(v["source"], "metricsServer");
    assert_eq!(v["state"]["state"], "available");
    assert_eq!(v["items"][0]["pctOfAllocatable"]["cpu"], 25);
    assert_eq!(v["items"][0]["usage"]["memoryBytes"], GI);
    assert_eq!(v["items"][0]["sample"]["state"], "available");
}
