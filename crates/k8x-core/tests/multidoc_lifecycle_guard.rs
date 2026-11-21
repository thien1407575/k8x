//! CS-33 slice 33-2a escalation fix (verifier MAJOR, multidoc.rs:135,144):
//! batch tickets must be dropped on window reload/destroy and on cluster
//! teardown. `k8x-app` has no test targets (tauri#14580), so this reads the
//! lifecycle source as text (same technique as `window_lifecycle_guard.rs`).
//! Opus-owned: READ-ONLY for implementers.

use std::fs;
use std::path::Path;

fn lifecycle() -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("k8x-app")
        .join("src")
        .join("lifecycle.rs");
    fs::read_to_string(&path)
        .unwrap_or_else(|_| panic!("{} must exist", path.display()))
        .replace("\r\n", "\n")
        .lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Body of `pub async fn <name>(` up to the next top-level `pub` item.
fn body(src: &str, name: &str) -> String {
    let needle = format!("pub async fn {name}(");
    let start = src
        .find(&needle)
        .unwrap_or_else(|| panic!("lifecycle.rs must define {name}"));
    let rest = &src[start + needle.len()..];
    let end = rest.find("\npub ").unwrap_or(rest.len());
    rest[..end].to_string()
}

#[test]
fn window_teardown_drops_batch_tickets() {
    let b = body(&lifecycle(), "stop_window_sessions");
    assert!(
        b.contains("crate::multidoc::stop_window_multidoc_tickets(app, label).await"),
        "stop_window_sessions must drop the window's multi-document batch tickets"
    );
}

#[test]
fn cluster_teardown_drops_batch_tickets() {
    let b = body(&lifecycle(), "stop_cluster_sessions");
    assert!(
        b.contains("crate::multidoc::stop_cluster_multidoc_tickets(state, cluster).await"),
        "stop_cluster_sessions must drop the cluster's multi-document batch tickets"
    );
}
