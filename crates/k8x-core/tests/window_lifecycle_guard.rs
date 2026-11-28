//! CS-23 slice 23-2b source-lint guard (review-23-2a binding reqs 1-5 + nits,
//! review-23-1 (c)/(d)). `k8x-app` has no test targets (tauri#14580), so this
//! reads its sources as text (same technique as `window_f1_guard.rs`).
//! Planner-owned: READ-ONLY for the implementer. Coexists with the READ-ONLY
//! 2a guard, which still pins: `connections.lock()` inline in
//! `cluster_disconnect`; first `drop(pending)` after `bind_window(` in
//! `cluster_connect`; `shares_cluster(` before any `remove_by_cluster(`.
//!
//! Atomicity model (MAJOR-1): bindings change ONLY under `pending_connects`
//! (cluster_connect commit) or via the sync `windows` helpers; every
//! "tear the connection down" site takes `pending_connects`, RE-CHECKS
//! `cluster_is_bound(` under it, then removes the connection and stops the
//! cluster's sessions BEFORE releasing `pending_connects`, so a concurrent
//! connect can neither be killed nor leak sessions that get killed later.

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
        .unwrap_or_else(|_| panic!("{} must exist (CS-23-2b)", path.display()))
        .replace("\r\n", "\n")
}

/// Source with whole-line and trailing `//` comments removed.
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

fn app_sources() -> Vec<(String, String)> {
    let mut out = Vec::new();
    for entry in fs::read_dir(app_src()).expect("k8x-app/src") {
        let path = entry.expect("entry").path();
        if path.extension().is_some_and(|e| e == "rs") {
            let name = path.file_name().expect("name").to_string_lossy().into_owned();
            out.push((name, code_of(&path)));
        }
    }
    out
}

/// (signature, body) of the `#[tauri::command]` fn `name` in `file`.
fn command(file: &str, name: &str) -> (String, String) {
    let code = app_file(file);
    let mut rest = code.as_str();
    while let Some(at) = rest.find("#[tauri::command]") {
        let after = &rest[at + "#[tauri::command]".len()..];
        let fn_at = after.find("fn ").expect("fn after command attr");
        let from_fn = &after[fn_at + 3..];
        let found: String = from_fn
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect();
        let sig_end = from_fn.find('{').unwrap_or(from_fn.len());
        let body_end = from_fn[sig_end..]
            .find("\n}\n")
            .map_or(from_fn.len(), |i| sig_end + i);
        if found == name {
            return (
                from_fn[..sig_end].to_owned(),
                from_fn[sig_end..body_end].to_owned(),
            );
        }
        rest = &from_fn[body_end.min(from_fn.len())..];
    }
    panic!("command `{name}` not found in k8x-app/src/{file}");
}

/// Text of the fn whose header contains `fn <name>(` (up to the next fn).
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

fn ridx(hay: &str, needle: &str, what: &str) -> usize {
    hay.rfind(needle)
        .unwrap_or_else(|| panic!("{what}: `{needle}` not found"))
}

// ---- MINOR-1: BindOutcome must be consumed ----------------------------------------

#[test]
fn bind_outcome_is_must_use() {
    // Ruling B (OQ-2b-12): `#[must_use]` sits on the bind fn, not the type, so
    // read-only tests that only inspect outcomes do not trip clippy.
    let src = raw(&Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("window.rs"));
    let at = idx(&src, "pub fn bind(", "core window.rs");
    let head: Vec<&str> = src[..at].lines().rev().take(3).collect();
    assert!(
        head.iter().any(|l| l.trim().starts_with("#[must_use")),
        "WindowManager::bind needs #[must_use] directly above the fn (review-23-2a MINOR-1, ruling B)"
    );
}

#[test]
fn bind_window_result_is_not_discarded_in_cluster_connect() {
    let (_, body) = command("commands.rs", "cluster_connect");
    let at = idx(&body, "bind_window(", "cluster_connect");
    let line_start = body[..at].rfind('\n').map_or(0, |i| i + 1);
    assert!(
        body[line_start..at].trim_start().starts_with("let "),
        "cluster_connect must keep the BindOutcome (`let outcome = bind_window(..)?`)"
    );
}

