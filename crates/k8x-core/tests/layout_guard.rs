//! CS-31 red pass 2 (security-design review, conditions 5 + 7a/7c/7d) —
//! source-lint guards, same technique as `window_open_guard.rs` (`k8x-app` has
//! no test targets, tauri#14580, so its sources are read as text). Frozen,
//! READ-ONLY for the implementer.
//!
//! RED against the current tree: `crates/k8x-app/src/layout.rs` and
//! `ui/src/lib/commands/layout.ts` do not exist yet (31-2 / 31-3). The
//! core-purity, other-crates and capability guards pass today by design — they
//! keep the property true while the slices land.

use std::fs;
use std::path::{Path, PathBuf};

const IPC_COMMANDS: [&str; 7] = [
    "layout_get",
    "layout_save",
    "layout_reload",
    "layout_reset",
    "layout_pop_out",
    "layout_redock",
    "layout_take_seed",
];

const UI_COMMAND_IDS: [&str; 7] = [
    "workbench.popOut",
    "workbench.redock",
    "workbench.splitRight",
    "workbench.splitDown",
    "workbench.unsplit",
    "workbench.reloadLayout",
    "workbench.resetLayout",
];

const LOG_MACROS: [&str; 9] = [
    "info!(",
    "warn!(",
    "error!(",
    "debug!(",
    "trace!(",
    "println!(",
    "eprintln!(",
    "dbg!(",
    "tracing::",
];

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
}

fn raw(path: &Path) -> String {
    fs::read_to_string(path)
        .unwrap_or_else(|_| panic!("{} must exist (CS-31)", path.display()))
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

fn app_layout() -> String {
    code_of(&repo_root().join("crates/k8x-app/src/layout.rs"))
}

fn core_layout() -> String {
    code_of(&repo_root().join("crates/k8x-core/src/layout.rs"))
}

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
        "\n#[derive(",
        "\n///",
    ]
    .iter()
    .filter_map(|p| rest[needle.len()..].find(p).map(|i| i + needle.len()))
    .min()
    .unwrap_or(rest.len());
    rest[..end].to_owned()
}

/// Header of `fn <name>(` up to the opening `{`.
fn sig_of(code: &str, name: &str) -> String {
    let f = fn_text(code, name);
    let end = f.find('{').unwrap_or(f.len());
    f[..end].to_owned()
}

fn struct_body(code: &str, name: &str) -> String {
    let at = code
        .find(&format!("pub struct {name}"))
        .unwrap_or_else(|| panic!("pub struct {name} not found"));
    let rest = &code[at..];
    rest[..rest.find("\n}").unwrap_or(rest.len())].to_owned()
}

// ---- 7a: no cluster / key / label parameter on any layout command ----------------

#[test]
fn every_layout_command_is_an_async_specta_command_taking_the_calling_window() {
    let code = app_layout();
    for name in IPC_COMMANDS {
        let at = code
            .find(&format!("fn {name}("))
            .unwrap_or_else(|| panic!("{name} not found"));
        let before = &code[at.saturating_sub(160)..at];
        assert!(
            before.contains("#[tauri::command]") && before.contains("#[specta::specta]"),
            "{name}: command + specta attributes"
        );
        assert!(
            before.contains("pub async "),
            "{name} must be async (CS-23 deadlock rule)"
        );
        let sig = sig_of(&code, name);
        assert!(sig.contains("window: tauri::WebviewWindow"), "{name}: {sig}");
        assert!(
            sig.contains("Result<") && sig.contains("IpcError"),
            "{name}: {sig}"
        );
        let lower = sig.to_lowercase();
        for banned in ["cluster", "key", "label", "context", "ctx", "path", "url"] {
            assert!(
                !lower.contains(banned),
                "{name} takes no `{banned}` from the client (identity = the calling window): {sig}"
            );
        }
    }
}

#[test]
fn only_the_documented_payload_arguments_exist() {
    let code = app_layout();
    // (command, the single client payload argument, or None)
    let expected: [(&str, Option<&str>); 7] = [
        ("layout_get", None),
        ("layout_save", Some("layout: WireLayout")),
        ("layout_reload", None),
        ("layout_reset", None),
        ("layout_pop_out", Some("seed: WireSeed")),
        ("layout_redock", Some("seed: WireSeed")),
        ("layout_take_seed", None),
    ];
    for (name, payload) in expected {
        let sig = sig_of(&code, name);
        let args = sig
            .split_once('(')
            .and_then(|(_, r)| r.rsplit_once(')'))
            .map(|(a, _)| a.to_owned())
            .unwrap_or_default();
        let count = args.split(',').filter(|a| !a.trim().is_empty()).count();
        assert_eq!(count, 1 + usize::from(payload.is_some()), "{name} args: {args}");
        if let Some(p) = payload {
            assert!(args.contains(p), "{name}: {args}");
        }
    }
}

