//! Tauri IPC commands (CS-05, Zone B).
//!
//! Command names are a frozen contract (design.md C2) — the generated TS
//! bindings (`just gen-types`) must not drift.
//!
//! Rules (ARCHITECTURE §5.1): validate every untrusted webview argument at
//! this boundary (empty/oversized → [`IpcError::Invalid`], naming the field);
//! no domain logic here — delegate to `k8x-kube`; a `cluster_id` must already
//! be connected ([`IpcError::NotFound`]) — commands never auto-connect.

use std::sync::Arc;
use std::time::Duration;

use k8x_config::kubeconfig_trust::TrustedEntry;
use k8x_core::echo::not_connected_message;
use k8x_core::window::{ConnectPlan, plan_connect};
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::auth::{ConnectOptions, DEFAULT_CONNECT_TIMEOUT};
use k8x_kube::client::ClusterConnection;
use k8x_kube::kubeconfig::ContextInfo;
use k8x_kube::kubeconfig::sources::TrustedFile;
use k8x_kube::pod_table::{self, DEFAULT_LARGE_LIST_THRESHOLD, PodWatchOptions};
use k8x_kube::resources::{self, ListRequest, PodRow};
use serde::Serialize;
use tauri_specta::Event as _;

use crate::connect::ClusterConnectProgress;
use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Connected-cluster summary sent to the UI (no credentials, no client data).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ClusterDto {
    pub id: String,
    pub context_name: String,
    pub default_namespace: String,
}

/// Boundary caps for untrusted IPC args (design.md threat model;
/// ipc-contract §8.3): context/namespace names are ≤253 chars (RFC 1123
/// label ceiling), label selectors ≤4 KB.
const MAX_CONTEXT_LEN: usize = 253;
const MAX_SELECTOR_LEN: usize = 4096;

/// Subscription ids are short opaque strings (`w-<n>`); cap length to bound the
/// untrusted `resource_unwatch` argument (design.md threat model).
const MAX_SUBSCRIPTION_ID_LEN: usize = 64;

/// Upper bound for one list call (kube 5 has no default read timeout;
/// DEV-WORKFLOW §4.2 — timeouts + resource limits).
const LIST_TIMEOUT: Duration = Duration::from_secs(30);

fn validate_arg(value: &str, field: &str, max_len: usize) -> Result<(), IpcError> {
    if value.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: format!("`{field}` must not be empty — provide a value and retry"),
        });
    }
    if value.chars().count() > max_len {
        return Err(IpcError::Invalid {
            message: format!("`{field}` is too long (max {max_len} chars) — shorten the value and retry"),
        });
    }
    Ok(())
}

fn dto(conn: &ClusterConnection) -> ClusterDto {
    ClusterDto {
        id: conn.cluster_id().as_str().to_owned(),
        context_name: conn.cluster_id().as_str().to_owned(),
        default_namespace: conn.default_namespace().to_owned(),
    }
}

/// Trust-store entry -> loader input (CS-36). Lives here, not in
/// `kubeconfig_sources.rs`, because that file's thin-wrapper lint forbids the
/// digest field name in its code; the conversion has no logic.
pub(crate) fn trusted_file_of(entry: TrustedEntry) -> TrustedFile {
    TrustedFile {
        path: std::path::PathBuf::from(entry.path),
        sha256: entry.sha256,
    }
}

/// Loader output -> trust-store entry (CS-36); `None` when the canonical path
/// is not valid Unicode (it cannot be a store key).
pub(crate) fn trusted_entry_of(file: TrustedFile) -> Option<TrustedEntry> {
    let path = file.path.to_str()?.to_owned();
    Some(TrustedEntry {
        path,
        sha256: file.sha256,
    })
}

/// List kubeconfig contexts: `KUBECONFIG` (kubectl parity) plus the extra
/// sources of CS-36, freshly read through the shared reload gate. Contexts of
/// extra sources carry their `source` label; trust and availability facts
/// come from `kubeconfig_sources_get`.
///
/// # Errors
/// [`IpcError::Invalid`] (static text) when the load timed out.
#[tauri::command]
#[specta::specta]
pub async fn cluster_list_contexts(state: tauri::State<'_, AppState>) -> Result<Vec<ContextInfo>, IpcError> {
    let merged = crate::kubeconfig_sources::load_merged_fresh(&state.settings).await?;
    Ok(merged.contexts)
}