// ---- lifecycle module (Destroyed / reload / orphan teardown) ----------------------

#[test]
fn lifecycle_module_is_declared() {
    let lib = raw(&app_src().join("lib.rs"));
    assert!(
        lib.lines()
            .any(|l| l.trim() == "pub mod lifecycle;" || l.trim() == "mod lifecycle;"),
        "lib.rs must declare `mod lifecycle;` (crates/k8x-app/src/lifecycle.rs)"
    );
}

#[test]
fn on_window_closed_stops_sessions_unconditionally_then_releases() {
    let code = app_file("lifecycle.rs");
    let f = fn_text(&code, "on_window_closed");
    assert!(f.contains("async fn on_window_closed"), "must be async");
    // 23-2c OQ-2c-1 (Opus): prefix match accepts the `_locked` variants used
    // when on_window_closed holds pending_connects once (review-23-2b LOW-1).
    let c = ridx(&f, "stop_window_connects", "on_window_closed");
    let s = idx(&f, "stop_window_sessions(", "on_window_closed");
    let r = idx(&f, "release_window(", "on_window_closed");
    let d = ridx(&f, "disconnect_orphaned", "on_window_closed");
    assert!(
        c < s && s < r && r < d,
        "order: stop_window_connects -> stop_window_sessions -> release_window -> disconnect_orphaned"
    );
    // review-23-1 (d): sessions are stopped even when the label is unknown or
    // the registry lock is poisoned — no early return before the stops.
    assert!(
        !f.contains('?') && !f.contains("return"),
        "no `?`/return in on_window_closed: every step must run (review-23-1 (d))"
    );
    assert!(!f.contains(".windows"), "no direct registry access");
}

#[test]
fn stop_window_sessions_covers_every_registry() {
    let code = app_file("lifecycle.rs");
    let f = fn_text(&code, "stop_window_sessions");
    for needed in [
        "stop_window_watches(",
        "stop_window_logs(",
        "stop_window_terminals(",
        "stop_window_pod_execs(",
        "stop_window_port_forwards(",
        "stop_window_manifest_tickets(",
        "stop_window_mutation_confirms(",
    ] {
        assert!(f.contains(needed), "stop_window_sessions must call {needed}");
    }
    assert!(
        !f.contains("stop_window_connects("),
        "a rebind must not cancel pending connects (only close does)"
    );
}

#[test]
fn stop_cluster_sessions_covers_every_registry() {
    let code = app_file("lifecycle.rs");
    let f = fn_text(&code, "stop_cluster_sessions");
    for needed in [
        "remove_by_cluster(",
        "stop_cluster_logs(",
        "stop_cluster_pod_execs(",
        "stop_cluster_port_forwards(",
        "stop_cluster_manifest_tickets(",
        "stop_cluster_mutation_confirms(",
    ] {
        assert!(f.contains(needed), "stop_cluster_sessions must call {needed}");
    }
}

#[test]
fn orphan_disconnect_rechecks_under_pending_connects_and_stops_before_release() {
    let code = app_file("lifecycle.rs");
    let f = fn_text(&code, "disconnect_orphaned");
    let p = idx(&f, "pending_connects.lock()", "disconnect_orphaned");
    let b = idx(&f, "cluster_is_bound(", "disconnect_orphaned");
    let t = idx(&f, "teardown_connection(", "disconnect_orphaned");
    assert!(
        p < b && b < t,
        "lock pending -> re-check cluster_is_bound -> teardown"
    );
    if let Some(d) = f.find("drop(pending)") {
        assert!(d > t, "pending_connects must be held across the teardown");
    }
    let tear = fn_text(&code, "teardown_connection");
    assert!(
        tear.contains("connections.lock()") && tear.contains("stop_cluster_sessions("),
        "teardown_connection = connections.remove + stop_cluster_sessions"
    );
    assert!(
        !tear.contains("pending_connects.lock()"),
        "teardown_connection runs under the CALLER's pending_connects guard"
    );
}

