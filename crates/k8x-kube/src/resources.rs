//! Resource listing — pods (CS-02, Zone B).
//!
//! Presentation-level DTOs only: never serialize raw cluster objects to
//! CLI/UI (threat model in the change design). Selector/limit are pushed to
//! the API server — no client-side filtering of unbounded lists.
//!
//! Time handling: k8s-openapi 0.29 uses `jiff` (`k8s_openapi::jiff` re-export),
//! NOT chrono — deviation recorded in the CS-02 design.md.

use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use kube::api::{Api, ListParams};
use serde::Serialize;

use k8x_core::K8xError;

use crate::client::ClusterConnection;
use crate::error::map_kube_error;
use crate::sanitize::sanitize_capped;

/// Query parameters for list operations (subset shared by list/watch).
#[derive(Debug, Clone, Default)]
pub struct ListRequest {
    /// `None` + `all_namespaces=false` → connection default namespace.
    pub namespace: Option<String>,
    pub all_namespaces: bool,
    pub label_selector: Option<String>,
    pub field_selector: Option<String>,
    pub limit: Option<u32>,
}

/// Char cap of [`PodRow::status`] (CS-H1c L8 —
/// openspec/changes/cs-h1c-error-body-cap/design.md §7, frozen).
pub const MAX_POD_STATUS_CHARS: usize = 64;
/// Char cap of every other free-text [`PodRow`] field (`name`, `namespace`,
/// `ip`, `node`) — CS-H1c L8.
pub const MAX_POD_TEXT_CHARS: usize = 253;

/// kubectl-style pod table row (safe presentation DTO).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodRow {
    pub name: String,
    pub namespace: String,
    /// "ready/total" containers, e.g. `"1/2"`.
    pub ready: String,
    /// kubectl-style status: Terminating > waiting reason > phase (+reason).
    pub status: String,
    pub restarts: u32,
    /// CS-05: specta forbids exporting BigInt-family types (i64) to TS; the
    /// override keeps the JSON wire value identical (`ageSecs: number|null`)
    /// while making `just gen-types` succeed. Rust logic keeps `i64`.
    #[specta(type = Option<i32>)]
    pub age_secs: Option<i64>,
    pub ip: Option<String>,
    pub node: Option<String>,
    /// CS-40: declared container ports (main containers only, capped at
    /// [`MAX_POD_PORTS`]). Absent on the wire when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[specta(optional)]
    pub ports: Vec<PodPortRow>,
    /// CS-40: main containers with their state (capped at
    /// [`MAX_POD_CONTAINERS`]). Absent on the wire when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[specta(optional)]
    pub containers: Vec<PodContainerRow>,
    /// CS-40: container kubectl would pick by default (wire: `defaultContainer`).
    #[specta(optional)]
    pub default_container: Option<String>,
}

/// Cap on [`PodRow::ports`] (CS-40 design §2).
pub const MAX_POD_PORTS: usize = 32;
/// Cap on [`PodRow::containers`] (CS-40 design §2).
pub const MAX_POD_CONTAINERS: usize = 16;

/// Transport protocol of a declared container port.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "UPPERCASE")]
pub enum PortProtocol {
    Tcp,
    Udp,
    Sctp,
}

/// One declared container port (safe presentation DTO).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodPortRow {
    pub container: String,
    #[specta(optional)]
    pub name: Option<String>,
    pub port: u16,
    pub protocol: PortProtocol,
}

/// Coarse container state for the row menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum PodContainerState {
    Running,
    Waiting,
    Terminated,
    Unknown,
}

/// One main container with its state (safe presentation DTO).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodContainerRow {
    pub name: String,
    pub state: PodContainerState,
}

/// Kubernetes accepts exactly these upper-case protocols; absent means TCP.
fn port_protocol(raw: Option<&str>) -> Option<PortProtocol> {
    match raw {
        None | Some("TCP") => Some(PortProtocol::Tcp),
        Some("UDP") => Some(PortProtocol::Udp),
        Some("SCTP") => Some(PortProtocol::Sctp),
        Some(_) => None,
    }
}

fn pod_ports(spec: Option<&k8s_openapi::api::core::v1::PodSpec>) -> Vec<PodPortRow> {
    let Some(spec) = spec else {
        return Vec::new();
    };
    spec.containers
        .iter()
        .flat_map(|c| {
            c.ports.iter().flatten().filter_map(move |p| {
                let port = u16::try_from(p.container_port).ok().filter(|n| *n != 0)?;
                let protocol = port_protocol(p.protocol.as_deref())?;
                Some(PodPortRow {
                    container: sanitize_capped(&c.name, MAX_POD_TEXT_CHARS),
                    name: p.name.as_deref().map(|n| sanitize_capped(n, MAX_POD_TEXT_CHARS)),
                    port,
                    protocol,
                })
            })
        })
        .take(MAX_POD_PORTS)
        .collect()
}

