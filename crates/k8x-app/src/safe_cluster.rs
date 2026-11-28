//! Safe cluster app wiring (CS-37 slice 37-2, Zone B). Frozen contract:
//! openspec/changes/cs-37-safe-cluster/design.md §3 — the guard decision
//! lives in `k8x_config::safe_cluster` (Zone A, pure, tested there); the
//! command inventory is pinned by `crates/k8x-config/tests/safe_cluster_guard.rs`
//! (this crate has no tests).
//!
//! Rules (implementer):
//! - the guard is a SYNC read of [`SafeClusterIndex`] (no file I/O, no await):
//!   a missing context entry, an unloaded index or a poisoned lock refuses
//!   (`unavailable`) — fail closed;
//! - the guard is called right after `resolve_cluster(` in every write command
//!   and checks the RESOLVED id, never the client claim;
//! - the three commands act on a context NAME (Settings edits any kubeconfig
//!   context), are never guarded themselves (turning the flag off must stay
//!   possible) and are settings-only: no `resolve_cluster`;
//! - weakening (safe → not safe) audits BEFORE the write and aborts when the
//!   audit fails; strengthening writes first and audits best effort (OQ-A4);
//! - tracing: outcome only — never a context name, never file content.

use std::collections::HashMap;
use std::sync::{Arc, PoisonError};

use k8x_config::ConfigError;
use k8x_config::safe_cluster::{
    SafeAuditEvent, SafeAuditVia, SafeClusterAuditRecord, SafeClusterConfig, SafeClusterList,
    SafeClusterLoad, SafeClusterReason, SafeClusterRefusal, SafeClusterSetRequest, build_list, evaluate,
    load_safe_cluster, set_safe_cluster_auto_detect, set_safe_cluster_override, validate_context_name,
};
use k8x_core::K8xError;

use crate::ipc_error::IpcError;
use crate::settings::{SettingsHandle, SettingsState};
use crate::state::AppState;

/// Last loaded `safeCluster.*` config plus the kubeconfig cluster name of
/// every connected context (design D-4).
#[derive(Debug, Default)]
pub struct SafeClusterIndex {
    /// `None` until the first load (guard refuses: `unavailable`).
    load: Option<SafeClusterLoad>,
    /// Connected context → kubeconfig cluster name captured at connect.
    clusters: HashMap<String, Option<String>>,
}

/// `(context name, kubeconfig cluster name)` pairs.
type ContextPairs = Vec<(String, Option<String>)>;

/// The write guard (sync, no I/O). `Ok` only when the context is known, the
/// config loaded and valid, and the cluster not safe.
///
/// # Errors
/// [`IpcError::SafeCluster`] (`flagged` / `configInvalid` / `unavailable`).
pub(crate) fn require_writable(state: &AppState, cluster_id: &str) -> Result<(), IpcError> {
    let Ok(index) = state.safe_cluster.lock() else {
        return Err(unavailable(cluster_id));
    };
    let Some(kube_cluster) = index.clusters.get(cluster_id) else {
        return Err(unavailable(cluster_id));
    };
    k8x_config::safe_cluster::require_writable(index.load.as_ref(), cluster_id, kube_cluster.as_deref())
        .map_err(IpcError::from)
}

fn unavailable(cluster_id: &str) -> IpcError {
    IpcError::from(SafeClusterRefusal {
        context_name: cluster_id.to_owned(),
        reason: SafeClusterReason::Unavailable,
    })
}

/// Post-registration re-check (review 37-2 M-2) for `terminal_open` /
/// `pod_exec_open`: called AFTER the new session is registered. A flag-on
/// publishes the new index BEFORE its teardown scans the session maps, so
/// either the teardown sees the session or this re-check sees the flag. On
/// `Err` the caller closes the session and returns this refusal.
///
/// # Errors
/// As [`require_writable`].
pub(crate) fn recheck_writable_after_register(state: &AppState, cluster_id: &str) -> Result<(), IpcError> {
    require_writable(state, cluster_id)
}

/// Remember the kubeconfig cluster name of a freshly connected context
/// (called from `cluster_connect`; a reconnect refreshes it).
pub(crate) fn record_connected(state: &AppState, context_name: &str, kube_cluster: Option<String>) {
    let mut index = state.safe_cluster.lock().unwrap_or_else(PoisonError::into_inner);
    index.clusters.insert(context_name.to_owned(), kube_cluster);
}

