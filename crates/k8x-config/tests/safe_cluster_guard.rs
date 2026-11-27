//! CS-37 slice 37-2 source-lint guard: every write IPC command calls the
//! safe cluster guard first (DECISIONS #55, design.md §3).
//!
//! `k8x-app` has no test targets (tauri#14580), so this reads its sources as
//! text, the same technique as `k8x-core/tests/window_f1_guard.rs`. Lives in
//! k8x-config (Zone A, design-review ruling). Planner-owned:
//! READ-ONLY for the implementer. The partition is explicit on purpose:
//! adding a `#[tauri::command]` without classifying it as GUARDED or
//! NOT_GUARDED here turns this red.
//!
//! Rules:
//! - a GUARDED command calls `crate::safe_cluster::require_writable(`
//!   exactly once, right after `resolve_cluster(` and before any `.await`,
//!   any `.lock(` and any connection / session / ticket lookup;
//! - nothing else in k8x-app calls the guard (no dead or misplaced calls);
//! - the app guard is a sync `pub(crate) fn` over `&AppState`;
//! - refusals travel as the typed `IpcError::SafeCluster` variant;
//! - the set/clear/list commands live in `safe_cluster.rs` and are not
//!   themselves guarded (turning the flag off must stay possible).

use std::fs;
use std::path::{Path, PathBuf};

/// Commands that can change cluster state or open a shell (12 names).
const GUARDED: &[&str] = &[
    "resource_manifest_dry_run",
    "resource_manifest_apply",
    "resource_mutation_prepare",
    "resource_mutation_execute",
    "node_drain_prepare",
    "node_drain_execute",
    "manifest_docs_dry_run",
    "manifest_docs_apply",
    "helm_mutation_prepare",
    "helm_mutation_execute",
    "pod_exec_open",
    "terminal_open",
];

/// Reads, session-scoped commands (their sessions are closed when the flag
/// turns on), port-forward (allowed, OQ-37-2), settings, layout, windows,
/// and the safe cluster commands themselves.
const NOT_GUARDED: &[&str] = &[
    "app_info",
    "cluster_connect",
    "cluster_connect_cancel",
    "cluster_disconnect",
    "cluster_list",
    "cluster_list_contexts",
    "cluster_server_version",
    "config_get",
    "config_reset",
    "config_set",
    "helm_release_history",
    "helm_release_manifest",
    "helm_release_values",
    "helm_releases_list",
    // CS-36 36-2: local kubeconfig-source settings (no cluster API call), so NOT_GUARDED.
    "kubeconfig_source_add",
    "kubeconfig_source_create_from_paste",
    "kubeconfig_source_program_detail",
    "kubeconfig_source_remove",
    "kubeconfig_source_trust",
    "kubeconfig_source_untrust",
    "kubeconfig_sources_get",
    "layout_get",
    "layout_pop_out",
    "layout_redock",
    "layout_reload",
    "layout_reset",
    "layout_save",
    "layout_take_seed",
    "logs_ack",
    "logs_start",
    "logs_stop",
    "node_drain_cancel",
    "pod_exec_ack",
    "pod_exec_close",
    "pod_exec_resize",
    "pod_exec_write",
    "port_forward_list",
    "port_forward_start",
    "port_forward_stop",
    "prometheus_discover",
    "resource_configmap_data",
    "resource_describe_pod",
    "resource_describe_pod_spec",
    "resource_discover",
    "resource_events",
    "resource_list_pods",
    "resource_list_table",
    "resource_manifest_view",
    "resource_mutation_access",
    "resource_node_usage_list",
    "resource_object_events",
    "resource_object_view",
    "resource_pod_config_refs",
    "resource_pod_containers",
    // Merge ruling R-M-37-2: CS-34 read commands (env resolve, endpoints) landed
    // in parallel with CS-37; both are reads, so NOT_GUARDED.
    "resource_pod_environment",
    "resource_pod_history",
    "resource_pod_usage",
    "resource_pod_usage_list",
    "resource_schema",
    "resource_secret_keys",
    "resource_service_endpoints",
    "resource_unwatch",
    "resource_watch_pods",
    "secret_reveal",
    "service_port_forward_start",
    "terminal_ack",
    "terminal_close",
    "terminal_resize",
    "terminal_write",
    "topology_get",
    "window_open",
    "window_take_intent",
    "workload_ops_access",
    "workload_rollout_history",
    "workload_rollout_status",
    // CS-37 37-2: settings commands (design.md §3.3).
    "safe_cluster_list",
    "safe_cluster_set",
    "safe_cluster_set_auto_detect",
];

const SAFE_CLUSTER_COMMANDS: &[&str] = &[
    "safe_cluster_list",
    "safe_cluster_set",
    "safe_cluster_set_auto_detect",
];

const GUARD_CALL: &str = "crate::safe_cluster::require_writable(";

/// Same markers as `window_f1_guard.rs` plus the CS-22/CS-33 registries and
/// any lock: the guard must run before all of them.
const LOOKUP_MARKERS: &[&str] = &[
    "connected(",
    "connections.lock(",
    "get_or_init_runtime(",
    ".port_forwards.",
    ".pod_execs.",
    ".manifests.",
    ".mutations.",
    ".drains.",
    ".multidocs.",
    ".helm",
    "watches.lock(",
    "logs.lock(",
    ".lock(",
    ".await",
];

struct Command {
    file: String,
    name: String,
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
            let body_end = from_fn[sig_end..]
                .find("\n}\n")
                .map_or(from_fn.len(), |i| sig_end + i);
            out.push(Command {
                file: file.clone(),
                name,
                body: from_fn[sig_end..body_end].to_owned(),
            });
            rest = &from_fn[body_end.min(from_fn.len())..];
        }
    }
    out
}

