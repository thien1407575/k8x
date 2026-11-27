//! Loading the user's merged kubeconfig with content-free errors (CS-10a,
//! MUST 9). Moved out of `k8x-app` so the no-echo rule has a regression test.
//!
//! NEVER formats a [`KubeconfigError`]'s `Display`: `KubeconfigError::Parse`
//! wraps a YAML error whose `Display` attaches a snippet of the file around
//! the parse error — that snippet can land on a token / client-key line and
//! would leak credential material into an IPC error. Every arm returns a fixed
//! string from [`REASONS`]; inner values (context names, io/parse errors) are
//! deliberately dropped.

use std::ffi::OsStr;
use std::path::Path;

use k8x_core::K8xError;
use k8x_kube::kubeconfig::sources::{
    MergedKubeconfig, TERMINAL_KUBECONFIG_MAX_BYTES, TerminalKubeconfig, terminal_kubeconfig_value,
};
use kube::config::{Kubeconfig, KubeconfigError};

/// Text before the static reason in [`KubeconfigLoadError::message`].
pub const MESSAGE_PREFIX: &str = "cannot load kubeconfig: ";
/// Text after the static reason in [`KubeconfigLoadError::message`].
pub const MESSAGE_SUFFIX: &str = " — fix the file or unset KUBECONFIG, then retry";

/// Every reason a load failure can report (the complete static set).
pub const REASONS: &[&str] = &[
    "the kubeconfig YAML is invalid",
    "the kubeconfig file could not be read",
    "no kubeconfig path could be determined",
    "the kubeconfig has no current context set",
    "the current context could not be loaded",
    "the current context's cluster could not be loaded",
    "the selected cluster has no server URL",
    "the certificate authority could not be loaded",
    "the client certificate could not be loaded",
    "the client key could not be loaded",
    "the PEM certificates could not be parsed",
    "the kubeconfig could not be used",
];

/// Content-free kubeconfig load failure: a path and a fixed message only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KubeconfigLoadError {
    /// File location (never content).
    pub path: String,
    /// `MESSAGE_PREFIX` + one of [`REASONS`] + `MESSAGE_SUFFIX`.
    pub message: String,
}

/// Read the user's merged kubeconfig (`KUBECONFIG` or the default location,
/// kubectl parity). The environment is read, never written.
///
/// # Errors
/// A [`KubeconfigLoadError`] carrying only a path and a static reason.
pub fn load_user_kubeconfig() -> Result<Kubeconfig, KubeconfigLoadError> {
    let env = std::env::var_os("KUBECONFIG");
    Kubeconfig::read().map_err(|err| describe(&err, env.as_deref()))
}

/// What a terminal needs from the merged sources (CS-36 36-2).
pub struct MergedTerminalKubeconfig {
    /// Single-context kubeconfig of the pinned context (`connectable`): the
    /// overlay is built from it. Credentials live here; never serialize or log it.
    pub kubeconfig: Kubeconfig,
    /// `KUBECONFIG` value for the pty (base files + allowed extra files) and
    /// how many extra files did not fit.
    pub terminal: TerminalKubeconfig,
}

impl std::fmt::Debug for MergedTerminalKubeconfig {
    /// Never prints the kubeconfig (credentials) or the paths.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MergedTerminalKubeconfig")
            .field("dropped_extra", &self.terminal.dropped_extra)
            .finish_non_exhaustive()
    }
}

/// Merged variant of [`load_user_kubeconfig`] for a freshly loaded
/// [`MergedKubeconfig`] (CS-36 36-2, pure: no I/O, no environment).
///
/// - the kubeconfig comes from `connectable(context)` ONLY (trust, containment
///   and availability are decided there);
/// - the extra entries of the terminal `KUBECONFIG` come from
///   `terminal_extra_files()` (never the unfiltered list: untrusted or
///   unavailable files stay out);
/// - `env` / `default` are the caller's `KUBECONFIG` value and default path.
///
/// # Errors
/// A [`KubeconfigLoadError`] with static text: the connect refusal of the
/// loader, or the list-separator refusal of the terminal value.
pub fn load_merged_user_kubeconfig(
    merged: &MergedKubeconfig,
    context: &str,
    env: Option<&OsStr>,
    default: Option<&Path>,
    sep: char,
) -> Result<MergedTerminalKubeconfig, KubeconfigLoadError> {
    let refused = |message: String| KubeconfigLoadError {
        path: "kubeconfig sources".to_owned(),
        message,
    };
    let kubeconfig = merged
        .connectable(Some(context))
        .map_err(|block| refused(block.to_string()))?;
    let terminal = terminal_kubeconfig_value(
        env,
        default,
        &merged.terminal_extra_files(),
        sep,
        TERMINAL_KUBECONFIG_MAX_BYTES,
    )
    .map_err(|err| match err {
        K8xError::IpcValidation(message) => refused(message),
        _ => refused("The terminal kubeconfig list could not be built.".to_owned()),
    })?;
    Ok(MergedTerminalKubeconfig { kubeconfig, terminal })
}

/// Read one kubeconfig file (same error discipline as [`load_user_kubeconfig`]).
///
/// # Errors
/// A [`KubeconfigLoadError`] carrying only a path and a static reason.
pub fn load_kubeconfig_file(path: &Path) -> Result<Kubeconfig, KubeconfigLoadError> {
    Kubeconfig::read_from(path).map_err(|err| describe(&err, Some(path.as_os_str())))
}

/// Map a load error to its content-free form. `env` is the `KUBECONFIG` value
/// used for the path when the error itself carries none.
pub fn describe(err: &KubeconfigError, env: Option<&OsStr>) -> KubeconfigLoadError {
    let path = match err {
        KubeconfigError::ReadConfig(_, path) => path.display().to_string(),
        _ => match env {
            Some(value) => Path::new(value).display().to_string(),
            None => "~/.kube/config".to_owned(),
        },
    };
    KubeconfigLoadError {
        path,
        message: format!("{MESSAGE_PREFIX}{}{MESSAGE_SUFFIX}", reason(err)),
    }
}

fn reason(err: &KubeconfigError) -> &'static str {
    match err {
        KubeconfigError::Parse(_) => REASONS[0],
        KubeconfigError::ReadConfig(_, _) => REASONS[1],
        KubeconfigError::FindPath => REASONS[2],
        KubeconfigError::CurrentContextNotSet => REASONS[3],
        KubeconfigError::LoadContext(_) => REASONS[4],
        KubeconfigError::LoadClusterOfContext(_) => REASONS[5],
        KubeconfigError::MissingClusterUrl => REASONS[6],
        KubeconfigError::LoadCertificateAuthority(_) => REASONS[7],
        KubeconfigError::LoadClientCertificate(_) => REASONS[8],
        KubeconfigError::LoadClientKey(_) => REASONS[9],
        KubeconfigError::ParseCertificates(_) => REASONS[10],
        // KindMismatch / ApiVersionMismatch / ParseClusterUrl / ParseProxyUrl /
        // cfg-gated variants and any future variant: fixed generic reason.
        _ => REASONS[11],
    }
}
