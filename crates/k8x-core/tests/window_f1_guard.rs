//! CS-23 slice 23-2a source-lint guard (review F1 class, DECISIONS #34).
//!
//! `k8x-app` has no test targets (tauri#14580), so this reads its sources as
//! text, the same technique as `guard_scripts.rs`. Planner-owned: READ-ONLY
//! for the implementer. The command inventory is explicit on purpose: adding
//! a `#[tauri::command]` without classifying it here turns this red.
//!
//! Rules (openspec/changes/cs-23-window-per-cluster/{design.md 23-2a,
//! review-23-1.md (a)-(c)}):
//! - every cluster-scoped command takes `window: tauri::WebviewWindow` and
//!   resolves its cluster through `resolve_cluster(` BEFORE any connection /
//!   session lookup;
//! - `resolve_cluster` (in `crates/k8x-app/src/window.rs`) is the only caller
//!   of `WindowManager::resolve*`; `cluster_of(` is banned in k8x-app
//!   except inside the single sync `window.rs::layout_binding` helper
//!   (CS-31 IA-31-2-a, Opus ruling 2026-11-20);
//! - the `windows` mutex is only locked inside sync fns of `window.rs`,
//!   poison maps to a static error, never `unwrap`/`expect`, never `.await`
//!   in a fn that locks it;
//! - `cluster_disconnect` decides under one lock (`disconnect_window(`);
//!   `cluster_connect` binds in the commit section and consults
//!   `shares_cluster(`;
//! - cluster-data events are never broadcast.

use std::fs;
use std::path::{Path, PathBuf};

/// Cluster-scoped commands: MUST contain `resolve_cluster(` (48 names).
const RESOLVED: &[&str] = &[
    "resource_list_pods",
    "resource_watch_pods",
    "cluster_server_version",
    "resource_discover",
    "resource_list_table",
    "resource_describe_pod",
    "resource_events",
    "resource_describe_pod_spec",
    "resource_pod_containers",
    "resource_pod_usage",
    "resource_pod_usage_list",
    "resource_manifest_view",
    "resource_manifest_dry_run",
    "resource_manifest_apply",
    "resource_mutation_access",
    "resource_mutation_prepare",
    "resource_mutation_execute",
    "resource_object_view",
    "resource_object_events",
    "secret_reveal",
    "resource_configmap_data",
    "resource_secret_keys",
    "resource_pod_config_refs",
    "resource_pod_environment",
    "resource_service_endpoints",
    "logs_start",
    "pod_exec_open",
    "port_forward_start",
    "service_port_forward_start",
    "terminal_open",
    // CS-29 29-2 (IA-29-2-a): node usage list, cluster-scoped.
    "resource_node_usage_list",
    "prometheus_discover",
    "resource_pod_history",
    // CS-13 13-3 (IA-13-3-a): schema fetch, cluster-scoped.
    "resource_schema",
    // CS-22 22-1 (IA-22-1-a): rollout read commands, cluster-scoped.
    "workload_rollout_status",
    "workload_rollout_history",
    // CS-22 22-2 (IA-22-2-a): ops access probe, cluster-scoped.
    "workload_ops_access",
    // CS-22 22-3 (IA-22-3-a): node drain prepare/execute, cluster-scoped.
    "node_drain_prepare",
    "node_drain_execute",
    // CS-33 33-2a (IA-33-2-a, Opus 2026-11-21): multi-document batch + topology,
    // cluster-scoped; each command calls resolve_cluster( first.
    "manifest_docs_dry_run",
    "manifest_docs_apply",
    "topology_get",
    // CS-33 33-2b (IA-33-2-a, Opus 2026-11-21): helm reads + mutations,
    // cluster-scoped; each command calls resolve_cluster( first.
    "helm_releases_list",
    "helm_release_history",
    "helm_release_values",
    "helm_release_manifest",
    "helm_mutation_prepare",
    "helm_mutation_execute",
];