/// Connect to a context (`None` = kubeconfig current-context) and register
/// the connection in app state.
///
/// CS-18b: `window` is injected (TS signature unchanged); a context that runs
/// a credential plugin emits `cluster-connect-progress` to this window, the
/// wait is bounded (120 s) and cancellable via `cluster_connect_cancel`.
///
/// # Errors
/// [`IpcError::Invalid`] on a bad `context` argument; [`IpcError::Auth`] when
/// the context is missing, credentials fail or the login times out;
/// [`IpcError::Cancelled`] when cancelled, superseded or the window reloaded.
#[tauri::command]
#[specta::specta]
pub async fn cluster_connect(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    context: Option<String>,
) -> Result<ClusterDto, IpcError> {
    use tauri::Manager as _;
    if let Some(name) = context.as_deref() {
        validate_arg(name, "context", MAX_CONTEXT_LEN)?;
    }
    let key = context.as_deref().unwrap_or("").to_owned();
    let label = window.label().to_owned();
    let cancelled = || IpcError::Cancelled {
        message: k8x_core::echo::cancelled_connect_message(context.as_deref()),
    };

    // Register (one attempt per window+context); a superseded older attempt
    // loses its sender and resolves `Cancelled`.
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let (ticket, superseded) = state.pending_connects.lock().await.begin(&label, &key, tx);
    drop(superseded);

    // CS-23-2b (OQ-7): with a known context name, probe for a live connection
    // held by ANOTHER bound window BEFORE connecting — reuse it instead of
    // replacing the Arc (which would stale the sharers' sessions). Scoped
    // probe: this guard is NOT named `pending` (the commit section owns that
    // name) and is dropped before connect_with.
    let mut reuse = None;
    if let Some(name) = context.as_deref() {
        let probe = state.pending_connects.lock().await;
        let conns = state.connections.lock().await;
        let shared = crate::window::shares_cluster(&state, &label, name)?;
        if matches!(
            plan_connect(conns.contains_key(name), shared),
            ConnectPlan::ReuseLive
        ) {
            reuse = conns.get(name).cloned();
        }
        drop(conns);
        drop(probe);
    }

    let timeout_secs = u32::try_from(DEFAULT_CONNECT_TIMEOUT.as_secs()).unwrap_or(u32::MAX);
    let progress_window = window.clone();
    let progress_label = label.clone();
    let progress_context = context.clone();
    let on_phase = move |phase| {
        // Best-effort, to the invoking window only; names/phase/seconds only.
        let _ = ClusterConnectProgress {
            context: progress_context.clone(),
            phase,
            timeout_secs,
        }
        .emit_to(&progress_window, progress_label.clone());
    };
    let opts = ConnectOptions {
        timeout: DEFAULT_CONNECT_TIMEOUT,
        limiter: state.connect_limiter.clone(),
    };

    // `rx` resolving (Ok = fired, Err = sender dropped) both mean cancel.
    // A reused live connection skips the network round-trip entirely.
    // CS-36: every connect re-reads the sources (no cached merge) and takes
    // its single-context kubeconfig from `connectable`, the one gate for
    // trust, containment and availability; nothing it returns is reported.
    let attempt = match reuse {
        Some(conn) => Ok(conn),
        None => tokio::select! {
            biased;
            _ = rx => Err(cancelled()),
            r = async {
                let merged = crate::kubeconfig_sources::load_merged_fresh(&state.settings).await?;
                let kc = merged
                    .connectable(context.as_deref())
                    .map_err(crate::kubeconfig_sources::connect_refusal)?;
                drop(merged);
                ClusterConnection::connect_with_kubeconfig(kc, context.as_deref(), &opts, on_phase)
                    .await
                    .map(Arc::new)
                    .map_err(IpcError::from)
            } => r,
        },
    };

    // Finish + commit under the same `pending_connects` lock so a cancel can
    // never race a late success (lock order: pending -> connections -> watches).
    let mut pending = state.pending_connects.lock().await;
    let current = pending.finish(&label, &key, ticket);
    if !current {
        return Err(cancelled());
    }
    let conn = attempt?;
    let mut result = dto(&conn);
    // CS-23: bind in the SAME commit section (pending_connects still held) —
    // never a connection without its window binding.
    let outcome = crate::window::bind_window(&state, &label, &result.id)?;
    // MAJOR-2: shares is evaluated AFTER bind, inside the commit section.
    let shared = crate::window::shares_cluster(&state, &label, &result.id)?;
    // Re-evaluate the plan at commit: state may have changed during connect;
    // a `None` context only learns its id here (OQ-2b-3).
    let mut conns = state.connections.lock().await;
    let plan = plan_connect(conns.contains_key(&result.id), shared);
    let mut replaced = false;
    match plan {
        ConnectPlan::ReuseLive => {
            // Another window bound the cluster meanwhile: keep its registered
            // Arc, discard the fresh connection, report the live one (OQ-2b-7).
            if let Some(live) = conns.get(&result.id) {
                result = dto(live);
            }
        }
        ConnectPlan::ConnectReplace => {
            conns.insert(result.id.clone(), conn.clone());
            replaced = true;
        }
        ConnectPlan::ConnectFresh => {
            conns.insert(result.id.clone(), conn.clone());
        }
    }
    drop(conns);
    if replaced {
        // Reconnect with no sharer: stop the old connection's sessions
        // (single teardown path; still under pending_connects).
        crate::lifecycle::stop_cluster_sessions(&state, &result.id).await;
    }
    // Rebind A -> B (MINOR-1 / OQ-10): stop THIS window's old-cluster sessions,
    // then tear down A if the rebind orphaned it — before releasing pending.
    if outcome.rebound() {
        crate::lifecycle::stop_window_sessions(window.app_handle(), &label).await;
    }
    if let Some(old) = outcome.orphaned_previous() {
        crate::lifecycle::teardown_connection(&state, old).await;
    }
    drop(pending);
    // CS-37 (D-4, OQ-A6): refresh the safe cluster index and remember the
    // kubeconfig cluster name (read-only) so the sync guard never does I/O.
    // Until this runs the guard refuses the context (`unavailable`).
    let _ = crate::safe_cluster::refresh(&state).await;
    // A kubeconfig read error must not record a name-less entry (that would
    // silently disable cluster-name detection): forget the context instead,
    // so the guard refuses it (`unavailable`) until a reconnect (37-2 L-2).
    match crate::safe_cluster::kube_cluster_name(&state.settings, &result.id).await {
        Ok(kube_cluster) => crate::safe_cluster::record_connected(&state, &result.id, kube_cluster),
        Err(_) => crate::safe_cluster::forget_connected(&state, &result.id),
    }
    // CS-23-4e (OQ-9): the title is set from Rust only (the webview has no
    // window permission). `window_title` strips control/bidi/invisible chars
    // and caps the length. Best effort: a failure never fails the connect and
    // nothing is logged (the title carries the context name).
    let _ = window.set_title(&k8x_core::window::window_title(&result.id));
    Ok(result)
}

