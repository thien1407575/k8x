//! CS-36 source-lint guard for the Zone B wrapper and the new IPC surface
//! (G1 M3, L2, L4). `k8x-app` has no test target (tauri#14580), so these tests
//! read source TEXT from `k8x-core`, the same technique as `window_f1_guard.rs`.
//!
//! This is a NEW file on purpose: `window_f1_guard.rs` and `wire.rs` are
//! existing tests whose edits are Opus integrity-ack items (tasks.md 36-1/36-2).
//! The planner does not edit them; this file pins that the Opus edit happens.
//!
//! Planner-owned — READ-ONLY for the implementer. Spec:
//! `openspec/changes/cs-36-kubeconfig-import/design.md` §7 and §4 (T6).
//!
//! Red state (recorded in tasks.md): the `OWNER_ONLY` and command-existence
//! tests FAIL by assertion until 36-2 / 36-4 land; the lint tests fail while
//! their target file does not exist; the agent-crate test is green today.

use std::fs;
use std::path::{Path, PathBuf};

/// Commands of 36-2 (the paste command ships in 36-4).
const COMMANDS_36_2: &[&str] = &[
    "kubeconfig_sources_get",
    "kubeconfig_source_add",
    "kubeconfig_source_remove",
    "kubeconfig_source_trust",
    "kubeconfig_source_untrust",
    // Fable C1 re-check OQ-13: owner-only, on-demand program detail
    "kubeconfig_source_program_detail",
];
const COMMAND_36_4: &str = "kubeconfig_source_create_from_paste";

fn crates_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
}

fn read(rel: &str) -> Option<String> {
    fs::read_to_string(crates_dir().join(rel))
        .ok()
        .map(|t| t.replace("\r\n", "\n"))
}

fn must_read(rel: &str) -> String {
    read(rel).unwrap_or_else(|| panic!("crates/{rel} must exist (CS-36)"))
}

/// The text of the `OWNER_ONLY` slice in `window_f1_guard.rs`.
fn owner_only_block() -> String {
    let src = must_read("k8x-core/tests/window_f1_guard.rs");
    let start = src
        .find("const OWNER_ONLY: &[&str] = &[")
        .expect("window_f1_guard.rs defines OWNER_ONLY");
    let rest = &src[start..];
    let end = rest.find("\n];").expect("OWNER_ONLY slice ends");
    rest[..end].to_owned()
}

#[test]
fn cs36_owner_only_lists_every_source_management_command() {
    let block = owner_only_block();
    let mut missing: Vec<&str> = COMMANDS_36_2
        .iter()
        .copied()
        .filter(|c| !block.contains(&format!("\"{c}\"")))
        .collect();
    if !block.contains(&format!("\"{COMMAND_36_4}\"")) {
        missing.push(COMMAND_36_4);
    }
    assert!(
        missing.is_empty(),
        "classify every CS-36 command as OWNER_ONLY in window_f1_guard.rs (Opus integrity-ack edit): {missing:?}"
    );
}

/// Command signature: `#[tauri::command]` + `fn <name>(...)` in the wrapper file.
fn command_signature(src: &str, name: &str) -> Option<String> {
    let at = src.find(&format!("fn {name}("))?;
    let before = &src[..at];
    let attr = before.rfind("#[tauri::command]")?;
    // the attribute must belong to this fn: no other `fn ` in between
    if before[attr..].contains("fn ") {
        return None;
    }
    let sig_end = src[at..].find('{').map_or(src.len(), |i| at + i);
    Some(src[at..sig_end].to_owned())
}

#[test]
fn cs36_wrapper_declares_the_commands_without_a_cluster_selector() {
    let src = must_read("k8x-app/src/kubeconfig_sources.rs");
    for name in COMMANDS_36_2 {
        let sig = command_signature(&src, name)
            .unwrap_or_else(|| panic!("`{name}` must be a #[tauri::command] in kubeconfig_sources.rs"));
        let lower = sig.to_lowercase();
        assert!(
            !lower.contains("cluster") && !lower.contains("context"),
            "{name}: owner-only commands carry no cluster/context selector (DECISIONS #34): {sig}"
        );
    }
}

#[test]
fn cs36_paste_command_exists_once_36_4_lands() {
    let src = must_read("k8x-app/src/kubeconfig_sources.rs");
    let sig = command_signature(&src, COMMAND_36_4)
        .unwrap_or_else(|| panic!("`{COMMAND_36_4}` must be a #[tauri::command] (36-4)"));
    assert!(
        sig.contains("file_name") && !sig.contains("path"),
        "the paste command takes a file NAME, never a path (design §5): {sig}"
    );
}

