//! CS-34-5a — endpoints of one Service from its EndpointSlices.
//!
//! STUB (planner, `[red]`): DTOs and signature frozen by
//! `openspec/changes/cs-34-inspector-ux/design.md` §34-5a; the body is the
//! implementer's. One capped LIST, 401/403 ⇒ `Forbidden` (never an empty list).

use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use serde::Serialize;

use crate::client::ClusterConnection;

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
    let _ = (conn, ns, service, timeout);
    Err(K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "cs-34-5a stub".to_owned(),
    })
}
