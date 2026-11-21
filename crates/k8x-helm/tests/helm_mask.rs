//! CS-33 slice 33-2b acceptance tests — values masking (A2), manifest masking
//! (A1), the A3 impact summary (design §1.3; design-review A1–A3, A10).
//! Planner-owned — READ-ONLY for implementers. The point of every test here:
//! a marker string planted in a payload must NEVER appear in any output or
//! `Debug`, and anything that cannot be inspected is hidden (fail closed).

use k8x_helm::{
    ImpactSummary, MaskedManifest, UNPARSED_PLACEHOLDER, VALUE_MASK, ValuesDetail, mask_manifest,
    mask_values, summarize_manifest,
};
use serde_json::json;

const MARKER: &str = "TOPSECRET-MARKER-7f3a";

fn masked(text: &str) -> MaskedManifest {
    mask_manifest(text).expect("within the helm caps")
}

fn assert_clean(m: &MaskedManifest) {
    assert!(!m.text.contains(MARKER), "marker leaked into text:\n{}", m.text);
    assert!(!format!("{m:?}").contains(MARKER), "marker leaked into Debug");
}

// ---- values (A2) ---------------------------------------------------------------

#[test]
fn values_detail_has_exactly_one_variant_structure() {
    // Compile-time: an exhaustive match over a single variant. Adding a
    // `Redacted` / raw variant breaks this test (design-review A2).
    let d = ValuesDetail::default();
    match d {
        ValuesDetail::Structure => {}
    }
    assert_eq!(serde_json::to_value(d).expect("ser"), json!("structure"));
    assert_eq!(
        serde_json::from_str::<ValuesDetail>("\"structure\"").expect("de"),
        ValuesDetail::Structure
    );
    for other in ["\"redacted\"", "\"raw\"", "\"full\"", "\"Structure\""] {
        assert!(
            serde_json::from_str::<ValuesDetail>(other).is_err(),
            "{other} must not deserialize"
        );
    }
}

#[test]
fn structure_masks_every_string_and_number_leaf_and_keeps_shape() {
    let v = json!({
        "image": {"repository": "nginx", "tag": "1.25", "pullPolicy": "Always"},
        "replicaCount": 3,
        "ratio": 0.5,
        "enabled": true,
        "disabled": false,
        "nothing": null,
        "ports": [80, 443, {"name": "http", "port": 8080}],
        "env": [{"name": "DB_PASSWORD", "value": MARKER}],
        "password": MARKER,
        "empty": {},
        "none": []
    });
    let out = mask_values(&v, ValuesDetail::Structure);
    assert!(!out.to_string().contains(MARKER), "{out}");
    assert!(
        !out.to_string().contains("nginx"),
        "every string leaf is masked: {out}"
    );
    assert_eq!(out["image"]["repository"], json!(VALUE_MASK));
    assert_eq!(out["image"]["tag"], json!(VALUE_MASK));
    assert_eq!(out["replicaCount"], json!(VALUE_MASK), "numbers are masked too");
    assert_eq!(out["ratio"], json!(VALUE_MASK));
    assert_eq!(out["enabled"], json!(true), "bool kept");
    assert_eq!(out["disabled"], json!(false));
    assert_eq!(out["nothing"], json!(null), "null kept");
    assert_eq!(out["ports"][0], json!(VALUE_MASK));
    assert_eq!(out["ports"][2]["name"], json!(VALUE_MASK));
    assert_eq!(out["env"][0]["value"], json!(VALUE_MASK));
    assert_eq!(
        out["env"][0]["name"],
        json!(VALUE_MASK),
        "even a sibling `name` is a string leaf"
    );
    assert_eq!(out["empty"], json!({}), "shape kept");
    assert_eq!(out["none"], json!([]));
    assert_eq!(out["ports"].as_array().map(Vec::len), Some(3));
    assert_eq!(VALUE_MASK, "<masked>");
}

#[test]
fn structure_keeps_keys_including_sensitive_looking_ones_and_masks_the_leaf() {
    let out = mask_values(
        &json!({"auth": {"token": MARKER, "nested": {"apiKey": MARKER}}}),
        ValuesDetail::Structure,
    );
    assert!(out["auth"]["token"].is_string());
    assert_eq!(out["auth"]["token"], json!(VALUE_MASK));
    assert_eq!(out["auth"]["nested"]["apiKey"], json!(VALUE_MASK));
    assert!(!out.to_string().contains(MARKER));
}

