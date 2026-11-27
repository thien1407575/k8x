//! App state shared by IPC commands (CS-05, Zone B).
//!
//! Connections are owned by the Rust side (ADR-010: sessions never tied to a
//! webview). Key = `ClusterId` (kubeconfig context name).

use std::collections::HashMap;
use std::sync::Arc;

use k8x_core::{CreditWindow, PendingConnects, SubscriptionRegistry};
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{DISCOVERY_CACHE_CLUSTERS, DISCOVERY_TTL, DiscoveryCache};

use crate::logs::{LOG_SESSION_ID_PREFIX, LOG_SESSIONS_PER_CLUSTER_CAP};

/// One registered watch: the feed task (aborted on unwatch/disconnect/window
/// cleanup) and the webview that owns it (security-review MEDIUM-1: a
/// reloaded or closed window's subscriptions are aborted by label).
pub struct WatchEntry {
    pub feed: tauri::async_runtime::JoinHandle<()>,
    pub window_label: String,
}

/// Per-cluster subscription cap (design.md §Command rules / threat model).
pub const WATCHES_PER_CLUSTER_CAP: usize = 8;

/// One registered log session (CS-15). Like [`WatchEntry`] it records the
/// owning webview (window-scoped cleanup) plus the task handles; the credit
/// window + wake/stop signals let `logs_ack`/`logs_stop` drive the pump
/// without holding the registry lock across an await. Shape is internal —
/// never crosses IPC.
pub struct LogEntry {
    pub window_label: String,
    /// Reads the apiserver stream into the bounded line queue.
    pub reader: tauri::async_runtime::JoinHandle<()>,
    /// Batches lines and sends them on the session Channel under credit.
    pub pump: tauri::async_runtime::JoinHandle<()>,
    /// Shared with `logs_ack` (clamped there) and the pump (spend/record).
    pub credit: Arc<tokio::sync::Mutex<CreditWindow>>,
    /// Wakes the pump when an ack releases credit.
    pub wake: Arc<tokio::sync::Notify>,
    /// Fired by `logs_stop`/`stop_cluster_logs` to end the pump gracefully.
    pub stop: tokio::sync::oneshot::Sender<()>,
}

/// CS-31 31-2: the process-wide layout bookkeeping behind ONE std mutex
/// (`AppState.layout`). `state` is the pure core state (last good doc,
/// read-only flag, generation, pop-out labels); `seeds` are the one-shot
/// pop-out / re-dock hand-over slots. `loaded` / `status` / `dropped` record
/// the last file load so `layout_get` serves memory after the first call.
/// Lock order: `layout` -> `windows` (design.md §4.1); never held across an
/// await; file I/O runs synchronously under it (single writer).
pub struct LayoutStore {
    pub state: k8x_core::layout::LayoutState,
    pub seeds: k8x_core::layout::ActivitySeeds,
    /// The file has been read once (first `layout_get` / `layout_reload`).
    pub loaded: bool,
    /// Status of the last load (mirrored to the UI as `LayoutView.status`).
    pub status: k8x_core::layout::LoadStatus,
    /// Entries dropped by the last load.
    pub dropped: u32,
}

impl Default for LayoutStore {
    fn default() -> Self {
        Self {
            state: k8x_core::layout::LayoutState::new(),
            seeds: k8x_core::layout::ActivitySeeds::new(),
            loaded: false,
            status: k8x_core::layout::LoadStatus::Ok,
            dropped: 0,
        }
    }
}

