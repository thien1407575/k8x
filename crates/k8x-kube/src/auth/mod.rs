//! Interactive-credential connect path (CS-18b, **Zone A**).
//!
//! kube-client 5 runs exec credential plugins (kubelogin, `aws eks get-token`,
//! `gke-gcloud-auth-plugin`, gcp `cmd-path`) **synchronously** inside
//! `kube::Client::try_from(config)` via `std::process::Command::output()` —
//! twice with rustls (client identity probe + auth layer). A browser/MFA login
//! therefore blocks the calling thread for as long as the user takes.
//!
//! Contract (openspec/changes/cs-18b-auth-wait/design.md — frozen):
//! - only `kube::Client::try_from(config)` runs inside `spawn_blocking`,
//!   bounded by [`ConnectOptions::timeout`]; elapsed → `K8xError::Auth`
//!   containing `timed out after <N>s`;
//! - every blocking build holds one [`BuildLimiter`] permit (RAII guard moved
//!   into the blocking closure) — released when the build returns, NOT when
//!   the waiter gives up; limiter full → `K8xError::Auth` containing
//!   `pending`, returned without spawning anything;
//! - [`connect_kubeconfig`] is cancel-safe: dropping its future abandons the
//!   wait (the plugin process keeps running until it exits on its own — kube
//!   exposes no child handle) and never yields a connection;
//! - `on_phase(ConnectPhase::AwaitingCredentials)` is called exactly once,
//!   right before the blocking build, iff [`credential_plugin`] is `Some`;
//! - errors never contain plugin argv, env, stdout/stderr or tokens
//!   (kube's `AuthExecRun` Display embeds `{cmd:?}` and the whole `Output`);
//!   only the sanitized plugin basename and the exit code may appear;
//! - the kubeconfig is only read, never written (DECISIONS #29).

use std::sync::Arc;
use std::sync::atomic::AtomicUsize;
use std::time::Duration;

use k8x_core::K8xError;
use kube::config::Kubeconfig;
use serde::Serialize;

use crate::client::ClusterConnection;

/// Default bound for building a client (covers a browser/MFA login).
/// Configurable later via settings (CS-07).
pub const DEFAULT_CONNECT_TIMEOUT: Duration = Duration::from_secs(120);

/// Max blocking client builds alive at once, including builds whose waiter
/// was cancelled or timed out (their plugin process is still running).
pub const MAX_PENDING_CLIENT_BUILDS: usize = 4;

/// Max chars of the plugin display name (basename, ASCII graphic only).
pub const MAX_PLUGIN_NAME_LEN: usize = 64;

/// Connect progress reported to the caller (additive: new phases may be
/// added later — consumers must ignore unknown values).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ConnectPhase {
    /// The context's user runs a credential plugin; the build may wait for a
    /// browser/MFA login until the timeout.
    AwaitingCredentials,
}

/// Counts blocking client builds still alive (process-wide when shared via
/// `Clone`). Cloning shares the same counter.
#[derive(Debug, Clone)]
pub struct BuildLimiter {
    in_flight: Arc<AtomicUsize>,
    cap: usize,
}

impl BuildLimiter {
    #[must_use]
    pub fn new(cap: usize) -> Self {
        Self {
            in_flight: Arc::new(AtomicUsize::new(0)),
            cap,
        }
    }

    #[must_use]
    pub fn cap(&self) -> usize {
        self.cap
    }

    /// Blocking builds currently alive (including abandoned ones).
    #[must_use]
    pub fn in_flight(&self) -> usize {
        // CS-18b stub — implementer: load the counter.
        let _ = &self.in_flight;
        0
    }
}

/// Options for [`connect_kubeconfig`].
#[derive(Debug, Clone)]
pub struct ConnectOptions {
    pub timeout: Duration,
    pub limiter: BuildLimiter,
}

impl Default for ConnectOptions {
    fn default() -> Self {
        Self {
            timeout: DEFAULT_CONNECT_TIMEOUT,
            limiter: BuildLimiter::new(MAX_PENDING_CLIENT_BUILDS),
        }
    }
}

/// Display name of the credential plugin the context's user runs, if any:
/// `user.exec.command`, or the gcp auth-provider `cmd-path`. Basename only
/// (split on `/` and `\`), ASCII-graphic chars only, ≤ [`MAX_PLUGIN_NAME_LEN`].
/// Unknown context / no plugin / empty result → `None`. Pure, no I/O.
#[must_use]
pub fn credential_plugin(kc: &Kubeconfig, context: &str) -> Option<String> {
    // CS-18b stub — implementer: resolve context → user → exec/gcp cmd-path.
    let _ = (kc, context);
    None
}

/// Build a [`ClusterConnection`] from an already-loaded kubeconfig
/// (`context` `None` = its current-context). See the module contract.
///
/// # Errors
/// `K8xError::Auth` for: missing context / current-context (actionable, lists
/// available names), config build failure, limiter full (`pending`), timeout
/// (`timed out after <N>s`), plugin not found (`<plugin>` + `PATH`), plugin
/// failure (`<plugin>` + `exit code <n>`), any other auth failure (static).
pub async fn connect_kubeconfig<F>(
    kc: Kubeconfig,
    context: Option<&str>,
    opts: &ConnectOptions,
    on_phase: F,
) -> Result<ClusterConnection, K8xError>
where
    F: FnMut(ConnectPhase) + Send,
{
    // CS-18b stub — implementer: see design.md §Rust (k8x-kube).
    let _ = (kc, context, opts, on_phase);
    Err(K8xError::Auth(
        "CS-18b connect path not implemented yet".to_owned(),
    ))
}