/// Drop the recorded cluster name of a context whose kubeconfig could not be
/// read at connect (review 37-2 L-2): the guard then refuses it
/// (`unavailable`) instead of judging it by a stale or missing name.
pub(crate) fn forget_connected(state: &AppState, context_name: &str) {
    let mut index = state.safe_cluster.lock().unwrap_or_else(PoisonError::into_inner);
    index.clusters.remove(context_name);
}

/// Re-read `safeCluster.*` into the index and return it. No per-user
/// directory ⇒ defaults (auto-detect on); a failed task ⇒ `Invalid` (fail
/// closed).
///
/// Invariant (review 37-2 M-1): `store_load` runs while the settings
/// `write_lock` is STILL HELD — the guard is returned from the blocking task
/// and dropped only after the store, so a concurrent set (which stores under
/// the same lock) can never be overwritten by this read.
pub(crate) async fn refresh(state: &AppState) -> SafeClusterLoad {
    let handle = state.settings.handle();
    let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;
    let joined = tauri::async_runtime::spawn_blocking(move || {
        let held = guard;
        let load = match handle.store() {
            Some(store) => load_safe_cluster(store),
            None => SafeClusterLoad::Loaded(SafeClusterConfig::default()),
        };
        (held, load)
    })
    .await;
    match joined {
        Ok((held, load)) => {
            store_load(state, load.clone());
            drop(held);
            load
        }
        Err(_) => {
            // The guard died with the task; `Invalid` fails closed, so this
            // store can never weaken a concurrent one.
            store_load(state, SafeClusterLoad::Invalid);
            SafeClusterLoad::Invalid
        }
    }
}

/// Must be called with the settings `write_lock` held (M-1).
fn store_load(state: &AppState, load: SafeClusterLoad) {
    let mut index = state.safe_cluster.lock().unwrap_or_else(PoisonError::into_inner);
    index.load = Some(load);
}

/// Kubeconfig cluster name of `context_name`, read from the SAME merged view
/// the app connects with (base `KUBECONFIG` + CS-36 extra sources, fresh, no
/// cache): `Ok(None)` when the context is listed without a cluster name.
///
/// # Errors
/// [`IpcError`] when the merged load times out or its task dies, or when the
/// context is not in the merged view (review 37-2 L-2 / CS-36 G2: the caller
/// then forgets the context and the guard fails closed — a missing context is
/// never recorded name-less, which would silently disable cluster-name
/// detection).
pub(crate) async fn kube_cluster_name(
    settings: &SettingsState,
    context_name: &str,
) -> Result<Option<String>, IpcError> {
    let merged = crate::kubeconfig_sources::load_merged_fresh(settings).await?;
    merged
        .kube_cluster_for(context_name)
        .ok_or_else(context_not_listed)
}

/// Every context of the merged view (base + extra sources) with its
/// kubeconfig cluster name, freshly read.
///
/// # Errors
/// [`IpcError::Invalid`] (static text) when the merged load timed out.
async fn merged_pairs(settings: &SettingsState) -> Result<ContextPairs, IpcError> {
    crate::kubeconfig_sources::load_merged_fresh(settings)
        .await
        .map(|merged| merged.context_clusters())
}

/// Connected contexts known to the index (covers contexts that are connected
/// but no longer in the kubeconfig).
fn connected_pairs(state: &AppState) -> ContextPairs {
    let index = state.safe_cluster.lock().unwrap_or_else(PoisonError::into_inner);
    index
        .clusters
        .iter()
        .map(|(name, cluster)| (name.clone(), cluster.clone()))
        .collect()
}

/// `pairs` first (their order and cluster names win), then the `extra`
/// contexts not already present.
fn merge_pairs(mut pairs: ContextPairs, extra: &[(String, Option<String>)]) -> ContextPairs {
    for (name, cluster) in extra {
        if !pairs.iter().any(|(n, _)| n == name) {
            pairs.push((name.clone(), cluster.clone()));
        }
    }
    pairs
}

fn config_error(err: ConfigError) -> IpcError {
    IpcError::from(K8xError::from(err))
}

fn context_not_listed() -> IpcError {
    IpcError::Invalid {
        message: "the context is no longer in the kubeconfig list — reload the list and reconnect".to_owned(),
    }
}

fn task_failed() -> IpcError {
    IpcError::Invalid {
        message: "the safe cluster task failed unexpectedly — retry".to_owned(),
    }
}