#[test]
fn wire_types_carry_no_cluster_key_or_window_label() {
    let code = app_layout();
    for name in [
        "WireTab",
        "WireSplit",
        "WireLayout",
        "WireSeed",
        "LayoutView",
        "SaveOutcome",
    ] {
        let body = struct_body(&code, name).to_lowercase();
        for banned in ["cluster", "label", "key", "context", "window"] {
            assert!(!body.contains(banned), "{name} must not carry `{banned}`: {body}");
        }
    }
}

#[test]
fn pop_out_and_redock_return_nothing() {
    let code = app_layout();
    for name in ["layout_pop_out", "layout_redock"] {
        let sig = sig_of(&code, name);
        assert!(
            sig.contains("Result<(), IpcError>"),
            "{name}: no label reaches the webview: {sig}"
        );
    }
}

#[test]
fn all_seven_commands_are_registered() {
    let lib = code_of(&repo_root().join("crates/k8x-app/src/lib.rs"));
    for name in IPC_COMMANDS {
        assert!(
            lib.contains(&format!("layout::{name}")),
            "lib.rs must register {name}"
        );
    }
}

// ---- 7c: agents can never reach layout commands -------------------------------------

#[test]
fn no_mcp_acp_or_cli_source_references_a_layout_command_or_ui_id() {
    for dir in ["k8x-mcp", "k8x-agent", "k8x-cli"] {
        let mut stack = vec![repo_root().join("crates").join(dir).join("src")];
        while let Some(d) = stack.pop() {
            let Ok(entries) = fs::read_dir(&d) else { continue };
            for entry in entries {
                let path = entry.expect("dir entry").path();
                if path.is_dir() {
                    stack.push(path);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    let code = raw(&path);
                    for needle in IPC_COMMANDS.iter().chain(UI_COMMAND_IDS.iter()) {
                        assert!(
                            !code.contains(needle),
                            "{}: layout command `{needle}` must not be reachable from agents",
                            path.display()
                        );
                    }
                }
            }
        }
    }
}

#[test]
fn the_seven_ui_commands_are_agent_allowed_false_and_not_mutating() {
    let text = raw(&repo_root().join("ui/src/lib/commands/layout.ts"));
    assert!(
        !text.contains("agentAllowed: true"),
        "no layout command is agent-callable"
    );
    for id in UI_COMMAND_IDS {
        let marker = format!("id: \"{id}\"");
        let at = text
            .find(&marker)
            .unwrap_or_else(|| panic!("{id} must be declared in commands/layout.ts"));
        let rest = &text[at + marker.len()..];
        let block = &rest[..rest.find("id: \"").unwrap_or(rest.len())];
        assert!(
            block.contains("agentAllowed: false"),
            "{id}: agentAllowed must be false"
        );
        assert!(block.contains("mutating: false"), "{id}: mutating must be false");
    }
}

// ---- 7d: no deep link -----------------------------------------------------------------

#[test]
fn layout_commands_are_not_externally_triggerable_no_deep_link() {
    let ui = raw(&repo_root().join("ui/src/lib/commands/layout.ts")).to_lowercase();
    for banned in [
        "deeplink",
        "deep-link",
        "deep_link",
        "k8x://",
        "location.hash",
        "urlsearchparams",
        "decoderoute",
    ] {
        assert!(
            !ui.contains(banned),
            "commands/layout.ts: `{banned}` - state-changing UI actions are never deep-linkable"
        );
    }
    let app = app_layout().to_lowercase();
    for banned in ["deeplink", "deep-link", "deep_link", "open_url", "opener"] {
        assert!(!app.contains(banned), "k8x-app layout.rs: `{banned}`");
    }
    for file in [
        "crates/k8x-app/Cargo.toml",
        "crates/k8x-app/tauri.conf.json",
        "crates/k8x-app/capabilities/default.json",
    ] {
        let text = raw(&repo_root().join(file)).to_lowercase();
        assert!(
            !text.contains("deep-link"),
            "{file}: no deep-link plugin (capability / Zone A change)"
        );
    }
}

