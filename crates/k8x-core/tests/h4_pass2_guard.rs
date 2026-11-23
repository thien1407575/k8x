//! CS-H4 slice H4-1, pass-2 source lints (planner-written, READ-ONLY for the
//! worker). `k8x-app` has no test targets (tauri#14580), so the glue is read as
//! text (same technique as `h4_findings_guard.rs`); comment lines are stripped
//! first. The behavioural halves live in `crates/k8x-helm/tests/`
//! (`helm_env_h4.rs`, `helm_runner_h4.rs`, `helm_program_h4.rs`).
//!
//! - H4-5: the relative-`KUBECONFIG` refusal carries `HELM_KUBECONFIG_RELATIVE_HINT`.
//! - H4-6: the mutation path uses the new `run_capped_mutation`; reads keep `run_capped`.
//! - H4-7: every helm spawn sets `CREATE_NO_WINDOW` on Windows.
//! - H4-8: `helm_program` re-checks the cached path through `cached_program`.
//! - H4-10 (G1-A1): every helm child env is `scrub_env` THEN `pin_default_kubeconfig`
//!   with `default_kubeconfig_path()`, before `kubeconfig_is_absolute`.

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

/// Top-level items (column-0 `fn` / `pub fn` / `async fn` / attribute starts a
/// new chunk). Methods inside an `impl` stay in the preceding chunk.
fn chunks(src: &str) -> Vec<String> {
    const STARTS: [&str; 6] = [
        "fn ",
        "pub fn ",
        "async fn ",
        "pub async fn ",
        "pub(crate) fn ",
        "#[",
    ];
    let mut out: Vec<String> = Vec::new();
    for line in src.lines() {
        if STARTS.iter().any(|s| line.starts_with(s)) || out.is_empty() {
            out.push(String::new());
        }
        if let Some(last) = out.last_mut() {
            last.push_str(line);
            last.push('\n');
        }
    }
    out
}

/// The chunk whose FIRST line contains `needle`.
fn chunk_of(src: &str, needle: &str) -> Option<String> {
    chunks(src)
        .into_iter()
        .find(|c| c.lines().next().is_some_and(|l| l.contains(needle)))
}

// ---- H4-5 ---------------------------------------------------------------------

#[test]
fn h4_5_the_preflight_refuses_a_relative_kubeconfig_with_the_static_hint() {
    let src = source("k8x-app", "helm.rs");
    let pre = chunk_of(&src, "fn helm_preflight(")
        .expect("H4-4 must add `fn helm_preflight(` (the H4-5 hint is returned from it)");
    let check = pre.find("kubeconfig_is_absolute(");
    let hint = pre.find("HELM_KUBECONFIG_RELATIVE_HINT");
    assert!(
        check.is_some(),
        "helm_preflight must check `kubeconfig_is_absolute(`"
    );
    assert!(
        hint.is_some(),
        "helm_preflight must return `HELM_KUBECONFIG_RELATIVE_HINT` for a relative KUBECONFIG (static hint, no new reason)"
    );
    assert!(
        check < hint,
        "the hint belongs to the failure branch AFTER the check"
    );
}

// ---- H4-6 ---------------------------------------------------------------------

#[test]
fn h4_6_the_mutation_path_uses_run_capped_mutation_and_reads_keep_run_capped() {
    let src = source("k8x-app", "helm.rs");
    assert!(
        src.contains("run_capped_mutation("),
        "helm.rs must call `run_capped_mutation(` for mutations (a finished mutation with an abandoned reader is not a failure)"
    );
    assert!(
        src.contains("run_capped("),
        "reads must keep calling `run_capped(` (G1-A3: read callers unchanged)"
    );
}

// ---- H4-7 ---------------------------------------------------------------------

