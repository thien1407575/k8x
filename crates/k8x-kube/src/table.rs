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
//! - [`sanitize_text`] (pure): the shared display policy
//!   ([`crate::sanitize::sanitize_display`]: line breaks/tab → space; control,
//!   bidi, invisible/format, variation-selector and tag chars → U+FFFD;
//!   everything else kept).
//! - [`list_table`]: validate ⇒ plan (0 requests on failure) ⇒ GET `plan.path`
//!   with `limit` (default [`DEFAULT_PAGE_LIMIT`]), `continue`, selectors as
//!   list params and [`ACCEPT_TABLE`] (no plain-JSON fallback: a server
//!   without Table support answers 406, it never sends full objects) ⇒ body
//!   ≤ [`MAX_TABLE_BYTES`] (`discovery::fetch_capped`; over ⇒ `response too
//!   large`) ⇒ [`parse_table`] with `max_rows = limit`. The body is read
//!   through `Client::send` with a k8x frame-level cap: 2xx ≤ the cap,
//!   4xx/5xx ≤ 64 KiB (`MAX_ERROR_BODY_BYTES`), classified by the HTTP status;
//!   kube-client never sees/logs these bodies. Bounded by `timeout`
//!   ⇒ `reason: "timeout"`. Error mapping: 406 ⇒ `K8s { Unknown, reason:
//!   "table not supported", hint }`; 410 ⇒ `K8s { Gone, reason: "Expired",
//!   hint }` (hint says to reload the table — continue token expired); 400 ⇒
//!   `pod_table::refine_selector_error` (selector hint); everything else
//!   `map_kube_error(err, "list", <resource>, ns)`. k8x never logs or echoes
//!   a body, a selector or a continue token; kube-client may log bodies (see
//!   above).

use std::marker::PhantomData;
use std::time::Duration;

use k8s_openapi::jiff::Timestamp;
use k8s_openapi::serde_json::Value;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::ListParams;
use serde::de::{self, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::discovery::{
    CappedGet, ClusterDiscovery, FetchError, fetch_capped, is_dns1035_label, request_timeout,
    response_too_large,
};
use crate::error::{map_kube_error, status_reason_token};
use crate::logs::{is_dns1123_label, is_dns1123_subdomain};
use crate::pod_table::{refine_selector_error, validate_selector};
use crate::sanitize::sanitize_capped;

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
    if req.cluster_id.trim().is_empty() || req.cluster_id.chars().count() > 253 {
        return Err(K8xError::IpcValidation(
            "`clusterId`: must be non-blank and at most 253 characters".to_owned(),
        ));
    }
    if !req.group.is_empty() && !is_dns1123_subdomain(&req.group) {
        return Err(K8xError::IpcValidation(
            "`group`: must be empty (core) or a DNS-1123 subdomain".to_owned(),
        ));
    }
    if !is_dns1035_label(&req.version) {
        return Err(K8xError::IpcValidation(
            "`version`: must be a DNS-1035 label (lowercase letter first, letters/digits/'-', at most 63 chars)"
                .to_owned(),
        ));
    }
    if !is_dns1123_label(&req.resource) {
        return Err(K8xError::IpcValidation(
            "`resource`: must be a DNS-1123 label (lowercase letters/digits/'-', at most 63 chars)"
                .to_owned(),
        ));
    }
    if req.all_namespaces && req.namespace.is_some() {
        return Err(K8xError::IpcValidation(
            "`allNamespaces`: cannot be combined with an explicit `namespace`".to_owned(),
        ));
    }
    if let Some(ns) = &req.namespace
        && !is_dns1123_label(ns)
    {
        return Err(K8xError::IpcValidation(
            "`namespace`: must be a DNS-1123 label (lowercase letters/digits/'-', at most 63 chars)"
                .to_owned(),
        ));
    }
    if let Some(selector) = &req.label_selector {
        validate_selector("labelSelector", selector)?;
    }
    if let Some(selector) = &req.field_selector {
        validate_selector("fieldSelector", selector)?;
    }
    if let Some(limit) = req.limit
        && !(1..=MAX_PAGE_LIMIT).contains(&limit)
    {
        return Err(K8xError::IpcValidation(format!(
            "`limit`: must be between 1 and {MAX_PAGE_LIMIT}"
        )));
    }
    if let Some(token) = &req.continue_token
        && !valid_continue_token(token)
    {
        return Err(K8xError::IpcValidation(format!(
            "`continueToken`: must be non-empty, at most {MAX_CONTINUE_LEN} bytes, ASCII graphic characters only"
        )));
    }
    Ok(())
}

