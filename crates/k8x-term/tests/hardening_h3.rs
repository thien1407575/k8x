//! CS-H3 slice H3-1 acceptance (RED) — CS-30 G2 findings 1-7 in `k8x-term`
//! (Zone B). Planner-owned — READ-ONLY. See
//! `openspec/changes/cs-h3-findings/{design,tasks}.md`.
//!
//! Behavioural tests drive the public API (`build_injection`, `ScriptStore`)
//! and assert on the written script text (no real shell needed, same style as
//! `integration_scripts.rs`). Two findings have no observable behaviour and are
//! pinned by a source lint, each named `*_source_lint`:
//! - H3-1 (nonce compare), H3-6 (owner check; needs a foreign-owned directory,
//!   i.e. root, to observe, and the cfg(unix) body only runs on CI Linux).

use std::ffi::{OsStr, OsString};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_term::integration::dir::{ScriptDir, ScriptStore};
use k8x_term::integration::{Injection, IntegrationError, ShellKind, build_injection};

const NONCE: &str = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

static COUNTER: AtomicU32 = AtomicU32::new(0);

struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        Scratch(std::env::temp_dir().join(format!("k8x-h3-{}-{nanos}-{n}", std::process::id())))
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Fix {
    _scratch: Scratch,
    _store: ScriptStore,
    inj: Injection,
    /// (file name, content) of every written file.
    texts: Vec<(String, String)>,
}

fn os(items: &[&str]) -> Vec<OsString> {
    items.iter().map(OsString::from).collect()
}

fn lossy(s: &OsStr) -> String {
    s.to_string_lossy().into_owned()
}

/// `base_name` lets a test put an unusual character into the base directory
/// (and therefore into every written script path).
fn try_fix_in(
    kind: ShellKind,
    user_args: &[&str],
    zdot: Option<&str>,
    base_name: &str,
) -> Result<Fix, IntegrationError> {
    let scratch = Scratch::new();
    let store = ScriptStore::open(&scratch.0.join(base_name)).expect("script store opens");
    let dir: ScriptDir = store.create_dir("t-1").expect("session dir");
    let inj = build_injection(kind, &os(user_args), zdot.map(OsStr::new), &dir, NONCE)?;
    let texts = inj
        .files
        .iter()
        .map(|p| {
            (
                p.file_name().map(lossy).unwrap_or_default(),
                std::fs::read_to_string(p).expect("script file readable"),
            )
        })
        .collect();
    Ok(Fix {
        _scratch: scratch,
        _store: store,
        inj,
        texts,
    })
}

fn try_fix(kind: ShellKind, user_args: &[&str], zdot: Option<&str>) -> Result<Fix, IntegrationError> {
    try_fix_in(kind, user_args, zdot, "base")
}

fn text_of<'a>(f: &'a Fix, name: &str) -> &'a str {
    f.texts
        .iter()
        .find(|(n, _)| n == name)
        .map(|(_, t)| t.as_str())
        .unwrap_or_else(|| {
            panic!(
                "{name} was not written; got {:?}",
                f.texts.iter().map(|(n, _)| n).collect::<Vec<_>>()
            )
        })
}

fn line_index(text: &str, pred: impl Fn(&str) -> bool) -> Option<usize> {
    text.lines().position(pred)
}

fn is_source_line(line: &str, needle: &str) -> bool {
    let t = line.trim_start();
    (t.starts_with(". ") || t.starts_with("source ")) && t.contains(needle)
}

// ---- H3-1 (LOW) osc.rs:250 — nonce compare is not constant-time ---------------------------------

#[test]
fn nonce_compare_is_not_a_short_circuit_slice_eq_source_lint() {
    // Behaviour is unchanged (existing `osc_detector.rs` tests stay green); the
    // fix is a XOR-fold compare, so the direct slice comparison must be gone.
    let src = include_str!("../src/osc.rs");
    assert!(
        !src.contains("candidate != nonce.as_bytes()") && !src.contains("candidate == nonce.as_bytes()"),
        "osc.rs must compare the nonce with a constant-time helper, not slice `==`/`!=`"
    );
}

// ---- H3-2 (LOW) integration/mod.rs:135 — pwsh pointer quoting ---------------------------------

#[test]
fn pwsh_pointer_doubles_every_unicode_single_quote() {
    // PowerShell treats U+2018..U+201B like `'` inside a single-quoted string.
    for c in ['\u{2018}', '\u{2019}', '\u{201A}', '\u{201B}'] {
        let f = try_fix_in(ShellKind::PowerShell, &[], None, &format!("k8x{c}base")).unwrap_or_else(|e| {
            panic!(
                "U+{:04X}: injection must build (or fail closed), got {e:?}",
                c as u32
            )
        });
        let pointer = lossy(f.inj.args.last().expect("pointer argument"));
        assert_eq!(
            pointer.matches(c).count(),
            2,
            "U+{:04X} in the script path must be doubled in the quoted pointer: {pointer}",
            c as u32
        );
    }
}

