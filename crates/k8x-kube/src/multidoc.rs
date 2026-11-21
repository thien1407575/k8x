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

use k8x_core::K8xError;
use serde::Serialize;

use crate::discovery::ClusterDiscovery;
use crate::manifest::ResourceRef;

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
        // PLACEHOLDER (red): must omit the text (print its byte length only).
        f.debug_struct("DocSlice")
            .field("index", &self.index)
            .field("start_line", &self.start_line)
            .field("text", &self.text)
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
pub fn split_documents_with(_text: &str, _limits: &SplitLimits) -> Result<Vec<DocSlice>, K8xError> {
    // PLACEHOLDER (red)
    Ok(Vec::new())
}

/// Parse one slice with the frozen single-document parser and extract its
/// header. Returns the parsed value UNCHANGED (SSA body preparation happens
/// later, per target).
///
/// # Errors
/// A [`DocInvalidReason`] token (precedence: `Parse`, then `Secret`, then
/// `MissingApiVersion` / `MissingKind`, then name: `GenerateName` /
/// `MissingName` / `InvalidName`, then `InvalidNamespace`).
pub fn parse_document(_slice: &DocSlice) -> Result<(DocHeader, serde_json::Value), DocInvalidReason> {
    // PLACEHOLDER (red)
    Err(DocInvalidReason::Parse)
}

/// Map a header to the object it addresses. Pure, zero requests.
///
/// # Errors
/// `UnknownKind`, `VerbNotAllowed`, `ClusterScopedHasNamespace`,
/// `InvalidNamespace` (bad `default_namespace` for a namespaced kind),
/// `Secret`, `InvalidName`.
pub fn resolve_target(
    _discovery: &ClusterDiscovery,
    _header: &DocHeader,
    _default_namespace: &str,
) -> Result<ResourceRef, DocInvalidReason> {
    // PLACEHOLDER (red)
    Err(DocInvalidReason::UnknownKind)
}

/// `true` when an EARLIER document (position < `position`) is the `v1` /
/// `Namespace` the document at `position` lives in. Used to mark a dry-run
/// that cannot succeed yet as deferred instead of invalid.
#[must_use]
pub fn namespace_created_earlier(_headers: &[DocHeader], _position: usize) -> bool {
    // PLACEHOLDER (red)
    false
}

/// `index` values of every document whose identity (apiVersion, kind,
/// namespace, name — case-sensitive; `None` namespace ≠ `Some`) repeats an
/// earlier document. The first occurrence is never listed.
#[must_use]
pub fn duplicate_indices(_headers: &[DocHeader]) -> Vec<u32> {
    // PLACEHOLDER (red)
    Vec::new()
}