/// Continue tokens are opaque server strings: non-empty, bounded, ASCII
/// graphic only (they travel in a URL query — never control/space/non-ASCII).
fn valid_continue_token(token: &str) -> bool {
    !token.is_empty() && token.len() <= MAX_CONTINUE_LEN && token.bytes().all(|b| b.is_ascii_graphic())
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
    let info = discovery
        .resources
        .iter()
        .find(|r| r.group == req.group && r.version == req.version && r.resource == req.resource)
        .ok_or_else(|| K8xError::K8s {
            code: K8sErrorCode::NotFound,
            reason: "resource type not found".to_owned(),
            hint: "this group/version/resource is not in the cluster's discovery — refresh the \
                   resource list (it may be a new CRD) and retry"
                .to_owned(),
        })?;
    if !info.verbs.iter().any(|v| v == "list") {
        return Err(K8xError::IpcValidation(
            "`resource`: this resource type does not support the `list` verb".to_owned(),
        ));
    }

    // Scope comes from discovery, never from the caller. Cluster-scoped kinds
    // ignore any namespace argument (kubectl parity).
    let namespace = if info.namespaced && !req.all_namespaces {
        let ns = req.namespace.as_deref().unwrap_or(default_namespace);
        if !is_dns1123_label(ns) {
            return Err(K8xError::IpcValidation(
                "`namespace`: the effective namespace must be a DNS-1123 label (lowercase \
                 letters/digits/'-', at most 63 chars)"
                    .to_owned(),
            ));
        }
        Some(ns.to_owned())
    } else {
        None
    };

    let prefix = if req.group.is_empty() {
        format!("/api/{}", req.version)
    } else {
        format!("/apis/{}/{}", req.group, req.version)
    };
    let path = match &namespace {
        Some(ns) => format!("{prefix}/namespaces/{ns}/{}", req.resource),
        None => format!("{prefix}/{}", req.resource),
    };
    let gvr = if req.group.is_empty() {
        format!("{}/{}", req.version, req.resource)
    } else {
        format!("{}/{}/{}", req.group, req.version, req.resource)
    };
    Ok(TablePlan {
        path,
        gvr,
        namespaced: info.namespaced,
        namespace,
    })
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
    let raw: RawTable = k8s_openapi::serde_json::from_slice(body).map_err(|_| invalid_table_response())?;
    if raw.kind != "Table" {
        return Err(invalid_table_response());
    }

    let raw_columns = raw.column_definitions.unwrap_or_default();
    let truncated_columns = raw_columns.overflow;
    let columns: Vec<TableColumn> = raw_columns
        .items
        .iter()
        .map(|c| TableColumn {
            name: sanitize_capped(&c.name, MAX_COLUMN_NAME_CHARS),
            type_: lowercase_word(&c.type_),
            format: lowercase_word(&c.format),
            priority: c.priority.0,
            description: sanitize_capped(&c.description, MAX_COLUMN_DESCRIPTION_CHARS),
        })
        .collect();

    let raw_rows = raw.rows.unwrap_or_default();
    let mut truncated_rows = raw_rows.overflow || raw_rows.items.len() > max_rows;
    let rows: Vec<TableRow> = raw_rows
        .items
        .iter()
        .take(max_rows)
        .map(|r| {
            let meta = r.object.as_ref().and_then(|o| o.metadata.as_ref());
            let mut cells: Vec<Option<String>> = r
                .cells
                .items
                .iter()
                .map(|c| c.0.clone())
                .take(columns.len())
                .collect();
            cells.resize(columns.len(), None);
            TableRow {
                uid: meta
                    .and_then(|m| m.uid.as_deref())
                    .filter(|s| is_short_ascii_graphic(s))
                    .map(str::to_owned),
                name: meta
                    .and_then(|m| m.name.as_deref())
                    .map(|n| sanitize_capped(n, MAX_ROW_NAME_CHARS))
                    .unwrap_or_default(),
                namespace: meta
                    .and_then(|m| m.namespace.as_deref())
                    .filter(|ns| is_dns1123_label(ns))
                    .map(str::to_owned),
                resource_version: meta
                    .and_then(|m| m.resource_version.as_deref())
                    .filter(|s| is_short_ascii_graphic(s))
                    .map(str::to_owned),
                created_at: meta
                    .and_then(|m| m.creation_timestamp.as_deref())
                    .and_then(|s| s.parse::<Timestamp>().ok())
                    .map(|t| t.to_string()),
                cells,
            }
        })
        .collect();

    let meta = raw.metadata.unwrap_or_default();
    let mut continue_token = None;
    if let Some(token) = meta.continue_token.as_deref()
        && !token.is_empty()
    {
        if valid_continue_token(token) {
            continue_token = Some(token.to_owned());
        } else {
            // An unusable continue token means we cannot reach the next page.
            truncated_rows = true;
        }
    }
    let remaining_item_count = meta.remaining_item_count.0;

    Ok(ResourceTablePage {
        cluster_id: cluster_id.to_owned(),
        gvr: plan.gvr.clone(),
        namespaced: plan.namespaced,
        namespace: plan.namespace.clone(),
        columns,
        rows,
        continue_token,
        resource_version: meta
            .resource_version
            .as_deref()
            .filter(|s| is_short_ascii_graphic(s))
            .map(str::to_owned),
        remaining_item_count,
        truncated_rows,
        truncated_columns,
    })
}

