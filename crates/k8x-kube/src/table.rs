//! Generic resource table via the server-side Table API (CS-13a-1, Zone B).
//!
//! One page of any listable GVR — built-in or CRD — rendered by the API
//! server itself (`Accept: application/json;as=Table;v=v1;g=meta.k8s.io`):
//! the server applies the resource's printer columns (CRD
//! `additionalPrinterColumns` included), so k8x never downloads full objects
//! for a table (UXR-28 #4). Read-only: GET (list) only.
//!
//! Contract (openspec/changes/cs-13a-discovery-generic-table/design.md — frozen;
//! tests `crates/k8x-kube/tests/resource_table.rs`):
//!
//! - [`validate_table_request`] (pure, untrusted IPC input) — order and field
//!   names (camelCase, always present in the message): `clusterId` (non-blank,
//!   ≤ 253 chars) → `group` (`""` or DNS-1123 subdomain) → `version` (DNS-1035
//!   label) → `resource` (DNS-1123 label) → `allNamespaces` with a
//!   `namespace` ⇒ invalid (`allNamespaces`) → `namespace` (DNS-1123 label) →
//!   `labelSelector` / `fieldSelector` (`pod_table::validate_selector` rules:
//!   non-blank, ≤ 4096 bytes, no control chars) → `limit` (1..=[`MAX_PAGE_LIMIT`])
//!   → `continueToken` (non-empty, ≤ [`MAX_CONTINUE_LEN`] bytes, ASCII graphic
//!   only). Errors are `K8xError::IpcValidation`; the raw value is never
//!   echoed unescaped.
//! - [`plan_table_request`] (pure): the GVR must exist in the cluster's
//!   discovery (exact group/version/resource) ⇒ else `K8s { NotFound, reason:
//!   "resource type not found", hint }` (hint mentions refreshing the resource
//!   list); it must have the `list` verb ⇒ else `IpcValidation` containing
//!   `list`. Scope comes from discovery, never from the caller. Namespaced:
//!   `allNamespaces` ⇒ all namespaces; else `namespace` or the connection's
//!   default namespace (validated as a label). Cluster-scoped: namespace
//!   arguments are ignored (kubectl parity). Paths: core `/api/<v>/…`, others
//!   `/apis/<g>/<v>/…`; namespaced + ns ⇒ `…/namespaces/<ns>/<resource>`;
//!   otherwise `…/<resource>`. `gvr` = `"<g>/<v>/<r>"` (core: `"<v>/<r>"`,
//!   same as `WatchBatch.gvr`).
//! - [`parse_table`] (pure): body must be a JSON object with `kind == "Table"`
//!   ⇒ else `K8s { Unknown, reason: "invalid table response", hint }`.
//!   Columns: first [`MAX_TABLE_COLUMNS`] (`truncatedColumns` when more);
//!   `name` / `description` sanitized and capped like [`cell_text`] (… marker) at
//!   [`MAX_COLUMN_NAME_CHARS`] / [`MAX_COLUMN_DESCRIPTION_CHARS`]; `type` and
//!   `format` kept only when they are a lowercase ASCII word ≤ 32 chars (else
//!   `""`); negative/missing `priority` ⇒ 0. Rows: first `max_rows`
//!   (`truncatedRows` when more); `cells` padded with `null` / cut to the
//!   column count; each cell through [`cell_text`]. Row identity comes from
//!   `rows[].object.metadata` deserialized into a **narrow** struct (uid,
//!   name, namespace, resourceVersion, creationTimestamp only — labels,
//!   annotations (incl. `last-applied-configuration`), managedFields and any
//!   other field are never read into the wire type). `name` sanitized + capped
//!   253 chars (missing ⇒ `""`); `namespace` kept only if a DNS-1123 label;
//!   `uid` / `resourceVersion` kept only if ASCII graphic ≤ 64; `createdAt` =
//!   RFC 3339 of a parseable timestamp, else `null`. `continueToken`: server
//!   `metadata.continue`: missing or `""` ⇒ `null` (last page); otherwise kept only if ASCII graphic and ≤
//!   [`MAX_CONTINUE_LEN`] (otherwise dropped **and** `truncatedRows = true`);
//!   `remainingItemCount` saturates into `u32` (negative ⇒ `null`);
//!   `resourceVersion` like row rv.
//! - [`cell_text`] (pure): `null` ⇒ `None`; string ⇒ [`sanitize_text`];
//!   number ⇒ its JSON text; bool ⇒ `"true"`/`"false"`; array/object ⇒
//!   compact JSON then [`sanitize_text`]. Result capped at `max_chars` chars:
//!   longer ⇒ first `max_chars - 1` chars + [`CELL_TRUNCATION_MARKER`].
//! - [`sanitize_text`] (pure): `\t` `\n` `\r` ⇒ space; other C0, DEL, C1 and
//!   bidi controls U+202A–U+202E, U+2066–U+2069 ⇒ U+FFFD; everything else kept.
//! - [`list_table`]: validate ⇒ plan (0 requests on failure) ⇒ GET `plan.path`
//!   with `limit` (default [`DEFAULT_PAGE_LIMIT`]), `continue`, selectors as
//!   list params and [`ACCEPT_TABLE`] (no plain-JSON fallback: a server
//!   without Table support answers 406, it never sends full objects) ⇒ body
//!   ≤ [`MAX_TABLE_BYTES`] (`discovery::fetch_capped`; over ⇒ `response too
//!   large`) ⇒ [`parse_table`] with `max_rows = limit`. Bounded by `timeout`
//!   ⇒ `reason: "timeout"`. Error mapping: 406 ⇒ `K8s { Unknown, reason:
//!   "table not supported", hint }`; 410 ⇒ `K8s { Gone, reason: "Expired",
//!   hint }` (hint says to reload the table — continue token expired); 400 ⇒
//!   `pod_table::refine_selector_error` (selector hint); everything else
//!   `map_kube_error(err, "list", <resource>, ns)`. Never logs or echoes a
//!   body, a selector or a continue token.