#[test]
fn h4_7_every_helm_spawn_sets_create_no_window_on_windows() {
    let src = source("k8x-helm", "runner.rs");
    let spawns = src.matches("Command::new(").count();
    assert!(spawns >= 1, "runner.rs must still build its Command");
    let flags = src.matches("creation_flags(").count();
    assert!(
        flags >= spawns,
        "each `Command::new(` ({spawns}) needs a `creation_flags(` call ({flags}) so no console window flashes on Windows"
    );
    assert!(
        src.contains("0x0800_0000") || src.contains("0x08000000") || src.contains("CREATE_NO_WINDOW"),
        "the flag must be CREATE_NO_WINDOW (0x0800_0000)"
    );
    assert!(
        src.contains("std::os::windows::process::CommandExt"),
        "use std's `CommandExt` (no new dependency, no unsafe)"
    );
    // The call must be Windows-only: the line before every `creation_flags(` is a cfg attribute.
    let lines: Vec<&str> = src.lines().collect();
    for (i, l) in lines.iter().enumerate() {
        if l.contains("creation_flags(") {
            let prev = lines.get(i.wrapping_sub(1)).copied().unwrap_or_default();
            assert!(
                prev.contains("cfg(windows)") || prev.contains("cfg(target_os = \"windows\")"),
                "`creation_flags(` must sit behind `#[cfg(windows)]` (line {}: previous line is `{prev}`)",
                i + 1
            );
        }
    }
}

// ---- H4-8 ---------------------------------------------------------------------

#[test]
fn h4_8_helm_program_rechecks_the_cached_path() {
    let src = source("k8x-app", "helm.rs");
    let hp = chunk_of(&src, "fn helm_program(").expect("helm.rs must define `fn helm_program(`");
    assert!(
        hp.contains("cached_program("),
        "helm_program must validate a cache hit through `k8x_helm::cached_program(` (a replaced or removed binary must be re-located)"
    );
}

// ---- H4-10 / G1-A1 ------------------------------------------------------------

#[test]
fn h4_10_every_helm_child_env_pins_the_default_kubeconfig_after_scrubbing() {
    let src = source("k8x-app", "helm.rs");
    let scrubbing: Vec<String> = chunks(&src)
        .into_iter()
        .filter(|c| c.contains("scrub_env("))
        .collect();
    assert!(
        !scrubbing.is_empty(),
        "helm.rs must still build the child env with `scrub_env(`"
    );
    for c in &scrubbing {
        let first = c.lines().next().unwrap_or_default();
        let scrub = c.find("scrub_env(");
        let pin = c.find("pin_default_kubeconfig(");
        assert!(
            pin.is_some(),
            "`{first}` builds a helm env with scrub_env but never calls `pin_default_kubeconfig(` (G1-A1: reads AND mutations)"
        );
        assert!(
            scrub < pin,
            "`{first}`: the pin goes AFTER `scrub_env(` (it is not part of it)"
        );
        if let Some(check) = c.find("kubeconfig_is_absolute(") {
            assert!(
                pin < Some(check),
                "`{first}`: `pin_default_kubeconfig(` must run BEFORE `kubeconfig_is_absolute(`"
            );
        }
    }
}

#[test]
fn h4_10_the_default_comes_from_the_same_resolution_k8x_uses() {
    let src = source("k8x-app", "helm.rs");
    assert!(
        src.contains("default_kubeconfig_path("),
        "helm.rs must pass `k8x_kube::kubeconfig::overlay::default_kubeconfig_path()` (precedent terminal.rs) to the pin"
    );
}

#[test]
fn h4_10_the_helper_is_a_separate_unconditional_function_not_part_of_scrub_env() {
    let env = source("k8x-helm", "env.rs");
    assert!(
        env.contains("pub fn pin_default_kubeconfig("),
        "k8x-helm/src/env.rs must define `pub fn pin_default_kubeconfig(` (G1-A1)"
    );
    let scrub = chunk_of(&env, "pub fn scrub_env(").expect("scrub_env must exist");
    assert!(
        !scrub.contains("pin_default_kubeconfig") && !scrub.contains("default_kubeconfig_path"),
        "scrub_env must stay pure (helm_env.rs pins stay valid); the pin is applied after it"
    );
    let pin = chunk_of(&env, "pub fn pin_default_kubeconfig(").unwrap_or_default();
    assert!(
        !pin.contains("cfg(windows)") && !pin.contains("cfg!(windows)"),
        "unconditional (not Windows-only) so CI exercises it"
    );
}
