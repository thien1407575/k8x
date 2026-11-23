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
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, ClusterDiscovery, fetch_capped, request_timeout};
use crate::manifest::{
    MAX_CLUSTER_ID_CHARS, MAX_MANIFEST_RESPONSE_BYTES, MAX_OBJECT_NAME_LEN, ManifestOwner, Patched,
    ResourceRef, get_fetch_error, normalize_for_display, parse_manifest_text, prepare_apply_body, ssa_patch,
};
use crate::resources::validate_namespace;
use crate::sanitize::sanitize_capped;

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
pub fn batch_gate(outcomes: &[DocDryRun]) -> bool {
    !outcomes.is_empty()
        && outcomes
            .iter()
            .all(|o| matches!(o, DocDryRun::Ready { .. } | DocDryRun::Deferred))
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

/// One stored batch ticket. `bodies` are document content: never printed.
struct StoredBatch {
    id: String,
    window_label: String,
    cluster_id: String,
    conn_id: u64,
    bodies: Vec<serde_json::Value>,
    force: bool,
    created: Instant,
}

#[derive(Default)]
struct BatchStore {
    next_id: u64,
    /// Insertion order (oldest first) — eviction scans from the front.
    tickets: Vec<StoredBatch>,
}

/// Single-use batch tickets bound to window label, cluster id and an opaque
/// connection identity (`conn_id`: the glue derives it from the
/// `Arc<ClusterConnection>`; a reconnect changes it).
pub struct BatchTickets {
    limits: BatchLimits,
    store: Mutex<BatchStore>,
}

impl std::fmt::Debug for BatchTickets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Manual on purpose: ticket bodies are document content.
        f.debug_struct("BatchTickets")
            .field("limits", &self.limits)
            .field("tickets", &self.len())
            .finish()
    }
}

impl Default for BatchTickets {
    fn default() -> Self {
        Self::with_limits(BatchLimits::default())
    }
}

/// Recover a guard even if a previous holder panicked (no `unwrap`).
fn lock_store<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn unknown_batch_ticket() -> K8xError {
    K8xError::IpcValidation("unknown or expired batch ticket — run the dry-run again".to_owned())
}

impl BatchTickets {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_limits(limits: BatchLimits) -> Self {
        Self {
            limits,
            store: Mutex::new(BatchStore::default()),
        }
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
        window_label: &str,
        cluster_id: &str,
        conn_id: u64,
        bodies: Vec<serde_json::Value>,
        force: bool,
        outcomes: &[DocDryRun],
    ) -> Result<String, K8xError> {
        if bodies.len() != outcomes.len() {
            return Err(K8xError::IpcValidation(
                "invalid `documents`: bodies and outcomes differ in number".to_owned(),
            ));
        }
        if bodies.len() > MAX_DOCS {
            return Err(K8xError::IpcValidation(format!(
                "too many `documents`: at most {MAX_DOCS} per batch"
            )));
        }
        if !batch_gate(outcomes) {
            return Err(K8xError::IpcValidation(
                "this batch cannot be applied — every document must be ready or deferred".to_owned(),
            ));
        }
        let mut bytes: usize = 0;
        for body in &bodies {
            let len = serde_json::to_vec(body).map(|v| v.len()).unwrap_or(usize::MAX);
            bytes = bytes.saturating_add(len);
        }
        if bytes > MAX_BATCH_BODY_BYTES {
            return Err(K8xError::IpcValidation(format!(
                "invalid `text`: the batch is larger than {MAX_BATCH_BODY_BYTES} bytes"
            )));
        }
        let mut store = lock_store(&self.store);
        let ttl = self.limits.ttl;
        store.tickets.retain(|t| t.created.elapsed() < ttl);
        store.next_id = store.next_id.saturating_add(1);
        let id = format!("{BATCH_TICKET_ID_PREFIX}{}", store.next_id);
        store.tickets.push(StoredBatch {
            id: id.clone(),
            window_label: window_label.to_owned(),
            cluster_id: cluster_id.to_owned(),
            conn_id,
            bodies,
            force,
            created: Instant::now(),
        });
        // Insertion order == age order: the first match is the oldest.
        while store
            .tickets
            .iter()
            .filter(|t| t.window_label == window_label)
            .count()
            > self.limits.per_window
        {
            let Some(pos) = store.tickets.iter().position(|t| t.window_label == window_label) else {
                break;
            };
            store.tickets.remove(pos);
        }
        while store.tickets.len() > self.limits.total {
            store.tickets.remove(0);
        }
        Ok(id)
    }

