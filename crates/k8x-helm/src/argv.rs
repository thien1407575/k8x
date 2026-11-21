//! Closed argv template, `helm` lookup, version probe (design §1.2, §1.3a —
//! the frozen per-op table; design-review A6).

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use k8x_core::K8xError;

use crate::{HELM_MUTATE_FLAG_TIMEOUT_SECS, HelmOp, MAX_HISTORY, MAX_RELEASES, ReleaseRef};

/// Longest kube context name accepted (kube context names are free-form).
const MAX_CONTEXT_LEN: usize = 253;
/// Helm's own release-name limit.
const MAX_RELEASE_LEN: usize = 53;
/// RFC 1123 label limit (namespace).
const MAX_NAMESPACE_LEN: usize = 63;

fn invalid(message: &str) -> K8xError {
    K8xError::IpcValidation(message.to_owned())
}

/// One RFC 1123 label: `[a-z0-9]([-a-z0-9]*[a-z0-9])?`, non-empty.
fn is_label(s: &str) -> bool {
    let bytes = s.as_bytes();
    let (Some(first), Some(last)) = (bytes.first(), bytes.last()) else {
        return false;
    };
    let alnum = |b: &u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    alnum(first) && alnum(last) && bytes.iter().all(|b| alnum(b) || *b == b'-')
}

/// Static-text check; never echoes the value.
pub(crate) fn validate_context(context: &str) -> Result<(), K8xError> {
    if context.is_empty()
        || context.chars().count() > MAX_CONTEXT_LEN
        || context.starts_with('-')
        || context.chars().any(char::is_control)
    {
        return Err(invalid("invalid kube context"));
    }
    Ok(())
}

/// Lowercase RFC 1123 label ≤ 63; static text (no preview, unlike
/// `k8x_kube::resources::validate_namespace`).
pub(crate) fn validate_namespace(namespace: &str) -> Result<(), K8xError> {
    if namespace.len() > MAX_NAMESPACE_LEN || !is_label(namespace) {
        return Err(invalid("invalid namespace"));
    }
    Ok(())
}

/// Helm's rule: lowercase RFC 1123 subdomain ≤ 53 (no leading `-`).
pub(crate) fn validate_release_name(name: &str) -> Result<(), K8xError> {
    if name.is_empty() || name.len() > MAX_RELEASE_LEN || !name.split('.').all(is_label) {
        return Err(invalid("invalid release name"));
    }
    Ok(())
}

pub(crate) fn validate_release(release: &ReleaseRef) -> Result<(), K8xError> {
    validate_namespace(&release.namespace)?;
    validate_release_name(&release.name)
}

fn validate_revision(revision: u32) -> Result<(), K8xError> {
    if revision == 0 {
        return Err(invalid("invalid revision"));
    }
    Ok(())
}

fn namespace_flag(release: &ReleaseRef) -> String {
    format!("--namespace={}", release.namespace)
}

