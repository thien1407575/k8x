//! Multi-document YAML: split + per-document header / target resolution
//! (CS-33 slice 33-1, Zone B). **Frozen stub (red)** — signatures, types and
//! constants are the contract pinned by `crates/k8x-kube/tests/multidoc.rs`;
//! implementers replace every `// PLACEHOLDER (red)` body, nothing else.
//! Design: `openspec/changes/cs-33-helm-topology/design.md` §3.
//!
//! - [`split_documents`] splits ONE text into `---`-separated documents with a
//!   line scanner (YAML forbids `---` / `...` at column 0 inside any scalar —
//!   `c-forbidden` — so a column-0 line split is exact). It never parses; every
//!   slice is later parsed by the frozen single-document
//!   [`crate::manifest::parse_manifest_text`] (budget, anchors, merge keys,
//!   tags and duplicate keys stay rejected there — unchanged).
//! - [`parse_document`] = `parse_manifest_text` + header extraction + Secret
//!   refusal (Secrets are view-only, CS-09).
//! - [`resolve_target`] maps a header to a [`ResourceRef`] through the cached
//!   discovery (pure, zero requests).
//! - Never log document text; `Debug` of [`DocSlice`] omits it. Errors are
//!   static tokens ([`DocInvalidReason`]) — never parser text or a value.
//!
//! Slice 33-2 adds (implementer): the batch dry-run / apply session
//! (`MultiDocSession`, one batch ticket) on top of these pure pieces.

use std::collections::BTreeSet;
use std::time::Duration;

use k8x_core::K8xError;
use serde::Serialize;

use crate::discovery::ClusterDiscovery;
use crate::manifest::{ResourceRef, parse_manifest_text};
use crate::resources::validate_namespace;

/// Maximum non-empty documents in one batch.
pub const MAX_DOCS: usize = 50;
/// Maximum bytes of the whole multi-document text (checked before scanning).
pub const MAX_BATCH_TEXT_BYTES: usize = 2 * 1024 * 1024;

/// One non-empty document of a multi-document text.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DocSlice {
    /// 1-based position among the NON-EMPTY documents.
    pub index: u32,
    /// 1-based line (in the original text) of the slice's first line.
    pub start_line: u32,
    /// Document text: `\n` line endings only (no `\r`), no separator line,
    /// at most `MAX_MANIFEST_TEXT_BYTES`.
    pub text: String,
}

impl std::fmt::Debug for DocSlice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never print the document text (it may hold secrets): length only.
        f.debug_struct("DocSlice")
            .field("index", &self.index)
            .field("start_line", &self.start_line)
            .field("text_bytes", &self.text.len())
            .finish()
    }
}

/// Identity of one document (from its parsed top level).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DocHeader {
    pub index: u32,
    pub start_line: u32,
    pub api_version: String,
    pub kind: String,
    pub name: String,
    pub namespace: Option<String>,
}

/// Why one document cannot be dry-run / applied. Static tokens (wire:
/// camelCase strings); never carries document text or parser output.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DocInvalidReason {
    /// `parse_manifest_text` rejected the slice (syntax, not a mapping,
    /// anchors, merge keys, tags, duplicate keys, budget, …).
    Parse,
    MissingApiVersion,
    MissingKind,
    MissingName,
    /// `metadata.generateName` without `metadata.name` (SSA needs a name).
    GenerateName,
    InvalidName,
    InvalidNamespace,
    /// `v1` / `Secret` — view-only, refused.
    Secret,
    /// Kind not served by discovery (or served only by a stale group).
    UnknownKind,
    /// Cluster-scoped kind with `metadata.namespace` set.
    ClusterScopedHasNamespace,
    /// Discovery offers no `create` + `patch` for the kind.
    VerbNotAllowed,
    /// Same (apiVersion, kind, namespace, name) as an earlier document.
    Duplicate,
}

/// Split `text` into its non-empty documents (see module docs and design §3).
///
/// # Errors
/// [`K8xError::IpcValidation`] (static text): whole text over
/// [`MAX_BATCH_TEXT_BYTES`] (names `text`, checked first), one document over
/// 1 MiB (names `text`), more than [`MAX_DOCS`] non-empty documents (names
/// `documents`), content after `---` on the separator line other than
/// whitespace or a `#` comment.
pub fn split_documents(text: &str) -> Result<Vec<DocSlice>, K8xError> {
    split_documents_with(text, &SplitLimits::EDITOR)
}

