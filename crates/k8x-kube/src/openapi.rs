//! OpenAPI v3 -> bounded JSON Schema for one kind (CS-13, Zone B).
//!
//! STUB (planner, OpenSpec change `cs-13-monaco-schema`): signatures and
//! constants are frozen by `openspec/changes/cs-13-monaco-schema/design.md`
//! section 3; bodies are placeholders so the acceptance tests in
//! `tests/openapi.rs` compile and fail. The implementer replaces the bodies.
//!
//! Cluster-served schemas are untrusted (CRD authors): the output is an
//! allowlisted, size-bounded, self-contained draft-07 document with only
//! `#/definitions/...` references.

use std::time::Duration;

use serde::Serialize;

use k8x_core::K8xError;

use crate::client::ClusterConnection;

/// Whole fetch (index + one group-version document).
pub const SCHEMA_TIMEOUT: Duration = Duration::from_secs(20);
/// Body cap of `/openapi/v3`.
pub const MAX_OPENAPI_INDEX_BYTES: usize = 1024 * 1024;
/// Body cap of one `/openapi/v3/<group-version>` document.
pub const MAX_OPENAPI_DOC_BYTES: usize = 16 * 1024 * 1024;
/// Cap of the emitted `schema_json` (UTF-8 bytes).
pub const MAX_SCHEMA_BYTES: usize = 2 * 1024 * 1024;
/// Structural nesting cap (`$ref` edges are not followed inline).
pub const MAX_SCHEMA_DEPTH: usize = 64;
/// Cap of reachable `definitions`.
pub const MAX_SCHEMA_DEFINITIONS: usize = 512;
/// Cap of keys under one `properties`.
pub const MAX_SCHEMA_PROPERTIES: usize = 512;
/// Char cap of every emitted `description`.
pub const MAX_DESCRIPTION_CHARS: usize = 600;
/// Char cap of an emitted `pattern` (longer is dropped).
pub const MAX_PATTERN_CHARS: usize = 256;
/// `enum` with more values is dropped.
pub const MAX_ENUM_VALUES: usize = 256;

/// Outcome class of one schema request (wire, camelCase).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SchemaStatus {
    Available,
    Unavailable,
    TooLarge,
}

/// Why no schema is available (static tokens, never server text).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SchemaReason {
    /// Server has no OpenAPI v3 (pre-1.24) or the group-version is absent.
    NoOpenapi,
    /// The kind has no schema in the group-version document.
    KindNotFound,
    Forbidden,
    Timeout,
    /// Unparseable document.
    Invalid,
}

/// Self-contained schema of one kind (wire, camelCase).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KindSchema {
    pub status: SchemaStatus,
    pub reason: Option<SchemaReason>,
    /// Draft-07 JSON text; `Some` only when `status == Available`.
    pub schema_json: Option<String>,
    /// `true` when the schema name does not start with `io.k8s.` (a CRD or
    /// aggregated API).
    pub crd: bool,
    pub group: String,
    pub version: String,
    pub kind: String,
}

/// One entry of `/openapi/v3`: key such as `apis/apps/v1` and the validated
/// server-relative URL (`/openapi/v3/apis/apps/v1?hash=<alnum>`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenApiPath {
    pub key: String,
    pub url: String,
}

/// Key of a group-version in the index: core `api/v1`, else `apis/<g>/<v>`.
#[must_use]
pub fn gv_index_key(group: &str, version: &str) -> String {
    if group.is_empty() {
        format!("api/{version}")
    } else {
        format!("apis/{group}/{version}")
    }
}

/// Parse the `/openapi/v3` index. Entries whose URL is not a server-relative
/// `/openapi/v3/...` path (absolute URL, other prefix, `..`, hash outside
/// `[A-Za-z0-9]{1,128}`) are skipped.
///
/// # Errors
/// `K8s { Unknown, "invalid openapi response" }` on unparseable JSON.
pub fn parse_index(_body: &[u8]) -> Result<Vec<OpenApiPath>, K8xError> {
    Err(K8xError::IpcValidation("cs-13 stub: parse_index".into()))
}

/// Build the bounded schema of `group/version/kind` from one group-version
/// document. A missing kind is `Ok(Unavailable { KindNotFound })`, a result
/// over the caps is `Ok(TooLarge)`; only unparseable documents are `Err`.
///
/// # Errors
/// `K8s { Unknown, "invalid openapi response" }`.
pub fn schema_for_gvk(
    _doc: &[u8],
    _group: &str,
    _version: &str,
    _kind: &str,
) -> Result<KindSchema, K8xError> {
    Err(K8xError::IpcValidation("cs-13 stub: schema_for_gvk".into()))
}

/// Fetch index + document through `fetch_capped` and convert (slice 13-2).
///
/// # Errors
/// Mapped transport errors; Forbidden/NotFound/Timeout are folded into
/// `Ok(Unavailable { reason })` by the implementation.
pub async fn fetch_kind_schema(
    _conn: &ClusterConnection,
    _group: &str,
    _version: &str,
    _kind: &str,
    _timeout: Duration,
) -> Result<KindSchema, K8xError> {
    Err(K8xError::IpcValidation("cs-13 stub: fetch_kind_schema".into()))
}