// ---- H3-3 (NIT) integration/mod.rs:238 — fish clustered flags ---------------------------------

#[test]
fn fish_clustered_command_flags_disable_integration() {
    for args in [&["-ic", "x"][..], &["-iC", "x"][..], &["-fc", "x"][..]] {
        match try_fix(ShellKind::Fish, args, None) {
            Err(e) => assert_eq!(e, IntegrationError::UserArgsConflict, "{args:?}"),
            Ok(_) => panic!("fish {args:?} must not be integrated"),
        }
    }
    // Existing behaviour kept: a plain interactive flag is accepted.
    assert!(try_fix(ShellKind::Fish, &["-i"], None).is_ok());
}

// ---- H3-4 (NIT) integration/mod.rs:206/242 — bare operand = script file ------------------------

#[test]
fn bash_and_zsh_bare_operands_disable_integration() {
    for (kind, args) in [
        (ShellKind::Bash, &["run.sh"][..]),
        (ShellKind::Zsh, &["run.zsh"][..]),
    ] {
        match try_fix(kind, args, None) {
            Err(e) => assert_eq!(e, IntegrationError::UserArgsConflict, "{kind:?} {args:?}"),
            Ok(_) => panic!("{kind:?} {args:?}: a script operand runs non-interactively, no marks"),
        }
    }
    // Existing behaviour kept.
    assert!(try_fix(ShellKind::Zsh, &["-i"], None).is_ok());
    assert!(try_fix(ShellKind::Bash, &[], None).is_ok());
}

// ---- H3-5 (NIT) integration/mod.rs — delete the nonce file BEFORE chaining user rc --------------

#[test]
fn bash_and_zsh_delete_the_nonce_file_before_chaining_the_users_rc() {
    for (kind, file, chain_needle) in [
        (ShellKind::Bash, "integration.sh", ".bashrc"),
        (ShellKind::Zsh, ".zshrc", ".zshrc"),
    ] {
        let f = try_fix(kind, &[], None).expect("injection builds");
        let t = text_of(&f, file);
        let nonce_at = line_index(t, |l| l.contains(NONCE)).expect("nonce line");
        let rm_at = line_index(t, |l| l.contains("rm -f")).expect("self-delete line");
        let chain_at = line_index(t, |l| is_source_line(l, chain_needle)).expect("user rc chain line");
        assert!(
            nonce_at < rm_at,
            "{kind:?}: the nonce must be read before the file is deleted"
        );
        assert!(
            rm_at < chain_at,
            "{kind:?}: the file must delete itself before the user's rc runs (rm line {rm_at}, chain line {chain_at})"
        );
    }
}

// ---- H3-6 (NIT) integration/dir.rs:153 — owner check on the script base directory ---------------

#[test]
fn script_store_checks_the_owner_of_the_base_directory_source_lint() {
    // The base-dir mode check exists; the owner check must sit next to it. A
    // foreign-owned 0700 directory cannot be made without root, so only the
    // presence of the `MetadataExt::uid()` comparison is pinned here.
    let src = include_str!("../src/integration/dir.rs");
    assert!(
        src.contains(".uid()"),
        "ScriptStore::open must compare the owner uid of the base directory (defence in depth)"
    );
}

// ---- H3-7 (NIT) zsh login shells — user's .zprofile is skipped ---------------------------------

#[test]
fn zsh_chains_the_users_zprofile_and_never_leaves_it_in_the_private_dir() {
    let f = try_fix(ShellKind::Zsh, &[], None).expect("zsh");
    let zp = text_of(&f, ".zprofile");
    assert!(
        line_index(zp, |l| is_source_line(l, ".zprofile")).is_some(),
        "our .zprofile must source the user's .zprofile"
    );
    assert!(
        zp.contains("rm -f"),
        "our .zprofile must delete itself like the other files"
    );
    assert!(!zp.contains(NONCE), "only .zshrc carries the nonce");
    assert!(
        !zp.contains("unset ZDOTDIR") && !zp.lines().any(|l| l.trim_start().starts_with("ZDOTDIR=")),
        ".zprofile must leave ZDOTDIR pointing at the private dir (.zshrc restores it)"
    );
    // The main script is still .zshrc (the only file referenced as the nonce carrier).
    assert_eq!(
        f.inj.script_path.file_name().map(lossy).as_deref(),
        Some(".zshrc")
    );

    // A custom user ZDOTDIR is read through the same carrier variable.
    let f = try_fix(ShellKind::Zsh, &[], Some("/home/u/zdot")).expect("zsh");
    assert!(
        text_of(&f, ".zprofile").contains("K8X_ZSH_USER_ZDOTDIR"),
        ".zprofile must locate the user's file through the existing carrier variable"
    );
}
