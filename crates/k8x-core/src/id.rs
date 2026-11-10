//! Stable identifiers for clusters and resources (PLAN §5.1).
//!
//! These serialize into IPC payloads, MCP resource URIs and audit records,
//! so their shape is part of the public contract — do not rename fields
//! without an ADR.

use serde::{Deserialize, Serialize};

/// Identifier of a connected cluster context (kubeconfig context name or an
/// in-cluster singleton). Opaque string wrapper — never parse it.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct ClusterId(pub String);

impl ClusterId {
    #[must_use]
    pub fn new(name: impl Into<String>) -> Self {
        Self(name.into())
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Kubernetes Group/Version/Resource triple in discovery form
/// (plural resource name, empty group for core).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Gvr {
    /// API group, empty string for core (`""`).
    pub group: String,
    /// API version, e.g. `"v1"`, `"apps/v1"` is group `apps` + version `v1`.
    pub version: String,
    /// Plural resource name, e.g. `"pods"`.
    pub resource: String,
}

impl Gvr {
    #[must_use]
    pub fn new(group: impl Into<String>, version: impl Into<String>, resource: impl Into<String>) -> Self {
        Self {
            group: group.into(),
            version: version.into(),
            resource: resource.into(),
        }
    }

    #[must_use]
    pub fn core(resource: impl Into<String>) -> Self {
        Self::new("", "v1", resource)
    }

    /// REST prefix: `/api/v1` for core, `/apis/<group>/<version>` otherwise.
    #[must_use]
    pub fn api_path(&self) -> String {
        if self.group.is_empty() {
            format!("/api/{}", self.version)
        } else {
            format!("/apis/{}/{}", self.group, self.version)
        }
    }

    /// `group/version, resource` display form used in logs and UI labels.
    #[must_use]
    pub fn display_key(&self) -> String {
        if self.group.is_empty() {
            format!("{}/{}", self.version, self.resource)
        } else {
            format!("{}/{}/{}", self.group, self.version, self.resource)
        }
    }
}

/// Pointer to a resource type, optionally a namespace and a single object.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ResourceId {
    pub gvr: Gvr,
    /// `None` for cluster-scoped resources.
    pub namespace: Option<String>,
    /// `None` when pointing at a collection rather than one object.
    pub name: Option<String>,
}

impl ResourceId {
    #[must_use]
    pub fn collection(gvr: Gvr, namespace: Option<String>) -> Self {
        Self {
            gvr,
            namespace,
            name: None,
        }
    }

    #[must_use]
    pub fn object(gvr: Gvr, namespace: Option<String>, name: impl Into<String>) -> Self {
        Self {
            gvr,
            namespace,
            name: Some(name.into()),
        }
    }

    #[must_use]
    pub fn is_namespaced(&self) -> bool {
        self.namespace.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_gvr_uses_api_v1_path() {
        let pods = Gvr::core("pods");
        assert_eq!(pods.api_path(), "/api/v1");
        assert_eq!(pods.display_key(), "v1/pods");
    }

    #[test]
    fn grouped_gvr_uses_apis_path() {
        let deploys = Gvr::new("apps", "v1", "deployments");
        assert_eq!(deploys.api_path(), "/apis/apps/v1");
        assert_eq!(deploys.display_key(), "apps/v1/deployments");
    }

    #[test]
    fn resource_id_namespaced_vs_cluster_scoped() {
        let pod = ResourceId::object(Gvr::core("pods"), Some("checkout".into()), "x2k9p");
        let node = ResourceId::object(Gvr::core("nodes"), None, "node-1");
        assert!(pod.is_namespaced());
        assert!(!node.is_namespaced());
    }

    #[test]
    fn cluster_id_roundtrips_serde() {
        let id = ClusterId::new("prod-eu-west");
        let json = serde_json::to_string(&id).expect("test-only serialize");
        let back: ClusterId = serde_json::from_str(&json).expect("test-only deserialize");
        assert_eq!(back, id);
    }
}
