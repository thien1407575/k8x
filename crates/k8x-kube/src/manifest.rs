//! Manifest view / dry-run / server-side apply (CS-09-1, Zone B).
//!
//! Frozen contract: openspec/changes/cs-09-yaml-apply/design.md §3 — pinned by
//! `crates/k8x-kube/tests/manifest.rs`. Read the design before coding; this
//! header is the summary.
//!
//! - [`ResourceRef`] names ONE object by group/version/resource, namespace
//!   and name. kube-core does not percent-encode path segments, so every
//!   field is validated before a path is built (T1).
//! - [`view_manifest`]: ONE capped GET (`discovery::fetch_capped`, cap
//!   [`MAX_MANIFEST_RESPONSE_BYTES`]); [`normalize_for_display`] strips
//!   [`DISPLAY_STRIPPED_METADATA`] and, for Secrets, masks every value of
//!   `data` / `stringData` and the [`LAST_APPLIED_ANNOTATION`] with
//!   [`SECRET_MASK`] (keys kept); rendered by [`render_manifest`].
//! - [`ManifestSession::dry_run`]: validate → [`parse_manifest_text`] →
//!   [`prepare_apply_body`] → capped GET of the live object → ONE capped
//!   `PATCH ?dryRun=All&fieldManager=k8x&fieldValidation=Strict` (+ `force=true`
//!   only when the request says so) with `Content-Type:
//!   application/apply-patch+yaml` → a single-use apply ticket bound to the
//!   window, the cluster, the target, the exact body and the `force` flag.
//! - [`ManifestSession::apply`]: takes (consumes) the ticket and sends the SAME
//!   body with the SAME `force` flag, without `dryRun`.
//! - 409 with `FieldManagerConflict` causes ⇒ `Conflict` (field + manager
//!   name only); 422 ⇒ `Invalid` (field + cause type token only). The server
//!   `message` is NEVER echoed; parser errors are static text + line/column.
//! - Secrets are view-only: dry-run/apply of a target whose GVR is core
//!   `v1/secrets`, or of a document whose `kind` is `Secret`, is refused before
//!   any request.
//! - Never log document text, request/response bodies, URLs or tokens;
//!   `Debug` of every type holding document text is manual and omits it.
//!   This crate has no tracing dependency: the IPC glue (`k8x-app::manifest`)
//!   logs ids/GVR/counts only.
//!
//! Wire format (design D1/Q1): CS-09-1 renders and parses pretty JSON — valid
//! YAML 1.2 and a valid `application/apply-patch+yaml` body — so the wire stays
//! unchanged when a YAML codec is approved.

use std::collections::HashMap;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

use http_body::Body as _;
use k8x_core::echo::escaped_preview;
use k8x_core::{K8sErrorCode, K8xError};
use kube::core::params::{Patch, PatchParams, ValidationDirective};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped, request_timeout, response_too_large};
use crate::error::{MAX_ERROR_BODY_BYTES, map_kube_error, status_reason_token};
use crate::logs::{is_dns1123_label, is_dns1123_subdomain};
use crate::resources::validate_namespace;
use crate::sanitize::{REPLACEMENT_CHAR, neutralize_char, sanitize_capped};

/// One timeout bounding send + body read (+ decode) of each request.
pub const MANIFEST_TIMEOUT: Duration = Duration::from_secs(15);
/// Cap on a 2xx body (GET object, dry-run/apply result) — CS-08b-2 precedent.
pub const MAX_MANIFEST_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
/// Cap on the edited document text (UTF-8 bytes), checked before parsing; a
/// rendered object larger than this is shown read-only (`editable: false`).
pub const MAX_MANIFEST_TEXT_BYTES: usize = 1024 * 1024;
/// Deepest object/array nesting accepted in an edited document.
pub const MAX_MANIFEST_DEPTH: usize = 64;
/// Most YAML nodes (keys, values, sequence items) accepted in an edited
/// document: the saphyr `Budget::max_nodes` (CS-09b; frozen). Above what 1 MiB
/// of valid block YAML can hold, so an editable view always dry-runs.
pub const MAX_MANIFEST_NODES: usize = 500_000;
/// SSA field manager of every k8x write.
pub const FIELD_MANAGER: &str = "k8x";
/// Replacement for every masked Secret value (not base64 — a masked value can
/// never be applied by accident).
pub const SECRET_MASK: &str = "<masked>";
/// Client-side-apply annotation; on Secrets it carries the plaintext data.
pub const LAST_APPLIED_ANNOTATION: &str = "kubectl.kubernetes.io/last-applied-configuration";
/// `metadata` keys removed for display (view, dry-run `live`/`result`, apply `text`).
pub const DISPLAY_STRIPPED_METADATA: [&str; 2] = ["managedFields", "resourceVersion"];
/// `metadata` keys removed from the apply body (plus top-level `status`).
pub const APPLY_STRIPPED_METADATA: [&str; 8] = [
    "managedFields",
    "resourceVersion",
    "uid",
    "creationTimestamp",
    "generation",
    "selfLink",
    "deletionTimestamp",
    "deletionGracePeriodSeconds",
];
/// Most conflicts / invalid causes returned (extra ones dropped).
pub const MAX_CONFLICTS: usize = 64;
pub const MAX_INVALID_CAUSES: usize = 64;
/// Longest field path kept (chars, sanitized + capped).
pub const MAX_FIELD_PATH_CHARS: usize = 512;
/// Longest field-manager name kept (kube-apiserver limit).
pub const MAX_MANAGER_CHARS: usize = 128;
/// Ticket ids are `m-<n>`.
pub const TICKET_ID_PREFIX: &str = "m-";
pub const MAX_TICKET_ID_LEN: usize = 64;
pub const MANIFEST_TICKET_TTL: Duration = Duration::from_secs(10 * 60);
pub const MANIFEST_TICKETS_PER_WINDOW_CAP: usize = 4;
pub const MANIFEST_TICKETS_CAP: usize = 16;
pub const MAX_CLUSTER_ID_CHARS: usize = 253;
/// Longest object name (path segment) accepted.
pub const MAX_OBJECT_NAME_LEN: usize = 253;