    /// Consume the ticket (single use). A foreign window / cluster / connection
    /// or an unknown / expired id is an error that does NOT consume it.
    ///
    /// # Errors
    /// `IpcValidation` (static text, never echoes the id).
    pub fn take(
        &self,
        window_label: &str,
        cluster_id: &str,
        conn_id: u64,
        confirm_id: &str,
    ) -> Result<BatchTicket, K8xError> {
        let mut store = lock_store(&self.store);
        let Some(pos) = store.tickets.iter().position(|t| t.id == confirm_id) else {
            return Err(unknown_batch_ticket());
        };
        if store.tickets[pos].created.elapsed() >= self.limits.ttl {
            store.tickets.remove(pos);
            return Err(unknown_batch_ticket());
        }
        let t = &store.tickets[pos];
        if t.window_label != window_label || t.cluster_id != cluster_id || t.conn_id != conn_id {
            return Err(unknown_batch_ticket());
        }
        let t = store.tickets.remove(pos);
        Ok(BatchTicket {
            cluster_id: t.cluster_id,
            force: t.force,
            bodies: t.bodies,
        })
    }

    /// Drop every ticket of a window; returns how many.
    pub fn close_window(&self, window_label: &str) -> usize {
        let mut store = lock_store(&self.store);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.window_label != window_label);
        before - store.tickets.len()
    }

    /// Drop every ticket of a cluster; returns how many.
    pub fn close_cluster(&self, cluster_id: &str) -> usize {
        let mut store = lock_store(&self.store);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.cluster_id != cluster_id);
        before - store.tickets.len()
    }

    #[must_use]
    pub fn len(&self) -> usize {
        lock_store(&self.store).tickets.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

// ---------------------------------------------------------------------------
// MultiDocSession: batch dry-run / apply (design §3). The document text is
// never logged or echoed; server messages are never returned (CS-09 rules).
// ---------------------------------------------------------------------------

/// Argument of `manifest_docs_dry_run`. Untrusted.
#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MultiDocDryRunRequest {
    pub cluster_id: String,
    /// Multi-document YAML, ≤ [`MAX_BATCH_TEXT_BYTES`].
    pub text: String,
    /// Namespace for namespaced documents without `metadata.namespace`.
    pub default_namespace: String,
    /// `true` only after the user confirmed overriding field owners.
    pub force: bool,
}

impl std::fmt::Debug for MultiDocDryRunRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MultiDocDryRunRequest")
            .field("cluster_id", &self.cluster_id)
            .field("text_bytes", &self.text.len())
            .field("default_namespace", &self.default_namespace)
            .field("force", &self.force)
            .finish()
    }
}

/// Argument of `manifest_docs_apply`. Untrusted.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MultiDocApplyRequest {
    pub cluster_id: String,
    pub confirm_id: String,
}

fn check_cluster_id(cluster_id: &str) -> Result<(), K8xError> {
    if cluster_id.trim().is_empty() {
        return Err(K8xError::IpcValidation(
            "`clusterId` must not be empty — connect a cluster and retry".to_owned(),
        ));
    }
    if cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
        return Err(K8xError::IpcValidation(format!(
            "`clusterId` is too long (max {MAX_CLUSTER_ID_CHARS} chars) — use a valid context name"
        )));
    }
    Ok(())
}

impl MultiDocDryRunRequest {
    /// `clusterId`, then `text` size (names `text`), then `defaultNamespace`.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] naming the first invalid field.
    pub fn validate(&self) -> Result<(), K8xError> {
        check_cluster_id(&self.cluster_id)?;
        if self.text.len() > MAX_BATCH_TEXT_BYTES {
            return Err(K8xError::IpcValidation(format!(
                "invalid `text`: larger than {MAX_BATCH_TEXT_BYTES} bytes"
            )));
        }
        validate_namespace(&self.default_namespace)?;
        Ok(())
    }
}

impl MultiDocApplyRequest {
    /// `clusterId`, then `confirmId` non-blank ≤ 64 chars.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] naming the first invalid field.
    pub fn validate(&self) -> Result<(), K8xError> {
        check_cluster_id(&self.cluster_id)?;
        if self.confirm_id.trim().is_empty() || self.confirm_id.chars().count() > 64 {
            return Err(K8xError::IpcValidation(
                "invalid `confirmId`: run a dry-run first and use its confirm id".to_owned(),
            ));
        }
        Ok(())
    }
}

/// One document of a batch dry-run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DocDryRunItem {
    pub index: u32,
    pub start_line: u32,
    /// `None` when the document could not be parsed that far.
    pub kind: Option<String>,
    pub name: Option<String>,
    pub namespace: Option<String>,
    pub outcome: DocDryRun,
}

