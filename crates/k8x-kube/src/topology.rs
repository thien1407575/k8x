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

use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use kube::api::ListParams;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped};
use crate::logs::is_dns1123_subdomain;
use crate::resources::validate_namespace;
use crate::sanitize::sanitize_capped;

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
        match self {
            Self::Ingress => 0,
            Self::Service => 1,
            Self::Deployment | Self::StatefulSet | Self::DaemonSet | Self::CronJob => 2,
            Self::ReplicaSet | Self::Job => 3,
            Self::Pod => 4,
        }
    }

    /// The Kubernetes `kind` string (= the serde wire name): `"Ingress"`,
    /// `"Service"`, `"Deployment"`, `"StatefulSet"`, `"DaemonSet"`, `"CronJob"`,
    /// `"ReplicaSet"`, `"Job"`, `"Pod"`. Node ids are `"<as_str()>/<name>"` —
    /// built from this, NEVER from `{:?}` (G2-33-1 N2: a renamed Rust variant
    /// must not silently change the wire id).
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ingress => "Ingress",
            Self::Service => "Service",
            Self::Deployment => "Deployment",
            Self::StatefulSet => "StatefulSet",
            Self::DaemonSet => "DaemonSet",
            Self::CronJob => "CronJob",
            Self::ReplicaSet => "ReplicaSet",
            Self::Job => "Job",
            Self::Pod => "Pod",
        }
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

/// Items requested per list (`limit=`); also the decode cap per kind.
pub const MAX_TOPOLOGY_LIST_ITEMS: u32 = 500;
/// Most bytes of one list response body (over ⇒ the kind is unavailable).
pub const MAX_TOPOLOGY_LIST_BYTES: usize = 16 * 1024 * 1024;

/// Result of [`topology_for`]: the graph plus the kinds that could not be listed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TopologyResult {
    pub topology: Topology,
    /// Kinds whose list failed (403 / 404 / timeout / too large / incomplete
    /// page); the graph was built from the rest. Sorted, no duplicates.
    pub unavailable: Vec<TopoKind>,
}

