//! Node resource usage via metrics-server (CS-29a, Zone B) — STUB (red).
//!
//! Contract: `openspec/changes/cs-29-metrics/design.md` §29a (frozen); tests
//! `crates/k8x-kube/tests/node_metrics.rs`. The implementer replaces the stub
//! bodies; signatures and DTOs are frozen.
//!
//! - Source = `metrics.k8s.io/v1beta1` `NodeMetrics` (`GET /nodes`, capped body)
//!   joined by name with the `Node` list's `status.allocatable`. Nothing else.
//! - `%` is of **allocatable** (what pods can use), not capacity; `None` =
//!   not computable, shown as `—`, never `0` (UXR-30 #5).
//! - A metrics failure is never an `Err` (same rule as `pod_usage_list`).
//! - Reuses CS-17 types/helpers from [`crate::metrics`]; no body/name/quantity
//!   is ever logged.

use std::time::Duration;

use k8s_openapi::api::core::v1::Node;
use k8s_openapi::jiff::Timestamp;
use k8x_core::K8xError;
use serde::Serialize;

use crate::client::ClusterConnection;
use crate::metrics::{
    MetricsListState, MetricsSample, Percentages, ResourceAmounts, UnavailableReason, UsageSource,
};

/// `GET` path of the node metrics collection.
pub const NODE_METRICS_PATH: &str = "/apis/metrics.k8s.io/v1beta1/nodes";
/// Body cap of the `NodeMetricsList` response (bytes).
pub const MAX_NODE_METRICS_BYTES: usize = 4 * 1024 * 1024;
/// Max nodes decoded from either list; the rest is dropped (`truncated`).
pub const MAX_NODE_METRICS_ITEMS: usize = 5000;

/// One decoded `NodeMetrics` item (untrusted strings, validated name).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NodeSample {
    pub name: String,
    pub timestamp: Option<String>,
    pub window: Option<String>,
    /// Raw `usage.cpu` quantity (parsed later by `parse_cpu_millis`).
    pub cpu: Option<String>,
    /// Raw `usage.memory` quantity (parsed later by `parse_memory_bytes`).
    pub memory: Option<String>,
}

/// Decoded `NodeMetricsList`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NodeMetricsList {
    pub items: Vec<NodeSample>,
    pub truncated: bool,
}

/// One row of `resource_node_usage_list`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NodeUsageSummary {
    pub name: String,
    /// Current usage (metrics-server); CPU millicores, memory working set.
    pub usage: ResourceAmounts,
    /// `status.allocatable` of the node (kube API).
    pub allocatable: ResourceAmounts,
    /// `usage / allocatable`, whole percent (may exceed 100).
    pub pct_of_allocatable: Percentages,
    pub sample: MetricsSample,
}

/// Table payload of `resource_node_usage_list`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NodeUsageList {
    pub source: UsageSource,
    pub state: MetricsListState,
    /// Sorted by node name; one row per listed node.
    pub items: Vec<NodeUsageSummary>,
    pub truncated: bool,
}

/// Decode a `NodeMetricsList` body (no `serde_json::Value`, element-capped).
///
/// Items whose name is not a DNS-1123 subdomain are dropped; more than
/// [`MAX_NODE_METRICS_ITEMS`] items → the first ones + `truncated`.
///
/// # Errors
/// [`UnavailableReason::InvalidResponse`] for an undecodable body.
pub fn parse_node_metrics_list(_body: &[u8]) -> Result<NodeMetricsList, UnavailableReason> {
    // STUB (red) — CS-29-1.
    Err(UnavailableReason::Error)
}

/// Pure join of the `Node` list with the metrics samples.
///
/// One row per node (sorted by name, at most [`MAX_NODE_METRICS_ITEMS`]);
/// samples for unknown nodes are ignored; a node without a sample →
/// `Unavailable { NoSample }`; sample age/window/stale rules as CS-17
/// (`Stale` beyond `STALE_AFTER_SECS`, bad timestamp → `InvalidResponse`).
#[must_use]
pub fn join_node_usage(_nodes: &[Node], _samples: &NodeMetricsList, _now: Timestamp) -> NodeUsageList {
    // STUB (red) — CS-29-1.
    NodeUsageList {
        source: UsageSource::MetricsServer,
        state: MetricsListState::Unavailable {
            reason: UnavailableReason::Error,
            hint: String::new(),
        },
        items: Vec::new(),
        truncated: false,
    }
}

/// `GET nodes` (kube API) + `GET` [`NODE_METRICS_PATH`] concurrently, each
/// bounded by `timeout`, joined by [`join_node_usage`]. Metrics failures →
/// `Ok` with `state: unavailable` and the node rows still listed (without
/// usage); only a failing `Node` list is an `Err`.
///
/// # Errors
/// Mapped [`K8xError::K8s`] when the `Node` list fails or times out.
pub async fn node_usage_list(
    _conn: &ClusterConnection,
    _timeout: Duration,
) -> Result<NodeUsageList, K8xError> {
    // STUB (red) — CS-29-1.
    Ok(join_node_usage(
        &[],
        &NodeMetricsList::default(),
        Timestamp::UNIX_EPOCH,
    ))
}