/// Caps of one split. [`SplitLimits::EDITOR`] is what the Apply-documents
/// editor uses; [`SplitLimits::HELM`] is for `helm get manifest` output (a
/// real chart renders more than 50 documents and more than 2 MiB; an
/// over-1-MiB document is then caught per document by `parse_manifest_text`
/// and shown as a placeholder instead of failing the whole split).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SplitLimits {
    pub max_docs: usize,
    pub max_text_bytes: usize,
    pub max_doc_bytes: usize,
}

impl SplitLimits {
    /// [`MAX_DOCS`], [`MAX_BATCH_TEXT_BYTES`], 1 MiB per document.
    pub const EDITOR: Self = Self {
        max_docs: MAX_DOCS,
        max_text_bytes: MAX_BATCH_TEXT_BYTES,
        max_doc_bytes: 1024 * 1024,
    };
    /// [`HELM_MAX_DOCS`], [`HELM_MAX_TEXT_BYTES`], per-document cap = whole cap.
    pub const HELM: Self = Self {
        max_docs: HELM_MAX_DOCS,
        max_text_bytes: HELM_MAX_TEXT_BYTES,
        max_doc_bytes: HELM_MAX_TEXT_BYTES,
    };
}

/// Maximum non-empty documents in a rendered Helm manifest.
pub const HELM_MAX_DOCS: usize = 500;
/// Maximum bytes of a rendered Helm manifest (= the helm stdout cap, 8 MiB).
pub const HELM_MAX_TEXT_BYTES: usize = 8 * 1024 * 1024;

/// [`split_documents`] with explicit caps; same rules and errors (the three
/// cap errors name `text` / `text` / `documents` and report the limit used).
///
/// # Errors
/// As [`split_documents`], against `limits`.
pub fn split_documents_with(text: &str, limits: &SplitLimits) -> Result<Vec<DocSlice>, K8xError> {
    // Whole-text cap FIRST: a huge input is never scanned.
    if text.len() > limits.max_text_bytes {
        return Err(K8xError::IpcValidation(format!(
            "invalid `text`: larger than {} bytes",
            limits.max_text_bytes
        )));
    }
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut docs: Vec<DocSlice> = Vec::new();
    let mut cur = String::new();
    let mut cur_start: u32 = 1;
    let mut has_content = false;
    // `str::lines` strips `\n` and `\r\n`, so slices carry `\n` only.
    for (i, line) in text.lines().enumerate() {
        let line_no = u32::try_from(i + 1).unwrap_or(u32::MAX);
        if is_separator(line)? {
            flush(&mut docs, &mut cur, cur_start, &mut has_content, limits)?;
            cur_start = line_no.saturating_add(1);
            continue;
        }
        if !has_content {
            let t = line.trim();
            has_content = !t.is_empty() && !t.starts_with('#');
        }
        cur.push_str(line);
        cur.push('\n');
    }
    flush(&mut docs, &mut cur, cur_start, &mut has_content, limits)?;
    Ok(docs)
}

/// Column-0 `---` / `...` marker; only whitespace or a `#` comment may follow.
fn is_separator(line: &str) -> Result<bool, K8xError> {
    let Some(rest) = line.strip_prefix("---").or_else(|| line.strip_prefix("...")) else {
        return Ok(false);
    };
    if rest.is_empty() {
        return Ok(true);
    }
    if !rest.starts_with([' ', '\t']) {
        // `----`, `---x`: ordinary content.
        return Ok(false);
    }
    let tail = rest.trim();
    if tail.is_empty() || tail.starts_with('#') {
        Ok(true)
    } else {
        // Never echo the line.
        Err(K8xError::IpcValidation(
            "invalid `text`: content after a document separator — put it on the next line".to_owned(),
        ))
    }
}