/// Display text of one cell (module contract §cell).
#[must_use]
pub fn cell_text(value: &Value, max_chars: usize) -> Option<String> {
    let text = match value {
        Value::Null => return None,
        Value::String(s) => sanitize_text(s),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        // Arrays/objects: compact JSON, then sanitized like any other text.
        other => sanitize_text(&other.to_string()),
    };
    Some(cap_chars(text, max_chars))
}

/// One Table cell decoded straight into its capped display text (CS-H1 item 2,
/// design.md §TableCell — frozen): the result equals
/// `cell_text(&value, MAX_CELL_CHARS)` for the same JSON (object keys in
/// document order — see design.md), but it is produced by a capped
/// compact-JSON writer: never an untyped JSON value tree, at most
/// `MAX_CELL_CHARS + 1` chars buffered, and once the buffer is full every
/// remaining nested element is drained with `IgnoredAny`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TableCell(pub Option<String>);

impl<'de> Deserialize<'de> for TableCell {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(TableCellVisitor)
    }
}

/// Buffer ceiling of the capped cell writer: one char past [`MAX_CELL_CHARS`]
/// is enough to know the text must be truncated (and to keep its first
/// `MAX_CELL_CHARS - 1` chars, which is all the capped result uses).
const CELL_BUF_CAP: usize = MAX_CELL_CHARS + 1;

/// Capped cell buffer with a running char counter (no re-counting: every
/// write is O(written), the whole cell O(cap)).
#[derive(Default)]
struct CapBuf {
    s: String,
    /// Number of chars in `s`.
    n: usize,
}

impl CapBuf {
    fn push(&mut self, c: char) {
        self.s.push(c);
        self.n += 1;
    }

    fn pop(&mut self) {
        if self.s.pop().is_some() {
            self.n -= 1;
        }
    }
}

/// Append `s` to `buf`, never growing it past [`CELL_BUF_CAP`] chars.
fn push_capped(buf: &mut CapBuf, s: &str) {
    let remaining = CELL_BUF_CAP.saturating_sub(buf.n);
    for c in s.chars().take(remaining) {
        buf.push(c);
    }
}

/// Top-level cell visitor: `null` ⇒ `None`; a string is sanitized directly
/// (no JSON quoting, like [`cell_text`]); scalars become their text; an
/// array/object is written as compact JSON into a capped buffer, then
/// sanitized and capped exactly like [`cell_text`].
struct TableCellVisitor;

