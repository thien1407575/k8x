//! CS-36 slice 36-2: the merged terminal kubeconfig (pure parts; `k8x-app`
//! has no test target, tauri#14580) and the Windows junction / reparse-point
//! containment test (design-review C5, security-review-36-1 condition 3).
//!
//! Fixtures live in a scratch dir under the OS temp dir. Nothing reads the
//! user's `~/.kube`, `~/.aws` or `~/.ssh`; a folder named `.ssh` below is a
//! scratch folder created by the test itself.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_kube::kubeconfig::sources::{
    ExtraSource, MergedKubeconfig, SourceKind, TerminalKubeconfig, load_merged,
};
use k8x_term::kubeconfig_load::{MergedTerminalKubeconfig, load_merged_user_kubeconfig};

#[cfg(windows)]
use k8x_kube::kubeconfig::sources::SourceStatus;

const SEP: char = if cfg!(windows) { ';' } else { ':' };
const TOKEN_MARKER: &str = "TOKMARKER-36-2";

static COUNTER: AtomicU32 = AtomicU32::new(0);

/// A fresh scratch directory (removed on drop, best effort).
struct Scratch(PathBuf);

impl Scratch {
    fn new(tag: &str) -> Self {
        let n = COUNTER.fetch_add(1, Ordering::Relaxed);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("k8x-cs36-2-{tag}-{}-{nanos}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("scratch dir");
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A one-context kubeconfig with a token user; `suffix` keeps names unique.
fn plain(suffix: &str) -> String {
    format!(
        "apiVersion: v1\nkind: Config\nclusters:\n- name: c-{suffix}\n  cluster:\n    server: https://127.0.0.1:6443\n\
         users:\n- name: u-{suffix}\n  user:\n    token: {TOKEN_MARKER}\n\
         contexts:\n- name: ctx-{suffix}\n  context:\n    cluster: c-{suffix}\n    user: u-{suffix}\n"
    )
}

/// A one-context kubeconfig whose user runs a bare program (needs trust).
fn exec(suffix: &str) -> String {
    format!(
        "apiVersion: v1\nkind: Config\nclusters:\n- name: c-{suffix}\n  cluster:\n    server: https://127.0.0.1:6443\n\
         users:\n- name: u-{suffix}\n  user:\n    exec:\n      apiVersion: client.authentication.k8s.io/v1beta1\n      command: aws\n      args: [eks]\n\
         contexts:\n- name: ctx-{suffix}\n  context:\n    cluster: c-{suffix}\n    user: u-{suffix}\n"
    )
}

fn write(dir: &Path, name: &str, text: &str) -> PathBuf {
    let path = dir.join(name);
    std::fs::write(&path, text).expect("write fixture");
    path
}

fn file_source(path: &Path) -> ExtraSource {
    ExtraSource {
        kind: SourceKind::File,
        path: path.to_path_buf(),
    }
}

fn merged_of(files: &[&Path]) -> MergedKubeconfig {
    let extra: Vec<ExtraSource> = files.iter().map(|p| file_source(p)).collect();
    load_merged(&[], &extra)
}

fn terminal_value(t: &TerminalKubeconfig) -> Option<String> {
    t.value.as_ref().map(|v| v.to_string_lossy().into_owned())
}

#[test]
fn cs36_2_terminal_gets_the_connectable_kubeconfig_and_the_extra_file() {
    let dir = Scratch::new("plain");
    let file = write(dir.path(), "a.yaml", &plain("a"));
    let merged = merged_of(&[&file]);
    let out: MergedTerminalKubeconfig =
        load_merged_user_kubeconfig(&merged, "ctx-a", None, None, SEP).expect("plain file is connectable");
    assert_eq!(out.kubeconfig.contexts.len(), 1, "exactly the pinned context");
    assert_eq!(out.kubeconfig.current_context.as_deref(), Some("ctx-a"));
    let value = terminal_value(&out.terminal).expect("the extra file is in the terminal list");
    assert!(
        value.contains("a.yaml"),
        "the extra file reaches the terminal KUBECONFIG: {value}"
    );
    assert_eq!(out.terminal.dropped_extra, 0);
}

#[test]
fn cs36_2_an_untrusted_exec_file_is_refused_with_static_text() {
    let dir = Scratch::new("exec");
    let file = write(dir.path(), "e.yaml", &exec("e"));
    let merged = merged_of(&[&file]);
    let err = load_merged_user_kubeconfig(&merged, "ctx-e", None, None, SEP).expect_err("needs trust");
    assert!(
        err.message.to_lowercase().contains("trust"),
        "the refusal says why: {}",
        err.message
    );
    let shown = format!("{err:?} {}", err.message);
    for secret in [TOKEN_MARKER, "e.yaml"] {
        assert!(!shown.contains(secret), "static text only, found `{secret}`");
    }
}

#[test]
fn cs36_2_a_file_with_an_unreferenced_exec_user_stays_out_of_the_terminal_list() {
    let dir = Scratch::new("unref");
    // plain context + an unreferenced exec user in the same file
    let text = format!(
        "apiVersion: v1\nkind: Config\nclusters:\n- name: c-u\n  cluster:\n    server: https://127.0.0.1:6443\n\
         users:\n- name: u-u\n  user:\n    token: {TOKEN_MARKER}\n- name: ux-u\n  user:\n    exec:\n      apiVersion: client.authentication.k8s.io/v1beta1\n      command: aws\n\
         contexts:\n- name: ctx-u\n  context:\n    cluster: c-u\n    user: u-u\n"
    );
    let file = write(dir.path(), "u.yaml", &text);
    let merged = merged_of(&[&file]);
    // the plain context itself still connects (per-context trust) ...
    let out = load_merged_user_kubeconfig(&merged, "ctx-u", None, None, SEP).expect("plain context connects");
    // ... but kubectl --user=ux-u in a terminal could run the program: the whole
    // file is kept out of the terminal list until it is trusted.
    assert!(
        terminal_value(&out.terminal).is_none_or(|v| !v.contains("u.yaml")),
        "an untrusted file with an unreferenced exec user must not reach the terminal"
    );
}

#[test]
fn cs36_2_unknown_context_is_refused_without_naming_anything() {
    let dir = Scratch::new("unknown");
    let file = write(dir.path(), "a.yaml", &plain("a"));
    let merged = merged_of(&[&file]);
    let err = load_merged_user_kubeconfig(&merged, "no-such-context", None, None, SEP).expect_err("unknown");
    assert!(!err.message.contains("no-such-context"));
    assert!(!err.message.contains("a.yaml"));
}

#[test]
fn cs36_2_a_list_separator_in_the_default_path_fails_closed() {
    let dir = Scratch::new("sep");
    let file = write(dir.path(), "a.yaml", &plain("a"));
    let merged = merged_of(&[&file]);
    let odd = PathBuf::from(format!("base{SEP}config"));
    let err = load_merged_user_kubeconfig(&merged, "ctx-a", None, Some(&odd), SEP).expect_err("separator");
    assert!(!err.message.is_empty());
    assert!(
        !err.message.contains("base"),
        "the path is not echoed: {}",
        err.message
    );
}

#[test]
fn cs36_2_debug_of_the_merged_terminal_kubeconfig_prints_no_credentials() {
    let dir = Scratch::new("debug");
    let file = write(dir.path(), "a.yaml", &plain("a"));
    let merged = merged_of(&[&file]);
    let out = load_merged_user_kubeconfig(&merged, "ctx-a", None, None, SEP).expect("connectable");
    let shown = format!("{out:?}");
    assert!(
        !shown.contains(TOKEN_MARKER),
        "Debug must not print credentials: {shown}"
    );
    assert!(!shown.contains("a.yaml"), "Debug must not print paths: {shown}");
}

// ---------------------------------------------------------------------------
// C5: Windows junction / reparse-point containment (design-review C5)
// ---------------------------------------------------------------------------

/// `mklink /J link target`. A failure PANICS: the test must fail, never skip.
#[cfg(windows)]
fn make_junction(link: &Path, target: &Path) {
    let out = std::process::Command::new("cmd")
        .arg("/C")
        .arg("mklink")
        .arg("/J")
        .arg(link)
        .arg(target)
        .output()
        .expect("cmd.exe starts");
    assert!(
        out.status.success(),
        "mklink /J failed (the C5 test must run, not skip): {}",
        String::from_utf8_lossy(&out.stdout)
    );
}

/// A junction INSIDE a folder source is never followed: the folder child that
/// is a reparse point is reported `NotRegularFile` or skipped, and the kubeconfig
/// behind it contributes no context.
#[cfg(windows)]
#[test]
fn cs36_2_c5_junction_child_of_a_folder_source_is_not_followed() {
    let dir = Scratch::new("junc-child");
    let folder = dir.path().join("folder");
    let target = dir.path().join("target");
    std::fs::create_dir_all(&folder).expect("folder");
    std::fs::create_dir_all(&target).expect("target");
    write(&folder, "ok.yaml", &plain("ok"));
    write(&target, "behind.yaml", &plain("behind"));
    make_junction(&folder.join("link"), &target);

    let merged = load_merged(
        &[],
        &[ExtraSource {
            kind: SourceKind::Folder,
            path: folder.clone(),
        }],
    );
    let names: Vec<&str> = merged.contexts.iter().map(|c| c.name.as_str()).collect();
    assert!(
        names.contains(&"ctx-ok"),
        "the regular child still loads: {names:?}"
    );
    assert!(
        !names.contains(&"ctx-behind"),
        "a context behind a junction must never load: {names:?}"
    );
    for report in &merged.sources {
        for file in report.files.iter().filter(|f| f.path.ends_with("link")) {
            assert_eq!(
                file.status,
                SourceStatus::NotRegularFile,
                "a reparse-point child is listed as NotRegularFile"
            );
        }
    }
}

/// A file source whose PATH is lexically clean but passes through a junction
/// into a deny-listed folder (`.ssh`) is refused after canonicalization.
#[cfg(windows)]
#[test]
fn cs36_2_c5_file_source_through_a_junction_into_a_denied_folder_is_not_allowed() {
    let dir = Scratch::new("junc-deny");
    let denied = dir.path().join(".ssh");
    std::fs::create_dir_all(&denied).expect(".ssh scratch folder");
    write(&denied, "config", &plain("deny"));
    let link = dir.path().join("safe");
    make_junction(&link, &denied);

    let via_junction = link.join("config");
    let merged = load_merged(&[], &[file_source(&via_junction)]);
    assert!(
        merged.contexts.iter().all(|c| c.name != "ctx-deny"),
        "nothing may be read through a junction into a denied folder"
    );
    let status = merged.sources.first().map(|s| s.status);
    assert_eq!(
        status,
        Some(SourceStatus::NotAllowed),
        "canonical path is deny-listed"
    );
}