// ---- condition 5 / LOW-3: never log layout content --------------------------------------

#[test]
fn k8x_app_layout_rs_never_logs_or_debug_prints_layout_content() {
    let code = app_layout();
    for banned in LOG_MACROS {
        assert!(
            !code.contains(banned),
            "layout.rs: `{banned}` could leak layout content"
        );
    }
    for banned in ["{:?}", "{:#?}", "Debug"] {
        assert!(
            !code.contains(banned),
            "layout.rs: `{banned}` - no Debug output of LayoutDoc / WireLayout"
        );
    }
}

#[test]
fn k8x_core_layout_rs_is_pure_no_logging_no_io_no_paths() {
    let code = core_layout();
    for banned in LOG_MACROS {
        assert!(!code.contains(banned), "core layout.rs: `{banned}`");
    }
    for banned in [
        "std::fs", "File::", "PathBuf", "Path::", "std::io", "std::env", "tokio", "tauri",
    ] {
        assert!(!code.contains(banned), "core layout.rs is pure: `{banned}`");
    }
}

// ---- cs-31a hand-off: the key never becomes a filename or path ---------------------------

#[test]
fn the_layout_key_is_never_used_to_build_a_path_in_the_app_glue() {
    let code = app_layout();
    for banned in [
        ".join(",
        "Path::new(",
        "PathBuf",
        "with_file_name",
        "set_extension",
    ] {
        assert!(
            !code.contains(banned),
            "k8x-app layout.rs: `{banned}` - only read_layout_bytes(dir) / write_layout_bytes(dir, ..) touch disk"
        );
    }
    assert!(code.contains("read_layout_bytes(") && code.contains("write_layout_bytes("));
}

// ---- 8: capability / window-label unchanged ------------------------------------------------

#[test]
fn pop_outs_reuse_the_cw_label_scheme_so_no_capability_change_is_needed() {
    let cap: serde_json::Value =
        serde_json::from_str(&raw(&repo_root().join("crates/k8x-app/capabilities/default.json")))
            .expect("capability json");
    assert_eq!(cap["windows"], serde_json::json!(["main", "cw-*"]));
    assert_eq!(
        cap["permissions"],
        serde_json::json!(["core:event:allow-listen", "core:event:allow-unlisten"])
    );
    let window = code_of(&repo_root().join("crates/k8x-core/src/window.rs"));
    assert!(
        !window.contains("\"pop-"),
        "no new pop-out label prefix (Zone A capability change)"
    );
}

// ---- G2 31-2 MED-1 / LOW-2 (Opus pin, 2026-11-20) ---------------------------------------
// RED until the 31-2 fix round: the write paths must load the file first so an
// early save/reset can never replace layout.json from an empty in-memory doc
// (newer-version read-only and the corrupt-file block would be skipped), and
// the caller's binding is read under the layout lock (no rebind TOCTOU).

fn before(code: &str, first: &str, second: &str) -> bool {
    match (code.find(first), code.find(second)) {
        (Some(a), Some(b)) => a < b,
        _ => false,
    }
}

#[test]
fn save_and_reset_load_the_file_before_any_save_decision() {
    let code = app_layout();
    let ensure = fn_text(&code, "ensure_loaded");
    assert!(
        ensure.contains("load_from_disk(") && ensure.contains(".loaded = true"),
        "ensure_loaded must hold the load-once block"
    );
    for name in ["layout_save", "layout_reset"] {
        let body = fn_text(&code, name);
        assert!(
            before(&body, "ensure_loaded(", "save_decision("),
            "{name}: ensure_loaded( must run before save_decision( (G2 MED-1)"
        );
    }
    assert!(
        fn_text(&code, "layout_get").contains("ensure_loaded("),
        "layout_get keeps using the shared load-once helper"
    );
}

#[test]
fn write_and_redock_paths_read_the_binding_under_the_layout_lock() {
    let code = app_layout();
    for name in ["layout_save", "layout_reset", "layout_redock"] {
        let body = fn_text(&code, name);
        assert!(
            before(&body, "lock_layout(", "layout_binding("),
            "{name}: take lock_layout( before layout_binding( (G2 LOW-2)"
        );
    }
}