impl<'de> Visitor<'de> for TableCellVisitor {
    type Value = TableCell;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a table cell")
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        Ok(TableCell(None))
    }

    fn visit_none<E>(self) -> Result<Self::Value, E> {
        Ok(TableCell(None))
    }

    fn visit_bool<E>(self, b: bool) -> Result<Self::Value, E> {
        Ok(TableCell(Some(b.to_string())))
    }

    fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E> {
        Ok(TableCell(Some(v.to_string())))
    }

    fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E> {
        Ok(TableCell(Some(v.to_string())))
    }

    fn visit_f64<E>(self, v: f64) -> Result<Self::Value, E> {
        Ok(TableCell(Some(f64_text(v))))
    }

    fn visit_str<E>(self, s: &str) -> Result<Self::Value, E> {
        Ok(TableCell(Some(sanitize_capped(s, MAX_CELL_CHARS))))
    }

    fn visit_string<E>(self, s: String) -> Result<Self::Value, E> {
        Ok(TableCell(Some(sanitize_capped(&s, MAX_CELL_CHARS))))
    }

    fn visit_seq<A>(self, seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut buf = CapBuf::default();
        write_seq(&mut buf, seq)?;
        Ok(TableCell(Some(sanitize_capped(&buf.s, MAX_CELL_CHARS))))
    }

    fn visit_map<A>(self, map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut buf = CapBuf::default();
        write_map(&mut buf, map)?;
        Ok(TableCell(Some(sanitize_capped(&buf.s, MAX_CELL_CHARS))))
    }
}

/// `f64` → its JSON text via `serde_json::Number` (same formatting as
/// [`cell_text`]); a non-finite value (never produced by JSON) falls back to
/// `null`.
fn f64_text(v: f64) -> String {
    k8s_openapi::serde_json::Number::from_f64(v)
        .map(|n| n.to_string())
        .unwrap_or_else(|| "null".to_owned())
}

/// Writes one nested JSON value into the shared capped buffer.
struct CellSeed<'a> {
    buf: &'a mut CapBuf,
}

impl<'de> serde::de::DeserializeSeed<'de> for CellSeed<'_> {
    type Value = ();

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(JsonValueVisitor { buf: self.buf })
    }
}

/// Nested-value visitor: compact JSON (strings escaped like `serde_json`,
/// object keys in document order), written into the capped buffer.
struct JsonValueVisitor<'a> {
    buf: &'a mut CapBuf,
}

impl<'de> Visitor<'de> for JsonValueVisitor<'_> {
    type Value = ();

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a JSON value")
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        push_capped(self.buf, "null");
        Ok(())
    }

    fn visit_bool<E>(self, b: bool) -> Result<Self::Value, E> {
        push_capped(self.buf, if b { "true" } else { "false" });
        Ok(())
    }

    fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E> {
        push_capped(self.buf, &v.to_string());
        Ok(())
    }

    fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E> {
        push_capped(self.buf, &v.to_string());
        Ok(())
    }

    fn visit_f64<E>(self, v: f64) -> Result<Self::Value, E> {
        push_capped(self.buf, &f64_text(v));
        Ok(())
    }

    fn visit_str<E>(self, s: &str) -> Result<Self::Value, E> {
        push_json_string(self.buf, s);
        Ok(())
    }

    fn visit_string<E>(self, s: String) -> Result<Self::Value, E> {
        push_json_string(self.buf, &s);
        Ok(())
    }

    fn visit_seq<A>(self, seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        write_seq(self.buf, seq)
    }

    fn visit_map<A>(self, map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        write_map(self.buf, map)
    }
}

