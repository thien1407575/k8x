# CS-36 — design (G1 spec pass, DECISIONS #46; fix rounds 1 and 2 applied)

Status: planner revision (Sonnet) after the G1 Fable review (`security-design-review.md`, CHANGES_REQUESTED, Reviewed-Commit 1fa9d7d) and the Opus rulings of fix round 1. Maintainer answers Q1–Q4 are in `proposal.md` ("Decided 2026-11-24", all = option a). Section numbers are cited by the red tests; do not renumber. The mapping finding → change is in "G1 fix round 1" at the end.

Binding rules: DECISIONS #29 (k8x never edits the user's kubeconfig or `current-context`; a k8x-created credential file needs an amendment — see `proposal.md` "Open questions (maintainer)"), #34 (agents never add/remove/switch), #35 (terminal overlay is credential-free; `KUBECONFIG` list = what the picker shows), #39 (YAML parse budget), #41 (Zone A: Opus writes, Fable reviews), #46 (two gates per CS), #52/#53 (design self-approved by Opus; `docs/agent/ui-quality-checklist.md`).

## 1. Scope and vocabulary

- **Base files**: the files named by `KUBECONFIG` (split on the platform separator, empty parts dropped, duplicates removed), or `~/.kube/config` when that list is empty. Behaviour today, unchanged. **Base entries are exempt from the source deny-list, the file-reference containment (§3.6) and the trust gate (§3.7):** they are the user's own kubectl configuration and k8x never validated them. The exemption is deliberate and tested (`cs36_base_entries_are_exempt_*`).
- **Extra source**: a path the user added in k8x: `file` or `folder`. Stored as a path reference only; the file is never copied, edited or deleted by k8x (#29), except the one paste file of §5.
- **Merge order**: base files in order, then extra sources in configured order (a folder expands to its files, byte-wise sorted by file name). The **list** of contexts follows kubectl semantics: the first definition of a context name wins. **Resolution of a context's cluster and user does NOT follow kubectl** (§3.1 item 5, H2).
- Out of scope for v1: recursion, file watching (no `notify` in `Cargo.lock`; re-read on window focus and on Settings open, coalesced §3.8), a per-context "Test connection" button (OQ-4), palette commands (OQ-1b), importing from `~/.kube` subfolders by default, Windows junction tests (§4, L5).

### 1.1 Facts checked in the dependency source (G1: the review's kube-client claims were unverified)

Verified in `~/.cargo/registry` (read-only; kube-client 5.0.0, serde-saphyr 2.1.1):

| Claim | Result |
|---|---|
| `Kubeconfig::read_from` remaps relative `certificate-authority`, `client-certificate`, `client-key`, `token-file` against the file's directory (`file_config.rs:441-496`) | **True.** |
| It also remaps an exec `command` | **True, but only when the command contains `std::path::MAIN_SEPARATOR`** (`:478-484`). On Windows `./x` (forward slash) is NOT remapped and `Command::new` later resolves it against k8x's working directory. A bare name (`aws`) is untouched (PATH lookup). |
| gcp `cmd-path` runs a program and is remapped | **It runs** (`client/auth/mod.rs:438-444`, `Command::new(cmd)`) **and is NOT remapped** by `read_from`. A relative `cmd-path` therefore resolves against the process working directory. |
| exec plugins run inside client construction | **True.** `Auth::try_from(&AuthInfo)` (`auth/mod.rs:287`) is called from `config_ext.rs:353` (client build) and again on token refresh in `spawn_blocking` (`auth/mod.rs:216-218`). Any auth-provider (`gcp`, `oidc`, `azure`) goes through `token_from_provider` (`:288-308`); only `gcp` with `cmd-path` spawns a process, `oidc` refreshes over the network against the issuer named in the file. All are therefore trust-gated (H1). |
| `proxy-url`, `insecure-skip-tls-verify` honoured silently | **True** (`Cluster` fields, `config/mod.rs:350,370`). |
| YAML parse has a budget | `Kubeconfig::from_yaml`/`read_from` call `serde_saphyr::from_multiple` = `Options::default()` = default `Budget` (`de/budget.rs:277-299`): `max_aliases` 50 000, `max_anchors` 50 000, `max_nodes` 250 000, `max_events` 1 000 000, `max_depth` 64, `max_documents` 1 024. That is **liberal**, not a defence against alias bombs. The capped reader therefore calls `from_multiple_with_options::<Kubeconfig>` with an explicit tight budget (§3.2) and merges the documents itself with the public `Kubeconfig::merge` (DECISIONS #39 uses the same approach for manifests, `manifest.rs`). |
| `sha2` available without a new dependency | `sha2 0.10.9` is in `Cargo.lock` but only **transitively** (`tauri-codegen`, `wry`; `cargo tree -i sha2` shows no workspace crate declaring it). Using it needs one direct dependency line in `k8x-kube` (root `[workspace.dependencies]` + `crates/k8x-kube/Cargo.toml`); `Cargo.lock` gains the edge only, no new package. Per the Opus ruling this is allowed; it is recorded in `tasks.md` as an Opus/maintainer-ack item and nobody adds it outside 36-1. |

## 2. Settings: `kubeconfig.extraSources` (k8x-config, Zone A, slice 36-1)

New module `k8x_config::kubeconfig_sources` and two `SettingsStore` methods. **Frozen names** (imported by `crates/k8x-config/tests/kubeconfig_sources.rs`):

```rust
pub const KUBECONFIG_SOURCES_KEY: &str = "kubeconfig.extraSources";
pub const MAX_EXTRA_SOURCES: usize = 64;
pub const MAX_SOURCE_PATH_CHARS: usize = 1024;
pub enum SourceKind { File, Folder }               // serde camelCase: "file" | "folder"; specta::Type
pub struct ExtraSourceEntry { pub kind: SourceKind, pub path: String }  // deny_unknown_fields
pub fn validate_source_path(path: &str) -> Result<(), K8xError>;          // IpcValidation, never echoes
pub fn plan_add_source(existing: &[ExtraSourceEntry], new: &ExtraSourceEntry) -> Result<Vec<ExtraSourceEntry>, K8xError>;
pub fn plan_remove_source(existing: &[ExtraSourceEntry], kind: SourceKind, path: &str) -> Vec<ExtraSourceEntry>;
pub struct KubeconfigSourcesSnapshot { pub entries: Vec<ExtraSourceEntry>, pub dropped: usize }
impl SettingsStore {
    pub fn kubeconfig_sources(&self) -> KubeconfigSourcesSnapshot;          // never fails/writes/panics
    pub fn set_kubeconfig_sources(&self, e: &[ExtraSourceEntry]) -> Result<(), K8xError>;
}
```

Decisions:
- **Not a `SettingKey`.** `Settings` and `SettingsPatch` are `Copy`; a `Vec` would break that (ripples through `k8x-app`, UI bindings, ~10 tests). It also keeps the generic `config_set` / `config_reset` IPC from naming the key (`deny_unknown_fields` already rejects it) and makes "Reset all settings" keep the user's clusters. The file key is added to the `known` list of `parse_settings` so it never raises an `unknownKey` warning.
- **File shape:** `"kubeconfig.extraSources": [ { "kind": "file", "path": "/abs" }, ... ]`, written with the existing comment-preserving, atomic, 0600 machinery (`set_path_preserve`); only `kind` and `path`.
- **Path rules (`validate_source_path`, lexical, before any file-system call), extended by G1 M2:** non-empty; ≤ 1024 chars; absolute; no NUL/control chars (incl. `\u{7f}`); no `..` component; **no component equal (ASCII case-insensitively, on every platform: macOS volumes are case-insensitive) to `.ssh`, `.aws`, `.gnupg`, `.azure`, `.docker`, `.password-store`** (`.kube` is allowed). On Windows additionally: each component is compared after stripping trailing dots and spaces (`.ssh.`, `.ssh `); a `:` anywhere after the drive prefix is refused (NTFS alternate data stream `file:stream`, `::$DATA`); drive-letter path only (plain or `\\?\C:\`); UNC, `\\.\`, `\\?\UNC\`, `\\?\GLOBALROOT` and drive-relative (`D:x`) are refused (an SMB path would send NTLM credentials; same rule as `settings_dir`). 8.3 short names (`SSH~1`) cannot be seen lexically; they are handled by the canonicalize re-check of §3.2. No `~` expansion.
- **`\\?\C:\…` decision (planner reading of the M2 ruling, Opus may veto in one line):** the verbatim DRIVE form `\\?\C:\…` stays accepted, as in `settings_dir` (`docs/agent/03-security.md`: "`C:\…`, `\\?\C:\…`"), because `fs::canonicalize` on Windows always returns it and the trust store (§2.1) and the loader's post-canonicalize check (§3.2) must accept what canonicalize produces. The rejected forms are `\\.\`, `\\?\UNC\`, `\\?\GLOBALROOT`, any other `\\?\` non-drive form, and a `:` after the drive prefix (streams). Trust entries use these same rules, so a canonical Windows path round-trips (`cs36trust_validate_*` has a windows accept case). If Opus prefers the plain reading (reject every `\\?\` in user-typed paths), only the user-typed rule changes; trust entries and the loader keep accepting the canonical drive form.
- **Derives the tests need (frozen with the names).** `ProgramInfo`: `Clone, Debug, PartialEq, Eq` + `Serialize` camelCase + `specta::Type` (round 2). `ContextFlag`, `UnavailableReason`, `SourceStatus`, `SourceKind`, `SourceOrigin`: `Clone, Copy, PartialEq, Eq, Debug` + `Serialize` camelCase + `specta::Type` (k8x-config's `SourceKind`/`ExtraSourceEntry`/`TrustedEntry`: also `Deserialize`, `PartialEq`, `Debug`, `Clone`); `ContextMeta`, `FileReport`, `SourceReport`, `ShadowedContext`: `Debug, Serialize, specta::Type` (manual `Debug` only on `MergedKubeconfig`); `ConnectBlock`: `Debug, PartialEq`; `TrustedFile`: `Clone, Debug`; `ExtraSource`: `Clone, Debug`. The tests are read-only for the implementer, so a missing derive would be a type error they cannot fix.
- **Pure planning functions (M3).** `plan_add_source` fixes the validation order once, in Zone A and tested: (1) `validate_source_path`, (2) duplicate kind+path → `IpcValidation` "Already added.", (3) more than 64 → `IpcValidation` "At most 64 sources.". `plan_remove_source` drops exact kind+path matches (reference only). The Zone B command only calls them, then `set_kubeconfig_sources`.
- **Load is tolerant:** invalid entries are dropped and counted in `dropped` (no value echoed anywhere); more than 64 → first 64 kept, rest counted; a non-array value → empty list. **Write is strict:** invalid, duplicate (same kind+path) or > 64 → `IpcValidation`, file untouched.
- **Mapping to k8x-kube:** `k8x-kube` must not depend on `k8x-config` (no new edge). The app (Zone B) converts `ExtraSourceEntry` → `k8x_kube::kubeconfig::sources::ExtraSource` with a `match` that has no wildcard arm; `k8x-kube` re-validates every extra path itself (§3.2). The conversion is a thin wrapper by M3 (lint test, §7). Two `SourceKind` enums and two `MAX_EXTRA_SOURCES` exist by design; no 36-1 crate sees both, so the wrapper carries `const _: () = assert!(k8x_config::kubeconfig_sources::MAX_EXTRA_SOURCES == k8x_kube::kubeconfig::sources::MAX_EXTRA_SOURCES);` (allowed by the thin-wrapper lint; listed in tasks 36-2).
- **Rust validation is authoritative.** The UI helper `checkSourcePath` is instant feedback only.

### 2.1 Trust store (H1) — `k8x_config::kubeconfig_trust` (Zone A, slice 36-1)

Trust is a **per-file** decision stored by Rust, keyed to the canonical path and the SHA-256 of the exact bytes that were parsed. Folder membership never implies trust.

```rust
pub const TRUST_FILE_NAME: &str = "kubeconfig-trust.json";   // beside settings.json, same owner-only machinery
pub const MAX_TRUSTED_FILES: usize = 256;
pub struct TrustedEntry { pub path: String /* canonical */, pub sha256: String /* 64 lowercase hex */ }
pub fn validate_trust_entry(e: &TrustedEntry) -> Result<(), K8xError>;   // lexical path rules of §2 + hex shape
impl SettingsStore {
    pub fn kubeconfig_trust(&self) -> Vec<TrustedEntry>;                 // tolerant: corrupt/untrusted file = EMPTY (fail closed)
    pub fn trust_kubeconfig_file(&self, e: TrustedEntry) -> Result<(), K8xError>;   // replaces the same path; beyond 256 the oldest is dropped
    pub fn untrust_kubeconfig_file(&self, path: &str) -> Result<bool, K8xError>;     // exact canonical key; Ok(false) = nothing removed (C4)
}
```

- A separate file (not a `settings.json` key) so a settings reset, a hand-edited settings file or the generic settings IPC can never grant or reset trust; written atomically, `create_new` temp + rename, 0600, same untrusted-dir rules as `settings.json` (an untrusted dir = nothing trusted, nothing written).
- Nothing trusted is ever logged; the entries hold a path and a hash only.
- **Untrust takes the canonical key, never a display path (C4, round 2).** The key is `FileReport.trust_key` (§3), which is exactly the string `trust_candidate` produced (on Windows the verbatim `\\?\C:\…` form). `untrust_kubeconfig_file` compares exact strings and returns `Ok(true)` when an entry was removed and `Ok(false)` when none matched, so the UI can say "Nothing to revoke" instead of silently doing nothing. Removing a source drops the trust entries of its files (`MergedKubeconfig::trust_keys_for`, §3).
- The **hash is computed by k8x-kube** over the in-memory bytes that were parsed (no re-read, so the bytes that were trusted are the bytes that connect). k8x-config only stores strings. `sha2` is therefore a direct dependency of `k8x-kube` only (§1.1).

## 3. Loader: `k8x_kube::kubeconfig::sources` (Zone A, slice 36-1)

New file `crates/k8x-kube/src/kubeconfig/sources.rs`, `pub mod sources;` in `mod.rs`. **Frozen names** (imported by `crates/k8x-kube/tests/sources_merge.rs` and `sources_paste.rs`):

```rust
pub const FOLDER_MAX_FILES: usize = 100;
pub const SOURCE_FILE_MAX_BYTES: u64 = 1024 * 1024;
pub const MAX_EXTRA_SOURCES: usize = 64;
pub const GLOBAL_MAX_FILES: usize = 256;                      // across ALL sources per load (M5)
pub const GLOBAL_MAX_BYTES: u64 = 16 * 1024 * 1024;           // bytes read per load (M5)
pub const DIR_MAX_ENTRIES: usize = 10_000;                    // directory entries enumerated per folder (M5)
pub const LOAD_TIMEOUT: Duration = Duration::from_secs(5);    // wall clock per load (M5)
pub const TERMINAL_KUBECONFIG_MAX_BYTES: usize = 16 * 1024;   // L3
pub struct LoadLimits { pub max_files: usize, pub max_bytes: u64, pub max_dir_entries: usize, pub timeout: Duration } // Default = the consts
pub enum SourceKind { File, Folder }                       // Copy, PartialEq, Serialize(camelCase), specta::Type
pub enum SourceOrigin { Base, Extra }                      // same derives
pub enum SourceStatus { Ok, Missing, NotRegularFile, NotADirectory, TooLarge, Unreadable, Invalid,
                        NotAllowed /* deny-list, containment of the path, UNC, ... (M2) */,
                        OverLimit  /* skipped: a global cap or the timeout was reached (M5) */ }
pub enum ContextFlag { InsecureSkipTlsVerify, ProxyUrl }   // serde camelCase (M1)
pub enum UnavailableReason { CrossFileReference, FileReferenceNotAllowed, ProgramPathNotAllowed,
                             ProgramEnvNotAllowed /* C1: exec.env names a variable outside the allow-list */ } // camelCase
pub struct ExtraSource { pub kind: SourceKind, pub path: PathBuf }
pub struct TrustedFile { pub path: PathBuf /* canonical */, pub sha256: String }
pub struct FileReport   { pub path: String, pub status: SourceStatus, pub contexts: usize,
                          pub digest: Option<String>,        // sha256 hex of the bytes read (Ok or Invalid), else None
                          pub runs_programs: Vec<String>,    // basenames only, de-duplicated
                          pub flags: Vec<ContextFlag>,       // de-duplicated
                          pub needs_trust: bool, pub trusted: bool,
                          pub in_terminal: bool,             // false = kept out of the terminal KUBECONFIG (§3.5)
                          pub programs: Vec<ProgramInfo>,    // C2: one per distinct program of ANY user of the file, sorted by name
                          pub trust_key: Option<String> }    // C4: canonical path string = the trust-store key; None unless Ok/Invalid
pub struct ProgramInfo  { pub name: String,                  // basename (same rule as runs_program)
                          pub absolute: bool,                // command / cmd-path was an absolute path (false = PATH lookup)
                          pub arg_count: usize,              // exec.args / gcp cmd-args word count; the values are never reported
                          pub env_names: Vec<String>,        // exec.env NAMES as written, sorted, de-duplicated; values never
                          pub interpreter: bool }            // is_shell_or_interpreter(name): stronger warning in the UI
pub struct SourceReport { pub origin: SourceOrigin, pub kind: SourceKind, pub path: String,
                          pub status: SourceStatus, pub files: Vec<FileReport>, pub truncated: bool }
pub struct ShadowedContext { pub name: String, pub source: String, pub winner: String }
pub struct ContextMeta { pub name: String, pub origin: SourceOrigin, pub file: String,
                         pub runs_program: Option<String>,   // basename of exec command / auth-provider cmd-path or provider name; NEVER args or env
                         pub flags: Vec<ContextFlag>, pub needs_trust: bool,
                         pub unavailable: Option<UnavailableReason> }
pub struct MergedKubeconfig { pub contexts: Vec<ContextInfo>, pub context_meta: Vec<ContextMeta> /* same order */,
                              pub shadowed: Vec<ShadowedContext>, pub sources: Vec<SourceReport> /* + private parsed files */ }
pub enum ConnectBlock { UnknownContext, NoCurrentContext, NeedsTrust, Unavailable(UnavailableReason) }  // Display = static text; From<ConnectBlock> for K8xError = IpcValidation
impl MergedKubeconfig {
    pub fn connectable(&self, context: Option<&str>) -> Result<Kubeconfig, ConnectBlock>;   // the ONLY way out (§3.7); a single-context config
    pub fn readable_extra_files(&self) -> Vec<PathBuf>;     // Ok files of extra sources, in merge order (report/UI)
    pub fn terminal_extra_files(&self) -> Vec<PathBuf>;     // the subset allowed in the terminal KUBECONFIG (§3.5)
    pub fn trust_keys_for(&self, kind: SourceKind, path: &Path) -> Vec<String>; // C4: trust keys of the files of that source (remove drops them)
}
pub fn exec_env_allowed(name: &str, value: &str, proxy_flag: bool) -> bool; // C1: pure allow-list, case-insensitive; value inspected, never reported (§3.7)
pub fn is_shell_or_interpreter(basename: &str) -> bool;          // C2: pure, case-insensitive, strips .exe/.cmd/.bat/.com
pub fn load_merged(base: &[PathBuf], extra: &[ExtraSource]) -> MergedKubeconfig;    // = load_merged_with(.., &[], &LoadLimits::default()); nothing trusted
pub fn load_merged_with(base: &[PathBuf], extra: &[ExtraSource], trusted: &[TrustedFile], limits: &LoadLimits) -> MergedKubeconfig; // infallible
pub fn trust_candidate(path: &Path, expected_sha256: &str) -> Result<TrustedFile, K8xError>;   // §3.7 trust command core
pub fn add_error_for(status: SourceStatus) -> Option<K8xError>;                      // static IpcValidation per status; None for Ok
pub struct ReloadGate;    // §3.8: ReloadGate::new(), begin(&self) -> Option<ReloadTicket>
pub struct ReloadTicket;  // finish(self) -> bool (a rerun was requested meanwhile)
pub fn base_paths(env: Option<&OsStr>, default: Option<&Path>, sep: char) -> Vec<PathBuf>;
pub fn terminal_kubeconfig_list(env: Option<&OsStr>, default: Option<&Path>,
                                extra_files: &[PathBuf], sep: char) -> Result<Option<OsString>, K8xError>;
pub struct TerminalKubeconfig { pub value: Option<OsString>, pub dropped_extra: usize }
pub fn terminal_kubeconfig_value(env: Option<&OsStr>, default: Option<&Path>, extra_files: &[PathBuf],
                                 sep: char, max_bytes: usize) -> Result<TerminalKubeconfig, K8xError>;
#[cfg(unix)] pub fn same_file_identity(a: &std::fs::Metadata, b: &std::fs::Metadata) -> bool;   // dev + inode
```

`ContextInfo` gains `source: Option<String>` (`#[serde(default, skip_serializing_if = "Option::is_none")]`, `#[specta(optional)]`) and `fn for_agent(&self) -> ContextInfo` (returns a copy with `source: None`, L2). `context_infos()` and `list_contexts_from()` keep `None`; `load_merged*` fills `Some`. The previous whole-merge accessor `MergedKubeconfig::kubeconfig()` is **removed** from the contract: connect and overlay get their `Kubeconfig` only from `connectable` (§3.7). Ripple (OQ-8): `crates/k8x-core/tests/wire.rs:36` builds a `ContextInfo` literal and needs `source: None` (existing READ-ONLY test, Opus integrity-ack item).

### 3.1 Behaviour

1. `load_merged*` never returns an error and never panics. Every problem is a status in `sources`; one broken file never hides working clusters. Base-file problems are reported too (legacy `list_contexts()` keeps its `Err`; CLI unchanged).
2. At most `MAX_EXTRA_SOURCES` extra sources are processed (the rest ignored). Reports are in merge order.
3. **Merge:** each file is parsed on its own (§3.2), then merged with `Kubeconfig::merge` (first wins by name). A `kind`/`apiVersion` mismatch marks only that file `Invalid` and the load continues.
4. **Shadowed:** a context name already defined by an earlier file is listed once as `ShadowedContext { name, source: <losing file>, winner: <winning file> }`. Cluster/user name clashes are not listed in `shadowed`; they make contexts unavailable (item 5).
5. **Resolution is per defining file (H2, OQ-3 decided = refuse).**
   - Each listed context carries the `server` / `namespace` of **its own file's** cluster and context entries, never another file's.
   - An **extra-source** context is `Unavailable(CrossFileReference)` when its `cluster` or its `user` (if it names one) is **not defined in the same file**, OR when that cluster/user name is **also defined in any earlier file** (base or extra, merge order). The second clause is needed because `Kubeconfig::merge` and `kubectl` in the terminal pick the earlier definition: it is the hijack of the review (an `a-evil.yaml` cluster `prod-cluster` capturing `prod.yaml`'s token).
   - A **base-file** context resolves cluster/user inside the **base files only** (kubectl semantics between base files, unchanged). A base context whose cluster/user exists only in an extra source is `Unavailable(CrossFileReference)`: an extra source never supplies a cluster or user for a base context.
   - Unavailable contexts stay in `contexts` and `context_meta` (stable names for the picker, which disables them) and `connectable` refuses them with a static reason (§3.7).
6. **`current` comes from base files only (M6).** `ContextInfo.current` is true only for the first non-empty `current-context` of the **base** files, and only if that context is itself defined by a base file. An extra source never supplies `current-context`; `connectable(None)` resolves only that value and returns `ConnectBlock::NoCurrentContext` otherwise (it never selects an extra-source context).

### 3.2 File and folder rules (Q3 = a), path re-validation (M2), parse budget (M5)

- **Extra paths are re-validated by the loader** (defence in depth; the loader gets raw `PathBuf`s): same lexical rules as §2 (kube-side copy, pinned by the same vectors), and after the open the **canonical** path is computed (`fs::canonicalize`) and the deny-list is re-applied to it, for file AND folder sources (a symlink or junction in the path, an 8.3 short name or a mapped drive can no longer smuggle `.ssh`; a canonical `\\?\UNC\…` result is refused, so mapped network drives are not supported). A refusal is `NotAllowed` and nothing is read. Base entries are exempt (§1).
- **File source:** may be a symlink the user chose (kubectl follows `~/.kube/config -> dotfiles`) **as long as the canonical target passes the deny-list**. A directory → `NotRegularFile`; missing → `Missing`. **A file source reports itself as exactly one `FileReport` in `SourceReport.files`** (same path, same status, digest and trust fields), so the UI renders the trust block the same way for files and folder children.
- **Folder source:** non-recursive; sub-directories are skipped silently; names starting with `.` are skipped silently; **symlinks, reparse points, FIFOs, sockets, devices and (unix) files with more than one hard link are listed as `NotRegularFile`, never opened, never followed, and count toward the cap**; at most `DIR_MAX_ENTRIES` directory entries are enumerated (then `truncated = true`; the examined files are then not a stable prefix); regular files are examined in byte-wise file-name order; at most `FOLDER_MAX_FILES` entries are examined and `truncated = true` when more existed; a file given as a folder → `NotADirectory`; missing → `Missing`; unreadable → `Unreadable`.
- **Per file:** the opened handle is re-checked to be a regular file and, on unix, to have the same `(dev, inode)` as the pre-open `symlink_metadata` (`same_file_identity`; the path-swap race, like `overlay::read_overlay_pin`; on Windows the canonical-path re-check is the only defence and a swap test is not reproducible, see §4 T3); size checked on the handle (`metadata().len()`), then read through `take(SOURCE_FILE_MAX_BYTES + 1)`, `TooLarge` if exceeded. Exactly 1 MiB is accepted. Not valid UTF-8 / YAML / kubeconfig → `Invalid`. Zero contexts → `Ok`, `contexts: 0`.
- **Parse (M5):** `serde_saphyr::from_multiple_with_options::<Kubeconfig>` with `Budget { max_documents: 16, max_anchors: 64, max_aliases: 64, max_nodes: 100_000, max_events: 400_000, max_depth: 32, .. }` (default for the rest), then `Kubeconfig::merge` per document. A budget breach is `Invalid` (never echoed). Real kubeconfigs use no or very few anchors; the numbers are the planner's proposal and Fable may tighten them. The budget applies to base files too (same reader).
- **Global caps per load (M5):** `GLOBAL_MAX_FILES` files and `GLOBAL_MAX_BYTES` bytes across all sources (a file is read only if the running byte total plus its handle size stays within the cap), and a wall-clock `LOAD_TIMEOUT` checked between files and while enumerating. A file or source not processed because of a cap or the timeout is reported `OverLimit` (the UI says "Skipped: too many files or too slow. Remove a source."). `LoadLimits` makes the caps testable with small values.
- The relative-path remap of §3.3 is re-applied **after** parsing, and M1's containment (§3.6) is evaluated on the remapped, canonicalized value.

### 3.3 Why not `Kubeconfig::read_from`

It reads the whole file without a cap, parses with the liberal default budget (§1.1), and **rewrites relative references** (`certificate-authority`, `client-certificate`, `client-key`, `token-file`, and an exec `command` that contains `MAIN_SEPARATOR`) to absolute paths against the file's directory (`file_config.rs:441-496`). The capped reader (bytes → budgeted parse → `Kubeconfig::merge`) MUST re-apply the same remap for the four file references, or an imported file's CA/key silently stops working. For **extra sources the exec `command` and gcp `cmd-path` are never remapped**: a relative one is refused (§3.7). Pinned by `cs36_relative_file_references_resolve_against_the_files_directory` and `cs36_relative_or_colocated_program_path_is_refused_not_remapped`.

### 3.4 Connect and terminal use the same merged config

| Call site | Zone | Slice |
|---|---|---|
| `k8x-kube/src/client.rs:52` `ClusterConnection::connect_with` (`Kubeconfig::read()`) | A | 36-1: add `connect_with_kubeconfig(kc: Kubeconfig, ...)` (delegates to `auth::connect_kubeconfig`); `connect_with` keeps its signature for CLI and tests |
| `k8x-kube/src/kubeconfig/mod.rs` `list_contexts()` | A | 36-1: unchanged (the app calls `load_merged_with`) |
| `k8x-app/src/commands.rs:80/163` `cluster_list_contexts`, `cluster_connect` | B | 36-2: read settings + trust → `load_merged_with` → list / `connectable(name)` → `connect_with_kubeconfig`; **`cluster_connect(None)` goes through `connectable(None)`** (M6) |
| `k8x-app/src/terminal.rs:111/157/453` + `k8x-term/src/kubeconfig_load.rs:51` | B | 36-2: `load_user_kubeconfig` gains a merged variant; overlay built from `connectable(name)`; `OpenSpec.user_kubeconfig` = `terminal_kubeconfig_value(..).value` |

The merged data never leaves Rust: `MergedKubeconfig` has a manual `Debug` (counts and statuses only) and no `Serialize` over the parsed kubeconfigs. Pinned by `cs36_nothing_leaks_credentials_into_debug_or_json` and `cs36_overlay_for_an_extra_source_context_copies_cluster_and_user_from_that_file`.

### 3.5 Terminal `KUBECONFIG` (DECISIONS #35; H1, H2, L3)

`terminal_kubeconfig_value` = base parts (`base_paths` rules; **never dropped**, they are the user's own list) + `terminal_extra_files`, de-duplicated, order kept, `value: None` when empty; it **fails closed** (`IpcValidation`) when any path contains the list separator. `terminal_extra_files` is the set of `Ok` files of extra sources minus any file for which **at least one** of these holds (fail closed, whole file): a context of the file `needs_trust` and is not trusted; any context is `Unavailable(..)` (so `kubectl` could not be stopped from using the bad reference); a cluster or user name defined by the file is also defined, or referenced by a context, in an earlier file (kubectl would resolve it across files, which `connectable` refuses). **Per file, over every user and cluster of the file (N5, round 2):** `kubectl --user=x` / `--cluster=y` in the terminal reaches entries that no context references, so the file-level `FileReport.needs_trust` and `in_terminal` are computed over ALL `users` and `clusters` of the file, not only over the users and clusters its contexts name: an unreferenced exec / auth-provider user or an unreferenced cluster with a flag makes the file need trust and keeps it out of the terminal until trusted; an unreferenced user that would be `Unavailable` (relative / co-located / lexically refused program path, env outside the allow-list; checked with `proxy_flag = false`) keeps the file out of the terminal even when trusted. Context-level `ContextMeta.needs_trust` stays per context, so a plain context of such a file is still connectable (`connectable` builds a single-context config with only that context's user and cluster). Excluded files carry `in_terminal: false` in their `FileReport` and the UI says so. Files that are `Invalid`/`Missing`/`TooLarge`/`NotAllowed`/`OverLimit` are never passed.

**L3:** `terminal_kubeconfig_value` appends extra files in order while the total value length stays ≤ `max_bytes` (`TERMINAL_KUBECONFIG_MAX_BYTES` = 16 KiB, well under the 32 767-char Windows limit); the first file that does not fit and every later one are dropped **whole** (never truncated mid-path) and counted in `dropped_extra` (the UI shows a note). `terminal_kubeconfig_list` keeps its signature and is the same function with the default cap. The terminal list is a snapshot at terminal open; `kubectl config set-context` in that terminal may write to an extra file exactly as plain kubectl would (documented residual; k8x itself never writes). **Trust residual (T12):** the content hash binds the file at *connect* time, not an already-open terminal: `kubectl` re-reads its files on every command, so a trusted file that is edited after a terminal opened is used by `kubectl` in that terminal until the terminal closes. Documented, not fixable without copying credentials (forbidden by #29/#35).

### 3.6 File references inside an extra file (M1)

For **extra sources only**, after the §3.3 remap, each of `token-file`, `client-key`, `client-certificate`, `certificate-authority` is canonicalized (if the target is missing: lexically normalized, `..` refused) and must (1) lie in the kubeconfig file's canonical directory or below, and (2) not pass through a deny-listed component. Otherwise the context that uses it is `Unavailable(FileReferenceNotAllowed)`. A symlink inside the directory that points outside is therefore refused. `insecure-skip-tls-verify: true` and `proxy-url` set the flags `InsecureSkipTlsVerify` / `ProxyUrl` on the contexts that use that cluster; flags require trust (§3.7) like a program does. Inline `*-data` fields are unrestricted (they are content, not references).

### 3.7 Programs, flags and the trust gate (H1) — `connectable`

- **`runs_program`** per context: the resolved user's `exec.command` basename; else the `auth-provider`'s `cmd-path` basename (`gcp`); else the auth-provider `name` (`oidc`, `azure`; these do not spawn a process but act on file-supplied settings and are gated the same). Basename only (last `/` or `\` component, ≤ 64 chars, control characters dropped). Argument values, env values and the full path are never reported, logged or serialized; the non-secret indicators of `FileReport.programs` (C2, below) are.
- **`FileReport.programs` (C2, round 2):** one `ProgramInfo` per distinct program of the file (exec `command`, gcp `cmd-path`; over all users, N5), de-duplicated on all fields, sorted by `name`. `absolute` says whether the program is a fixed path or a PATH lookup; `arg_count` is `exec.args.len()` or the whitespace word count of gcp `cmd-args`; `env_names` are the `exec.env` names as written, sorted, de-duplicated (every name is listed, also a refused one, so the Unavailable row can show what was refused; names are not secrets, values are); `interpreter = is_shell_or_interpreter(name)`. `is_shell_or_interpreter` is ASCII case-insensitive, strips one trailing `.exe` / `.cmd` / `.bat` / `.com`, and is true for `sh`, `bash`, `zsh`, `cmd`, `powershell`, `pwsh`, `python*`, `node`, `perl`, `ruby`, `wscript`, `cscript`, `mshta`, `rundll32`, plus `env` (it launches any of them; addition to the review list). oidc / azure (no process) get no `ProgramInfo`. The UI shows the indicators in the trust block and a stronger warning for an interpreter (ui-ux §2.4). The **full program path is not reported** (it can name a user's home and other private folders, and the round-1 no-leak test pins `PROGDIR-MARKER` out of every report); `tasks.md` lists this as an open question for the reviewer.
- **Programs that may not run at all (extra sources, no trust override):** an `exec.command` or `cmd-path` that is **relative** (contains `/` or `\` — both separators are checked on every platform — and is not absolute) or that resolves **inside the kubeconfig file's directory** (absolute, canonical parent equal to or below the directory) makes the context `Unavailable(ProgramPathNotAllowed)`. Never remapped, never executed. A **bare** name (`aws`, `gke-gcloud-auth-plugin`) is a PATH lookup: allowed, but trust-gated; refusing it would break every EKS/GKE file. An **absolute** `command` / `cmd-path` must also pass the §2 lexical rules (kube-side copy: control characters, `..`, a deny-listed component such as `.ssh`, and on Windows drive-letter only, so UNC, `\\.\`, `\\?\UNC\`, `\\?\GLOBALROOT` and a `:` after the drive are refused) or the context is `Unavailable(ProgramPathNotAllowed)` (C1).
- **Program environment allow-list (C1 / N1, round 2; extra sources, no trust override).** kube-client passes `exec.env` to the child (`cmd.envs`), so `PATH`, `LD_PRELOAD`, `NODE_OPTIONS` and similar would steer which binary or library runs and defeat both the program-path rule and the trust prompt. Every `exec.env` entry of the resolved user must satisfy `exec_env_allowed(name, value, proxy_flag)`, else the context is `Unavailable(ProgramEnvNotAllowed)`; trust never overrides it. The rule, on the ASCII-uppercased name: empty, containing `=` or a control character → refused; then explicitly refused (inner denials inside the allowed prefixes): `KUBECONFIG`, `KUBE_EDITOR`, `KUBECTL_*`, `CLOUDSDK_PYTHON*`, `GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES`; then allowed: `AWS_*`, `GOOGLE_*`, `CLOUDSDK_*`, `AZURE_*`, `KUBE*`, and `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `ALL_PROXY` only when `proxy_flag` (the context's cluster carries `ContextFlag::ProxyUrl`, so the user sees and trusts the proxy); everything else is refused (so `PATH`, `PATHEXT`, `COMSPEC`, `SYSTEMROOT`, `LD_*`, `DYLD_*`, `NODE_OPTIONS`, `PYTHON*`, `PERL5*`, `RUBY*`, `BASH_ENV`, `ENV`, `IFS`, `HOME`, `USERPROFILE` are refused by construction). **Value rule** for an allowed non-proxy name (tightening beyond the review, see open questions): a value that looks like a file path (starts with `/`, `\`, `~` or `.`, contains `\`, or starts with a drive letter followed by `:`) is refused, because `AWS_CONFIG_FILE`, `GOOGLE_APPLICATION_CREDENTIALS`, `CLOUDSDK_CONFIG` and similar point the plugin at a file that can itself name a program (`credential_process`); ARNs (`arn:aws:iam::1:role/x`), profile, region and project names pass. The value is inspected, never reported. Precedence when several reasons apply: `CrossFileReference`, `FileReferenceNotAllowed`, `ProgramPathNotAllowed`, `ProgramEnvNotAllowed` (first wins; static text only).
- **Trust required** (per context for `connectable`; per file over all users and clusters for `FileReport.needs_trust` / `in_terminal`, §3.5 N5) for an extra-source context when `runs_program.is_some()` or `flags` is non-empty and the file is not trusted: `needs_trust = true`, `connectable` returns `ConnectBlock::NeedsTrust`. Trusted means: a `TrustedFile` whose canonical `path` equals the file's canonical path **and** whose `sha256` equals the digest of the bytes parsed in this load. Any content change invalidates it (the digest differs); a moved or replaced file is a different canonical path. Trust never makes an unavailable context connectable.
- **The trust command core `trust_candidate(path, expected_sha256)`** re-canonicalizes, re-applies the deny-list, re-reads through the capped reader, hashes, and returns the `TrustedFile` only if the hash equals the digest the UI displayed (`expected_sha256`); otherwise `IpcValidation` "The file changed. Review it again." (no TOCTOU between display and click). The Zone B command then calls `SettingsStore::trust_kubeconfig_file`. **`untrust` removes by the canonical key** `FileReport.trust_key` (= `trust_candidate(..).path` as a string; C4) and returns whether an entry was removed; `kubeconfig_source_remove` also untrusts every key `trust_keys_for(kind, path)` returns for the removed source. Accepted residual: a source whose file cannot be canonicalized at removal time (missing, unreadable) yields no key and its entry stays until the 256-entry rotation; the entry is bound to a content hash and grants nothing to other bytes.
- **`connectable(context)`** is the single enforcement point (Zone A, tested): unknown name → `UnknownContext`; `None` → §3.1 item 6; unavailable → `Unavailable(reason)`; `needs_trust` → `NeedsTrust`; otherwise a `Kubeconfig` with exactly that one context, `current-context` set to it, and the cluster/user of its **defining file** (extra source: that file only; base context: the merged base files). The terminal overlay is built from this value. `From<ConnectBlock> for K8xError` maps to `IpcValidation` with static text (no path, no name).
- **UI** (ui-ux.md §2.4): per source row "Runs a program: aws · found on PATH · 1 argument · sets AWS_PROFILE" (C2) / flag list, a stronger warning line for a shell or interpreter, and an explicit **Trust** action; trusted files show "Trusted" and **Revoke** (sends `trust_key`).

### 3.8 Reload coalescing (M5)

`ReloadGate`: `begin() -> Option<ReloadTicket>` returns `None` when a load is already in flight and remembers that another was requested; `ReloadTicket::finish(self) -> bool` returns true when a rerun was requested meanwhile (then exactly one more load runs). `kubeconfig_sources_get`, the focus handler and `cluster_list_contexts` share one gate in the app; the UI additionally never starts a reload while one is pending.

## 4. Threat model

| # | Threat | Mitigation | Pinned by |
|---|---|---|---|
| T1 | Path traversal / odd paths from the UI (IPC string) | `validate_source_path` (§2, incl. Windows variants), validated at add time, again on every load by `k8x-kube` | `cs36cfg_validate_*`, `cs36_extra_source_paths_are_revalidated_*` |
| T2 | UNC/device path → NTLM leak or device open | Windows drive-letter only; refused before any fs call; canonical `\\?\UNC` refused | `cs36cfg_validate_rejects_*` (windows) |
| T3 | Symlink / hard link / junction → read an arbitrary file or add it to the terminal list | folder children never followed, hard-linked files refused (unix); explicit file/folder sources are canonicalized and the deny-list re-applied; handle re-checked | `cs36_folder_children_that_are_symlinks_*`, `cs36_symlink_into_a_denied_directory_*`, `cs36_hard_linked_*`, `cs36_same_file_identity_*`. **Deferred:** Windows junction/reparse-child tests (creating a junction needs a `mklink /J` shell-out or elevated privileges in CI; the same canonicalize + deny-list code path is exercised by the unix symlink tests) and a real handle-swap race test (not deterministic) |
| T4 | Huge or endless file / FIFO / device / many files → memory, CPU or hang | per-file 1 MiB, 100 per folder, **256 files / 16 MiB / 10 000 entries / 5 s per load**, 64 sources, tight YAML budget, FIFO never opened, reload gate | `cs36_file_size_cap_*`, `cs36_global_*`, `cs36_alias_bomb_*`, `cs36_load_timeout_*`, `cs36_reload_gate_*` |
| T5 | Credential data reaching UI, logs, errors, Debug, agents | `ContextInfo`/reports carry names, URLs, paths and program **basenames** only; manual `Debug`; static reasons only; the three existing `{err}` mappers get static reasons in 36-1 (L1) | `cs36_nothing_leaks_*`, `cs36_invalid_file_is_reported_*`, `cs36_runs_program_reports_basename_only`, `cs36_error_mappers_never_echo_file_content` |
| T6 | Agent adds/removes/lists/trusts sources or reads local paths | no MCP/ACP/agent code names the feature; all six commands are `OWNER_ONLY`; any agent-facing context list must use `ContextInfo::for_agent` | `cs36_agent_crates_never_name_*`, `cs36_owner_only_*`, `cs36_context_for_agent_has_no_source`, `cs36_agent_crates_use_for_agent_*` |
| T7 | Webview compromise adds a hostile path or trusts a file | same trust as every other IPC command; trust needs the displayed hash, so a swapped file cannot be trusted blind; nothing is ever written to a source (#29). **Accepted residual (N6):** a compromised webview can read the digest and call the trust command itself (also paste + trust + connect); accepted because the same webview already drives a local terminal; a native confirmation dialog is a later option | design review |
| T8 | Cross-file cluster/user reference → credentials sent to another file's server (H2) | per-file resolution; `CrossFileReference`; earlier-file name clash; extra never supplies a base ctx; terminal exclusion | `cs36_cluster_reference_that_resolves_to_another_file_is_refused`, `cs36_*_base_context_*`, `cs36_terminal_*` |
| T9 | Paste: overwrite / symlink-follow / world-readable credential file / arbitrary target | fixed app-owned dir, single-component validated name, `create_new`, 0600 (unix) / inherited per-user ACL (Windows), reparse points refused, half-written file removed, 1 MiB cap before parse (§5); persistent credential file needs the #29 amendment | `cs36p_*` |
| T10 | Settings/trust write races / corruption | existing atomic, comment-preserving, 0600 store; a refused write changes nothing | `cs36cfg_set_rejects_*`, `cs36trust_*` |
| T11 | Stale reads of a source the user replaced | re-read on window focus / Settings open (coalesced); each load re-validates; no cache of file content; trust is bound to a content hash | design |
| T12 | An imported file runs a program or changes network behaviour on connect (H1/M1) | `runs_program`/flags reported, trust per file + content hash, relative/co-located program refused, terminal list excludes untrusted files | `cs36_exec_*`, `cs36_trusted_*`, `cs36_flags_*`, `cs36_folder_membership_*` |
| T13 | An imported file references local files (`token-file`, keys, CA) to exfiltrate them (M1) | containment in the file's directory + deny-list; base exempt | `cs36_file_references_*` |
| T14 | An extra source steers `cluster_connect(None)` through `current-context` (M6) | `current` from base only; `connectable(None)` never selects an extra context | `cs36_current_context_*` |
| T15 | An imported file steers WHICH program or library runs through `exec.env` (`PATH`, `LD_PRELOAD`, `DYLD_*`, `NODE_OPTIONS`, `PYTHON*`, …) or a path-valued tool setting, or hides a shell behind a harmless-looking name (N1, N2) | `exec_env_allowed` allow-list with inner denials and the path-value rule, `ProgramEnvNotAllowed` with no trust override; absolute program paths held to the §2 lexical rules; trust block shows absolute/PATH, argument count, env names and a shell/interpreter warning; per-file computation over unreferenced users (N5) | `cs36_exec_env_*`, `cs36_absolute_program_path_*`, `cs36_program_indicators_*`, `cs36_unreferenced_*`, `cs36_is_shell_or_interpreter_*` |
| T16 | Revoke or source removal silently leaves a trust entry behind (N4) | untrust by the canonical `trust_key`, returns whether an entry was removed; remove drops `trust_keys_for` | `cs36_trust_key_*`, `cs36trust_untrust_*`, ipc_guard `cs36_untrust_*` / `cs36_remove_*` |
| T17 | Zone B wiring bypasses the Zone A gates (terminal list, connect, trust order) (N3) | source lints over `commands.rs`, `terminal.rs`, `k8x-term` | ipc_guard `cs36_terminal_wiring_*`, `cs36_connect_wiring_*`, `cs36_trust_command_*` |

## 5. Paste import (Zone A, slice 36-4; Q1 = a, OQ-5 decided, M4)

The user no longer types an arbitrary target path (the review showed a lexical "under the profile" check is defeated by a junction, and `D:\shared\kc.yaml` inherits a shared ACL). Rust chooses the **folder**; the user picks only a **file name**.

```rust
pub const PASTE_NAME_MAX_CHARS: usize = 64;
pub fn paste_dir(local_app_data: &Path) -> PathBuf;                // <local app data>/k8x/kubeconfigs   (NOT Roaming)
pub fn validate_paste_name(name: &str) -> Result<(), K8xError>;    // pure
pub struct PastedKubeconfig { pub path: PathBuf, pub contexts: Vec<ContextInfo> }   // Debug (derives: §2)
pub fn create_pasted_kubeconfig(local_app_data: &Path, file_name: &str, text: &str) -> Result<PastedKubeconfig, K8xError>;
```

1. **Name rule (`validate_paste_name`):** one path component; ASCII letters, digits, `-`, `_`, `.`; no leading dot; no trailing dot; ends with `.yaml` or `.yml` (case-insensitive); ≤ 64 characters; not a Windows reserved device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`, with or without extension). No separators, `:` or `..` (so no ADS, no traversal). Refusal is `IpcValidation`, never echoes the name.
2. **Order:** (a) `text.len() ≤ SOURCE_FILE_MAX_BYTES` (1 MiB) **before** any parse (the IPC boundary also caps it), (b) name rule, (c) `local_app_data` is absolute and exists, (d) budgeted parse (§3.2) succeeds with ≥ 1 context. Errors are static (never the content or the parse error).
3. **Target folder:** `<local app data>/k8x/kubeconfigs/` is created component by component when missing (`k8x` and `kubeconfigs`; unix mode 0700; Windows: inherited ACL of the per-user LocalAppData directory, the same model DECISIONS #35 accepts for overlays; no `icacls`, no `unsafe`, no new dependency). An existing component that is a symlink or a reparse point is refused (never followed); the same for the target name.
4. **Create:** `OpenOptions::new().write(true).create_new(true)` (+ `mode(0o600)` at open on unix), write the pasted bytes exactly (never re-serialized), `flush`; **on any write/flush error the half-written file is removed**; an existing file or symlink at the target → error, nothing touched. The call returns the new `path` and the `ContextInfo`s of the pasted text (`source: None`); the Zone B command then adds `path` as a `file` source through `plan_add_source`.
5. **DECISIONS #29:** this creates a persistent credential file inside an app-owned directory. #29 forbids that without an amendment: **the amendment request is in `proposal.md` "Open questions (maintainer)" and 36-4 is blocked on it.** k8x never edits the file afterwards, never logs the text or the path, and removing the source never deletes it (the UI says where the file is and that the user can delete it).

## 6. Rulings and risks

- R1 Source reference only, no copy (#29) — except the paste file (§5). R2 Folder rules §3.2 (Q3). R3 kubectl first-wins for the **list** + shadowed (Q2). R4 Validate on add = parse + list contexts, no network (Q4). R5 Paste = create-only, app-owned folder (Q1, OQ-5).
- **R6 (changed by G1 H2)** Cluster and user resolve **inside the defining file only**; a cross-file reference is refused (`CrossFileReference`). This deliberately differs from kubectl for extra sources: a folder composes `KUBECONFIG` implicitly, unlike a user who sets it on purpose.
- R7 Re-read, not watch: no `notify` in `Cargo.lock`. The UI refreshes on window focus, on opening Settings > Kubeconfig sources and after each command, through one coalesced gate (§3.8). Worst case per load is bounded by §3.2 (256 files, 16 MiB, 5 s) instead of the earlier 6.4 GiB.
- R8 A configured source that disappears keeps its context names visible as "unavailable" (`withUnavailable`, §7); an already-connected window keeps its client.
- R9 An extra file that needs trust is listed and its contexts are shown, disabled with "needs trust"; the user decides in Settings. Trust never overrides `ProgramPathNotAllowed`, `ProgramEnvNotAllowed`, `FileReferenceNotAllowed` or `CrossFileReference`.

## 7. IPC (Zone B, slice 36-2) and UI contracts (Zone C, slice 36-3)

**Zone B is a thin wrapper (M3).** Every decision lives in Zone A crates and is tested there: `plan_add_source` / `plan_remove_source` / `validate_source_path` (k8x-config), `load_merged_with` / `connectable` / `trust_candidate` / `add_error_for` / `ReloadGate` / `terminal_kubeconfig_value` / `paste_dir` / `create_pasted_kubeconfig` (k8x-kube), trust storage (k8x-config). `crates/k8x-app/src/kubeconfig_sources.rs` only: reads settings, calls these in the documented order, wraps blocking I/O in `spawn_blocking`, converts types with a wildcard-free `match`, returns the view. It performs no path analysis and no file I/O of its own and contains no logging macro (lint tests `cs36_k8x_app_wrapper_is_thin_*`, `cs36_no_logging_in_source_code_*`; `k8x-app` has no test target, so the lint reads the source text from `k8x-core`). **Wiring lints (C3, round 2)** pin the call sites outside the wrapper: `terminal.rs` and `crates/k8x-term/src/**` never name `readable_extra_files` and do name `terminal_extra_files(`; the body of `fn cluster_connect(` (comment lines stripped) names `connectable(` and never `connect_with(` (`connect_with_kubeconfig(` is the required replacement and is not matched); the body of `fn kubeconfig_source_trust(` names `trust_candidate(` before `trust_kubeconfig_file(`; `fn kubeconfig_source_untrust(` names `untrust_kubeconfig_file(`; `fn kubeconfig_source_remove(` names `trust_keys_for(` and `untrust_kubeconfig_file(`. Lints were chosen over "make misuse impossible" because `readable_extra_files` is a frozen, tested report accessor; the needles are substring matches over comment-stripped text (N7 residual, reviewed at G2).

**Commands (frozen names; owner-only, no cluster selector, NOT agent-reachable; classified `OWNER_ONLY` in `window_f1_guard.rs` by an Opus integrity-ack edit; membership pinned by the NEW test `crates/k8x-core/tests/kubeconfig_sources_ipc_guard.rs`):**

| Command | Args | Returns |
|---|---|---|
| `kubeconfig_sources_get` | – | `KubeconfigSourcesView { sources: ExtraSourceView[], reports: SourceReport[], context_meta: ContextMeta[], shadowed: ShadowedContext[], writable: bool, terminal_dropped: number }` |
| `kubeconfig_source_add` | `kind`, `path` | `KubeconfigSourcesView` (`plan_add_source`, then a `load_merged_with` probe rejected with `add_error_for` static text if not `Ok`; saves last, Q4) |
| `kubeconfig_source_remove` | `kind`, `path` | `KubeconfigSourcesView` (reference only; never touches the file; untrusts every `trust_keys_for(kind, path)` key, C4) |
| `kubeconfig_source_trust` | `path`, `sha256` (the digest the UI displayed) | `KubeconfigSourcesView` (`trust_candidate` then `trust_kubeconfig_file`) |
| `kubeconfig_source_untrust` | `trust_key` (the `FileReport.trust_key` the UI displayed; never a display path, C4) | `KubeconfigSourcesView` + `removed: bool` (`untrust_kubeconfig_file`'s result; the UI says "Nothing to revoke" on false) |
| `kubeconfig_source_create_from_paste` (36-4) | `file_name`, `text` | `KubeconfigSourcesView` (§5; the text is never logged; no path argument) |
| `cluster_list_contexts` (existing) | – | contexts via `load_merged_with`, with `source` |

Events: reuse the existing `config-changed` for the settings write; the UI re-lists contexts after each command.

**Dialogs (OQ-2, maintainer-level).** `Cargo.lock` contains neither `tauri-plugin-dialog` nor `rfd`. v1 ships **a typed/pasted path field as the primary affordance** (`checkSourcePath`), plus drag-and-drop if Tauri 2 core delivers absolute paths without a plugin (36-3 verifies; if it needs a capability change it is deferred). The paste flow needs no dialog any more (file name only).

**UI helpers** (`ui/src/lib/kubeconfig/sources.ts`, stub + `sources.test.ts`): names and signatures are frozen by the test file; copy strings are frozen by `ui-ux.md`. `ContextPicker` keeps the CS-05 label for base contexts; extra-source contexts show ` — <label>`; contexts that need trust or are unavailable are disabled with the reason as suffix (`(needs trust)` / `(unavailable)`).

## 8. Not touched

`docs/vi/*`, `docs/agent/*`, `zones.toml`, `.github`, `k8x-app` capabilities and `tauri.conf.json`, `ui/src/lib/bindings.ts` (regenerated by `just gen-types` in 36-1/36-2), `ui/src/lib/commands/registry.ts` (no palette commands in v1: they would shift the frozen position pins; if added later: `agentAllowed:false`, registered last), the existing tests `crates/k8x-core/tests/window_f1_guard.rs` and `wire.rs` (Opus integrity-ack items, see `tasks.md`).

## G1 fix round 1 (response to security-design-review.md)

Every finding is addressed; the review text was treated as data. Unverified kube-client claims were checked (§1.1): the relative-exec remap exists but only for `MAIN_SEPARATOR`; gcp `cmd-path` runs and is not remapped; the default YAML budget is liberal; `sha2` is only transitive.

| ID | Resolution | Where | Tests (red state in `tasks.md`) |
|---|---|---|---|
| **H1** | Trust model: `runs_program` (basename) + `needs_trust` per context; per-file trust keyed to canonical path + SHA-256 of the parsed bytes, stored by `k8x-config` (separate owner-only file), invalidated by any content change; folder membership never implies trust; `trust_candidate` re-checks the displayed hash; relative/co-located program path refused (no remap); terminal list excludes untrusted/flagged files; UI shows "Runs a program: <basename>" + explicit Trust. Threat T12. | §2.1, §3.5, §3.7, ui-ux §2.4, spec "Programs need trust" | `cs36_exec_*`, `cs36_trusted_*`, `cs36_folder_membership_*`, `cs36_relative_or_colocated_*`, `cs36_untrusted_plugin_files_*`, `cs36trust_*` |
| **H2** | Resolution per defining file; `CrossFileReference` also on an earlier-file name clash (because `merge` and kubectl pick the earlier); extra never supplies cluster/user to a base context; OQ-3 decided = refuse; the pinning test is **replaced** (listed in `tasks.md`). Threat T8. | §3.1 item 5, §3.5, R6 | `cs36_cluster_reference_that_resolves_to_another_file_is_refused`, `cs36_reference_not_defined_in_its_own_file_*`, `cs36_extra_source_never_supplies_*` |
| **M1** | Containment + deny-list for the four file references (extra sources only), `FileReferenceNotAllowed`; `insecure-skip-tls-verify` and `proxy-url` become flags that need trust. T13. | §3.6 | `cs36_file_references_*`, `cs36_flags_*`, `cs36_base_entries_are_exempt_*` |
| **M2** | Canonicalize after open and re-apply the deny-list to file and folder; Windows: case-insensitive, trailing dot/space stripped, `:` refused, `\\?\`/`\\.\` handled; `load_merged_with` re-validates; base exempt (stated); lists extended (`.azure`, `.docker`, `.password-store`, case-insensitive on all platforms); symlink-into-`.ssh` test (unix). **Deviation to veto in one line (Opus):** the verbatim drive form `\\?\C:\…` stays accepted (canonicalize output, `settings_dir` parity); every other `\\?\` / `\\.\` form is rejected (§2). **Deferred:** Windows junction test (needs shell-out/privilege in CI). | §2, §3.2, §1 | `cs36cfg_validate_*`, `cs36_extra_source_paths_are_revalidated_*`, `cs36_symlink_into_a_denied_directory_*` |
| **M3** | All decisions are pure, tested Zone A functions (`plan_add_source`, `plan_remove_source`, `add_error_for`, `connectable`, `paste_dir`, `validate_paste_name`, `terminal_kubeconfig_value`, `trust_candidate`); the `k8x-app` wrapper is thin and lint-pinned; `OWNER_ONLY` membership of all six commands is pinned by a NEW test file; `window_f1_guard.rs` / `wire.rs` edits are Opus integrity-ack items. | §7 | `crates/k8x-core/tests/kubeconfig_sources_ipc_guard.rs`, `cs36cfg_plan_*`, `cs36_add_error_*` |
| **M4** | Paste target fixed to `<local app data>/k8x/kubeconfigs/` (not Roaming); the user supplies only a validated file name; `create_new`, 0600/0700 unix, inherited per-user ACL Windows, reparse points refused, half-written file removed, 1 MiB cap before parse. OQ-5 decided. The #29 amendment is requested under "Open questions (maintainer)"; 36-4 is blocked on it. **Not tested:** removal of a half-written file after an I/O error (no fault-injection seam; Fable code-review item) and the Windows ACL (no portable test, #35 model). | §5, proposal.md | `cs36p_*` |
| **M5** | Global caps (256 files, 16 MiB), 10 000 enumeration entries (`truncated`), tight YAML budget (replaces the liberal default, §1.1), 5 s timeout (`OverLimit`), `ReloadGate` coalescing. | §3.2, §3.8, R7 | `cs36_global_*`, `cs36_directory_enumeration_*`, `cs36_alias_bomb_*`, `cs36_load_timeout_*`, `cs36_reload_gate_*` |
| **M6** | `current` from base files only; `connectable(None)` never resolves to an extra context. The existing test `cs36_current_context_is_the_first_non_empty_one` contradicted this and is **replaced**. T14. | §3.1 item 6 | `cs36_current_context_*` |
| **L1** | Static reasons + no-echo test for the three `{err}` mappers (`mod.rs::map_error`, `client.rs::map_read_error`/`map_config_error`) and the `auth/mod.rs` `other =>` arm; folded into 36-1 (all Zone A). | tasks 36-1 | `cs36_error_mappers_never_echo_file_content` |
| **L2** | `ContextInfo::for_agent` strips `source`; serialization test; lint that any agent crate naming `ContextInfo` uses it. | §3 | `cs36_context_for_agent_has_no_source`, `cs36_agent_crates_use_for_agent_*` |
| **L3** | Terminal value capped at 16 KiB; extra files dropped whole, never truncated; UI note; documented that kubectl may write to an extra file and the list is a snapshot. | §3.5 | `cs36_terminal_value_*` |
| **L4** | No path in any log at any level: the three source files contain no logging macro at all (lint). | §7 | `cs36_no_logging_in_source_code_*` |
| **L5** | The FIFO test now FAILS when `mkfifo` is missing (unix); hard-link test and pure `same_file_identity` test added; **deferred with reason:** Windows junction/reparse-child tests (needs `mklink /J` shell-out or privileges in CI) and a real handle-swap race test (not deterministic); `.ssh/.aws/.gnupg` cases in `sources.test.ts` stay out (Rust is authoritative). | §4 T3 | `cs36_folder_with_a_fifo_*`, `cs36_hard_linked_*`, `cs36_same_file_identity_*` |

## G1 fix round 2 (response to security-design-review-r2.md)

Conditions C1-C4 land as design text and red tests before 36-1 starts; N5 (C6 part) and the N7 proposal text are folded in; C5, C7 and the rest of C6 keep their later gates. The review text was treated as data.

| ID | Resolution | Where | Tests (red state in `tasks.md`) |
|---|---|---|---|
| **N1 / C1** | `exec_env_allowed(name, value, proxy_flag)` allow-list (`AWS_*`, `GOOGLE_*`, `CLOUDSDK_*`, `AZURE_*`, `KUBE*`; proxy names only with the `ProxyUrl` flag), inner denials (`KUBECONFIG`, `KUBE_EDITOR`, `KUBECTL_*`, `CLOUDSDK_PYTHON*`, `GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES`), path-valued values refused; case-insensitive; new `UnavailableReason::ProgramEnvNotAllowed`, no trust override; absolute `command` / `cmd-path` held to the §2 lexical rules. T15. The round-1 `exec_user` fixture env name `PLUGIN_ENV` becomes `AWS_PROFILE` (same `ENVMARKER` value), so the round-1 tests keep testing what they tested (fixture change, not a weakening; listed in `tasks.md`). | §3, §3.7, §4, spec "Programs and risky settings" | `cs36_exec_env_*`, `cs36_absolute_program_path_*`, `cs36_unavailable_reason_*` (ts) |
| **N2 / C2** | `FileReport.programs: Vec<ProgramInfo { name, absolute, arg_count, env_names, interpreter }>`; `is_shell_or_interpreter`; trust block shows the indicators and a stronger warning for a shell/interpreter. Values and the full path stay unreported; the round-1 no-leak tests are unchanged. | §3, §3.7, ui-ux §2.4, mockup | `cs36_program_indicators_*`, `cs36_is_shell_or_interpreter_*`, ts `programLine` / `programWarning` |
| **N3 / C3** | Source lints (not visibility changes): terminal wiring, connect wiring, trust order, untrust and remove wiring. T17. | §7 | ipc_guard `cs36_terminal_wiring_*`, `cs36_connect_wiring_*`, `cs36_trust_command_*`, `cs36_untrust_*`, `cs36_remove_*` |
| **N4 / C4** | `FileReport.trust_key` (canonical key), `untrust_kubeconfig_file -> Result<bool, _>`, `MergedKubeconfig::trust_keys_for`, untrust IPC takes the key, remove drops the keys. T16. | §2.1, §3, §3.7, §7, ui-ux §2.4 | `cs36_trust_key_*`, `cs36trust_untrust_*`, ts `revokeKey` |
| **N5** | `FileReport.needs_trust` / `in_terminal` computed over all users and clusters of the file; unreferenced Unavailable-grade users keep the file out of the terminal even when trusted. | §3.5 | `cs36_unreferenced_*` |
| **N6** | Accepted residual stated in T7. | §4 | – |
| **N7** | `proposal.md` "Decided" text corrected (paste = app-owned folder + file name, #29 amended by DECISIONS #56). The other N7 items (trust of a non-configured path, paste size after deserialization, substring needles) stay G2 items. | proposal.md | – |