/// Stop waiting for a pending `cluster_connect` of THIS window for `context`
/// (`None` = the current-context attempt). Idempotent: nothing pending →
/// `Ok(())`. The pending call then rejects with [`IpcError::Cancelled`]; the
/// exec plugin process keeps running until it exits on its own (kube exposes
/// no child handle) — its result is discarded, never registered.
///
/// # Errors
/// [`IpcError::Invalid`] on an empty/oversized `context`.
#[tauri::command]
#[specta::specta]
pub async fn cluster_connect_cancel(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    context: Option<String>,
) -> Result<(), IpcError> {
    if let Some(name) = context.as_deref() {
        validate_arg(name, "context", MAX_CONTEXT_LEN)?;
    }
    let key = context.as_deref().unwrap_or("");
    // Only this window's attempt; dropping the sender cancels it. Idempotent.
    let handle = state.pending_connects.lock().await.cancel(window.label(), key);
    drop(handle);
    Ok(())
}

/// Drop a connection (webview-side "disconnect"; sessions are Rust-owned).
///
/// # Errors
/// [`IpcError::Invalid`] on an empty id; [`IpcError::NotFound`] when the
/// cluster is not connected.
#[tauri::command]
#[specta::specta]
pub async fn cluster_disconnect(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
) -> Result<(), IpcError> {
    use tauri::Manager as _;
    validate_arg(&cluster_id, "cluster_id", MAX_CONTEXT_LEN)?;
    // CS-23 (review 23-1 (c)): resolve + unbind atomically under ONE windows
    // lock; a foreign cluster id fails closed and changes nothing.
    let released = crate::window::disconnect_window(&state, &window, &cluster_id)?;
    // CS-23-4e (OQ-23-4-5): the window is unbound again, so its title goes
    // back to the plain app name (best effort, nothing logged).
    let _ = window.set_title(&k8x_core::window::window_title(""));
    // Stop THIS window's sessions (its UI left the cluster); other windows'
    // sessions are never touched. A window has at most one binding, so all
    // of its sessions belong to this cluster (OQ-2b-1).
    crate::lifecycle::stop_window_sessions(window.app_handle(), window.label()).await;
    if !released.cluster_orphaned {
        // Another window still holds this cluster: keep the connection and
        // every session on it.
        return Ok(());
    }
    // MAJOR-1: the orphan decision above may race a concurrent connect of
    // another window; re-check under pending_connects (bindings change only
    // under it), then remove + stop BEFORE releasing the lock.
    let pending = state.pending_connects.lock().await;
    if crate::window::cluster_is_bound(&state, &cluster_id) {
        // Bound again meanwhile: keep the connection and every session.
        return Ok(());
    }
    let removed = state.connections.lock().await.remove(&cluster_id);
    if removed.is_none() {
        return Err(IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        });
    }
    crate::lifecycle::stop_cluster_sessions(&state, &cluster_id).await;
    drop(pending);
    Ok(())
}

