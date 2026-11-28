//! `k8x-app` — Tauri shell (PLAN §5, ARCHITECTURE §3).
//!
//! P0 scope: window bootstrap + IPC spike (DECISIONS #4):
//! every command/event type is defined once in Rust with `specta` and the
//! TypeScript bindings are generated into `ui/src/lib/bindings.ts` by
//! `just gen-types` (bin target — see note at the bottom of this file).
//! CI therefore fails when Rust types and TS bindings drift apart.
//!
//! Ground rules for this crate (Zone B, capabilities = Zone A):
//! - validate every IPC input at the boundary (`K8xError::IpcValidation`);
//! - no domain logic here — delegate to domain crates;
//! - no secret ever crosses IPC unredacted.

pub mod audit_sink;
pub mod commands;
pub mod config_data;
pub mod connect;
pub mod discovery;
pub mod helm;
pub mod inspect;
pub mod ipc_error;
pub mod kubeconfig_sources;
pub mod layout;
pub mod lifecycle;
pub mod logs;
pub mod manifest;
pub mod metrics;
pub mod multidoc;
pub mod mutation;
pub mod object_view;
pub mod pod_env;
pub mod pod_exec;
pub mod port_forward;
pub mod safe_cluster;
pub mod schema;
pub mod secret_reveal;
pub mod service_endpoints;
pub mod settings;
pub mod state;
pub mod terminal;
pub mod topology;
pub mod watch;
pub mod window;
pub mod workload;

use serde::Serialize;
use specta::Type;
use state::AppState;
use tauri_specta::{Builder, Event, collect_commands, collect_events};

/// Static app metadata — the first end-to-end IPC contract.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    /// True until the P0 scaffold is replaced by the real workbench.
    pub scaffold: bool,
}

#[tauri::command]
#[specta::specta]
fn app_info() -> AppInfo {
    AppInfo {
        name: "k8x".to_owned(),
        version: env!("CARGO_PKG_VERSION").to_owned(),
        scaffold: true,
    }
}

/// Emitted once when the workbench is ready (drives splash/telemetry timing).
#[derive(Debug, Clone, Serialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct AppReady {
    pub version: String,
}

/// Single place wiring commands + events for both runtime and TS export.
pub fn specta_builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new()
        .commands(collect_commands![
            app_info,
            commands::cluster_list_contexts,
            commands::cluster_connect,
            commands::cluster_connect_cancel,
            commands::cluster_disconnect,
            commands::cluster_list,
            commands::resource_list_pods,
            commands::resource_watch_pods,
            commands::resource_unwatch,
            commands::cluster_server_version,
            kubeconfig_sources::kubeconfig_sources_get,
            kubeconfig_sources::kubeconfig_source_add,
            kubeconfig_sources::kubeconfig_source_remove,
            kubeconfig_sources::kubeconfig_source_trust,
            kubeconfig_sources::kubeconfig_source_untrust,
            kubeconfig_sources::kubeconfig_source_program_detail,
            kubeconfig_sources::kubeconfig_source_create_from_paste,
            logs::logs_start,
            logs::logs_ack,
            logs::logs_stop,
            logs::resource_pod_containers,
            inspect::resource_describe_pod,
            metrics::resource_pod_usage,
            metrics::resource_pod_usage_list,
            metrics::resource_node_usage_list,
            metrics::prometheus_discover,
            metrics::resource_pod_history,
            discovery::resource_discover,
            discovery::resource_list_table,
            inspect::resource_events,
            inspect::resource_describe_pod_spec,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_ack,
            terminal::terminal_close,
            pod_exec::pod_exec_open,
            pod_exec::pod_exec_write,
            pod_exec::pod_exec_resize,
            pod_exec::pod_exec_ack,
            pod_exec::pod_exec_close,
            port_forward::port_forward_start,
            port_forward::port_forward_stop,
            port_forward::port_forward_list,
            port_forward::service_port_forward_start,
            manifest::resource_manifest_view,
            manifest::resource_manifest_dry_run,
            manifest::resource_manifest_apply,
            object_view::resource_object_view,
            object_view::resource_object_events,
            config_data::resource_configmap_data,
            config_data::resource_secret_keys,
            config_data::resource_pod_config_refs,
            pod_env::resource_pod_environment,
            service_endpoints::resource_service_endpoints,
            secret_reveal::secret_reveal,
            schema::resource_schema,
            mutation::resource_mutation_access,
            mutation::resource_mutation_prepare,
            mutation::resource_mutation_execute,
            workload::workload_rollout_status,
            workload::workload_rollout_history,
            workload::workload_ops_access,
            workload::node_drain_prepare,
            workload::node_drain_execute,
            workload::node_drain_cancel,
            settings::config_get,
            settings::config_set,
            settings::config_reset,
            window::window_open,
            window::window_take_intent,
            layout::layout_get,
            layout::layout_save,
            layout::layout_reload,
            layout::layout_reset,
            layout::layout_pop_out,
            layout::layout_redock,
            layout::layout_take_seed,
            multidoc::manifest_docs_dry_run,
            multidoc::manifest_docs_apply,
            topology::topology_get,
            helm::helm_releases_list,
            helm::helm_release_history,
            helm::helm_release_values,
            helm::helm_release_manifest,
            helm::helm_mutation_prepare,
            helm::helm_mutation_execute,
            safe_cluster::safe_cluster_list,
            safe_cluster::safe_cluster_set,
            safe_cluster::safe_cluster_set_auto_detect
        ])
        .events(collect_events![
            AppReady,
            watch::WatchBatch,
            connect::ClusterConnectProgress,
            settings::ConfigChanged,
            settings::SafeClusterChanged
        ])
}