/// Capped typed list GETs of one namespace → [`build_topology`].
///
/// # Errors
/// `IpcValidation` for an invalid namespace or root (before any request); a
/// `K8s` error when the root's own kind cannot be listed.
pub async fn topology_for(
    conn: &ClusterConnection,
    namespace: &str,
    root: &TopologyRoot,
    timeout: Duration,
) -> Result<TopologyResult, K8xError> {
    // Validate BEFORE any request: kube-core does not percent-encode the
    // namespace segment (design-review A9).
    validate_namespace(namespace)?;
    if !is_dns1123_subdomain(&root.name) {
        return Err(root_error());
    }
    let lp = ListParams::default().limit(MAX_TOPOLOGY_LIST_ITEMS);
    let apps = format!("/apis/apps/v1/namespaces/{namespace}");
    let batch = format!("/apis/batch/v1/namespaces/{namespace}");
    let core = format!("/api/v1/namespaces/{namespace}");
    let net = format!("/apis/networking.k8s.io/v1/namespaces/{namespace}");
    let (deployments, statefulsets, daemonsets, replicasets, jobs, cronjobs, pods, services, ingresses) = tokio::join!(
        list_items::<RawObject>(conn, format!("{apps}/deployments"), &lp, timeout),
        list_items::<RawObject>(conn, format!("{apps}/statefulsets"), &lp, timeout),
        list_items::<RawObject>(conn, format!("{apps}/daemonsets"), &lp, timeout),
        list_items::<RawObject>(conn, format!("{apps}/replicasets"), &lp, timeout),
        list_items::<RawObject>(conn, format!("{batch}/jobs"), &lp, timeout),
        list_items::<RawObject>(conn, format!("{batch}/cronjobs"), &lp, timeout),
        list_items::<RawPod>(conn, format!("{core}/pods"), &lp, timeout),
        list_items::<RawService>(conn, format!("{core}/services"), &lp, timeout),
        list_items::<RawIngress>(conn, format!("{net}/ingresses"), &lp, timeout),
    );
    let mut input = TopologyInput {
        namespace: namespace.to_owned(),
        ..TopologyInput::default()
    };
    let mut unavailable: Vec<TopoKind> = Vec::new();
    // N1: the failure class of the ROOT's own kind decides the error.
    let mut root_fail: Option<ListFail> = None;
    let mut note = |kind: TopoKind, fail: ListFail| {
        unavailable.push(kind);
        if kind == root.kind {
            root_fail = Some(fail);
        }
    };
    for (kind, items) in [
        (TopoKind::Deployment, deployments),
        (TopoKind::StatefulSet, statefulsets),
        (TopoKind::DaemonSet, daemonsets),
        (TopoKind::ReplicaSet, replicasets),
        (TopoKind::Job, jobs),
        (TopoKind::CronJob, cronjobs),
    ] {
        match items {
            Ok(items) => input.workloads.extend(
                items
                    .into_iter()
                    .filter_map(|o| o.into_meta())
                    .map(|meta| TopoWorkload { kind, meta }),
            ),
            Err(fail) => note(kind, fail),
        }
    }
    match pods {
        Ok(items) => input.pods.extend(items.into_iter().filter_map(RawPod::into_pod)),
        Err(fail) => note(TopoKind::Pod, fail),
    }
    match services {
        Ok(items) => input
            .services
            .extend(items.into_iter().filter_map(RawService::into_service)),
        Err(fail) => note(TopoKind::Service, fail),
    }
    match ingresses {
        Ok(items) => input
            .ingresses
            .extend(items.into_iter().filter_map(RawIngress::into_ingress)),
        Err(fail) => note(TopoKind::Ingress, fail),
    }
    unavailable.sort();
    unavailable.dedup();
    match root_fail {
        // An empty graph would read as "the root does not exist".
        Some(ListFail::Forbidden) => {
            return Err(K8xError::K8s {
                code: K8sErrorCode::Forbidden,
                reason: "root kind forbidden".to_owned(),
                hint: "you may not list the root's kind in this namespace — ask for `list` on it (RBAC), then retry"
                    .to_owned(),
            });
        }
        Some(ListFail::Other) => {
            return Err(K8xError::K8s {
                code: K8sErrorCode::Unknown,
                reason: "root kind unavailable".to_owned(),
                hint: "the root's kind could not be listed — check cluster health, then retry".to_owned(),
            });
        }
        None => {}
    }
    // F1: the build is CPU-bound (up to ~250 000 edges) — off the async worker.
    let root_owned = root.clone();
    let topology = tokio::task::spawn_blocking(move || build_topology(&input, &root_owned))
        .await
        .map_err(|_| K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "topology build failed".to_owned(),
            hint: "retry; if it persists, restart the app".to_owned(),
        })??;
    Ok(TopologyResult {
        topology,
        unavailable,
    })
}

fn root_error() -> K8xError {
    K8xError::IpcValidation("invalid `root`: no such object in this namespace".to_owned())
}

// ---------------------------------------------------------------------------
// Capped typed list decode (no serde_json::Value; unknown keys are drained)
// ---------------------------------------------------------------------------

/// Why one kind could not be listed (N1): only a 403 is told apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ListFail {
    Forbidden,
    Other,
}

/// One capped list GET → items; `Err` = this kind is unavailable (any
/// request / status / size / decode failure, timeout, an incomplete page —
/// non-empty `metadata.continue` — or more items than requested). Bodies and
/// errors are never kept, logged or returned; only the failure CLASS is.
async fn list_items<T: DeserializeOwned>(
    conn: &ClusterConnection,
    path: String,
    lp: &ListParams,
    timeout: Duration,
) -> Result<Vec<T>, ListFail> {
    let work = async {
        let body = fetch_capped(
            conn.client(),
            &path,
            CappedGet::List(lp),
            None,
            MAX_TOPOLOGY_LIST_BYTES,
        )
        .await
        .map_err(|e| match e {
            FetchError::Kube(kube::Error::Api(status)) if status.code == 403 => ListFail::Forbidden,
            _ => ListFail::Other,
        })?;
        let list: RawList<T> = serde_json::from_slice(&body).map_err(|_| ListFail::Other)?;
        if list
            .metadata
            .and_then(|m| m.next)
            .is_some_and(|token| !token.is_empty())
        {
            return Err(ListFail::Other);
        }
        let items = list.items.unwrap_or_default();
        if items.len() <= MAX_TOPOLOGY_LIST_ITEMS as usize {
            Ok(items)
        } else {
            Err(ListFail::Other)
        }
    };
    tokio::time::timeout(timeout, work)
        .await
        .unwrap_or(Err(ListFail::Other))
}

