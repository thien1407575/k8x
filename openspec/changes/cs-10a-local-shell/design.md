# CS-10a — Design (frozen interfaces)

> Planner: Claude (task-planner), 2026-11-14. Base `99c19c9`. Binding inputs: DECISIONS #29/#34/#35,
> `docs/vi/design/terminal-context-pin.md` (Zone A — 10 MUST), `docs/vi/design/ui-shell.md` §3/§6.3/§6.4,
> `docs/vi/design/ipc-contract.md` §7.2, ADR 007 (`docs/agent/02-conventions.md` "Terminal | xterm.js + portable-pty").
> Everything under "Frozen" is the contract the acceptance tests pin. Implementers MUST NOT change signatures,
> constants, wire names or test ids; changing them = new planner pass.

## 0. Zones + implementer routing

| Part | Zone | Implementer |
|---|---|---|
| `crates/k8x-kube/src/kubeconfig/overlay.rs` (+ `pub mod overlay;` in `kubeconfig/mod.rs`) — overlay type, build, validate, store/lock/sweep, `KUBECONFIG` builder, read-back | **A** | Claude (or `implementer` Sonnet) on `ai/cc/cs-10-exec-terminal`; `security-reviewer` mandatory before merge |
| `crates/k8x-kube/Cargo.toml` (`serde_json` dev → normal dep) | B | same branch as Zone A (needed by overlay) |
| `crates/k8x-term/**` (new crate: shell, session manager, pin monitor, UTF-8 carry, wire DTOs) | B | OpenCode on stacked `ai/oc/cs-10a-term` (after Zone A green) — escalate to Sonnet after 2 CI failures |
| `crates/k8x-app/src/{terminal.rs,state.rs,lib.rs}` (5 commands + window cleanup) | B | same OpenCode branch |
| `ui/src/lib/terminal/**`, `ui/src/components/terminal/**`, `ui/src/App.tsx`, `ui/src/index.css` | C | OpenCode on stacked `ai/oc/cs-10a-ui` (after the `k8x-app` part, bindings fixed) |
| `ui/package.json`, `ui/pnpm-lock.yaml` (`@xterm/xterm`, `@xterm/addon-fit`) | **B** (`zones.toml`) | done by planner in the `[red]` commit — implementers must not touch |

## 1. Dependencies (locked stack ADR 007)

| Package | Version (exact) | Licence | Where | Note |
|---|---|---|---|---|
| `portable-pty` (crates.io) | `=0.9.0` | MIT | workspace dep, used by `k8x-term` | `cargo deny check` green (licences/advisories/bans) at planner time |
| `@xterm/xterm` (npm) | `6.0.0` | MIT | `ui` dependency | renderer — DOM renderer only (no WebGL addon) |
| `@xterm/addon-fit` (npm) | `0.11.0` | MIT | `ui` dependency | needed: computes cols/rows from the container size for `terminal_resize` |
| `serde_json` | workspace `1.0.154` | MIT/Apache-2.0 | `k8x-kube` **normal** dep (was dev-only) | already in workspace + lockfile — not a new crate (MUST 1 needs it in production) |
| `serde`, `specta`, `k8x-core`, `k8x-kube`, `kube` | workspace | — | `k8x-term` deps | existing workspace crates |

No other dependency. Liveness lock uses `std::fs::File::try_lock` (stable since Rust 1.89; toolchain 1.97). Windows ACL
check in tests shells out to `icacls` (system tool, test-only). No `libc`, no `windows-sys`, no `unsafe`.

## 2. Architecture (one vertical slice)

```
UI (Zone C)                         k8x-app (Zone B)                 k8x-term (Zone B)                       k8x-kube::kubeconfig::overlay (Zone A)
 workbench.toggleTerminal ──► terminal_open(req, Channel) ──► SessionManager::open ──► build_overlay(kc, ctx, ns)  (copy verbatim)
 TerminalView (xterm.js)                                         │                        OverlayStore::create (create_new, 0600)
   onData ──► terminal_write                                     │                        kubeconfig_env_value(...)  (pure)
   fit    ──► terminal_resize                                    ├─ portable-pty spawn (env only on CommandBuilder)
   batch  ──► terminal_ack (credit)                              ├─ reader thread → Utf8Carry → TerminalEvent::Output (credit-gated)
 close tab ─► terminal_close                                     ├─ PinMonitor (poll 1 s) ──► read_overlay_pin (capped) → PinStatus
 banner ◄── TerminalEvent::Pin / Exit                            └─ waiter: shell exit → THEN OverlayFile::remove
```

- The webview never supplies a program, argv, env, cwd, cluster or kubeconfig path. It supplies `contextName` + optional
  `namespace` + size only (MUST 2). The shell program is chosen by Rust (`default_shell()`).
- k8x-app resolves the user's merged kubeconfig (`Kubeconfig::read()` semantics) **in Rust** and passes it in; the
  overlay copies cluster/user/extensions from the context of the same name.