/// One object, addressed by GVR. Untrusted (IPC).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResourceRef {
    /// `""` = core group.
    pub group: String,
    pub version: String,
    /// Plural resource name (`pods`, `configmaps`, `deployments`, …).
    pub resource: String,
    /// `None` = cluster-scoped.
    pub namespace: Option<String>,
    pub name: String,
}

impl ResourceRef {
    /// group `""` or DNS-1123 subdomain ≤ 253; version and resource DNS-1123
    /// labels; namespace (when `Some`) via `resources::validate_namespace`;
    /// name 1..=[`MAX_OBJECT_NAME_LEN`] bytes of ASCII graphic chars without
    /// `/` `%` `?` `#` `\`, and not `.` / `..`. `IpcValidation` naming the
    /// field (`group` | `version` | `resource` | `namespace` | `name`); never
    /// echoes control characters.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] naming the first invalid field.
    pub fn validate(&self) -> Result<(), K8xError> {
        if !self.group.is_empty() && !is_dns1123_subdomain(&self.group) {
            return Err(field_error(
                "group",
                &self.group,
                "must be empty (core group) or a lowercase DNS-1123 subdomain (max 253 chars)",
            ));
        }
        if !is_dns1123_label(&self.version) {
            return Err(field_error(
                "version",
                &self.version,
                "must be a DNS-1123 label (lowercase letters/digits or '-', start/end alphanumeric, max 63 chars)",
            ));
        }
        if !is_dns1123_label(&self.resource) {
            return Err(field_error(
                "resource",
                &self.resource,
                "must be a DNS-1123 label (lowercase letters/digits or '-', start/end alphanumeric, max 63 chars)",
            ));
        }
        if let Some(ns) = &self.namespace {
            validate_namespace(ns)?;
        }
        validate_object_name(&self.name)
    }

    /// `/api/<v>` (core) or `/apis/<g>/<v>`, then `/namespaces/<ns>` when
    /// namespaced, then `/<resource>` (no trailing name). Call after
    /// [`Self::validate`].
    #[must_use]
    pub fn collection_path(&self) -> String {
        let mut path = if self.group.is_empty() {
            format!("/api/{}", self.version)
        } else {
            format!("/apis/{}/{}", self.group, self.version)
        };
        if let Some(ns) = &self.namespace {
            path.push_str(&format!("/namespaces/{ns}"));
        }
        path.push_str(&format!("/{}", self.resource));
        path
    }

    /// `v1` (core) or `<group>/<version>`.
    #[must_use]
    pub fn api_version(&self) -> String {
        if self.group.is_empty() {
            self.version.clone()
        } else {
            format!("{}/{}", self.group, self.version)
        }
    }

    /// Core `v1` `secrets` (path-based; never trusts the document).
    #[must_use]
    pub fn is_secret(&self) -> bool {
        self.group.is_empty() && self.version == "v1" && self.resource == "secrets"
    }
}

/// Text format of every manifest string on the wire. CS-09-1 emits `json`
/// (valid YAML 1.2 and a valid `apply-patch+yaml` body); `yaml` once the
/// maintainer approves a YAML codec (design Q1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ManifestFormat {
    Json,
    Yaml,
}

/// Result of `resource_manifest_view`.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ManifestView {
    /// Normalized, rendered object (Secrets masked).
    pub text: String,
    pub format: ManifestFormat,
    /// `true` when Secret values were masked.
    pub masked: bool,
    /// `false` for Secrets and for texts over [`MAX_MANIFEST_TEXT_BYTES`].
    pub editable: bool,
    /// Sanitized `kind` / `apiVersion` of the object (≤ 253 chars).
    pub kind: String,
    pub api_version: String,
}

impl std::fmt::Debug for ManifestView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ManifestView")
            .field("text_bytes", &self.text.len())
            .field("format", &self.format)
            .field("masked", &self.masked)
            .field("editable", &self.editable)
            .finish_non_exhaustive()
    }
}

/// Argument of `resource_manifest_dry_run`. Untrusted.
#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManifestDryRunRequest {
    pub cluster_id: String,
    pub target: ResourceRef,
    /// Edited document (JSON or — after Q1 — YAML), ≤ [`MAX_MANIFEST_TEXT_BYTES`].
    pub text: String,
    /// `true` only after the user confirmed overriding field owners.
    pub force: bool,
}

impl ManifestDryRunRequest {
    /// `clusterId` non-blank ≤ [`MAX_CLUSTER_ID_CHARS`] chars, then
    /// `target.validate()`, then `text` ≤ [`MAX_MANIFEST_TEXT_BYTES`] bytes
    /// (`IpcValidation` naming `text` and the MiB limit).
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] naming the first invalid field.
    pub fn validate(&self) -> Result<(), K8xError> {
        if self.cluster_id.trim().is_empty() {
            return Err(K8xError::IpcValidation(
                "`clusterId` must not be empty — connect a cluster and retry".to_owned(),
            ));
        }
        if self.cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
            return Err(K8xError::IpcValidation(format!(
                "`clusterId` is too long (max {MAX_CLUSTER_ID_CHARS} chars) — use a valid context name"
            )));
        }
        self.target.validate()?;
        if self.text.len() > MAX_MANIFEST_TEXT_BYTES {
            return Err(text_too_large());
        }
        Ok(())
    }
}

impl std::fmt::Debug for ManifestDryRunRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ManifestDryRunRequest")
            .field("cluster_id", &self.cluster_id)
            .field("target", &self.target)
            .field("text_bytes", &self.text.len())
            .field("force", &self.force)
            .finish()
    }
}

/// Argument of `resource_manifest_apply`. Untrusted.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManifestApplyRequest {
    pub cluster_id: String,
    pub ticket_id: String,
}

