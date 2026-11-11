//! App state shared by IPC commands (CS-05, Zone B).
//!
//! Connections are owned by the Rust side (ADR-010: sessions never tied to a
//! webview). Key = `ClusterId` (kubeconfig context name).

use std::collections::HashMap;
use std::sync::Arc;

use k8x_kube::client::ClusterConnection;

#[derive(Default)]
pub struct AppState {
    /// Live cluster connections, keyed by cluster id (context name).
    /// `Arc` so commands clone a handle and release the lock before any
    /// network await (a hung API server must not block other commands).
    pub connections: tokio::sync::Mutex<HashMap<String, Arc<ClusterConnection>>>,
}
