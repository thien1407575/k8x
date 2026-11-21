//! CS-33 slice 33-1 acceptance tests — multi-document YAML split, per-document
//! header / Secret refusal, target resolution, batch helpers
//! (openspec/changes/cs-33-helm-topology/design.md §3, module contract in
//! `crates/k8x-kube/src/multidoc.rs`). Planner-owned — READ-ONLY for
//! implementers. Pure: no cluster, no network.

use k8x_kube::discovery::{ApiResourceInfo, ClusterDiscovery};
use k8x_kube::manifest::{MAX_MANIFEST_TEXT_BYTES, parse_manifest_text};
use k8x_kube::multidoc::{
    DocHeader, DocInvalidReason, DocSlice, HELM_MAX_DOCS, HELM_MAX_TEXT_BYTES, MAX_BATCH_TEXT_BYTES,
    MAX_DOCS, SplitLimits, duplicate_indices, namespace_created_earlier, parse_document, resolve_target,
    split_documents, split_documents_with,
};

const MARKER: &str = "DOC-TEXT-MARKER-CS33";

fn texts(text: &str) -> Vec<DocSlice> {
    split_documents(text).expect("split ok")
}

fn cm(name: &str) -> String {
    format!("apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: {name}\n")
}

fn slice(text: &str) -> DocSlice {
    DocSlice {
        index: 1,
        start_line: 1,
        text: text.to_owned(),
    }
}

