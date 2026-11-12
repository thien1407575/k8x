//! App state shared by IPC commands (CS-05, Zone B).
//!
//! Connections are owned by the Rust side (ADR-010: sessions never tied to a
//! webview). Key = `ClusterId` (kubeconfig context name).

use std::collections::HashMap;
use std::sync::Arc;

use k8x_core::{PendingConnects, SubscriptionRegistry};
use k8x_kube::client::ClusterConnection;

/// One registered watch: the feed task (aborted on unwatch/disconnect/window
/// cleanup) and the webview that owns it (security-review MEDIUM-1: a
/// reloaded or closed window's subscriptions are aborted by label).
pub struct WatchEntry {
    pub feed: tauri::async_runtime::JoinHandle<()>,
    pub window_label: String,
}

/// Per-cluster subscription cap (design.md §Command rules / threat model).
pub const WATCHES_PER_CLUSTER_CAP: usize = 8;

pub struct AppState {
    /// Live cluster connections, keyed by cluster id (context name).
    /// `Arc` so commands clone a handle and release the lock before any
    /// network await (a hung API server must not block other commands).
    pub connections: tokio::sync::Mutex<HashMap<String, Arc<ClusterConnection>>>,
    /// Live watch subscriptions (CS-06). The stored handle aborts the feed
    /// task on unwatch/disconnect; ids are never reused. Manual `Default`
    /// because `SubscriptionRegistry` is built with the per-cluster cap.
    pub watches: tokio::sync::Mutex<SubscriptionRegistry<WatchEntry>>,
    /// Process-wide cap on blocking client builds (exec plugins still running,
    /// including abandoned ones) — CS-18b.
    pub connect_limiter: k8x_kube::auth::BuildLimiter,
    /// Pending `cluster_connect` attempts per (window, context); the handle
    /// cancels the attempt. Lock order: `pending_connects` -> `connections`
    /// -> (release) -> `watches`.
    pub pending_connects: tokio::sync::Mutex<PendingConnects<tokio::sync::oneshot::Sender<()>>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            connections: tokio::sync::Mutex::new(HashMap::new()),
            watches: tokio::sync::Mutex::new(SubscriptionRegistry::new(WATCHES_PER_CLUSTER_CAP)),
            connect_limiter: k8x_kube::auth::BuildLimiter::new(k8x_kube::auth::MAX_PENDING_CLIENT_BUILDS),
            pending_connects: tokio::sync::Mutex::new(PendingConnects::new()),
        }
    }
}