use std::time::Duration;

use k8s_openapi::serde_json::Value;
use k8x_core::{K8sErrorCode, K8xError};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::discovery::ClusterDiscovery;

/// Bound for one page (send + body).
pub const TABLE_TIMEOUT: Duration = Duration::from_secs(30);
/// Cap per Table page body (500 rows incl. per-row metadata).
pub const MAX_TABLE_BYTES: usize = 16 * 1024 * 1024;
pub const DEFAULT_PAGE_LIMIT: u32 = 500;
pub const MAX_PAGE_LIMIT: u32 = 500;
pub const MAX_TABLE_COLUMNS: usize = 32;
pub const MAX_CELL_CHARS: usize = 256;
pub const MAX_COLUMN_NAME_CHARS: usize = 64;
pub const MAX_COLUMN_DESCRIPTION_CHARS: usize = 256;
pub const MAX_ROW_NAME_CHARS: usize = 253;
pub const MAX_CONTINUE_LEN: usize = 8192;
pub const CELL_TRUNCATION_MARKER: &str = "…";
pub const ACCEPT_TABLE: &str = "application/json;as=Table;v=v1;g=meta.k8s.io";

/// `resource_list_table` argument (wire, camelCase; untrusted).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TableListRequest {
    pub cluster_id: String,
    /// `""` = core group.
    pub group: String,
    pub version: String,
    pub resource: String,
    /// `None` + `!allNamespaces` ⇒ connection default namespace (namespaced kinds).
    pub namespace: Option<String>,
    pub all_namespaces: bool,
    pub label_selector: Option<String>,
    pub field_selector: Option<String>,
    /// Page size, 1..=500; `None` ⇒ 500.
    pub limit: Option<u32>,
    /// `continueToken` of the previous page.
    pub continue_token: Option<String>,
}

/// Resolved request (pure result of [`plan_table_request`]; not wire).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TablePlan {
    pub path: String,
    pub gvr: String,
    pub namespaced: bool,
    /// Effective namespace; `None` = all namespaces or cluster-scoped.
    pub namespace: Option<String>,
}