/// Result of `manifest_docs_dry_run`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BatchDryRun {
    pub documents: Vec<DocDryRunItem>,
    /// [`batch_gate`] of the outcomes.
    pub can_apply: bool,
    /// Present ONLY when `can_apply` (A8): the single-use batch ticket id.
    pub confirm_id: Option<String>,
    /// Echo of the request flag (the ticket applies with the same flag).
    pub force: bool,
}

/// Why one document failed to apply (static tokens, never server text).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DocFailReason {
    /// The kind is no longer resolvable from discovery.
    Unresolved,
    Forbidden,
    NotFound,
    Timeout,
    TooLarge,
    Server,
    Unknown,
}

/// Per-document apply outcome (wire: camelCase, internally tagged `state`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum DocApplyOutcome {
    Applied,
    Conflict {
        conflicts: u32,
    },
    /// The server rejected the document (HTTP 422).
    Invalid {
        reason: DocInvalidReason,
    },
    Failed {
        reason: DocFailReason,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DocApplyItem {
    pub index: u32,
    pub kind: Option<String>,
    pub name: Option<String>,
    pub namespace: Option<String>,
    pub outcome: DocApplyOutcome,
}

/// Result of `manifest_docs_apply` (the ticket is consumed in every case).
/// No rollback and no cross-document transaction.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BatchApply {
    pub documents: Vec<DocApplyItem>,
    pub applied: u32,
    pub failed: u32,
}

fn clean(s: &str) -> String {
    sanitize_capped(s, MAX_OBJECT_NAME_LEN)
}

fn fail_reason(err: &K8xError) -> DocFailReason {
    match err {
        K8xError::K8s { code, reason, .. } => match (code, reason.as_str()) {
            (_, "timeout") => DocFailReason::Timeout,
            (_, "response too large") => DocFailReason::TooLarge,
            (K8sErrorCode::Forbidden | K8sErrorCode::Unauthorized, _) => DocFailReason::Forbidden,
            (K8sErrorCode::NotFound, _) => DocFailReason::NotFound,
            (K8sErrorCode::ServerError | K8sErrorCode::TooManyRequests, _) => DocFailReason::Server,
            _ => DocFailReason::Unknown,
        },
        _ => DocFailReason::Unknown,
    }
}

/// Batch dry-run / apply over `---`-separated documents. Owns the batch
/// tickets; holds no connection (the caller passes `&ClusterConnection`).
#[derive(Debug, Default)]
pub struct MultiDocSession {
    tickets: BatchTickets,
}

/// A document that passed the pure phase: target + SSA body.
struct Prepared {
    target: ResourceRef,
    body: serde_json::Value,
}

impl MultiDocSession {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_tickets(tickets: BatchTickets) -> Self {
        Self { tickets }
    }

    /// The ticket store.
    #[must_use]
    pub fn tickets(&self) -> &BatchTickets {
        &self.tickets
    }

