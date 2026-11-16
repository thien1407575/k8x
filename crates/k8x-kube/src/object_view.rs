//! CS-21 slice 21-2b — object view + events for the generic inspector panel
//! (Zone B). Contract: `openspec/changes/cs-21-nav-inspector/design.md`
//! ("21-2b Backend"), red tests in `tests/object_view.rs`.
//!
//! STUB (21-2b.1 kickoff): the signatures are frozen; both functions return a
//! static error until 21-2b.2 implements them. Read-only: GET / list only.

use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use serde::Serialize;

use crate::client::ClusterConnection;
use crate::events::ResourceEvents;
use crate::manifest::ResourceRef;

/// Wire payload of `resource_object_view`.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ObjectView {
    /// Compact JSON of the normalized object (Secret values masked).
    pub json: String,
    pub kind: String,
    pub api_version: String,
    /// A Secret document was masked.
    pub masked: bool,
    /// `json` was cut to the text cap.
    pub truncated: bool,
}

impl std::fmt::Debug for ObjectView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ObjectView")
            .field("kind", &self.kind)
            .field("api_version", &self.api_version)
            .field("masked", &self.masked)
            .field("truncated", &self.truncated)
            .finish_non_exhaustive()
    }
}

/// GET one object (any GVR) and return it as masked, capped, compact JSON.
///
/// # Errors
/// Stub: always `K8s { Unknown, "not implemented" }`.
pub async fn view_object(
    _conn: &ClusterConnection,
    _target: &ResourceRef,
    _timeout: Duration,
) -> Result<ObjectView, K8xError> {
    Err(not_implemented())
}

/// List the events of one object of any kind (cluster-scoped included).
///
/// `kind` comes from discovery (gvr -> kind) in the app layer, never from the
/// UI and never by GETting the object (OQ1); it is still validated here.
///
/// # Errors
/// Stub: always `K8s { Unknown, "not implemented" }`.
pub async fn object_events(
    _conn: &ClusterConnection,
    _target: &ResourceRef,
    _kind: &str,
    _timeout: Duration,
) -> Result<ResourceEvents, K8xError> {
    Err(not_implemented())
}

fn not_implemented() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "object view is not implemented yet".to_owned(),
    }
}
