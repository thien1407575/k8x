//! CS-36 source-lint guard (DECISIONS #34, #29): agents can never add, remove
//! or list kubeconfig sources, and nothing outside the kubeconfig/settings
//! modules writes the `kubeconfig.extraSources` key.
//!
//! Reads source text only (same technique as `window_f1_guard.rs`).
//! Planner-owned — READ-ONLY for the implementer. **Green today by design**
//! (the symbols do not exist yet); it must STAY green through 36-1..36-4.
//! Spec: `openspec/changes/cs-36-kubeconfig-import/design.md` §4.

use std::fs;
use std::path::{Path, PathBuf};

/// Identifiers that belong to the user-only source management surface.
const FORBIDDEN_IN_AGENT_CRATES: &[&str] = &[
    "kubeconfig_source",
    "kubeconfig_sources",
    "set_kubeconfig_sources",
    "extraSources",
    "extra_sources",
    "create_pasted_kubeconfig",
    "sources::load_merged",
    // G1 H1: trust decisions are user-only too
    "kubeconfig_trust",
    "trust_kubeconfig_file",
    "untrust_kubeconfig_file",
    "trust_candidate",
    "TrustedFile",
    "TrustedEntry",
    // Fable C1 re-check OQ-13: full program paths and arguments are owner-only
    "program_detail",
    "ProgramDetail",
];

/// Crates an agent (MCP/ACP/policy) can reach: none may name the surface.
const AGENT_CRATES: &[&str] = &["k8x-mcp", "k8x-acp", "k8x-agent"];

fn crates_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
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

#[test]
fn cs36_agent_crates_never_name_the_source_management_surface() {
    let mut hits = Vec::new();
    for name in AGENT_CRATES {
        let mut files = Vec::new();
        rust_files(&crates_dir().join(name).join("src"), &mut files);
        for f in files {
            let Ok(text) = fs::read_to_string(&f) else {
                continue;
            };
            for needle in FORBIDDEN_IN_AGENT_CRATES {
                if text.contains(needle) {
                    hits.push(format!("{}: {needle}", f.display()));
                }
            }
        }
    }
    assert!(
        hits.is_empty(),
        "agents must not reach kubeconfig source management (#34): {hits:?}"
    );
}

#[test]
fn cs36_only_the_config_crate_names_the_settings_key() {
    // The key string is owned by k8x-config; every other crate goes through
    // `SettingsStore::{kubeconfig_sources, set_kubeconfig_sources}`.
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
            if text.contains("kubeconfig.extraSources") {
                hits.push(f.display().to_string());
            }
        }
    }
    assert!(hits.is_empty(), "key string used outside k8x-config: {hits:?}");
}
