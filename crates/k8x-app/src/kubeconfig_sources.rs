//! Extra kubeconfig sources: the IPC wrapper (CS-36 slice 36-2, Zone B).
//!
//! A THIN wrapper (design §7, M3): every decision lives in the Zone A crates
//! (`k8x_config::kubeconfig_sources`, `k8x_config::kubeconfig_trust`,
//! `k8x_kube::kubeconfig::sources`). This file reads the settings and the
//! trust store, calls those functions in the documented order, runs blocking
//! work in `spawn_blocking` under a caller-side timeout and converts types
//! with wildcard-free `match`es. It performs no path analysis and no file I/O
//! of its own and contains no logging macro (lint tests in
//! `crates/k8x-core/tests/kubeconfig_sources_ipc_guard.rs`).
//!
//! Rules this file keeps:
//! - every command is owner-only: it takes no cluster selector and is not
//!   reachable by an agent (DECISIONS #34);
//! - the source list is re-read on every call (no cache) through one shared
//!   [`ReloadGate`]; the gate is held on the ASYNC side, so a load that never
//!   returns frees the gate when the caller-side timeout fires;
//! - what `connectable` returns is handed to the client or the terminal and is
//!   never serialized or reported;
//! - trust and program detail are only given for a file of a CONFIGURED
//!   source (the report paths of a fresh load), never for an arbitrary path;
//! - errors carry static text only (never a path, a digest or file content).

use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use k8x_config::kubeconfig_sources::{ExtraSourceEntry, plan_add_source, plan_remove_source};
use k8x_config::settings::SettingsStore;
use k8x_kube::kubeconfig::overlay::{KUBECONFIG_SEPARATOR, default_kubeconfig_path};
use k8x_kube::kubeconfig::sources::{
    self as sources, ExtraSource, LoadLimits, MergedKubeconfig, ProgramDetails, ReloadGate, ReloadTicket,
    ShadowedContext, SourceOrigin, SourceReport, TERMINAL_KUBECONFIG_MAX_BYTES,
};
use serde::{Deserialize, Serialize};

use crate::commands::{trusted_entry_of, trusted_file_of};
use crate::ipc_error::IpcError;
use crate::settings::{SettingsHandle, SettingsState};
use crate::state::AppState;

// The two crates keep their own copy of the cap (the loader never depends on
// the settings crate); this is the only crate that sees both.
const _: () = assert!(k8x_config::kubeconfig_sources::MAX_EXTRA_SOURCES == sources::MAX_EXTRA_SOURCES);

/// The one reload gate shared by every load in the app (design §3.8).
static GATE: LazyLock<ReloadGate> = LazyLock::new(ReloadGate::new);

/// Longest wait for the gate before a load gives up.
const GATE_WAIT: Duration = Duration::from_secs(8);
/// Poll period while waiting for the gate.
const GATE_POLL: Duration = Duration::from_millis(25);
/// Caller-side deadline of one blocking task: the loader checks its own
/// wall-clock limit between files; this bounds a call that never returns
/// (condition 2 of security-review-36-1).
const TASK_DEADLINE: Duration = Duration::from_secs(8);

/// Longest accepted text argument, in chars (the Zone A functions cap again;
/// this bounds the IPC input).
const MAX_ARG_CHARS: usize = 4096;

/// What an added or removed source names (JSON `"file"` / `"folder"`).
#[derive(Debug, Clone, Copy, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SourceKindArg {
    File,
    Folder,
}

/// One configured extra source, as stored.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExtraSourceView {
    pub kind: sources::SourceKind,
    pub path: String,
}

/// Why a listed context can never connect. Same JSON values as
/// `k8x_kube::kubeconfig::sources::UnavailableReason`, under a distinct name:
/// that type shares its name with `k8x_kube::metrics::UnavailableReason` and
/// two specta types with one name cannot be exported (`just gen-types`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ContextUnavailableReason {
    CrossFileReference,
    FileReferenceNotAllowed,
    ConflictingAuth,
    ProgramPathNotAllowed,
    ProgramEnvNotAllowed,
}