/// Commands that act by session/ticket/subscription id (owner-checked in the
/// domain managers), by window, or on app settings: they carry NO cluster
/// selector. `cluster_disconnect` / `cluster_connect` have dedicated tests.
const OWNER_ONLY: &[&str] = &[
    "app_info",
    "cluster_list_contexts",
    "cluster_connect_cancel",
    "cluster_list",
    "resource_unwatch",
    "logs_ack",
    "logs_stop",
    "pod_exec_write",
    "pod_exec_resize",
    "pod_exec_ack",
    "pod_exec_close",
    "port_forward_stop",
    "port_forward_list",
    "terminal_write",
    "terminal_resize",
    "terminal_ack",
    "terminal_close",
    "config_get",
    "config_set",
    "config_reset",
    // CS-31 31-2 (IA-31-2-a, Opus ruling 2026-11-20): the 7 layout commands
    // act on the CALLING window only. The window's binding is read through
    // the single sync `layout_binding(state, label)` helper in window.rs
    // (no claim, no resolve_cluster) - pinned by the tests at the bottom.
    "layout_get",
    "layout_save",
    "layout_reload",
    "layout_reset",
    "layout_pop_out",
    "layout_redock",
    "layout_take_seed",
    // CS-22 22-3 (IA-22-3-a): cancel by drain id, owner-checked by window label.
    "node_drain_cancel",
    // CS-36 36-2 (I-4, Opus integrity-ack): kubeconfig source management acts
    // on app settings and the trust store; no cluster selector, not agent-
    // reachable. `kubeconfig_source_create_from_paste` joined in 36-4.
    "kubeconfig_sources_get",
    "kubeconfig_source_add",
    "kubeconfig_source_remove",
    "kubeconfig_source_trust",
    "kubeconfig_source_untrust",
    "kubeconfig_source_program_detail",
    "kubeconfig_source_create_from_paste",
];

const SPECIAL: &[&str] = &["cluster_connect", "cluster_disconnect"];
/// Window-control commands (CS-23-3): no cluster selector, Rust-allocated
/// labels only; shape pinned by `window_open_guard.rs`.
const WINDOW_CONTROL: &[&str] = &["window_open", "window_take_intent"];
/// CS-37 37-2 (design.md §3.3): safe cluster settings commands. They act on
/// the app-wide `settings.json` and take a kubeconfig context NAME (not a
/// cluster selector of the calling window): no `resolve_cluster(`, no
/// connection lookup, broadcast only through `settings.rs`.
const SAFE_CLUSTER_SETTINGS: &[&str] = &[
    "safe_cluster_list",
    "safe_cluster_set",
    "safe_cluster_set_auto_detect",
];

/// Markers of "the connection / session registry is being touched".
const LOOKUP_MARKERS: &[&str] = &[
    "connected(",
    "connections.lock(",
    "get_or_init_runtime(",
    ".port_forwards.",
    ".pod_execs.",
    ".manifests.",
    ".mutations.",
    "watches.lock(",
    "logs.lock(",
];

struct Command {
    file: String,
    name: String,
    sig: String,
    body: String,
}

fn app_src() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("k8x-app")
        .join("src")
}

/// Normalised source with whole-line and trailing `//` comments removed.
fn read_code(path: &Path) -> String {
    let text = fs::read_to_string(path)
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

fn sources() -> Vec<(String, String)> {
    let mut out = Vec::new();
    for entry in fs::read_dir(app_src()).expect("k8x-app/src") {
        let path = entry.expect("dir entry").path();
        if path.extension().is_some_and(|e| e == "rs") {
            let name = path.file_name().expect("name").to_string_lossy().into_owned();
            out.push((name, read_code(&path)));
        }
    }
    out.sort();
    out
}

fn commands() -> Vec<Command> {
    let mut out = Vec::new();
    for (file, code) in sources() {
        let mut rest = code.as_str();
        while let Some(at) = rest.find("#[tauri::command]") {
            let after = &rest[at + "#[tauri::command]".len()..];
            let Some(fn_at) = after.find("fn ") else { break };
            let from_fn = &after[fn_at + 3..];
            let name: String = from_fn
                .chars()
                .take_while(|c| c.is_alphanumeric() || *c == '_')
                .collect();
            let sig_end = from_fn.find('{').unwrap_or(from_fn.len());
            let sig = from_fn[..sig_end].to_owned();
            let body_end = from_fn[sig_end..]
                .find("\n}\n")
                .map_or(from_fn.len(), |i| sig_end + i);
            let body = from_fn[sig_end..body_end].to_owned();
            out.push(Command {
                file: file.clone(),
                name,
                sig,
                body,
            });
            rest = &from_fn[body_end.min(from_fn.len())..];
        }
    }
    out
}

fn command<'a>(all: &'a [Command], name: &str) -> &'a Command {
    all.iter()
        .find(|c| c.name == name)
        .unwrap_or_else(|| panic!("command `{name}` not found in k8x-app/src"))
}

