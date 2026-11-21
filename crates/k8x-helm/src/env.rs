//! Environment scrub (design §1.2, design-review A5).

use std::ffi::OsString;
use std::path::PathBuf;

/// Exact names (ASCII upper-cased) that pass through unchanged.
const EXACT: &[&str] = &[
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "TEMP",
    "TMP",
    "TMPDIR",
    "LANG",
    "KUBECONFIG",
    "COMSPEC",
    "PATHEXT",
    "WINDIR",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMDATA",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
];

/// Name prefixes (upper-case) whose whole family passes through.
const FAMILIES: &[&str] = &["LC_", "AWS_", "AZURE_", "GOOGLE_", "CLOUDSDK_", "GCP_"];

fn allowed(upper: &str) -> bool {
    if upper.starts_with("HELM_") || (upper.starts_with("KUBE") && upper != "KUBECONFIG") {
        return false;
    }
    EXACT.contains(&upper) || FAMILIES.iter().any(|p| upper.starts_with(p))
}

/// `PATH` rebuilt from its absolute entries only (order kept); `None` when
/// none is left or the entries cannot be re-joined.
fn absolute_path(value: &OsString) -> Option<OsString> {
    let kept: Vec<PathBuf> = std::env::split_paths(value).filter(|p| p.is_absolute()).collect();
    if kept.is_empty() {
        return None;
    }
    std::env::join_paths(kept).ok()
}

/// Start from nothing; copy ONLY the allowlist from `inherited`; then pin
/// `HELM_NO_PLUGINS=1`.
///
/// Allowlist (names matched ASCII case-insensitively; on Windows the inherited
/// name is `Path`): `PATH` (rebuilt from ABSOLUTE entries only), `HOME`,
/// `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `SystemRoot`, `SYSTEMDRIVE`,
/// `TEMP`, `TMP`, `TMPDIR`, `LANG`, `LC_*`, `KUBECONFIG`, `ComSpec`, `PATHEXT`,
/// `windir`, `ProgramFiles`, `ProgramFiles(x86)`, `ProgramData`,
/// `SSL_CERT_FILE`, `SSL_CERT_DIR`, `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY`
/// (+ lowercase), and the families `AWS_*`, `AZURE_*`, `GOOGLE_*`, `CLOUDSDK_*`,
/// `GCP_*`. EVERY `HELM_*` is dropped (an inherited `HELM_NO_PLUGINS=0` becomes
/// `1`, exactly one entry) and every other `KUBE*` (`KUBECONFIG` itself passes:
/// helm must read the same files as the window — design §1.7). Unlisted
/// variables are dropped. Output order is not pinned.
#[must_use]
pub fn scrub_env(inherited: impl IntoIterator<Item = (OsString, OsString)>) -> Vec<(OsString, OsString)> {
    let mut out: Vec<(OsString, OsString)> = Vec::new();
    let mut path_seen = false;
    for (name, value) in inherited {
        // Non-UTF-8 names are never on the allowlist.
        let Some(upper) = name.to_str().map(str::to_ascii_uppercase) else {
            continue;
        };
        if upper == "PATH" {
            if path_seen {
                continue;
            }
            path_seen = true;
            if let Some(path) = absolute_path(&value) {
                out.push((OsString::from("PATH"), path));
            }
            continue;
        }
        if allowed(&upper) {
            out.push((name, value));
        }
    }
    out.push((OsString::from("HELM_NO_PLUGINS"), OsString::from("1")));
    out
}
