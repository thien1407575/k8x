//! Values / manifest masking and the A3 impact summary (design §1.3,
//! design-review A1–A3). **Frozen stub (red).** File name deliberately avoids
//! the `redact` glob of `zones.toml` (A10).

use k8x_core::K8xError;
use serde::{Deserialize, Serialize};

/// What every masked value leaf becomes (= `k8x_kube::manifest::SECRET_MASK`).
pub const VALUE_MASK: &str = "<masked>";

/// What a manifest document that cannot be inspected safely is replaced by
/// (parse failure, over-size, `List` / `*List` kind, top-level `items`).
pub const UNPARSED_PLACEHOLDER: &str = "# document hidden: could not be inspected safely";

/// How `helm get values` output is shown. A single variant on purpose
/// (design-review A2): there is no `Redacted` / raw mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ValuesDetail {
    /// Every string / number leaf becomes [`VALUE_MASK`]; bool and null stay;
    /// keys and shape stay.
    #[default]
    Structure,
}

/// Mask a values document (see [`ValuesDetail::Structure`]).
#[must_use]
pub fn mask_values(v: &serde_json::Value, _detail: ValuesDetail) -> serde_json::Value {
    // STUB (red): returns the input unmasked.
    v.clone()
}

/// A manifest after masking. Manual `Debug`: counts only.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaskedManifest {
    /// Documents joined with `---\n`; EVERY document re-serialized from its
    /// normalized value (comments / source text never survive) or replaced by
    /// [`UNPARSED_PLACEHOLDER`].
    pub text: String,
    /// Non-empty documents seen.
    pub docs: u32,
    /// Documents that were Secrets (payload masked).
    pub masked_docs: u32,
    /// Documents replaced by the placeholder.
    pub unparsed_docs: u32,
}

impl std::fmt::Debug for MaskedManifest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MaskedManifest")
            .field("text_bytes", &self.text.len())
            .field("docs", &self.docs)
            .field("masked_docs", &self.masked_docs)
            .field("unparsed_docs", &self.unparsed_docs)
            .finish()
    }
}

/// Split (`k8x_kube::multidoc::split_documents_with` + `SplitLimits::HELM`) →
/// per document: parse (`parse_manifest_text`), then
///
/// - `kind == "Secret"` (ANY apiVersion, or none) ⇒ `data` / `stringData` /
///   last-applied masked (`normalize_for_display`), counted in `masked_docs`;
/// - `kind == "List"` or ending in `List`, or a top-level `items` array ⇒
///   placeholder (design-review A1: a List can hide a Secret);
/// - parse failure / over-size ⇒ placeholder;
/// - otherwise `normalize_for_display` + `render_manifest`.
///
/// # Errors
/// `IpcValidation` from the split caps (500 documents / 8 MiB).
pub fn mask_manifest(text: &str) -> Result<MaskedManifest, K8xError> {
    // STUB (red): returns the input verbatim, counting nothing.
    Ok(MaskedManifest {
        text: text.to_owned(),
        docs: 0,
        masked_docs: 0,
        unparsed_docs: 0,
    })
}

/// Static facts about what a release changes (design-review A3) — shown in
/// the rollback / uninstall dialog. Counts only, no names or values.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ImpactSummary {
    /// Inspected documents.
    pub total: u32,
    /// `(kind, count)` sorted by kind.
    pub by_kind: Vec<(String, u32)>,
    /// Namespaced documents whose `metadata.namespace` is set and differs
    /// from the release namespace (no namespace ⇒ release namespace).
    pub outside_namespace: u32,
    /// Documents of a cluster-scoped kind (static list: `Namespace`,
    /// `ClusterRole`, `ClusterRoleBinding`, `CustomResourceDefinition`,
    /// `PersistentVolume`, `StorageClass`, `IngressClass`, `PriorityClass`,
    /// `MutatingWebhookConfiguration`, `ValidatingWebhookConfiguration`,
    /// `APIService`, `CSIDriver`, `RuntimeClass`).
    pub cluster_scoped: u32,
    /// Any `Role` / `RoleBinding` / `ClusterRole` / `ClusterRoleBinding`.
    pub rbac: bool,
    /// Documents hidden by the placeholder (a `List` holding a
    /// `ClusterRoleBinding` shows up HERE, never as `rbac == false` alone).
    pub uninspected: u32,
}

/// Summarize a manifest (it is masked/split exactly like [`mask_manifest`];
/// placeholder documents count in `uninspected`, not in `total`).
#[must_use]
pub fn summarize_manifest(_text: &str, _release_namespace: &str) -> ImpactSummary {
    // STUB (red).
    ImpactSummary::default()
}