/// One SSA field conflict (409 `FieldManagerConflict` cause).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FieldConflict {
    /// Manager named in the cause (`conflict with "<manager>" …`), when it is
    /// a printable-ASCII token without quotes/backslash ≤ [`MAX_MANAGER_CHARS`].
    pub manager: Option<String>,
    /// `causes[].field`, sanitized, ≤ [`MAX_FIELD_PATH_CHARS`] chars.
    pub field: String,
}

/// One 422 cause: field path + cause type token (never the message).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct InvalidCause {
    pub field: Option<String>,
    /// `causes[].reason` token (`FieldValueInvalid`, …) or `"Invalid"`.
    pub reason: String,
}

/// Result of `resource_manifest_dry_run`.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum DryRunOutcome {
    /// Dry-run accepted: diff `live` → `result`, apply with `ticketId`.
    Ready {
        #[serde(rename = "ticketId")]
        ticket_id: String,
        live: String,
        result: String,
        format: ManifestFormat,
        /// `false` when the normalized result equals the normalized live object.
        changed: bool,
        /// Echo of the request flag (the ticket applies with the same flag).
        force: bool,
    },
    /// 409 field-manager conflicts (only when `force == false`). No ticket.
    Conflict { conflicts: Vec<FieldConflict> },
    /// 422: the edited document is invalid. No ticket.
    Invalid { causes: Vec<InvalidCause> },
}

impl std::fmt::Debug for DryRunOutcome {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Ready {
                ticket_id,
                changed,
                force,
                ..
            } => f
                .debug_struct("Ready")
                .field("ticket_id", ticket_id)
                .field("changed", changed)
                .field("force", force)
                .finish_non_exhaustive(),
            Self::Conflict { conflicts } => f.debug_struct("Conflict").field("conflicts", conflicts).finish(),
            Self::Invalid { causes } => f.debug_struct("Invalid").field("causes", causes).finish(),
        }
    }
}

/// Result of `resource_manifest_apply` (the ticket is consumed in every case).
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum ApplyOutcome {
    /// Applied; `text` = normalized object returned by the server.
    Applied {
        text: String,
        format: ManifestFormat,
    },
    /// 409 field-manager conflicts (the object changed after the dry-run).
    Conflict {
        conflicts: Vec<FieldConflict>,
    },
    Invalid {
        causes: Vec<InvalidCause>,
    },
}

impl std::fmt::Debug for ApplyOutcome {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Applied { format, .. } => f
                .debug_struct("Applied")
                .field("format", format)
                .finish_non_exhaustive(),
            Self::Conflict { conflicts } => f.debug_struct("Conflict").field("conflicts", conflicts).finish(),
            Self::Invalid { causes } => f.debug_struct("Invalid").field("causes", causes).finish(),
        }
    }
}

/// Parse an edited document: size cap (before parsing), exactly ONE document,
/// a JSON object at the top level, depth ≤ [`MAX_MANIFEST_DEPTH`]. Errors are
/// `IpcValidation` with static text (+ `line L, column C` when known) — never
/// the parser's Display (it echoes values / source snippets).
///
/// # Errors
/// [`K8xError::IpcValidation`].
pub fn parse_manifest_text(text: &str) -> Result<serde_json::Value, K8xError> {
    // Size BEFORE parsing: a huge input must never reach the parser (T5).
    if text.len() > MAX_MANIFEST_TEXT_BYTES {
        return Err(text_too_large());
    }
    // serde_json accepts exactly one JSON document (trailing content errors).
    let value: Value = serde_json::from_str(text).map_err(|e| {
        K8xError::IpcValidation(format!(
            "invalid manifest document: expected one JSON object (line {}, column {})",
            e.line(),
            e.column()
        ))
    })?;
    if !value.is_object() {
        return Err(K8xError::IpcValidation(
            "invalid manifest document: the top level must be a single JSON object".to_owned(),
        ));
    }
    if exceeds_depth(&value, MAX_MANIFEST_DEPTH) {
        return Err(K8xError::IpcValidation(format!(
            "invalid manifest document: nesting is deeper than {MAX_MANIFEST_DEPTH} levels — flatten the document and retry"
        )));
    }
    Ok(value)
}

/// Render a normalized object in the wire [`ManifestFormat`] (CS-09-1: pretty
/// JSON, 2-space indent). Every char that `sanitize::neutralize_char` maps to
/// U+FFFD, plus U+2028/U+2029, is written as a `\uXXXX` escape (lossless:
/// `parse_manifest_text(render(v)) == v`).
///
/// # Errors
/// `K8s{Unknown, "response too large"}` when the text exceeds
/// [`MAX_MANIFEST_RESPONSE_BYTES`].
pub fn render_manifest(value: &serde_json::Value) -> Result<String, K8xError> {
    let pretty = serde_json::to_string_pretty(value).map_err(|_| invalid_response())?;
    // Structural characters of pretty JSON are plain ASCII; every char that
    // needs neutralizing can only occur INSIDE a string literal, so a whole-
    // text scan is safe and lossless (D12). `\t`/`\n`/`\r` are already escaped
    // by serde_json; U+2028/U+2029 and everything `neutralize_char` maps to
    // U+FFFD are escaped here (surrogate pairs above U+FFFF).
    let mut out = String::with_capacity(pretty.len());
    for c in pretty.chars() {
        if needs_escape(c) {
            let cp = u32::from(c);
            if cp > 0xFFFF {
                let v = cp - 0x10000;
                out.push_str(&format!(
                    "\\u{:04x}\\u{:04x}",
                    0xD800 + (v >> 10),
                    0xDC00 + (v & 0x3FF)
                ));
            } else {
                out.push_str(&format!("\\u{cp:04x}"));
            }
        } else {
            out.push(c);
        }
    }
    if out.len() > MAX_MANIFEST_RESPONSE_BYTES {
        return Err(response_too_large("manifest", MAX_MANIFEST_RESPONSE_BYTES));
    }
    Ok(out)
}