#[test]
fn lib_hooks_delegate_to_on_window_closed() {
    let lib = app_file("lib.rs");
    assert!(
        !lib.contains("stop_window_"),
        "lib.rs hooks must delegate to lifecycle::on_window_closed (no inline stop_window_* chains)"
    );
    assert_eq!(
        lib.matches("on_window_closed(").count(),
        2,
        "on_page_load and on_window_event must each call on_window_closed"
    );
    let started = idx(&lib, "PageLoadEvent::Started", "lib.rs");
    let destroyed = idx(&lib, "WindowEvent::Destroyed", "lib.rs");
    let reload = idx(&lib, "CloseKind::Reload", "lib.rs");
    let destroy = idx(&lib, "CloseKind::Destroyed", "lib.rs");
    assert!(
        started < reload && reload < destroyed,
        "reload hook passes CloseKind::Reload"
    );
    assert!(destroyed < destroy, "destroy hook passes CloseKind::Destroyed");
}

// ---- window.rs sync helpers ----------------------------------------------------------

#[test]
fn window_helpers_for_release_bound_check_and_visibility() {
    let code = app_file("window.rs");
    for (name, inner) in [
        ("release_window", "release_for_close("),
        ("cluster_is_bound", "windows_bound_to("),
        ("visible_clusters", ".visible_clusters("),
    ] {
        let f = fn_text(&code, name);
        assert!(f.contains(inner), "window.rs::{name} must use {inner}");
        assert!(
            f.contains("windows.lock("),
            "window.rs::{name} owns the windows lock"
        );
        assert!(!f.contains("async fn"), "window.rs::{name} must be sync");
    }
}

// ---- MAJOR-1: cluster_disconnect --------------------------------------------------------

#[test]
fn cluster_disconnect_rechecks_binding_under_pending_connects() {
    let (_, body) = command("commands.rs", "cluster_disconnect");
    let d = idx(&body, "disconnect_window(", "cluster_disconnect");
    let p = idx(&body, "pending_connects.lock()", "cluster_disconnect");
    let b = idx(&body, "cluster_is_bound(", "cluster_disconnect");
    let r = idx(&body, "connections.lock()", "cluster_disconnect");
    let s = idx(&body, "stop_cluster_sessions(", "cluster_disconnect");
    assert!(
        d < p && p < b && b < r && r < s,
        "order: disconnect_window -> lock pending_connects -> cluster_is_bound re-check -> remove -> stop_cluster_sessions"
    );
    if let Some(dp) = body.find("drop(pending") {
        assert!(
            dp > s,
            "pending_connects must be held until the sessions are stopped"
        );
    }
    assert!(
        !body.contains("stop_cluster_logs(") && !body.contains("remove_by_cluster("),
        "use lifecycle::stop_cluster_sessions (single teardown path)"
    );
}

// ---- MAJOR-2 / OQ-7 / MINOR-1: cluster_connect --------------------------------------------

#[test]
fn cluster_connect_plans_reuse_before_connecting_and_again_at_commit() {
    let (_, body) = command("commands.rs", "cluster_connect");
    // CS-36 36-2: the connect call is connect_with_kubeconfig (kubeconfig from `connectable`).
    let connect = idx(&body, "connect_with_kubeconfig(", "cluster_connect");
    let first_plan = idx(&body, "plan_connect(", "cluster_connect");
    let finish = idx(&body, "pending.finish(", "cluster_connect");
    let last_plan = ridx(&body, "plan_connect(", "cluster_connect");
    assert!(
        first_plan < connect,
        "OQ-7: check for a live connection held by another window BEFORE connect_with_kubeconfig"
    );
    assert!(
        last_plan > finish,
        "plan_connect must be re-evaluated in the commit section (state may have changed during connect)"
    );
    for variant in ["ConnectPlan::ReuseLive", "ConnectPlan::ConnectReplace"] {
        assert!(body.contains(variant), "cluster_connect must handle {variant}");
    }
}

