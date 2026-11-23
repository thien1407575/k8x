# CS-36 — design (G1 spec pass, DECISIONS #46)

Status: planner draft (Sonnet) for Opus's G1 answer. Maintainer answers Q1–Q4 are in `proposal.md` ("Decided 2026-11-24", all = option a). Section numbers are cited by the red tests; do not renumber.

Binding rules: DECISIONS #29 (k8x never edits the user's kubeconfig or `current-context`), #34 (agents never add/remove/switch), #35 (terminal overlay is credential-free; `KUBECONFIG` list = what the picker shows), #41 (Zone A: Opus writes, Fable reviews), #46 (two gates per CS), #52/#53 (design self-approved by Opus; `docs/agent/ui-quality-checklist.md`).

## 1. Scope and vocabulary

- **Base files**: the files named by `KUBECONFIG` (split on the platform separator, empty parts dropped, duplicates removed), or `~/.kube/config` when that list is empty. Behaviour today, unchanged.
- **Extra source**: a path the user added in k8x: `file` or `folder`. Stored as a path reference only; the file is never copied, edited or deleted by k8x (#29).
- **Merge order**: base files in order, then extra sources in configured order (a folder expands to its files, byte-wise sorted by file name). kubectl semantics: the first definition of a context / cluster / user name wins; `current-context` is the first non-empty one.
- Out of scope for v1: recursion, file watching (no `notify` in `Cargo.lock`; re-read on window focus and on Settings open), a per-context "Test connection" button (OQ-4), palette commands (OQ-1b), importing from `~/.kube` subfolders by default.

## 2. Settings: `kubeconfig.extraSources` (k8x-config, Zone A, slice 36-1)

New module `k8x_config::kubeconfig_sources` and two `SettingsStore` methods. **Frozen names** (imported by `crates/k8x-config/tests/kubeconfig_sources.rs`):

```rust
pub const KUBECONFIG_SOURCES_KEY: &str = "kubeconfig.extraSources";
pub const MAX_EXTRA_SOURCES: usize = 64;
pub const MAX_SOURCE_PATH_CHARS: usize = 1024;
pub enum SourceKind { File, Folder }               // serde camelCase: "file" | "folder"; specta::Type
pub struct ExtraSourceEntry { pub kind: SourceKind, pub path: String }  // deny_unknown_fields
pub fn validate_source_path(path: &str) -> Result<(), K8xError>;          // IpcValidation, never echoes
pub struct KubeconfigSourcesSnapshot { pub entries: Vec<ExtraSourceEntry>, pub dropped: usize }
impl SettingsStore {
    pub fn kubeconfig_sources(&self) -> KubeconfigSourcesSnapshot;          // never fails/writes/panics
    pub fn set_kubeconfig_sources(&self, e: &[ExtraSourceEntry]) -> Result<(), K8xError>;
}
```

Decisions:
- **Not a `SettingKey`.** `Settings` and `SettingsPatch` are `Copy`; a `Vec` would break that (ripples through `k8x-app`, UI bindings, ~10 tests). It also keeps the generic `config_set` / `config_reset` IPC from naming the key (`deny_unknown_fields` already rejects it) and makes "Reset all settings" keep the user's clusters (a forgotten cluster list is worse than a forgotten theme). The file key is added to the `known` list of `parse_settings` so it never raises an `unknownKey` warning.
- **File shape:** `"kubeconfig.extraSources": [ { "kind": "file", "path": "/abs" }, ... ]`, written with the existing comment-preserving, atomic, 0600 machinery (`set_path_preserve`); only `kind` and `path`.
- **Path rules (`validate_source_path`, lexical, before any file-system call):** non-empty; ≤ 1024 chars; absolute; no NUL/control chars (incl. `\u{7f}`); no `..` component; no `.ssh`, `.aws`, `.gnupg` component (`.kube` is allowed); Windows: drive-letter path only (plain or `\\?\C:\`); UNC, `\\.\`, `\\?\UNC\`, `\\?\GLOBALROOT` and drive-relative (`D:x`) are refused (an SMB path would send NTLM credentials; same rule as `settings_dir`). No `~` expansion.
- **Load is tolerant:** invalid entries are dropped and counted in `dropped` (no value echoed anywhere); more than 64 → first 64 kept, rest counted; a non-array value → empty list. **Write is strict:** invalid, duplicate (same kind+path) or > 64 → `IpcValidation`, file untouched.
- **Mapping to k8x-kube:** `k8x-kube` must not depend on `k8x-config` (no new edge). The app (Zone B) converts `ExtraSourceEntry` → `k8x_kube::kubeconfig::sources::ExtraSource` (`PathBuf`). Two `SourceKind` enums and two `MAX_EXTRA_SOURCES` exist by design. `k8x-app` has no test target, so the 36-2 implementer adds `const _: () = assert!(k8x_config::kubeconfig_sources::MAX_EXTRA_SOURCES == k8x_kube::kubeconfig::sources::MAX_EXTRA_SOURCES);` and converts the enums with a `match` that has no wildcard arm, so a new variant fails to compile.
- **Rust validation is authoritative.** The UI helper `checkSourcePath` is instant feedback only (e.g. it accepts `C:/x` on Linux; Rust refuses that as relative there).

## 3. Loader: `k8x_kube::kubeconfig::sources` (Zone A, slice 36-1)

New file `crates/k8x-kube/src/kubeconfig/sources.rs`, `pub mod sources;` in `mod.rs`. **Frozen names** (imported by `crates/k8x-kube/tests/sources_merge.rs` and `sources_paste.rs`):

```rust
pub const FOLDER_MAX_FILES: usize = 100;
pub const SOURCE_FILE_MAX_BYTES: u64 = 1024 * 1024;
pub const MAX_EXTRA_SOURCES: usize = 64;
pub enum SourceKind { File, Folder }                       // Copy, PartialEq, Serialize(camelCase), specta::Type
pub enum SourceOrigin { Base, Extra }                      // same derives
pub enum SourceStatus { Ok, Missing, NotRegularFile, NotADirectory, TooLarge, Unreadable, Invalid }  // same derives
pub struct ExtraSource { pub kind: SourceKind, pub path: PathBuf }
pub struct FileReport   { pub path: String, pub status: SourceStatus, pub contexts: usize }
pub struct SourceReport { pub origin: SourceOrigin, pub kind: SourceKind, pub path: String,
                          pub status: SourceStatus, pub files: Vec<FileReport>, pub truncated: bool }
pub struct ShadowedContext { pub name: String, pub source: String, pub winner: String }
pub struct MergedKubeconfig { pub contexts: Vec<ContextInfo>, pub shadowed: Vec<ShadowedContext>,
                              pub sources: Vec<SourceReport> /* + private merged Kubeconfig */ }
impl MergedKubeconfig {
    pub fn kubeconfig(&self) -> &Kubeconfig;               // for connect + build_overlay ONLY (Rust side)
    pub fn readable_extra_files(&self) -> Vec<PathBuf>;     // Ok files of extra sources, in merge order
}
pub fn load_merged(base: &[PathBuf], extra: &[ExtraSource]) -> MergedKubeconfig;   // infallible
pub fn base_paths(env: Option<&OsStr>, default: Option<&Path>, sep: char) -> Vec<PathBuf>;
pub fn terminal_kubeconfig_list(env: Option<&OsStr>, default: Option<&Path>,
                                extra_files: &[PathBuf], sep: char) -> Result<Option<OsString>, K8xError>;
```

`ContextInfo` gains `source: Option<String>` (`#[serde(default, skip_serializing_if = "Option::is_none")]`, `#[specta(optional)]`): the path of the file that defined the winning context. `context_infos()` and `list_contexts_from()` keep `None` (path-agnostic; existing equality tests); `load_merged` fills `Some`. Ripple (OQ-8): `crates/k8x-core/tests/wire.rs:36` builds a `ContextInfo` literal and needs `source: None` (an existing READ-ONLY test; Opus edits it in 36-1).

### 3.1 Behaviour

1. `load_merged` never returns an error and never panics. Every problem is a status in `sources`; one broken file never hides working clusters. Base-file problems are reported too (legacy `list_contexts()` keeps its `Err` for a broken base file; CLI unchanged).
2. At most `MAX_EXTRA_SOURCES` extra sources are processed (the rest are ignored). Reports are in merge order: base files, then extra sources as configured.
3. **Merge:** each file is parsed on its own, then merged with the rule of `Kubeconfig::merge` (first wins by name; first non-empty `current-context`). A `kind`/`apiVersion` mismatch (`KindMismatch`) marks only that file `Invalid` and the load continues.
4. **Shadowed:** a context name already defined by an earlier file is listed once as `ShadowedContext { name, source: <losing file>, winner: <winning file> }`. Cluster/user name clashes are not reported (OQ-3).
5. **Cluster/user references resolve by name over the merged set, first definition wins (kubectl parity, R6).** A context of file B whose `cluster`/`user` name also exists in earlier file A silently uses A's server and credentials. This is what `kubectl` does and what the terminal will do (#35), so the picker must not pretend otherwise. Pinned by `cs36_cluster_reference_resolves_over_the_merged_set_first_definition_wins`; OQ-3 asks Opus whether to add a v1 warning.

### 3.2 File and folder rules (Q3 = a)

- **File source:** may be a symlink the user chose (kubectl follows `~/.kube/config -> dotfiles`). A directory → `NotRegularFile`; missing → `Missing`.
- **Folder source:** non-recursive; sub-directories are skipped silently (not listed, not counted); names starting with `.` are skipped silently; **symlinks, reparse points, FIFOs, sockets and devices are listed as `NotRegularFile`, never opened, never followed, and count toward the cap** (the cap bounds both work and report size); regular files are examined in byte-wise file-name order; at most `FOLDER_MAX_FILES` entries are examined and `truncated = true` when more existed; a file path given as a folder → `NotADirectory`; missing folder → `Missing`; unreadable → `Unreadable`.
- **Per file:** the size is checked on the OPENED handle (`metadata().len()`), then the file is read through `take(SOURCE_FILE_MAX_BYTES + 1)` and rejected as `TooLarge` if the bound is exceeded (the file may grow between stat and read). Exactly 1 MiB is accepted. Not valid UTF-8 / YAML / kubeconfig → `Invalid`. A file that parses with zero contexts → `Ok`, `contexts: 0` (the UI says "No contexts").
- **No unbounded read, no blocking open:** a FIFO never reaches `File::open` (decided from `symlink_metadata`); the opened handle is re-checked to be a regular file (path-swap race), like `overlay::read_overlay_pin`.

### 3.3 Why not `Kubeconfig::read_from`

It reads the whole file without a cap, but it also **rewrites relative references** (`certificate-authority`, `client-certificate`, `client-key`, `token-file`, and an exec `command` that contains a separator) to absolute paths against the file's directory (kube-client 5.0.0, `file_config.rs:441`). The capped reader (bytes → `Kubeconfig::from_yaml`) MUST re-apply the same remap, or an imported file's CA/key silently stops working. Pinned by `cs36_relative_file_references_resolve_against_the_files_directory` (CA and `token-file`; the exec command is left to Fable's review).

### 3.4 Connect and terminal use the same merged config

The picker is useless if connect or the terminal still read only `KUBECONFIG`. Call sites that must route through `load_merged(...).kubeconfig()`:

| Call site | Zone | Slice |
|---|---|---|
| `k8x-kube/src/client.rs:52` `ClusterConnection::connect_with` (`Kubeconfig::read()`) | A | 36-1: add `connect_with_kubeconfig(kc: Kubeconfig, ...)` (delegates to `auth::connect_kubeconfig`); `connect_with` keeps its signature for CLI and tests |
| `k8x-kube/src/kubeconfig/mod.rs` `list_contexts()` | A | 36-1: unchanged (the app calls `load_merged`) |
| `k8x-app/src/commands.rs:80/163` `cluster_list_contexts`, `cluster_connect` | B | 36-2: read settings → `load_merged` → list / `connect_with_kubeconfig` |
| `k8x-app/src/terminal.rs:111/157/453` + `k8x-term/src/kubeconfig_load.rs:51` | B | 36-2: `load_user_kubeconfig` gains a merged variant; `OpenSpec.user_kubeconfig` = `terminal_kubeconfig_list(...)` |

The merged `Kubeconfig` never leaves Rust: `MergedKubeconfig` has a manual `Debug` that prints counts and statuses only (pinned by `cs36_nothing_leaks_credentials_into_debug_or_json`) and no `Serialize` over the kubeconfig. Pinned by `cs36_overlay_for_an_extra_source_context_copies_cluster_and_user_from_that_file`.

### 3.5 Terminal `KUBECONFIG` (DECISIONS #35)

`terminal_kubeconfig_list` = base parts (`base_paths` rules) + `readable_extra_files` (folders expanded; `kubectl` does not accept folders), de-duplicated, order kept, `Ok(None)` when empty; it **fails closed** (`IpcValidation`) when any path contains the list separator, exactly like `kubeconfig_env_value`. The result feeds `OpenSpec.user_kubeconfig`; `kubeconfig_env_value` still puts the credential-free overlay first. Files that are `Invalid`/`Missing`/`TooLarge` are NOT passed to the shell (kubectl would fail on them in every command).

## 4. Threat model

| # | Threat | Mitigation | Pinned by |
|---|---|---|---|
| T1 | Path traversal / odd paths from the UI (IPC string) | `validate_source_path` lexical rules (§2), validated in Rust at add time and again on every load | `cs36cfg_validate_*` |
| T2 | UNC/device path → NTLM leak or device open | Windows drive-letter only; refused before any fs call | `cs36cfg_validate_rejects_*` (windows) |
| T3 | Symlink in a folder → read an arbitrary file / add it to the terminal `KUBECONFIG` | folder children never followed; opened handle re-checked; an explicit file source may be a symlink (the user's own choice) | `cs36_folder_children_that_are_symlinks_*` |
| T4 | Huge or endless file / FIFO / device → memory or hang | size cap on the handle + `take`, regular-file check, FIFO never opened, 100-file and 64-source caps | `cs36_file_size_cap_*`, `cs36_folder_*`, `cs36_extra_source_count_is_capped` |
| T5 | Credential data reaching UI, logs, errors, Debug, agents | `ContextInfo`/reports carry names, URLs and paths only; manual `Debug` on `MergedKubeconfig`; **static reasons only** in new errors (never format a `KubeconfigError`: `Parse`'s `Display` embeds a file snippet, see `k8x-term/src/kubeconfig_load.rs`). **Pre-existing:** `kubeconfig/mod.rs::map_error` and `client.rs::map_read_error` format `{err}`; 36-1 touches `mod.rs`, so Fable decides whether to fix them here | `cs36_nothing_leaks_*`, `cs36_invalid_file_is_reported_*` |
| T6 | Agent adds/removes/lists sources or reads local paths | no MCP/ACP/agent code names the feature; IPC commands are owner-only (no agent route); `source` is a local path and must be stripped before any agent-facing serialization (none exists: `ContextInfo` is not referenced in `k8x-mcp`/`k8x-acp`/`k8x-agent` today, OQ-6) | `cs36_agent_crates_never_name_the_source_management_surface` |
| T7 | Webview compromise adds a hostile path | same trust as every other IPC command; the path only lands in a bounded, read-only parse; nothing is ever written to a source (#29) | design review |
| T8 | Name collision across files (a cluster/user ref resolves to another file's credentials) | kubectl parity, documented (OQ-3) | `cs36_cluster_reference_resolves_*` |
| T9 | Paste: overwrite / symlink-follow / world-readable credential file | `create_new` (never follows a symlink, never overwrites), mode 0600 at open on Unix, parent must exist (no mkdir), absolute target, bounded input, byte-for-byte write, input never echoed (§5) | `cs36p_*` |
| T10 | Settings write races / corruption | existing atomic, comment-preserving, 0600 store; a refused write changes nothing | `cs36cfg_set_rejects_*` |
| T11 | Stale reads of a source the user replaced | re-read on window focus / Settings open; each load re-validates; no cache of file content | design |

## 5. Paste import (Zone A, slice 36-4; Q1 = a)

```rust
pub fn create_pasted_kubeconfig(target: &Path, text: &str) -> Result<Vec<ContextInfo>, K8xError>;
```

1. Validate the input first: `text.len() <= SOURCE_FILE_MAX_BYTES`, `Kubeconfig::from_yaml` succeeds, ≥ 1 context, `target` is absolute → otherwise `IpcValidation` with static text (never echoes the content or the parse error).
2. Create with `OpenOptions::new().write(true).create_new(true)` (+ `mode(0o600)` at open on Unix); the parent directory must exist (no `create_dir_all`); write the pasted bytes exactly (never re-serialized), `flush`; on a write error remove the half-written file. An existing file, or an existing (even dangling) symlink, at `target` → error, nothing touched.
3. Return the `ContextInfo` list of the pasted text (`source: None`; the caller then adds `target` as a `file` source through the settings path).
4. **Windows owner-only ACL (OQ-5, Fable):** no portable test, no `unsafe`, no new dependency. Recommended: the target must be under the user's profile directory (checked lexically by the caller), so the inherited ACL is the user's profile ACL — the same trust model DECISIONS #35 accepts for `%LOCALAPPDATA%` overlays. An `icacls` shell-out is rejected (argument-injection surface).
5. DECISIONS #29 is unchanged: the file is created once at a path the USER chose, k8x never edits it afterwards, and removing the source never deletes it.

## 6. Rulings and risks

- R1 Source reference only, no copy (#29). R2 Folder rules §3.2 (Q3). R3 kubectl first-wins + shadowed list (Q2). R4 Validate on add = parse + list contexts, no network (Q4). R5 Paste = create-only, user-chosen file (Q1).
- **R6** Cross-file cluster/user references resolve by name, first wins (§3.1 item 5).
- R7 Re-read, not watch: there is no `notify` in `Cargo.lock`. The UI refreshes on window focus, on opening Settings > Kubeconfig sources, and after add/remove/paste. Worst case per load is 64 sources × 100 files × 1 MiB; OQ-7 recommends a global cap of 100 files per load. Until answered, the per-folder cap stands.
- R8 A configured source that disappears keeps its context names visible as "unavailable" in the UI (`withUnavailable`, §7); an already-connected window keeps its client (no reconnect, no teardown).

## 7. IPC (Zone B, slice 36-2) and UI contracts (Zone C, slice 36-3)

**Commands (frozen names; owner-only, no cluster selector, NOT agent-reachable; classified `OWNER_ONLY` in `window_f1_guard.rs` by an Opus edit, OQ-8):**

| Command | Args | Returns |
|---|---|---|
| `kubeconfig_sources_get` | – | `KubeconfigSourcesView { sources: ExtraSourceView[], reports: SourceReport[], shadowed: ShadowedContext[], writable: bool }` |
| `kubeconfig_source_add` | `kind`, `path` | `KubeconfigSourcesView` (validates, stats, parses, then saves; a source that is `Missing`/`Invalid` on add is rejected with an actionable `IpcValidation`, Q4) |
| `kubeconfig_source_remove` | `kind`, `path` | `KubeconfigSourcesView` (reference only; never touches the file) |
| `kubeconfig_source_create_from_paste` (36-4) | `path`, `text` | `KubeconfigSourcesView` (creates the file §5, then adds it as a file source; the pasted text is never logged) |
| `cluster_list_contexts` (existing) | – | contexts via `load_merged`, with `source` |

Events: reuse the existing `config-changed` for the settings write; the UI re-lists contexts after each command.

**Dialogs (OQ-2, maintainer-level).** `Cargo.lock` contains neither `tauri-plugin-dialog` nor `rfd`, while Q1 = a and the proposal assume an OS Open/Save dialog. Adding one is a new dependency plus a capability change (Zone A). v1 therefore ships **a typed/pasted path field as the primary affordance** (`checkSourcePath`), plus drag-and-drop if Tauri 2 core delivers absolute paths without a plugin (36-3 verifies; if it needs a capability change it is deferred). A native dialog can land later without changing any contract here, because Rust only ever receives a path string. The paste flow's target is a typed path with the same rules.

**UI helpers** (`ui/src/lib/kubeconfig/sources.ts`, stub + `sources.test.ts` already committed): names and signatures are frozen by the test file; copy strings are frozen by `ui-ux.md`. `ContextPicker` keeps the CS-05 label for base contexts (existing tests untouched); extra-source contexts show ` — <label>`.

## 8. Not touched

`docs/vi/*`, `docs/agent/*`, `zones.toml`, `.github`, `k8x-app` capabilities and `tauri.conf.json`, `ui/src/lib/bindings.ts` (regenerated by `just gen-types` in 36-1/36-2), `ui/src/lib/commands/registry.ts` (no palette commands in v1: they would shift the frozen position pins; if added later: `agentAllowed:false`, registered last).
