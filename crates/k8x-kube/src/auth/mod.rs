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
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use k8x_core::K8xError;
use kube::config::{KubeConfigOptions, Kubeconfig};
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
        self.in_flight.load(Ordering::SeqCst)
    }

    /// Take a permit if fewer than `cap` builds are alive (CAS loop).
    fn try_acquire(&self) -> Option<BuildPermit> {
        let mut current = self.in_flight.load(Ordering::SeqCst);
        loop {
            if current >= self.cap {
                return None;
            }
            match self.in_flight.compare_exchange_weak(
                current,
                current + 1,
                Ordering::SeqCst,
                Ordering::SeqCst,
            ) {
                Ok(_) => {
                    return Some(BuildPermit {
                        in_flight: Arc::clone(&self.in_flight),
                    });
                }
                Err(actual) => current = actual,
            }
        }
    }
}

/// RAII permit: moved into the blocking closure, so it is released when the
/// build returns — not when the waiter gives up.
struct BuildPermit {
    in_flight: Arc<AtomicUsize>,
}

impl Drop for BuildPermit {
    fn drop(&mut self) {
        self.in_flight.fetch_sub(1, Ordering::SeqCst);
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
    let user_name = kc
        .contexts
        .iter()
        .find(|c| c.name == context)?
        .context
        .as_ref()?
        .user
        .as_deref()?;
    let info = kc
        .auth_infos
        .iter()
        .find(|u| u.name == user_name)?
        .auth_info
        .as_ref()?;
    let raw = if let Some(exec) = &info.exec {
        exec.command.as_deref()?
    } else {
        let provider = info.auth_provider.as_ref()?;
        if provider.name != "gcp" {
            return None;
        }
        provider.config.get("cmd-path")?.as_str()
    };
    let base = raw.rsplit(['/', '\\']).next().unwrap_or_default();
    let name: String = base
        .chars()
        .filter(char::is_ascii_graphic)
        .take(MAX_PLUGIN_NAME_LEN)
        .collect();
    if name.is_empty() { None } else { Some(name) }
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
    mut on_phase: F,
) -> Result<ClusterConnection, K8xError>
where
    F: FnMut(ConnectPhase) + Send,
{
    // 1. Resolve the context (before taking a permit).
    let ctx_name = match context {
        Some(name) => name.to_owned(),
        None => kc.current_context.clone().ok_or_else(|| {
            K8xError::Auth(
                "no current-context set in kubeconfig — run `kubectl config use-context <name>` \
                 or pass `--context <name>` (see `k8x contexts`)"
                    .to_owned(),
            )
        })?,
    };
    if !kc.contexts.iter().any(|c| c.name == ctx_name) {
        let available: Vec<&str> = kc.contexts.iter().map(|c| c.name.as_str()).collect();
        return Err(K8xError::Auth(format!(
            "context `{ctx_name}` not found in kubeconfig — available: [{}]; check KUBECONFIG or run `k8x contexts`",
            available.join(", ")
        )));
    }

    // 3. Plugin name (before `kc` is moved by the config build).
    let plugin = credential_plugin(&kc, &ctx_name);

    // 2. Config build: async, runs no plugin.
    let options = KubeConfigOptions {
        context: Some(ctx_name.clone()),
        cluster: None,
        user: None,
    };
    let mut config = kube::Config::from_custom_kubeconfig(kc, &options)
        .await
        .map_err(|e| crate::client::map_config_error(&ctx_name, &e))?;
    // kube 5 defaults to `RetryPolicy::server_retry()` (up to 15 retries,
    // backoff up to 1000 s) on 429/503/504: one 503 from an unavailable
    // aggregated API would stall a request for minutes and surface as a
    // timeout. Every k8x operation is bounded by its own timeout and the UI
    // offers explicit Retry, so answer at once (tests/no_default_retry.rs).
    config.default_retry = false;

    // 4. Permit (never waits: full → actionable error, nothing spawned).
    let Some(permit) = opts.limiter.try_acquire() else {
        return Err(K8xError::Auth(format!(
            "too many credential logins still pending (max {}) — finish or close the open \
             browser login, then retry",
            opts.limiter.cap()
        )));
    };

    // 5. Phase: exactly once, only for plugin contexts.
    if plugin.is_some() {
        on_phase(ConnectPhase::AwaitingCredentials);
    }

    // 6. Blocking build bounded by the timeout; the permit lives in the closure.
    let build = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        kube::Client::try_from(config)
    });
    let outcome = tokio::time::timeout(opts.timeout, build).await;

    // 7. Map the outcome.
    match outcome {
        Err(_elapsed) => Err(K8xError::Auth(timeout_message(
            opts.timeout,
            plugin.as_deref(),
            &ctx_name,
        ))),
        Ok(Err(_join)) => Err(K8xError::Auth(
            "credential setup was interrupted — retry the connect".to_owned(),
        )),
        Ok(Ok(Err(e))) => Err(K8xError::Auth(map_client_build_error(
            &e,
            plugin.as_deref(),
            &ctx_name,
        ))),
        Ok(Ok(Ok(client))) => Ok(ClusterConnection::from_client(client, &ctx_name)),
    }
}