fn no_directory_error() -> IpcError {
    IpcError::Config {
        path: "settings".to_owned(),
        message: "no per-user settings directory".to_owned(),
    }
}

fn config_invalid_error() -> IpcError {
    IpcError::Config {
        path: "settings".to_owned(),
        message: "the safeCluster settings are invalid — fix settings.json and retry".to_owned(),
    }
}

fn audit_failed_error() -> IpcError {
    IpcError::Config {
        path: "audit".to_owned(),
        message: "the change could not be recorded in the audit log — nothing was changed".to_owned(),
    }
}

/// Every kubeconfig context with its safe state (settings-only; no
/// `resolve_cluster`, no connection needed).
///
/// # Errors
/// [`IpcError::Invalid`] when the blocking task dies.
#[tauri::command]
#[specta::specta]
pub async fn safe_cluster_list(state: tauri::State<'_, AppState>) -> Result<SafeClusterList, IpcError> {
    let known = connected_pairs(&state);
    // Display only: a failed load lists the connected contexts (as before).
    let pairs = merged_pairs(&state.settings).await.unwrap_or_default();
    let load = refresh(&state).await;
    tracing::debug!(outcome = "ok", "safe_cluster_list");
    Ok(build_list(&load, &merge_pairs(pairs, &known)))
}

/// Set (`safe = Some`) or reset to auto (`None`) the override of one context.
///
/// # Errors
/// [`IpcError::Config`] (invalid name, cap, invalid config, audit failure,
/// I/O); [`IpcError::Invalid`] when the blocking task dies.
#[tauri::command]
#[specta::specta]
pub async fn safe_cluster_set(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    request: SafeClusterSetRequest,
) -> Result<SafeClusterList, IpcError> {
    validate_context_name(&request.context_name).map_err(config_error)?;
    let change = Change::Override {
        name: request.context_name,
        value: request.safe,
    };
    run_change(&app, &state, change).await
}

/// Switch the global `safeCluster.autoDetect`; overrides are never touched.
///
/// # Errors
/// As [`safe_cluster_set`] (no name validation).
#[tauri::command]
#[specta::specta]
pub async fn safe_cluster_set_auto_detect(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    enabled: bool,
) -> Result<SafeClusterList, IpcError> {
    run_change(&app, &state, Change::AutoDetect(enabled)).await
}

enum Change {
    Override { name: String, value: Option<bool> },
    AutoDetect(bool),
}

/// Result of one applied change, produced under the settings write lock.
struct Applied {
    cfg: SafeClusterConfig,
    list: SafeClusterList,
    /// Contexts that were not safe before and are now (D-6 teardown).
    became_safe: Vec<String>,
}

/// Shared set flow: write lock → compute effective changes → audit/write →
/// refresh the index → teardown → broadcast (design §3.1).
async fn run_change(
    app: &tauri::AppHandle,
    state: &tauri::State<'_, AppState>,
    change: Change,
) -> Result<SafeClusterList, IpcError> {
    let known = connected_pairs(state);
    // Read the merged sources BEFORE the settings write lock (the load takes
    // the shared reload gate, never the write lock). A failed load aborts the
    // change: weakening/audit decisions need every context's cluster name.
    let kube = merged_pairs(&state.settings).await?;
    let handle = state.settings.handle();
    // Owned guard moved into the blocking closure (like `config_set`): held
    // across load-modify-write AND the index refresh below.
    let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;
    let done = tauri::async_runtime::spawn_blocking(move || {
        let held = guard;
        let result = apply_change(&handle, &known, kube, &change);
        (held, result)
    })
    .await
    .map_err(|_| task_failed())?;
    let (held, result) = done;
    let applied = match result {
        Ok(applied) => applied,
        Err(err) => {
            drop(held);
            tracing::debug!(outcome = "error", "safe_cluster_set");
            return Err(err);
        }
    };
    // Index first (new writes see the new state), then release the lock.
    store_load(state, SafeClusterLoad::Loaded(applied.cfg));
    drop(held);
    for context in &applied.became_safe {
        teardown_context(state, context).await;
    }
    crate::settings::emit_safe_cluster_changed(app);
    tracing::debug!(
        outcome = "ok",
        torn_down = applied.became_safe.len(),
        "safe_cluster_set"
    );
    Ok(applied.list)
}

