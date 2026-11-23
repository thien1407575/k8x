//! CS-H4 slice H4-1 source lints (planner-written, READ-ONLY for the worker).
//! `k8x-app` has no test targets (tauri#14580) and the helm session lives in a
//! crate whose private glue is not reachable, so these read the sources as
//! text (same technique as `multidoc_lifecycle_guard.rs`). Comment lines are
//! stripped first.
//!
//! - H4-2 (G2-33-2a NIT-1): the multi-document apply hands the session the
//!   RESOLVED cluster id, not the raw `request.cluster_id`.
//! - H4-3 (G2-33-2b LOW-4): a helm ticket is never issued into a window whose
//!   tickets were dropped (reload) while `helm_mutation_prepare` was reading:
//!   per-window epoch in `HelmSession`, snapshot before the reads, revoke on
//!   mismatch.
//! - H4-4 (G2-33-2b "execute consumes the ticket before ..."): everything that
//!   can fail without touching the cluster or spawning a process (cwd, helm
//!   located, KUBECONFIG absolute) is checked BEFORE the ticket is consumed;
//!   the `helm version` probe stays under the mutation slot.

use std::fs;
use std::path::Path;

fn source(krate: &str, file: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(krate)
        .join("src")
        .join(file);
    fs::read_to_string(&path)
        .unwrap_or_else(|_| panic!("{} must exist", path.display()))
        .replace("\r\n", "\n")
        .lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Text of the item that starts with `needle`, up to the next item at the
/// same or a lower indentation level that starts with `fn `/`pub `.
fn body(src: &str, needle: &str) -> String {
    let start = src
        .find(needle)
        .unwrap_or_else(|| panic!("source must define `{needle}`"));
    let rest = &src[start + needle.len()..];
    let end = [
        "\n    pub fn ",
        "\n    fn ",
        "\npub ",
        "\nfn ",
        "\n#[tauri::command]",
    ]
    .iter()
    .filter_map(|m| rest.find(m))
    .min()
    .unwrap_or(rest.len());
    rest[..end].to_string()
}

#[test]
fn h4_2_multidoc_apply_passes_the_resolved_cluster_id_to_the_session() {
    let src = source("k8x-app", "multidoc.rs");
    let b = body(&src, "pub async fn manifest_docs_apply(");
    assert!(
        b.contains("MultiDocApplyRequest {") && b.contains("cluster_id: cluster_id"),
        "manifest_docs_apply must build the request it gives the session with the resolved `cluster_id`"
    );
}

#[test]
fn h4_3_helm_session_has_a_per_window_epoch_bumped_by_close_window() {
    let src = source("k8x-helm", "session.rs");
    assert!(
        src.contains("pub fn epoch(") && src.contains("pub fn revoke("),
        "HelmSession must expose `epoch(window_label) -> u64` and `revoke(owner, conn_id, confirm_id) -> bool`"
    );
    let b = body(&src, "pub fn close_window(");
    assert!(
        b.contains("epoch"),
        "close_window must bump the window's epoch (a late prepare must be detectable)"
    );
}

#[test]
fn h4_3_helm_prepare_snapshots_the_epoch_first_and_revokes_on_a_change() {
    let src = source("k8x-app", "helm.rs");
    let b = body(&src, "pub async fn helm_mutation_prepare(");
    let snap = b.find(".epoch(");
    let first_read = b.find("read_op(");
    let revoke = b.find(".revoke(");
    assert!(
        snap.is_some() && first_read.is_some() && revoke.is_some(),
        "helm_mutation_prepare must call `.epoch(`, `read_op(` and `.revoke(`"
    );
    assert!(
        snap < first_read,
        "the epoch must be read BEFORE the first helm read"
    );
}

#[test]
fn h4_4_helm_execute_preflights_before_it_consumes_the_ticket() {
    let src = source("k8x-app", "helm.rs");
    let b = body(&src, "pub async fn helm_mutation_execute(");
    let preflight = b.find("helm_preflight(");
    let consume = b.find(".consume(");
    assert!(consume.is_some(), "helm_mutation_execute must call `.consume(`");
    assert!(
        preflight.is_some(),
        "helm_mutation_execute must call `helm_preflight(` (cwd, locate helm, KUBECONFIG absolute; it must not spawn)"
    );
    assert!(
        preflight < consume,
        "the preflight must run BEFORE the ticket is consumed (a resolution failure must not burn the ticket)"
    );
}