/// Snapshot of currently connected clusters — **infallible** by contract
/// (design.md frozen, feature B10: no `Result`; reading an in-memory
/// snapshot cannot fail).
///
/// Note: the design.md sketch shows `state: tauri::State<'_, AppState>`, but
/// tauri 2 rejects async commands that take references without returning
/// `Result` (`AsyncCommandMustReturnResult`). `AppHandle` is the owned,
/// wire-identical injection mechanism — same command name, no arguments,
/// plain `Vec<ClusterDto>` return (bindings: `Promise<ClusterDto[]>`).
#[tauri::command]
#[specta::specta]
pub async fn cluster_list(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Vec<ClusterDto> {
    use tauri::Manager as _;
    let state = app.state::<AppState>();
    let all: Vec<String> = state.connections.lock().await.keys().cloned().collect();
    let visible = crate::window::visible_clusters(&state, window.label(), &all);
    let conns = state.connections.lock().await;
    visible
        .iter()
        .filter_map(|id| conns.get(id).map(|c| dto(c)))
        .collect()
}

/// List pods of a connected cluster (`namespace` `None` → context default).
///
/// The state lock is released before the API call (a hung API server or
/// exec plugin must not block other commands) and the call is bounded by
/// [`LIST_TIMEOUT`].
///
/// # Errors
/// [`IpcError::Invalid`] on bad arguments; [`IpcError::NotFound`] when the
/// cluster is not connected; [`IpcError::K8s`] on API failures (RBAC hint).
#[tauri::command]
#[specta::specta]
pub async fn resource_list_pods(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: Option<String>,
    label_selector: Option<String>,
) -> Result<Vec<PodRow>, IpcError> {
    validate_arg(&cluster_id, "cluster_id", MAX_CONTEXT_LEN)?;
    // CS-23 F1: the window's binding is the authority; the client id is only
    // a claim (mismatch → static error, never another window's cluster).
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    if let Some(ns) = namespace.as_deref() {
        // RFC 1123 label: the value ends up in the API URL path unencoded.
        resources::validate_namespace(ns).map_err(IpcError::from)?;
    }
    if let Some(sel) = label_selector.as_deref() {
        validate_arg(sel, "label_selector", MAX_SELECTOR_LEN)?;
    }

    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;

    let request = ListRequest {
        namespace,
        all_namespaces: false,
        label_selector,
        field_selector: None,
        limit: None,
    };
    match tokio::time::timeout(LIST_TIMEOUT, resources::list_pod_rows(&conn, &request)).await {
        Ok(result) => result.map_err(IpcError::from),
        Err(_elapsed) => Err(IpcError::from(K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "timeout".to_owned(),
            hint: format!(
                "no response from the API server within {}s — check VPN/proxy, cluster health, \
                 or a pending exec-plugin login, then Refresh",
                LIST_TIMEOUT.as_secs()
            ),
        })),
    }
}

