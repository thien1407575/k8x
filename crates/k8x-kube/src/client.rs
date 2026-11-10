//! Cluster connection (CS-02, Zone B).
//!
//! Auth (exec credential plugins, certs, tokens) is delegated to
//! `kube::config` — this module must NOT grow custom auth code (Zone A).

use k8x_core::{ClusterId, K8xError};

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
    /// - cluster unreachable / TLS / auth rejected → mapped via [`crate::error`].
    pub async fn connect(context: Option<&str>) -> Result<Self, K8xError> {
        let _ = context;
        Err(K8xError::Auth(
            "CS-02 stub: connect() not implemented yet — acceptance test expected to fail".to_owned(),
        ))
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