/// Boot the Tauri application. Fatal startup errors exit with code 1
/// (application boundary — the only place `process::exit` is acceptable).
pub fn run() {
    let builder = specta_builder();
    // CS-23 (review-23-2c OQ-2c-7): register `main` BEFORE the Tauri builder
    // exists, so no page-load event for `main` can ever precede its
    // registration — its first `Started` is always seen as the initial load
    // (accurate `loaded`), every later one as a reload. Failure is a static
    // startup error (no names logged).
    let state = AppState::default();
    if crate::window::register_main(&state).is_err() {
        eprintln!("k8x failed to start: the main window could not be registered");
        std::process::exit(1);
    }
    let result = tauri::Builder::default()
        .manage(state)
        .invoke_handler(builder.invoke_handler())
        // Security-review MEDIUM-1 + CS-23-2b: a reload (Ctrl+R/F5) or a
        // destroyed window never runs React cleanup — Rust stops everything
        // that webview owns, releases its cluster binding (reload keeps the
        // registration, fail-closed unbound) and disconnects the cluster if
        // it was orphaned. Both hooks delegate to lifecycle::on_window_closed.
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                use tauri::Manager as _;
                let app = webview.app_handle().clone();
                let label = webview.label().to_owned();
                // CS-23-2c LOW-2: the FIRST page load of a window is not a
                // reload — keep a pre-bound binding (23-3 new-window flow).
                // Every later Started event is a reload: fail-closed teardown.
                let reload = window::note_page_load_started(&app.state::<AppState>(), &label);
                if reload {
                    tauri::async_runtime::spawn(async move {
                        lifecycle::on_window_closed(&app, &label, k8x_core::window::CloseKind::Reload).await;
                    });
                }
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                use tauri::Manager as _;
                let app = window.app_handle().clone();
                let label = window.label().to_owned();
                tauri::async_runtime::spawn(async move {
                    lifecycle::on_window_closed(&app, &label, k8x_core::window::CloseKind::Destroyed).await;
                });
            }
        })
        .setup(move |app| {
            builder.mount_events(app);
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(err) = result {
        eprintln!("k8x failed to start: {err}");
        std::process::exit(1);
    }
}

// NOTE: no `#[cfg(test)]` module here on purpose — test executables linking
// `tauri` fail to load on Windows (STATUS_ENTRYPOINT_NOT_FOUND,
// tauri-apps/tauri#14580). The TS bindings export lives in
// `src/bin/bindings.rs`; run it via `just gen-types` (part of `just check`).
