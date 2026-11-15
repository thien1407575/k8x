# CS-07 — Settings L1: typed settings store + config IPC + two-way Settings UI — design (frozen interfaces)

> Planner: Claude (task-planner), 2026-11-15. Base `2eec12b` (integration, CS-12 merged). Binding inputs:
> ADR-008 L1 (PLAN §180: `settings.json` JSONC, Rust is the source of truth, comment-preserving write-back),
> ARCHITECTURE §6/§7 (UI receives effective settings only), PRINCIPLES C7, ipc-contract §6.3/§6.4 (planned
> `config_*` + `config-changed`, not frozen), ui-shell §8 / §13 #7 (`workbench.theme = auto | k8x-dark | k8x-light`),
> §6.3 (`settings.open` = `Ctrl/Cmd+,`), §173 (Settings UI two-way); DECISIONS #13 (no sync), #28 (design gate),
> #29 (never touch kubeconfig), #33/#34/#38 (agents never exceed the user; CS-19/20 on hold), #35 (CS-10a per-user
> local dir + owner-only precedent), #36 (no icon libs/emoji), #40 (2) (`confirm.typedDelete`, default on; force
> delete always typed). Existing code: `k8x-config` spike (`jsonc.rs` `load_jsonc`/`set_path_preserve`,
> `layered.rs`), `ui/src/lib/theme/theme.ts` (`ThemePreference`, `applyTheme`), `MutationDialog` prop
> `typedDeleteConfirm` (CS-12). Everything under "Frozen" is pinned by the committed acceptance tests.

- Zone: **A** (07-0 store) + **B** (07-1 IPC glue) + **C** (07-2 UI).
- Implementer: 07-0 → **Claude** (Zone A — never OpenCode); 07-1 → OpenCode (cheap model) or Claude Sonnet;
  07-2 → OpenCode. EVERY slice starts only after the design gate (DECISIONS #28: `feature.md` for the whole change +
  `ui-ux.md` for 07-2, `design-review.md` APPROVED). Escalate to Sonnet after 2 CI failures.
- New dependencies: **NONE** (no new crate in `Cargo.lock`). `k8x-config` gains `specta` (workspace dep, already
  locked via `k8x-kube`/`k8x-term`, same features); `k8x-core` gains a dev-only path dep on `k8x-config` for the
  wire test. `cargo deny check` green at `[red]`.

## 0. Zones, split, implementer routing

| Stage | Part | Zone | Implementer |
|---|---|---|---|
| **07-0** | `crates/k8x-config/src/{settings.rs,jsonc.rs,error.rs}` — store, `remove_key_preserve`, error mapping | **A** | **Claude** on `ai/cc/cs-07-0-settings-store` (stacked on this branch), after the design gate; security-reviewer before merge |
| **07-1** | `crates/k8x-app/src/{settings.rs,state.rs}` — 3 commands + broadcast, `AppState.settings` | B | OpenCode on `ai/oc/cs-07-1-settings-ipc`, stacked on 07-0 green, after the design gate |
| **07-2** | `ui/src/lib/settings/settings.ts`, `ui/src/components/settings/SettingsPanel.tsx`, registry + keybinding, `App.tsx`, `main.tsx` | C | OpenCode on `ai/oc/cs-07-2-settings-ui`, stacked on 07-1 green, after the design gate |

Already done in `[red]` (do not touch): stubs + module wiring (`k8x-config/src/lib.rs`, `k8x-app/src/lib.rs`
command/event registration), `Cargo.toml`/`Cargo.lock` edits, `ui/src/lib/bindings.ts` (3 commands, event, types).
`crates/k8x-app/capabilities/*` and `tauri.conf.json` are untouched: app commands need no capability entry and
`core:default` already allows event listen/emit.

## 1. Decisions

- **D1 — Format: JSONC `settings.json`, flat VS Code-style root keys.** ADR-008 fixes JSONC with preserved comments;
  flat keys (`"confirm.typedDelete": true`) let every write use the existing `set_path_preserve(raw, &[key], v)` on
  the root object (it cannot create intermediate objects), and match VS Code habits. A nested
  `{"workbench": {"theme": …}}` is an **unknown key** (warning), not an alias. `LayeredConfig` is not used by the
  store (its `get` splits on `.`); it stays for the later multi-layer work.