#[test]
fn structure_on_a_scalar_root_and_on_deep_nesting() {
    assert_eq!(
        mask_values(&json!("x"), ValuesDetail::Structure),
        json!(VALUE_MASK)
    );
    assert_eq!(mask_values(&json!(5), ValuesDetail::Structure), json!(VALUE_MASK));
    assert_eq!(mask_values(&json!(null), ValuesDetail::Structure), json!(null));
    let mut deep = json!(MARKER);
    for _ in 0..40 {
        deep = json!({"a": [deep]});
    }
    assert!(
        !mask_values(&deep, ValuesDetail::Structure)
            .to_string()
            .contains(MARKER)
    );
}

// ---- manifest: Secrets ---------------------------------------------------------

#[test]
fn secret_payload_never_appears() {
    let text = format!(
        "---\n# Source: chart/templates/secret.yaml\napiVersion: v1\nkind: Secret\nmetadata:\n  name: creds\n  annotations:\n    kubectl.kubernetes.io/last-applied-configuration: '{{\"data\":\"{MARKER}\"}}'\ntype: Opaque\ndata:\n  password: {MARKER}\nstringData:\n  token: {MARKER}\n"
    );
    let m = masked(&text);
    assert_clean(&m);
    assert_eq!(m.docs, 1);
    assert_eq!(m.masked_docs, 1);
    assert_eq!(m.unparsed_docs, 0);
    assert!(
        m.text.contains("creds"),
        "the Secret's name stays visible:\n{}",
        m.text
    );
    assert!(
        m.text.contains(VALUE_MASK),
        "values replaced by the mask:\n{}",
        m.text
    );
}

#[test]
fn a_document_with_kind_secret_is_masked_whatever_its_apiversion() {
    for head in [
        "apiVersion: v2\nkind: Secret",
        "kind: Secret",
        "apiVersion: bitnami.com/v1\nkind: Secret",
    ] {
        let text =
            format!("{head}\nmetadata:\n  name: s\ndata:\n  k: {MARKER}\nstringData:\n  k2: {MARKER}\n");
        assert_clean(&masked(&text));
    }
}

// ---- manifest: A1 List / items -------------------------------------------------

#[test]
fn a_list_holding_a_secret_is_replaced_by_the_placeholder() {
    let text = format!(
        "apiVersion: v1\nkind: List\nitems:\n- apiVersion: v1\n  kind: Secret\n  metadata:\n    name: hidden\n  data:\n    password: {MARKER}\n"
    );
    let m = masked(&text);
    assert_clean(&m);
    assert!(m.text.contains(UNPARSED_PLACEHOLDER), "{}", m.text);
    assert!(
        !m.text.contains("hidden"),
        "nothing of the List survives:\n{}",
        m.text
    );
    assert_eq!((m.docs, m.unparsed_docs, m.masked_docs), (1, 1, 0));
}

#[test]
fn every_kind_ending_in_list_is_replaced() {
    for kind in [
        "List",
        "SecretList",
        "ConfigMapList",
        "DeploymentList",
        "FooBarList",
    ] {
        let text = format!(
            "apiVersion: v1\nkind: {kind}\nmetadata:\n  name: x\nitems:\n- apiVersion: v1\n  kind: Secret\n  data:\n    p: {MARKER}\n"
        );
        let m = masked(&text);
        assert_clean(&m);
        assert!(m.text.contains(UNPARSED_PLACEHOLDER), "{kind}: {}", m.text);
        assert_eq!(m.unparsed_docs, 1, "{kind}");
    }
}

#[test]
fn a_list_kind_without_items_is_still_replaced() {
    let m = masked("apiVersion: v1\nkind: List\nmetadata:\n  name: x\n");
    assert!(m.text.contains(UNPARSED_PLACEHOLDER));
}

#[test]
fn a_top_level_items_array_of_any_kind_is_replaced() {
    let text = format!(
        "apiVersion: example.com/v1\nkind: Bundle\nmetadata:\n  name: b\nitems:\n- kind: Secret\n  data:\n    p: {MARKER}\n"
    );
    let m = masked(&text);
    assert_clean(&m);
    assert!(m.text.contains(UNPARSED_PLACEHOLDER));
    assert_eq!(m.unparsed_docs, 1);
}

#[test]
fn a_list_nested_in_a_list_is_replaced_as_one_document() {
    let text = format!(
        "apiVersion: v1\nkind: List\nitems:\n- apiVersion: v1\n  kind: List\n  items:\n  - apiVersion: v1\n    kind: Secret\n    data:\n      p: {MARKER}\n"
    );
    let m = masked(&text);
    assert_clean(&m);
    assert_eq!(m.unparsed_docs, 1);
}