/// Close the current slice: empty / comment-only documents are skipped.
fn flush(
    docs: &mut Vec<DocSlice>,
    cur: &mut String,
    start_line: u32,
    has_content: &mut bool,
    limits: &SplitLimits,
) -> Result<(), K8xError> {
    let text = std::mem::take(cur);
    let keep = std::mem::replace(has_content, false);
    if !keep {
        return Ok(());
    }
    if text.len() > limits.max_doc_bytes {
        return Err(K8xError::IpcValidation(format!(
            "invalid `text`: a document is larger than {} bytes",
            limits.max_doc_bytes
        )));
    }
    if docs.len() >= limits.max_docs {
        return Err(K8xError::IpcValidation(format!(
            "too many `documents`: at most {} per text",
            limits.max_docs
        )));
    }
    docs.push(DocSlice {
        index: u32::try_from(docs.len() + 1).unwrap_or(u32::MAX),
        start_line,
        text,
    });
    Ok(())
}

/// Parse one slice with the frozen single-document parser and extract its
/// header. Returns the parsed value UNCHANGED (SSA body preparation happens
/// later, per target).
///
/// # Errors
/// A [`DocInvalidReason`] token (precedence: `Parse`, then `Secret`, then
/// `MissingApiVersion` / `MissingKind`, then name: `GenerateName` /
/// `MissingName` / `InvalidName`, then `InvalidNamespace`).
pub fn parse_document(slice: &DocSlice) -> Result<(DocHeader, serde_json::Value), DocInvalidReason> {
    let value = parse_manifest_text(&slice.text).map_err(|_| DocInvalidReason::Parse)?;
    let text_of = |v: Option<&serde_json::Value>| v.and_then(serde_json::Value::as_str).map(str::to_owned);
    let api_version = text_of(value.get("apiVersion")).filter(|s| !s.is_empty());
    let kind = text_of(value.get("kind")).filter(|s| !s.is_empty());
    if api_version.as_deref() == Some("v1") && kind.as_deref() == Some("Secret") {
        return Err(DocInvalidReason::Secret);
    }
    let api_version = api_version.ok_or(DocInvalidReason::MissingApiVersion)?;
    let kind = kind.ok_or(DocInvalidReason::MissingKind)?;
    let meta = value.get("metadata").filter(|m| m.is_object());
    let name = match meta.and_then(|m| m.get("name")).filter(|n| !n.is_null()) {
        Some(serde_json::Value::String(s)) if !s.is_empty() => s.clone(),
        Some(serde_json::Value::String(_)) => return Err(DocInvalidReason::MissingName),
        Some(_) => return Err(DocInvalidReason::InvalidName),
        None => {
            let generated = meta
                .and_then(|m| m.get("generateName"))
                .is_some_and(|g| g.as_str().is_some_and(|s| !s.is_empty()));
            return Err(if generated {
                DocInvalidReason::GenerateName
            } else {
                DocInvalidReason::MissingName
            });
        }
    };
    if object_name_error(&name) {
        return Err(DocInvalidReason::InvalidName);
    }
    let namespace = match meta.and_then(|m| m.get("namespace")).filter(|n| !n.is_null()) {
        None => None,
        Some(serde_json::Value::String(s)) if validate_namespace(s).is_ok() => Some(s.clone()),
        Some(_) => return Err(DocInvalidReason::InvalidNamespace),
    };
    Ok((
        DocHeader {
            index: slice.index,
            start_line: slice.start_line,
            api_version,
            kind,
            name,
            namespace,
        },
        value,
    ))
}

/// `true` when `name` is not a valid object name (the `ResourceRef` rule).
fn object_name_error(name: &str) -> bool {
    probe_ref(None, name).validate().is_err()
}

/// A syntactically valid GVR around `name` (validation helper only).
fn probe_ref(namespace: Option<&str>, name: &str) -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "probes".to_owned(),
        namespace: namespace.map(str::to_owned),
        name: name.to_owned(),
    }
}