/// Write a JSON string (quoted, escaped exactly like `serde_json`) into the
/// capped buffer. Only control chars `< 0x20`, `"` and `\` are escaped; other
/// characters (incl. non-ASCII) are written as-is and neutralized later by the
/// whole-buffer sanitize, matching `cell_text`.
fn push_json_string(buf: &mut CapBuf, s: &str) {
    push_capped(buf, "\"");
    for c in s.chars() {
        if buf.n >= CELL_BUF_CAP {
            break;
        }
        match c {
            '"' => push_capped(buf, "\\\""),
            '\\' => push_capped(buf, "\\\\"),
            '\t' => push_capped(buf, "\\t"),
            '\n' => push_capped(buf, "\\n"),
            '\r' => push_capped(buf, "\\r"),
            '\u{08}' => push_capped(buf, "\\b"),
            '\u{0c}' => push_capped(buf, "\\f"),
            c if (c as u32) < 0x20 => push_capped(buf, &format!("\\u{:04x}", c as u32)),
            c => {
                let remaining = CELL_BUF_CAP.saturating_sub(buf.n);
                if remaining > 0 {
                    buf.push(c);
                }
            }
        }
    }
    push_capped(buf, "\"");
}

/// Write `[e1,e2,…]`. Once the buffer reaches [`MAX_CELL_CHARS`], every
/// remaining element is drained with `IgnoredAny` (never materialised).
fn write_seq<'de, A>(buf: &mut CapBuf, mut seq: A) -> Result<(), A::Error>
where
    A: SeqAccess<'de>,
{
    push_capped(buf, "[");
    let mut first = true;
    loop {
        if buf.n >= MAX_CELL_CHARS {
            while seq.next_element::<IgnoredAny>()?.is_some() {}
            break;
        }
        if !first {
            push_capped(buf, ",");
        }
        match seq.next_element_seed(CellSeed { buf: &mut *buf })? {
            Some(()) => first = false,
            None => {
                if !first {
                    buf.pop(); // drop the separator we added ahead of the element
                }
                break;
            }
        }
    }
    push_capped(buf, "]");
    Ok(())
}

/// Write `{k1:v1,k2:v2,…}` with keys in document order; same drain-past-cap
/// behaviour as [`write_seq`].
fn write_map<'de, A>(buf: &mut CapBuf, mut map: A) -> Result<(), A::Error>
where
    A: MapAccess<'de>,
{
    push_capped(buf, "{");
    let mut first = true;
    loop {
        if buf.n >= MAX_CELL_CHARS {
            while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
            break;
        }
        if !first {
            push_capped(buf, ",");
        }
        match map.next_key_seed(CellSeed { buf: &mut *buf })? {
            Some(()) => {
                first = false;
                push_capped(buf, ":");
                map.next_value_seed(CellSeed { buf: &mut *buf })?;
            }
            None => {
                if !first {
                    buf.pop(); // drop the separator we added ahead of the entry
                }
                break;
            }
        }
    }
    push_capped(buf, "}");
    Ok(())
}

/// The shared display policy (module contract §sanitize).
#[must_use]
pub fn sanitize_text(s: &str) -> String {
    crate::sanitize::sanitize_display(s)
}

/// Cap by chars (not bytes): longer ⇒ first `max - 1` chars + the marker.
fn cap_chars(s: String, max: usize) -> String {
    if max == 0 {
        return String::new();
    }
    if s.chars().count() <= max {
        return s;
    }
    let mut out: String = s.chars().take(max - 1).collect();
    out.push_str(CELL_TRUNCATION_MARKER);
    out
}

/// `type`/`format` are kept only when a lowercase ASCII word ≤ 32 chars.
fn lowercase_word(s: &str) -> String {
    if !s.is_empty() && s.len() <= 32 && s.bytes().all(|b| b.is_ascii_lowercase()) {
        s.to_owned()
    } else {
        String::new()
    }
}

/// uid / resourceVersion: non-empty ASCII graphic, ≤ 64 bytes.
fn is_short_ascii_graphic(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_graphic())
}

// ---------------------------------------------------------------------------
// Raw wire shapes — narrow on purpose: everything not listed here (labels,
// annotations incl. last-applied-configuration, managedFields, ownerReferences,
// full object bodies) is skipped by serde and never reaches the wire types.
// Counts are capped DURING deserialization via `BoundedVec`.
// ---------------------------------------------------------------------------