fn file_code(name: &str) -> String {
    let path = app_src().join(name);
    assert!(path.is_file(), "crates/k8x-app/src/{name} must exist (CS-23-2a)");
    read_code(&path)
}

/// Top-level-ish fn chunks of a source: (header line, text up to next fn).
fn fn_chunks(code: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for line in code.lines() {
        let t = line.trim_start();
        let is_fn = [
            "fn ",
            "pub fn ",
            "pub(crate) fn ",
            "async fn ",
            "pub async fn ",
            "pub(crate) async fn ",
        ]
        .iter()
        .any(|p| t.starts_with(p));
        if is_fn {
            out.push((t.to_owned(), String::new()));
        }
        if let Some(last) = out.last_mut() {
            last.1.push_str(line);
            last.1.push('\n');
        }
    }
    out
}

/// CS-31 IA-31-2-a: `code` without the `pub(crate) fn layout_binding(` item
/// (header line up to the first closing `}` line); unchanged when absent.
fn strip_layout_binding(code: &str) -> String {
    let Some(start) = code.find("pub(crate) fn layout_binding(") else {
        return code.to_owned();
    };
    let start = code[..start].rfind('\n').map_or(0, |i| i + 1);
    let end = code[start..].find("\n}\n").map_or(code.len(), |i| start + i + 3);
    format!("{}{}", &code[..start], &code[end..])
}

/// CS-31 IA-31-2-a: the `layout_binding` item text (header to closing `}`).
fn layout_binding_item(code: &str) -> Option<String> {
    let start = code.find("pub(crate) fn layout_binding(")?;
    let end = code[start..].find("\n}\n").map_or(code.len(), |i| start + i + 2);
    Some(code[start..end].to_owned())
}

// ---- inventory -------------------------------------------------------------

#[test]
fn f1_command_inventory_is_exact() {
    let all = commands();
    let mut found: Vec<&str> = all.iter().map(|c| c.name.as_str()).collect();
    found.sort_unstable();
    let mut expected: Vec<&str> = RESOLVED
        .iter()
        .chain(OWNER_ONLY)
        .chain(SPECIAL)
        .chain(WINDOW_CONTROL)
        .chain(SAFE_CLUSTER_SETTINGS)
        .copied()
        .collect();
    expected.sort_unstable();
    assert_eq!(
        found, expected,
        "a #[tauri::command] was added/removed/renamed: classify it in RESOLVED / OWNER_ONLY (window_f1_guard.rs)"
    );
}

// ---- (a) every cluster-scoped command goes through resolve_cluster ----------