/// Map a header to the object it addresses. Pure, zero requests.
///
/// # Errors
/// `UnknownKind`, `VerbNotAllowed`, `ClusterScopedHasNamespace`,
/// `InvalidNamespace` (bad `default_namespace` for a namespaced kind),
/// `Secret`, `InvalidName`.
pub fn resolve_target(
    discovery: &ClusterDiscovery,
    header: &DocHeader,
    default_namespace: &str,
) -> Result<ResourceRef, DocInvalidReason> {
    if header.api_version == "v1" && header.kind == "Secret" {
        return Err(DocInvalidReason::Secret);
    }
    let (group, version) = match header.api_version.split('/').collect::<Vec<_>>().as_slice() {
        [version] if !version.is_empty() => ("", *version),
        [group, version] if !group.is_empty() && !version.is_empty() => (*group, *version),
        _ => return Err(DocInvalidReason::UnknownKind),
    };
    let served = if group.is_empty() {
        version.to_owned()
    } else {
        format!("{group}/{version}")
    };
    if discovery.stale_group_versions.contains(&served) {
        return Err(DocInvalidReason::UnknownKind);
    }
    let info = discovery
        .resources
        .iter()
        .find(|r| {
            r.group == group && r.version == version && r.kind == header.kind && !r.resource.contains('/')
        })
        .ok_or(DocInvalidReason::UnknownKind)?;
    let has = |verb: &str| info.verbs.iter().any(|v| v == verb);
    if !(has("create") && has("patch")) {
        return Err(DocInvalidReason::VerbNotAllowed);
    }
    let namespace = if info.namespaced {
        let ns = header.namespace.as_deref().unwrap_or(default_namespace);
        validate_namespace(ns).map_err(|_| DocInvalidReason::InvalidNamespace)?;
        Some(ns.to_owned())
    } else if header.namespace.is_some() {
        return Err(DocInvalidReason::ClusterScopedHasNamespace);
    } else {
        None
    };
    let target = ResourceRef {
        group: info.group.clone(),
        version: info.version.clone(),
        resource: info.resource.clone(),
        namespace,
        name: header.name.clone(),
    };
    target.validate().map_err(|_| DocInvalidReason::InvalidName)?;
    Ok(target)
}

/// `true` when an EARLIER document (position < `position`) is the `v1` /
/// `Namespace` the document at `position` lives in. Used to mark a dry-run
/// that cannot succeed yet as deferred instead of invalid.
#[must_use]
pub fn namespace_created_earlier(headers: &[DocHeader], position: usize) -> bool {
    let Some(ns) = headers.get(position).and_then(|h| h.namespace.as_deref()) else {
        return false;
    };
    headers[..position]
        .iter()
        .any(|h| h.api_version == "v1" && h.kind == "Namespace" && h.name == ns)
}

/// `index` values of every document whose identity (apiVersion, kind,
/// namespace, name — case-sensitive; `None` namespace ≠ `Some`) repeats an
/// earlier document. The first occurrence is never listed.
#[must_use]
pub fn duplicate_indices(headers: &[DocHeader]) -> Vec<u32> {
    let mut seen: BTreeSet<(&str, &str, Option<&str>, &str)> = BTreeSet::new();
    headers
        .iter()
        .filter(|h| {
            !seen.insert((
                h.api_version.as_str(),
                h.kind.as_str(),
                h.namespace.as_deref(),
                h.name.as_str(),
            ))
        })
        .map(|h| h.index)
        .collect()
}

// ---------------------------------------------------------------------------
// Slice 33-2a: batch gate + batch tickets. **Frozen stubs (red)** — pure (no
// request, no `ClusterConnection`): `MultiDocSession::dry_run` / `apply`
// (implementer) call these; `tests/multidoc_batch.rs` pins them. Design §3 +
// design-review A8.
// ---------------------------------------------------------------------------

/// Batch ticket lifetime (design §3).
pub const BATCH_TICKET_TTL: Duration = Duration::from_secs(10 * 60);
/// Batch tickets kept per window (oldest evicted, `MutationSession` policy).
pub const BATCH_TICKETS_PER_WINDOW_CAP: usize = 2;
/// Batch tickets kept process-wide (oldest evicted).
pub const BATCH_TICKETS_CAP: usize = 8;
/// Ticket ids are `b-<n>`, ≤ 64 chars.
pub const BATCH_TICKET_ID_PREFIX: &str = "b-";
/// Most retained bytes (serialized bodies) of one batch ticket.
pub const MAX_BATCH_BODY_BYTES: usize = 2 * 1024 * 1024;