    /// Split → parse → duplicates → resolve → prepare (pure, zero requests),
    /// then per document in order a capped live GET (404 ⇒ create) and ONE
    /// dry-run PATCH. The confirm id is issued ONLY when [`batch_gate`] holds.
    /// A 403 on a document is `Invalid { verbNotAllowed }`; any other
    /// request failure fails the whole call (nothing is issued).
    ///
    /// # Errors
    /// `IpcValidation` (owner / text / namespace, no documents); mapped API
    /// errors (`timeout`, `response too large`, …).
    pub async fn dry_run(
        &self,
        conn: &ClusterConnection,
        conn_id: u64,
        discovery: &ClusterDiscovery,
        owner: ManifestOwner,
        request: &MultiDocDryRunRequest,
        timeout: Duration,
    ) -> Result<BatchDryRun, K8xError> {
        request.validate()?;
        if owner.cluster_id != request.cluster_id {
            return Err(K8xError::IpcValidation(
                "`clusterId` does not match this window's cluster — reopen the editor and retry".to_owned(),
            ));
        }
        let slices = split_documents(&request.text)?;
        if slices.is_empty() {
            return Err(K8xError::IpcValidation(
                "invalid `text`: no documents — add at least one YAML document".to_owned(),
            ));
        }
        // Pure phase: parse every slice, then duplicates over the parsed ones.
        let parsed: Vec<Result<(DocHeader, serde_json::Value), DocInvalidReason>> =
            slices.iter().map(parse_document).collect();
        let headers: Vec<DocHeader> = parsed
            .iter()
            .filter_map(|p| p.as_ref().ok().map(|(h, _)| h.clone()))
            .collect();
        let dup: BTreeSet<u32> = duplicate_indices(&headers).into_iter().collect();
        let mut items: Vec<DocDryRunItem> = Vec::with_capacity(slices.len());
        let mut prepared: Vec<Option<Prepared>> = Vec::with_capacity(slices.len());
        let mut header_pos = 0usize;
        for (slice, entry) in slices.iter().zip(parsed) {
            let mut item = DocDryRunItem {
                index: slice.index,
                start_line: slice.start_line,
                kind: None,
                name: None,
                namespace: None,
                outcome: DocDryRun::Deferred,
            };
            let (header, doc) = match entry {
                Ok(ok) => ok,
                Err(reason) => {
                    item.outcome = refusal(reason);
                    items.push(item);
                    prepared.push(None);
                    continue;
                }
            };
            let pos = header_pos;
            header_pos += 1;
            item.kind = Some(clean(&header.kind));
            item.name = Some(clean(&header.name));
            item.namespace = header.namespace.as_deref().map(clean);
            let ready = if dup.contains(&header.index) {
                Err(DocInvalidReason::Duplicate)
            } else {
                resolve_target(discovery, &header, &request.default_namespace).and_then(|target| {
                    prepare_apply_body(&target, doc)
                        .map(|body| Prepared { target, body })
                        .map_err(|_| DocInvalidReason::Parse)
                })
            };
            match ready {
                Err(reason) => {
                    item.outcome = refusal(reason);
                    items.push(item);
                    prepared.push(None);
                }
                Ok(prep) => {
                    // A dry-run cannot see a namespace an earlier document creates.
                    item.outcome = if namespace_created_earlier(&headers, pos) {
                        DocDryRun::Deferred
                    } else {
                        dry_run_one(conn, &prep, request.force, timeout).await?
                    };
                    items.push(item);
                    prepared.push(Some(prep));
                }
            }
        }
        let outcomes: Vec<DocDryRun> = items.iter().map(|i| i.outcome.clone()).collect();
        let can_apply = batch_gate(&outcomes);
        let confirm_id = if can_apply {
            let bodies: Vec<serde_json::Value> = prepared.into_iter().flatten().map(|p| p.body).collect();
            Some(self.tickets.issue(
                &owner.window_label,
                &owner.cluster_id,
                conn_id,
                bodies,
                request.force,
                &outcomes,
            )?)
        } else {
            None
        };
        Ok(BatchDryRun {
            documents: items,
            can_apply,
            confirm_id,
            force: request.force,
        })
    }

    /// Consume the batch ticket and apply its bodies in order, continuing past
    /// failures. Targets are re-resolved from `discovery` (a kind that is no
    /// longer served is `Failed { unresolved }`).
    ///
    /// # Errors
    /// `IpcValidation` for an unknown / expired / foreign ticket (zero
    /// requests; a foreign attempt keeps the ticket).
    pub async fn apply(
        &self,
        conn: &ClusterConnection,
        conn_id: u64,
        discovery: &ClusterDiscovery,
        window_label: &str,
        request: &MultiDocApplyRequest,
        timeout: Duration,
    ) -> Result<BatchApply, K8xError> {
        request.validate()?;
        let ticket = self
            .tickets
            .take(window_label, &request.cluster_id, conn_id, &request.confirm_id)?;
        let mut documents: Vec<DocApplyItem> = Vec::with_capacity(ticket.bodies.len());
        let (mut applied, mut failed) = (0u32, 0u32);
        for (n, body) in ticket.bodies.iter().enumerate() {
            let index = u32::try_from(n + 1).unwrap_or(u32::MAX);
            let text_of =
                |v: Option<&serde_json::Value>| v.and_then(serde_json::Value::as_str).map(str::to_owned);
            let meta = body.get("metadata");
            let api_version = text_of(body.get("apiVersion")).unwrap_or_default();
            let kind = text_of(body.get("kind")).unwrap_or_default();
            let name = text_of(meta.and_then(|m| m.get("name"))).unwrap_or_default();
            let namespace = text_of(meta.and_then(|m| m.get("namespace")));
            let mut item = DocApplyItem {
                index,
                kind: Some(clean(&kind)),
                name: Some(clean(&name)),
                namespace: namespace.as_deref().map(clean),
                outcome: DocApplyOutcome::Failed {
                    reason: DocFailReason::Unresolved,
                },
            };
            // Empty, NOT "default": the dry-run injected the resolved namespace
            // into every namespaced body, so a body without one is cluster-scoped.
            // If its kind turned namespaced since, "" fails namespace validation
            // (`Failed{unresolved}`, no request) instead of landing in `default`.
            let default_ns = namespace.clone().unwrap_or_default();
            let header = DocHeader {
                index,
                start_line: 0,
                api_version,
                kind,
                name,
                namespace,
            };
            if let Ok(target) = resolve_target(discovery, &header, &default_ns) {
                item.outcome = apply_one(conn, &target, body, ticket.force, timeout).await;
            }
            if matches!(item.outcome, DocApplyOutcome::Applied) {
                applied = applied.saturating_add(1);
            } else {
                failed = failed.saturating_add(1);
            }
            documents.push(item);
        }
        Ok(BatchApply {
            documents,
            applied,
            failed,
        })
    }