/// Display normalization (in place): remove [`DISPLAY_STRIPPED_METADATA`];
/// when `target.is_secret()` OR the object is `v1`/`Secret`, replace every
/// value of `data` and `stringData` and the [`LAST_APPLIED_ANNOTATION`]
/// value with [`SECRET_MASK`]. Returns `true` when it masked (Secret).
pub fn normalize_for_display(target: &ResourceRef, value: &mut serde_json::Value) -> bool {
    if let Some(meta) = value.get_mut("metadata").and_then(Value::as_object_mut) {
        for key in DISPLAY_STRIPPED_METADATA {
            meta.remove(key);
        }
    }
    let secret_document = value.get("apiVersion").and_then(Value::as_str) == Some("v1")
        && value.get("kind").and_then(Value::as_str) == Some("Secret");
    let masked = target.is_secret() || secret_document;
    if masked {
        for key in ["data", "stringData"] {
            if let Some(obj) = value.get_mut(key).and_then(Value::as_object_mut) {
                for v in obj.values_mut() {
                    *v = Value::String(SECRET_MASK.to_owned());
                }
            }
        }
        if let Some(annotations) = value
            .get_mut("metadata")
            .and_then(Value::as_object_mut)
            .and_then(|m| m.get_mut("annotations"))
            .and_then(Value::as_object_mut)
            && annotations.contains_key(LAST_APPLIED_ANNOTATION)
        {
            annotations.insert(
                LAST_APPLIED_ANNOTATION.to_owned(),
                Value::String(SECRET_MASK.to_owned()),
            );
        }
    }
    masked
}

/// Build the SSA body from a parsed document: refuse Secrets (target GVR or
/// document `kind == "Secret"`); require `apiVersion == target.api_version()`,
/// a non-empty `kind`, `metadata.name == target.name`; `metadata.namespace`
/// absent ⇒ set to the target's, different ⇒ error (cluster-scoped target:
/// must be absent); remove [`APPLY_STRIPPED_METADATA`] and top-level `status`.
///
/// # Errors
/// [`K8xError::IpcValidation`] naming the offending field (`kind`,
/// `apiVersion`, `metadata.name`, `metadata.namespace`) or "Secrets are view-only".
pub fn prepare_apply_body(
    target: &ResourceRef,
    mut doc: serde_json::Value,
) -> Result<serde_json::Value, K8xError> {
    if target.is_secret() {
        return Err(secrets_view_only());
    }
    let kind = doc.get("kind").and_then(Value::as_str).unwrap_or_default();
    if kind.is_empty() {
        return Err(field_error("kind", "", "must be a non-empty string"));
    }
    if kind == "Secret" {
        return Err(secrets_view_only());
    }
    let api_version = doc.get("apiVersion").and_then(Value::as_str).unwrap_or_default();
    if api_version != target.api_version() {
        return Err(field_error(
            "apiVersion",
            api_version,
            "must match the target's apiVersion",
        ));
    }
    let meta = doc
        .get_mut("metadata")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| field_error("metadata.name", "", "metadata with the object name is required"))?;
    let name = meta.get("name").and_then(Value::as_str).unwrap_or_default();
    if name != target.name {
        return Err(field_error("metadata.name", name, "must match the target name"));
    }
    let doc_ns = meta.get("namespace").and_then(Value::as_str);
    match (&target.namespace, doc_ns) {
        (Some(ns), None) => {
            meta.insert("namespace".to_owned(), Value::String(ns.clone()));
        }
        (Some(ns), Some(doc_ns)) if doc_ns == ns => {}
        (Some(_), Some(doc_ns)) => {
            return Err(field_error(
                "metadata.namespace",
                doc_ns,
                "must match the target namespace",
            ));
        }
        (None, None) => {}
        (None, Some(doc_ns)) => {
            return Err(field_error(
                "metadata.namespace",
                doc_ns,
                "must be absent for a cluster-scoped target",
            ));
        }
    }
    for key in APPLY_STRIPPED_METADATA {
        meta.remove(key);
    }
    if let Some(obj) = doc.as_object_mut() {
        obj.remove("status");
    }
    Ok(doc)
}

/// GET one object (capped) and return its normalized rendering.
///
/// # Errors
/// Validation (zero requests); `map_kube_error(.., "get", <resource>, ns)` for
/// API errors (static hint, no server message); `response too large`;
/// `invalid response`; `timeout`.
pub async fn view_manifest(
    conn: &ClusterConnection,
    target: &ResourceRef,
    timeout: Duration,
) -> Result<ManifestView, K8xError> {
    // Pure validation first: zero requests on any failure (T1).
    target.validate()?;
    let run = async {
        let body = fetch_capped(
            conn.client(),
            &target.collection_path(),
            CappedGet::Get(&target.name),
            None,
            MAX_MANIFEST_RESPONSE_BYTES,
        )
        .await
        .map_err(|e| get_fetch_error(e, target))?;
        // A full object is needed (generic editor) — the size cap bounds
        // memory; there is no narrow decode here (design R4).
        let mut value: Value = serde_json::from_slice(&body).map_err(|_| invalid_response())?;
        let masked = normalize_for_display(target, &mut value);
        let kind = sanitize_capped(
            value.get("kind").and_then(Value::as_str).unwrap_or_default(),
            MAX_OBJECT_NAME_LEN,
        );
        let api_version = sanitize_capped(
            value
                .get("apiVersion")
                .and_then(Value::as_str)
                .unwrap_or_default(),
            MAX_OBJECT_NAME_LEN,
        );
        let text = render_manifest(&value)?;
        Ok(ManifestView {
            editable: !masked && text.len() <= MAX_MANIFEST_TEXT_BYTES,
            text,
            format: ManifestFormat::Json,
            masked,
            kind,
            api_version,
        })
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
}

/// Window + cluster that own a ticket.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestOwner {
    pub window_label: String,
    pub cluster_id: String,
}

/// Ticket limits (`Default` = the constants).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ManifestLimits {
    pub tickets_per_window: usize,
    pub tickets_total: usize,
    pub ticket_ttl: Duration,
}

impl Default for ManifestLimits {
    fn default() -> Self {
        Self {
            tickets_per_window: MANIFEST_TICKETS_PER_WINDOW_CAP,
            tickets_total: MANIFEST_TICKETS_CAP,
            ticket_ttl: MANIFEST_TICKET_TTL,
        }
    }
}