/// M3: `k8x-app` has no test target, so it must hold no security decision.
#[test]
fn cs36_k8x_app_wrapper_is_thin_no_path_analysis_or_file_io() {
    let src = must_read("k8x-app/src/kubeconfig_sources.rs");
    let code: String = src
        .lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n");
    for needle in [
        "std::fs",
        "fs::",
        "tokio::fs",
        "canonicalize",
        "symlink_metadata",
        "OpenOptions",
        "File::open",
        "read_dir",
        "Component",
        ".components()",
        "sha2",
        ".ssh",
        ".aws",
        ".gnupg",
    ] {
        assert!(
            !code.contains(needle),
            "kubeconfig_sources.rs must stay a thin wrapper over Zone A functions; found `{needle}`"
        );
    }
    for must in ["plan_add_source", "load_merged_with"] {
        assert!(
            code.contains(must),
            "the wrapper must call the Zone A function `{must}`"
        );
    }
}

/// L4: no path (or anything else) is logged by the feature, at any level.
#[test]
fn cs36_no_logging_in_source_code_of_the_sources_feature() {
    let files = [
        "k8x-config/src/kubeconfig_sources.rs",
        "k8x-config/src/kubeconfig_trust.rs",
        "k8x-kube/src/kubeconfig/sources.rs",
        "k8x-app/src/kubeconfig_sources.rs",
    ];
    for rel in files {
        let src = must_read(rel);
        for needle in [
            "tracing::",
            "trace!(",
            "debug!(",
            "info!(",
            "warn!(",
            "error!(",
            "println!",
            "eprintln!",
            "dbg!(",
            "log::",
        ] {
            assert!(
                !src.contains(needle),
                "{rel}: the sources feature never logs (paths and file content are not loggable at ANY level); found `{needle}`"
            );
        }
    }
}

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            rust_files(&p, out);
        } else if p.extension().is_some_and(|e| e == "rs") {
            out.push(p);
        }
    }
}

/// L2: any agent-facing code that names `ContextInfo` must strip the local path.
/// Green today (no agent crate names it); it must stay green.
#[test]
fn cs36_agent_crates_use_for_agent_wherever_they_name_context_info() {
    let mut bad = Vec::new();
    for krate in ["k8x-mcp", "k8x-acp", "k8x-agent"] {
        let mut files = Vec::new();
        rust_files(&crates_dir().join(krate).join("src"), &mut files);
        for f in files {
            let Ok(text) = fs::read_to_string(&f) else {
                continue;
            };
            if text.contains("ContextInfo") && !text.contains("for_agent") {
                bad.push(f.display().to_string());
            }
        }
    }
    assert!(
        bad.is_empty(),
        "agent-facing context lists must call ContextInfo::for_agent (no local `source` path): {bad:?}"
    );
}

/// The trust file name is private to k8x-config; other crates go through the
/// `SettingsStore` methods. Green today.
#[test]
fn cs36_only_the_config_crate_names_the_trust_file() {
    let mut hits = Vec::new();
    let mut entries: Vec<_> = fs::read_dir(crates_dir())
        .expect("crates dir")
        .flatten()
        .map(|e| e.path())
        .collect();
    entries.sort();
    for krate in entries {
        if krate.file_name().is_some_and(|n| n == "k8x-config") {
            continue;
        }
        let mut files = Vec::new();
        rust_files(&krate.join("src"), &mut files);
        for f in files {
            let Ok(text) = fs::read_to_string(&f) else {
                continue;
            };
            if text.contains("kubeconfig-trust.json") {
                hits.push(f.display().to_string());
            }
        }
    }
    assert!(
        hits.is_empty(),
        "trust file name used outside k8x-config: {hits:?}"
    );
}

// ---------------------------------------------------------------------------
// G1 fix round 2 (security-design-review-r2.md C3, C4): wiring lints. The Zone B
// call sites must route through the Zone A gates; `k8x-app` has no test target,
// so the call sites are pinned by source text (design §7). Needles are substring
// matches over comment-stripped text (N7 residual, reviewed at G2).