#[test]
fn nested_items_keys_of_ordinary_objects_are_not_replaced() {
    // `volumes[].configMap.items` is everywhere in real charts: only a TOP-LEVEL
    // `items` array (or a *List kind) triggers the placeholder.
    let text = "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  template:\n    spec:\n      volumes:\n      - name: cfg\n        configMap:\n          name: c\n          items:\n          - key: a\n            path: b\n";
    let m = masked(text);
    assert_eq!(m.unparsed_docs, 0, "{}", m.text);
    assert!(m.text.contains("web") && !m.text.contains(UNPARSED_PLACEHOLDER));
    let cm = "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: c\ndata:\n  items: not-a-list\n";
    assert_eq!(masked(cm).unparsed_docs, 0);
}

// ---- manifest: re-serialization, fail closed -----------------------------------

#[test]
fn output_is_reserialized_so_comments_and_source_text_never_survive() {
    let text = format!(
        "# Source: chart/templates/cm.yaml  {MARKER}\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cfg # trailing {MARKER}\ndata:\n  a: b\n"
    );
    let m = masked(&text);
    assert_clean(&m);
    assert!(
        m.text.contains("cfg") && m.text.contains("kind: ConfigMap"),
        "{}",
        m.text
    );
    assert_eq!((m.docs, m.masked_docs, m.unparsed_docs), (1, 0, 0));
}

#[test]
fn an_unparsable_document_is_replaced_not_shown_raw() {
    let text = format!(
        "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ok\n---\n\tthis: is: not [valid yaml {MARKER}\n---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: after\n"
    );
    let m = masked(&text);
    assert_clean(&m);
    assert_eq!(m.docs, 3);
    assert_eq!(m.unparsed_docs, 1);
    assert!(m.text.contains(UNPARSED_PLACEHOLDER));
    assert!(
        m.text.contains("name: ok") && m.text.contains("name: after"),
        "neighbours still shown:\n{}",
        m.text
    );
}

#[test]
fn anchors_and_merge_keys_are_not_expanded_into_output() {
    let text = format!(
        "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\ndata:\n  x: &anc {MARKER}\n  y: *anc\n"
    );
    let m = masked(&text);
    assert_clean(&m);
    assert_eq!(
        m.unparsed_docs, 1,
        "parse_manifest_text rejects anchors ⇒ placeholder"
    );
}

#[test]
fn an_over_one_mib_document_becomes_a_placeholder_not_an_error() {
    let big = "z".repeat(1024 * 1024 + 4096);
    let text = format!(
        "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: big\ndata:\n  blob: {MARKER}{big}\n---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: small\n"
    );
    let m = masked(&text);
    assert_clean(&m);
    assert_eq!((m.docs, m.unparsed_docs), (2, 1));
    assert!(m.text.contains("name: small"));
}

#[test]
fn documents_are_joined_with_separator_lines_and_leading_separator_is_ignored() {
    let text = "---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: one\n---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: two\n";
    let m = masked(text);
    assert_eq!(m.docs, 2);
    assert!(m.text.contains("name: one") && m.text.contains("name: two"));
    assert!(
        m.text.contains("\n---\n"),
        "documents separated by a `---` line:\n{}",
        m.text
    );
    assert!(!m.text.starts_with("---"), "no leading separator:\n{}", m.text);
}

#[test]
fn empty_and_comment_only_manifests_have_no_documents() {
    for t in ["", "\n", "# nothing\n", "---\n---\n"] {
        let m = masked(t);
        assert_eq!((m.docs, m.masked_docs, m.unparsed_docs), (0, 0, 0), "{t:?}");
    }
}

#[test]
fn helm_caps_are_five_hundred_documents() {
    let doc = |i: usize| format!("apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: c{i}\n");
    let at_cap = (0..500).map(doc).collect::<Vec<_>>().join("---\n");
    assert_eq!(masked(&at_cap).docs, 500);
    let over = (0..501).map(doc).collect::<Vec<_>>().join("---\n");
    match mask_manifest(&over) {
        Err(k8x_core::K8xError::IpcValidation(m)) => assert!(m.contains("documents"), "{m}"),
        other => panic!("expected IpcValidation naming documents, got {other:?}"),
    }
}

#[test]
fn debug_of_masked_manifest_prints_counts_only() {
    let m = MaskedManifest {
        text: format!("kept {MARKER}"),
        docs: 3,
        masked_docs: 1,
        unparsed_docs: 0,
    };
    let dbg = format!("{m:?}");
    assert!(!dbg.contains(MARKER), "{dbg}");
}

#[test]
fn placeholder_and_mask_constants_are_pinned() {
    assert_eq!(VALUE_MASK, "<masked>");
    assert!(
        UNPARSED_PLACEHOLDER.starts_with('#'),
        "a YAML comment, so the joined text stays valid YAML"
    );
    assert!(!UNPARSED_PLACEHOLDER.contains('\n'));
}