/// Single-use apply tickets (one per successful dry-run). Over a cap the
/// OLDEST ticket of the same window (then process-wide) is evicted. Bodies
/// are stored as compact JSON bytes (≤ ~1 MiB each).
pub struct ManifestSession {
    limits: ManifestLimits,
    store: Mutex<TicketStore>,
}

impl std::fmt::Debug for ManifestSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Manual on purpose: ticket bodies are document text — never printed.
        f.debug_struct("ManifestSession")
            .field("limits", &self.limits)
            .field("tickets", &self.len())
            .finish()
    }
}

impl Default for ManifestSession {
    fn default() -> Self {
        Self {
            limits: ManifestLimits::default(),
            store: Mutex::new(TicketStore::default()),
        }
    }
}

impl ManifestSession {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_limits(limits: ManifestLimits) -> Self {
        Self {
            limits,
            store: Mutex::new(TicketStore::default()),
        }
    }

    /// See module doc. `owner.cluster_id` must equal `request.cluster_id`
    /// (else `IpcValidation`, zero requests).
    ///
    /// # Errors
    /// Validation / Secret refusal (zero requests); mapped API errors
    /// (`map_kube_error(.., "patch", <resource>, ns)` for the PATCH, `"get"`
    /// for the live GET); `response too large`; `timeout`.
    pub async fn dry_run(
        &self,
        conn: &Arc<ClusterConnection>,
        owner: ManifestOwner,
        request: &ManifestDryRunRequest,
        timeout: Duration,
    ) -> Result<DryRunOutcome, K8xError> {
        // Everything below is pure until the live GET: refusals send nothing.
        request.validate()?;
        if owner.cluster_id != request.cluster_id {
            return Err(K8xError::IpcValidation(
                "`clusterId` does not match this window's cluster — reopen the manifest and retry".to_owned(),
            ));
        }
        let target = &request.target;
        if target.is_secret() {
            return Err(secrets_view_only());
        }
        let doc = parse_manifest_text(&request.text)?;
        let body = prepare_apply_body(target, doc)?;
        // Captured before any await: a window reload / cluster close during
        // the GET + PATCH makes `issue_ticket` refuse (L1, M1).
        let epochs = self.epochs(&owner);

        // ONE capped GET of the live object (its own timeout budget).
        let get = async {
            let bytes = fetch_capped(
                conn.client(),
                &target.collection_path(),
                CappedGet::Get(&target.name),
                None,
                MAX_MANIFEST_RESPONSE_BYTES,
            )
            .await
            .map_err(|e| get_fetch_error(e, target))?;
            serde_json::from_slice::<Value>(&bytes).map_err(|_| invalid_response())
        };
        let mut live = tokio::time::timeout(timeout, get)
            .await
            .map_err(|_| request_timeout())??;

        // ONE capped SSA PATCH with dryRun=All (its own timeout budget).
        let patch = async {
            let reply = patch_capped(conn.client(), target, &body, true, request.force).await?;
            interpret_patch(reply, target)
        };
        let outcome = tokio::time::timeout(timeout, patch)
            .await
            .map_err(|_| request_timeout())??;
        let mut result = match outcome {
            Patched::Object(value) => value,
            Patched::Conflict(conflicts) => return Ok(DryRunOutcome::Conflict { conflicts }),
            Patched::Invalid(causes) => return Ok(DryRunOutcome::Invalid { causes }),
        };

        // Both diff sides go through the SAME normalization (D4).
        normalize_for_display(target, &mut live);
        normalize_for_display(target, &mut result);
        let changed = live != result;
        let live_text = render_manifest(&live)?;
        let result_text = render_manifest(&result)?;
        let body_bytes = serde_json::to_vec(&body).map_err(|_| invalid_response())?;
        let ticket_id = self.issue_ticket(&owner, conn, epochs, target, body_bytes, request.force)?;
        Ok(DryRunOutcome::Ready {
            ticket_id,
            live: live_text,
            result: result_text,
            format: ManifestFormat::Json,
            changed,
            force: request.force,
        })
    }

    /// Consume the ticket (owner window + `request.cluster_id` must match,
    /// not expired — else the SAME `IpcValidation` "unknown or expired apply
    /// ticket", zero requests) and apply its body with its `force` flag.
    ///
    /// # Errors
    /// As [`Self::dry_run`].
    pub async fn apply(
        &self,
        conn: &Arc<ClusterConnection>,
        window_label: &str,
        request: &ManifestApplyRequest,
        timeout: Duration,
    ) -> Result<ApplyOutcome, K8xError> {
        validate_ticket_id(&request.ticket_id)?;
        // Take (consume) the ticket under the lock; refusals keep it. Every
        // attempt with a valid ticket consumes it — even a failing PATCH (D8).
        let ticket = {
            let mut store = lock(&self.store);
            let Some(pos) = store.tickets.iter().position(|t| t.id == request.ticket_id) else {
                return Err(unknown_ticket());
            };
            let t = &store.tickets[pos];
            if t.created.elapsed() >= self.limits.ticket_ttl {
                store.tickets.remove(pos);
                return Err(unknown_ticket());
            }
            if t.window_label != window_label
                || t.cluster_id != request.cluster_id
                || !Weak::ptr_eq(&t.conn, &Arc::downgrade(conn))
            {
                return Err(unknown_ticket());
            }
            store.tickets.remove(pos)
        };
        // The stored bytes are compact JSON produced by `dry_run`; decoding
        // them back yields the identical value, and re-encoding is
        // deterministic — apply sends EXACTLY what was dry-run (T4).
        let body: Value = serde_json::from_slice(&ticket.body).map_err(|_| invalid_response())?;
        let run = async {
            let reply = patch_capped(conn.client(), &ticket.target, &body, false, ticket.force).await?;
            interpret_patch(reply, &ticket.target)
        };
        let outcome = tokio::time::timeout(timeout, run)
            .await
            .map_err(|_| request_timeout())??;
        match outcome {
            Patched::Object(mut value) => {
                normalize_for_display(&ticket.target, &mut value);
                let text = render_manifest(&value)?;
                Ok(ApplyOutcome::Applied {
                    text,
                    format: ManifestFormat::Json,
                })
            }
            Patched::Conflict(conflicts) => Ok(ApplyOutcome::Conflict { conflicts }),
            Patched::Invalid(causes) => Ok(ApplyOutcome::Invalid { causes }),
        }
    }

