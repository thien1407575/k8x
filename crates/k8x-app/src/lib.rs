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

pub mod commands;
pub mod connect;
pub mod discovery;
pub mod inspect;
pub mod ipc_error;
pub mod logs;
pub mod manifest;
pub mod metrics;
pub mod mutation;
pub mod object_view;
pub mod pod_exec;
pub mod port_forward;
pub mod settings;
pub mod state;
pub mod terminal;
pub mod watch;
pub mod window;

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
            logs::logs_start,
            logs::logs_ack,
            logs::logs_stop,
            logs::resource_pod_containers,
            inspect::resource_describe_pod,
            metrics::resource_pod_usage,
            metrics::resource_pod_usage_list,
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
            manifest::resource_manifest_view,
            manifest::resource_manifest_dry_run,
            manifest::resource_manifest_apply,
            object_view::resource_object_view,
            object_view::resource_object_events,
            mutation::resource_mutation_access,
            mutation::resource_mutation_prepare,
            mutation::resource_mutation_execute,
            settings::config_get,
            settings::config_set,
            settings::config_reset
        ])
        .events(collect_events![
            AppReady,
            watch::WatchBatch,
            connect::ClusterConnectProgress,
            settings::ConfigChanged
        ])
}

/// Boot the Tauri application. Fatal startup errors exit with code 1
/// (application boundary — the only place `process::exit` is acceptable).
pub fn run() {
    let builder = specta_builder();
    let result = tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(builder.invoke_handler())
        // Security-review MEDIUM-1: a reload (Ctrl+R/F5) or a destroyed window
        // never runs React cleanup — abort that webview's watch subscriptions
        // from the Rust side. (A reloaded page subscribes only after it has
        // loaded and reconnected, long after this cleanup has run.)
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                use tauri::Manager as _;
                let app = webview.app_handle().clone();
                let label = webview.label().to_owned();
                tauri::async_runtime::spawn(async move {
                    connect::stop_window_connects(&app, &label).await;
                    watch::stop_window_watches(&app, &label).await;
                    logs::stop_window_logs(&app, &label).await;
                    terminal::stop_window_terminals(&app, &label).await;
                    pod_exec::stop_window_pod_execs(&app, &label).await;
                    port_forward::stop_window_port_forwards(&app, &label).await;
                    manifest::stop_window_manifest_tickets(&app, &label).await;
                    mutation::stop_window_mutation_confirms(&app, &label).await;
                });
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                use tauri::Manager as _;
                let app = window.app_handle().clone();
                let label = window.label().to_owned();
                tauri::async_runtime::spawn(async move {
                    connect::stop_window_connects(&app, &label).await;
                    watch::stop_window_watches(&app, &label).await;
                    logs::stop_window_logs(&app, &label).await;
                    terminal::stop_window_terminals(&app, &label).await;
                    pod_exec::stop_window_pod_execs(&app, &label).await;
                    port_forward::stop_window_port_forwards(&app, &label).await;
                    manifest::stop_window_manifest_tickets(&app, &label).await;
                    mutation::stop_window_mutation_confirms(&app, &label).await;
                });
            }
        })
        .setup(move |app| {
            builder.mount_events(app);
            // CS-23: register the `main` window before any command can run.
            // Failure is a static setup error (no logging; the registry is
            // the authority for every cluster-bound command).
            use tauri::Manager as _;
            let state = app.state::<AppState>();
            crate::window::register_main(&state).map_err(|_| "k8x: failed to register the main window")?;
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
