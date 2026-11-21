//! CS-H3 slice H3-1 — G1 security-design-review conditions C1/C2/C3
//! (`openspec/changes/cs-h3-findings/design-review.md`,
//! APPROVED-WITH-CONDITIONS). These tests are the implementer's acceptance
//! of the review conditions; `hardening_h3.rs` stays READ-ONLY.
//!
//! - C1: rc-suppressing flags are conflicts (integration off): bash
//!   `--norc`, `--posix`, bare `-`; zsh `-f`, `--no-rcs`, bare `-` and `-f`
//!   inside a single-dash cluster.
//! - C2: `ct_eq` is called inside `parse_payload` and no other `==`/`!=` on
//!   the nonce exists in `crates/k8x-term/src`; the accumulator goes through
//!   `std::hint::black_box`. H3-6 compares uids in code (not a comment),
//!   reusing the same `md`. Stricter source lints.
//! - C3: our `.zprofile` deletes itself BEFORE chaining the user's
//!   `.zprofile`.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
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
        Scratch(std::env::temp_dir().join(format!("k8x-h3g1-{}-{nanos}-{n}", std::process::id())))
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

fn try_fix(kind: ShellKind, user_args: &[&str], zdot: Option<&str>) -> Result<Fix, IntegrationError> {
    let scratch = Scratch::new();
    let store = ScriptStore::open(&scratch.0.join("base")).expect("script store opens");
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

// ---- C1 — rc-suppressing flags are conflicts (integration off) ----------------------------------

#[test]
fn bash_rc_suppressing_flags_disable_integration() {
    for args in [&["--norc"][..], &["--posix"][..], &["-"][..]] {
        match try_fix(ShellKind::Bash, args, None) {
            Err(e) => assert_eq!(e, IntegrationError::UserArgsConflict, "bash {args:?}"),
            Ok(_) => panic!("bash {args:?} suppresses rc files: integration must be off"),
        }
    }
    // Existing behaviour kept: a plain interactive flag is accepted.
    assert!(try_fix(ShellKind::Bash, &["-i"], None).is_ok());
}

#[test]
fn zsh_rc_suppressing_flags_disable_integration() {
    // `-f` alone, `--no-rcs`, bare `-`, and `-f` inside a single-dash cluster.
    for args in [
        &["-f"][..],
        &["--no-rcs"][..],
        &["-"][..],
        &["-if"][..],
        &["-fi"][..],
    ] {
        match try_fix(ShellKind::Zsh, args, None) {
            Err(e) => assert_eq!(e, IntegrationError::UserArgsConflict, "zsh {args:?}"),
            Ok(_) => panic!("zsh {args:?} suppresses rc files: integration must be off"),
        }
    }
    // Existing behaviour kept: a plain interactive flag is accepted.
    assert!(try_fix(ShellKind::Zsh, &["-i"], None).is_ok());
}

// ---- C2 — stricter source lints ------------------------------------------------------------------

/// Every `.rs` file under `crates/k8x-term/src` (crate root fixed at compile
/// time, so the lint does not depend on the test runner's working directory).
fn src_files() -> Vec<PathBuf> {
    fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                walk(&p, out);
            } else if p.extension().is_some_and(|e| e == "rs") {
                out.push(p);
            }
        }
    }
    let mut out = Vec::new();
    walk(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut out);
    assert!(!out.is_empty(), "crates/k8x-term/src must be readable");
    out
}

/// Body of a top-level `fn <name>(…)` (ends at the first column-0 `}`).
fn fn_body<'a>(src: &'a str, name: &str) -> &'a str {
    let needle = format!("fn {name}(");
    let start = src
        .find(&needle)
        .unwrap_or_else(|| panic!("fn {name} not found in source"));
    let rest = &src[start..];
    let end = rest.find("\n}").unwrap_or(rest.len());
    &rest[..end]
}

