//! CS-10a security-review ruling tests (spec-owner authorised additions).
//!
//! M2: kubeconfig load errors never echo file content (MUST 9).
//! L6: the default Windows shell is an absolute path (no PATH search).

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use k8x_term::kubeconfig_load::{
    KubeconfigLoadError, MESSAGE_PREFIX, MESSAGE_SUFFIX, REASONS, load_kubeconfig_file,
};
use k8x_term::shell::windows_powershell_path;

const SECRETS: [&str; 2] = ["s3cr3t-tok", "S3CR3TKEY"];

fn scratch_file(tag: &str, content: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("k8x-term-kcload-{tag}-{}-{nanos}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("scratch dir");
    let path = dir.join("config");
    std::fs::write(&path, content).expect("write fixture");
    path
}

fn assert_static(err: &KubeconfigLoadError) {
    let reason = err
        .message
        .strip_prefix(MESSAGE_PREFIX)
        .and_then(|rest| rest.strip_suffix(MESSAGE_SUFFIX))
        .expect("message has the fixed shape");
    assert!(
        REASONS.contains(&reason),
        "reason outside the static set: {reason}"
    );
}

fn assert_no_secret(err: &KubeconfigLoadError) {
    for secret in SECRETS {
        assert!(!err.message.contains(secret), "message leaks {secret}");
        assert!(!err.path.contains(secret), "path leaks {secret}");
    }
}

#[test]
fn invalid_yaml_next_to_secrets_is_not_echoed() {
    let path = scratch_file(
        "bad",
        "apiVersion: v1\nkind: Config\nusers:\n- name: u\n  user:\n    token: s3cr3t-tok\n    client-key-data: S3CR3TKEY\n   bad-indent: [unclosed\n",
    );
    let err = load_kubeconfig_file(&path).expect_err("invalid YAML must fail");
    assert_no_secret(&err);
    assert_static(&err);
    let _ = std::fs::remove_dir_all(path.parent().unwrap_or(Path::new(".")));
}

#[test]
fn unreadable_file_reports_static_reason() {
    let path = std::env::temp_dir()
        .join("k8x-term-kcload-missing-dir-xyz")
        .join("config");
    let err = load_kubeconfig_file(&path).expect_err("missing file must fail");
    assert_no_secret(&err);
    assert_static(&err);
}

#[test]
fn wrong_kind_next_to_secrets_is_not_echoed() {
    let path = scratch_file(
        "kind",
        "apiVersion: v1\nkind: NotAConfig\nusers:\n- name: u\n  user:\n    token: s3cr3t-tok\n    client-key-data: S3CR3TKEY\n",
    );
    if let Err(err) = load_kubeconfig_file(&path) {
        assert_no_secret(&err);
        assert_static(&err);
    }
    let _ = std::fs::remove_dir_all(path.parent().unwrap_or(Path::new(".")));
}

#[test]
fn powershell_path_is_absolute_under_system_root() {
    let root = if cfg!(windows) { r"C:\Windows" } else { "/winroot" };
    let path = windows_powershell_path(Some(OsStr::new(root))).expect("absolute root accepted");
    assert!(path.is_absolute(), "{path:?}");
    assert!(path.starts_with(root));
    assert!(path.ends_with(Path::new("WindowsPowerShell").join("v1.0").join("powershell.exe")));
}

#[test]
fn powershell_path_fails_closed_without_usable_system_root() {
    assert!(windows_powershell_path(None).is_err());
    assert!(windows_powershell_path(Some(OsStr::new(""))).is_err());
    assert!(windows_powershell_path(Some(OsStr::new("Windows"))).is_err());
}