const MAX_NAME_CHARS: usize = 253;
const MAX_UID_CHARS: usize = 128;
const MAX_LABEL_KEY_CHARS: usize = 317;
const MAX_LABEL_VALUE_CHARS: usize = 253;
const MAX_PHASE_CHARS: usize = 32;

#[derive(Deserialize)]
#[serde(bound(deserialize = "T: Deserialize<'de>"))]
struct RawList<T> {
    // A missing `Option` field decodes as `None`; no `default` (it would add a
    // `T: Default` bound).
    metadata: Option<RawListMeta>,
    items: Option<Vec<T>>,
}

#[derive(Deserialize)]
struct RawListMeta {
    #[serde(default, rename = "continue")]
    next: Option<String>,
}

#[derive(Deserialize, Default)]
struct RawMeta {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    uid: Option<String>,
    #[serde(default)]
    labels: Option<BTreeMap<String, String>>,
    #[serde(default, rename = "ownerReferences")]
    owner_references: Option<Vec<RawOwner>>,
}

#[derive(Deserialize)]
struct RawOwner {
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    uid: Option<String>,
}

impl RawMeta {
    /// `None` = the name is not a valid DNS-1123 subdomain (hostile / garbage
    /// item: dropped, never shown).
    fn into_meta(self) -> Option<TopoMeta> {
        let name = self.name.filter(|n| is_dns1123_subdomain(n))?;
        let clean = |s: Option<String>, max: usize| s.map(|s| sanitize_capped(&s, max)).unwrap_or_default();
        Some(TopoMeta {
            uid: clean(self.uid, MAX_UID_CHARS),
            name,
            labels: clean_labels(self.labels),
            owners: self
                .owner_references
                .unwrap_or_default()
                .into_iter()
                .map(|o| TopoOwner {
                    kind: clean(o.kind, MAX_NAME_CHARS),
                    name: clean(o.name, MAX_NAME_CHARS),
                    uid: clean(o.uid, MAX_UID_CHARS),
                })
                .collect(),
        })
    }
}

fn clean_labels(labels: Option<BTreeMap<String, String>>) -> BTreeMap<String, String> {
    labels
        .unwrap_or_default()
        .into_iter()
        .map(|(k, v)| {
            (
                sanitize_capped(&k, MAX_LABEL_KEY_CHARS),
                sanitize_capped(&v, MAX_LABEL_VALUE_CHARS),
            )
        })
        .collect()
}

/// Workloads: only `metadata` is read.
#[derive(Deserialize)]
struct RawObject {
    #[serde(default)]
    metadata: Option<RawMeta>,
}

impl RawObject {
    fn into_meta(self) -> Option<TopoMeta> {
        self.metadata?.into_meta()
    }
}

#[derive(Deserialize)]
struct RawPod {
    #[serde(default)]
    metadata: Option<RawMeta>,
    #[serde(default)]
    status: Option<RawPodStatus>,
}

#[derive(Deserialize, Default)]
struct RawPodStatus {
    #[serde(default)]
    phase: Option<String>,
    #[serde(default)]
    conditions: Option<Vec<RawCondition>>,
}

#[derive(Deserialize)]
struct RawCondition {
    #[serde(default, rename = "type")]
    kind: Option<String>,
    #[serde(default)]
    status: Option<String>,
}

