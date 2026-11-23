//! Values / manifest masking and the A3 impact summary (design §1.3,
//! design-review A1–A3). File name deliberately avoids the `redact` glob of
//! `zones.toml` (A10).

use std::collections::BTreeMap;

use k8x_core::K8xError;
use k8x_kube::manifest::{ResourceRef, normalize_for_display, parse_manifest_text, render_manifest};
use k8x_kube::multidoc::{SplitLimits, split_documents_with};
use k8x_kube::sanitize::sanitize_capped;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What every masked value leaf becomes (= `k8x_kube::manifest::SECRET_MASK`).
pub const VALUE_MASK: &str = "<masked>";

/// What a manifest document that cannot be inspected safely is replaced by
/// (parse failure, over-size, `List` / `*List` kind, top-level `items`).
pub const UNPARSED_PLACEHOLDER: &str = "# document withheld: could not be inspected safely";

/// Longest kind string kept in the summary.
const KIND_CAP: usize = 63;

/// Kinds counted as cluster-scoped (static list, design-review A3).
const CLUSTER_SCOPED_KINDS: &[&str] = &[
    "Namespace",
    "ClusterRole",
    "ClusterRoleBinding",
    "CustomResourceDefinition",
    "PersistentVolume",
    "StorageClass",
    "IngressClass",
    "PriorityClass",
    "MutatingWebhookConfiguration",
    "ValidatingWebhookConfiguration",
    "APIService",
    "CSIDriver",
    "RuntimeClass",
];

const RBAC_KINDS: &[&str] = &["Role", "RoleBinding", "ClusterRole", "ClusterRoleBinding"];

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
pub fn mask_values(v: &serde_json::Value, detail: ValuesDetail) -> serde_json::Value {
    match detail {
        ValuesDetail::Structure => mask_structure(v),
    }
}

fn mask_structure(v: &Value) -> Value {
    match v {
        Value::String(_) | Value::Number(_) => Value::String(VALUE_MASK.to_owned()),
        Value::Bool(_) | Value::Null => v.clone(),
        Value::Array(items) => Value::Array(items.iter().map(mask_structure).collect()),
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(k, item)| (k.clone(), mask_structure(item)))
                .collect(),
        ),
    }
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

/// One classified document.
enum Doc {
    /// Cannot be inspected safely (parse failure, List, top-level items).
    Hidden,
    /// A Secret (any apiVersion), payload masked.
    Secret(Value),
    /// Any other object, display-normalized.
    Plain(Value),
}

fn kind_of(v: &Value) -> Option<&str> {
    v.get("kind").and_then(Value::as_str)
}

fn is_list_like(v: &Value) -> bool {
    kind_of(v).is_some_and(|k| k.ends_with("List")) || v.get("items").is_some_and(Value::is_array)
}

/// Display target used for normalization. `secrets` forces the Secret masking
/// whatever the document's own apiVersion says.
fn display_target(secret: bool) -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: if secret { "secrets" } else { "objects" }.to_owned(),
        namespace: None,
        name: "x".to_owned(),
    }
}

fn classify(text: &str) -> Doc {
    let Ok(mut value) = parse_manifest_text(text) else {
        return Doc::Hidden;
    };
    // `!is_object()` is dead today (`parse_manifest_text` rejects a non-mapping); kept as defence in depth.
    if !value.is_object() || is_list_like(&value) {
        return Doc::Hidden;
    }
    if kind_of(&value) == Some("Secret") {
        normalize_for_display(&display_target(true), &mut value);
        // A payload that is not a mapping is masked wholesale.
        for key in ["data", "stringData"] {
            if let Some(slot) = value.get_mut(key)
                && !slot.is_object()
            {
                *slot = Value::String(VALUE_MASK.to_owned());
            }
        }
        return Doc::Secret(value);
    }
    normalize_for_display(&display_target(false), &mut value);
    Doc::Plain(value)
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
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
    let slices = split_documents_with(text, &SplitLimits::HELM)?;
    let mut rendered: Vec<String> = Vec::with_capacity(slices.len());
    let mut masked_docs = 0usize;
    let mut unparsed_docs = 0usize;
    for slice in &slices {
        let (value, secret) = match classify(&slice.text) {
            Doc::Hidden => (None, false),
            Doc::Secret(v) => (Some(v), true),
            Doc::Plain(v) => (Some(v), false),
        };
        match value.map(|v| render_manifest(&v)) {
            Some(Ok(doc)) => {
                if secret {
                    masked_docs += 1;
                }
                rendered.push(doc);
            }
            _ => {
                unparsed_docs += 1;
                rendered.push(format!("{UNPARSED_PLACEHOLDER}\n"));
            }
        }
    }
    Ok(MaskedManifest {
        text: rendered.join("---\n"),
        docs: count(slices.len()),
        masked_docs: count(masked_docs),
        unparsed_docs: count(unparsed_docs),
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
pub fn summarize_manifest(text: &str, release_namespace: &str) -> ImpactSummary {
    let Ok(slices) = split_documents_with(text, &SplitLimits::HELM) else {
        // Fail closed: the text could not even be split.
        return ImpactSummary {
            uninspected: 1,
            ..ImpactSummary::default()
        };
    };
    let mut summary = ImpactSummary::default();
    let mut kinds: BTreeMap<String, u32> = BTreeMap::new();
    for slice in &slices {
        let value = match classify(&slice.text) {
            Doc::Hidden => {
                summary.uninspected = summary.uninspected.saturating_add(1);
                continue;
            }
            Doc::Secret(v) | Doc::Plain(v) => v,
        };
        summary.total = summary.total.saturating_add(1);
        let kind = kind_of(&value).unwrap_or_default();
        let entry = kinds.entry(sanitize_capped(kind, KIND_CAP)).or_insert(0);
        *entry = entry.saturating_add(1);
        if RBAC_KINDS.contains(&kind) {
            summary.rbac = true;
        }
        if CLUSTER_SCOPED_KINDS.contains(&kind) {
            summary.cluster_scoped = summary.cluster_scoped.saturating_add(1);
            continue;
        }
        let namespace = value
            .get("metadata")
            .and_then(|m| m.get("namespace"))
            .and_then(Value::as_str);
        if namespace.is_some_and(|ns| !ns.is_empty() && ns != release_namespace) {
            summary.outside_namespace = summary.outside_namespace.saturating_add(1);
        }
    }
    summary.by_kind = kinds.into_iter().collect();
    summary
}