#[test]
fn nonce_is_only_compared_through_ct_eq_source_lint() {
    let osc = include_str!("../src/osc.rs");
    assert!(
        fn_body(osc, "parse_payload").contains("ct_eq("),
        "parse_payload must compare the nonce through ct_eq"
    );
    // No other `==`/`!=` on the nonce anywhere in crates/k8x-term/src
    // (comments excluded; the XOR-fold inside ct_eq compares the accumulator,
    // never the nonce).
    let mut violations = Vec::new();
    for path in src_files() {
        let text = std::fs::read_to_string(&path).expect("src file readable");
        for (i, line) in text.lines().enumerate() {
            let t = line.trim_start();
            if t.starts_with("//") {
                continue;
            }
            if line.contains("nonce") && (line.contains("==") || line.contains("!=")) {
                violations.push(format!("{}:{}: {line}", path.display(), i + 1));
            }
        }
    }
    assert!(
        violations.is_empty(),
        "nonce compared with ==/!= outside ct_eq: {violations:?}"
    );
}

#[test]
fn ct_eq_is_a_length_checked_xor_fold_through_black_box_source_lint() {
    let osc = include_str!("../src/osc.rs");
    assert!(
        osc.contains("fn ct_eq("),
        "osc.rs must define the constant-time helper ct_eq"
    );
    let body = fn_body(osc, "ct_eq");
    assert!(
        body.contains(".len()"),
        "ct_eq must check the lengths before comparing bytes"
    );
    assert!(
        body.contains('^') && body.contains("|="),
        "ct_eq must OR-fold the XOR of the bytes"
    );
    assert!(
        body.contains("black_box"),
        "the accumulator must go through std::hint::black_box"
    );
}

#[test]
fn script_store_owner_check_compares_uids_in_code_source_lint() {
    let src = include_str!("../src/integration/dir.rs");
    // The comparison must be real code (not a comment) and reuse the same
    // `md` — the base dir's symlink_metadata already taken for the mode check.
    let cmp = src.lines().find(|l| {
        let t = l.trim_start();
        !t.starts_with("//")
            && t.contains("md.uid()")
            && t.matches(".uid()").count() >= 2
            && (t.contains("!=") || t.contains("=="))
    });
    assert!(
        cmp.is_some(),
        "dir.rs must compare the base dir uid with the instance dir uid in code (reusing md)"
    );
}

// ---- C3 — .zprofile self-deletes BEFORE chaining the user's .zprofile ----------------------------

#[test]
fn zprofile_deletes_itself_before_chaining_the_users_zprofile() {
    let f = try_fix(ShellKind::Zsh, &[], None).expect("zsh injection builds");
    assert!(
        f.texts.iter().any(|(n, _)| n == ".zprofile"),
        ".zprofile must be written for zsh; got {:?}",
        f.texts.iter().map(|(n, _)| n).collect::<Vec<_>>()
    );
    // The main script is still .zshrc (the only nonce carrier).
    assert_eq!(
        f.inj.script_path.file_name().map(lossy).as_deref(),
        Some(".zshrc")
    );
    let zp = text_of(&f, ".zprofile");
    let rm_at = line_index(zp, |l| l.contains("rm -f")).expect("self-delete line");
    let chain_at = line_index(zp, |l| is_source_line(l, ".zprofile")).expect("user .zprofile chain line");
    assert!(
        rm_at < chain_at,
        "our .zprofile must delete itself BEFORE the user's .zprofile runs (rm line {rm_at}, chain line {chain_at})"
    );
    // The caveat is documented: a user .zprofile that sets ZDOTDIR turns
    // integration off for that session (fails safe).
    let mod_src = include_str!("../src/integration/mod.rs");
    assert!(
        mod_src.contains("ZDOTDIR") && mod_src.contains("fails safe"),
        "the module comment must document the user-.zprofile-sets-ZDOTDIR caveat (fails safe)"
    );
}