fn no_ws(code: &str) -> String {
    code.chars().filter(|c| !c.is_whitespace()).collect()
}

#[test]
fn safe_cluster_command_partition_is_exact() {
    let mut found: Vec<String> = commands().into_iter().map(|c| c.name).collect();
    found.sort_unstable();
    let mut expected: Vec<String> = GUARDED
        .iter()
        .chain(NOT_GUARDED)
        .map(|s| (*s).to_owned())
        .collect();
    expected.sort_unstable();
    assert_eq!(
        found, expected,
        "a #[tauri::command] was added/removed: classify it GUARDED or NOT_GUARDED (safe_cluster_guard.rs)"
    );
    for g in GUARDED {
        assert!(!NOT_GUARDED.contains(g), "{g} is in both lists");
    }
}

#[test]
fn every_write_command_calls_the_guard_first() {
    let all = commands();
    let mut bad = Vec::new();
    for name in GUARDED {
        let Some(c) = all.iter().find(|c| c.name == *name) else {
            bad.push(format!("{name}: command not found"));
            continue;
        };
        let Some(resolve_at) = c.body.find("resolve_cluster(") else {
            bad.push(format!("{}::{name}: no resolve_cluster(", c.file));
            continue;
        };
        let calls = c.body.matches(GUARD_CALL).count();
        if calls != 1 {
            bad.push(format!(
                "{}::{name}: `{GUARD_CALL}` called {calls} times (want exactly 1)",
                c.file
            ));
            continue;
        }
        let guard_at = c.body.find(GUARD_CALL).unwrap_or(usize::MAX);
        if guard_at < resolve_at {
            bad.push(format!(
                "{}::{name}: guard before resolve_cluster( (must check the RESOLVED id)",
                c.file
            ));
        }
        // Everything between the end of the resolve statement and the guard
        // must be free of locks, awaits and registry lookups.
        let resolve_stmt_end = c.body[resolve_at..]
            .find(';')
            .map_or(resolve_at, |i| resolve_at + i);
        for m in LOOKUP_MARKERS {
            if let Some(at) = c.body[resolve_stmt_end..].find(m).map(|i| resolve_stmt_end + i)
                && at < guard_at
            {
                bad.push(format!("{}::{name}: `{m}` before the safe cluster guard", c.file));
            }
        }
        let tail = no_ws(&c.body[guard_at..]);
        if !tail.starts_with("crate::safe_cluster::require_writable(&state,&") {
            bad.push(format!(
                "{}::{name}: guard must be `{GUARD_CALL}&state, &<resolved id>)?`",
                c.file
            ));
        }
    }
    assert!(
        bad.is_empty(),
        "safe cluster guard violations:\n{}",
        bad.join("\n")
    );
}

#[test]
fn no_guard_call_outside_the_write_commands() {
    let all = commands();
    for c in &all {
        if !GUARDED.contains(&c.name.as_str()) {
            assert!(
                !c.body.contains("require_writable("),
                "{}::{} calls the safe cluster guard but is NOT_GUARDED (set/clear must stay reachable)",
                c.file,
                c.name
            );
        }
    }
    // Outside command bodies, only safe_cluster.rs may name the guard.
    for (file, code) in sources() {
        if file != "safe_cluster.rs" {
            let mut stripped = code.clone();
            for c in all.iter().filter(|c| c.file == file) {
                stripped = stripped.replace(&c.body, "");
            }
            assert!(
                !stripped.contains("require_writable("),
                "{file}: the safe cluster guard is called outside a command body"
            );
        }
    }
}

#[test]
fn app_guard_is_sync_and_typed() {
    let path = app_src().join("safe_cluster.rs");
    assert!(
        path.is_file(),
        "crates/k8x-app/src/safe_cluster.rs must exist (CS-37 37-2)"
    );
    let code = no_ws(&read_code(&path));
    assert!(
        code.contains("pub(crate)fnrequire_writable(state:&AppState,cluster_id:&str)->Result<(),IpcError>{"),
        "safe_cluster.rs: guard header must be `pub(crate) fn require_writable(state: &AppState, cluster_id: &str) -> Result<(), IpcError>` (sync)"
    );
    assert!(
        code.contains("k8x_config::safe_cluster::require_writable("),
        "the app guard delegates the decision to the pure k8x-config guard"
    );
    for banned in [".unwrap()", ".expect(", "panic!("] {
        assert!(
            !code.contains(banned),
            "safe_cluster.rs: `{banned}` in a production path"
        );
    }
    let cmds = commands();
    for name in SAFE_CLUSTER_COMMANDS {
        let c = cmds.iter().find(|c| c.name == *name);
        assert!(
            c.is_some_and(|c| c.file == "safe_cluster.rs"),
            "{name} must be a command in safe_cluster.rs"
        );
    }

    let ipc = no_ws(&read_code(&app_src().join("ipc_error.rs")));
    // Loose substring checks: the variant may carry serde attributes on its
    // fields (e.g. `#[serde(rename = "contextName")]`, since the enum only has
    // `rename_all = "camelCase"`, which renames variants, not fields) and the
    // reason type may be path-qualified.
    for needle in ["SafeCluster{", "context_name:String", "SafeClusterReason"] {
        assert!(
            ipc.contains(needle),
            "ipc_error.rs: `IpcError::SafeCluster {{ context_name: String, reason: SafeClusterReason }}` variant (missing `{needle}`)"
        );
    }
}