#[test]
fn f1_resolved_commands_take_window_and_resolve_before_any_lookup() {
    let all = commands();
    let mut bad = Vec::new();
    for name in RESOLVED {
        let c = command(&all, name);
        if !c.sig.contains("tauri::WebviewWindow") {
            bad.push(format!(
                "{}::{name}: missing `window: tauri::WebviewWindow`",
                c.file
            ));
        }
        let Some(resolve_at) = c.body.find("resolve_cluster(") else {
            bad.push(format!("{}::{name}: no resolve_cluster( call", c.file));
            continue;
        };
        let first_lookup = LOOKUP_MARKERS.iter().filter_map(|m| c.body.find(m)).min();
        if first_lookup.is_some_and(|at| at < resolve_at) {
            bad.push(format!(
                "{}::{name}: connection/session lookup before resolve_cluster(",
                c.file
            ));
        }
        if c.body.contains(".windows") || c.body.contains("cluster_of(") {
            bad.push(format!(
                "{}::{name}: touches the window registry directly",
                c.file
            ));
        }
    }
    assert!(bad.is_empty(), "F1 violations:\n{}", bad.join("\n"));
}

#[test]
fn f1_owner_only_commands_carry_no_cluster_selector() {
    let all = commands();
    for name in OWNER_ONLY {
        let c = command(&all, name);
        for needle in ["cluster_id", "clusterId", "context_name", "contextName"] {
            assert!(
                !c.sig.contains(needle),
                "{}::{name} takes `{needle}` but is classified owner-only: move it to RESOLVED",
                c.file
            );
        }
    }
}

#[test]
fn f1_resolve_cluster_is_the_single_resolve_site() {
    let window_rs = file_code("window.rs");
    let chunks = fn_chunks(&window_rs);
    let helper = chunks
        .iter()
        .find(|(h, _)| h.contains("fn resolve_cluster("))
        .expect("window.rs must define fn resolve_cluster(");
    assert!(
        helper.1.contains("resolve_owned("),
        "resolve_cluster must call WindowManager::resolve_owned"
    );
    assert!(
        helper.1.contains("window.label()"),
        "resolve_cluster must key on window.label()"
    );
    assert!(
        helper.0.contains("claimed"),
        "resolve_cluster(state, window, claimed): the client id is only a claim"
    );
    for (file, code) in sources() {
        if file != "window.rs" {
            for banned in [".resolve(", ".resolve_owned("] {
                assert!(
                    !code.contains(banned),
                    "{file}: `{banned}` allowed only inside window.rs::resolve_cluster"
                );
            }
        }
        // CS-31 IA-31-2-a: window.rs::layout_binding is the ONE exempt
        // cluster_of( site (pinned by f1_layout_binding_is_the_single_cluster_of_site).
        let checked = if file == "window.rs" {
            strip_layout_binding(&code)
        } else {
            code.clone()
        };
        assert!(
            !checked.contains("cluster_of("),
            "{file}: cluster_of() is banned in k8x-app (no claimed fallback)"
        );
    }
}

// ---- (b) lock discipline ------------------------------------------------------

#[test]
fn f1_windows_mutex_is_a_std_mutex_locked_only_in_sync_window_helpers() {
    let state = file_code("state.rs");
    let line = state
        .lines()
        .find(|l| l.trim_start().starts_with("pub windows:"))
        .expect("AppState must have `pub windows:` (design 23-2a.1)");
    assert!(
        line.contains("WindowManager") && line.contains("Mutex") && !line.contains("tokio"),
        "AppState.windows must be std::sync::Mutex<WindowManager>: {line}"
    );
    for (file, code) in sources() {
        if file != "window.rs" {
            assert!(
                !code.contains("windows.lock("),
                "{file}: lock `windows` only inside window.rs helpers"
            );
        }
    }
    let window_rs = file_code("window.rs");
    let mut locking = 0;
    for (header, chunk) in fn_chunks(&window_rs) {
        if !chunk.contains("windows.lock(") {
            continue;
        }
        locking += 1;
        assert!(
            !header.contains("async fn"),
            "`{header}` locks `windows`: must be sync"
        );
        assert!(
            !chunk.contains(".await"),
            "`{header}` holds the `windows` guard across .await"
        );
        assert!(
            chunk.contains("map_err("),
            "`{header}`: poisoned lock must map to a static error"
        );
        for banned in [".unwrap(", ".expect(", "into_inner", "unwrap_or_else"] {
            assert!(
                !chunk.contains(banned),
                "`{header}`: `{banned}` on the windows lock"
            );
        }
    }
    assert!(
        locking >= 3,
        "expected resolve_cluster, bind_window, disconnect_window to lock `windows` (found {locking})"
    );
}

