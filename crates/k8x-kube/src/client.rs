//! Cluster connection (CS-02, Zone B).
//!
//! Auth (exec credential plugins, certs, tokens) is delegated to
//! `kube::config` — this module must NOT grow custom auth code (Zone A).

use k8x_core::{ClusterId, K8xError};
use kube::config::{Kubeconfig, KubeconfigError};

/// A live connection to one cluster, created from a kubeconfig context.
pub struct ClusterConnection {
    client: kube::Client,
    cluster_id: ClusterId,
    default_namespace: String,
}

/// Manual `Debug` on purpose: never derive — `kube::Client` debug output may
/// embed config details (DEV-WORKFLOW §4.2: nothing credential-shaped in logs).
impl std::fmt::Debug for ClusterConnection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ClusterConnection")
            .field("cluster_id", &self.cluster_id)
            .field("default_namespace", &self.default_namespace)
            .finish_non_exhaustive()
    }
}

impl ClusterConnection {
    /// Connect by kubeconfig context name (`None` = current-context).
    ///
    /// # Errors
    /// - no kubeconfig / context not found → [`K8xError::Auth`] with actionable hint;
    /// - cluster client cannot be built (TLS, exec plugin, URL) → [`K8xError::Auth`].
    pub async fn connect(context: Option<&str>) -> Result<Self, K8xError> {
        Self::connect_with(context, &crate::auth::ConnectOptions::default(), |_| {}).await
    }

    /// Connect with an explicit timeout / limiter and a progress callback
    /// (CS-18b, Zone A): reads the kubeconfig like [`Self::connect`] (same
    /// read errors), then delegates to [`crate::auth::connect_kubeconfig`].
    /// Cancel-safe: dropping the future abandons the wait.
    ///
    /// # Errors
    /// Same as [`crate::auth::connect_kubeconfig`] plus kubeconfig read errors.
    pub async fn connect_with<F>(
        context: Option<&str>,
        opts: &crate::auth::ConnectOptions,
        on_phase: F,
    ) -> Result<Self, K8xError>
    where
        F: FnMut(crate::auth::ConnectPhase) + Send,
    {
        let kc = Kubeconfig::read().map_err(|e| map_read_error(&e))?;
        crate::auth::connect_kubeconfig(kc, context, opts, on_phase).await
    }

    /// Connect with an already-resolved kubeconfig (CS-36: the single-context
    /// config from `MergedKubeconfig::connectable`). Nothing is read from disk.
    ///
    /// # Errors
    /// Same as [`crate::auth::connect_kubeconfig`].
    pub async fn connect_with_kubeconfig<F>(
        kc: Kubeconfig,
        context: Option<&str>,
        opts: &crate::auth::ConnectOptions,
        on_phase: F,
    ) -> Result<Self, K8xError>
    where
        F: FnMut(crate::auth::ConnectPhase) + Send,
    {
        crate::auth::connect_kubeconfig(kc, context, opts, on_phase).await
    }

    /// Wrap an already-built client (tests against local fake API servers;
    /// no kubeconfig is read). Default namespace comes from the client.
    #[must_use]
    pub fn from_client(client: kube::Client, cluster_id: &str) -> Self {
        let default_namespace = client.default_namespace().to_owned();
        Self {
            client,
            cluster_id: ClusterId::new(cluster_id.to_owned()),
            default_namespace,
        }
    }

    #[must_use]
    pub fn cluster_id(&self) -> &ClusterId {
        &self.cluster_id
    }

    /// Default namespace from the kubeconfig context (fallback `"default"`).
    #[must_use]
    pub fn default_namespace(&self) -> &str {
        &self.default_namespace
    }

    /// Escape hatch for later changes (watch/logs/exec) — do not expose to UI.
    #[must_use]
    pub fn client(&self) -> &kube::Client {
        &self.client
    }
}

fn map_read_error(err: &KubeconfigError) -> K8xError {
    match err {
        KubeconfigError::FindPath => K8xError::Auth(
            "no kubeconfig found — create ~/.kube/config (Windows: %USERPROFILE%\\.kube\\config) \
             or set KUBECONFIG; if your cluster uses exec auth (EKS/GKE/AKS), install its CLI plugin first"
                .to_owned(),
        ),
        _ => K8xError::Auth(
            "cannot read kubeconfig — check file path/permissions (KUBECONFIG or ~/.kube/config)".to_owned(),
        ),
    }
}

pub(crate) fn map_config_error(ctx: &str, _err: &KubeconfigError) -> K8xError {
    K8xError::Auth(format!(
        "cannot build config for context `{ctx}` — for cloud clusters verify the exec \
         credential plugin is installed and logged in; for token auth verify it has not expired"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const MARKER: &str = "SECRET-MARKER-c36";

    #[test]
    fn read_error_never_echoes_path_or_io_detail() {
        let err = KubeconfigError::ReadConfig(
            std::io::Error::other(MARKER),
            std::path::PathBuf::from(format!("/tmp/{MARKER}/config")),
        );
        let msg = map_read_error(&err).to_string();
        assert!(!msg.contains(MARKER), "leaked: {msg}");
        assert!(msg.contains("cannot read kubeconfig"));
    }

    #[test]
    fn config_error_never_echoes_the_source_error() {
        let err = KubeconfigError::LoadContext(MARKER.to_owned());
        let msg = map_config_error("ctx-a", &err).to_string();
        assert!(!msg.contains(MARKER), "leaked: {msg}");
        assert!(msg.contains("ctx-a"));
    }
}
