//! Workload / Service / Ingress topology graph (CS-33 slice 33-1, Zone B).
//! **Frozen stub (red)** — types, constants and signatures are the contract
//! pinned by `crates/k8x-kube/tests/topology.rs`; implementers replace every
//! `// PLACEHOLDER (red)` body. Design: `openspec/changes/cs-33-helm-topology/
//! design.md` §4.
//!
//! [`build_topology`] is PURE: it takes already-decoded minimal objects of ONE
//! namespace and returns the connected subgraph around a root:
//! `Ingress —routes→ Service —selects→ Pod`, `Deployment —owns→ ReplicaSet
//! —owns→ Pod` (owner references matched by `uid`; dangling owners ignored).
//! No request, no clock, no randomness; output order is deterministic.
//! Names/labels are cluster-controlled: the (slice 33-1) fetch layer sanitizes
//! them before they reach this module; the output never contains label values.
//!
//! Slice 33-1 adds (implementer): `topology_for(conn, namespace, root, timeout)`
//! — capped typed list GETs (≤ 500 per kind, one namespace) → [`TopologyInput`]
//! → [`build_topology`]; a kind the user may not list becomes an entry of
//! `unavailable`, never an error of the whole call.

use std::collections::BTreeMap;

use k8x_core::K8xError;
use serde::{Deserialize, Serialize};

/// Hard cap on nodes in one graph (pods are dropped first).
pub const MAX_TOPOLOGY_NODES: usize = 200;
/// Hard cap on edges in one graph.
pub const MAX_TOPOLOGY_EDGES: usize = 600;

/// Kinds that can appear in the graph (wire: the Kubernetes `kind` string).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, specta::Type)]
pub enum TopoKind {
    Ingress,
    Service,
    Deployment,
    StatefulSet,
    DaemonSet,
    CronJob,
    ReplicaSet,
    Job,
    Pod,
}

impl TopoKind {
    /// Layout column: Ingress 0, Service 1, Deployment/StatefulSet/DaemonSet/
    /// CronJob 2, ReplicaSet/Job 3, Pod 4.
    #[must_use]
    pub fn layer(self) -> u8 {
        // PLACEHOLDER (red)
        0
    }
}

/// Edge meaning (wire: camelCase).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TopoEdgeKind {
    /// Ingress → Service (backend reference).
    Routes,
    /// Service → Pod (label selector).
    Selects,
    /// Owner → owned (ownerReferences by uid).
    Owns,
}

/// Worst-of health (wire: camelCase). `Unknown` = no pod to judge from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TopoHealth {
    Ok,
    Warn,
    Bad,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TopoOwner {
    pub kind: String,
    pub name: String,
    pub uid: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TopoMeta {
    pub uid: String,
    pub name: String,
    pub labels: BTreeMap<String, String>,
    pub owners: Vec<TopoOwner>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TopoPod {
    pub meta: TopoMeta,
    /// `status.phase` (`Running`, `Pending`, `Succeeded`, `Failed`, `Unknown`, …).
    pub phase: String,
    /// `Ready` condition is `True`.
    pub ready: bool,
}

/// Deployment, StatefulSet, DaemonSet, CronJob, ReplicaSet or Job.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TopoWorkload {
    pub kind: TopoKind,
    pub meta: TopoMeta,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TopoService {
    pub meta: TopoMeta,
    /// `spec.selector`; empty selects NOTHING.
    pub selector: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TopoIngress {
    pub meta: TopoMeta,
    /// Backend Service names (rules + default backend), any order, may repeat.
    pub backends: Vec<String>,
}

/// Decoded objects of one namespace.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TopologyInput {
    pub namespace: String,
    pub workloads: Vec<TopoWorkload>,
    pub pods: Vec<TopoPod>,
    pub services: Vec<TopoService>,
    pub ingresses: Vec<TopoIngress>,
}

/// Root of the graph. Untrusted (IPC).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(deny_unknown_fields)]
pub struct TopologyRoot {
    pub kind: TopoKind,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TopoNode {
    /// `"<Kind>/<name>"`, unique in the graph.
    pub id: String,
    pub kind: TopoKind,
    pub name: String,
    /// `kind.layer()`.
    pub layer: u8,
    pub health: TopoHealth,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TopoEdge {
    /// Node ids.
    pub from: String,
    pub to: String,
    pub kind: TopoEdgeKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Topology {
    pub namespace: String,
    /// Node id of the root.
    pub root: String,
    pub nodes: Vec<TopoNode>,
    pub edges: Vec<TopoEdge>,
    /// Pods were dropped to respect [`MAX_TOPOLOGY_NODES`].
    pub truncated: bool,
    /// Number of dropped pods.
    pub omitted: u32,
}

/// Build the connected subgraph around `root` (rules: design.md §4).
///
/// # Errors
/// [`K8xError::IpcValidation`] naming `root`: invalid name (DNS-1123
/// subdomain ≤ 253) or no such object in `input`. Static text, never echoes
/// the name.
pub fn build_topology(_input: &TopologyInput, _root: &TopologyRoot) -> Result<Topology, K8xError> {
    // PLACEHOLDER (red)
    Err(K8xError::IpcValidation("`root` not implemented".to_owned()))
}
