//! Node resource usage via metrics-server (CS-29a, Zone B).
//!
//! Contract: `openspec/changes/cs-29-metrics/design.md` §29a (frozen); tests
//! `crates/k8x-kube/tests/node_metrics.rs` (pure) and
//! `crates/k8x-kube/tests/node_metrics_net.rs` (loopback fake API server).
//!
//! - Source = `metrics.k8s.io/v1beta1` `NodeMetrics` (`GET /nodes`, capped body)
//!   joined by name with the `Node` list's `status.allocatable`. Nothing else.
//! - `%` is of **allocatable** (what pods can use), not capacity; `None` =
//!   not computable, shown as `—`, never `0` (UXR-30 #5).
//! - A metrics failure is never an `Err` (same rule as `pod_usage_list`):
//!   the node rows stay listed with unknown usage and an unavailable sample.
//! - Reuses CS-17 types/helpers from [`crate::metrics`]; no body/name/quantity
//!   is ever logged.

use std::collections::BTreeMap;
use std::time::Duration;

use k8s_openapi::api::core::v1::Node;
use k8s_openapi::apimachinery::pkg::api::resource::Quantity;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::{Api, ListParams};
use serde::de::{self, DeserializeSeed, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::discovery::CappedGet;
use crate::error::map_kube_error;
use crate::logs::is_dns1123_subdomain;
use crate::metrics::{
    MetricsListState, MetricsMeta, MetricsSample, Percentages, ResourceAmounts, SampleUsage,
    UnavailableReason, UsageSource, decode_capped, parse_cpu_millis, parse_memory_bytes, percent_of,
    sample_state, unavailable_hint,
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
pub fn parse_node_metrics_list(body: &[u8]) -> Result<NodeMetricsList, UnavailableReason> {
    k8s_openapi::serde_json::from_slice(body).map_err(|_| UnavailableReason::InvalidResponse)
}

/// Pure join of the `Node` list with the metrics samples.
///
/// One row per node (sorted by name, at most [`MAX_NODE_METRICS_ITEMS`]);
/// samples for unknown nodes are ignored; a node without a sample →
/// `Unavailable { NoSample }`; sample age/window/stale rules as CS-17
/// (`Stale` beyond `STALE_AFTER_SECS`, bad timestamp → `InvalidResponse`).
#[must_use]
pub fn join_node_usage(nodes: &[Node], samples: &NodeMetricsList, now: Timestamp) -> NodeUsageList {
    // Node names are re-validated before they can reach the UI (design.md
    // threat model); a nameless/invalid node has no displayable row.
    let mut named: Vec<(&Node, &str)> = nodes
        .iter()
        .filter_map(|n| {
            n.metadata
                .name
                .as_deref()
                .filter(|name| is_dns1123_subdomain(name))
                .map(|name| (n, name))
        })
        .collect();
    named.sort_by_key(|(_, name)| *name);

    let mut items: Vec<NodeUsageSummary> = Vec::new();
    let mut truncated = false;
    for (node, name) in named {
        if items.len() >= MAX_NODE_METRICS_ITEMS {
            truncated = true;
            break;
        }
        let allocatable = allocatable_amounts(node.status.as_ref().and_then(|s| s.allocatable.as_ref()));
        let sample = samples.items.iter().find(|s| s.name == name);
        let (state, usage) = match sample {
            None => (
                unavailable_sample(UnavailableReason::NoSample),
                ResourceAmounts::default(),
            ),
            Some(s) => {
                let state = sample_state(s.timestamp.as_deref(), s.window.as_deref(), now);
                // Usage figures only while the sample is available — missing
                // data is `None`, never `0` (UXR-30 #5).
                let usage = if matches!(state, MetricsSample::Available { .. }) {
                    ResourceAmounts {
                        cpu_millis: s.cpu.as_deref().and_then(parse_cpu_millis),
                        memory_bytes: s.memory.as_deref().and_then(parse_memory_bytes),
                    }
                } else {
                    ResourceAmounts::default()
                };
                (state, usage)
            }
        };
        items.push(NodeUsageSummary {
            name: name.to_owned(),
            usage,
            allocatable,
            pct_of_allocatable: Percentages {
                cpu: percent_of(usage.cpu_millis, allocatable.cpu_millis),
                memory: percent_of(usage.memory_bytes, allocatable.memory_bytes),
            },
            sample: state,
        });
    }
    NodeUsageList {
        source: UsageSource::MetricsServer,
        state: MetricsListState::Available,
        items,
        truncated,
    }
}

/// `GET nodes` (kube API) + `GET` [`NODE_METRICS_PATH`] concurrently, each
/// bounded by `timeout`, joined by [`join_node_usage`]. Metrics failures →
/// `Ok` with `state: unavailable` and the node rows still listed (without
/// usage); only a failing `Node` list is an `Err`.
///
/// # Errors
/// Mapped [`K8xError::K8s`] when the `Node` list fails or times out.
pub async fn node_usage_list(conn: &ClusterConnection, timeout: Duration) -> Result<NodeUsageList, K8xError> {
    let nodes: Api<Node> = Api::all(conn.client().clone());
    let node_params = ListParams::default().limit(u32::try_from(MAX_NODE_METRICS_ITEMS).unwrap_or(u32::MAX));
    let metrics_params = ListParams::default();
    // The two GETs are independent — fetch them concurrently, each bounded
    // by the same timeout (send + body read). The metrics body goes through
    // `decode_capped` (frame cap, typed decode); kube never sees/logs it.
    let (nodes_res, metrics_res) = tokio::join!(
        tokio::time::timeout(timeout, nodes.list(&node_params)),
        decode_capped::<NodeMetricsList>(
            conn,
            NODE_METRICS_PATH,
            CappedGet::List(&metrics_params),
            MAX_NODE_METRICS_BYTES,
            timeout,
        ),
    );
    let node_list = match nodes_res {
        Err(_elapsed) => {
            return Err(K8xError::K8s {
                code: K8sErrorCode::Unknown,
                reason: "timeout".to_owned(),
                hint: format!(
                    "no response from the API server within {}s — check VPN/proxy and cluster health, then retry",
                    timeout.as_secs()
                ),
            });
        }
        Ok(Err(e)) => return Err(map_kube_error(&e, "list", "nodes", None)),
        Ok(Ok(list)) => list,
    };
    let now = Timestamp::now();
    Ok(match metrics_res {
        Err(reason) => {
            // A 404 on a list always means the API group is not served
            // (`NoSample` is a per-object refinement only — CS-17 rule).
            let reason = match reason {
                UnavailableReason::NoSample => UnavailableReason::MetricsApiUnavailable,
                other => other,
            };
            // Rows stay listed (allocatable is kube-API data); every usage
            // figure is unknown and every sample carries the same reason.
            let mut out = join_node_usage(&node_list.items, &NodeMetricsList::default(), now);
            out.state = MetricsListState::Unavailable {
                reason,
                hint: unavailable_hint(reason).to_owned(),
            };
            for row in &mut out.items {
                row.sample = unavailable_sample(reason);
            }
            out
        }
        Ok(samples) => {
            let mut out = join_node_usage(&node_list.items, &samples, now);
            // A truncated metrics list means some nodes may lack a sample.
            out.truncated |= samples.truncated;
            out
        }
    })
}

// ---------------------------------------------------------------------------
// Typed decode (no serde_json::Value; caps enforced DURING decode)
// ---------------------------------------------------------------------------

/// Wire shape of one `NodeMetrics` item: only `metadata.name`, `timestamp`,
/// `window` and `usage.cpu|memory` are read; every other key (any JSON type)
/// is drained with `IgnoredAny`.
#[derive(Deserialize)]
struct RawNodeSample {
    #[serde(default)]
    metadata: MetricsMeta,
    #[serde(default)]
    timestamp: Option<String>,
    #[serde(default)]
    window: Option<String>,
    #[serde(default)]
    usage: SampleUsage,
}

impl From<RawNodeSample> for NodeSample {
    fn from(raw: RawNodeSample) -> Self {
        NodeSample {
            name: raw.metadata.name.unwrap_or_default(),
            timestamp: raw.timestamp,
            window: raw.window,
            cpu: raw.usage.cpu,
            memory: raw.usage.memory,
        }
    }
}

impl<'de> Deserialize<'de> for NodeMetricsList {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(NodeMetricsListVisitor)
    }
}

struct NodeMetricsListVisitor;

impl<'de> Visitor<'de> for NodeMetricsListVisitor {
    type Value = NodeMetricsList;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a NodeMetricsList object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut items: Vec<NodeSample> = Vec::new();
        let mut truncated = false;
        while let Some(key) = map.next_key::<String>()? {
            if key == "items" {
                (items, truncated) = map.next_value_seed(NodeItemsSeed)?;
            } else {
                map.next_value::<IgnoredAny>()?;
            }
        }
        // Invalid names are dropped (never reach the UI); the element cap
        // above already bounded the decode work.
        items.retain(|s| is_dns1123_subdomain(&s.name));
        Ok(NodeMetricsList { items, truncated })
    }
}