fn pod_containers(
    spec: Option<&k8s_openapi::api::core::v1::PodSpec>,
    cstatuses: &[k8s_openapi::api::core::v1::ContainerStatus],
) -> Vec<PodContainerRow> {
    let Some(spec) = spec else {
        return Vec::new();
    };
    spec.containers
        .iter()
        .take(MAX_POD_CONTAINERS)
        .map(|c| {
            let state = cstatuses
                .iter()
                .find(|s| s.name == c.name)
                .and_then(|s| s.state.as_ref())
                .map_or(PodContainerState::Unknown, |st| {
                    if st.running.is_some() {
                        PodContainerState::Running
                    } else if st.waiting.is_some() {
                        PodContainerState::Waiting
                    } else if st.terminated.is_some() {
                        PodContainerState::Terminated
                    } else {
                        PodContainerState::Unknown
                    }
                });
            PodContainerRow {
                name: sanitize_capped(&c.name, MAX_POD_TEXT_CHARS),
                state,
            }
        })
        .collect()
}

/// Annotation naming the container kubectl uses by default.
const DEFAULT_CONTAINER_ANNOTATION: &str = "kubectl.kubernetes.io/default-container";

fn pod_default_container(pod: &Pod, containers: &[PodContainerRow]) -> Option<String> {
    let annotated = pod
        .metadata
        .annotations
        .as_ref()
        .and_then(|a| a.get(DEFAULT_CONTAINER_ANNOTATION))
        .map(|v| sanitize_capped(v, MAX_POD_TEXT_CHARS))
        .filter(|v| containers.iter().any(|c| c.name == *v));
    annotated.or_else(|| containers.first().map(|c| c.name.clone()))
}

/// Pure mapping Pod → row. `now` is injected so age is testable.
///
/// Status precedence (design.md): deletionTimestamp → waiting reason →
/// phase; Failed/Succeeded with `status.reason` show the reason.
///
/// CS-H1c L8: every free-text field (`name`, `namespace`, `status`, `ip`,
/// `node`) goes through the shared [`sanitize_capped`] — cluster text may
/// carry terminal escapes (CLI `pods/status` injection); valid DNS-1123
/// values are unchanged.
#[must_use]
pub fn pod_row(pod: &Pod, now: Timestamp) -> PodRow {
    let meta = &pod.metadata;
    let status = pod.status.as_ref();
    let spec = pod.spec.as_ref();

    let containers_total = spec.map(|s| s.containers.len()).unwrap_or(0);
    let cstatuses = status
        .and_then(|s| s.container_statuses.as_ref())
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let ready_count = cstatuses.iter().filter(|c| c.ready).count();
    let restarts: u32 = cstatuses
        .iter()
        .map(|c| i64::from(c.restart_count).max(0) as u32)
        .sum();

    let status_str = if meta.deletion_timestamp.is_some() {
        "Terminating".to_owned()
    } else if let Some(reason) = cstatuses
        .iter()
        .find_map(|c| c.state.as_ref()?.waiting.as_ref()?.reason.clone())
    {
        reason
    } else {
        let phase = status
            .and_then(|s| s.phase.clone())
            .unwrap_or_else(|| "Unknown".to_owned());
        match status.and_then(|s| s.reason.clone()) {
            Some(reason) if phase == "Failed" || phase == "Succeeded" => reason,
            _ => phase,
        }
    };

    let age_secs = meta
        .creation_timestamp
        .as_ref()
        .map(|t| (now.as_second() - t.0.as_second()).max(0));

    let containers = pod_containers(spec, cstatuses);
    let default_container = pod_default_container(pod, &containers);

    PodRow {
        ports: pod_ports(spec),
        containers,
        default_container,
        name: meta.name.as_deref().map_or_else(
            || "<unnamed>".to_owned(),
            |n| sanitize_capped(n, MAX_POD_TEXT_CHARS),
        ),
        namespace: meta
            .namespace
            .as_deref()
            .map_or_else(String::new, |n| sanitize_capped(n, MAX_POD_TEXT_CHARS)),
        ready: format!("{ready_count}/{containers_total}"),
        status: sanitize_capped(&status_str, MAX_POD_STATUS_CHARS),
        restarts,
        age_secs,
        ip: status
            .and_then(|s| s.pod_ip.as_deref())
            .map(|ip| sanitize_capped(ip, MAX_POD_TEXT_CHARS)),
        node: spec
            .and_then(|s| s.node_name.as_deref())
            .map(|n| sanitize_capped(n, MAX_POD_TEXT_CHARS)),
    }
}

/// Validate a namespace name as an RFC 1123 label (security-reviewer M1).
///
/// # Errors
/// [`K8xError::IpcValidation`] when the name is not a valid label.
pub fn validate_namespace(ns: &str) -> Result<(), K8xError> {
    // kube-core builds `namespaces/{ns}/` without percent-encoding, so an
    // unchecked value could rewrite the request path (e.g. `default/secrets?`).
    const MAX_LABEL_LEN: usize = 63;
    let bytes = ns.as_bytes();
    let is_alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    let valid = !bytes.is_empty()
        && bytes.len() <= MAX_LABEL_LEN
        && bytes.iter().all(|&b| is_alnum(b) || b == b'-')
        && bytes.first().is_some_and(|&b| is_alnum(b))
        && bytes.last().is_some_and(|&b| is_alnum(b));
    if valid {
        return Ok(());
    }
    // Never echo the raw value (may hold control chars); show an escaped,
    // truncated preview only.
    let preview: String = ns.chars().take(64).flat_map(char::escape_default).collect();
    Err(K8xError::IpcValidation(format!(
        "invalid namespace \"{preview}\": must be a lowercase RFC 1123 label \
         (a-z, 0-9, '-', start/end alphanumeric, max {MAX_LABEL_LEN} chars)"
    )))
}