- **D2 — Closed key set, typed values (L1 = 3 keys).** `workbench.theme` (`auto | k8x-dark | k8x-light`, default
  `auto` — the existing `theme.ts` union, ui-shell §13 #7), `table.density` (`compact | comfortable`, default
  `compact` — DECISIONS #9 D1), `confirm.typedDelete` (bool, default `true` — DECISIONS #40). The IPC patch is a
  struct of `Option`s with `deny_unknown_fields`: **no key or path string crosses IPC**, so neither the renderer nor
  a future agent can address an arbitrary key/file. Everything else from `TODO(CS-07)` is a follow-up (§9).
- **D3 — Location: per-user LOCAL config dir.** Windows `%LOCALAPPDATA%\k8x\config`, macOS
  `$HOME/Library/Application Support/k8x`, Linux `$XDG_CONFIG_HOME/k8x` (absolute only) else `$HOME/.config/k8x`.
  Relative env values are ignored (CS-10a `absolute()` precedent); a path with a `.kube`/`.ssh`/`.aws`/`.gnupg`
  component (case-insensitive) is refused. Local (not Roaming) per the CS-07 brief and CS-10a precedent; no sync
  (DECISIONS #13). Maintainer Q1 asks whether Roaming is preferred (settings hold no secrets).
- **D4 — Tolerant, read-only load.** `load` never fails, never panics, never writes, never creates the directory.
  Missing file = defaults. File > 256 KiB (read at most cap+1 bytes) → `tooLarge`; not a JSONC object or nesting
  depth > 64 → `corrupt`; both = defaults and the **next write** first copies the old bytes to `settings.json.bak`
  (one backup, overwritten). Unknown keys → `unknownKey`; wrong value → default + `invalidValue`. Warnings never
  carry values.
- **D5 — Schema version.** Root `"settingsVersion": 1` (written on first write; missing = 1). A larger integer →
  values still read, `newerVersion`, **read-only** (never clobber a newer app's file). Not a positive integer →
  `invalidVersion`, treated as 1.
- **D6 — Integrity before convenience.** `confirm.typedDelete` is safety-relevant, so a tamperable file must never
  weaken it: a `settings.json` (or its directory) that is a symlink / reparse point, or (Unix) **other**-writable
  (`mode & 0o002 != 0`), is **ignored** (defaults) with `untrusted` and the store is read-only. Group-writable is
  accepted on purpose: with umask 002 (per-user private groups — default on Ubuntu/Fedora desktops) a hand-created
  `settings.json` is 0664 and must not be silently ignored (pinned by the unix test; §8 Q6). Windows: plain-file
  checks only, the directory inherits the `%LOCALAPPDATA%` profile ACL (DECISIONS #35 precedent). Owner-uid check
  is not done (needs libc) — residual risk, §6. Files k8x creates are 0600 / dirs 0700 regardless.
- **D7 — Atomic, owner-only writes.** Under `SettingsState.write_lock`: re-read the file (same rules as load), build
  the new text (comment-preserving edits; fresh text for missing/empty/corrupt/too-large), write
  `settings.json.tmp-<pid>-<nanos>` with `create_new` + 0600 (Unix), `sync_all`, `rename` over `settings.json`; on
  any error remove the temp file. Directory created owner-only (0700, Unix) if missing. No temp file may survive.
- **D8 — Reset = remove the key.** `remove_key_preserve` deletes the root property (comments kept), so the key falls
  back to the default and is no longer "Modified". `reset([])` = all keys; reset of a missing file creates nothing.
- **D9 — IPC names `config_get` / `config_set` / `config_reset` + event `config-changed`.** Keeps the
  ipc-contract §6.3/§6.4 family. `config_source_of` is folded into `SettingsSnapshot.modified` (L1 has only Default +
  User layers); `config_schema` is dropped (no `schemars` — §8 Q2). The event carries `{keys, snapshot}` (full
  effective settings, ~200 bytes, no secrets) so other windows apply it without a refetch race (§8 Q3).
  `workbench.openSettings` is **`agentAllowed: false`** and **no registry command writes settings** — that, not
  the open flag, is the control (CS-19/20 on hold, DECISIONS #38).
- **D10 — Settings UI is a modal overlay, not a `settings` activity.** Activities require a non-empty `clusterId`
  (`shellStore` `open` returns `null` for `""`), but Settings must work while disconnected. The `settings` kind stays
  reserved in `ACTIVITY_KINDS` (unchanged) for a later app-scoped activity (§8 Q4).
- **D11 — Weakening needs a UI confirm.** Turning `confirm.typedDelete` OFF shows an inline confirm in the panel
  ("Turn off" / "Keep on"); turning it ON applies at once. This guards against a misclick, not a compromised
  renderer (which could skip any UI) — the renderer is trusted for user intent; agents have no path (D9). Force
  delete always requires typing `force delete` whatever the setting (DECISIONS #40 (3), unchanged in CS-12 code).
- **D12 — No hot reload, no file watcher.** Needs `notify` (new crate). A hand edit of `settings.json` is picked up
  by `config_get` (every Settings panel open re-fetches) and at startup (§8 Q2).
- **D13 — Density toggle is optimistic.** The pods toolbar "Density" button applies immediately (existing
  `App.live.test.tsx` expects a synchronous switch), then `setSettings({tableDensity})`; a rejected write reverts to
  the last snapshot value and shows nothing else (the panel shows write errors).

## 2. Architecture

```
settings.json (JSONC, %LOCALAPPDATA%\k8x\config)  ← k8x-config::settings::SettingsStore (Zone A)
        ↑ load / apply / reset (spawn_blocking, write_lock)
k8x-app::settings  config_get · config_set(patch) · config_reset(keys)  ──emit──▶  config-changed {keys, snapshot}
        ↑ invoke                                                                   │ (every window)
ui/src/lib/settings/settings.ts  getSettings · setSettings · resetSettings · onSettingsChanged
        ↑                                   │
App.tsx  snapshot state ── applyTheme(values.workbenchTheme) · density · MutationDialog typedDeleteConfirm
        └── SettingsPanel overlay (Ctrl/Cmd+, · palette "Open Settings")  ── onChange(patch) / onReset(keys)
```

## 3. Frozen interfaces — Rust

### 3.1 `k8x_config::settings` (`crates/k8x-config/src/settings.rs`) — pinned by `tests/settings.rs` (07-0, Zone A)

Constants: `SETTINGS_FILE_NAME = "settings.json"`, `SETTINGS_BACKUP_SUFFIX = ".bak"`, `SETTINGS_MAX_BYTES:
u64 = 256 * 1024`, `SETTINGS_VERSION: u32 = 1`, `SETTINGS_VERSION_KEY = "settingsVersion"`,
`MAX_SETTINGS_WARNINGS = 16`, `MAX_WARNING_KEY_LEN = 64`.

```rust
pub enum ThemePreference { Auto /* "auto" */, K8xDark /* "k8x-dark" */, K8xLight /* "k8x-light" */ }
pub enum Density { Compact, Comfortable }                       // camelCase
pub enum SettingKey { WorkbenchTheme /* "workbench.theme" */, TableDensity /* "table.density" */,
                      ConfirmTypedDelete /* "confirm.typedDelete" */ }
impl SettingKey { pub const ALL: [SettingKey; 3]; pub fn as_str(self) -> &'static str;
                  pub fn parse(key: &str) -> Option<SettingKey>; }
pub struct Settings { pub workbench_theme: ThemePreference, pub table_density: Density,
                      pub confirm_typed_delete: bool }          // camelCase; Default = auto/compact/true
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsPatch { pub workbench_theme: Option<ThemePreference>, pub table_density: Option<Density>,
                           pub confirm_typed_delete: Option<bool> }
impl SettingsPatch { pub fn keys(&self) -> Vec<SettingKey>; }   // Some fields, ALL order
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SettingsWarning { UnknownKey { key: String }, InvalidValue { key: SettingKey }, InvalidVersion, Corrupt,
                           TooLarge, NewerVersion { found: u32 }, Untrusted, NoDirectory }
pub struct SettingsSnapshot { pub values: Settings, pub modified: Vec<SettingKey>,
                              pub warnings: Vec<SettingsWarning>, pub writable: bool }   // camelCase
impl SettingsSnapshot { pub fn defaults() -> Self; }
pub fn parse_settings(text: &str) -> SettingsSnapshot;
pub fn normalize_reset_keys(keys: &[SettingKey]) -> Result<Vec<SettingKey>, ConfigError>;
pub struct SettingsDirEnv { pub local_app_data: Option<PathBuf>, pub xdg_config_home: Option<PathBuf>,
                            pub home: Option<PathBuf> }
impl SettingsDirEnv { pub fn from_process() -> Self; }
pub fn settings_dir(env: &SettingsDirEnv) -> Result<PathBuf, ConfigError>;
pub struct SettingsStore { /* dir */ }
impl SettingsStore {
    pub fn new(dir: PathBuf) -> Self;  pub fn path(&self) -> PathBuf;  pub fn dir(&self) -> &Path;
    pub fn load(&self) -> SettingsSnapshot;
    pub fn apply(&self, patch: &SettingsPatch) -> Result<SettingsSnapshot, ConfigError>;
    pub fn reset(&self, keys: &[SettingKey]) -> Result<SettingsSnapshot, ConfigError>;
}
```

`crate::jsonc::remove_key_preserve(raw: &str, key: &str) -> Result<String, ConfigError>` (re-exported at the crate
root): removes one ROOT property and its separating comma, keeps every comment, result is valid JSONC; missing key
→ text unchanged; root not an object → `NotAnObject`; invalid/empty → `Parse`.

`ConfigError` gains `Io { path, what }`, `NewerVersion { found: u64, supported: u32 }`, `NotWritable { message }`,
`EmptyPatch`. Mapping into `K8xError`: `EmptyPatch` → `IpcValidation` (→ `IpcError::Invalid`); `Io` /
`NewerVersion` / `NotWritable` → `K8xError::Config { path: <settings path or "settings">, message }` (→
`IpcError::Config`). Messages name paths/operations/keys only — never values or file content.

Rules (implementer, all pinned by tests unless marked):
- **Parse:** empty/whitespace text = defaults, no warning. Before calling the JSONC parser, scan bracket nesting
  outside strings/comments; depth > 64 → `corrupt` (the parser must never see deep input — stack-overflow guard;
  release builds abort on panic/overflow). Root not an object → `corrupt`. Root keys: `settingsVersion` (D5), known
  keys (typed decode; wrong type/enum → `invalidValue`, default), anything else → `unknownKey`.
- **Warning order** (deterministic, map-order independent): file-level (`untrusted` / `tooLarge` / `corrupt` /
  `newerVersion` / `invalidVersion`) first, then `invalidValue` in `SettingKey::ALL` order, then `unknownKey`
  sorted by the RAW key (byte order); truncated to `MAX_SETTINGS_WARNINGS`. An unknown key is sanitized: every
  non-ASCII-graphic char → `?`, then truncated to 64 chars.
- `modified` = keys with a VALID value in the file, `ALL` order.
- `load`: `symlink_metadata` first — link/reparse/non-file → `untrusted`; Unix `mode & 0o002` on the file or its
  directory → `untrusted` (group-writable is trusted — D6); `untrusted` and `newerVersion` ⇒ `writable: false`.
- `apply`: empty patch → `EmptyPatch` (checked first); untrusted → `NotWritable`; newer → `NewerVersion`; then D7.
  Values are encoded with `serde_json::to_value` of the typed field; keys come only from `SettingKey::as_str`.
  An invalid entry for an untouched key is left as is. Missing `settingsVersion` is added (root append).
  Returns the snapshot of the text it wrote (== a subsequent `load`).
- `reset`: as `apply` minus the empty check; missing file → `SettingsSnapshot::defaults()`, nothing created.
- No `tracing` in this crate; no `unwrap`/`expect`/`panic!`; no `unsafe`.

### 3.2 `k8x-app` (`crates/k8x-app/src/settings.rs`) — commands registered; bindings committed in `[red]` (07-1, Zone B)

```rust
#[derive(Debug, Default)] pub struct SettingsState { pub store: Option<SettingsStore>,
                                                     pub write_lock: tokio::sync::Mutex<()> }
#[derive(Serialize, Type, Event)] #[serde(rename_all = "camelCase")]
pub struct ConfigChanged { pub keys: Vec<SettingKey>, pub snapshot: SettingsSnapshot }   // "config-changed"
#[tauri::command] pub async fn config_get(state) -> Result<SettingsSnapshot, IpcError>;
#[tauri::command] pub async fn config_set(app, state, patch: SettingsPatch) -> Result<SettingsSnapshot, IpcError>;
#[tauri::command] pub async fn config_reset(app, state, keys: Vec<SettingKey>) -> Result<SettingsSnapshot, IpcError>;
```

- `AppState` gains `pub settings: crate::settings::SettingsState` (field names are frozen). As built (Zone A
  review N2): `AppState::default()` does no I/O; the store is resolved lazily, once, from
  `settings_dir(&SettingsDirEnv::from_process()).ok().map(SettingsStore::new)` inside `spawn_blocking` on the first
  command (`OnceLock`). A first-call failure (e.g. a network `%LOCALAPPDATA%` briefly unavailable) is cached as "no
  directory" until restart — fail-safe read-only. `SettingsState::from_env(env)` is a test helper; with no usable
  directory it currently falls back to the lazy process-env path (07-1 review L1, follow-up).
- `store == None`: `config_get` → `SettingsSnapshot { writable: false, warnings: [NoDirectory], ..defaults }`;
  `config_set`/`config_reset` → `IpcError::Config { path: "settings", message: "no per-user settings directory" }`.
- Blocking file I/O in `tauri::async_runtime::spawn_blocking`; `write_lock` held across the blocking write.
- Success ⇒ `ConfigChanged { keys: patch.keys() | normalize_reset_keys(keys), snapshot }.emit(&app)` (all
  windows); an emit error is logged at `warn` with key names only and does not fail the command.
- `config_reset`: `keys.len() > SettingKey::ALL.len() * 4` → `IpcError::Invalid` (cheap cap; serde already
  restricts values to the closed enum).
- tracing: `keys = ?keys, outcome` only.

## 4. Frozen interfaces — TypeScript (07-2, Zone C)

### 4.1 `ui/src/lib/settings/settings.ts` — pinned by `settings.test.ts`

Exports: types `SettingKey`, `Settings`, `SettingsSnapshot`, `SettingsWarning` (bindings), `SettingsPatch`
(= bindings `SettingsPatch_Deserialize`), `ThemeSetting`, `DensitySetting`; constants `SETTING_KEYS`,
`DEFAULT_SETTINGS`, `SETTING_LABELS`, `SETTINGS_EMPTY_PATCH`; functions `defaultSnapshot()`,
`isSettingsSnapshot(v)`, `weakensSafety(patch)`, `warningText(w)`, `getSettings()`, `setSettings(patch)`,
`resetSettings(keys)`, `onSettingsChanged(listener)`, `resetMockSettings()`. Behaviour rules are in the module
header. The mock-mode store is module state: `ui/src/test-setup.ts` (planner-owned, `[red]`) calls `resetMockSettings()`
after every test (after unmount) so a test that changes a setting (e.g. the `App.live` density toggle) never leaks
into the next test of the same file. `warningText` strings (exact):

| kind | text |
|---|---|
| `unknownKey` | `Unknown setting "<key>" ignored` |
| `invalidValue` | `Invalid value for <key> — default used` |
| `invalidVersion` | `settingsVersion is not a positive integer — treated as 1` |
| `corrupt` | `settings.json is not valid JSONC — defaults in use; the next change backs it up to settings.json.bak` |
| `tooLarge` | `settings.json is larger than 256 KiB — defaults in use; the next change backs it up to settings.json.bak` |
| `newerVersion` | `settings.json was written by a newer k8x (version <found>) — settings are read-only` |
| `untrusted` | `settings.json is a link or writable by other users — ignored, defaults in use; settings are read-only` |
| `noDirectory` | `No per-user settings folder — defaults in use; changes are not saved` |

### 4.2 `ui/src/components/settings/SettingsPanel.tsx` — pinned by `SettingsPanel.test.tsx`

`export default function SettingsPanel(props: SettingsPanelProps)`; `SettingsPanelProps = { snapshot, onChange,
onReset, onClose, error? }`; exports `FORCE_DELETE_HINT`, `SETTINGS_READONLY_TEXT`. DOM contract in the component
header (role/label, control names = `SETTING_LABELS`, option values, test ids `settings-panel`,
`settings-weaken-confirm` / `-ok` / `-cancel`, `setting-modified-<key>`, `settings-readonly`, `settings-warnings`
(`<li>` per warning), `settings-error`, buttons "Reset <label> to default" and "Close settings"). Look and copy per
the approved `ui-ux.md` (tokens only, no emoji/glyph icons — DECISIONS #36).

### 4.3 App wiring — pinned by `App.settings.test.tsx`

- Mount: `getSettings()` once → snapshot state; `onSettingsChanged` subscribed for the App lifetime (unlisten on
  unmount); a failed load keeps `defaultSnapshot()` (no error UI).
- Effects of the snapshot: `applyTheme(values.workbenchTheme)` (cleanup on change — `auto` keeps following the OS);
  `density` state = `values.tableDensity`; `<MutationDialog typedDeleteConfirm={values.confirmTypedDelete}>`
  (remove the `TODO(CS-07)` line). `main.tsx` keeps its boot-time `applyTheme(DEFAULT_THEME_PREFERENCE)` (no flash
  before the IPC answer) — may be left unchanged.
- `workbench.openSettings` handler: opens overlay `{ kind: "settings" }` (like the cheat-sheet: remember/restore
  focus owner), re-fetches `getSettings()` on open; panel `onChange` → `setSettings(patch)` → snapshot = result,
  error text cleared; reject → `error` = the IpcError `message` (text); `onReset` → `resetSettings(keys)` likewise.
- Density toggle: D13 (optimistic + `setSettings({ tableDensity })`, revert on reject).
- A broadcast (`onSettingsChanged`) replaces the snapshot (all effects re-run), including while the panel is open.

### 4.4 Registry + keybinding (frozen-contract evolution, planner edits)

- `COMMAND_IDS` + `COMMANDS`: append `workbench.openSettings` LAST (27th id): `{ title: "Open Settings", category:
  "Workbench", when: "", mutating: false, agentAllowed: false, args: EMPTY_ARGS, cliEquivalent: null }`; extend the
  `agentAllowed` doc-comment list.
- `DEFAULT_KEYBINDINGS`: insert `{ key: "mod+,", command: "workbench.openSettings", when: "", handledBy: "global" }`
  directly after the `mod+shift+m` entry (ui-shell §6.3 `settings.open`).

## 5. Acceptance tests (committed `[red]`)

| File | Tests | Red at `[red]` |
|---|---|---|
| `crates/k8x-config/tests/settings.rs` (07-0) | 25 (23 all-platform + 2 `cfg(unix)`) | 20 of the 23 on Windows (3 pass on stubs: constants, wire shapes, missing-file load); both unix tests red by construction |
| `crates/k8x-core/tests/wire_settings.rs` (07-1) | 1 | passes (shape pinned by the stub types) |
| `ui/src/lib/settings/settings.test.ts` (07-2) | 7 | 6 |
| `ui/src/components/settings/SettingsPanel.test.tsx` (07-2) | 7 | 7 |
| `ui/src/App.settings.test.tsx` (07-2) | 5 | 5 |
| `ui/src/lib/commands/registry.test.ts` — new `workbench.openSettings` test | 1 | 1 |

Verified at `[red]` by simulating the implementer's registry + keybinding edits: only the 18 new settings UI tests
stay red, no other frozen test breaks; `chordOf`/parser accept `,`. Shared harness change: `ui/src/test-setup.ts`
(mock store reset, above). Frozen tests evolved (planner edits, marked `evolved by cs-07`): `registry.test.ts` (agent-forbidden list +
`workbench.openSettings`), `registry.goto.test.ts` (`toHaveLength(27)` + agent-forbidden list),
`keybindings.test.ts` (exact table + `mod+,` row). Untouched and must stay green: `activity.test.ts` (`settings`
kind unchanged), `theme.test.ts`, `MutationDialog.test.tsx`, `App.mutation.test.tsx`, `AppWiring.test.tsx`,
`App.live.test.tsx` (density toggle synchronous — D13), `cheatsheet.test.ts`, every other `App*.test.tsx` (mock mode
⇒ defaults, no IPC). Total new: 46 tests (25 + 1 + 7 + 7 + 5 + 1).

## 6. Mini threat model (Zone A/B)

| Asset / entry | Threat | Control |
|---|---|---|
| `config_set` / `config_reset` from a (compromised) renderer | write arbitrary keys / paths, path traversal, huge values | typed patch, `deny_unknown_fields`, closed enums/bool; keys only from `SettingKey::as_str`; file path fixed at startup, never from IPC; reset key cap |
| Agent (future MCP/ACP app-control) | weaken safety (typed delete off) | no registry command writes settings; `workbench.openSettings` `agentAllowed: false`; CS-20 must add an explicit, user-approved path if ever |
| `settings.json` tampering by another local user / planted symlink | silently disable typed delete; redirect writes elsewhere | untrusted (link/reparse, other-writable) ⇒ defaults + read-only; temp file `create_new` (no follow); rename within the same dir; dir created 0700 |
| Malformed / hostile file content | parser stack overflow (abort), memory blow-up, panic | read ≤ 256 KiB + 1, nesting ≤ 64 pre-scan before parsing, total parse, never panic, warnings capped (16 × 64 chars, sanitized) |
| Newer app version's file | downgrade clobbers new keys | `newerVersion` ⇒ read-only |
| Crash mid-write | truncated/empty settings | temp + `sync_all` + rename; temp removed on error |
| Logs / IPC errors | leak values or file content | errors/warnings carry paths, operations and key names only; tracing logs key names + outcome |
| Credential dirs | settings written into `~/.kube` etc. | resolver refuses `.kube`/`.ssh`/`.aws`/`.gnupg` components; kubeconfig never read or written (DECISIONS #29) |
| Residual | same-uid malware can edit the file (out of scope); Unix owner-uid not verified (no libc); Windows relies on the inherited profile ACL | documented; security-reviewer to confirm |
| Residual (Zone A round 1, L3/L4) | ancestor directories and owner uid are not verified; no cross-process lock, so two k8x processes can lose an update or race on `settings.json.bak`; a FIFO swapped in for the file could block the open (no `O_NONBLOCK` without libc) | accepted; see `security-review-zone-a.md` |

## 7. Evidence plan

- EVD-cs-07-settings-1: `cargo nextest run -p k8x-config -p k8x-core` log (all settings tests green) — 07-0/07-1.
- EVD-cs-07-settings-2: `pnpm -C ui exec vitest run src/lib/settings src/components/settings src/App.settings.test.tsx src/lib/commands` log — 07-2.
- EVD-cs-07-settings-3 (GUI, `deferred (pre-demo)` per DECISIONS #32): two windows — change theme in one, the other
  follows; Ctrl+, panel; turning typed delete off (confirm step) then a pod delete needing only Confirm; a hand-made
  corrupt `settings.json` → warning + `.bak` after the next change.

## 8. Maintainer questions

1. **Location:** `%LOCALAPPDATA%` (chosen, matches CS-10a) or `%APPDATA%` (Roaming, VS Code habit — settings hold no
   secrets)? macOS/Linux unaffected.
2. **ADR-008 deviations:** no file-watch hot reload and no `schemars`/`config_schema` in L1 (both need a new crate).
   Approve deferring, or approve `notify` / `schemars` as new dependencies in a follow-up?
3. **Event payload:** full snapshot `{keys, snapshot}` (chosen) vs the contract's `{paths[]}` + refetch.
4. **Settings surface:** modal overlay (chosen, works disconnected) vs an activity tab (needs app-scoped activities —
   ui-shell change).
5. **Typed-delete off:** inline confirm in the panel (chosen). Stronger options (typing a word, per-cluster only) are
   possible — the current choice keeps DECISIONS #40 "option to only click Confirm".
6. **Untrusted file policy (Unix):** an OTHER-writable file/dir (or a link) is ignored entirely (chosen — a tampered
   file must not turn typed delete off). Group-writable is trusted (chosen) because umask 002 with per-user private
   groups (Ubuntu/Fedora desktop default) makes a hand-created `settings.json` 0664; the stricter `0o022` would
   silently ignore those users' settings. Tighten to `0o022` if shared-group machines matter more.

## 9. Follow-ups (not in CS-07)

`layout.json` + startup restore (CS-18a, ui-shell §398 "Claude in CS-07" — split out: separate Zone A change),
pods column state (CS-06b-2c), recent + pins + "remember location per cluster" (CS-16b), named views (CS-06b-2c-3),
`keybindings.json`, `cluster.profiles.<ctx>.readOnly` (ui-shell §108 — enforce in CS-12 code), connect timeout
(`k8x-kube` `DEFAULT_CONNECT_TIMEOUT`), logs default tail lines (`LogsView` `DEFAULT_TAIL_LINES`), terminal font
size, `themes/*.json` + OKLCH theme engine, "Open settings.json" in the editor (CS-09 Monaco on hold), export/import
(DECISIONS #13), cluster/workspace/CLI layers + `source_of`, hot reload, JSON Schema, window theme in
`tauri.conf.json` (Zone A, ui-quality follow-up).