    /// Drop one ticket (e.g. the IPC layer found the connection replaced
    /// after the dry-run). Returns whether a ticket was removed.
    pub fn revoke(&self, ticket_id: &str) -> bool {
        let mut store = lock(&self.store);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.id != ticket_id);
        before != store.tickets.len()
    }

    /// Drop every ticket of a window (reload/destroy) and bump the window's
    /// epoch so an in-flight dry-run cannot issue one afterwards. Returns how
    /// many tickets were dropped.
    pub fn close_window(&self, window_label: &str) -> usize {
        let mut store = lock(&self.store);
        let epoch = store.window_epochs.entry(window_label.to_owned()).or_insert(0);
        *epoch = epoch.saturating_add(1);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.window_label != window_label);
        before - store.tickets.len()
    }

    /// Drop every ticket of a cluster (disconnect / reconnect-replace).
    pub fn close_cluster(&self, cluster_id: &str) -> usize {
        let mut store = lock(&self.store);
        let epoch = store.cluster_epochs.entry(cluster_id.to_owned()).or_insert(0);
        *epoch = epoch.saturating_add(1);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.cluster_id != cluster_id);
        before - store.tickets.len()
    }

    #[must_use]
    pub fn len(&self) -> usize {
        lock(&self.store).tickets.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Store a new ticket, then evict the window's oldest over the per-window
    /// cap and the process-wide oldest over the total cap (D8). Expired
    /// tickets are pruned first so they never occupy a slot.
    fn issue_ticket(
        &self,
        owner: &ManifestOwner,
        conn: &Arc<ClusterConnection>,
        epochs: Epochs,
        target: &ResourceRef,
        body: Vec<u8>,
        force: bool,
    ) -> Result<String, K8xError> {
        let mut store = lock(&self.store);
        if Self::epochs_of(&store, owner) != epochs {
            return Err(connection_changed());
        }
        let ttl = self.limits.ticket_ttl;
        store.tickets.retain(|t| t.created.elapsed() < ttl);
        store.next_id = store.next_id.saturating_add(1);
        let id = format!("{TICKET_ID_PREFIX}{}", store.next_id);
        store.tickets.push(Ticket {
            id: id.clone(),
            conn: Arc::downgrade(conn),
            window_label: owner.window_label.clone(),
            cluster_id: owner.cluster_id.clone(),
            target: target.clone(),
            body,
            force,
            created: Instant::now(),
        });
        // Insertion order == age order: the first match is the oldest.
        while store
            .tickets
            .iter()
            .filter(|t| t.window_label == owner.window_label)
            .count()
            > self.limits.tickets_per_window
        {
            if let Some(pos) = store
                .tickets
                .iter()
                .position(|t| t.window_label == owner.window_label)
            {
                store.tickets.remove(pos);
            } else {
                break;
            }
        }
        while store.tickets.len() > self.limits.tickets_total {
            store.tickets.remove(0);
        }
        Ok(id)
    }

    fn epochs(&self, owner: &ManifestOwner) -> Epochs {
        Self::epochs_of(&lock(&self.store), owner)
    }

    fn epochs_of(store: &TicketStore, owner: &ManifestOwner) -> Epochs {
        Epochs {
            window: store.window_epochs.get(&owner.window_label).copied().unwrap_or(0),
            cluster: store.cluster_epochs.get(&owner.cluster_id).copied().unwrap_or(0),
        }
    }
}

// ---------------------------------------------------------------------------
// Private helpers — ticket store, capped PATCH sender/reader, narrow Status
// decode, escaping and static errors. Nothing here crosses IPC.
// ---------------------------------------------------------------------------

/// One stored apply ticket. `body` is compact JSON document text: it is never
/// logged and never printed (`ManifestSession`'s `Debug` omits it).
struct Ticket {
    id: String,
    /// Identity of the connection the dry-run was diffed against (`Weak`:
    /// a ticket never keeps a replaced connection alive; while the `Weak`
    /// exists its allocation cannot be reused, so `ptr_eq` is exact).
    conn: Weak<ClusterConnection>,
    window_label: String,
    cluster_id: String,
    target: ResourceRef,
    body: Vec<u8>,
    force: bool,
    created: Instant,
}

/// Epochs captured when a dry-run starts; `issue_ticket` refuses when either
/// changed (a `close_window` / `close_cluster` ran in between).
#[derive(Clone, Copy, PartialEq, Eq)]
struct Epochs {
    window: u64,
    cluster: u64,
}

#[derive(Default)]
struct TicketStore {
    next_id: u64,
    /// Bumped by `close_window` / `close_cluster` (absent = 0).
    window_epochs: HashMap<String, u64>,
    cluster_epochs: HashMap<String, u64>,
    /// Insertion order (oldest first) — eviction scans from the front.
    tickets: Vec<Ticket>,
}

/// Recover a mutex guard even if a previous holder panicked (no `unwrap`).
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Result of a capped PATCH: the decoded object, or the static 409/422 shapes.
enum Patched {
    Object(Value),
    Conflict(Vec<FieldConflict>),
    Invalid(Vec<InvalidCause>),
}

/// One capped PATCH response (frame loop identical to `discovery::fetch_capped`).
struct PatchReply {
    http: u16,
    is_error: bool,
    body: Vec<u8>,
    /// The body exceeded its cap (2xx: 4 MiB, 4xx/5xx: 64 KiB). Over-cap
    /// error bodies contribute nothing.
    over: bool,
    /// The body read failed mid-stream (reported as an unreadable response,
    /// never as "too large").
    failed: bool,
}