    /// Drop every batch ticket of a window (reload / destroy).
    pub fn close_window(&self, window_label: &str) -> usize {
        self.tickets.close_window(window_label)
    }

    /// Drop every batch ticket of a cluster (disconnect / replace).
    pub fn close_cluster(&self, cluster_id: &str) -> usize {
        self.tickets.close_cluster(cluster_id)
    }
}

/// A pure refusal: `Secret` is `Refused`, everything else `Invalid`.
fn refusal(reason: DocInvalidReason) -> DocDryRun {
    if reason == DocInvalidReason::Secret {
        DocDryRun::Refused { reason }
    } else {
        DocDryRun::Invalid { reason }
    }
}

fn not_allowed() -> DocDryRun {
    DocDryRun::Invalid {
        reason: DocInvalidReason::VerbNotAllowed,
    }
}

/// One live GET (404 ⇒ create) + ONE dry-run PATCH.
async fn dry_run_one(
    conn: &ClusterConnection,
    prep: &Prepared,
    force: bool,
    timeout: Duration,
) -> Result<DocDryRun, K8xError> {
    let target = &prep.target;
    let path = target.collection_path();
    let get = fetch_capped(
        conn.client(),
        &path,
        CappedGet::Get(&target.name),
        None,
        MAX_MANIFEST_RESPONSE_BYTES,
    );
    let fetched = tokio::time::timeout(timeout, get)
        .await
        .map_err(|_| request_timeout())?;
    let mut live: Option<serde_json::Value> = match fetched {
        Ok(bytes) => Some(serde_json::from_slice(&bytes).map_err(|_| K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "invalid response".to_owned(),
            hint: "the API server returned an unreadable response — retry".to_owned(),
        })?),
        Err(e) => {
            let e = get_fetch_error(e, target);
            match fail_reason(&e) {
                DocFailReason::NotFound => None,
                DocFailReason::Forbidden => return Ok(not_allowed()),
                _ => return Err(e),
            }
        }
    };
    let created = live.is_none();
    let patch = ssa_patch(conn.client(), target, &prep.body, true, force);
    let patched = match tokio::time::timeout(timeout, patch)
        .await
        .map_err(|_| request_timeout())?
    {
        Ok(p) => p,
        Err(e) if fail_reason(&e) == DocFailReason::Forbidden => return Ok(not_allowed()),
        Err(e) => return Err(e),
    };
    Ok(match patched {
        Patched::Object(mut result) => {
            let changed = match live.as_mut() {
                Some(live) => {
                    // Both diff sides go through the SAME normalization (D4).
                    normalize_for_display(target, live);
                    normalize_for_display(target, &mut result);
                    *live != result
                }
                None => true,
            };
            DocDryRun::Ready { changed, created }
        }
        Patched::Conflict(conflicts) => DocDryRun::Conflict {
            conflicts: u32::try_from(conflicts.len()).unwrap_or(u32::MAX),
        },
        Patched::Invalid(_) => DocDryRun::Invalid {
            reason: DocInvalidReason::Parse,
        },
    })
}

/// ONE real SSA PATCH of a stored body.
async fn apply_one(
    conn: &ClusterConnection,
    target: &ResourceRef,
    body: &serde_json::Value,
    force: bool,
    timeout: Duration,
) -> DocApplyOutcome {
    let run = ssa_patch(conn.client(), target, body, false, force);
    match tokio::time::timeout(timeout, run).await {
        Err(_) => DocApplyOutcome::Failed {
            reason: DocFailReason::Timeout,
        },
        Ok(Err(e)) => DocApplyOutcome::Failed {
            reason: fail_reason(&e),
        },
        Ok(Ok(Patched::Object(_))) => DocApplyOutcome::Applied,
        Ok(Ok(Patched::Conflict(conflicts))) => DocApplyOutcome::Conflict {
            conflicts: u32::try_from(conflicts.len()).unwrap_or(u32::MAX),
        },
        Ok(Ok(Patched::Invalid(_))) => DocApplyOutcome::Invalid {
            reason: DocInvalidReason::Parse,
        },
    }
}