fn timeout_message(timeout: Duration, plugin: Option<&str>, ctx: &str) -> String {
    let secs = timeout.as_secs() + u64::from(timeout.subsec_nanos() > 0);
    let what = match plugin {
        Some(p) => format!("waiting for credentials from exec plugin `{p}`"),
        None => format!("building the client for context `{ctx}`"),
    };
    format!(
        "timed out after {secs}s {what} — finish the browser/MFA login, then \
         Reconnect; plugins that prompt in a terminal cannot be answered by k8x: log in once in a \
         terminal first"
    )
}

/// Static error table (design.md error table). Never formats `AuthError`
/// (its `Display` embeds plugin argv/env/stdout/stderr).
fn map_client_build_error(err: &kube::Error, plugin: Option<&str>, ctx: &str) -> String {
    use kube::client::AuthError;

    let name = plugin.unwrap_or("credential plugin");
    match err {
        kube::Error::Auth(auth) => match auth {
            AuthError::AuthExecStart(io) if io.kind() == std::io::ErrorKind::NotFound => format!(
                "exec plugin `{name}` not found — install it and make sure it is on PATH for k8x \
                 (apps started from the desktop may not see your shell PATH), then Reconnect"
            ),
            AuthError::AuthExecStart(_) => format!(
                "exec plugin `{name}` could not be started — check that it is installed and \
                 executable, then Reconnect"
            ),
            AuthError::AuthExecRun { out, .. } => {
                let code = out
                    .status
                    .code()
                    .map_or_else(|| "unknown".to_owned(), |c| c.to_string());
                format!(
                    "exec plugin `{name}` failed (exit code {code}) — run it in a terminal to \
                     see its output, then Reconnect"
                )
            }
            AuthError::AuthExecParse(_) | AuthError::ExecPluginFailed => format!(
                "exec plugin `{name}` returned no usable credentials — check the plugin version \
                 and its apiVersion"
            ),
            _ => format!(
                "credential setup failed for context `{ctx}` — check the user entry in \
                 kubeconfig, then Reconnect"
            ),
        },
        _ => format!(
            "failed to build client for context `{ctx}` — check the cluster server URL and TLS \
             settings"
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MARKER: &str = "SECRET-MARKER-c36";

    #[test]
    fn non_auth_build_error_is_static() {
        let err = kube::Error::Service(Box::new(std::io::Error::other(MARKER)));
        let msg = map_client_build_error(&err, Some("kubelogin"), "ctx-a");
        assert!(!msg.contains(MARKER), "leaked: {msg}");
        assert!(msg.contains("ctx-a"));
    }

    #[test]
    fn infer_kubeconfig_build_error_is_static() {
        let err = kube::Error::InferKubeconfig(kube::config::KubeconfigError::LoadContext(MARKER.to_owned()));
        let msg = map_client_build_error(&err, None, "ctx-a");
        assert!(!msg.contains(MARKER), "leaked: {msg}");
    }
}