#[test]
fn cluster_connect_shared_check_is_inside_the_commit_section() {
    let (_, body) = command("commands.rs", "cluster_connect");
    let bind = idx(&body, "bind_window(", "cluster_connect");
    let shares = ridx(&body, "shares_cluster(", "cluster_connect");
    let drop_at = idx(&body, "drop(pending)", "cluster_connect");
    assert!(
        bind < shares && shares < drop_at,
        "MAJOR-2: shares_cluster must be evaluated after bind_window and before drop(pending)"
    );
}

#[test]
fn cluster_connect_rebind_stops_old_sessions_before_releasing_pending() {
    let (_, body) = command("commands.rs", "cluster_connect");
    let bind = idx(&body, "bind_window(", "cluster_connect");
    let rebound = idx(&body, ".rebound()", "cluster_connect");
    let stop = idx(&body, "stop_window_sessions(", "cluster_connect");
    let orphan = idx(&body, "orphaned_previous(", "cluster_connect");
    let tear = idx(&body, "teardown_connection(", "cluster_connect");
    let drop_at = idx(&body, "drop(pending)", "cluster_connect");
    assert!(
        bind < rebound && rebound < stop && stop < orphan && orphan < tear && tear < drop_at,
        "after bind_window: if rebound -> stop_window_sessions -> orphaned_previous -> teardown_connection, all before drop(pending)"
    );
    let replace = ridx(&body, "stop_cluster_sessions(", "cluster_connect");
    assert!(
        replace < drop_at,
        "reconnect-replace teardown also runs before drop(pending)"
    );
}

// ---- MINOR-2: cluster_list ------------------------------------------------------------------

#[test]
fn cluster_list_is_filtered_to_the_callers_binding() {
    let (sig, body) = command("commands.rs", "cluster_list");
    assert!(
        sig.contains("tauri::WebviewWindow"),
        "cluster_list takes the injected `window` (no wire change)"
    );
    assert!(
        body.contains("visible_clusters("),
        "cluster_list must filter through window::visible_clusters"
    );
    assert!(
        !body.contains(".values()"),
        "cluster_list must not return every window's connections"
    );
}

// ---- NIT-1: windows is a leaf lock -----------------------------------------------------------

#[test]
fn windows_lock_is_documented_as_a_leaf_lock() {
    for file in ["state.rs", "window.rs"] {
        let text = raw(&app_src().join(file));
        assert!(
            text.contains("leaf lock"),
            "{file}: document `windows` as a leaf lock (never held while acquiring another lock)"
        );
        assert!(
            !text.contains("`connections` -> `windows`"),
            "{file}: remove the stale `pending_connects -> connections -> windows` order"
        );
    }
}

// ---- NIT-2: no existence oracle in resource_unwatch --------------------------------------------

#[test]
fn resource_unwatch_foreign_and_unknown_ids_look_the_same() {
    let (_, body) = command("commands.rs", "resource_unwatch");
    assert!(
        !body.contains("NotFound"),
        "resource_unwatch: a foreign id must return the same Ok(()) as an unknown id"
    );
    assert!(body.contains("window.label()"), "the owner check must stay");
}

// ---- NIT-3: log the resolved id, not the client claim ----------------------------------------------

#[test]
fn debug_logs_use_the_resolved_cluster_id() {
    for (file, code) in app_sources() {
        if ["manifest.rs", "mutation.rs", "pod_exec.rs", "port_forward.rs"].contains(&file.as_str()) {
            assert!(
                !code.contains("%request.cluster_id") && !code.contains("= request.cluster_id"),
                "{file}: log the resolved `cluster_id`, not the client-claimed request.cluster_id"
            );
        }
    }
}

// ---- lock discipline carried over --------------------------------------------------------------------

#[test]
fn lifecycle_never_touches_the_registry_directly() {
    let code = app_file("lifecycle.rs");
    assert!(
        !code.contains("windows.lock(") && !code.contains(".windows"),
        "lifecycle.rs goes through window.rs helpers only (guard: windows locked only there)"
    );
}