/// Per-document dry-run outcome (wire: camelCase, internally tagged `state`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum DocDryRun {
    /// The server accepted the dry-run; `created` = the object does not exist yet.
    Ready {
        changed: bool,
        created: bool,
    },
    Invalid {
        reason: DocInvalidReason,
    },
    Conflict {
        conflicts: u32,
    },
    Refused {
        reason: DocInvalidReason,
    },
    /// The document's namespace is created by an earlier document of the same
    /// text (`namespace_created_earlier`): a dry-run cannot see it yet.
    Deferred,
}

/// design-review A8: Apply is possible only when the batch is non-empty and
/// EVERY document is `Ready` or `Deferred` (no `Invalid` / `Conflict` /
/// `Refused`).
#[must_use]
pub fn batch_gate(_outcomes: &[DocDryRun]) -> bool {
    // STUB (red).
    false
}

/// Ticket limits (`Default` = the constants).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BatchLimits {
    pub ttl: Duration,
    pub per_window: usize,
    pub total: usize,
}

impl Default for BatchLimits {
    fn default() -> Self {
        Self {
            ttl: BATCH_TICKET_TTL,
            per_window: BATCH_TICKETS_PER_WINDOW_CAP,
            total: BATCH_TICKETS_CAP,
        }
    }
}

/// What [`BatchTickets::take`] returns. Manual `Debug`: counts only.
#[derive(Clone, PartialEq, Eq)]
pub struct BatchTicket {
    pub cluster_id: String,
    pub force: bool,
    /// The exact ordered SSA bodies that were dry-run.
    pub bodies: Vec<serde_json::Value>,
}

impl std::fmt::Debug for BatchTicket {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BatchTicket")
            .field("cluster_id", &self.cluster_id)
            .field("force", &self.force)
            .field("documents", &self.bodies.len())
            .finish()
    }
}

/// Single-use batch tickets bound to window label, cluster id and an opaque
/// connection identity (`conn_id`: the glue derives it from the
/// `Arc<ClusterConnection>`; a reconnect changes it).
#[derive(Debug, Default)]
pub struct BatchTickets {}

impl BatchTickets {
    #[must_use]
    pub fn new() -> Self {
        Self {}
    }

    #[must_use]
    pub fn with_limits(_limits: BatchLimits) -> Self {
        Self {}
    }

    /// Store a ticket and return its id (`b-<n>`).
    ///
    /// # Errors
    /// `IpcValidation` when: `outcomes` is empty or fails [`batch_gate`];
    /// `bodies.len() != outcomes.len()`; more than [`MAX_DOCS`] documents
    /// (text names `documents`); serialized bodies over
    /// [`MAX_BATCH_BODY_BYTES`] (text names `text`). Nothing is stored on error.
    pub fn issue(
        &self,
        _window_label: &str,
        _cluster_id: &str,
        _conn_id: u64,
        _bodies: Vec<serde_json::Value>,
        _force: bool,
        _outcomes: &[DocDryRun],
    ) -> Result<String, K8xError> {
        // STUB (red).
        Err(K8xError::IpcValidation("batch ticket stub".to_owned()))
    }

    /// Consume the ticket (single use). A foreign window / cluster / connection
    /// or an unknown / expired id is an error that does NOT consume it.
    ///
    /// # Errors
    /// `IpcValidation` (static text, never echoes the id).
    pub fn take(
        &self,
        _window_label: &str,
        _cluster_id: &str,
        _conn_id: u64,
        _confirm_id: &str,
    ) -> Result<BatchTicket, K8xError> {
        // STUB (red).
        Err(K8xError::IpcValidation("batch ticket stub".to_owned()))
    }

    /// Drop every ticket of a window; returns how many.
    pub fn close_window(&self, _window_label: &str) -> usize {
        // STUB (red).
        0
    }

    /// Drop every ticket of a cluster; returns how many.
    pub fn close_cluster(&self, _cluster_id: &str) -> usize {
        // STUB (red).
        0
    }

    #[must_use]
    pub fn len(&self) -> usize {
        0
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