/// Build the whole argv (everything after the program name).
///
/// Shape (design §1.3a, supersedes §1.2's ordering): subcommand tokens first,
/// then `--kube-context=<ctx>`, then `--namespace=<ns>` | `--all-namespaces`,
/// then the op's fixed flags (every `=`-joined), then `--`, then positionals
/// (release name, revision). `Version` = `["version", "--template={{.Version}}"]`
/// (no cluster flags). The context is validated (non-empty, ≤ 253 chars, no
/// control chars, no leading `-`) — kube context names are NOT DNS-1123
/// (`arn:aws:eks:…:cluster/x`, `user@ctx` are valid).
///
/// # Errors
/// `IpcValidation` naming `context` / `namespace` / `release` / `revision`
/// (revision 0 is invalid); never echoes the offending value.
pub fn build_argv(op: &HelmOp, context: &str) -> Result<Vec<OsString>, K8xError> {
    let words: Vec<String> = match op {
        HelmOp::Version => vec!["version".to_owned(), "--template={{.Version}}".to_owned()],
        HelmOp::List { namespace } => {
            validate_context(context)?;
            let scope = match namespace {
                Some(n) => {
                    validate_namespace(n)?;
                    format!("--namespace={n}")
                }
                None => "--all-namespaces".to_owned(),
            };
            vec![
                "list".to_owned(),
                format!("--kube-context={context}"),
                scope,
                "--all".to_owned(),
                "--output=json".to_owned(),
                format!("--max={MAX_RELEASES}"),
            ]
        }
        HelmOp::History(r) => {
            validate_context(context)?;
            validate_release(r)?;
            vec![
                "history".to_owned(),
                format!("--kube-context={context}"),
                namespace_flag(r),
                "--output=json".to_owned(),
                format!("--max={MAX_HISTORY}"),
                "--".to_owned(),
                r.name.clone(),
            ]
        }
        HelmOp::GetValues {
            release,
            revision,
            all,
        } => {
            validate_context(context)?;
            validate_release(release)?;
            let mut v = vec![
                "get".to_owned(),
                "values".to_owned(),
                format!("--kube-context={context}"),
                namespace_flag(release),
            ];
            if *all {
                v.push("--all".to_owned());
            }
            if let Some(rev) = revision {
                validate_revision(*rev)?;
                v.push(format!("--revision={rev}"));
            }
            v.extend(["--output=json".to_owned(), "--".to_owned(), release.name.clone()]);
            v
        }
        HelmOp::GetManifest { release, revision } => {
            validate_context(context)?;
            validate_release(release)?;
            let mut v = vec![
                "get".to_owned(),
                "manifest".to_owned(),
                format!("--kube-context={context}"),
                namespace_flag(release),
            ];
            if let Some(rev) = revision {
                validate_revision(*rev)?;
                v.push(format!("--revision={rev}"));
            }
            v.extend(["--".to_owned(), release.name.clone()]);
            v
        }
        HelmOp::Rollback { release, revision } => {
            validate_context(context)?;
            validate_release(release)?;
            validate_revision(*revision)?;
            vec![
                "rollback".to_owned(),
                format!("--kube-context={context}"),
                namespace_flag(release),
                format!("--timeout={HELM_MUTATE_FLAG_TIMEOUT_SECS}s"),
                "--".to_owned(),
                release.name.clone(),
                revision.to_string(),
            ]
        }
        HelmOp::Uninstall(r) => {
            validate_context(context)?;
            validate_release(r)?;
            vec![
                "uninstall".to_owned(),
                format!("--kube-context={context}"),
                namespace_flag(r),
                format!("--timeout={HELM_MUTATE_FLAG_TIMEOUT_SECS}s"),
                "--".to_owned(),
                r.name.clone(),
            ]
        }
    };
    Ok(words.into_iter().map(OsString::from).collect())
}

/// Absolute PATH entries only, `helm.exe` on Windows / `helm` elsewhere (never
/// `.bat` / `.cmd`), never the cwd. `is_file` is asked ONLY about those exact
/// candidate paths.
#[must_use]
pub fn locate_helm(path_var: &OsStr, is_file: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    let exe = if cfg!(windows) { "helm.exe" } else { "helm" };
    std::env::split_paths(path_var)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(exe))
        .find(|candidate| is_file(candidate))
}

/// Major version of `v3.x[.y][+meta]` / `v4.x…` (surrounding whitespace
/// ignored); anything else (v2, v5, empty, garbage) ⇒ `None`.
#[must_use]
pub fn parse_version(stdout: &str) -> Option<u8> {
    let rest = stdout.trim().strip_prefix('v')?;
    let (major, after) = rest.split_once('.')?;
    if !after.bytes().next().is_some_and(|b| b.is_ascii_digit()) {
        return None;
    }
    match major {
        "3" => Some(3),
        "4" => Some(4),
        _ => None,
    }
}