pub struct AppState {
    /// Live cluster connections, keyed by cluster id (context name).
    /// `Arc` so commands clone a handle and release the lock before any
    /// network await (a hung API server must not block other commands).
    pub connections: tokio::sync::Mutex<HashMap<String, Arc<ClusterConnection>>>,
    /// Live watch subscriptions (CS-06). The stored handle aborts the feed
    /// task on unwatch/disconnect; ids are never reused. Manual `Default`
    /// because `SubscriptionRegistry` is built with the per-cluster cap.
    pub watches: tokio::sync::Mutex<SubscriptionRegistry<WatchEntry>>,
    /// Live log sessions (CS-15). Ids are `l-<n>`; the stored handles abort
    /// reader/pump on stop/disconnect/window cleanup. Lock order: `logs` and
    /// `watches` are never nested; `logs` → `connections` (like watches).
    pub logs: tokio::sync::Mutex<SubscriptionRegistry<LogEntry>>,
    /// Process-wide cap on blocking client builds (exec plugins still running,
    /// including abandoned ones) — CS-18b.
    pub connect_limiter: k8x_kube::auth::BuildLimiter,
    /// Pending `cluster_connect` attempts per (window, context); the handle
    /// cancels the attempt. Lock order: `pending_connects` -> `connections`
    /// -> (release) -> `watches`.
    pub pending_connects: tokio::sync::Mutex<PendingConnects<tokio::sync::oneshot::Sender<()>>>,
    /// Aggregated discovery per cluster (CS-13a-1). Entries are bound to the
    /// `Arc<ClusterConnection>` they were fetched with (a reconnect is a miss),
    /// so `cluster_disconnect`/`cluster_connect` need no hook. Never held
    /// across a network await; never nested with another lock.
    pub discovery: tokio::sync::Mutex<DiscoveryCache<ClusterConnection>>,
    /// Terminal sessions (CS-10a). Lazily created on the first `terminal_open`
    /// (overlay store + `SessionManager` + session→window map). The lock is
    /// only held for the brief get/install — never across blocking pty work.
    pub terminals: tokio::sync::Mutex<Option<Arc<crate::terminal::TerminalRuntime>>>,
    /// Pod exec sessions (CS-10b-1). Eager and cheap: the registry owns caps,
    /// credit, seq and window ownership internally (std locks, never held
    /// across an await). Window reload/destroy ⇒ `close_window`; disconnect /
    /// reconnect-replace ⇒ `close_cluster`.
    pub pod_execs: Arc<k8x_term::pod_exec::PodExecManager>,
    /// Port forwards (CS-11-1). Eager and cheap: the registry owns listeners,
    /// caps, counters and window ownership internally (std locks, never held
    /// across an await). Window reload/destroy ⇒ `close_window`; disconnect /
    /// reconnect-replace ⇒ `close_cluster`.
    pub port_forwards: Arc<k8x_kube::port_forward_session::PortForwardManager>,
    /// Manifest apply tickets (CS-09-1). Eager and cheap: the session owns
    /// caps, TTL and window/cluster ownership internally (std lock, never
    /// held across an await). Window reload/destroy ⇒ `close_window`;
    /// disconnect / reconnect-replace ⇒ `close_cluster`.
    pub manifests: Arc<k8x_kube::manifest::ManifestSession>,
    /// Multi-document batch tickets (CS-33 33-2a): one single-use ticket per
    /// batch dry-run, bound to window + cluster + connection identity. Eager
    /// and cheap (std lock, never held across an await). Window reload/destroy
    /// ⇒ `close_window`; disconnect / reconnect-replace ⇒ `close_cluster`.
    pub multidocs: Arc<k8x_kube::multidoc::MultiDocSession>,
    /// Helm rollback / uninstall tickets (CS-33 33-2b), bound to window +
    /// cluster + connection identity. Std lock, never held across an await.
    /// Window reload/destroy ⇒ `close_window`; disconnect ⇒ `close_cluster`.
    pub helm: Arc<k8x_helm::HelmSession>,
    /// App-wide helm process slots for mutations (≤ 2 total, ≤ 1 per window).
    pub helm_slots: Arc<k8x_helm::HelmSlots>,
    /// App-wide helm READ slots (≤ 4 total, ≤ 2 per window), separate from
    /// `helm_slots` so a read never blocks an approved mutation (G2-33-2b MED-1).
    pub helm_read_slots: Arc<k8x_helm::HelmReadSlots>,
    /// In-flight helm reads and their cancel flags (set on window reload /
    /// destroy and cluster teardown).
    pub helm_reads: Arc<crate::helm::HelmReads>,
    /// Mutation confirm tickets (CS-12-1). Eager and cheap: the session owns
    /// caps, TTL and window/cluster ownership internally (std lock, never
    /// held across an await). Window reload/destroy ⇒ `close_window`;
    /// disconnect / reconnect-replace ⇒ `close_cluster`.
    pub mutations: Arc<k8x_kube::mutation::MutationSession>,
    /// Node drain tickets + running drains (CS-22-3). Eager and cheap: the
    /// session owns caps, TTL and window/cluster ownership internally (std
    /// lock, never held across an await). Window reload/destroy ⇒
    /// `close_window`; disconnect / reconnect-replace ⇒ `close_cluster`.
    pub drains: Arc<k8x_kube::drain::DrainSession>,
    /// Settings store (CS-07-1). `Default` does no I/O: the per-user
    /// directory is resolved lazily inside the first settings command's
    /// blocking task (security review N2 — `settings_dir()` canonicalizes
    /// ancestors, blocking on a network `%LOCALAPPDATA%`).
    pub settings: crate::settings::SettingsState,
    /// Window registry + cluster bindings (CS-23). std mutex: locked ONLY in
    /// the sync helpers of `crate::window`, never across an await. It is a
    /// leaf lock (NIT-1): never held while acquiring another lock — callers
    /// may hold `pending_connects`/`connections` around the helpers, but the
    /// guard drops before any session-registry lock.
    pub windows: std::sync::Mutex<k8x_core::window::WindowManager>,
    /// Layout persistence + pop-out seeds (CS-31 31-2). std mutex, locked only
    /// in `crate::layout` commands and the `crate::window` destroy-hook
    /// cleanup; never across an await. Lock order: `layout` -> `windows`.
    pub layout: std::sync::Mutex<LayoutStore>,
    /// CS-37 safe cluster guard index (D-4). std mutex, sync reads only, never
    /// held across an await and never nested with another lock.
    pub safe_cluster: std::sync::Mutex<crate::safe_cluster::SafeClusterIndex>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            connections: tokio::sync::Mutex::new(HashMap::new()),
            watches: tokio::sync::Mutex::new(SubscriptionRegistry::new(WATCHES_PER_CLUSTER_CAP)),
            logs: tokio::sync::Mutex::new(SubscriptionRegistry::with_prefix(
                LOG_SESSIONS_PER_CLUSTER_CAP,
                LOG_SESSION_ID_PREFIX,
            )),
            connect_limiter: k8x_kube::auth::BuildLimiter::new(k8x_kube::auth::MAX_PENDING_CLIENT_BUILDS),
            pending_connects: tokio::sync::Mutex::new(PendingConnects::new()),
            discovery: tokio::sync::Mutex::new(DiscoveryCache::new(DISCOVERY_TTL, DISCOVERY_CACHE_CLUSTERS)),
            terminals: tokio::sync::Mutex::new(None),
            pod_execs: Arc::new(k8x_term::pod_exec::PodExecManager::new()),
            port_forwards: Arc::new(k8x_kube::port_forward_session::PortForwardManager::new()),
            manifests: Arc::new(k8x_kube::manifest::ManifestSession::new()),
            multidocs: Arc::new(k8x_kube::multidoc::MultiDocSession::new()),
            helm: Arc::new(k8x_helm::HelmSession::new()),
            helm_slots: Arc::new(k8x_helm::HelmSlots::new()),
            helm_read_slots: Arc::new(k8x_helm::HelmReadSlots::new()),
            helm_reads: Arc::new(crate::helm::HelmReads::default()),
            mutations: Arc::new(k8x_kube::mutation::MutationSession::new()),
            drains: Arc::new(k8x_kube::drain::DrainSession::new()),
            settings: crate::settings::SettingsState::default(),
            windows: std::sync::Mutex::new(k8x_core::window::WindowManager::new(
                k8x_core::window::MAX_WINDOWS,
            )),
            layout: std::sync::Mutex::new(LayoutStore::default()),
            safe_cluster: std::sync::Mutex::new(crate::safe_cluster::SafeClusterIndex::default()),
        }
    }
}
