//! CS-23 slice 23-2c source-lint guard (review-23-2b MEDIUM-1, LOW-1, LOW-2,
//! NIT-3; ruling OQ-2b-13). `k8x-app` has no test targets (tauri#14580), so
//! this reads its sources as text (same technique as
//! `window_lifecycle_guard.rs`). Planner-owned: READ-ONLY for the implementer.
//!
//! Model: a session start path must prove, in its registration critical
//! section next to the `Arc::ptr_eq` connection check, that the calling window
//! is STILL bound to the resolved cluster (`window::window_is_bound`), and
//! otherwise clean up and fail closed. Disconnect/rebind/Destroyed unbind
//! first and stop the cluster's sessions afterwards, so a start that passes
//! the combined check is always visible to that later stop.

use std::fs;
use std::path::{Path, PathBuf};

fn app_src() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("k8x-app")
        .join("src")
}

fn raw(path: &Path) -> String {
    fs::read_to_string(path)
        .unwrap_or_else(|_| panic!("{} must exist (CS-23-2c)", path.display()))
        .replace("\r\n", "\n")
}

fn code_of(path: &Path) -> String {
    raw(path)
        .lines()
        .map(|l| match l.find("//") {
            Some(i) if !l[..i].contains('"') => &l[..i],
            _ => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn app_file(name: &str) -> String {
    code_of(&app_src().join(name))
}

/// Text of the fn whose header contains `fn <name>(` (up to the next item).
fn fn_text(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code
        .find(&needle)
        .unwrap_or_else(|| panic!("`{needle}` not found"));
    let rest = &code[start..];
    let end = [
        "\npub async fn ",
        "\npub fn ",
        "\nasync fn ",
        "\nfn ",
        "\npub(crate) ",
        "\n#[tauri::command]",
    ]
    .iter()
    .filter_map(|p| rest[needle.len()..].find(p).map(|i| i + needle.len()))
    .min()
    .unwrap_or(rest.len());
    rest[..end].to_owned()
}

fn idx(hay: &str, needle: &str, what: &str) -> usize {
    hay.find(needle)
        .unwrap_or_else(|| panic!("{what}: `{needle}` not found"))
}

fn rs_files() -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    for entry in fs::read_dir(app_src()).expect("k8x-app/src") {
        let path = entry.expect("entry").path();
        if path.extension().is_some_and(|e| e == "rs") {
            let name = path.file_name().expect("name").to_string_lossy().into_owned();
            out.push((name, path));
        }
    }
    out
}

// ---- MEDIUM-1 --------------------------------------------------------------------

#[test]
fn window_is_bound_helper_is_sync_and_owns_the_windows_lock() {
    let code = app_file("window.rs");
    let f = fn_text(&code, "window_is_bound");
    assert!(
        !f.contains("async fn"),
        "window_is_bound must be sync (leaf lock)"
    );
    assert!(
        f.contains("windows.lock("),
        "window_is_bound owns the windows lock"
    );
    assert!(
        f.contains(".is_bound_to("),
        "window_is_bound must use WindowManager::is_bound_to"
    );
    assert!(
        f.contains("false"),
        "poisoned lock must report false (fail closed: no session may start)"
    );
}

/// (file, fn, cleanup token that must follow the failed combined check).
const START_PATHS: &[(&str, &str, &str)] = &[
    ("commands.rs", "resource_watch_pods", "feed.abort("),
    ("logs.rs", "logs_start", "reader.abort("),
    ("pod_exec.rs", "pod_exec_open", "manager.close("),
    ("port_forward.rs", "port_forward_start", "manager.stop("),
    ("manifest.rs", "resource_manifest_dry_run", "revoke("),
    ("mutation.rs", "resource_mutation_prepare", "revoke("),
];

#[test]
fn every_start_path_rechecks_the_window_binding_next_to_ptr_eq() {
    for (file, name, cleanup) in START_PATHS {
        let code = app_file(file);
        let f = fn_text(&code, name);
        let eq = idx(&f, "Arc::ptr_eq(", &format!("{file}::{name}"));
        let bound = f
            .find("window_is_bound(")
            .unwrap_or_else(|| panic!("{file}::{name}: must call window::window_is_bound(..) (MEDIUM-1)"));
        // The re-check feeds the SAME failure branch as the connection check:
        // no `if !` between the ptr_eq and the window_is_bound call.
        let (lo, hi) = (eq.min(bound), eq.max(bound));
        assert!(
            !f[lo..hi].contains("if !"),
            "{file}::{name}: window_is_bound must sit in the same condition as Arc::ptr_eq (same critical section, same failure branch)"
        );
        let call_end = bound + f[bound..].find(')').unwrap_or(0);
        let call = &f[bound..call_end];
        assert!(
            call.contains("cluster_id"),
            "{file}::{name}: re-check must use the RESOLVED cluster_id, got `{call}`"
        );
        let from = eq.max(bound);
        let fail = from + idx(&f[from..], "if !", &format!("{file}::{name} failure branch"));
        let tail: String = f[fail..].chars().take(400).collect();
        assert!(
            tail.contains(cleanup),
            "{file}::{name}: failed re-check must clean up with `{cleanup}` before returning"
        );
        assert!(
            tail.contains("return Err("),
            "{file}::{name}: failed re-check must fail closed (return Err)"
        );
    }
}

#[test]
fn watch_and_log_rechecks_are_inside_the_registry_lock_before_insert() {
    for (file, name, lock) in [
        ("commands.rs", "resource_watch_pods", "state.watches.lock()"),
        ("logs.rs", "logs_start", "state.logs.lock()"),
    ] {
        let code = app_file(file);
        let f = fn_text(&code, name);
        let l = idx(&f, lock, name);
        let b = idx(&f, "window_is_bound(", name);
        let ins = idx(&f, "reg.insert(", name);
        assert!(
            l < b && b < ins,
            "{file}::{name}: window_is_bound must run after `{lock}` and before reg.insert"
        );
    }
}

#[test]
fn no_start_path_is_missed() {
    // Any k8x-app file that checks `Arc::ptr_eq` for a session/ticket must
    // also re-check the window binding (count-for-count).
    for (name, path) in rs_files() {
        if name == "window.rs" {
            continue; // defines the helper
        }
        let code = code_of(&path);
        let eq = code.matches("Arc::ptr_eq(").count();
        let bound = code.matches("window_is_bound(").count();
        assert!(
            bound >= eq,
            "{name}: {eq} Arc::ptr_eq connection check(s) but only {bound} window_is_bound re-check(s)"
        );
    }
}

// ---- LOW-1: close hook atomicity ---------------------------------------------------

#[test]
fn on_window_closed_takes_pending_connects_once_for_the_whole_close() {
    let code = app_file("lifecycle.rs");
    let f = fn_text(&code, "on_window_closed");
    assert_eq!(
        f.matches("pending_connects.lock()").count(),
        1,
        "on_window_closed locks pending_connects exactly once"
    );
    let lock = idx(&f, "pending_connects.lock()", "on_window_closed");
    let c = idx(&f, "stop_window_connects_locked(", "on_window_closed");
    let s = idx(&f, "stop_window_sessions(", "on_window_closed");
    let r = idx(&f, "release_window(", "on_window_closed");
    let d = idx(&f, "disconnect_orphaned_locked(", "on_window_closed");
    assert!(
        lock < c && c < s && s < r && r < d,
        "order: lock pending_connects -> cancel connects -> stop sessions -> release_window -> orphan re-check/teardown"
    );
    assert!(
        !f.contains("stop_window_connects(") && !f.contains("disconnect_orphaned("),
        "the self-locking variants would re-take (deadlock) or release the lock mid-close"
    );
    if let Some(dp) = f.find("drop(pending") {
        assert!(
            dp > d,
            "pending_connects must be held until the orphan teardown is done"
        );
    }
    assert!(
        !f.contains('?') && !f.contains("return"),
        "every step still runs (review-23-1 (d))"
    );
}

#[test]
fn locked_variants_do_not_lock_pending_connects_themselves() {
    let life = app_file("lifecycle.rs");
    let o = fn_text(&life, "disconnect_orphaned_locked");
    assert!(!o.contains("pending_connects.lock()"), "caller holds the guard");
    let b = idx(&o, "cluster_is_bound(", "disconnect_orphaned_locked");
    let t = idx(&o, "teardown_connection(", "disconnect_orphaned_locked");
    assert!(b < t, "re-check cluster_is_bound before teardown_connection");
    let conn = app_file("connect.rs");
    let c = fn_text(&conn, "stop_window_connects_locked");
    assert!(!c.contains("pending_connects.lock()"), "caller holds the guard");
    assert!(
        c.contains(".remove_window("),
        "cancels the window's pending connects"
    );
}

#[test]
fn no_other_module_locks_pending_connects() {
    // Lock order pending_connects -> {watches, logs, connections, ...}: only
    // commands/connect/lifecycle may take it, so close-under-pending cannot
    // deadlock against a session module taking pending after its own lock.
    for (name, path) in rs_files() {
        if ["commands.rs", "connect.rs", "lifecycle.rs"].contains(&name.as_str()) {
            continue;
        }
        assert!(
            !code_of(&path).contains("pending_connects.lock("),
            "{name}: must not lock pending_connects (lock-order guard)"
        );
    }
}

// ---- LOW-2: first load must not unbind -----------------------------------------------

#[test]
fn page_load_hook_skips_teardown_on_the_first_load() {
    let lib = app_file("lib.rs");
    let started = idx(&lib, "PageLoadEvent::Started", "lib.rs");
    let note = idx(&lib, "note_page_load_started(", "lib.rs (first-load gate)");
    let reload = idx(&lib, "CloseKind::Reload", "lib.rs");
    assert!(
        started < note && note < reload,
        "on_page_load: Started -> window::note_page_load_started gate -> on_window_closed(Reload)"
    );
    let win = app_file("window.rs");
    let f = fn_text(&win, "note_page_load_started");
    assert!(!f.contains("async fn"), "sync helper");
    assert!(f.contains("windows.lock(") && f.contains(".page_load_started("));
    assert!(
        f.contains("true"),
        "poisoned lock must report `true` (reload = run the fail-closed teardown)"
    );
}

// ---- NIT-3: documented ---------------------------------------------------------------

#[test]
fn rebind_disconnect_stopping_local_terminals_is_documented() {
    let text = raw(&app_src().join("lifecycle.rs")).to_lowercase();
    assert!(
        text.contains("local terminal") && text.contains("rebind"),
        "lifecycle.rs: document that a rebind/disconnect also stops the window's local terminals (review-23-2b NIT-3)"
    );
}

/// review-23-2c MEDIUM (Opus fix): start paths do not take pending_connects,
/// so the close must sweep sessions again AFTER release_window (unbind, then
/// stop) — otherwise a start racing the close survives on a shared cluster.
#[test]
fn on_window_closed_sweeps_sessions_again_after_the_release() {
    let code = app_file("lifecycle.rs");
    let f = fn_text(&code, "on_window_closed");
    let r = idx(&f, "release_window(", "on_window_closed");
    let after = &f[r..];
    assert!(
        after.contains("stop_window_sessions("),
        "on_window_closed must call stop_window_sessions again after release_window"
    );
}