impl RawPod {
    fn into_pod(self) -> Option<TopoPod> {
        let meta = self.metadata?.into_meta()?;
        let status = self.status.unwrap_or_default();
        let ready = status
            .conditions
            .unwrap_or_default()
            .iter()
            .any(|c| c.kind.as_deref() == Some("Ready") && c.status.as_deref() == Some("True"));
        Some(TopoPod {
            meta,
            phase: status
                .phase
                .map(|p| sanitize_capped(&p, MAX_PHASE_CHARS))
                .unwrap_or_default(),
            ready,
        })
    }
}

#[derive(Deserialize)]
struct RawService {
    #[serde(default)]
    metadata: Option<RawMeta>,
    #[serde(default)]
    spec: Option<RawServiceSpec>,
}

#[derive(Deserialize, Default)]
struct RawServiceSpec {
    #[serde(default)]
    selector: Option<BTreeMap<String, String>>,
}

impl RawService {
    fn into_service(self) -> Option<TopoService> {
        let meta = self.metadata?.into_meta()?;
        Some(TopoService {
            meta,
            selector: clean_labels(self.spec.and_then(|s| s.selector)),
        })
    }
}

#[derive(Deserialize)]
struct RawIngress {
    #[serde(default)]
    metadata: Option<RawMeta>,
    #[serde(default)]
    spec: Option<RawIngressSpec>,
}

#[derive(Deserialize, Default)]
struct RawIngressSpec {
    #[serde(default, rename = "defaultBackend")]
    default_backend: Option<RawBackend>,
    #[serde(default)]
    rules: Option<Vec<RawRule>>,
}

#[derive(Deserialize)]
struct RawRule {
    #[serde(default)]
    http: Option<RawHttp>,
}

#[derive(Deserialize)]
struct RawHttp {
    #[serde(default)]
    paths: Option<Vec<RawPath>>,
}

#[derive(Deserialize)]
struct RawPath {
    #[serde(default)]
    backend: Option<RawBackend>,
}

#[derive(Deserialize)]
struct RawBackend {
    #[serde(default)]
    service: Option<RawBackendService>,
}

#[derive(Deserialize)]
struct RawBackendService {
    #[serde(default)]
    name: Option<String>,
}

impl RawBackend {
    fn service_name(self) -> Option<String> {
        self.service?.name
    }
}

impl RawIngress {
    fn into_ingress(self) -> Option<TopoIngress> {
        let meta = self.metadata?.into_meta()?;
        let spec = self.spec.unwrap_or_default();
        let mut backends: Vec<String> = Vec::new();
        backends.extend(spec.default_backend.and_then(RawBackend::service_name));
        for rule in spec.rules.unwrap_or_default() {
            for path in rule.http.and_then(|h| h.paths).unwrap_or_default() {
                backends.extend(path.backend.and_then(RawBackend::service_name));
            }
        }
        Some(TopoIngress {
            meta,
            backends: backends
                .iter()
                .map(|b| sanitize_capped(b, MAX_NAME_CHARS))
                .collect(),
        })
    }
}

