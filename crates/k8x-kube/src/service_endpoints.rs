//! CS-34-5a — endpoints of one Service from its EndpointSlices.
//!
//! DTOs and signature frozen by
//! `openspec/changes/cs-34-inspector-ux/design.md` §34-5a. One capped LIST,
//! 401/403 ⇒ `Forbidden` (never an empty list). Server text is never kept.

use std::collections::BTreeMap;
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use kube::api::ListParams;
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped, request_timeout, response_too_large};
use crate::error::map_kube_error;
use crate::logs::is_dns1123_label;
use crate::port_forward::{SERVICE_LIST_BODY_CAP, SERVICE_LIST_LIMIT};
use crate::resources::validate_namespace;
use crate::sanitize::sanitize_capped;

/// Default timeout for the LIST.
pub const SERVICE_ENDPOINTS_TIMEOUT: Duration = Duration::from_secs(10);
/// Rows kept after merge + dedupe (rest ⇒ `truncated`).
pub const SERVICE_ENDPOINTS_MAX: usize = 256;

/// Endpoints of one Service.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ServiceEndpoints {
    Listed {
        endpoints: Vec<EndpointRow>,
        truncated: bool,
    },
    /// The EndpointSlice LIST was refused (401/403).
    Forbidden,
}

/// One endpoint address.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EndpointRow {
    pub address: String,
    /// `conditions.ready`; absent counts as ready.
    pub ready: bool,
    /// `targetRef.name` when `targetRef.kind == "Pod"`.
    pub pod: Option<String>,
    pub node: Option<String>,
}

/// List the endpoints of `service` in `ns`.
///
/// # Errors
/// Validation (zero requests); non-401/403 API errors; response too large;
/// invalid response; timeout.
pub async fn get_service_endpoints(
    conn: &ClusterConnection,
    ns: &str,
    service: &str,
    timeout: Duration,
) -> Result<ServiceEndpoints, K8xError> {
    validate(ns, service)?;
    let path = format!("/apis/discovery.k8s.io/v1/namespaces/{ns}/endpointslices");
    let lp = ListParams::default()
        .labels(&format!("{SERVICE_NAME_LABEL}={service}"))
        .limit(SERVICE_LIST_LIMIT);
    let run = fetch_capped(
        conn.client(),
        &path,
        CappedGet::List(&lp),
        None,
        SERVICE_LIST_BODY_CAP,
    );
    let body = match tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
    {
        Ok(body) => body,
        Err(FetchError::Kube(kube::Error::Api(status)))
            if K8sErrorCode::from_u16(status.code).is_permission() =>
        {
            return Ok(ServiceEndpoints::Forbidden);
        }
        Err(FetchError::Kube(e)) => {
            return Err(map_kube_error(&e, "list", "endpointslices", Some(ns)));
        }
        Err(FetchError::TooLarge) => {
            return Err(response_too_large("endpointslices", SERVICE_LIST_BODY_CAP));
        }
        Err(FetchError::Read) => return Err(invalid_response()),
    };
    let wire: WireList = serde_json::from_slice(&body).map_err(|_| invalid_response())?;
    drop(body);
    Ok(merge(wire))
}

const SERVICE_NAME_LABEL: &str = "kubernetes.io/service-name";
const MAX_TEXT_CHARS: usize = 253;

/// Namespace is a path segment and the Service name a label-selector value:
/// both must be DNS-1123 labels (no `,`, `=`, `/`, …). Static message.
fn validate(ns: &str, service: &str) -> Result<(), K8xError> {
    if validate_namespace(ns).is_err() || !is_dns1123_label(service) {
        return Err(K8xError::IpcValidation(
            "invalid namespace or service name: both must be lowercase DNS-1123 labels".to_owned(),
        ));
    }
    Ok(())
}

fn invalid_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid response".to_owned(),
        hint: "the API server returned an unreadable response — retry; if it persists, \
               compare with `kubectl get` and check the server version"
            .to_owned(),
    }
}

// Narrow wire decode; deliberately no `Debug`.
#[derive(Default, Deserialize)]
#[serde(default)]
struct WireList {
    items: Vec<WireSlice>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct WireSlice {
    endpoints: Vec<WireEndpoint>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct WireEndpoint {
    addresses: Vec<String>,
    conditions: WireConditions,
    #[serde(rename = "targetRef")]
    target_ref: Option<WireTargetRef>,
    #[serde(rename = "nodeName")]
    node_name: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct WireConditions {
    ready: Option<bool>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct WireTargetRef {
    kind: Option<String>,
    name: Option<String>,
}

/// Merge all slices: one row per address (ready if any duplicate is ready,
/// first pod/node wins), sorted by address string, capped at the row max.
fn merge(wire: WireList) -> ServiceEndpoints {
    let mut rows: BTreeMap<String, EndpointRow> = BTreeMap::new();
    for ep in wire.items.into_iter().flat_map(|s| s.endpoints) {
        let ready = ep.conditions.ready.unwrap_or(true);
        let pod = ep
            .target_ref
            .filter(|t| t.kind.as_deref() == Some("Pod"))
            .and_then(|t| t.name)
            .map(|n| sanitize_capped(&n, MAX_TEXT_CHARS));
        let node = ep.node_name.map(|n| sanitize_capped(&n, MAX_TEXT_CHARS));
        for addr in ep.addresses {
            let address = sanitize_capped(&addr, MAX_TEXT_CHARS);
            let row = rows.entry(address.clone()).or_insert_with(|| EndpointRow {
                address,
                ready,
                pod: pod.clone(),
                node: node.clone(),
            });
            row.ready |= ready;
            if row.pod.is_none() {
                row.pod.clone_from(&pod);
            }
            if row.node.is_none() {
                row.node.clone_from(&node);
            }
        }
    }
    let truncated = rows.len() > SERVICE_ENDPOINTS_MAX;
    ServiceEndpoints::Listed {
        endpoints: rows.into_values().take(SERVICE_ENDPOINTS_MAX).collect(),
        truncated,
    }
}