// ---- A3: impact summary ----------------------------------------------------------

fn doc(kind: &str, api: &str, name: &str, ns: Option<&str>) -> String {
    let ns = ns.map(|n| format!("  namespace: {n}\n")).unwrap_or_default();
    format!("apiVersion: {api}\nkind: {kind}\nmetadata:\n  name: {name}\n{ns}")
}

#[test]
fn summary_counts_kinds_outside_namespace_cluster_scoped_and_rbac() {
    let text = [
        doc("Deployment", "apps/v1", "web", Some("shop")),
        doc("Service", "v1", "web", None), // no namespace ⇒ the release namespace
        doc("ConfigMap", "v1", "elsewhere", Some("other")),
        doc("ClusterRole", "rbac.authorization.k8s.io/v1", "cr", None),
        doc("ClusterRoleBinding", "rbac.authorization.k8s.io/v1", "crb", None),
        doc("Namespace", "v1", "extra", None),
    ]
    .join("---\n");
    let s = summarize_manifest(&text, "shop");
    assert_eq!(s.total, 6);
    assert_eq!(s.outside_namespace, 1, "only the ConfigMap in `other`");
    assert_eq!(s.cluster_scoped, 3, "ClusterRole, ClusterRoleBinding, Namespace");
    assert!(s.rbac);
    assert_eq!(s.uninspected, 0);
    let kinds: Vec<&str> = s.by_kind.iter().map(|(k, _)| k.as_str()).collect();
    let mut sorted = kinds.clone();
    sorted.sort_unstable();
    assert_eq!(kinds, sorted, "by_kind is sorted by kind");
    let count = |k: &str| s.by_kind.iter().find(|(kk, _)| kk == k).map(|(_, n)| *n);
    assert_eq!(count("Deployment"), Some(1));
    assert_eq!(count("ConfigMap"), Some(1));
    assert_eq!(count("ClusterRole"), Some(1));
}

#[test]
fn summary_without_rbac_or_cluster_scope_is_all_zero_flags() {
    let text = [
        doc("Deployment", "apps/v1", "web", None),
        doc("Service", "v1", "web", Some("shop")),
    ]
    .join("---\n");
    let s = summarize_manifest(&text, "shop");
    assert_eq!(
        (s.total, s.outside_namespace, s.cluster_scoped, s.uninspected),
        (2, 0, 0, 0)
    );
    assert!(!s.rbac);
}

#[test]
fn role_and_rolebinding_count_as_rbac_but_not_cluster_scoped() {
    let text = [
        doc("Role", "rbac.authorization.k8s.io/v1", "r", Some("shop")),
        doc("RoleBinding", "rbac.authorization.k8s.io/v1", "rb", Some("shop")),
    ]
    .join("---\n");
    let s = summarize_manifest(&text, "shop");
    assert!(s.rbac);
    assert_eq!(s.cluster_scoped, 0);
}

#[test]
fn a_list_hiding_a_clusterrolebinding_is_surfaced_as_uninspected_never_silently_clean() {
    let text = format!(
        "{}---\napiVersion: v1\nkind: List\nitems:\n- apiVersion: rbac.authorization.k8s.io/v1\n  kind: ClusterRoleBinding\n  metadata:\n    name: sneaky\n",
        doc("Deployment", "apps/v1", "web", None)
    );
    let s = summarize_manifest(&text, "shop");
    assert_eq!(s.uninspected, 1, "the UI must be able to warn: {s:?}");
    assert_eq!(s.total, 1, "placeholder documents are not counted as inspected");
    assert!(
        !s.rbac,
        "rbac only reports what was inspected — `uninspected` carries the warning"
    );
}

#[test]
fn an_unparsable_document_counts_as_uninspected() {
    let text = format!(
        "{}---\n\t:::{MARKER}\n",
        doc("Deployment", "apps/v1", "web", None)
    );
    let s = summarize_manifest(&text, "shop");
    assert_eq!((s.total, s.uninspected), (1, 1));
}

#[test]
fn summary_of_an_empty_manifest_is_the_default() {
    assert_eq!(summarize_manifest("", "shop"), ImpactSummary::default());
}

#[test]
fn summary_carries_no_names_or_values() {
    let text = format!("apiVersion: v1\nkind: Secret\nmetadata:\n  name: {MARKER}\ndata:\n  k: {MARKER}\n");
    let s = summarize_manifest(&text, "shop");
    assert!(!format!("{s:?}").contains(MARKER), "counts only: {s:?}");
    assert!(!serde_json::to_string(&s).expect("ser").contains(MARKER));
}