// ---- (c) disconnect / connect decisions under the lock -----------------------

#[test]
fn f1_cluster_disconnect_decides_under_one_lock_then_tears_down_only_if_orphaned() {
    let all = commands();
    let c = command(&all, "cluster_disconnect");
    assert!(
        c.sig.contains("tauri::WebviewWindow"),
        "cluster_disconnect needs `window`"
    );
    let decide = c
        .body
        .find("disconnect_window(")
        .expect("cluster_disconnect must call disconnect_window(");
    assert!(
        c.body.find("cluster_orphaned").is_some_and(|i| i > decide),
        "teardown must be conditional on `cluster_orphaned`"
    );
    let remove_at = c.body.find("connections.lock()").expect("connection removal");
    assert!(
        decide < remove_at,
        "decision (disconnect_window) must precede connections removal"
    );
    assert!(
        !c.body.contains(".windows"),
        "no direct registry access in the command"
    );
    let window_rs = file_code("window.rs");
    let helper = fn_chunks(&window_rs)
        .into_iter()
        .find(|(h, _)| h.contains("fn disconnect_window("))
        .expect("window.rs must define fn disconnect_window(");
    assert!(
        helper.1.contains("release_for_disconnect("),
        "disconnect_window must use release_for_disconnect"
    );
}

#[test]
fn f1_cluster_connect_binds_in_commit_section_and_respects_shared_clusters() {
    let all = commands();
    let c = command(&all, "cluster_connect");
    let finish = c
        .body
        .find("pending.finish(")
        .expect("commit section (pending.finish)");
    let bind = c
        .body
        .find("bind_window(")
        .expect("cluster_connect must call bind_window(");
    let drop_at = c.body.find("drop(pending)").expect("drop(pending)");
    assert!(
        finish < bind && bind < drop_at,
        "bind_window must run inside the pending_connects commit section"
    );
    let shares = c
        .body
        .find("shares_cluster(")
        .expect("reconnect branch must consult shares_cluster(");
    assert!(
        c.body.find("remove_by_cluster(").is_none_or(|r| shares < r),
        "shares_cluster( must be evaluated before any remove_by_cluster( teardown"
    );
    assert!(
        !c.body.contains(".windows"),
        "no direct registry access in the command"
    );
}

#[test]
fn f1_terminal_open_never_feeds_client_context_to_the_overlay() {
    let all = commands();
    let c = command(&all, "terminal_open");
    assert!(
        !c.body.contains("context: request.context_name"),
        "OpenSpec.context must be the resolve_cluster() result, not the client's contextName"
    );
}

// ---- event routing (design 23-2a.6) -------------------------------------------

#[test]
fn f1_no_broadcast_emit_outside_settings() {
    for (file, code) in sources() {
        if file == "settings.rs" {
            continue;
        }
        for banned in [
            ".emit(",
            ".emit_all(",
            ".emit_filter(",
            ".emit_str(",
            ".emit_str_filter(",
        ] {
            assert!(
                !code.contains(banned),
                "{file}: broadcast `{banned}` carries cluster data: use emit_to(label) or a Channel"
            );
        }
    }
}

// ---- CS-31 31-2 (IA-31-2-a, Opus ruling 2026-11-20): layout commands -----------