fn to_view_reason(reason: sources::UnavailableReason) -> ContextUnavailableReason {
    match reason {
        sources::UnavailableReason::CrossFileReference => ContextUnavailableReason::CrossFileReference,
        sources::UnavailableReason::FileReferenceNotAllowed => {
            ContextUnavailableReason::FileReferenceNotAllowed
        }
        sources::UnavailableReason::ConflictingAuth => ContextUnavailableReason::ConflictingAuth,
        sources::UnavailableReason::ProgramPathNotAllowed => ContextUnavailableReason::ProgramPathNotAllowed,
        sources::UnavailableReason::ProgramEnvNotAllowed => ContextUnavailableReason::ProgramEnvNotAllowed,
    }
}

/// Per-context trust and availability facts (mirror of
/// `k8x_kube::kubeconfig::sources::ContextMeta`, same order as the contexts).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContextMetaView {
    pub name: String,
    pub origin: SourceOrigin,
    pub file: String,
    /// Basename of the program or the provider name; never arguments or env.
    pub runs_program: Option<String>,
    pub flags: Vec<sources::ContextFlag>,
    pub needs_trust: bool,
    pub unavailable: Option<ContextUnavailableReason>,
}

fn to_meta_view(meta: &sources::ContextMeta) -> ContextMetaView {
    ContextMetaView {
        name: meta.name.clone(),
        origin: meta.origin,
        file: meta.file.clone(),
        runs_program: meta.runs_program.clone(),
        flags: meta.flags.clone(),
        needs_trust: meta.needs_trust,
        unavailable: meta.unavailable.map(to_view_reason),
    }
}

fn small(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// Mirror of `ProgramInfo` with a `u32` count (specta cannot export `usize`).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProgramInfoView {
    pub name: String,
    pub absolute: bool,
    pub arg_count: u32,
    pub env_names: Vec<String>,
    pub interpreter: bool,
}

/// Mirror of `FileReport` with a `u32` count (specta cannot export `usize`).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileReportView {
    pub path: String,
    pub status: sources::SourceStatus,
    pub contexts: u32,
    pub digest: Option<String>,
    pub runs_programs: Vec<String>,
    pub flags: Vec<sources::ContextFlag>,
    pub needs_trust: bool,
    pub trusted: bool,
    pub in_terminal: bool,
    pub programs: Vec<ProgramInfoView>,
    pub trust_key: Option<String>,
}

/// Mirror of `SourceReport` over [`FileReportView`].
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SourceReportView {
    pub origin: SourceOrigin,
    pub kind: sources::SourceKind,
    pub path: String,
    pub status: sources::SourceStatus,
    pub files: Vec<FileReportView>,
    pub truncated: bool,
}

fn to_file_view(file: &sources::FileReport) -> FileReportView {
    FileReportView {
        path: file.path.clone(),
        status: file.status,
        contexts: small(file.contexts),
        digest: file.digest.clone(),
        runs_programs: file.runs_programs.clone(),
        flags: file.flags.clone(),
        needs_trust: file.needs_trust,
        trusted: file.trusted,
        in_terminal: file.in_terminal,
        programs: file
            .programs
            .iter()
            .map(|p| ProgramInfoView {
                name: p.name.clone(),
                absolute: p.absolute,
                arg_count: small(p.arg_count),
                env_names: p.env_names.clone(),
                interpreter: p.interpreter,
            })
            .collect(),
        trust_key: file.trust_key.clone(),
    }
}

fn to_source_view(report: &SourceReport) -> SourceReportView {
    SourceReportView {
        origin: report.origin,
        kind: report.kind,
        path: report.path.clone(),
        status: report.status,
        files: report.files.iter().map(to_file_view).collect(),
        truncated: report.truncated,
    }
}

/// Everything the Settings > Kubeconfig sources screen shows. Never a
/// credential: the reports carry statuses, digests, basenames and indicators.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KubeconfigSourcesView {
    pub sources: Vec<ExtraSourceView>,
    pub reports: Vec<SourceReportView>,
    pub context_meta: Vec<ContextMetaView>,
    pub shadowed: Vec<ShadowedContext>,
    /// `false` = the settings file cannot be written (read-only store).
    pub writable: bool,
    /// Extra files left out of a terminal's `KUBECONFIG` because the list was full.
    pub terminal_dropped: u32,
}

