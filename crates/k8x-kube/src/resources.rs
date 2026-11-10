//! Resource listing — pods (CS-02, Zone B).
//!
//! Presentation-level DTOs only: never serialize raw cluster objects to
//! CLI/UI (threat model in the change design). Selector/limit are pushed to
//! the API server — no client-side filtering of unbounded lists.

use k8x_core::K8xError;
use serde::Serialize;

use crate::client::ClusterConnection;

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

/// kubectl-style pod table row (safe presentation DTO).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PodRow {
    pub name: String,
    pub namespace: String,
    /// "ready/total" containers, e.g. `"1/2"`.
    pub ready: String,
    /// kubectl-style status: Terminating > waiting reason > phase (+reason).
    pub status: String,
    pub restarts: u32,
    pub age_secs: Option<i64>,
    pub ip: Option<String>,
    pub node: Option<String>,
}

/// Pure mapping Pod → row. `now` is injected so age is testable.
///
/// Status precedence (design.md): deletionTimestamp → waiting reason →
/// phase; Failed/Succeeded with `status.reason` show the reason.
#[must_use]
pub fn pod_row(pod: &k8s_openapi::api::core::v1::Pod, now: chrono::DateTime<chrono::Utc>) -> PodRow {
    let _ = (pod, now);
    PodRow {
        name: "CS-02-stub".into(),
        namespace: String::new(),
        ready: "0/0".into(),
        status: String::new(),
        restarts: 0,
        age_secs: None,
        ip: None,
        node: None,
    }
}

/// List pods via the API server (selectors/limit pushed down).
///
/// # Errors
/// Mapped [`K8xError`] with actionable hint on API failures.
pub async fn list_pod_rows(conn: &ClusterConnection, req: &ListRequest) -> Result<Vec<PodRow>, K8xError> {
    let _ = (conn, req);
    Err(K8xError::K8s {
        code: k8x_core::K8sErrorCode::Unknown,
        reason: "CS-02 stub: list_pod_rows not implemented".into(),
        hint: String::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{TimeZone, Utc};
    use k8s_openapi::api::core::v1::Pod;
    use serde_json::json;

    fn now() -> chrono::DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 11, 10, 12, 0, 0).unwrap()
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