/// The single exempt `cluster_of(` site: a SYNC helper keyed on the window
/// label only (never a client claim), returning the binding or `None`.
/// Lock order (design.md §4): layout mutex -> windows lock, never the
/// reverse, so window.rs never touches the layout mutex.
#[test]
fn f1_layout_binding_is_the_single_cluster_of_site() {
    let window_rs = file_code("window.rs");
    let item = layout_binding_item(&window_rs)
        .expect("window.rs must define `pub(crate) fn layout_binding(` (CS-31 31-2)");
    let header_end = item.find('{').unwrap_or(item.len());
    let header = &item[..header_end];
    let body = &item[header_end..];
    assert!(
        header.contains("label: &str"),
        "layout_binding keys on the window label: {header}"
    );
    assert!(
        header.contains("Result<Option<String>, IpcError>"),
        "layout_binding(state, label) -> Result<Option<String>, IpcError>: {header}"
    );
    for banned in ["claimed", "async", "WebviewWindow"] {
        assert!(
            !header.contains(banned),
            "layout_binding header must not contain `{banned}`: {header}"
        );
    }
    assert_eq!(
        body.matches("cluster_of(").count(),
        1,
        "layout_binding makes exactly one cluster_of( call"
    );
    for needed in ["windows.lock(", "map_err(", "to_owned"] {
        assert!(body.contains(needed), "layout_binding must contain `{needed}`");
    }
    for banned in [
        ".await",
        ".resolve(",
        ".resolve_owned(",
        "layout.lock(",
        ".unwrap(",
        ".expect(",
        "into_inner",
    ] {
        assert!(
            !body.contains(banned),
            "layout_binding must not contain `{banned}`"
        );
    }
    assert_eq!(
        window_rs.matches("cluster_of(").count(),
        1,
        "window.rs: layout_binding is the only cluster_of( site"
    );
    assert!(
        !window_rs.contains("layout.lock("),
        "window.rs never takes the layout mutex (lock order: layout -> windows)"
    );
}

/// Layout commands never resolve a cluster and never touch the window
/// registry directly: the binding comes only from `layout_binding(`.
#[test]
fn f1_layout_commands_read_the_binding_only_through_layout_binding() {
    let all = commands();
    let mut seen = 0;
    for name in OWNER_ONLY.iter().filter(|n| n.starts_with("layout_")) {
        let c = command(&all, name);
        seen += 1;
        assert_eq!(c.file, "layout.rs", "{name} must live in k8x-app/src/layout.rs");
        assert!(
            c.sig.contains("tauri::WebviewWindow"),
            "{name} acts on the calling window: take `window: tauri::WebviewWindow`"
        );
        for banned in ["resolve_cluster(", "cluster_of(", ".windows", "windows.lock("] {
            assert!(
                !c.body.contains(banned),
                "{name}: `{banned}` - read the binding only via layout_binding("
            );
        }
    }
    assert_eq!(seen, 7, "the 7 layout commands are classified OWNER_ONLY");
    let layout_rs = file_code("layout.rs");
    assert!(
        layout_rs.contains("layout_binding("),
        "layout.rs reads window bindings through window.rs::layout_binding("
    );
}

// ---- CS-31 31-2 IA-31-2-a security review fixes (MED-1, LOW-1, NIT-4) ----------
// Planner-owned: READ-ONLY for the implementer.

/// Debug / logging forms banned in the window.rs binding helpers (NIT-4).
const NO_LOG_IN_BINDING_HELPERS: &[&str] = &[
    "tracing::",
    "log::",
    "{:?}",
    "{:#?}",
    ":?}",
    ":#?}",
    "info!(",
    "warn!(",
    "error!(",
    "debug!(",
    "trace!(",
    "println!(",
    "eprintln!(",
    "dbg!(",
];

/// `code` with every whitespace character removed.
fn no_ws(code: &str) -> String {
    code.chars().filter(|c| !c.is_whitespace()).collect()
}

/// Header of an item normalised to single spaces, rustfmt line-wrapping
/// (`( `, ` )`, trailing `,` before `)`) undone.
fn normalised_header(header: &str) -> String {
    header
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace("( ", "(")
        .replace(" )", ")")
        .replace(",)", ")")
        .trim()
        .to_owned()
}

/// Item text from `needle` to the first closing `}` line.
fn item_from(code: &str, needle: &str) -> Option<String> {
    let start = code.find(needle)?;
    let end = code[start..].find("\n}\n").map_or(code.len(), |i| start + i + 2);
    Some(code[start..end].to_owned())
}