/// Build the connected subgraph around `root` (rules: design.md §4).
///
/// # Errors
/// [`K8xError::IpcValidation`] naming `root`: invalid name (DNS-1123
/// subdomain ≤ 253) or no such object in `input`. Static text, never echoes
/// the name.
pub fn build_topology(input: &TopologyInput, root: &TopologyRoot) -> Result<Topology, K8xError> {
    if !is_dns1123_subdomain(&root.name) {
        return Err(root_error());
    }
    let g = Graph::new(input);
    let Some(&root_idx) = g.by_key.get(&(root.kind, root.name.as_str())) else {
        return Err(root_error());
    };

    // 1. Which objects are in the graph.
    let mut set: BTreeSet<usize> = BTreeSet::from([root_idx]);
    match root.kind {
        TopoKind::Service => g.add_pods_with_owners(&[root_idx], &mut set),
        TopoKind::Ingress => {
            let services = g.backend_services(root_idx);
            set.extend(services.iter().copied());
            g.add_pods_with_owners(&services, &mut set);
        }
        _ => {
            g.up(root_idx, &mut set);
            g.down(root_idx, &mut set);
            let pods_in: BTreeSet<usize> = set.iter().copied().filter(|&i| g.objs[i].pod.is_some()).collect();
            let services: Vec<usize> = g
                .of_kind(TopoKind::Service)
                .filter(|&s| g.selected_pods(s).iter().any(|p| pods_in.contains(p)))
                .collect();
            set.extend(services);
        }
    }
    if root.kind != TopoKind::Ingress {
        let ingresses: Vec<usize> = g
            .of_kind(TopoKind::Ingress)
            .filter(|&i| g.backend_services(i).iter().any(|s| set.contains(s)))
            .collect();
        set.extend(ingresses);
    }

    // 2. Edges between included objects (every edge goes to a higher layer).
    let mut edges: BTreeSet<(usize, usize, TopoEdgeKind)> = BTreeSet::new();
    for &i in &set {
        for &o in &g.owners[i] {
            if set.contains(&o) {
                edges.insert((o, i, TopoEdgeKind::Owns));
            }
        }
        match g.objs[i].kind {
            TopoKind::Service => {
                for p in g.selected_pods(i) {
                    if set.contains(&p) {
                        edges.insert((i, p, TopoEdgeKind::Selects));
                    }
                }
            }
            TopoKind::Ingress => {
                for s in g.backend_services(i) {
                    if set.contains(&s) {
                        edges.insert((i, s, TopoEdgeKind::Routes));
                    }
                }
            }
            _ => {}
        }
    }

    // 3. Health: pods judge themselves, everything else is the worst of its
    //    children (computed over the full connected graph, before any cap, so
    //    a dropped failing pod still colours its parents).
    //    F1 (O(N+E)): the edge set is walked ONCE into a flat list plus
    //    children / incident-edge adjacency; nothing below rescans `edges`.
    let edge_list: Vec<(usize, usize, TopoEdgeKind)> = edges.iter().copied().collect();
    let mut children: Vec<Vec<usize>> = vec![Vec::new(); g.objs.len()];
    let mut incident: Vec<Vec<usize>> = vec![Vec::new(); g.objs.len()];
    for (n, &(from, to, _)) in edge_list.iter().enumerate() {
        children[from].push(to);
        incident[from].push(n);
        incident[to].push(n);
    }
    let mut order: Vec<usize> = set.iter().copied().collect();
    order.sort_by_key(|&i| std::cmp::Reverse(g.objs[i].kind.layer()));
    let mut health: BTreeMap<usize, TopoHealth> = BTreeMap::new();
    for &i in &order {
        let h = match g.objs[i].pod {
            Some(p) => pod_health(p),
            None => children[i]
                .iter()
                .filter_map(|c| health.get(c))
                .copied()
                .max_by_key(|h| health_rank(*h))
                .unwrap_or(TopoHealth::Unknown),
        };
        health.insert(i, h);
    }

    // 4. Caps: pods first (largest name first, never the root), then — only
    //    if still over — any other non-root node, so the output is always
    //    bounded. `omitted` counts dropped pods only.
    let mut alive = set;
    let mut pod_pool: Vec<usize> = alive
        .iter()
        .copied()
        .filter(|&i| i != root_idx && g.objs[i].pod.is_some())
        .collect();
    pod_pool.sort_by(|&a, &b| g.objs[a].meta.name.cmp(&g.objs[b].meta.name));
    let mut other_pool: Vec<usize> = alive
        .iter()
        .copied()
        .filter(|&i| i != root_idx && g.objs[i].pod.is_none())
        .collect();
    other_pool.sort_by(|&a, &b| {
        (g.objs[a].kind.layer(), &g.objs[a].meta.name).cmp(&(g.objs[b].kind.layer(), &g.objs[b].meta.name))
    });
    let mut omitted: u32 = 0;
    let mut truncated = false;
    // F1: victims are removed one by one (same order as before) but each edge
    // dies at most once through the incident lists — no per-victim `retain`.
    let mut edge_alive = vec![true; edge_list.len()];
    let mut edge_count = edge_list.len();
    while alive.len() > MAX_TOPOLOGY_NODES || edge_count > MAX_TOPOLOGY_EDGES {
        let victim = if let Some(p) = pod_pool.pop() {
            omitted = omitted.saturating_add(1);
            p
        } else if let Some(o) = other_pool.pop() {
            o
        } else {
            break;
        };
        truncated = true;
        alive.remove(&victim);
        for &n in &incident[victim] {
            if edge_alive[n] {
                edge_alive[n] = false;
                edge_count -= 1;
            }
        }
    }
    let edges: Vec<(usize, usize, TopoEdgeKind)> = edge_list
        .iter()
        .zip(&edge_alive)
        .filter_map(|(e, &keep)| keep.then_some(*e))
        .collect();

    // 5. Deterministic output.
    let mut nodes: Vec<TopoNode> = alive
        .iter()
        .map(|&i| TopoNode {
            id: g.id(i),
            kind: g.objs[i].kind,
            name: g.objs[i].meta.name.clone(),
            layer: g.objs[i].kind.layer(),
            health: health.get(&i).copied().unwrap_or(TopoHealth::Unknown),
        })
        .collect();
    nodes.sort_by(|a, b| (a.layer, &a.id).cmp(&(b.layer, &b.id)));
    let mut out_edges: Vec<TopoEdge> = edges
        .iter()
        .map(|&(from, to, kind)| TopoEdge {
            from: g.id(from),
            to: g.id(to),
            kind,
        })
        .collect();
    out_edges.sort_by(|a, b| (&a.from, &a.to, a.kind).cmp(&(&b.from, &b.to, b.kind)));
    Ok(Topology {
        namespace: input.namespace.clone(),
        root: g.id(root_idx),
        nodes,
        edges: out_edges,
        truncated,
        omitted,
    })
}