/// Decodes the `items` array under [`MAX_NODE_METRICS_ITEMS`]: elements
/// beyond the cap are drained with `IgnoredAny` (never decoded — even a
/// mistyped element cannot fail the document) and flag `truncated`.
struct NodeItemsSeed;

impl<'de> DeserializeSeed<'de> for NodeItemsSeed {
    type Value = (Vec<NodeSample>, bool);

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(self)
    }
}

impl<'de> Visitor<'de> for NodeItemsSeed {
    type Value = (Vec<NodeSample>, bool);

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an array of at most {MAX_NODE_METRICS_ITEMS} node metrics")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut items: Vec<NodeSample> = Vec::new();
        let mut truncated = false;
        loop {
            if items.len() >= MAX_NODE_METRICS_ITEMS {
                // Truncated only when an element actually exists beyond the
                // cap (exactly CAP elements is a full, non-truncated list).
                if seq.next_element::<IgnoredAny>()?.is_some() {
                    truncated = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                }
                break;
            }
            match seq.next_element::<RawNodeSample>()? {
                Some(raw) => items.push(raw.into()),
                None => break,
            }
        }
        Ok((items, truncated))
    }
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/// `status.allocatable` → amounts (missing key or bad quantity → `None`).
fn allocatable_amounts(map: Option<&BTreeMap<String, Quantity>>) -> ResourceAmounts {
    ResourceAmounts {
        cpu_millis: map
            .and_then(|m| m.get("cpu"))
            .and_then(|q| parse_cpu_millis(&q.0)),
        memory_bytes: map
            .and_then(|m| m.get("memory"))
            .and_then(|q| parse_memory_bytes(&q.0)),
    }
}

/// An unavailable sample with its static hint (never server text).
fn unavailable_sample(reason: UnavailableReason) -> MetricsSample {
    MetricsSample::Unavailable {
        reason,
        hint: unavailable_hint(reason).to_owned(),
    }
}