/// MED-1: the binding helpers are called only from layout.rs, with the
/// calling window's own label, and `bound_labels` is a lock-owning sync
/// helper keyed on the cluster that never resolves or reads a binding.
#[test]
fn f1_layout_binding_and_bound_labels_call_sites_are_pinned() {
    let layout_rs = file_code("layout.rs");
    let calls = layout_rs.matches("layout_binding(").count();
    assert!(calls >= 1, "layout.rs calls layout_binding(");
    assert_eq!(
        no_ws(&layout_rs)
            .matches("layout_binding(&state,window.label())")
            .count(),
        calls,
        "every layout_binding( call is exactly `layout_binding(&state, window.label())`"
    );

    for (file, code) in sources() {
        if file != "layout.rs" && file != "window.rs" {
            for name in ["layout_binding(", "bound_labels("] {
                assert!(
                    !code.contains(name),
                    "{file}: `{name}` only in layout.rs / window.rs"
                );
            }
        }
    }

    let window_rs = file_code("window.rs");
    for (name, def) in [
        ("layout_binding(", "pub(crate) fn layout_binding("),
        ("bound_labels(", "pub(crate) fn bound_labels("),
    ] {
        assert_eq!(
            window_rs.matches(name).count(),
            1,
            "window.rs: `{name}` appears once, at its definition"
        );
        assert!(window_rs.contains(def), "window.rs defines `{def}`");
    }

    let item = item_from(&window_rs, "pub(crate) fn bound_labels(")
        .expect("window.rs must define `pub(crate) fn bound_labels(` (CS-31 31-2)");
    let header_end = item.find('{').unwrap_or(item.len());
    let header = &item[..header_end];
    let body = &item[header_end..];
    assert!(
        header.contains("cluster: &str") && header.contains("Result<Vec<String>, IpcError>"),
        "bound_labels(state, cluster: &str) -> Result<Vec<String>, IpcError>: {header}"
    );
    assert!(!header.contains("async"), "bound_labels is sync: {header}");
    for needed in ["windows_bound_to(", "windows.lock(", "map_err("] {
        assert!(body.contains(needed), "bound_labels must contain `{needed}`");
    }
    for banned in [".resolve", "cluster_of(", ".await", ".unwrap(", ".expect("] {
        assert!(!body.contains(banned), "bound_labels must not contain `{banned}`");
    }

    let all = commands();
    for name in ["layout_save", "layout_redock"] {
        let c = command(&all, name);
        let binding = c
            .body
            .find("layout_binding(")
            .unwrap_or_else(|| panic!("{name}: `layout_binding(` not found"));
        let bound = c
            .body
            .find("bound_labels(")
            .unwrap_or_else(|| panic!("{name}: `bound_labels(` not found"));
        assert!(
            binding < bound,
            "{name}: layout_binding( (own binding) before bound_labels( (owner selection)"
        );
    }
}

/// LOW-1 + NIT-4: the exact `layout_binding` header, and a body that only
/// reads the binding (no bind / intent / plan / owner listing, no logging).
#[test]
fn f1_layout_binding_header_is_exact_and_body_only_reads() {
    let window_rs = file_code("window.rs");
    let item = layout_binding_item(&window_rs)
        .expect("window.rs must define `pub(crate) fn layout_binding(` (CS-31 31-2)");
    let header_end = item.find('{').unwrap_or(item.len());
    assert_eq!(
        normalised_header(&item[..header_end]),
        "pub(crate) fn layout_binding(state: &AppState, label: &str) -> Result<Option<String>, IpcError>",
        "layout_binding header is frozen (design.md §4.1)"
    );
    let body = &item[header_end..];
    for banned in [".bind(", "take_intent(", "plan_", "windows_bound_to("] {
        assert!(
            !body.contains(banned),
            "layout_binding only reads the binding: `{banned}`"
        );
    }
    for banned in NO_LOG_IN_BINDING_HELPERS {
        assert!(
            !body.contains(banned),
            "layout_binding: `{banned}` could leak a cluster name"
        );
    }
}