/// List pods via the API server (selectors/limit pushed down).
///
/// # Errors
/// Mapped [`K8xError`] with actionable hint on API failures.
pub async fn list_pod_rows(conn: &ClusterConnection, req: &ListRequest) -> Result<Vec<PodRow>, K8xError> {
    let client = conn.client().clone(); // Client is a cheap Arc clone
    let effective_ns: Option<String> = if req.all_namespaces {
        None
    } else {
        Some(
            req.namespace
                .clone()
                .unwrap_or_else(|| conn.default_namespace().to_owned()),
        )
    };

    if let Some(ns) = &effective_ns {
        validate_namespace(ns)?;
    }
    let pods: Api<Pod> = match &effective_ns {
        Some(ns) => Api::namespaced(client, ns),
        None => Api::all(client),
    };

    let mut lp = ListParams::default();
    if let Some(sel) = &req.label_selector {
        lp = lp.labels(sel);
    }
    if let Some(field) = &req.field_selector {
        lp = lp.fields(field);
    }
    if let Some(limit) = req.limit {
        lp = lp.limit(limit);
    }

    let list = pods
        .list(&lp)
        .await
        .map_err(|e| map_kube_error(&e, "list", "pods", effective_ns.as_deref()))?;

    let now = Timestamp::now();
    Ok(list.items.iter().map(|p| pod_row(p, now)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn now() -> Timestamp {
        "2026-11-10T12:00:00Z"
            .parse::<Timestamp>()
            .expect("test-only fixed timestamp")
    }

    fn pod_from(json: serde_json::Value) -> Pod {
        serde_json::from_value(json).expect("valid Pod JSON fixture")
    }

    #[test]
    fn pod_row_running() {
        let p = pod_from(json!({
            "metadata": {
                "name": "checkout-api-6b8d7f5c9-q8f2j",
                "namespace": "checkout",
                "creationTimestamp": "2026-11-10T11:00:00Z"
            },
            "spec": {
                "nodeName": "node-eu-1a-1",
                "containers": [{ "name": "api", "image": "acme/checkout:2.14.1" }]
            },
            "status": {
                "phase": "Running",
                "podIP": "10.244.3.18",
                "containerStatuses": [{
                    "name": "api", "ready": true, "restartCount": 0,
                    "state": { "running": { "startedAt": "2026-11-10T11:00:30Z" } }
                }]
            }
        }));
        let row = pod_row(&p, now());
        assert_eq!(row.name, "checkout-api-6b8d7f5c9-q8f2j");
        assert_eq!(row.namespace, "checkout");
        assert_eq!(row.ready, "1/1");
        assert_eq!(row.status, "Running");
        assert_eq!(row.restarts, 0);
        assert_eq!(row.age_secs, Some(3600));
        assert_eq!(row.ip.as_deref(), Some("10.244.3.18"));
        assert_eq!(row.node.as_deref(), Some("node-eu-1a-1"));
    }

    #[test]
    fn pod_row_crashloop_beats_phase() {
        let p = pod_from(json!({
            "metadata": { "name": "x2k9p", "namespace": "checkout" },
            "spec": { "containers": [{ "name": "a" }, { "name": "b" }] },
            "status": {
                "phase": "Running",
                "containerStatuses": [
                    { "name": "a", "ready": false, "restartCount": 3,
                      "state": { "waiting": { "reason": "CrashLoopBackOff" } } },
                    { "name": "b", "ready": true, "restartCount": 4,
                      "state": { "running": {} } }
                ]
            }
        }));
        let row = pod_row(&p, now());
        assert_eq!(row.status, "CrashLoopBackOff");
        assert_eq!(row.ready, "1/2");
        assert_eq!(row.restarts, 7);
    }

    #[test]
    fn pod_row_terminating_wins() {
        let p = pod_from(json!({
            "metadata": { "name": "gone-pod", "namespace": "ns1", "deletionTimestamp": "2026-11-10T11:59:00Z" },
            "spec": { "containers": [{ "name": "a" }] },
            "status": { "phase": "Running", "containerStatuses": [{ "name": "a", "ready": true, "restartCount": 0, "state": { "running": {} } }] }
        }));
        assert_eq!(pod_row(&p, now()).status, "Terminating");
    }

    #[test]
    fn pod_row_without_timestamp_or_status() {
        let p =
            pod_from(json!({ "metadata": { "name": "bare" }, "spec": { "containers": [{ "name": "a" }] } }));
        let row = pod_row(&p, now());
        assert_eq!(row.age_secs, None);
        assert_eq!(row.ready, "0/1");
        assert!(
            !row.status.is_empty(),
            "status must never be empty (fallback Unknown)"
        );
    }
}