/// A `Vec` whose length is capped while deserializing: elements beyond `CAP`
/// are drained with `IgnoredAny` (no allocation) and flagged as `overflow`.
#[derive(Debug)]
struct BoundedVec<T, const CAP: usize> {
    items: Vec<T>,
    overflow: bool,
}

impl<T, const CAP: usize> Default for BoundedVec<T, CAP> {
    fn default() -> Self {
        Self {
            items: Vec::new(),
            overflow: false,
        }
    }
}

impl<'de, T: Deserialize<'de>, const CAP: usize> Deserialize<'de> for BoundedVec<T, CAP> {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(BoundedVecVisitor::<T, CAP>(PhantomData))
    }
}

struct BoundedVecVisitor<T, const CAP: usize>(PhantomData<T>);

impl<'de, T: Deserialize<'de>, const CAP: usize> Visitor<'de> for BoundedVecVisitor<T, CAP> {
    type Value = BoundedVec<T, CAP>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an array of at most {CAP} elements")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut items = Vec::new();
        let mut overflow = false;
        loop {
            if items.len() >= CAP {
                // Overflow only when an element actually exists beyond the cap
                // (exactly CAP elements is a full, non-truncated collection).
                if seq.next_element::<IgnoredAny>()?.is_some() {
                    overflow = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                }
                break;
            }
            match seq.next_element::<T>()? {
                Some(item) => items.push(item),
                None => break,
            }
        }
        Ok(BoundedVec { items, overflow })
    }
}

#[derive(Deserialize)]
struct RawTable {
    kind: String,
    #[serde(default)]
    metadata: Option<RawListMeta>,
    #[serde(default, rename = "columnDefinitions")]
    column_definitions: Option<BoundedVec<RawColumn, MAX_TABLE_COLUMNS>>,
    #[serde(default)]
    rows: Option<BoundedVec<RawRow, { MAX_PAGE_LIMIT as usize }>>,
}

#[derive(Deserialize)]
struct RawColumn {
    #[serde(default)]
    name: String,
    #[serde(default, rename = "type")]
    type_: String,
    #[serde(default)]
    format: String,
    /// Integer-only visitor: an out-of-range or non-integer value can never
    /// fail the whole page (CS-H1 — no `Value`).
    #[serde(default)]
    priority: Priority,
    #[serde(default)]
    description: String,
}

#[derive(Deserialize)]
struct RawRow {
    #[serde(default)]
    cells: BoundedVec<TableCell, MAX_TABLE_COLUMNS>,
    #[serde(default)]
    object: Option<RawObject>,
}

#[derive(Deserialize)]
struct RawObject {
    #[serde(default)]
    metadata: Option<RawRowMeta>,
}

/// Row identity only — every other metadata field is skipped by serde.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRowMeta {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    namespace: Option<String>,
    #[serde(default)]
    uid: Option<String>,
    #[serde(default)]
    resource_version: Option<String>,
    #[serde(default)]
    creation_timestamp: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawListMeta {
    #[serde(default, rename = "continue")]
    continue_token: Option<String>,
    #[serde(default)]
    resource_version: Option<String>,
    /// Integer-only visitor: negative ⇒ `None`, > u32::MAX saturates, any
    /// non-integer ⇒ `None` (CS-H1 — no `Value`).
    #[serde(default)]
    remaining_item_count: RemainingCount,
}

/// `columnDefinitions[].priority`: a positive integer saturates into `u32`;
/// every other JSON shape (float, string, bool, null, array, object) is 0.
/// Arrays/objects are drained with `IgnoredAny` — never a page failure.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct Priority(u32);

impl<'de> Deserialize<'de> for Priority {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(PriorityVisitor)
    }
}

struct PriorityVisitor;

impl PriorityVisitor {
    fn zero<E>(self) -> Result<Priority, E> {
        Ok(Priority(0))
    }
}