/// Result of `kubeconfig_source_untrust`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UntrustResult {
    pub view: KubeconfigSourcesView,
    /// `false` = nothing matched the key ("Nothing to revoke").
    pub removed: bool,
}

/// A fresh load plus the settings it was built from.
struct Loaded {
    merged: MergedKubeconfig,
    entries: Vec<ExtraSourceEntry>,
    writable: bool,
}

// ---------------------------------------------------------------------------
// Static errors and small conversions
// ---------------------------------------------------------------------------

fn invalid(message: &str) -> IpcError {
    IpcError::Invalid {
        message: message.to_owned(),
    }
}

fn no_directory() -> IpcError {
    IpcError::Config {
        path: "settings".to_owned(),
        message: "no per-user settings directory".to_owned(),
    }
}

fn task_failed() -> IpcError {
    invalid("The kubeconfig task failed unexpectedly. Retry.")
}

fn timed_out() -> IpcError {
    invalid("Reading the kubeconfig sources took too long. Remove a source or retry.")
}

fn busy() -> IpcError {
    invalid("Another reload is still running. Retry in a moment.")
}

fn not_configured() -> IpcError {
    invalid("That file is not part of a configured source. Reload the list.")
}

fn arg(value: &str, reason: &str) -> Result<(), IpcError> {
    if value.is_empty() || value.chars().count() > MAX_ARG_CHARS {
        return Err(invalid(reason));
    }
    Ok(())
}

fn to_config_kind(kind: SourceKindArg) -> k8x_config::kubeconfig_sources::SourceKind {
    match kind {
        SourceKindArg::File => k8x_config::kubeconfig_sources::SourceKind::File,
        SourceKindArg::Folder => k8x_config::kubeconfig_sources::SourceKind::Folder,
    }
}

fn to_kube_kind(kind: k8x_config::kubeconfig_sources::SourceKind) -> sources::SourceKind {
    match kind {
        k8x_config::kubeconfig_sources::SourceKind::File => sources::SourceKind::File,
        k8x_config::kubeconfig_sources::SourceKind::Folder => sources::SourceKind::Folder,
    }
}

fn arg_to_kube_kind(kind: SourceKindArg) -> sources::SourceKind {
    to_kube_kind(to_config_kind(kind))
}

fn extra_sources(entries: &[ExtraSourceEntry]) -> Vec<ExtraSource> {
    entries
        .iter()
        .map(|e| ExtraSource {
            kind: to_kube_kind(e.kind),
            path: PathBuf::from(&e.path),
        })
        .collect()
}

fn store_of(handle: &SettingsHandle) -> Result<&SettingsStore, IpcError> {
    handle.store().ok_or_else(no_directory)
}

// ---------------------------------------------------------------------------
// Blocking load, gate, timeout
// ---------------------------------------------------------------------------

/// BLOCKING: settings + trust store + base paths -> one load.
fn load_blocking(handle: &SettingsHandle) -> Loaded {
    let (entries, trusted, writable) = match handle.store() {
        Some(store) => (
            store.kubeconfig_sources().entries,
            store
                .kubeconfig_trust()
                .into_iter()
                .map(trusted_file_of)
                .collect::<Vec<_>>(),
            store.load().writable,
        ),
        None => (Vec::new(), Vec::new(), false),
    };
    let env = std::env::var_os("KUBECONFIG");
    let base = sources::base_paths(
        env.as_deref(),
        default_kubeconfig_path().as_deref(),
        KUBECONFIG_SEPARATOR,
    );
    let merged = sources::load_merged_with(&base, &extra_sources(&entries), &trusted, &LoadLimits::default());
    Loaded {
        merged,
        entries,
        writable,
    }
}

/// Run `work` on the blocking pool under the caller-side deadline. A timeout
/// returns while the thread may still run; whatever the caller holds (the gate
/// ticket) is released by the caller, not by the thread.
async fn run_blocking<T, F>(work: F) -> Result<T, IpcError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, IpcError> + Send + 'static,
{
    match tokio::time::timeout(TASK_DEADLINE, tauri::async_runtime::spawn_blocking(work)).await {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err(task_failed()),
        Err(_) => Err(timed_out()),
    }
}

