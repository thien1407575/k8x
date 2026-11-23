//! CS-H6 acceptance — the PowerShell integration script must not hook
//! PSReadLine history insertion. PSReadLine replays the whole history file
//! through `AddToHistoryHandler` when it loads, so that hook emitted one
//! 633;E + 133;C mark pair per old history entry on every terminal open
//! (thousands of phantom detections; the user's typing appeared to hang, and
//! old command lines were pushed through the detector). The preexec marks must
//! come from a `PSConsoleHostReadLine` wrapper, which returns once per
//! accepted line. Planner-owned — READ-ONLY.
//!
//! Text pins on the generated script (no real shell needed); the real-shell
//! check was done by hand on Windows PowerShell 5.1 (see the change's tasks.md).

use std::ffi::OsString;
use std::path::PathBuf;

use k8x_term::integration::dir::ScriptStore;
use k8x_term::integration::{ShellKind, build_injection};

const NONCE: &str = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The generated PowerShell script text, with the nonce substituted.
fn pwsh_script() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let scratch = Scratch(std::env::temp_dir().join(format!("k8x-h6-{}-{nanos}", std::process::id())));
    let store = ScriptStore::open(&scratch.0.join("base")).expect("script store opens");
    let dir = store.create_dir("t-1").expect("session dir");
    let inj = build_injection(ShellKind::PowerShell, &Vec::<OsString>::new(), None, &dir, NONCE)
        .expect("injection builds");
    let mut text = String::new();
    for p in &inj.files {
        text.push_str(&std::fs::read_to_string(p).expect("script file readable"));
    }
    text
}

/// Script lines with `#` comments dropped (comments may name the old hook).
fn code_lines(text: &str) -> Vec<&str> {
    text.lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .collect()
}

#[test]
fn powershell_script_never_hooks_history_insertion() {
    let text = pwsh_script();
    for line in code_lines(&text) {
        let lower = line.to_ascii_lowercase();
        assert!(
            !lower.contains("addtohistoryhandler"),
            "history hook present: {line}"
        );
        assert!(
            !lower.contains("set-psreadlineoption"),
            "PSReadLine options must not be changed: {line}"
        );
    }
}

#[test]
fn preexec_marks_come_from_a_psconsolehostreadline_wrapper() {
    let text = pwsh_script();
    let code = code_lines(&text).join("\n");
    let wrapper = code
        .find("function global:PSConsoleHostReadLine")
        .expect("PSConsoleHostReadLine is wrapped in global scope");
    let e_mark = code.find("']633;E;'").expect("633;E mark emitted");
    let c_mark = code.find("']133;C;n='").expect("133;C mark emitted");
    assert!(
        e_mark > wrapper && c_mark > wrapper,
        "E/C marks must be emitted inside the wrapper"
    );
    assert_eq!(code.matches("']633;E;'").count(), 1, "exactly one 633;E emitter");
    assert_eq!(
        code.matches("']133;C;n='").count(),
        1,
        "exactly one 133;C emitter"
    );
}

#[test]
fn wrapper_chains_the_original_and_returns_the_line() {
    let text = pwsh_script();
    let code = code_lines(&text).join("\n");
    assert!(
        code.contains("$__k8x_orig_readline = $function:PSConsoleHostReadLine"),
        "the original PSConsoleHostReadLine is captured"
    );
    let wrapper = code
        .find("function global:PSConsoleHostReadLine")
        .expect("wrapper");
    let body = &code[wrapper..];
    assert!(
        body.contains("& $__k8x_orig_readline"),
        "the wrapper calls the original"
    );
    assert!(
        body.contains("return $__k8x_line"),
        "the wrapper returns the accepted line unchanged"
    );
}

#[test]
fn wrapper_is_guarded_and_skips_blank_lines() {
    let text = pwsh_script();
    let code = code_lines(&text).join("\n");
    let guard = code
        .find("if (Test-Path -LiteralPath 'Function:\\PSConsoleHostReadLine')")
        .expect("wrapper only installed when PSConsoleHostReadLine exists");
    let wrapper = code
        .find("function global:PSConsoleHostReadLine")
        .expect("wrapper");
    assert!(guard < wrapper, "guard precedes the wrapper");
    assert!(
        code.contains(".Trim().Length -gt 0"),
        "blank / whitespace-only lines emit no marks"
    );
}

#[test]
fn the_nonce_is_substituted_into_the_preexec_marks() {
    let text = pwsh_script();
    assert!(!text.contains("__K8X_NONCE__"), "placeholder left in the script");
    assert!(
        text.contains(&format!("$__k8x_nonce = '{NONCE}'")),
        "nonce assigned once"
    );
}