/// Build and send ONE SSA PATCH through `Client::send`, reading the body with
/// the k8x frame-level cap (kube-client never sees or logs these bodies).
/// `Content-Type: application/apply-patch+yaml` and the query string come from
/// `PatchParams`/`Patch::Apply` — never a typed `Api::patch`, never
/// `Client::request`.
async fn patch_capped(
    client: &kube::Client,
    target: &ResourceRef,
    body: &Value,
    dry_run: bool,
    force: bool,
) -> Result<PatchReply, K8xError> {
    let mut params = PatchParams::apply(FIELD_MANAGER).validation(ValidationDirective::Strict);
    if dry_run {
        params = params.dry_run();
    }
    if force {
        params = params.force();
    }
    let mut request = kube::core::Request::new(target.collection_path())
        .patch(&target.name, &params, &Patch::Apply(body))
        .map_err(|e| {
            map_kube_error(
                &kube::Error::BuildRequest(e),
                "patch",
                &target.resource,
                target.namespace.as_deref(),
            )
        })?;
    // kube-core 5.0.0 seeds `form_urlencoded::Serializer` with the whole
    // `path?` target at position 0, so the first query pair gets a leading
    // `&` (`...?&dryRun=All`). The apiserver tolerates the empty pair, but
    // the frozen wire contract (design §3.1) pins the exact query — drop
    // that one artifact. Validated paths contain no `?`, so the first `?`
    // is always the query delimiter.
    let uri = request.uri().to_string();
    if let Some((path, query)) = uri.split_once('?')
        && let Some(query) = query.strip_prefix('&')
    {
        let fixed = format!("{path}?{query}");
        match fixed.parse() {
            Ok(uri) => *request.uri_mut() = uri,
            Err(e) => {
                let err = kube::core::request::Error::BuildRequest(e.into());
                return Err(map_kube_error(
                    &kube::Error::BuildRequest(err),
                    "patch",
                    &target.resource,
                    target.namespace.as_deref(),
                ));
            }
        }
    }
    let res = client
        .send(request.map(kube::client::Body::from))
        .await
        .map_err(|e| map_kube_error(&e, "patch", &target.resource, target.namespace.as_deref()))?;
    let status = res.status();
    let is_error = status.is_client_error() || status.is_server_error();
    let http = status.as_u16();
    let mut body = res.into_body();
    let cap = if is_error {
        MAX_ERROR_BODY_BYTES
    } else {
        MAX_MANIFEST_RESPONSE_BYTES
    };
    let limit = cap.saturating_add(1);
    let mut buf: Vec<u8> = Vec::new();
    let mut failed = false;
    while buf.len() < limit {
        let Some(frame) = std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx)).await else {
            break;
        };
        match frame {
            Ok(frame) => {
                if let Ok(data) = frame.into_data() {
                    let take = data.len().min(limit - buf.len());
                    buf.extend_from_slice(&data[..take]);
                }
            }
            Err(_) => {
                failed = true;
                break;
            }
        }
    }
    drop(body);
    Ok(PatchReply {
        http,
        is_error,
        over: buf.len() > cap,
        failed,
        body: buf,
    })
}

/// Narrow wire shape of an error `Status` body (≤ [`MAX_ERROR_BODY_BYTES`]).
/// Only `code`/`reason`/`details.causes` are read; `message` is decoded solely
/// to extract the quoted manager token of a `FieldManagerConflict` cause and
/// is never returned or logged. Unknown keys are ignored; a wrong type
/// anywhere ⇒ undecodable ⇒ unused.
#[derive(Deserialize)]
struct WireStatus {
    #[serde(default)]
    code: Option<u16>,
    #[serde(default)]
    reason: Option<String>,
    #[serde(default)]
    details: Option<WireStatusDetails>,
}

#[derive(Deserialize)]
struct WireStatusDetails {
    #[serde(default)]
    causes: Vec<WireCause>,
}

#[derive(Deserialize)]
struct WireCause {
    #[serde(default)]
    reason: String,
    #[serde(default)]
    message: String,
    #[serde(default)]
    field: String,
}

/// Classify a capped PATCH reply (static outputs only — D9/D10/T6):
/// 2xx ⇒ decoded object; 409 with `FieldManagerConflict` causes ⇒ conflicts;
/// 422 ⇒ invalid causes; anything else ⇒ `map_kube_error` with a rebuilt
/// `Status` whose `message` is always empty.
fn interpret_patch(reply: PatchReply, target: &ResourceRef) -> Result<Patched, K8xError> {
    if !reply.is_error {
        if reply.failed {
            return Err(invalid_response());
        }
        if reply.over {
            return Err(response_too_large("object", MAX_MANIFEST_RESPONSE_BYTES));
        }
        let value: Value = serde_json::from_slice(&reply.body).map_err(|_| invalid_response())?;
        return Ok(Patched::Object(value));
    }
    let wire = if reply.over || reply.failed {
        None
    } else {
        serde_json::from_slice::<WireStatus>(&reply.body)
            .ok()
            .filter(|w| matches!(w.code, None | Some(0)) || w.code == Some(reply.http))
    };
    match reply.http {
        409 => {
            let conflicts = wire.as_ref().map(extract_conflicts).unwrap_or_default();
            if !conflicts.is_empty() {
                return Ok(Patched::Conflict(conflicts));
            }
        }
        422 => {
            let causes = wire.as_ref().map(extract_invalid_causes).unwrap_or_default();
            return Ok(Patched::Invalid(causes));
        }
        _ => {}
    }
    // No conflict/invalid shape: a plain API error. Rebuild a `Status` with
    // an EMPTY message (the body only contributes the `reason` token).
    let status = kube::core::Status {
        status: Some(kube::core::response::StatusSummary::Failure),
        code: reply.http,
        message: String::new(),
        metadata: None,
        reason: wire.and_then(|w| w.reason).unwrap_or_default(),
        details: None,
    };
    Err(map_kube_error(
        &kube::Error::Api(Box::new(status)),
        "patch",
        &target.resource,
        target.namespace.as_deref(),
    ))
}