fn pod_health(pod: &TopoPod) -> TopoHealth {
    match pod.phase.as_str() {
        "Succeeded" => TopoHealth::Ok,
        "Running" if pod.ready => TopoHealth::Ok,
        "Running" | "Pending" => TopoHealth::Warn,
        _ => TopoHealth::Bad,
    }
}

fn health_rank(h: TopoHealth) -> u8 {
    match h {
        TopoHealth::Unknown => 0,
        TopoHealth::Ok => 1,
        TopoHealth::Warn => 2,
        TopoHealth::Bad => 3,
    }
}

/// One object of the input, whatever its kind.
struct Obj<'a> {
    kind: TopoKind,
    meta: &'a TopoMeta,
    pod: Option<&'a TopoPod>,
    service: Option<&'a TopoService>,
    ingress: Option<&'a TopoIngress>,
}

/// Indexed view of a [`TopologyInput`]: objects sorted by (kind, name, uid) so
/// every derived order is independent of the input order.
struct Graph<'a> {
    objs: Vec<Obj<'a>>,
    by_key: BTreeMap<(TopoKind, &'a str), usize>,
    /// Owners (by uid, strictly lower layer) of each object.
    owners: Vec<Vec<usize>>,
    /// Inverse of `owners`.
    owned: Vec<Vec<usize>>,
}