- Pin is **best-effort** (DECISIONS #35). The UI never says "isolated"; pin loss is surfaced as a banner.

## 3. Frozen interfaces — Rust

### 3.1 `k8x_kube::kubeconfig::overlay` (Zone A, `crates/k8x-kube/src/kubeconfig/overlay.rs`)

```rust
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use k8x_core::K8xError;
use kube::config::{Kubeconfig, NamedExtension};

/// Max bytes read back from an overlay (MUST 7). Bigger ⇒ `OverlayRead::Unreadable`.
pub const OVERLAY_READ_MAX_BYTES: u64 = 64 * 1024;
/// Max context-name length (chars) accepted for an overlay (same cap as IPC `MAX_CONTEXT_LEN`).
pub const OVERLAY_MAX_CONTEXT_LEN: usize = 253;
/// File name suffix of one overlay: `<session-id>.kubeconfig.json`.
pub const OVERLAY_FILE_SUFFIX: &str = ".kubeconfig.json";
/// Liveness lock file inside each per-instance directory (held for the process lifetime).
pub const INSTANCE_LOCK_FILE: &str = "instance.lock";
/// Per-instance directory name prefix: `inst-<pid>-<nanos>`.
pub const INSTANCE_DIR_PREFIX: &str = "inst-";

/// Context entry body of the overlay. ONLY these four typed fields — kube's
/// `Context::other` (unknown keys) is NOT copied (could smuggle anything).
#[derive(Debug, Clone, serde::Serialize)]
pub struct OverlayContext {
    pub cluster: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub namespace: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extensions: Option<Vec<NamedExtension>>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct OverlayNamedContext {
    pub name: String,
    pub context: OverlayContext,
}

/// Credential-free overlay kubeconfig (MUST 1). The type has NO
/// clusters/users/auth field — impossible to serialize a credential.
/// Fields private: only [`build_overlay`] constructs it.
#[derive(Debug, Clone, serde::Serialize)]
pub struct OverlayKubeconfig {
    #[serde(rename = "apiVersion")]
    api_version: &'static str,          // "v1"
    kind: &'static str,                 // "Config"
    #[serde(rename = "current-context")]
    current_context: String,
    contexts: [OverlayNamedContext; 1],
}

impl OverlayKubeconfig {
    pub fn current_context(&self) -> &str;
    pub fn context(&self) -> &OverlayNamedContext;
    /// `serde_json::to_vec` — never string concatenation (MUST 1).
    pub fn to_json_bytes(&self) -> Result<Vec<u8>, K8xError>;
}

/// Context name rule (MUST 3): non-empty, ≤ OVERLAY_MAX_CONTEXT_LEN chars, no
/// `char::is_control` (C0/C1 incl. `\n`, `\r`, U+0085) and no U+2028/U+2029.
/// Err = `K8xError::IpcValidation` naming `contextName` (never echoing the value).
pub fn validate_overlay_context_name(name: &str) -> Result<(), K8xError>;

/// Namespace rule (MUST 3): DNS-1123 label ≤ 63 (same rule as `resources::validate_namespace`, but the
/// error NEVER echoes the value — that helper prints an escaped preview; MUST 9).
pub fn validate_overlay_namespace(ns: &str) -> Result<(), K8xError>;

/// Build the overlay for `context` from the user's merged kubeconfig (MUST 1/2/3).
/// - name validated; context must exist in `kc.contexts` with a body, else IpcValidation
///   ("context not found in kubeconfig");
/// - cluster/user/extensions copied verbatim from that entry; `namespace` = `namespace`
///   arg (validated) if `Some`, else the entry's own namespace (copied verbatim);
/// - `current-context` = `context`.
/// Never reads `kc.clusters` / `kc.auth_infos`. Errors never contain server/user/credential text.
pub fn build_overlay(kc: &Kubeconfig, context: &str, namespace: Option<&str>) -> Result<OverlayKubeconfig, K8xError>;

/// Inputs of the per-user base directory (pure; tests pass fakes).
#[derive(Debug, Clone, Default)]
pub struct OverlayDirEnv {
    pub local_app_data: Option<PathBuf>,  // Windows %LOCALAPPDATA%
    pub xdg_runtime_dir: Option<PathBuf>, // Linux
    pub home: Option<PathBuf>,
}
impl OverlayDirEnv {
    /// Read from the process env (`std::env::var_os`, `std::env::home_dir`) — read only.
    pub fn from_process() -> Self;
}

/// Base dir (MUST 4), relative-path inputs ignored (treated as unset):
/// - windows: `<LOCALAPPDATA>\k8x\term` (never Roaming); unset ⇒ Err(Config).
/// - linux:   `<XDG_RUNTIME_DIR>/k8x/term`, else `<HOME>/.local/state/k8x/term`; never `/tmp`.
/// - macos:   `<HOME>/Library/Caches/k8x/term` (per-user, excluded from Time Machine by default).
pub fn overlay_base_dir(env: &OverlayDirEnv) -> Result<PathBuf, K8xError>;

/// One overlay file on disk. Dropping does NOT delete (deletion is explicit,
/// only after the pty process exited — MUST 5).
#[derive(Debug)]
pub struct OverlayFile { /* path */ }
impl OverlayFile {
    pub fn path(&self) -> &Path;
    /// Remove the file (+ a sibling `<file>.lock` left by client-go). Missing = Ok.
    pub fn remove(self) -> Result<(), K8xError>;
}

/// Result of a dead-instance sweep.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SweepReport {
    pub removed_dirs: usize,
    pub removed_files: usize,
    /// Live instances (lock held by another process / this one) left untouched.
    pub skipped_live: usize,
}

/// Per-process overlay store (MUST 4/5).
#[derive(Debug)]
pub struct OverlayStore { /* base, instance_dir, lock: std::fs::File (held) */ }
impl OverlayStore {
    /// Create/verify `base` (0700 on Unix via DirBuilderExt::mode at creation;
    /// `symlink_metadata` — not a symlink/reparse point, is a dir; Unix: owner uid
    /// == uid of a probe file created by this process, mode & 0o077 == 0), then
    /// create `inst-<pid>-<nanos>/` (same checks) and `instance.lock`
    /// (`create_new`, then `try_lock()` exclusive, kept open for the store lifetime).
    pub fn open(base: &Path) -> Result<OverlayStore, K8xError>;
    pub fn instance_dir(&self) -> &Path;
    /// Write one overlay: `<instance_dir>/<session_id><OVERLAY_FILE_SUFFIX>` via
    /// `OpenOptions::new().write(true).create_new(true)` (+ `.mode(0o600)` on Unix,
    /// set at open), written through THAT handle (never reopened by path).
    /// `session_id` must match `^[a-z]-[0-9]{1,20}$` else IpcValidation.
    pub fn create(&self, session_id: &str, overlay: &OverlayKubeconfig) -> Result<OverlayFile, K8xError>;
}

/// Startup sweep (MUST 5): for each `inst-*` dir under `base` (non-recursive,
/// `symlink_metadata`, symlinks skipped): open its `instance.lock` and
/// `try_lock()`; lock acquired ⇒ instance dead ⇒ delete regular files whose
/// name ends with `OVERLAY_FILE_SUFFIX`, `.lock` (client-go `<file>.lock`) or
/// equals `instance.lock`; then `remove_dir` (fails harmlessly if anything else
/// is left). `WouldBlock` ⇒ live ⇒ skipped. Never follows symlinks, never recurses.
/// The caller's own store is live (its lock is held) and therefore skipped.
pub fn sweep_dead_instances(base: &Path) -> Result<SweepReport, K8xError>;

/// Platform separator for `KUBECONFIG` (MUST 6): `';'` on Windows, `':'` elsewhere.
pub const KUBECONFIG_SEPARATOR: char = if cfg!(windows) { ';' } else { ':' };

/// PURE builder of the `KUBECONFIG` value for the pty (MUST 6):
/// `<overlay><sep><user entries…>` where user entries = `user_kubeconfig` split on
/// `sep` (empty parts dropped), or — when `user_kubeconfig` is `None` or has no
/// non-empty part — `default_path` (if `Some`). De-duplicated (exact OsStr
/// equality, overlay included), order kept, no quoting.
/// Fail closed (IpcValidation/Config) if the overlay path or `default_path`
/// contains `sep`, or any path is not valid Unicode on Windows.
pub fn kubeconfig_env_value(
    overlay: &Path,
    user_kubeconfig: Option<&OsStr>,
    default_path: Option<&Path>,
    sep: char,
) -> Result<OsString, K8xError>;

/// Default kubeconfig path resolved like `Kubeconfig::read()` / mod.rs:
/// `std::env::home_dir()/.kube/config` (read-only env access).
pub fn default_kubeconfig_path() -> Option<PathBuf>;

/// Untrusted read-back (MUST 7): only `current-context` + the namespace of the
/// overlay's context entry named `current-context` (if that entry is in the overlay).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OverlayPin {
    pub current_context: Option<String>,   // None or "" in file ⇒ None
    pub namespace: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OverlayRead {
    /// File does not exist.
    Missing,
    /// Too big (> OVERLAY_READ_MAX_BYTES), not a regular file (symlink), not
    /// YAML/JSON, or context/namespace fail validation. No detail (never content).
    Unreadable,
    Pin(OverlayPin),
}

/// Read ≤ OVERLAY_READ_MAX_BYTES+1 bytes (`symlink_metadata` first), parse with
/// `Kubeconfig::from_yaml` (kubectl rewrites overlays as YAML; JSON ⊂ YAML),
/// extract ONLY `current-context` + that entry's namespace, validate both
/// (context: `validate_overlay_context_name`; namespace: DNS-1123), drop the rest.
/// Never logs; never returns users/clusters.
pub fn read_overlay_pin(path: &Path) -> OverlayRead;
```

### 3.1.1 Ruling — security-review fixes to the overlay module (spec owner: Claude)

Additive to §3.1 (existing signatures/tests unchanged; tests only ADDED):

- **New** `pub fn secure_overlay_base(env: &OverlayDirEnv, create: bool) -> Result<Option<PathBuf>, K8xError>` —
  Zone B MUST obtain the base through this function (not `overlay_base_dir` + `open`) and pass the result to
  `sweep_dead_instances` / `OverlayStore::open`. Unix: the platform root is verified first (`$XDG_RUNTIME_DIR`:
  `symlink_metadata`, not a symlink, owner == probe uid, `mode & 0o077 == 0`; home: owner == probe uid, not
  group/other-writable, a symlinked home is followed), then `[.local/state | Library/Caches]` (owner uid, not
  group/other-writable), `k8x`, `term` are created ONE level at a time, non-recursively (0700), and each existing
  or just-created dir is verified (`k8x`/`term`: owner uid, no symlink, `mode & 0o077 == 0`). A failed XDG ROOT
  falls back to the home-based path; any failure on `k8x`/`term` is a hard error (fail closed). `create == false`
  returns `Ok(None)` when the chain does not exist. The probe uid comes from a file this process creates in the
  already-mode-checked root. Windows: plain-directory check only.
- `OverlayStore::open(base)`: on Unix creates only the LAST component (missing ancestors is an error); builds the
  instance dir as `new-<pid>-<nanos>`, creates + `try_lock`s `instance.lock`, then `rename`s to `inst-...`
  (`INSTANCE_TEMP_DIR_PREFIX`). **Windows exception:** a directory holding an open handle cannot be renamed, so it
  builds `inst-...` in place.
- `sweep_dead_instances(base)`: verifies `base` like `open` (plain dir, `mode & 0o077 == 0`, owner == probe uid);
  otherwise `Err` and nothing deleted. `new-*` dirs are skipped unless the nanos in their name is older than
  `TEMP_DIR_GRACE` (60 s) AND the lock is acquirable; an unparsable name is never touched. On Windows a young
  (< 60 s) `inst-*` is likewise skipped (counted in `skipped_live`) because it may be mid-creation.
- `read_overlay_pin`: after `File::open`, re-checks the OPENED handle (`metadata().is_file()` and `len <= cap`)
  before reading; `take(cap + 1)` stays.

Residual risks (accepted, documented):
- **Windows:** no runtime ACL/owner check; security rests on the inherited `%LOCALAPPDATA%` ACL, asserted only by
  the test `windows_acl_grants_no_broad_principals` (DECISIONS #35). Ancestors are not verified on Windows.
- **Unix:** ancestors above the platform root (e.g. `/run/user`, the parents of `$HOME`) are trusted (root-owned by
  convention). Ownership is compared with the uid of a probe file (no `getuid` without `unsafe` or a new dep).
- **FIFO / blocking open:** `read_overlay_pin` opens the path; a path swapped to a FIFO between the
  `symlink_metadata` check and `open` can block the caller. Zone B MUST call `read_overlay_pin` off the async
  runtime (`spawn_blocking` / dedicated thread) with a timeout and treat a timeout as `Unreadable`. Not
  implemented in Zone A (needs `O_NONBLOCK`, i.e. libc/unsafe).
- Rename over an existing target: on Unix `rename` replaces an EMPTY existing directory of the target name; that
  can only exist if another process already controls the (verified, 0700) base.

### 3.2 `k8x_term` (Zone B, new crate `crates/k8x-term`)

```rust
// src/lib.rs
pub mod pin;      // PinStatus, PinLossReason, NotAppliedReason, classify_pin, PinMonitor
pub mod session;  // SessionManager, OpenSpec, SessionEvent, constants
pub mod shell;    // ShellCommand, PtySize, default_shell, is_wsl_program, build_command
pub mod utf8;     // Utf8Carry
pub mod wire;     // IPC DTOs (serde + specta), consumed by k8x-app

// src/shell.rs
pub const MIN_COLS: u16 = 2;  pub const MAX_COLS: u16 = 1000;
pub const MIN_ROWS: u16 = 1;  pub const MAX_ROWS: u16 = 500;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PtySize { pub cols: u16, pub rows: u16 }
impl PtySize { /// out of range ⇒ IpcValidation naming `cols`/`rows`
    pub fn new(cols: u16, rows: u16) -> Result<PtySize, K8xError>; }

/// Rust-only spawn description. NEVER built from IPC input (the app always uses
/// `default_shell()`); tests use it to run `kubectl`/`cmd`/`sh` non-interactively.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellCommand { pub program: PathBuf, pub args: Vec<OsString>, pub cwd: Option<PathBuf> }

/// Windows: `powershell.exe -NoLogo`; Unix: `$SHELL` if absolute, else `/bin/sh`; `-l` not added.
/// cwd = home dir. Env read-only.
pub fn default_shell() -> Result<ShellCommand, K8xError>; // Windows: absolute %SystemRoot% powershell path, fail closed (security round 3)

/// True for WSL launchers (case-insensitive file name): `wsl.exe`, `wsl`, `bash.exe`
/// located in a `System32`/`Sysnative` dir, `wslhost.exe`, `ubuntu*.exe`, `debian.exe`,
/// `kali.exe`, `opensuse*.exe`. WSL processes do not see the Windows `KUBECONFIG`
/// (WSLENV) ⇒ pin cannot apply (MUST 8 → NotApplied).
pub fn is_wsl_program(program: &Path) -> bool;

/// portable-pty command: program/args/cwd + env `KUBECONFIG=<kubeconfig_env>` +
/// `TERM=xterm-256color`, `COLORTERM=truecolor`. Env set ONLY on the CommandBuilder
/// (never `std::env::set_var` — MUST 6).
pub fn build_command(cmd: &ShellCommand, kubeconfig_env: &OsStr) -> portable_pty::CommandBuilder;

// src/utf8.rs
/// Streaming UTF-8 decoder: holds an incomplete trailing sequence (≤ 3 bytes)
/// between pty reads; invalid bytes ⇒ U+FFFD. `finish()` flushes a dangling tail as U+FFFD.
#[derive(Debug, Default)]
pub struct Utf8Carry { /* tail: Vec<u8> */ }
impl Utf8Carry { pub fn new() -> Self; pub fn push(&mut self, bytes: &[u8]) -> String; pub fn finish(&mut self) -> String; }

// src/pin.rs  (wire enums — serde camelCase, tag "state"/"kind")
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum PinStatus {
    /// Overlay present, current-context == pinned context, namespace == pinned namespace.
    Applied,
    /// Pin was applied and is no longer in effect.
    Lost { reason: PinLossReason },
    /// Pin could not be applied at all (shell does not inherit KUBECONFIG).
    NotApplied { reason: NotAppliedReason },
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum PinLossReason {
    OverlayRemoved,
    /// Too big / not parseable / invalid names (overlay modified beyond use-context).
    OverlayUnreadable,
    /// `kubectl config unset current-context` (or current-context emptied).
    CurrentContextEmpty,
    /// `use-context` / `set-context --namespace` in the terminal — reflected only,
    /// never app/window/agent state (#29/#34). Values are validated read-back data.
    Switched { context: String, namespace: Option<String> },
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum NotAppliedReason { WslShell }

/// Pure classification. `pinned_namespace` = namespace written into the overlay.
/// Missing ⇒ Lost(OverlayRemoved); Unreadable ⇒ Lost(OverlayUnreadable);
/// current_context None ⇒ Lost(CurrentContextEmpty);
/// context ≠ pinned OR namespace ≠ pinned ⇒ Lost(Switched{context, namespace}); else Applied.
pub fn classify_pin(pinned_context: &str, pinned_namespace: Option<&str>, observed: &OverlayRead) -> PinStatus;

/// Polls one overlay; reports only CHANGES of status.
pub struct PinMonitor { /* path, context, namespace, last: PinStatus */ }
impl PinMonitor {
    /// Starts in `Applied` (the overlay was just written by the store).
    pub fn new(path: PathBuf, pinned_context: String, pinned_namespace: Option<String>) -> Self;
    pub fn status(&self) -> &PinStatus;
    /// `read_overlay_pin` + `classify_pin`; `Some(new)` only when it differs from the last status.
    pub fn poll(&mut self) -> Option<PinStatus>;
}

// src/session.rs
pub const TERMINAL_SESSION_ID_PREFIX: &str = "t-";
pub const TERMINAL_SESSIONS_CAP: usize = 16;           // per SessionManager (process)
pub const TERMINAL_SESSIONS_PER_WINDOW_CAP: usize = 8; // enforced by k8x-app
pub const TERMINAL_CREDIT_WINDOW_BYTES: u32 = 256 * 1024;  // ipc-contract §7.2
pub const TERMINAL_MAX_WRITE_BYTES: usize = 64 * 1024;     // one terminal_write
pub const TERMINAL_READ_CHUNK: usize = 16 * 1024;
pub const PIN_POLL_INTERVAL: Duration = Duration::from_millis(1000);
pub const CLOSE_EXIT_TIMEOUT: Duration = Duration::from_secs(5);

/// Rust-only open request (IPC → app validates → builds this).
pub struct OpenSpec {
    pub context: String,
    pub namespace: Option<String>,
    pub size: PtySize,
    pub shell: ShellCommand,
    /// Value of the user's KUBECONFIG as seen by the app (read-only env read by the caller).
    pub user_kubeconfig: Option<OsString>,
    /// `default_kubeconfig_path()` resolved by the caller.
    pub default_kubeconfig: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionEvent {
    Output(String),
    Pin(PinStatus),
    /// Shell exited; overlay already removed when this is sent.
    Exit { code: Option<u32> },
}
pub type EventSink = Box<dyn FnMut(SessionEvent) + Send + 'static>;

pub struct OpenedSession { pub session_id: String, pub pin: PinStatus }

pub struct SessionManager { /* store: OverlayStore, sessions: Mutex<HashMap<..>>, next id */ }
impl SessionManager {
    pub fn new(store: OverlayStore) -> Self;
    /// 1. cap check; 2. `build_overlay(kc, …)` (Zone A); 3. if `is_wsl_program` ⇒ NO overlay,
    /// spawn without KUBECONFIG change, pin = NotApplied{WslShell}; else `store.create` +
    /// `kubeconfig_env_value(overlay, user_kubeconfig, default_kubeconfig, KUBECONFIG_SEPARATOR)`
    /// (error ⇒ overlay removed, Err); 4. spawn via portable-pty `build_command`;
    /// 5. reader thread (credit-gated, Utf8Carry → Output), waiter thread (child.wait →
    /// remove overlay → Exit), pin thread (PinMonitor every PIN_POLL_INTERVAL → Pin on change).
    /// The pin thread STOPS before the waiter removes the overlay: a normal exit never emits
    /// `Pin(Lost{OverlayRemoved})` (test `overlay_removed_only_after_shell_exit`).
    /// Ids `t-<n>`, never reused. Errors never contain overlay content or kubeconfig data.
    pub fn open(&self, kc: &Kubeconfig, spec: OpenSpec, sink: EventSink) -> Result<OpenedSession, K8xError>;
    /// ≤ TERMINAL_MAX_WRITE_BYTES else IpcValidation; unknown id ⇒ IpcValidation("unknown terminal session").
    pub fn write(&self, session_id: &str, data: &[u8]) -> Result<(), K8xError>;
    pub fn resize(&self, session_id: &str, size: PtySize) -> Result<(), K8xError>;
    /// Releases credit (clamped to outstanding) and wakes the reader.
    pub fn ack(&self, session_id: &str, bytes: u32) -> Result<(), K8xError>;
    /// Kill the shell, wait ≤ CLOSE_EXIT_TIMEOUT for exit, THEN remove the overlay (MUST 5).
    /// Idempotent for an id that already exited (Ok). Unknown id ⇒ IpcValidation.
    pub fn close(&self, session_id: &str) -> Result<(), K8xError>;
    /// Rust-only (tests, diagnostics) — never crosses IPC.
    pub fn overlay_path(&self, session_id: &str) -> Option<PathBuf>;
    pub fn pin_status(&self, session_id: &str) -> Option<PinStatus>;
    pub fn len(&self) -> usize;
    pub fn is_empty(&self) -> bool;
}

// src/wire.rs — IPC DTOs (k8x-app re-uses; shapes pinned by tests/wire_terminal.rs)
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalOpenRequest { pub context_name: String, pub namespace: Option<String>, pub cols: u16, pub rows: u16 }

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TerminalHandle { pub session_id: String, pub pin: PinStatus }

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum TerminalEvent {
    /// `bytes` = UTF-8 length of `data` (credit unit for `terminal_ack`).
    Output { seq: u32, data: String, bytes: u32 },
    Pin { seq: u32, status: PinStatus },
    Exit { seq: u32, code: Option<u32> },
}
/// `seq` starts at 1, +1 per event of the session (all kinds).
pub fn to_wire(seq: u32, event: SessionEvent) -> TerminalEvent;
```

### 3.3 `k8x-app` (Zone B, `crates/k8x-app/src/terminal.rs`) — commands (tauri-specta)

| Command | Args | Returns | Rules |
|---|---|---|---|
| `terminal_open` | `window: tauri::WebviewWindow`, `request: TerminalOpenRequest`, `onEvent: Channel<TerminalEvent>` | `TerminalHandle` | validate (context name rule, namespace DNS-1123, size); per-window cap 8; `Kubeconfig::read()` in `spawn_blocking`; `OpenSpec.shell = default_shell()`; session recorded with `window.label()` |
| `terminal_write` | `window`, `sessionId: string`, `data: string` | `null` | only the owning window (else `notFound`) |
| `terminal_resize` | `window`, `sessionId`, `cols: u16`, `rows: u16` | `null` | `PtySize::new` |
| `terminal_ack` | `window`, `sessionId`, `bytes: u32` | `null` | credit (§7.2 — 256 KiB) |
| `terminal_close` | `window`, `sessionId` | `null` | kill → wait → remove overlay (MUST 5); idempotent |

- `AppState.terminals` (lazy `OverlayStore` + `SessionManager`, created on first `terminal_open`, after
  `sweep_dead_instances(base)` once per process). Window reload/destroy ⇒ `terminal::stop_window_terminals(app, label)`
  (same hooks as `stop_window_logs`).
- No `std::env::set_var`; the user's `KUBECONFIG` is read with `std::env::var_os` only.
- `tracing`: ids + counts only; overlay path at `debug!` only (MUST 9); nothing to audit.
- Stub in the `[red]` commit: all five return `IpcError::Invalid { message: "terminal not implemented" }` so that
  `bindings.ts` is generated and frozen.

## 4. Frozen interfaces — TypeScript (Zone C)

```ts
// ui/src/lib/terminal/ipc.ts
export type TerminalPin = PinStatus_Serialize;   // from bindings.ts (specta-generated name)
export type TerminalEvent = TerminalEvent_Serialize;
export type OpenTerminalArgs = { contextName: string; namespace: string | null; cols: number; rows: number };
export type TerminalSession = {
  sessionId: string;
  pin: TerminalPin;
  write(data: string): Promise<void>;
  resize(cols: number, rows: number): Promise<void>;
  ack(bytes: number): Promise<void>;
  close(): Promise<void>;       // idempotent; second call is a no-op (no IPC)
};
/** Mock mode (`isMockMode()`) ⇒ rejects with TERMINAL_NEEDS_DESKTOP (no IPC). */
export const TERMINAL_NEEDS_DESKTOP = "The terminal needs the k8x desktop app.";
export async function openTerminal(args: OpenTerminalArgs, onEvent: (e: TerminalEvent) => void): Promise<TerminalSession>;

// ui/src/lib/terminal/session.ts  (pure)
// RULING (security review r1, M1): "consumed" = parsed by xterm, i.e. the `term.write(data, cb)` callback fired.
//   TerminalView sends `ack` from that callback (xterm parses in order, so earlier bytes are done too); `ack > 0`
//   with nothing to write is sent at once; a throwing `term.write` drops that ack. The reducer is unchanged.
export const TERMINAL_ACK_THRESHOLD_BYTES = 64 * 1024;  // ack when ≥ this consumed (window 256 KiB)
export type TerminalPhase = "opening" | "live" | "exited" | "failed";
export type TerminalState = { phase: TerminalPhase; lastSeq: number; pin: TerminalPin | null;
  exitCode: number | null; unacked: number; error: string | null };
export const INITIAL_TERMINAL_STATE: TerminalState;
/** Returns next state + bytes to ack now (0 = none) + text to write to xterm ("" = none).
 *  Events with seq ≤ lastSeq are ignored (state unchanged, nothing written, no ack).
 *  Events after `exit` (phase "exited") are ignored. `output` ⇒ phase "live"; `pin` ⇒ pin updated and
 *  an "opening" session becomes "live"; `exit` ⇒ "exited" + exitCode, pending `unacked` is NOT acked. */
export function reduceTerminalEvent(s: TerminalState, e: TerminalEvent): { state: TerminalState; ack: number; write: string };

// ui/src/lib/terminal/pin.ts  (pure; copy frozen — MUST 8/10)
export type PinBanner = { tone: "warning" | "info"; title: string; detail: string };
export const PIN_BEST_EFFORT_NOTE: string;      // contains "best-effort"; never "isolat"
export const PIN_USER_FILE_COMMANDS: readonly string[]; // kubectl config commands that still edit the user's file
export const PIN_TOOLS_NOTE: string;            // kubectl verified; helm/k9s expected; others untested; kubectx fails closed
export function pinBanner(status: TerminalPin | null): PinBanner | null;   // Applied/null ⇒ null

// ui/src/lib/terminal/focus.ts
/** True when `target` is inside an element with class `terminal-view` (semantic marker). */
export function terminalFocusOf(target: EventTarget | null): boolean;

// ui/src/components/terminal/TerminalView.tsx
export type TerminalViewProps = { activity: Activity; visible: boolean;
  onSession: (activityId: string, sessionId: string | null) => void };
export function TerminalView(props: TerminalViewProps): JSX.Element;
```

Pin banner copy (frozen — `pin.test.ts`):

| Status | tone | title | detail |
|---|---|---|---|
| `applied` / `null` | — | (no banner) | |
| `lost/overlayRemoved` | warning | `Pin lost` | `The pinned kubeconfig overlay was removed — kubectl now uses your default context.` |
| `lost/overlayUnreadable` | warning | `Pin lost` | `The pinned kubeconfig overlay was changed and can no longer be read.` |
| `lost/currentContextEmpty` | warning | `Pin lost` | `current-context was unset in this terminal — kubectl falls back to your kubeconfig.` |
| `lost/switched` | info | `Context changed in terminal` | `This terminal now uses <context> (namespace <ns, or "from your kubeconfig" when null>). The window context is unchanged.` |
| `notApplied/wslShell` | warning | `Pin not applied` | `WSL shells do not inherit KUBECONFIG — this terminal uses WSL's own kubeconfig.` |

`<context>` is rendered as text (React escaping), never HTML.

### 4.1 Registry / keybindings (CS-16a frozen-contract evolution)

Added to `COMMAND_IDS` + `COMMANDS` (after `workbench.toggleAuxBar`):

| id | title | when | agentAllowed | args | cliEquivalent |
|---|---|---|---|---|---|
| `workbench.toggleTerminal` | `Toggle Terminal` | `clusterConnected` | **false** | `EMPTY_ARGS` | `null` |
| `workbench.focusMain` | `Focus Main Area` | `` | true | `EMPTY_ARGS` | `null` |

- `workbench.toggleTerminal`: behaviour in §4.2 (opens the first terminal, else shows/focuses or hides — never a
  second shell); the new activity is pinned to the window's `clusterId` + namespace (`*` ⇒ `null` = context's own
  namespace). **No context/cluster
  args** (DECISIONS #34). `agentAllowed: false` — justification: it spawns a local process with the user's
  credentials; an agent must never get a shell (agent path = CS-19/20 tools). Recorded planner edits to frozen
  CS-16 tests (in the `[red]` commit, not implementer edits): `registry.test.ts` agent-forbidden list
  (`["workbench.switchContext"]` → `["workbench.switchContext", "workbench.toggleTerminal"]`),
  `registry.goto.test.ts` (catalog length 18 → 20 + the same list), `keybindings.test.ts` frozen table
  (+ `["mod+shift+m", "workbench.focusMain", "global"]`).
- `workbench.focusMain`: moves focus to the active main-zone tab (escape hatch out of xterm).
- Keybinding added: `{ key: "mod+shift+m", command: "workbench.focusMain", when: "terminalFocus", handledBy: "global" }`.
  `workbench.toggleTerminal` has **no default key in 10a** (chord `` g ` `` needs sequence support — Open question Q3);
  reachable from the palette and the bottom-panel `+ Terminal` button.
- `terminalFocus` = `terminalFocusOf(event.target)` in `App.whenContextOf` (today hard-coded `false`). When
  `terminalFocus` is true, App also forces `inputFocus=false` and `tableFocus=false` (xterm's helper textarea would
  otherwise count as an input). Global bindings whose `when` contains `!terminalFocus` therefore pass through to the
  shell (`mod+p`, `mod+shift+k`, `mod+shift+n`, `?`); Shift/Cmd bindings with `when: ""` still fire (ui-shell §6.3).


### 4.2 UI placement + lifecycle (ui-shell §2/§3/§6.4)

- Entry points: palette `> Toggle Terminal` (`workbench.toggleTerminal`) and, while the bottom zone is shown, a
  `+ Terminal` button in the bottom zone (text `+ Terminal`, ASCII `+` — no new icon; `aria-label="New terminal"`,
  `data-testid="terminal-new"`, token colours). The empty bottom zone is not rendered (CS-18a), so the first terminal
  comes from the palette.
- Tabs: the first terminal per (context, namespace) has `target: ""` ⇒ title `Terminal`; `+ Terminal` opens another
  with `target` = the lowest unused `"2"`, `"3"`, … among open terminal tabs with the same pin ⇒ `Terminal · 2`
  (`activityTitle` unchanged; `dedupeKey` keeps them distinct). Context badge when pinned ≠ window (session kind ⇒
  never stale).
- `workbench.toggleTerminal`: no terminal tab in the bottom zone ⇒ open one (`target: ""`) pinned to the window's
  `clusterId` + namespace; else, when the bottom zone is visible AND focus is inside a terminal ⇒ hide the bottom zone;
  otherwise show the bottom zone and activate/focus the most recently active terminal tab. Never opens a second shell;
  hiding never stops a shell (keep-mounted rule below).
- `TerminalView` root: `<section className="terminal-view" data-testid="terminal-view">` containing, in order:
  - pin banner `role="status" data-testid="terminal-pin-banner"` with an `Icon` (`warning` / `info` by tone), title
    and detail — only when `pinBanner(pin)` ≠ null;
  - error banner `data-testid="terminal-error"` (open failure; message as text; mock mode ⇒ `TERMINAL_NEEDS_DESKTOP`);
  - exit banner `Shell exited (code N)` (`code null` ⇒ `Shell exited`) + `Reopen` (`data-testid="terminal-reopen"`);
  - ALWAYS a `<details data-testid="terminal-about">` with summary `About terminal pinning` listing
    `PIN_BEST_EFFORT_NOTE`, every `PIN_USER_FILE_COMMANDS` item and `PIN_TOOLS_NOTE` (MUST 10);
  - the xterm host `data-testid="terminal-host"`.
- Lifecycle: `TerminalView` owns its session. Mount ⇒ `openTerminal` ⇒ `onSession(activity.id, sessionId)`; exit ⇒
  `onSession(activity.id, null)`; unmount ⇒ `session.close()` + `term.dispose()`. App passes `onSession` ⇒ shell
  `setSession` action, so `closeRequiresConfirm` applies: closing a live terminal tab ⇒ `confirm-stop-session` ⇒
  `Stop and close` closes the tab (unmount ⇒ `terminal_close`). App MUST NOT call the logs `sessions.dispose` for
  terminal tabs. Moving a terminal tab to another zone remounts it ⇒ restarts the shell (Q8).
- **Keep-mounted rule (App, MUST):** a terminal's shell lives as long as its tab. Within a zone, App renders a
  `TerminalView` (keyed by `activity.id`) for EVERY `terminal` tab of that zone — inactive ones with `visible=false`
  inside a wrapper with the `hidden` attribute; only non-terminal bodies follow the "active tab only" rule. A zone that
  holds ≥ 1 terminal tab stays in the DOM when toggled off (`mod+j` / `mod+shift+y` / toggleTerminal), its
  `zone-<id>` section carrying the `hidden` attribute; zones without terminal tabs keep the CS-18a behaviour (leave the
  DOM). Switching tabs, switching to a Logs tab, or hiding the panel therefore never unmounts a `TerminalView`;
  `visible=true` again ⇒ fit + `resize`. Tests: `App.terminal.test.tsx` (switch tabs + `Ctrl+J` twice keeps both
  shells), `TerminalView.test.tsx` (`visible=false` ⇒ no close).
- Theme: xterm `theme` built from CSS tokens (`--color-*`) read via `getComputedStyle`; both themes
  (`docs/agent/ui-quality-checklist.md`); font = existing mono token. No WebGL addon.

## 5. MUST 1–10 → acceptance tests

Rust: `crates/k8x-kube/tests/overlay.rs` (37 fns: 31 run on Windows, 34 on Linux), `crates/k8x-term/tests/session.rs`
(11), `pin.rs` (5), `wire_terminal.rs` (4). UI: `ui/src/lib/terminal/{ipc,session,pin,focus}.test.ts`,
`ui/src/components/terminal/TerminalView.test.tsx`, `ui/src/lib/commands/registry.terminal.test.ts`,
`ui/src/App.terminal.test.tsx`.

| MUST | Test(s) |
|---|---|
| 1 struct, serde_json, no creds | `overlay_json_has_only_allowed_top_level_keys`, `overlay_bytes_never_contain_credential_markers` (fixture with token/client-key/exec/auth-provider/password users), `overlay_drops_unknown_context_fields`, `overlay_bytes_are_a_kubeconfig_kube_can_read` |
| 2 verbatim copy, only ns differs | `build_copies_cluster_user_extensions_verbatim`, `build_rejects_unknown_context`, `build_namespace_override_is_the_only_difference`, `build_without_namespace_keeps_context_namespace` |
| 3 name validation | `context_name_injection_rejected` (rejected by both `validate_overlay_context_name` and `build_overlay`: empty, `"a\nusers:"`, `"a\rb"`, `"a\tb"`, `"nul\u{0}"`, `"del\u{7f}"`, U+0085, U+2028, U+2029, 254 chars; `"x: y"` has no control character, so the char rule ACCEPTS it — it exists as a context in the test fixture and the overlay stays safe because it is serialized with `serde_json` (MUST 1); a name that is not in the config, e.g. `"x: z"`, is rejected by `build_overlay` as not-in-config; names such as ARN/GKE/`ctx with spaces`/`üñí-ctx`/253 chars are accepted); `namespace_must_be_dns1123_label`; `session.rs::open_rejects_bad_context_or_namespace_without_spawning` |
| 4 storage dir | `base_dir_windows_uses_local_app_data_not_roaming` (windows), `base_dir_linux_prefers_xdg_runtime_dir` (linux), `base_dir_macos_uses_library_caches` (macos), `base_dir_never_tmp_and_requires_absolute_inputs`, `store_open_creates_instance_dir_with_held_lock`, `store_create_is_create_new_and_session_id_checked`, `store_rejects_symlinked_or_permissive_base` (unix), `unix_modes_are_0700_and_0600` (unix), `windows_acl_grants_no_broad_principals` (windows, `icacls`) |
| 5 cleanup | `overlay_file_remove_deletes_file_and_client_go_lock`, `sweep_removes_dead_instance_files_and_locks`, `sweep_keeps_live_instance`, `sweep_does_not_follow_symlinks_or_recurse` (unix); `session.rs`: `overlay_removed_only_after_shell_exit`, `close_kills_shell_then_removes_overlay` |
| 6 KUBECONFIG | `env_value_overlay_first_then_user_list`, `env_value_dedups_drops_empty_keeps_order`, `env_value_falls_back_to_default_path`, `env_value_fails_closed_on_separator_in_path`, `env_value_never_quotes`, `separator_matches_platform_and_default_path_is_home_kube_config`; `session.rs`: `build_command_sets_env_only_on_builder`, `pty_sees_kubeconfig_with_overlay_first_and_app_env_unchanged` |
| 7 read-back | `read_back_extracts_only_context_and_namespace`, `read_back_parses_yaml_rewrite_and_ignores_credentials`, `read_back_context_outside_overlay_and_empty_current_context`, `read_back_caps_size`, `read_back_rejects_control_chars_invalid_ns_and_garbage`, `read_back_missing_file`, `read_back_refuses_symlink` (unix); UI `pin.test.ts` (switched banner says window context unchanged) |
| 8 pin loss + kind | `pin.rs`: `classify_table`, `monitor_reports_changes_only`, `wsl_launchers_are_detected`, `not_applied_reason_is_wsl`; `session.rs`: `deleting_overlay_is_reported_as_pin_lost`, `ids_are_unique_and_pin_status_tracks_session`, `e2e_kind_pin_current_context_minify_use_context_and_removal` (`just it "-E 'test(e2e_kind_pin)'"`, needs `K8X_E2E` + kubectl); UI `pin.test.ts`, `TerminalView.test.tsx` banner |
| 9 logging | review item (security-reviewer) + `errors_never_echo_overlay_or_kubeconfig_content` (marker strings in fixture never appear in any `K8xError` Display) |
| 10 spec + UX copy | spec delta (this change) + `pin.test.ts` (`PIN_USER_FILE_COMMANDS` lists `set-context`, `set-credentials`, `rename-context`, `unset current-context`; tools note; never "isolat"/"sandbox") + `TerminalView.test.tsx` (`terminal-about` always present) |

Session/IPC plumbing (no MUST of its own): `session.rs`: `write_reaches_shell_and_output_comes_back`,
`size_and_input_are_validated`, `reader_stops_without_ack_and_resumes_after_ack`; `pin.rs`:
`utf8_carry_handles_split_and_invalid_sequences`; `wire_terminal.rs`: `pin_status_shapes`, `event_and_handle_shapes`,
`open_request_accepts_only_context_namespace_and_size`, `to_wire_maps_events_with_seq_and_utf8_bytes`; UI
`ipc.test.ts`, `session.test.ts`, `focus.test.ts`, `registry.terminal.test.ts`, `App.terminal.test.tsx`.

## 6. Mini threat model (Zone A/B)

| Threat | Mitigation | Test |
|---|---|---|
| Credential copied to disk by k8x (#29) | overlay type has no clusters/users; only typed context fields | MUST 1 tests |
| Webview picks cluster X + user Y / argv / env | IPC carries context name + namespace + size only; entry copied verbatim; program chosen in Rust | MUST 2 tests; `wire_terminal.rs::open_request_accepts_only_context_namespace_and_size`; UI `ipc.test.ts` (request keys) |
| YAML/JSON injection via names | serde_json + name rules | MUST 3 |
| Other local user reads/replaces overlay (TOCTOU, symlink) | per-user dir, 0700/0600 at create, `create_new`, write via handle, `symlink_metadata`, owner check; Windows inherited profile ACL | MUST 4 |
| Overlay left behind / another instance's overlay deleted | lock-based liveness, non-recursive sweep, delete after exit | MUST 5 |
| App process env mutated (data race, `set_var` UB) | env only on CommandBuilder | MUST 6 |
| Hostile overlay content (user/tool rewrote it) DoS / leak | 64 KiB cap, extract 2 fields, validate, never logged / never state | MUST 7 |
| User believes terminal is isolated | best-effort banner + copy, loss detection | MUST 8/10 |
| Terminal output flood freezes webview | credit window 256 KiB, reader blocks; credit is returned only once xterm has parsed the bytes (`term.write` callback), so the window bounds webview memory | `session.rs::reader_stops_without_ack_and_resumes_after_ack`; UI `session.test.ts` (ack threshold); `TerminalView.test.tsx` (ack after write callback) |
| Agent opens a shell | `workbench.toggleTerminal` `agentAllowed:false`; no MCP path | `registry.terminal.test.ts` |
| Output with escape sequences | rendered only inside xterm (bytes kept); never inserted as HTML; banners are text | `TerminalView.test.tsx` (banner with `<b>` context stays text) + review |
| OSC 8 hyperlink in output opens a URL | xterm `linkHandler.activate` is a no-op: OSC 8 links are not opened in 10a | `TerminalView.test.tsx` (no `window.open`) |
| Output after unmount writes to a disposed xterm | `disposed` guard at the top of the event handler | `TerminalView.test.tsx` (event after unmount) |
| Other window drives a session | session bound to `window.label()`; mismatch ⇒ `notFound` | review (k8x-app has no tests) |

Not mitigated (documented, best-effort): rc files/direnv overriding `KUBECONFIG` (undetectable without shell
integration), grandchildren detached from the pty outliving the shell (they lose the pin when the overlay is
removed), `kubectl config` commands targeting entries defined in the user's file (edit that file like plain kubectl).

## 7. Evidence plan

EVD deferred until first demo (DECISIONS #32). Planned: EVD-cs-10a-1 screenshot bottom terminal in both themes with
`kubectl config current-context` = pinned context; EVD-cs-10a-2 `just it "-E 'test(e2e_kind_pin)'"` log.

## 8. Open questions (defaults applied — change = maintainer call)

1. **Unix owner check without libc**: default = compare dir uid with the uid of a probe file just created by the
   process (`MetadataExt::uid`). Alternative (`/proc/self`) is Linux-only.
2. **Windows ACL**: default = rely on inherited `%LOCALAPPDATA%` ACL; test runs `icacls` and asserts no grant to
   `Everyone` (`S-1-1-0`), `BUILTIN\Users` (`S-1-5-32-545`), `Authenticated Users` (`S-1-5-11`) — `icacls` prints
   localized names, so the test matches both the English names and `*S-1-…` forms; on a non-English Windows the test
   may need `icacls /save` parsing (follow-up if CI locale differs).
3. **`` g ` `` chord**: keybinding engine has no sequences → no default key for `workbench.toggleTerminal` in 10a.
4. **Default Windows shell**: `powershell.exe` (always present). `pwsh`/`cmd`/Git Bash choice = CS-07 setting.
5. **Process tree**: we wait for the shell (direct child) only; ConPTY/SIGHUP end attached children. Detached
   grandchildren are out of scope (documented).
6. **macOS base dir** `~/Library/Caches/k8x/term` (not backed up by Time Machine by default); OneDrive-synced profiles
   on Windows use `%LOCALAPPDATA%` which OneDrive does not sync.
7. Sessions panel / detach (W5/W7) not in 10a: closing the tab = stop session with confirm (ui-shell §13.3 fallback).
8. **Moving a terminal tab between zones restarts its shell** (TerminalView owns the session; unmount = close).
   Keeping sessions alive across moves needs a session store like CS-15 `LogSessions` — deferred with Q7.
9. **IPC module placement**: terminal commands are called from `ui/src/lib/terminal/ipc.ts`, not `lib/api.ts`. Both are
   the UI adapter layer (DECISIONS #14 — keeps `ui/` separable from Tauri); `api.ts` header + ipc-contract record the
   exception.