/// Subscribe to live pod rows (CS-06). Rows arrive as `watch-batch` events
/// emitted to the invoking window; the initial list is part of the stream
/// (`resyncStart` … `resyncDone`) — no separate `resource_list_pods` call.
///
/// Validation (boundary, untrusted — all fields of [`crate::watch::WatchPodsRequest`]): `cluster_id` non-empty ≤253;
/// `namespace` RFC 1123 (`validate_namespace`); `namespace` with
/// `all_namespaces = true` → `invalid`; selectors via `validate_selector`
/// (blank/oversized/control chars → `invalid`; the UI sends `null`, never "").
/// Cluster must be connected (`notFound`, never auto-connect). Per-cluster
/// subscription cap → `invalid`.
///
/// # Errors
/// [`IpcError::Invalid`] / [`IpcError::NotFound`] synchronously; API errors
/// arrive later as `status: failed` in the event stream.
#[tauri::command]
#[specta::specta]
pub async fn resource_watch_pods(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: crate::watch::WatchPodsRequest,
) -> Result<crate::watch::WatchHandle, IpcError> {
    use tauri::Manager as _;

    // --- boundary validation (untrusted; before any lock/spawn/network) ---
    validate_arg(&request.cluster_id, "cluster_id", MAX_CONTEXT_LEN)?;
    if request.namespace.is_some() && request.all_namespaces {
        return Err(IpcError::Invalid {
            message: "namespace and allNamespaces are mutually exclusive — set only one".to_owned(),
        });
    }
    if let Some(ns) = request.namespace.as_deref() {
        // RFC 1123 label: the value ends up in the API URL path unencoded.
        resources::validate_namespace(ns).map_err(IpcError::from)?;
    }
    if let Some(sel) = request.label_selector.as_deref() {
        pod_table::validate_selector("label_selector", sel).map_err(IpcError::from)?;
    }
    if let Some(sel) = request.field_selector.as_deref() {
        pod_table::validate_selector("field_selector", sel).map_err(IpcError::from)?;
    }

    // CS-23 F1: resolve the claim against this window's binding BEFORE any
    // connection/session lookup (the client id never selects the cluster).
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;

    // Cluster must already be connected (never auto-connect). Clone the Arc and
    // release the lock before spawning (a hung API server must not block us).
    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;

    let req = ListRequest {
        namespace: request.namespace.clone(),
        all_namespaces: request.all_namespaces,
        label_selector: request.label_selector.clone(),
        field_selector: request.field_selector.clone(),
        limit: None,
    };
    let opts = PodWatchOptions {
        threshold: DEFAULT_LARGE_LIST_THRESHOLD,
        allow_large: request.allow_large,
    };
    // CS-06b-2a: opt-in labels (`-L` / `--show-labels`); absent → false.
    let include_labels = request.include_labels;

    let app = window.app_handle().clone();
    let window_label = window.label().to_owned();

    // Spawn the feed task first so the registry has an abort handle, but gate
    // it on `go`: it does no network work until the subscription is
    // registered. On a cap/disconnect rejection `go_tx` drops → the feed
    // returns without a single request (security-review HIGH-1).
    let (tx, rx) = tokio::sync::mpsc::channel(256);
    let (res_tx, res_rx) = tokio::sync::oneshot::channel();
    let (go_tx, go_rx) = tokio::sync::oneshot::channel::<()>();
    let conn_check = Arc::clone(&conn);
    let feed_conn = conn;
    let feed_req = req;
    let feed = tauri::async_runtime::spawn(async move {
        if go_rx.await.is_err() {
            return; // rejected before registration — never touch the network
        }
        let result = pod_table::watch_pod_table_with(&feed_conn, &feed_req, opts, include_labels, tx).await;
        // res_tx drops if the pump already went away (RecvErr → `stopped`).
        let _ = res_tx.send(result);
    });

    // Reserve the subscription id (enforces the per-cluster cap). Lock order:
    // watches → connections (no other path nests them). Re-check under the
    // watches lock that the same connection is still registered AND this
    // window is still bound to the cluster (CS-23-2c MEDIUM-1), so a
    // concurrent disconnect/reconnect/rebind cannot leave an orphan feed
    // (security-review LOW-1): every teardown unbinds before (or, for a window
    // close, also after) its stop sweep — a start passing both checks is
    // always visible to a later stop.
    let subscription_id = {
        let mut reg = state.watches.lock().await;
        let still_connected = state
            .connections
            .lock()
            .await
            .get(&cluster_id)
            .is_some_and(|c| Arc::ptr_eq(c, &conn_check))
            && crate::window::window_is_bound(&state, &window_label, &cluster_id);
        if !still_connected {
            feed.abort();
            return Err(IpcError::NotFound {
                message: not_connected_message(&cluster_id),
            });
        }
        reg.insert(
            &cluster_id,
            crate::state::WatchEntry {
                feed,
                window_label: window_label.clone(),
            },
        )
    }
    .map_err(IpcError::from)?;
    drop(conn_check);

    // Spawn the IPC pump off the command path.
    let ctx = crate::watch::PumpContext {
        app,
        window_label,
        cluster_id,
        subscription_id: subscription_id.clone(),
    };
    tauri::async_runtime::spawn(crate::watch::run_pump(ctx, rx, res_rx));
    // Registered + pump running → let the feed start.
    let _ = go_tx.send(());

    Ok(crate::watch::WatchHandle { subscription_id })
}

