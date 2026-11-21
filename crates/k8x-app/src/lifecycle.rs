//! Window-scoped lifecycle (CS-23 slice 23-2b, Zone B) — the single place
//! that stops a window's or a cluster's sessions and tears down orphaned
//! connections (openspec/changes/cs-23-window-per-cluster/tasks.md 23-2b).
//!
//! Atomicity model (review-23-2a MAJOR-1): bindings change ONLY under
//! `pending_connects` (the `cluster_connect` commit section) or via the sync
//! helpers of `crate::window`. Every teardown site therefore takes
//! `pending_connects`, RE-CHECKS `window::cluster_is_bound` under it, removes
//! the connection and stops the cluster's sessions BEFORE releasing the
//! lock — a concurrent connect can neither be killed nor leak sessions.
//!
//! This module never touches the `windows` registry directly (guard:
//! `window_lifecycle_guard.rs`); it goes through `crate::window` helpers.

use k8x_core::window::CloseKind;
use tauri::Manager as _;

use crate::state::AppState;

/// Stop every session owned by `window_label` across ALL registries (watch,
/// log, terminal, pod exec, port forward, manifest ticket, mutation confirm,
/// drain).
/// NOT pending connects: a rebind must not cancel the window's in-flight
/// connect (only close/reload does, via `stop_window_connects_locked` first).
/// Idempotent; safe for an unknown label.
///
/// NIT-3 (review-23-2b): a rebind/disconnect stops the window's
/// local terminals too. Local PTYs are window-scoped, not cluster-scoped —
/// there is no per-cluster terminal session to keep; this is accepted and
/// the UI shows a closed tab.
pub async fn stop_window_sessions(app: &tauri::AppHandle, label: &str) {
    crate::watch::stop_window_watches(app, label).await;
    crate::logs::stop_window_logs(app, label).await;
    crate::terminal::stop_window_terminals(app, label).await;
    crate::pod_exec::stop_window_pod_execs(app, label).await;
    crate::port_forward::stop_window_port_forwards(app, label).await;
    crate::manifest::stop_window_manifest_tickets(app, label).await;
    crate::multidoc::stop_window_multidoc_tickets(app, label).await;
    crate::helm::stop_window_helm_tickets(app, label).await;
    crate::mutation::stop_window_mutation_confirms(app, label).await;
    // CS-22-3 (D-22-3-a): the CS-12 hook site moved here in CS-23-2b; the
    // guard pins lib.rs to delegate, so the drain hook lives next to it.
    crate::workload::stop_window_drains(app, label).await;
}

/// Stop every session of `cluster` (all windows) — the single cluster
/// teardown path shared by orphaned disconnect, reconnect-replace and
/// rebind-orphan. Idempotent when there are none.
pub async fn stop_cluster_sessions(state: &AppState, cluster: &str) {
    // Watch feeds: aborting cascades to the pump (channel closes → finalize).
    for entry in state.watches.lock().await.remove_by_cluster(cluster) {
        entry.feed.abort();
    }
    crate::logs::stop_cluster_logs(state, cluster).await;
    crate::pod_exec::stop_cluster_pod_execs(state, cluster).await;
    crate::port_forward::stop_cluster_port_forwards(state, cluster).await;
    crate::manifest::stop_cluster_manifest_tickets(state, cluster).await;
    crate::multidoc::stop_cluster_multidoc_tickets(state, cluster).await;
    crate::helm::stop_cluster_helm_tickets(state, cluster).await;
    crate::mutation::stop_cluster_mutation_confirms(state, cluster).await;
    crate::workload::stop_cluster_drains(state, cluster).await;
}

/// Remove the connection and stop the cluster's sessions. Runs under the
/// CALLER's `pending_connects` guard (it does not lock it itself): the
/// orphan decision and the teardown stay atomic (MAJOR-1).
pub async fn teardown_connection(state: &AppState, cluster: &str) {
    state.connections.lock().await.remove(cluster);
    stop_cluster_sessions(state, cluster).await;
}

/// Disconnect a cluster reported orphaned by a binding release: re-check
/// under `pending_connects` that no window bound it again meanwhile (a
/// concurrent `cluster_connect` commit), then tear down. The lock is held
/// across the teardown and released only AFTER the sessions are stopped.
///
/// Self-locking variant, kept unchanged (guard-pinned by
/// `window_lifecycle_guard.rs`). `on_window_closed` already holds the lock
/// for the whole close and uses [`disconnect_orphaned_locked`] instead.
pub async fn disconnect_orphaned(state: &AppState, cluster: &str) {
    let pending = state.pending_connects.lock().await;
    if crate::window::cluster_is_bound(state, cluster) {
        // Bound again meanwhile: keep the connection and every session.
        return;
    }
    teardown_connection(state, cluster).await;
    drop(pending);
}

/// [`disconnect_orphaned`] for a caller that ALREADY holds the
/// `pending_connects` guard (CS-23-2c LOW-1): re-check `cluster_is_bound`
/// then tear down, without re-taking (deadlock) or releasing the lock
/// mid-close. The caller drops the guard only after this completes.
pub async fn disconnect_orphaned_locked(state: &AppState, cluster: &str) {
    if crate::window::cluster_is_bound(state, cluster) {
        // Bound again meanwhile: keep the connection and every session.
        return;
    }
    teardown_connection(state, cluster).await;
}

/// A window was destroyed or its webview reloaded: stop its pending connects
/// and every session it owns, release its registration/binding, and
/// disconnect the cluster if the release orphaned it.
///
/// Every step runs even for an unknown label or a poisoned registry lock
/// (review-23-1 (d)) — no `?`, no early exit. `release_window` reports
/// `Released::default()` in those cases, so no teardown is licensed.
pub async fn on_window_closed(app: &tauri::AppHandle, label: &str, kind: CloseKind) {
    /* Hook contract (guard-pinned): async fn on_window_closed(app, label, kind)
    takes pending_connects ONCE (CS-23-2c LOW-1), then runs
    stop_window_connects_locked -> stop_window_sessions -> release_window ->
    stop_window_sessions (again, review-23-2c MEDIUM) ->
    disconnect_orphaned_locked, in that order and unconditionally — every
    step executes even for an unknown label or a poisoned registry lock
    (review-23-1 (d)). Holding the lock throughout makes the close atomic
    against a concurrent cluster_connect commit: no connect can bind a
    cluster this close is about to orphan, and no start can pass its
    binding re-check after the release; the post-release sweep stops any
    start that registered before it. */
    let state = app.state::<AppState>();
    let mut pending = state.pending_connects.lock().await;
    crate::connect::stop_window_connects_locked(&mut pending, label);
    stop_window_sessions(app, label).await;
    let released = crate::window::release_window(&state, label, kind);
    // Second, idempotent sweep AFTER the release (review-23-2c MEDIUM): start
    // paths do not take pending_connects, so a start that registered between
    // the first sweep and the release passed its binding re-check; once the
    // window is unbound no later start can pass, and this sweep stops any
    // that slipped in. Unbind-then-stop, like cluster_disconnect.
    stop_window_sessions(app, label).await;
    if let Some(cluster) = released.orphaned_cluster() {
        disconnect_orphaned_locked(&state, cluster).await;
    }
    drop(pending);
}
