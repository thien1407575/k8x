//! CS-36 G2 pre-merge fix, item 1 (SAFETY) — static pins over `k8x-app`.
//!
//! The safe-cluster index must read kubeconfig cluster names from the SAME
//! merged view the app connects with (base `KUBECONFIG` + CS-36 extra
//! sources), never from the base-only `kubeconfig::list_contexts`; otherwise
//! a context defined only in an extra source (36-1 file/folder, 36-4 paste)
//! loses cluster-name auto-detection. A context the merged view no longer
//! lists is forgotten (guard refuses, fail closed), never recorded name-less.
//!
//! `k8x-app` has no test targets (tauri#14580), so this reads its sources as
//! text, like `safe_cluster_race_pins.rs`. The behaviour of the lookups is
//! tested in `crates/k8x-kube/tests/sources_g2_fixes.rs`.

use std::fs;
use std::path::{Path, PathBuf};

fn app_src() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("k8x-app")
        .join("src")
}

/// Source with `//` comments removed (newlines kept).
fn code(file: &str) -> String {
    let text = fs::read_to_string(app_src().join(file))
        .expect("read k8x-app source")
        .replace("\r\n", "\n");
    text.lines()
        .map(|l| match l.find("//") {
            Some(i) if !l[..i].contains('"') => &l[..i],
            _ => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// Whitespace-free body of top-level `fn <name>(` (up to its closing `}` at
/// column 0).
fn fn_body(code: &str, name: &str) -> String {
    let start = code
        .find(&format!("fn {name}("))
        .unwrap_or_else(|| panic!("fn {name} not found"));
    let rest = &code[start..];
    let end = rest.find("\n}\n").unwrap_or(rest.len());
    squash(&rest[..end])
}

#[test]
fn safe_cluster_never_uses_the_base_only_context_list() {
    let src = squash(&code("safe_cluster.rs"));
    assert!(
        !src.contains("list_contexts("),
        "safe_cluster.rs: cluster names must come from the merged sources view, not kubeconfig::list_contexts"
    );
    assert!(
        src.contains("crate::kubeconfig_sources::load_merged_fresh("),
        "safe_cluster.rs: read the merged view through kubeconfig_sources::load_merged_fresh"
    );
}

#[test]
fn kube_cluster_name_uses_the_merged_view_and_fails_closed_when_missing() {
    let src = code("safe_cluster.rs");
    let body = fn_body(&src, "kube_cluster_name");
    assert!(
        body.contains("load_merged_fresh(settings)"),
        "kube_cluster_name: merged view (base + extra sources)"
    );
    assert!(
        body.contains(".kube_cluster_for("),
        "kube_cluster_name: look the context up with MergedKubeconfig::kube_cluster_for"
    );
    assert!(
        body.contains("ok_or_else("),
        "kube_cluster_name: a context missing from the merged view is an Err (forgotten, guard refuses)"
    );
}

#[test]
fn list_and_set_read_the_merged_pairs() {
    let src = code("safe_cluster.rs");
    for f in ["safe_cluster_list", "run_change"] {
        let body = fn_body(&src, f);
        assert!(
            body.contains("merged_pairs("),
            "{f}: kubeconfig pairs come from the merged view (merged_pairs)"
        );
    }
    let helper = fn_body(&src, "merged_pairs");
    assert!(
        helper.contains("load_merged_fresh(") && helper.contains(".context_clusters()"),
        "merged_pairs: MergedKubeconfig::context_clusters of a fresh merged load"
    );
}

#[test]
fn cluster_connect_passes_settings_to_the_cluster_name_lookup() {
    let src = squash(&code("commands.rs"));
    assert!(
        src.contains("crate::safe_cluster::kube_cluster_name(&state.settings,&result.id)"),
        "cluster_connect: kube_cluster_name reads the same settings-driven sources as connect"
    );
}