/// One server-side printer column (wire, camelCase).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TableColumn {
    pub name: String,
    /// OpenAPI type: `string`, `integer`, `number`, `boolean`, `date`, … (`""` if unusable).
    #[serde(rename = "type")]
    pub type_: String,
    /// e.g. `name`, `date` (`""` if none/unusable).
    pub format: String,
    /// 0 = default view; > 0 = wide only (`-o wide`).
    pub priority: u32,
    pub description: String,
}

/// One row (wire, camelCase). Identity + display cells only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TableRow {
    pub uid: Option<String>,
    pub name: String,
    pub namespace: Option<String>,
    pub resource_version: Option<String>,
    /// RFC 3339 `metadata.creationTimestamp`.
    pub created_at: Option<String>,
    /// One display string per column (`null` = no value).
    pub cells: Vec<Option<String>>,
}

/// One page of a generic resource table (wire, camelCase).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResourceTablePage {
    pub cluster_id: String,
    pub gvr: String,
    pub namespaced: bool,
    pub namespace: Option<String>,
    pub columns: Vec<TableColumn>,
    pub rows: Vec<TableRow>,
    pub continue_token: Option<String>,
    pub resource_version: Option<String>,
    pub remaining_item_count: Option<u32>,
    pub truncated_rows: bool,
    pub truncated_columns: bool,
}

/// Validate an untrusted request (module contract §validate).
///
/// # Errors
/// [`K8xError::IpcValidation`] naming the first bad field (camelCase).
pub fn validate_table_request(req: &TableListRequest) -> Result<(), K8xError> {
    // STUB (CS-13a-1 [red]).
    let _ = req;
    Err(K8xError::IpcValidation("not implemented".to_owned()))
}

/// Resolve the request against discovery (module contract §plan).
///
/// # Errors
/// `K8s { NotFound, "resource type not found" }`, `IpcValidation` (no `list`
/// verb, bad default namespace).
pub fn plan_table_request(
    discovery: &ClusterDiscovery,
    req: &TableListRequest,
    default_namespace: &str,
) -> Result<TablePlan, K8xError> {
    // STUB (CS-13a-1 [red]).
    let _ = (discovery, req, default_namespace);
    Err(K8xError::IpcValidation("not implemented".to_owned()))
}

/// Parse one Table body (module contract §parse).
///
/// # Errors
/// `K8s { Unknown, "invalid table response" }`.
pub fn parse_table(
    body: &[u8],
    plan: &TablePlan,
    cluster_id: &str,
    max_rows: usize,
) -> Result<ResourceTablePage, K8xError> {
    // STUB (CS-13a-1 [red]).
    let _ = (body, plan, cluster_id, max_rows);
    Err(invalid_table_response())
}

/// Display text of one cell (module contract §cell).
#[must_use]
pub fn cell_text(value: &Value, max_chars: usize) -> Option<String> {
    // STUB (CS-13a-1 [red]).
    let _ = (value, max_chars);
    None
}

/// Neutralize control/bidi characters (module contract §sanitize).
#[must_use]
pub fn sanitize_text(s: &str) -> String {
    // STUB (CS-13a-1 [red]).
    s.to_owned()
}

/// Fetch one page (module contract §list).
///
/// # Errors
/// Validation/plan errors (0 requests), timeout, mapped API errors,
/// `response too large`, `invalid table response`.
pub async fn list_table(
    conn: &ClusterConnection,
    discovery: &ClusterDiscovery,
    req: &TableListRequest,
    timeout: Duration,
) -> Result<ResourceTablePage, K8xError> {
    // STUB (CS-13a-1 [red]) — implementer replaces the body (use `discovery::fetch_capped`).
    let _ = (conn, discovery, req, timeout);
    Err(invalid_table_response())
}

/// Static error for an unusable Table payload (never carries server text).
pub(crate) fn invalid_table_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid table response".to_owned(),
        hint: "the API server returned an unusable table — retry; if it persists, \
               open the resource with `kubectl get` to compare"
            .to_owned(),
    }
}