/// Source text without `//` comment lines.
fn code_only(src: &str) -> String {
    src.lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Comment-stripped body of the top-level `fn <name>(` in `src` (up to the first
/// `}` in column 0 after it).
fn fn_body(src: &str, name: &str) -> Option<String> {
    let at = src.find(&format!("fn {name}("))?;
    let end = src[at..].find("\n}").map_or(src.len(), |i| at + i + 2);
    Some(code_only(&src[at..end]))
}

/// `k8x-app/src/terminal.rs` and every file of `k8x-term/src`, comment-stripped.
fn terminal_wiring_sources() -> Vec<(String, String)> {
    let mut out = vec![(
        "k8x-app/src/terminal.rs".to_owned(),
        code_only(&must_read("k8x-app/src/terminal.rs")),
    )];
    let mut files = Vec::new();
    rust_files(&crates_dir().join("k8x-term").join("src"), &mut files);
    files.sort();
    assert!(!files.is_empty(), "k8x-term/src has Rust files");
    for f in files {
        let text = fs::read_to_string(&f)
            .unwrap_or_else(|_| panic!("read {}", f.display()))
            .replace("\r\n", "\n");
        out.push((f.display().to_string(), code_only(&text)));
    }
    out
}

/// C3: the terminal never gets the unfiltered list (untrusted / Unavailable files).
/// Green today; it must stay green.
#[test]
fn cs36_terminal_wiring_never_names_readable_extra_files() {
    let bad: Vec<String> = terminal_wiring_sources()
        .into_iter()
        .filter(|(_, code)| code.contains("readable_extra_files"))
        .map(|(f, _)| f)
        .collect();
    assert!(
        bad.is_empty(),
        "the terminal KUBECONFIG is built from terminal_extra_files, never readable_extra_files: {bad:?}"
    );
}

/// C3: the terminal wiring uses the filtered list (lands with 36-2).
#[test]
fn cs36_terminal_wiring_uses_terminal_extra_files() {
    assert!(
        terminal_wiring_sources()
            .iter()
            .any(|(_, code)| code.contains("terminal_extra_files(")),
        "terminal.rs / k8x-term must build the extra KUBECONFIG entries from terminal_extra_files()"
    );
}

/// C3: `cluster_connect` goes through the trust/containment gate (lands with 36-2).
#[test]
fn cs36_connect_wiring_uses_connectable_not_connect_with() {
    let src = must_read("k8x-app/src/commands.rs");
    let body = fn_body(&src, "cluster_connect").expect("commands.rs defines fn cluster_connect(");
    assert!(
        body.contains("connectable("),
        "cluster_connect must obtain its kubeconfig from MergedKubeconfig::connectable"
    );
    assert!(
        !body.contains("connect_with("),
        "cluster_connect must not call ClusterConnection::connect_with (it reloads kubeconfig and bypasses the gate); use connect_with_kubeconfig"
    );
}

/// C3: the trust command re-checks the bytes before storing trust (36-2).
#[test]
fn cs36_trust_command_checks_trust_candidate_first() {
    let src = must_read("k8x-app/src/kubeconfig_sources.rs");
    let body = fn_body(&src, "kubeconfig_source_trust").expect("fn kubeconfig_source_trust(");
    let check = body
        .find("trust_candidate(")
        .expect("kubeconfig_source_trust calls trust_candidate(");
    let store = body
        .find("trust_kubeconfig_file(")
        .expect("kubeconfig_source_trust calls trust_kubeconfig_file(");
    assert!(
        check < store,
        "trust_candidate (re-read + hash check) must come before trust_kubeconfig_file"
    );
}

/// C4: revoke takes the canonical key and reports whether it removed anything (36-2).
#[test]
fn cs36_untrust_command_takes_the_trust_key() {
    let src = must_read("k8x-app/src/kubeconfig_sources.rs");
    let sig = command_signature(&src, "kubeconfig_source_untrust")
        .expect("`kubeconfig_source_untrust` is a #[tauri::command]");
    assert!(
        sig.contains("trust_key"),
        "untrust takes FileReport.trust_key, never a display path: {sig}"
    );
    let body = fn_body(&src, "kubeconfig_source_untrust").expect("fn kubeconfig_source_untrust(");
    assert!(body.contains("untrust_kubeconfig_file("));
    assert!(
        body.contains("removed"),
        "the result reports `removed` (Nothing to revoke in the UI)"
    );
}

/// C4: removing a source drops the trust of its files (36-2).
#[test]
fn cs36_remove_command_drops_trust_keys() {
    let src = must_read("k8x-app/src/kubeconfig_sources.rs");
    let body = fn_body(&src, "kubeconfig_source_remove").expect("fn kubeconfig_source_remove(");
    for must in ["trust_keys_for(", "untrust_kubeconfig_file("] {
        assert!(body.contains(must), "kubeconfig_source_remove must call `{must}`");
    }
}

/// OQ-13: the program detail command is a thin call to the Zone A
/// `program_detail` (digest-bound, capped, sanitized) and is never logged (the
/// wrapper file is covered by the no-logging lint above). Lands with 36-2.
#[test]
fn cs36_program_detail_command_calls_program_detail() {
    let src = must_read("k8x-app/src/kubeconfig_sources.rs");
    let sig = command_signature(&src, "kubeconfig_source_program_detail")
        .expect("`kubeconfig_source_program_detail` is a #[tauri::command]");
    assert!(
        sig.contains("sha256"),
        "the detail call is bound to the digest the UI displayed: {sig}"
    );
    let body =
        fn_body(&src, "kubeconfig_source_program_detail").expect("fn kubeconfig_source_program_detail(");
    // the body starts with the fn name, which itself ends in `program_detail(`
    let inner = body.split_once('{').map_or("", |(_, b)| b);
    assert!(
        inner.contains("program_detail("),
        "kubeconfig_source_program_detail must call k8x_kube program_detail"
    );
    for never in ["set_kubeconfig_sources", "trust_kubeconfig_file(", "emit("] {
        assert!(
            !body.contains(never),
            "the detail call writes no settings, stores no trust and emits no event; found `{never}`"
        );
    }
}