/// BLOCKING; runs under the settings write lock.
fn apply_change(
    handle: &SettingsHandle,
    known: &[(String, Option<String>)],
    kube: ContextPairs,
    change: &Change,
) -> Result<Applied, IpcError> {
    let store = handle.store().ok_or_else(no_directory_error)?;
    let SafeClusterLoad::Loaded(old_cfg) = load_safe_cluster(store) else {
        return Err(config_invalid_error());
    };
    // Effective-change decisions (teardown, weakening, audit) use the cluster
    // names the GUARD uses: connected contexts first (review 37-2 L-1).
    let mut pairs = merge_pairs(known.to_vec(), &kube);
    // The returned list keeps the `safe_cluster_list` order (kubeconfig first).
    let mut list_pairs = merge_pairs(kube, known);
    if let Change::Override { name, .. } = change {
        if !pairs.iter().any(|(n, _)| n == name) {
            pairs.push((name.clone(), None));
        }
        if !list_pairs.iter().any(|(n, _)| n == name) {
            list_pairs.push((name.clone(), None));
        }
    }

    // The config as it would be after the write, to compute effective changes.
    let mut next_cfg = old_cfg.clone();
    match change {
        Change::Override {
            name,
            value: Some(flag),
        } => {
            next_cfg.overrides.insert(name.clone(), *flag);
        }
        Change::Override { name, value: None } => {
            next_cfg.overrides.remove(name);
        }
        Change::AutoDetect(enabled) => next_cfg.auto_detect = *enabled,
    }
    let mut became_safe = Vec::new();
    let mut weakening = false;
    for (name, cluster) in &pairs {
        let before = evaluate(&old_cfg, name, cluster.as_deref()).safe;
        let after = evaluate(&next_cfg, name, cluster.as_deref()).safe;
        if !before && after {
            became_safe.push(name.clone());
        }
        if before && !after {
            weakening = true;
        }
    }

    // One audit line per effective change (D-7); none for a no-op.
    let record = match change {
        Change::Override { name, value } => {
            let cluster = pairs
                .iter()
                .find(|(n, _)| n == name)
                .and_then(|(_, c)| c.as_deref());
            let before = evaluate(&old_cfg, name, cluster).safe;
            let after = evaluate(&next_cfg, name, cluster).safe;
            (before != after).then(|| SafeClusterAuditRecord {
                event: audit_event(after),
                context: Some(name.as_str()),
                via: if value.is_some() {
                    SafeAuditVia::Manual
                } else {
                    SafeAuditVia::Reset
                },
            })
        }
        Change::AutoDetect(enabled) => (*enabled != old_cfg.auto_detect).then_some(SafeClusterAuditRecord {
            event: audit_event(*enabled),
            context: None,
            via: SafeAuditVia::AutoDetect,
        }),
    };

    // Weakening: audit FIRST and abort when it cannot be recorded.
    if weakening
        && let Some(rec) = &record
        && !crate::audit_sink::append_safe_cluster_audit(rec)
    {
        return Err(audit_failed_error());
    }
    let cfg = match change {
        Change::Override { name, value } => set_safe_cluster_override(store, name, *value),
        Change::AutoDetect(enabled) => set_safe_cluster_auto_detect(store, *enabled),
    }
    .map_err(config_error)?;
    // Strengthening: audit after the write, best effort (a full disk must
    // never leave the user less protected).
    if !weakening && let Some(rec) = &record {
        let _ = crate::audit_sink::append_safe_cluster_audit(rec);
    }
    let list = build_list(&SafeClusterLoad::Loaded(cfg.clone()), &list_pairs);
    Ok(Applied {
        cfg,
        list,
        became_safe,
    })
}

fn audit_event(safe_after: bool) -> SafeAuditEvent {
    if safe_after {
        SafeAuditEvent::Set
    } else {
        SafeAuditEvent::Clear
    }
}

/// D-6: a context became safe — close its pod execs, terminals and revoke
/// pending tickets. Port-forwards, watches and logs stay; in-flight requests
/// are not recalled. Idempotent.
async fn teardown_context(state: &AppState, context: &str) {
    crate::pod_exec::stop_cluster_pod_execs(state, context).await;
    crate::terminal::stop_cluster_terminals(state, context).await;
    crate::manifest::stop_cluster_manifest_tickets(state, context).await;
    crate::multidoc::stop_cluster_multidoc_tickets(state, context).await;
    crate::helm::stop_cluster_helm_tickets(state, context).await;
    crate::mutation::stop_cluster_mutation_confirms(state, context).await;
    crate::workload::stop_cluster_drains(state, context).await;
}
