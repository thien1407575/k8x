//! CS-37 review 37-2 static pins (M-1, M-2) over `k8x-app` sources.
//!
//! `k8x-app` has no test targets (tauri#14580), so this reads its sources as
//! text, the same technique as `window_f1_guard.rs`. Lives here (Zone B)
//! because `crates/k8x-config/tests/safe_cluster_guard.rs` is Zone A.
//!
//! Pins:
//! - M-1: `refresh` stores the index while the settings `write_lock` guard is
//!   still held (guard returned from the blocking task, dropped after
//!   `store_load`);
//! - M-2: `terminal_open` / `pod_exec_open` re-check the safe cluster guard
//!   AFTER the session is registered, and return the refusal.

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
        .replace(
            "
", "
",
        );
    text.lines()
        .map(|l| match l.find("//") {
            Some(i) if !l[..i].contains('"') => &l[..i],
            _ => l,
        })
        .collect::<Vec<_>>()
        .join(
            "
",
        )
}

/// Whitespace-free body of top-level `fn <name>(` (up to its closing `}` at
/// column 0).
fn fn_body(code: &str, name: &str) -> String {
    let start = code
        .find(&format!("fn {name}("))
        .unwrap_or_else(|| panic!("fn {name} not found"));
    let rest = &code[start..];
    let end = rest
        .find(
            "
}
",
        )
        .unwrap_or(rest.len());
    rest[..end].chars().filter(|c| !c.is_whitespace()).collect()
}

fn index_of(body: &str, needle: &str, ctx: &str) -> usize {
    body.find(needle)
        .unwrap_or_else(|| panic!("{ctx}: `{needle}` not found"))
}

#[test]
fn refresh_stores_the_index_under_the_settings_lock() {
    let src = code("safe_cluster.rs");
    let body = fn_body(&src, "refresh");
    assert!(
        !body.contains("let_held=guard"),
        "refresh: the write_lock guard must not be dropped inside the blocking task (M-1)"
    );
    assert!(
        body.contains("(held,load)"),
        "refresh: the blocking task must return the write_lock guard with the load (M-1)"
    );
    let store = index_of(&body, "store_load(state,load", "refresh");
    let drop = index_of(&body, "drop(held)", "refresh");
    assert!(
        store < drop,
        "refresh: store_load must run BEFORE the write_lock guard is dropped (M-1)"
    );
}

#[test]
fn recheck_helper_delegates_to_the_guard() {
    let src: String = code("safe_cluster.rs")
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    assert!(
        src.contains(
            "pub(crate)fnrecheck_writable_after_register(state:&AppState,cluster_id:&str)->Result<(),IpcError>{require_writable(state,cluster_id)}"
        ),
        "safe_cluster.rs: recheck_writable_after_register must delegate to require_writable (M-2)"
    );
}

#[test]
fn terminal_open_rechecks_after_registration() {
    let src = code("terminal.rs");
    let body = fn_body(&src, "terminal_open");
    let insert = index_of(&body, "sessions.insert(", "terminal_open");
    let recheck = index_of(
        &body,
        "ifletErr(refusal)=crate::safe_cluster::recheck_writable_after_register(&state,&owner_context)",
        "terminal_open",
    );
    let publish = index_of(&body, "*lock(&id_slot)=Some(", "terminal_open");
    assert!(
        insert < recheck && recheck < publish,
        "terminal_open: the guard re-check must run after sessions.insert and before the id is published (M-2)"
    );
    let tail = &body[recheck..publish];
    assert!(
        tail.contains(".remove(&session_id)")
            && tail.contains("manager.close(&id)")
            && tail.contains("returnErr(refusal);"),
        "terminal_open: on refusal unregister + close the session and return the refusal (M-2)"
    );
}

#[test]
fn pod_exec_open_rechecks_after_registration() {
    let src = code("pod_exec.rs");
    let body = fn_body(&src, "pod_exec_open");
    let open = index_of(&body, ".open(&connector", "pod_exec_open");
    let recheck = index_of(
        &body,
        "ifletErr(refusal)=crate::safe_cluster::recheck_writable_after_register(&state,&cluster_id)",
        "pod_exec_open",
    );
    let publish = index_of(&body, "*lock(&id_slot)=Some(", "pod_exec_open");
    assert!(
        open < recheck && recheck < publish,
        "pod_exec_open: the guard re-check must run after the session is opened and before the id is published (M-2)"
    );
    let tail = &body[recheck..publish];
    assert!(
        tail.contains("manager.close(&window_label,&session_id)") && tail.contains("returnErr(refusal);"),
        "pod_exec_open: on refusal close the session and return the refusal (M-2)"
    );
}