/// Unsubscribe (idempotent: unknown/ended id → `Ok(())`). Aborts the Rust
/// watch task; no further `watch-batch` for that id after this returns
/// (except at most one already-queued batch — the UI ignores unknown ids).
///
/// # Errors
/// [`IpcError::Invalid`] on an empty/oversized id.
#[tauri::command]
#[specta::specta]
pub async fn resource_unwatch(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    subscription_id: String,
) -> Result<(), IpcError> {
    // CS-23 F1: only the OWNING window may unsubscribe. NIT-2: a foreign id
    // looks exactly like an unknown one (same Ok(())) — no existence oracle.
    validate_arg(&subscription_id, "subscription_id", MAX_SUBSCRIPTION_ID_LEN)?;
    // Owner check under the registry lock (same pattern as `logs_stop`);
    // remove is idempotent: unknown/ended/foreign id → None → Ok(()).
    let entry = {
        let mut reg = state.watches.lock().await;
        match reg.get(&subscription_id) {
            Some(e) if e.window_label == window.label() => reg.remove(&subscription_id),
            _ => None,
        }
    };
    if let Some(entry) = entry {
        // Aborting the feed cascades to the pump (channel closes → the pump
        // emits a best-effort `stopped` the UI ignores for an unknown id).
        entry.feed.abort();
    }
    Ok(())
}

/// API server version of a connected cluster for the banner segment
/// (CS-18a). Bounded by [`k8x_kube::version::VERSION_TIMEOUT`]; the result is
/// sanitized in `k8x-kube` (untrusted cluster data).
///
/// Rules (design.md §Rust — frozen): `cluster_id` validated (`validate_arg`,
/// ≤253); not connected → [`IpcError::NotFound`] (never auto-connect); clone
/// the `Arc<ClusterConnection>` and release the lock before the network call.
///
/// # Errors
/// [`IpcError::Invalid`] / [`IpcError::NotFound`]; [`IpcError::K8s`] on API,
/// transport or timeout failures (sanitized — never a response body).
#[tauri::command]
#[specta::specta]
pub async fn cluster_server_version(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
) -> Result<k8x_kube::version::ServerVersion, IpcError> {
    validate_arg(&cluster_id, "cluster_id", MAX_CONTEXT_LEN)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    // Clone the Arc and release the lock BEFORE the network call (a hung API
    // server or exec plugin must not block other commands).
    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;
    k8x_kube::version::server_version(&conn, k8x_kube::version::VERSION_TIMEOUT)
        .await
        .map_err(IpcError::from)
}