impl<'de> Visitor<'de> for PriorityVisitor {
    type Value = Priority;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a column priority")
    }

    fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E> {
        Ok(Priority(u32::try_from(v).unwrap_or(u32::MAX)))
    }

    fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E> {
        Ok(Priority(if v > 0 {
            u32::try_from(v).unwrap_or(u32::MAX)
        } else {
            0
        }))
    }

    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        self.zero()
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        self.zero()
    }

    fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
        self.zero()
    }

    fn visit_string<E>(self, _: String) -> Result<Self::Value, E> {
        self.zero()
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        self.zero()
    }

    fn visit_none<E>(self) -> Result<Self::Value, E> {
        self.zero()
    }

    fn visit_some<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(self)
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        self.zero()
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        self.zero()
    }
}

/// `metadata.remainingItemCount`: a non-negative integer saturates into
/// `u32`; every other JSON shape is `None`. Arrays/objects are drained.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct RemainingCount(Option<u32>);

impl<'de> Deserialize<'de> for RemainingCount {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(RemainingCountVisitor)
    }
}

struct RemainingCountVisitor;

impl RemainingCountVisitor {
    fn none<E>(self) -> Result<RemainingCount, E> {
        Ok(RemainingCount(None))
    }
}

impl<'de> Visitor<'de> for RemainingCountVisitor {
    type Value = RemainingCount;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a remaining item count")
    }

    fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E> {
        Ok(RemainingCount(Some(u32::try_from(v).unwrap_or(u32::MAX))))
    }

    fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E> {
        Ok(RemainingCount(if v >= 0 {
            Some(u32::try_from(v).unwrap_or(u32::MAX))
        } else {
            None
        }))
    }

    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        self.none()
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        self.none()
    }

    fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
        self.none()
    }

    fn visit_string<E>(self, _: String) -> Result<Self::Value, E> {
        self.none()
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        self.none()
    }

    fn visit_none<E>(self) -> Result<Self::Value, E> {
        self.none()
    }

    fn visit_some<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(self)
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        self.none()
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        self.none()
    }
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
    // Pure validation + planning first: 0 requests on any failure.
    validate_table_request(req)?;
    let plan = plan_table_request(discovery, req, conn.default_namespace())?;
    let limit = req.limit.unwrap_or(DEFAULT_PAGE_LIMIT);
    let lp = ListParams {
        label_selector: req.label_selector.clone(),
        field_selector: req.field_selector.clone(),
        limit: Some(limit),
        continue_token: req.continue_token.clone(),
        ..Default::default()
    };
    let run = async {
        let body = fetch_capped(
            conn.client(),
            &plan.path,
            CappedGet::List(&lp),
            Some(ACCEPT_TABLE),
            MAX_TABLE_BYTES,
        )
        .await
        .map_err(|e| table_fetch_error(e, &plan, &req.resource))?;
        parse_table(&body, &plan, &req.cluster_id, limit as usize)
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
}

/// Map a [`fetch_capped`] failure of a Table GET (static reasons only).
fn table_fetch_error(err: FetchError, plan: &TablePlan, resource: &str) -> K8xError {
    match err {
        FetchError::Kube(e) => table_api_error(&e, plan, resource),
        FetchError::TooLarge => response_too_large("table page", MAX_TABLE_BYTES),
        FetchError::Read => invalid_table_response(),
    }
}

/// Table-specific API error mapping (module contract §list). Only the standard
/// `Status.reason` token is ever used — never the server `message`.
fn table_api_error(err: &kube::Error, plan: &TablePlan, resource: &str) -> K8xError {
    if let kube::Error::Api(status) = err {
        match status.code {
            406 => {
                return K8xError::K8s {
                    code: K8sErrorCode::Unknown,
                    reason: "table not supported".to_owned(),
                    hint: "the API server does not serve server-side tables for this resource — \
                           compare with `kubectl get` and check the server version"
                        .to_owned(),
                };
            }
            410 => {
                return K8xError::K8s {
                    code: K8sErrorCode::Gone,
                    reason: status_reason_token(&status.reason)
                        .map_or_else(|| "Expired".to_owned(), str::to_owned),
                    hint: "the continue token expired — reload the table from the first page".to_owned(),
                };
            }
            400 => {
                return refine_selector_error(map_kube_error(
                    err,
                    "list",
                    resource,
                    plan.namespace.as_deref(),
                ));
            }
            _ => {}
        }
    }
    map_kube_error(err, "list", resource, plan.namespace.as_deref())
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