fn err_text(r: Result<Vec<DocSlice>, k8x_core::K8xError>) -> String {
    match r {
        Err(k8x_core::K8xError::IpcValidation(m)) => m,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

// ---------------------------------------------------------------- split

#[test]
fn split_empty_blank_and_comment_only_texts_have_no_documents() {
    assert!(texts("").is_empty());
    assert!(texts("\n\n  \n").is_empty());
    assert!(texts("# just a comment\n---\n# another\n---\n").is_empty());
}

#[test]
fn split_single_document_without_separator() {
    let s = texts(&cm("a"));
    assert_eq!(s.len(), 1);
    assert_eq!((s[0].index, s[0].start_line), (1, 1));
    assert!(s[0].text.contains("name: a"));
}

#[test]
fn split_leading_separator_moves_start_line() {
    let s = texts(&format!("---\n{}", cm("a")));
    assert_eq!(s.len(), 1);
    assert_eq!((s[0].index, s[0].start_line), (1, 2));
}

#[test]
fn split_three_documents_in_order_with_positions() {
    let text = format!("{}---\n{}---\n{}", cm("a"), cm("b"), cm("c"));
    let s = texts(&text);
    assert_eq!(s.len(), 3);
    assert_eq!(s.iter().map(|d| d.index).collect::<Vec<_>>(), vec![1, 2, 3]);
    assert_eq!(s.iter().map(|d| d.start_line).collect::<Vec<_>>(), vec![1, 6, 11]);
    for (d, want) in s.iter().zip(["a", "b", "c"]) {
        let v = parse_manifest_text(&d.text).expect("slice parses as ONE document");
        assert_eq!(v["metadata"]["name"], want);
        assert!(!d.text.contains("---"), "separator never leaks into a slice");
    }
}

#[test]
fn split_skips_empty_and_comment_only_documents_but_keeps_positions() {
    let text = format!("{}---\n---\n# nothing here\n---\n{}", cm("a"), cm("b"));
    let s = texts(&text);
    assert_eq!(s.len(), 2);
    assert_eq!(s.iter().map(|d| d.index).collect::<Vec<_>>(), vec![1, 2]);
    assert_eq!(s[0].start_line, 1);
    assert_eq!(s[1].start_line, 9);
}

#[test]
fn split_separator_line_may_carry_a_comment_but_not_content() {
    let ok = texts(&format!("--- # first\n{}--- \t# second\n{}", cm("a"), cm("b")));
    assert_eq!(ok.len(), 2);
    let msg = err_text(split_documents("--- foo: 1\nbar: 2\n"));
    assert!(!msg.contains("foo"), "never echoes the document: {msg}");
}

#[test]
fn split_document_end_marker_terminates_a_document() {
    let s = texts(&format!("{}...\n---\n{}", cm("a"), cm("b")));
    assert_eq!(s.len(), 2);
    assert!(!s[0].text.contains("..."));
}

#[test]
fn split_only_column_zero_markers_split() {
    // Block scalar content: an indented `---` stays inside the document.
    let doc = "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\ndata:\n  k: |\n    x\n    ---\n    y\n";
    let s = texts(doc);
    assert_eq!(s.len(), 1);
    assert!(s[0].text.contains("    ---\n"));
    // `----` and `---x` are not separators either.
    assert_eq!(texts("a: 1\n----\nb: 2\n").len(), 1);
    assert_eq!(texts("a: 1\n---x\nb: 2\n").len(), 1);
}

#[test]
fn split_normalizes_crlf_and_strips_a_bom() {
    let lf = texts(&format!("{}---\n{}", cm("a"), cm("b")));
    let crlf_text = format!("\u{feff}{}---\n{}", cm("a"), cm("b")).replace('\n', "\r\n");
    let crlf = texts(&crlf_text);
    assert_eq!(crlf.len(), 2);
    assert!(crlf.iter().all(|d| !d.text.contains('\r')));
    assert_eq!(
        lf.iter().map(|d| d.text.clone()).collect::<Vec<_>>(),
        crlf.iter().map(|d| d.text.clone()).collect::<Vec<_>>()
    );
}

#[test]
fn split_tolerates_missing_final_newline_and_trailing_separator() {
    assert_eq!(texts("a: 1").len(), 1);
    assert_eq!(texts(&format!("{}---\n", cm("a"))).len(), 1);
}

#[test]
fn split_document_count_cap() {
    let many = |n: usize| (0..n).map(|i| format!("---\nk: v{i}\n")).collect::<String>();
    assert_eq!(texts(&many(MAX_DOCS)).len(), MAX_DOCS);
    let msg = err_text(split_documents(&many(MAX_DOCS + 1)));
    assert!(msg.contains("documents"), "names `documents`: {msg}");
}

#[test]
fn split_size_caps_name_text_and_run_before_scanning() {
    let big = "a".repeat(MAX_BATCH_TEXT_BYTES + 1);
    assert!(err_text(split_documents(&big)).contains("text"));
    // One document over the per-document cap inside a smaller whole.
    let doc = format!("k: {}\n", "a".repeat(MAX_MANIFEST_TEXT_BYTES + 1));
    assert!(doc.len() < MAX_BATCH_TEXT_BYTES);
    assert!(err_text(split_documents(&doc)).contains("text"));
}

#[test]
fn doc_slice_debug_omits_text_and_wire_shape_is_camel_case() {
    let d = DocSlice {
        index: 2,
        start_line: 7,
        text: format!("k: {MARKER}\n"),
    };
    let dbg = format!("{d:?}");
    assert!(!dbg.contains(MARKER), "Debug must not print document text: {dbg}");
    let v = serde_json::to_value(&d).expect("serialize");
    assert_eq!(v["index"], 2);
    assert_eq!(v["startLine"], 7);
    assert!(v["text"].as_str().is_some_and(|t| t.contains(MARKER)));
}

#[test]
fn split_errors_never_echo_document_text() {
    let msg = err_text(split_documents(&format!("--- {MARKER}: 1\n")));
    assert!(!msg.contains(MARKER));
}

// ------------------------------------------------------- parse_document

#[test]
fn parse_document_extracts_header_and_returns_value_unchanged() {
    let s = DocSlice {
        index: 3,
        start_line: 12,
        text: "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: shop\nspec: {}\n"
            .to_owned(),
    };
    let (h, v) = parse_document(&s).expect("ok");
    assert_eq!(
        h,
        DocHeader {
            index: 3,
            start_line: 12,
            api_version: "apps/v1".to_owned(),
            kind: "Deployment".to_owned(),
            name: "web".to_owned(),
            namespace: Some("shop".to_owned()),
        }
    );
    assert_eq!(v["metadata"]["namespace"], "shop");
    assert!(v.get("spec").is_some(), "value is returned unchanged");
}

#[test]
fn parse_document_without_namespace_has_none() {
    let (h, _) = parse_document(&slice(&cm("a"))).expect("ok");
    assert_eq!(h.namespace, None);
}

#[test]
fn parse_document_rejections_are_static_tokens() {
    let cases: [(&str, DocInvalidReason); 9] = [
        ("a: &x 1\nb: *x\n", DocInvalidReason::Parse),
        ("- a\n- b\n", DocInvalidReason::Parse),
        ("just a scalar\n", DocInvalidReason::Parse),
        (
            "kind: ConfigMap\nmetadata:\n  name: a\n",
            DocInvalidReason::MissingApiVersion,
        ),
        (
            "apiVersion: v1\nmetadata:\n  name: a\n",
            DocInvalidReason::MissingKind,
        ),
        (
            "apiVersion: v1\nkind: ConfigMap\nmetadata: {}\n",
            DocInvalidReason::MissingName,
        ),
        (
            "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  generateName: a-\n",
            DocInvalidReason::GenerateName,
        ),
        (
            "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a/b\n",
            DocInvalidReason::InvalidName,
        ),
        (
            "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n  namespace: Bad_NS\n",
            DocInvalidReason::InvalidNamespace,
        ),
    ];
    for (text, want) in cases {
        assert_eq!(parse_document(&slice(text)).err(), Some(want), "text: {text:?}");
    }
}

#[test]
fn parse_document_two_documents_in_one_slice_is_a_parse_error() {
    assert_eq!(
        parse_document(&slice(&format!("{}---\n{}", cm("a"), cm("b")))).err(),
        Some(DocInvalidReason::Parse)
    );
}

#[test]
fn parse_document_refuses_secrets_even_with_a_namespace_and_data() {
    let t = format!(
        "apiVersion: v1\nkind: Secret\nmetadata:\n  name: db\n  namespace: shop\nstringData:\n  p: {MARKER}\n"
    );
    assert_eq!(parse_document(&slice(&t)).err(), Some(DocInvalidReason::Secret));
}

#[test]
fn invalid_reason_wire_tokens_are_camel_case_strings() {
    let v = serde_json::to_value(DocInvalidReason::ClusterScopedHasNamespace).expect("ser");
    assert_eq!(v, "clusterScopedHasNamespace");
    assert_eq!(
        serde_json::to_value(DocInvalidReason::MissingApiVersion).expect("ser"),
        "missingApiVersion"
    );
}

// -------------------------------------------------------- resolve_target

fn res(
    group: &str,
    version: &str,
    resource: &str,
    kind: &str,
    namespaced: bool,
    verbs: &[&str],
) -> ApiResourceInfo {
    ApiResourceInfo {
        group: group.to_owned(),
        version: version.to_owned(),
        resource: resource.to_owned(),
        kind: kind.to_owned(),
        singular: String::new(),
        namespaced,
        verbs: verbs.iter().map(|v| (*v).to_owned()).collect(),
        short_names: Vec::new(),
        categories: Vec::new(),
        preferred: true,
    }
}

fn discovery() -> ClusterDiscovery {
    let rw = ["get", "list", "create", "patch", "delete"];
    ClusterDiscovery {
        resources: vec![
            res("apps", "v1", "deployments", "Deployment", true, &rw),
            res("", "v1", "configmaps", "ConfigMap", true, &rw),
            res("", "v1", "namespaces", "Namespace", false, &rw),
            res("", "v1", "secrets", "Secret", true, &rw),
            res("example.com", "v1", "widgets", "Widget", true, &rw),
            res(
                "example.com",
                "v1",
                "readonlies",
                "ReadOnly",
                true,
                &["get", "list"],
            ),
            res("metrics.example.com", "v1", "gauges", "Gauge", true, &rw),
        ],
        stale_group_versions: vec!["metrics.example.com/v1".to_owned()],
        skipped: 0,
        truncated: false,
        fetched_at: "2026-11-21T00:00:00Z".to_owned(),
    }
}

fn header(api_version: &str, kind: &str, name: &str, namespace: Option<&str>) -> DocHeader {
    DocHeader {
        index: 1,
        start_line: 1,
        api_version: api_version.to_owned(),
        kind: kind.to_owned(),
        name: name.to_owned(),
        namespace: namespace.map(str::to_owned),
    }
}

#[test]
fn resolve_namespaced_kind_uses_document_namespace_else_default() {
    let d = discovery();
    let r = resolve_target(
        &d,
        &header("apps/v1", "Deployment", "web", Some("shop")),
        "default",
    )
    .expect("ok");
    assert_eq!(
        (
            r.group.as_str(),
            r.version.as_str(),
            r.resource.as_str(),
            r.namespace.as_deref(),
            r.name.as_str()
        ),
        ("apps", "v1", "deployments", Some("shop"), "web")
    );
    let r = resolve_target(&d, &header("v1", "ConfigMap", "c", None), "team-a").expect("ok");
    assert_eq!((r.group.as_str(), r.namespace.as_deref()), ("", Some("team-a")));
    assert!(r.validate().is_ok(), "result is a valid ResourceRef");
}

#[test]
fn resolve_cluster_scoped_kind_has_no_namespace() {
    let d = discovery();
    let r = resolve_target(&d, &header("v1", "Namespace", "shop", None), "default").expect("ok");
    assert_eq!((r.resource.as_str(), r.namespace), ("namespaces", None));
    assert_eq!(
        resolve_target(&d, &header("v1", "Namespace", "shop", Some("x")), "default").err(),
        Some(DocInvalidReason::ClusterScopedHasNamespace)
    );
}

#[test]
fn resolve_custom_resource_through_discovery() {
    let d = discovery();
    let r = resolve_target(&d, &header("example.com/v1", "Widget", "w", None), "default").expect("ok");
    assert_eq!(
        (r.group.as_str(), r.resource.as_str()),
        ("example.com", "widgets")
    );
}

#[test]
fn resolve_unknown_kind_version_case_and_stale_group_are_unknown_kind() {
    let d = discovery();
    for h in [
        header("apps/v1", "Frobnicator", "x", None),
        header("apps/v2", "Deployment", "x", None),
        header("apps/v1", "deployment", "x", None),
        header("metrics.example.com/v1", "Gauge", "x", None),
        header("a/b/c", "Deployment", "x", None),
    ] {
        assert_eq!(
            resolve_target(&d, &h, "default").err(),
            Some(DocInvalidReason::UnknownKind),
            "{h:?}"
        );
    }
}

#[test]
fn resolve_requires_create_and_patch_verbs() {
    let d = discovery();
    assert_eq!(
        resolve_target(&d, &header("example.com/v1", "ReadOnly", "x", None), "default").err(),
        Some(DocInvalidReason::VerbNotAllowed)
    );
}

#[test]
fn resolve_secret_is_refused_and_bad_default_namespace_is_invalid() {
    let d = discovery();
    assert_eq!(
        resolve_target(&d, &header("v1", "Secret", "db", Some("shop")), "default").err(),
        Some(DocInvalidReason::Secret)
    );
    assert_eq!(
        resolve_target(&d, &header("v1", "ConfigMap", "c", None), "Not_Valid").err(),
        Some(DocInvalidReason::InvalidNamespace)
    );
}

// ------------------------------------------------------- batch helpers

#[test]
fn namespace_created_earlier_only_for_an_earlier_v1_namespace_of_that_name() {
    let hs = vec![
        header("v1", "Namespace", "shop", None),
        header("apps/v1", "Deployment", "web", Some("shop")),
        header("apps/v1", "Deployment", "api", Some("other")),
        header("v1", "Namespace", "late", None),
        header("v1", "ConfigMap", "c", Some("late")),
    ];
    assert!(!namespace_created_earlier(&hs, 0));
    assert!(namespace_created_earlier(&hs, 1));
    assert!(!namespace_created_earlier(&hs, 2), "different namespace");
    assert!(
        namespace_created_earlier(&hs, 4),
        "created by the document at position 3"
    );
    let late_first = vec![
        header("v1", "ConfigMap", "c", Some("late")),
        header("v1", "Namespace", "late", None),
    ];
    assert!(
        !namespace_created_earlier(&late_first, 0),
        "a later document does not count"
    );
    let wrong_kind = vec![
        header("v1", "ConfigMap", "shop", None),
        header("v1", "ConfigMap", "c", Some("shop")),
    ];
    assert!(!namespace_created_earlier(&wrong_kind, 1));
    assert!(
        !namespace_created_earlier(&hs, 99),
        "out of range is false, never a panic"
    );
}

#[test]
fn duplicate_indices_lists_repeats_not_first_occurrences() {
    let mut hs = vec![
        header("v1", "ConfigMap", "a", Some("shop")),
        header("v1", "ConfigMap", "a", Some("shop")),
        header("v1", "ConfigMap", "a", None),
        header("v1", "ConfigMap", "A", Some("shop")),
        header("v1", "ConfigMap", "a", Some("shop")),
    ];
    for (i, h) in hs.iter_mut().enumerate() {
        h.index = u32::try_from(i + 1).expect("small");
    }
    assert_eq!(duplicate_indices(&hs), vec![2, 5]);
    assert!(duplicate_indices(&hs[..1]).is_empty());
    assert!(duplicate_indices(&[]).is_empty());
}

// ------------------------------------------------- helm-sized limits

#[test]
fn split_limits_constants_are_the_documented_values() {
    assert_eq!(SplitLimits::EDITOR.max_docs, MAX_DOCS);
    assert_eq!(SplitLimits::EDITOR.max_text_bytes, MAX_BATCH_TEXT_BYTES);
    assert_eq!(SplitLimits::EDITOR.max_doc_bytes, MAX_MANIFEST_TEXT_BYTES);
    assert_eq!(SplitLimits::HELM.max_docs, HELM_MAX_DOCS);
    assert_eq!(SplitLimits::HELM.max_text_bytes, HELM_MAX_TEXT_BYTES);
    assert_eq!(HELM_MAX_DOCS, 500);
    assert_eq!(HELM_MAX_TEXT_BYTES, 8 * 1024 * 1024);
}

#[test]
fn helm_limits_accept_a_chart_sized_manifest_the_editor_limits_reject() {
    let many = (0..=MAX_DOCS)
        .map(|i| format!("---\nk: v{i}\n"))
        .collect::<String>();
    assert!(
        split_documents(&many).is_err(),
        "51 documents exceed the editor cap"
    );
    let s = split_documents_with(&many, &SplitLimits::HELM).expect("helm-sized limits");
    assert_eq!(s.len(), MAX_DOCS + 1);
    assert_eq!(
        s.iter().map(|d| d.index).collect::<Vec<_>>(),
        (1..=51).collect::<Vec<u32>>()
    );
}

#[test]
fn helm_limits_do_not_fail_the_whole_split_for_one_large_document() {
    // 1.5 MB document: over the editor per-document cap, fine for helm limits
    // (parse_manifest_text then rejects that ONE document later).
    let big = format!("a: 1\n---\nk: {}\n", "x".repeat(1_500_000));
    assert!(split_documents(&big).is_err());
    let s = split_documents_with(&big, &SplitLimits::HELM).expect("split ok");
    assert_eq!(s.len(), 2);
    assert!(s[1].text.len() > 1_000_000);
}

#[test]
fn helm_limits_still_cap_the_whole_text_and_the_document_count() {
    let huge = "a".repeat(HELM_MAX_TEXT_BYTES + 1);
    assert!(err_text(split_documents_with(&huge, &SplitLimits::HELM)).contains("text"));
    let many = (0..=HELM_MAX_DOCS)
        .map(|i| format!("---\nk: v{i}\n"))
        .collect::<String>();
    assert!(err_text(split_documents_with(&many, &SplitLimits::HELM)).contains("documents"));
    let at_cap = (0..HELM_MAX_DOCS)
        .map(|i| format!("---\nk: v{i}\n"))
        .collect::<String>();
    assert_eq!(
        split_documents_with(&at_cap, &SplitLimits::HELM)
            .expect("ok")
            .len(),
        HELM_MAX_DOCS
    );
}

#[test]
fn split_documents_equals_split_documents_with_editor_limits() {
    let text = format!("{}---\n{}", cm("a"), cm("b"));
    assert_eq!(
        split_documents(&text).expect("ok"),
        split_documents_with(&text, &SplitLimits::EDITOR).expect("ok")
    );
}