/// Wait (bounded) for the shared gate. Loads are serialized, never refused
/// while another one is merely running.
async fn begin_gated() -> Result<ReloadTicket<'static>, IpcError> {
    let started = tokio::time::Instant::now();
    loop {
        if let Some(ticket) = GATE.begin() {
            return Ok(ticket);
        }
        if started.elapsed() >= GATE_WAIT {
            return Err(busy());
        }
        tokio::time::sleep(GATE_POLL).await;
    }
}

/// A FRESH load (no cache) through the shared gate, bounded by the deadline.
async fn load_fresh(settings: &SettingsState) -> Result<Loaded, IpcError> {
    let ticket = begin_gated().await?;
    let handle = settings.handle();
    let loaded = run_blocking(move || Ok(load_blocking(&handle))).await;
    // The gate is freed on every path, including the timeout.
    let _ = ticket.finish();
    loaded
}

/// The merged contexts of `KUBECONFIG` plus the configured extra sources,
/// freshly read. Used by `cluster_list_contexts`, `cluster_connect` and the
/// terminal open; the caller never caches it.
///
/// # Errors
/// [`IpcError::Invalid`] (static text) when the load timed out or its task died.
pub(crate) async fn load_merged_fresh(settings: &SettingsState) -> Result<MergedKubeconfig, IpcError> {
    load_fresh(settings).await.map(|l| l.merged)
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

fn terminal_dropped(merged: &MergedKubeconfig) -> u32 {
    let env = std::env::var_os("KUBECONFIG");
    let dropped = sources::terminal_kubeconfig_value(
        env.as_deref(),
        default_kubeconfig_path().as_deref(),
        &merged.terminal_extra_files(),
        KUBECONFIG_SEPARATOR,
        TERMINAL_KUBECONFIG_MAX_BYTES,
    )
    .map_or(0, |t| t.dropped_extra);
    u32::try_from(dropped).unwrap_or(u32::MAX)
}

fn view_of(loaded: Loaded) -> KubeconfigSourcesView {
    let terminal_dropped = terminal_dropped(&loaded.merged);
    KubeconfigSourcesView {
        sources: loaded
            .entries
            .iter()
            .map(|e| ExtraSourceView {
                kind: to_kube_kind(e.kind),
                path: e.path.clone(),
            })
            .collect(),
        reports: loaded.merged.sources.iter().map(to_source_view).collect(),
        context_meta: loaded.merged.context_meta.iter().map(to_meta_view).collect(),
        shadowed: loaded.merged.shadowed.clone(),
        writable: loaded.writable,
        terminal_dropped,
    }
}

async fn current_view(settings: &SettingsState) -> Result<KubeconfigSourcesView, IpcError> {
    load_fresh(settings).await.map(view_of)
}

/// BLOCKING: the path must be the report path of a file of a configured
/// EXTRA source (string equality against a fresh load; no path analysis).
fn require_configured(handle: &SettingsHandle, path: &str) -> Result<(), IpcError> {
    let loaded = load_blocking(handle);
    let known = loaded
        .merged
        .sources
        .iter()
        .filter(|s| s.origin == SourceOrigin::Extra)
        .flat_map(|s| s.files.iter())
        .any(|f| f.path == path);
    if known { Ok(()) } else { Err(not_configured()) }
}

/// BLOCKING: load only `source` (no base files, nothing trusted).
fn probe(source: ExtraSource) -> MergedKubeconfig {
    sources::load_merged_with(&[], &[source], &[], &LoadLimits::default())
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// The configured extra sources with their fresh reports. Re-reads the files
/// on every call (no cache) through the reload gate.
///
/// # Errors
/// [`IpcError::Invalid`] (static text) when the load timed out.
#[tauri::command]
#[specta::specta]
pub async fn kubeconfig_sources_get(
    state: tauri::State<'_, AppState>,
) -> Result<KubeconfigSourcesView, IpcError> {
    current_view(&state.settings).await
}

/// Add a source: lexical plan, then a probe load that must report `Ok`, then
/// the settings write (last, Q4).
///
/// # Errors
/// [`IpcError::Invalid`] with the static text of the refusal.
#[tauri::command]
#[specta::specta]
pub async fn kubeconfig_source_add(
    state: tauri::State<'_, AppState>,
    kind: SourceKindArg,
    path: String,
) -> Result<KubeconfigSourcesView, IpcError> {
    arg(&path, "Use an absolute local path outside credential folders.")?;
    let handle = state.settings.handle();
    let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;
    run_blocking(move || {
        let _held = guard;
        let store = store_of(&handle)?;
        let existing = store.kubeconfig_sources().entries;
        let entry = ExtraSourceEntry {
            kind: to_config_kind(kind),
            path,
        };
        let planned = plan_add_source(&existing, &entry).map_err(IpcError::from)?;
        let merged = probe(ExtraSource {
            kind: arg_to_kube_kind(kind),
            path: PathBuf::from(&entry.path),
        });
        let status = merged
            .sources
            .first()
            .map_or(sources::SourceStatus::Unreadable, |s| s.status);
        if let Some(refusal) = sources::add_error_for(status) {
            return Err(IpcError::from(refusal));
        }
        store.set_kubeconfig_sources(&planned).map_err(IpcError::from)
    })
    .await?;
    current_view(&state.settings).await
}

/// Remove a source reference (the file is never touched) and drop the trust of
/// the files it listed.
///
/// # Errors
/// [`IpcError::Config`] / [`IpcError::Invalid`] from the settings or trust write.
#[tauri::command]
#[specta::specta]
pub async fn kubeconfig_source_remove(
    state: tauri::State<'_, AppState>,
    kind: SourceKindArg,
    path: String,
) -> Result<KubeconfigSourcesView, IpcError> {
    arg(&path, "Not a configured source.")?;
    let handle = state.settings.handle();
    let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;
    run_blocking(move || {
        let _held = guard;
        let store = store_of(&handle)?;
        let existing = store.kubeconfig_sources().entries;
        let remaining = plan_remove_source(&existing, to_config_kind(kind), &path);
        if remaining.len() == existing.len() {
            return Ok(());
        }
        let keys = probe(ExtraSource {
            kind: arg_to_kube_kind(kind),
            path: PathBuf::from(&path),
        })
        .trust_keys_for(arg_to_kube_kind(kind), Path::new(&path));
        store.set_kubeconfig_sources(&remaining).map_err(IpcError::from)?;
        for key in &keys {
            store.untrust_kubeconfig_file(key).map_err(IpcError::from)?;
        }
        Ok(())
    })
    .await?;
    current_view(&state.settings).await
}

/// Trust one file of a configured source: the bytes must still hash to the
/// digest the owner was shown (`trust_candidate`), then the store is written.
///
/// # Errors
/// [`IpcError::Invalid`] ("The file changed. Review it again.") on a digest
/// mismatch; [`IpcError::Config`] when the trust store cannot be written.
#[tauri::command]
#[specta::specta]
pub async fn kubeconfig_source_trust(
    state: tauri::State<'_, AppState>,
    path: String,
    digest: String,
) -> Result<KubeconfigSourcesView, IpcError> {
    arg(&path, "Not a configured source.")?;
    arg(&digest, "The file changed. Review it again.")?;
    let handle = state.settings.handle();
    let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;
    run_blocking(move || {
        let _held = guard;
        let store = store_of(&handle)?;
        require_configured(&handle, &path)?;
        let candidate = sources::trust_candidate(Path::new(&path), &digest).map_err(IpcError::from)?;
        let entry =
            trusted_entry_of(candidate).ok_or_else(|| invalid("This file path cannot be trusted."))?;
        store.trust_kubeconfig_file(entry).map_err(IpcError::from)
    })
    .await?;
    current_view(&state.settings).await
}

/// Revoke trust by the canonical key of the report (never a display path).
///
/// # Errors
/// [`IpcError::Config`] when the trust store cannot be written.
#[tauri::command]
#[specta::specta]
pub async fn kubeconfig_source_untrust(
    state: tauri::State<'_, AppState>,
    trust_key: String,
) -> Result<UntrustResult, IpcError> {
    arg(&trust_key, "Nothing to revoke.")?;
    let handle = state.settings.handle();
    let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;
    let removed = run_blocking(move || {
        let _held = guard;
        let store = store_of(&handle)?;
        store.untrust_kubeconfig_file(&trust_key).map_err(IpcError::from)
    })
    .await?;
    let view = current_view(&state.settings).await?;
    Ok(UntrustResult { view, removed })
}

/// Full program paths and arguments of one file of a configured source, for
/// its owner, bound to the digest shown (OQ-13). Not cached, no settings
/// write, no event.
///
/// # Errors
/// [`IpcError::Invalid`] (static text) when the file changed or is unknown.
#[tauri::command]
#[specta::specta]
pub async fn kubeconfig_source_program_detail(
    state: tauri::State<'_, AppState>,
    path: String,
    // sha256 hex of the file the owner was shown
    digest: String,
) -> Result<ProgramDetails, IpcError> {
    arg(&path, "Not a configured source.")?;
    arg(&digest, "The file changed. Review it again.")?;
    let handle = state.settings.handle();
    run_blocking(move || {
        require_configured(&handle, &path)?;
        sources::program_detail(Path::new(&path), &digest).map_err(IpcError::from)
    })
    .await
}

/// Store pasted kubeconfig text as ONE new file in the app-owned folder
/// `<local app data>/k8x/kubeconfigs` and add it as a `file` source (design §5,
/// DECISIONS #56). Takes a file NAME, never a path. The list is planned first
/// (nothing is created for a duplicate or a full list), then
/// `create_pasted_kubeconfig` validates and creates the file (create-only),
/// then a probe load must report `Ok`, then the settings write. The text is
/// never logged or echoed. A file that was created stays on disk if a later
/// step fails (k8x never deletes it; the error says so).
///
/// # Errors
/// [`IpcError::Invalid`] with static text.
#[tauri::command]
#[specta::specta]
pub async fn kubeconfig_source_create_from_paste(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    file_name: String,
    text: String,
) -> Result<KubeconfigSourcesView, IpcError> {
    use tauri::Manager as _;
    arg(&file_name, "Use a file name like prod.yaml.")?;
    if u64::try_from(text.len()).map_or(true, |n| n > sources::SOURCE_FILE_MAX_BYTES) {
        return Err(invalid("The pasted text is larger than 1 MiB."));
    }
    let local_app_data = app
        .path()
        .local_data_dir()
        .map_err(|_| invalid("The per-user app data folder is not available."))?;
    let handle = state.settings.handle();
    let guard = Arc::clone(&state.settings.write_lock).lock_owned().await;
    run_blocking(move || {
        let _held = guard;
        let store = store_of(&handle)?;
        if !store.load().writable {
            return Err(invalid("Settings are read-only. Nothing was created."));
        }
        sources::validate_paste_name(&file_name).map_err(IpcError::from)?;
        let target = sources::paste_dir(&local_app_data).join(&file_name);
        let entry = ExtraSourceEntry {
            kind: k8x_config::kubeconfig_sources::SourceKind::File,
            path: target
                .to_str()
                .ok_or_else(|| invalid("The per-user app data folder is not available."))?
                .to_owned(),
        };
        let existing = store.kubeconfig_sources().entries;
        let planned = plan_add_source(&existing, &entry).map_err(IpcError::from)?;
        let created =
            sources::create_pasted_kubeconfig(&local_app_data, &file_name, &text).map_err(IpcError::from)?;
        let kept = || {
            invalid("The file was created in the k8x kubeconfigs folder but could not be added as a source.")
        };
        if created.path != target {
            return Err(kept());
        }
        let merged = probe(ExtraSource {
            kind: sources::SourceKind::File,
            path: created.path,
        });
        let status = merged
            .sources
            .first()
            .map_or(sources::SourceStatus::Unreadable, |s| s.status);
        if status != sources::SourceStatus::Ok {
            return Err(kept());
        }
        store.set_kubeconfig_sources(&planned).map_err(|_| kept())
    })
    .await?;
    current_view(&state.settings).await
}

/// The static refusal of a connect that the gate stopped.
pub(crate) fn connect_refusal(block: sources::ConnectBlock) -> IpcError {
    IpcError::from(block.into_error())
}