/// ≤ [`MAX_CONFLICTS`] `FieldManagerConflict` causes; other cause types are
/// skipped. Only the sanitized field path and the quoted manager token are
/// kept — the rest of the cause message is never read into output (D9).
fn extract_conflicts(wire: &WireStatus) -> Vec<FieldConflict> {
    let mut out = Vec::new();
    let Some(details) = &wire.details else {
        return out;
    };
    for cause in &details.causes {
        if out.len() >= MAX_CONFLICTS {
            break;
        }
        if cause.reason != "FieldManagerConflict" {
            continue;
        }
        out.push(FieldConflict {
            manager: manager_from_message(&cause.message),
            field: sanitize_capped(&cause.field, MAX_FIELD_PATH_CHARS),
        });
    }
    out
}

/// The quoted token after `conflict with "` — only when it is non-empty,
/// ≤ [`MAX_MANAGER_CHARS`] chars of printable ASCII without `"`/`\`.
fn manager_from_message(message: &str) -> Option<String> {
    let rest = message.split_once("conflict with \"")?.1;
    let token = rest.split('"').next()?;
    if token.is_empty() || token.len() > MAX_MANAGER_CHARS {
        return None;
    }
    if !token
        .bytes()
        .all(|b| (0x20..=0x7E).contains(&b) && b != b'"' && b != b'\\')
    {
        return None;
    }
    Some(token.to_owned())
}

/// ≤ [`MAX_INVALID_CAUSES`] causes: sanitized optional field + the `reason`
/// token (or `"Invalid"`). Cause messages are never returned (D10).
fn extract_invalid_causes(wire: &WireStatus) -> Vec<InvalidCause> {
    let mut out = Vec::new();
    let Some(details) = &wire.details else {
        return out;
    };
    for cause in details.causes.iter().take(MAX_INVALID_CAUSES) {
        out.push(InvalidCause {
            field: if cause.field.is_empty() {
                None
            } else {
                Some(sanitize_capped(&cause.field, MAX_FIELD_PATH_CHARS))
            },
            reason: status_reason_token(&cause.reason).map_or_else(|| "Invalid".to_owned(), str::to_owned),
        });
    }
    out
}

/// Map a [`fetch_capped`] failure of the live/view GET (static reasons only).
fn get_fetch_error(err: FetchError, target: &ResourceRef) -> K8xError {
    match err {
        FetchError::Kube(e) => map_kube_error(&e, "get", &target.resource, target.namespace.as_deref()),
        FetchError::TooLarge => response_too_large("object", MAX_MANIFEST_RESPONSE_BYTES),
        FetchError::Read => invalid_response(),
    }
}

/// True when any object/array sits deeper than `max` (the top object is
/// depth 1). Iterative: a 1 MiB input cannot overflow the stack.
fn exceeds_depth(value: &Value, max: usize) -> bool {
    let mut stack: Vec<(&Value, usize)> = vec![(value, 1)];
    while let Some((v, depth)) = stack.pop() {
        match v {
            Value::Object(map) => {
                if depth > max {
                    return true;
                }
                for child in map.values() {
                    stack.push((child, depth + 1));
                }
            }
            Value::Array(items) => {
                if depth > max {
                    return true;
                }
                for child in items {
                    stack.push((child, depth + 1));
                }
            }
            _ => {}
        }
    }
    false
}

/// Chars escaped by [`render_manifest`] on top of serde_json's own escaping.
fn needs_escape(c: char) -> bool {
    neutralize_char(c) == REPLACEMENT_CHAR || c == '\u{2028}' || c == '\u{2029}'
}

/// Object names are path segments, not DNS: 1..=253 bytes of ASCII graphic
/// chars without `/ % ? # \` (RBAC names with `:` are valid), not `.`/`..`.
fn validate_object_name(name: &str) -> Result<(), K8xError> {
    let bytes = name.as_bytes();
    let valid = !bytes.is_empty()
        && bytes.len() <= MAX_OBJECT_NAME_LEN
        && name != "."
        && name != ".."
        && bytes
            .iter()
            .all(|&b| (0x21..=0x7E).contains(&b) && !matches!(b, b'/' | b'%' | b'?' | b'#' | b'\\'));
    if valid {
        Ok(())
    } else {
        Err(field_error(
            "name",
            name,
            "must be 1-253 ASCII graphic characters without '/', '%', '?', '#' or '\\' (and not '.' or '..')",
        ))
    }
}

/// `IpcValidation` naming the field; the value is echoed only as a bounded,
/// escaped preview (never raw control/bidi characters).
fn field_error(field: &str, value: &str, rule: &str) -> K8xError {
    K8xError::IpcValidation(format!("invalid {field} \"{}\": {rule}", escaped_preview(value)))
}

fn text_too_large() -> K8xError {
    K8xError::IpcValidation("`text` is too large (max 1 MiB) — reduce the document and retry".to_owned())
}

fn secrets_view_only() -> K8xError {
    K8xError::IpcValidation(
        "Secrets are view-only — values are masked; editing or applying a Secret is not allowed".to_owned(),
    )
}

/// The window reloaded or the cluster connection closed/was replaced while a
/// dry-run was in flight — no ticket is issued (static text, no input echo).
fn connection_changed() -> K8xError {
    K8xError::IpcValidation("cluster connection changed — review again".to_owned())
}

fn unknown_ticket() -> K8xError {
    K8xError::IpcValidation("unknown or expired apply ticket — run Review changes again and retry".to_owned())
}

fn validate_ticket_id(ticket_id: &str) -> Result<(), K8xError> {
    if ticket_id.trim().is_empty() {
        return Err(K8xError::IpcValidation(
            "`ticketId` must not be empty — run a dry-run first and use its ticket".to_owned(),
        ));
    }
    if ticket_id.chars().count() > MAX_TICKET_ID_LEN {
        return Err(K8xError::IpcValidation(format!(
            "`ticketId` is too long (max {MAX_TICKET_ID_LEN} chars) — run a dry-run first and use its ticket"
        )));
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
