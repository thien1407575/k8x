//! Cluster connection (CS-02, Zone B).
//!
//! Auth (exec credential plugins, certs, tokens) is delegated to
//! `kube::config` — this module must NOT grow custom auth code (Zone A).

use k8x_core::{ClusterId, K8xError};
use kube::config::{KubeConfigOptions, Kubeconfig, KubeconfigError};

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
        let kc = Kubeconfig::read().map_err(|e| map_read_error(&e))?;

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

        // Pre-validate: kube's own error for a missing context is generic;
        // ours lists what IS available (names are not credentials).
        if !kc.contexts.iter().any(|c| c.name == ctx_name) {
            let available: Vec<&str> = kc.contexts.iter().map(|c| c.name.as_str()).collect();
            return Err(K8xError::Auth(format!(
                "context `{ctx_name}` not found in kubeconfig — available: [{}]; check KUBECONFIG or run `k8x contexts`",
                available.join(", ")
            )));
        }

        let options = KubeConfigOptions {
            context: Some(ctx_name.clone()),
            cluster: None,
            user: None,
        };
        let config = kube::Config::from_custom_kubeconfig(kc, &options)
            .await
            .map_err(|e| map_config_error(&ctx_name, &e))?;

        let client = kube::Client::try_from(config).map_err(|e| {
            K8xError::Auth(format!(
                "failed to build client for context `{ctx_name}`: {e} — check the cluster server URL and TLS settings"
            ))
        })?;

        let default_namespace = client.default_namespace().to_owned();
        Ok(Self {
            client,
            cluster_id: ClusterId::new(ctx_name),
            default_namespace,
        })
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
        // CS-18b stub — implementer: `Kubeconfig::read()` (map_read_error) →
        // `auth::connect_kubeconfig(kc, context, opts, on_phase)`; then make
        // `connect` delegate here with `ConnectOptions::default()`.
        let _ = (opts, on_phase);
        Self::connect(context).await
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
        other => K8xError::Auth(format!(
            "cannot read kubeconfig: {other} — check file path/permissions (KUBECONFIG or ~/.kube/config)"
        )),
    }
}

fn map_config_error(ctx: &str, err: &KubeconfigError) -> K8xError {
    K8xError::Auth(format!(
        "cannot build config for context `{ctx}`: {err} — for cloud clusters verify the exec \
         credential plugin is installed and logged in; for token auth verify it has not expired"
    ))
}
