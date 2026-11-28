//! Kubeconfig loading & context listing (CS-01).
//!
//! **Zone A** (`crates/k8x-kube/src/kubeconfig/**`): handles the user's
//! kubeconfig, which contains credentials. Rules:
//! - [`ContextInfo`] is the ONLY shape that leaves this module — it carries
//!   names/URLs, never tokens, client keys or CA data;
//! - never log file contents; errors carry the path, not the payload;
//! - no `unwrap`/`expect`/`panic!` on any path reachable from user data.
//!
//! Semantics match `kubectl config get-contexts`: KUBECONFIG env is merged
//! multi-path by `kube::config::Kubeconfig::read()`; a missing config yields
//! an empty list rather than an error.

pub mod overlay;
pub mod sources;

use std::path::{Path, PathBuf};

use k8x_core::K8xError;
use kube::config::{Kubeconfig, KubeconfigError};
use serde::Serialize;

/// Flattened, **non-sensitive** view of one kubeconfig context.
///
/// `user` is the AuthInfo *name* (a reference), never a credential.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContextInfo {
    /// Context name (unique within the merged kubeconfig).
    pub name: String,
    /// Whether this is the `current-context`.
    pub current: bool,
    /// Referenced cluster name (may not resolve — see `server`).
    pub cluster: String,
    /// API server URL, `None` when the referenced cluster is missing.
    pub server: Option<String>,
    /// Default namespace from the context, if set.
    pub namespace: Option<String>,
    /// Referenced user (AuthInfo) name — a reference, not a credential.
    pub user: Option<String>,
    /// Display path of the file that defined this context (UI only; never
    /// sent to agents — see [`ContextInfo::for_agent`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub source: Option<String>,
}

impl ContextInfo {
    /// The agent-facing copy: no file path.
    #[must_use]
    pub fn for_agent(&self) -> ContextInfo {
        ContextInfo {
            source: None,
            ..self.clone()
        }
    }
}

/// List contexts from `KUBECONFIG` (merged) or the default location
/// (`~/.kube/config`). No config found → empty list (kubectl parity).
///
/// # Errors
/// [`K8xError::Config`] when a config file exists but cannot be read/parsed.
pub fn list_contexts() -> Result<Vec<ContextInfo>, K8xError> {
    match Kubeconfig::read() {
        Ok(kc) => Ok(context_infos(&kc)),
        Err(KubeconfigError::FindPath) => Ok(Vec::new()),
        Err(KubeconfigError::ReadConfig(ref io, _)) if io.kind() == std::io::ErrorKind::NotFound => {
            Ok(Vec::new())
        }
        Err(e) => Err(map_error(&kubeconfig_display(), &e)),
    }
}

/// List contexts from one specific kubeconfig file.
///
/// # Errors
/// [`K8xError::Config`] when the file exists but cannot be read/parsed.
pub fn list_contexts_from(path: &Path) -> Result<Vec<ContextInfo>, K8xError> {
    match Kubeconfig::read_from(path) {
        Ok(kc) => Ok(context_infos(&kc)),
        Err(KubeconfigError::ReadConfig(ref io, _)) if io.kind() == std::io::ErrorKind::NotFound => {
            Ok(Vec::new())
        }
        Err(e) => Err(map_error(&path.display().to_string(), &e)),
    }
}

/// Pure mapping `Kubeconfig → Vec<ContextInfo>` (no I/O; unit-testable).
pub fn context_infos(kc: &Kubeconfig) -> Vec<ContextInfo> {
    kc.contexts
        .iter()
        .map(|named| {
            let (cluster_name, namespace, user) = match &named.context {
                Some(ctx) => (ctx.cluster.clone(), ctx.namespace.clone(), ctx.user.clone()),
                // Context entry without body: keep the name visible so users
                // can spot the broken entry (actionable, D7) — nothing else.
                None => (String::new(), None, None),
            };
            let server = kc
                .clusters
                .iter()
                .find(|c| c.name == cluster_name)
                .and_then(|c| c.cluster.as_ref())
                .and_then(|c| c.server.clone());
            ContextInfo {
                current: kc.current_context.as_deref() == Some(named.name.as_str()),
                name: named.name.clone(),
                cluster: cluster_name,
                server,
                namespace,
                user,
                source: None,
            }
        })
        .collect()
}

fn map_error(path: &str, _err: &KubeconfigError) -> K8xError {
    // Static text: the parser error may quote file content.
    K8xError::config(
        path,
        "cannot load kubeconfig — fix the file or unset KUBECONFIG, then retry",
    )
}

fn kubeconfig_display() -> String {
    match std::env::var_os("KUBECONFIG") {
        Some(v) => PathBuf::from(&v).display().to_string(),
        None => "~/.kube/config".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MINIMAL: &str = r#"
apiVersion: v1
kind: Config
current-context: ctx-a
clusters:
  - name: cluster-a
    cluster:
      server: https://a.example.com:6443
contexts:
  - name: ctx-a
    context: { cluster: cluster-a, user: u1, namespace: ns1 }
  - name: ctx-b
    context: { cluster: cluster-a, user: u2 }
users:
  - name: u1
    user: { token: UNIT-TEST-FAKE-TOKEN }
"#;

    fn parsed() -> Kubeconfig {
        Kubeconfig::from_yaml(MINIMAL).expect("test fixture is valid YAML")
    }

    #[test]
    fn maps_names_current_flag_and_server() {
        let infos = context_infos(&parsed());
        assert_eq!(infos.len(), 2);
        assert!(infos[0].current);
        assert!(!infos[1].current);
        assert_eq!(infos[0].server.as_deref(), Some("https://a.example.com:6443"));
        assert_eq!(infos[0].namespace.as_deref(), Some("ns1"));
        assert_eq!(infos[1].namespace, None);
        assert_eq!(infos[1].user.as_deref(), Some("u2"));
    }

    #[test]
    fn context_entry_without_body_does_not_panic() {
        let yaml = "apiVersion: v1\nkind: Config\ncontexts:\n  - name: empty-entry\n";
        let kc = Kubeconfig::from_yaml(yaml).expect("valid");
        let infos = context_infos(&kc);
        assert_eq!(infos.len(), 1);
        assert_eq!(infos[0].name, "empty-entry");
        assert_eq!(infos[0].server, None);
    }

    #[test]
    fn load_error_never_echoes_file_content() {
        let err = Kubeconfig::from_yaml("users: [ {name: SECRET-MARKER-XYZ").err();
        let Some(err) = err else {
            return;
        };
        let mapped = map_error("p", &err).to_string();
        assert!(!mapped.contains("SECRET-MARKER-XYZ"));
    }

    #[test]
    fn unit_fixture_token_never_leaves_module() {
        let infos = context_infos(&parsed());
        let json = serde_json::to_string(&infos).expect("serializable");
        assert!(!json.contains("UNIT-TEST-FAKE-TOKEN"));
    }
}