impl<'a> Graph<'a> {
    fn new(input: &'a TopologyInput) -> Self {
        let mut objs: Vec<Obj<'a>> = Vec::new();
        for w in &input.workloads {
            if (2..=3).contains(&w.kind.layer()) {
                objs.push(Obj {
                    kind: w.kind,
                    meta: &w.meta,
                    pod: None,
                    service: None,
                    ingress: None,
                });
            }
        }
        for p in &input.pods {
            objs.push(Obj {
                kind: TopoKind::Pod,
                meta: &p.meta,
                pod: Some(p),
                service: None,
                ingress: None,
            });
        }
        for s in &input.services {
            objs.push(Obj {
                kind: TopoKind::Service,
                meta: &s.meta,
                pod: None,
                service: Some(s),
                ingress: None,
            });
        }
        for i in &input.ingresses {
            objs.push(Obj {
                kind: TopoKind::Ingress,
                meta: &i.meta,
                pod: None,
                service: None,
                ingress: Some(i),
            });
        }
        objs.sort_by(|a, b| (a.kind, &a.meta.name, &a.meta.uid).cmp(&(b.kind, &b.meta.name, &b.meta.uid)));
        objs.dedup_by(|b, a| a.kind == b.kind && a.meta.name == b.meta.name);
        let mut by_key = BTreeMap::new();
        let mut by_uid: BTreeMap<&str, usize> = BTreeMap::new();
        for (i, o) in objs.iter().enumerate() {
            by_key.insert((o.kind, o.meta.name.as_str()), i);
            if !o.meta.uid.is_empty() {
                by_uid.entry(o.meta.uid.as_str()).or_insert(i);
            }
        }
        let mut owners: Vec<Vec<usize>> = vec![Vec::new(); objs.len()];
        let mut owned: Vec<Vec<usize>> = vec![Vec::new(); objs.len()];
        for (i, o) in objs.iter().enumerate() {
            for r in &o.meta.owners {
                if let Some(&j) = by_uid.get(r.uid.as_str())
                    && objs[j].kind.layer() < o.kind.layer()
                    && !owners[i].contains(&j)
                {
                    owners[i].push(j);
                    owned[j].push(i);
                }
            }
        }
        Self {
            objs,
            by_key,
            owners,
            owned,
        }
    }

    fn id(&self, i: usize) -> String {
        format!("{}/{}", self.objs[i].kind.as_str(), self.objs[i].meta.name)
    }

    fn of_kind(&self, kind: TopoKind) -> impl Iterator<Item = usize> + '_ {
        (0..self.objs.len()).filter(move |&i| self.objs[i].kind == kind)
    }

    /// Add every owner (transitively) of `start`.
    fn up(&self, start: usize, out: &mut BTreeSet<usize>) {
        let mut seen: BTreeSet<usize> = BTreeSet::new();
        let mut stack = vec![start];
        while let Some(n) = stack.pop() {
            for &o in &self.owners[n] {
                if seen.insert(o) {
                    out.insert(o);
                    stack.push(o);
                }
            }
        }
    }

    /// Add every object owned (transitively) by `start`.
    fn down(&self, start: usize, out: &mut BTreeSet<usize>) {
        let mut seen: BTreeSet<usize> = BTreeSet::new();
        let mut stack = vec![start];
        while let Some(n) = stack.pop() {
            for &c in &self.owned[n] {
                if seen.insert(c) {
                    out.insert(c);
                    stack.push(c);
                }
            }
        }
    }

    /// Pods selected by Service `s` (an empty selector selects nothing).
    fn selected_pods(&self, s: usize) -> Vec<usize> {
        let Some(svc) = self.objs[s].service else {
            return Vec::new();
        };
        if svc.selector.is_empty() {
            return Vec::new();
        }
        self.of_kind(TopoKind::Pod)
            .filter(|&p| {
                svc.selector
                    .iter()
                    .all(|(k, v)| self.objs[p].meta.labels.get(k) == Some(v))
            })
            .collect()
    }

    /// Existing Services named by Ingress `i` (deduplicated, no ghosts).
    fn backend_services(&self, i: usize) -> Vec<usize> {
        let Some(ing) = self.objs[i].ingress else {
            return Vec::new();
        };
        let found: BTreeSet<usize> = ing
            .backends
            .iter()
            .filter_map(|b| self.by_key.get(&(TopoKind::Service, b.as_str())).copied())
            .collect();
        found.into_iter().collect()
    }

    /// For each Service in `services`: its selected pods and their owner chains.
    fn add_pods_with_owners(&self, services: &[usize], out: &mut BTreeSet<usize>) {
        for &s in services {
            for p in self.selected_pods(s) {
                out.insert(p);
                self.up(p, out);
            }
        }
    }
}
