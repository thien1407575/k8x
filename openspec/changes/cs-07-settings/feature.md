# cs-07-settings — Feature description

- Surfaces: UI (Rust store + IPC underneath; no CLI)
- Depends on: CS-12 mutations (merged — `MutationDialog` prop `typedDeleteConfirm`), CS-16a command registry / palette / cheat-sheet overlay, CS-UI-Q1 theme + `Icon`, CS-10a (per-user local dir precedent)
- Source of truth: `proposal.md`, `design.md` (frozen interfaces — D1–D13, §3, §4), `specs/settings/spec.md`, `tasks.md`.
  Tests: `crates/k8x-config/tests/settings.rs` (25), `crates/k8x-core/tests/wire_settings.rs` (1),
  `ui/src/lib/settings/settings.test.ts` (7), `ui/src/components/settings/SettingsPanel.test.tsx` (7),
  `ui/src/App.settings.test.tsx` (5), `ui/src/lib/commands/registry.test.ts` (new `workbench.openSettings` test, 1).
- Scope: the WHOLE change — slice **07-0** (Zone A store, Claude), **07-1** (Zone B IPC glue), **07-2** (Zone C UI). Slice tag in `[]` on each B-item.

## 1. Goal
The user can keep three preferences — theme, table density, and whether deletes need a typed `delete` — in a real per-user
`settings.json`, change them from a Settings panel (or by hand-editing the file), see them applied live in every open window,
and reset any one back to its default. The `typedDeleteConfirm={true}` constant in the delete dialog becomes a real, safely
guarded setting (DECISIONS #40 (2)).

## 2. Users & entry points
- Who: cluster operator / developer using the desktop app. **Not** an AI agent: no agent path changes settings
  (`workbench.openSettings` is `agentAllowed: false`; no registry command writes settings — design D9, §6).
- Entry points:
  - Keyboard `Ctrl+,` (macOS `Cmd+,`) → command `workbench.openSettings` (design §4.4; ui-shell §6.3 `settings.open`).
  - Command palette → "Open Settings" (same command). Works with or without a connected cluster (design D10).
  - Pods toolbar "Density" button (existing `density-toggle`) now also persists `table.density` (design D13).
  - Hand-editing `settings.json` (location: design D3) — picked up on app start and each time the panel opens (D12; no file watcher).
  - IPC (renderer only): `config_get`, `config_set(patch)`, `config_reset(keys)`; event `config-changed {keys, snapshot}` (design §3.2, D9).

## 3. Behaviour (numbered, testable)

Store (07-0, Zone A) — all in `crates/k8x-config/tests/settings.rs`:

B1. [07-0] Given no file, when settings are loaded, then defaults are `workbench.theme=auto`, `table.density=compact`, `confirm.typedDelete=true`; constants (`settings.json`, `.bak`, 256 KiB, version 1, 16 warnings, 64-char key) are fixed. → test: `defaults_follow_decisions_40_and_ui_shell`
B2. [07-0] The wire shapes are camelCase struct fields with dotted setting keys (`"workbench.theme"`), warnings are `{kind: …}` tagged. → test: `wire_shapes_are_camel_case_with_dotted_keys`
B3. [07-0] A patch with an unknown field or an out-of-set value is rejected at decode. → test: `patch_rejects_unknown_fields_and_bad_values`
B4. [07-0] Config errors map into the shared taxonomy: empty patch → `IpcError::Invalid`; I/O / newer-version / not-writable → `IpcError::Config`. → test: `errors_map_into_the_shared_taxonomy`
B5. [07-0] Flat keys with JSONC comments parse; `modified` lists keys with a valid value in the file, in canonical order; the file is read when present. → tests: `parses_flat_keys_with_comments_and_reports_modified_in_canonical_order`, `load_reads_the_file_and_ignores_an_oversized_one` (read part)
B6. [07-0] Unknown keys — including a nested `{"workbench": {"theme": …}}` — are ignored with an `unknownKey` warning (not aliased). → test: `unknown_and_nested_keys_are_ignored_with_a_warning`
B7. [07-0] A wrong value falls back to the default with an `invalidValue` warning that names the key, never the value. → test: `invalid_values_fall_back_to_defaults_with_a_warning`
B8. [07-0] Non-JSONC text, a non-object root, or nesting deeper than 64 yields defaults + `corrupt`, never panics. → test: `corrupt_text_never_panics_and_yields_defaults`
B9. [07-0] `settingsVersion`: missing = 1; larger integer → values still read + `newerVersion` + read-only; non-positive-integer → `invalidVersion`, treated as 1. → test: `version_rules`
B10. [07-0] Warnings are ordered deterministically, capped at 16, unknown keys sanitized (non-ASCII-graphic → `?`, ≤ 64 chars) and no warning echoes a value. → test: `warnings_are_sanitized_capped_and_never_echo_values`
B11. [07-0] `normalize_reset_keys` de-duplicates, orders, and expands an empty list to all keys. → test: `normalize_reset_keys_dedupes_and_expands_empty`
B12. [07-0] `remove_key_preserve` removes one root property and its comma, keeps every comment and sibling. → test: `remove_key_preserve_keeps_comments_and_siblings`
B13. [07-0] The settings directory is per-user local and platform-specific (Windows `%LOCALAPPDATA%\k8x\config`, macOS `Application Support/k8x`, Linux `$XDG_CONFIG_HOME/k8x` else `~/.config/k8x`). → test: `settings_dir_is_per_user_and_platform_specific`
B14. [07-0] Relative/missing env values and any `.kube`/`.ssh`/`.aws`/`.gnupg` path component are refused. → test: `settings_dir_refuses_relative_missing_and_credential_dirs`
B15. [07-0] Loading a missing file returns defaults and creates nothing (load never writes). → test: `load_of_a_missing_file_is_defaults_and_creates_nothing`
B16. [07-0] A file over 256 KiB is not parsed: defaults + `tooLarge`. → test: `load_reads_the_file_and_ignores_an_oversized_one` (oversized part)
B17. [07-0] The first change creates the directory and a versioned file (`settingsVersion: 1` + the key); no temp file survives. → test: `first_write_creates_dir_and_versioned_file`
B18. [07-0] A change into an empty or versionless file works and adds `settingsVersion`. → test: `write_into_empty_or_versionless_file_works`
B19. [07-0] A change edits only the target value; comments, unknown keys and invalid entries of untouched keys stay. → test: `write_preserves_comments_unknown_and_invalid_entries`
B20. [07-0] A change over a corrupt/too-large file first copies the old bytes to `settings.json.bak`, then writes a fresh file. → test: `write_over_a_corrupt_file_backs_it_up_first`
B21. [07-0] A newer-version file and an empty patch are refused without touching the file. → test: `newer_version_and_empty_patch_are_refused_without_touching_the_file`
B22. [07-0] Reset removes only the named keys (comments kept); the key is no longer "modified". → test: `reset_removes_keys_and_keeps_the_rest`
B23. [07-0] Reset of a missing file returns defaults and creates nothing. → test: `reset_of_a_missing_file_creates_nothing`
B24. [07-0] (Unix) A new directory is 0700 and a new file 0600. → test: `unix_new_dir_and_file_are_owner_only` (Unix CI only; Windows relies on the inherited profile ACL — design D6)
B25. [07-0] (Unix) A link, or an other-writable file/directory, is ignored (defaults) with `untrusted`, read-only, and not written — a tampered file cannot turn typed delete off. Group-writable is trusted. → test: `unix_untrusted_file_or_link_is_ignored_and_not_written`

IPC (07-1, Zone B):

B26. [07-1] `config-changed` carries `{keys, snapshot}` — the touched keys and the full effective snapshot. → test: `wire_settings.rs::config_changed_carries_touched_keys_and_the_full_snapshot`
B27. [07-1] `config_get` returns the store snapshot; `config_set` / `config_reset` write through the store under one write lock on a blocking task, return the new snapshot, then broadcast `config-changed` to every window; an emit failure is logged (key names only) and does not fail the command. → test: none (only the wire shape is pinned) → evidence: **EVD-cs-07-settings-1** (nextest log covers store behaviour) + **EVD-cs-07-settings-3** (two-window manual).
B28. [07-1] With no per-user settings directory: `config_get` returns defaults, `writable:false`, warning `noDirectory`; `config_set`/`config_reset` fail with `IpcError::Config { path: "settings", message: "no per-user settings directory" }`. → test: none → evidence: **EVD-cs-07-settings-1** (code review of design §3.2; no automated test exists — see §9 gap G1).
B29. [07-1] `config_reset` with more than 12 keys (`ALL.len() * 4`) is rejected with `IpcError::Invalid`. → test: none → evidence: **EVD-cs-07-settings-1** (gap G1).

UI adapter + registry (07-2):

B30. [07-2] Constants/helpers mirror Rust: `SETTING_KEYS` canonical order, `DEFAULT_SETTINGS`, `SETTING_LABELS` (Theme / Table density / `Require typing "delete" to confirm deletes`), `defaultSnapshot()`. → test: `settings.test.ts` "defaults mirror Rust Settings::default and keys are the closed canonical set"
B31. [07-2] `weakensSafety(patch)` is true only when the patch turns typed delete off. → test: "weakensSafety is true only when typed delete is turned off"
B32. [07-2] `isSettingsSnapshot` accepts exactly the wire shape (untrusted payload guard). → test: "isSettingsSnapshot accepts exactly the wire shape"
B33. [07-2] `warningText` renders every warning kind as the exact plain text in design §4.1 (table reproduced in §6). → test: "warningText renders every warning kind as plain text"
B34. [07-2] Mock mode (tests / browser dev): in-memory store, no IPC, no event listener, listeners notified with `(snapshot, keys)`, empty patch rejects `{kind:"invalid", message: SETTINGS_EMPTY_PATCH}`, `resetMockSettings()` restores defaults. → test: "serves an in-memory store, notifies listeners, never calls IPC"
B35. [07-2] Tauri mode: sends exactly the frozen arguments (`configGet()`, `configSet(patch as given)`, `configReset([...keys])`), returns payloads, rethrows `IpcError` verbatim. → test: "sends exactly the frozen arguments, returns payloads and rethrows IpcErrors verbatim"
B36. [07-2] `onSettingsChanged` forwards only valid broadcasts and returns an unlisten function. → test: "onSettingsChanged forwards valid broadcasts only and unlistens"
B37. [07-2] The panel is a labelled modal dialog (`role=dialog`, `aria-modal`, `aria-label="Settings"`) showing current values: Theme (`auto`/`k8x-dark`/`k8x-light`), Table density (`compact`/`comfortable`), the typed-delete checkbox, and the static hint `FORCE_DELETE_HINT`. → test: `SettingsPanel` "is a labelled modal dialog showing the current values"
B38. [07-2] A theme or density change calls `onChange` with a one-key patch. → test: "theme and density changes send one-key patches"
B39. [07-2] Turning typed delete OFF shows an inline confirm ("Turn off" / "Keep on"); nothing is sent until "Turn off"; "Keep on" dismisses and leaves it checked. → test: "turning typed delete OFF needs an explicit confirm; Keep on sends nothing"
B40. [07-2] Turning typed delete back ON calls `onChange` at once, no confirm. → test: "turning typed delete back ON applies at once"
B41. [07-2] A modified key shows a "Modified" marker and a "Reset <label> to default" button → `onReset([key])`; unmodified keys show neither. → test: "marks modified keys and resets one key to its default"
B42. [07-2] When not writable: every control and reset button is disabled, the read-only note says why, warnings are listed as plain text (hostile key text is never parsed as HTML), the write `error` is shown as text, and nothing is sent. → test: "read-only store disables every control and says why; warnings and errors are text"
B43. [07-2] Escape or the "Close settings" button closes the panel. → test: "Escape and the close button close the panel"
B44. [07-2] On mount the app loads settings once and applies theme (`data-theme`) and density; nothing is written. → test: `App.settings.test.tsx` "loads settings once on mount and applies theme + density"
B45. [07-2] A `config-changed` broadcast from another window re-applies theme and density live, with no write. → test: "applies a config-changed broadcast from another window live"
B46. [07-2] `Ctrl+,` opens the panel; a change is saved via `setSettings` and applied; Escape closes it. → test: "Ctrl+, opens the Settings panel; a change is saved and applied; Escape closes it"
B47. [07-2] The pods Density button applies immediately, then persists `{tableDensity}`. → test: "the density toggle applies at once and persists the setting"
B48. [07-2] The delete dialog follows `confirm.typedDelete` live: when off, after the dry-run Confirm is enabled with no typed phrase. → test: "delete confirm follows confirm.typedDelete live (DECISIONS #40)"
B49. [07-2] `workbench.openSettings` is the 27th (last) command: title "Open Settings", category Workbench, not mutating, `agentAllowed:false`, default `mod+,` global; an agent request is refused. → test: `registry.test.ts` "workbench.openSettings: Workbench, no args, not mutating, agent-forbidden, Ctrl+, (CS-07)"

Behaviours with no automated test (evidence required):

B50. [07-2] Every panel open re-fetches `getSettings()`, so a hand edit made while the app runs shows up. → test: none → evidence: **EVD-cs-07-settings-3** (gap G2: the script has no hand-edit step; add one).
B51. [07-2] A rejected density write reverts the toggle to the last snapshot value. → test: none → evidence: **EVD-cs-07-settings-3** (gap G2).
B52. [07-2] A failed `config_set`/`config_reset` shows the `IpcError.message` as text in the panel and it is cleared on the next success. → test: panel half pinned by B42 (`settings-error`); App half none → evidence: **EVD-cs-07-settings-3**.
B53. [07-2] Light and dark theme render of the panel (tokens only). → test: none → evidence: **EVD-cs-07-settings-3** (GUI, `deferred (pre-demo)` per DECISIONS #32).

## 4. Flows

Open + change (main flow):
1. User presses `Ctrl+,` (or palette → "Open Settings"). App remembers the focus owner, opens overlay `{kind:"settings"}`, calls `getSettings()`.
2. Panel renders the current snapshot immediately; the refetch result replaces it when it arrives.
3. User changes a control → panel calls `onChange(oneKeyPatch)` → App `setSettings(patch)` → store writes atomically → App sets snapshot = result and clears the error → `config-changed` reaches every window → each re-applies theme / density / typed-delete.
4. User presses Escape or "Close settings" → overlay closes, focus returns to the remembered owner.

Typed delete OFF: checkbox click → inline confirm appears (nothing sent) → "Turn off" → `onChange({confirmTypedDelete:false})`; or "Keep on" → confirm closes, still on. Turning it ON → applied at once.

Reset: "Reset <label> to default" → `onReset([key])` → store removes the key (comments kept) → snapshot returned, key no longer Modified.

Alternative flows:
- **Write rejected** (`IpcError`): App keeps the previous snapshot, panel shows the message in `settings-error`; retry = change the control again. Density toggle (panel closed): button reverts, no other message (D13).
- **Read-only** (`newerVersion`, `untrusted`, `noDirectory`): all controls disabled, note + warnings visible; values shown are what is in force (defaults for `untrusted`).
- **Corrupt / too large**: defaults + warning; the first successful change saves `settings.json.bak` and writes a fresh file.
- **Another window changes a setting**: broadcast replaces the snapshot even while this panel is open (design §4.3).
- **Disconnected / no cluster**: identical; Settings does not depend on a cluster (D10).
- **Cancel / reconnect**: not applicable — no long-running operation; Escape/close is the only cancel.

## 5. States & data
| State | Trigger | What user sees | Exit code / IPC error |
|---|---|---|---|
| loading | App start / panel open before `getSettings()` answers | defaults (start) or the current snapshot (open); no spinner, no error UI. A failed load keeps `defaultSnapshot()` | none surfaced (design §4.3) |
| empty | no file | all defaults, nothing Modified, no warnings | none |
| ok (writable) | valid file | values, Modified markers on file-backed keys | none |
| warnings | unknown key / invalid value / invalid version | warning list (plain text), still writable | none |
| defaults + warning | corrupt / too large | warning, defaults, writable; next change makes `.bak` | none |
| read-only | newer version / untrusted / no directory | read-only note + warning, controls disabled | `config_set`/`config_reset` → `IpcError::Config` (newer / untrusted) or `Config{path:"settings"}` (no dir) |
| saving | change in flight | controls reflect the last snapshot until the result arrives (no indicator — gap G3) | — |
| error: write failed | I/O error, `NotWritable`, `NewerVersion` | `settings-error` text = `IpcError.message` | `IpcError::Config` |
| error: invalid input | empty patch / reset cap exceeded | message text (cannot occur from the panel: patches are one key) | `IpcError::Invalid` |
| forbidden / unreachable / auth / not found | — | not applicable: no cluster I/O | — |

## 6. Errors & messages
Warning strings are frozen (design §4.1; produced by `warningText`; `<key>` and `<found>` are data rendered as text):
- `Unknown setting "<key>" ignored`
- `Invalid value for <key> — default used`
- `settings.json is not valid JSONC — defaults in use; the next change backs it up to settings.json.bak`
- `settings.json is larger than 256 KiB — defaults in use; the next change backs it up to settings.json.bak`
- `settings.json was written by a newer k8x (version <found>) — settings are read-only`
- `settings.json is a link or writable by other users — ignored, defaults in use; settings are read-only`
- `settingsVersion is not a positive integer — treated as 1`
- `No per-user settings folder — defaults in use; changes are not saved`

Other frozen strings: `SETTINGS_READONLY_TEXT` = `Settings are read-only — changes cannot be saved`; `FORCE_DELETE_HINT` = `Force delete always requires typing "force delete".`; `SETTINGS_EMPTY_PATCH` = `settings patch is empty — set at least one key`; no-directory write error message `no per-user settings directory`. Write errors show the `IpcError.message` from Rust, which names paths/operations/keys only (design §3.1). Labels and confirm copy: `ui-ux.md`.

## 7. Security & privacy notes
- Untrusted input: the file content. It is size-capped (256 KiB + 1 read), depth-capped (64) before parsing, warnings capped (16 × 64 chars), unknown-key text sanitized in Rust and rendered by the UI as a text node only (B42).
- IPC is typed: patch = struct of `Option`s with `deny_unknown_fields`; no key or path string crosses IPC; the file path is fixed at startup (design D2, §6).
- Integrity: a link / other-writable file or directory is ignored (defaults) so a tampered file cannot disable typed delete (B25, spec scenario). Same-uid malware editing the file is out of scope (design §6 residual).
- No secrets in the file; values and file content are never logged or put in errors (tracing logs key names + outcome only).
- Weakening: typed delete OFF needs the inline confirm (guards a misclick, not a compromised renderer — design D11); no agent path; force delete always typed (DECISIONS #40 (3), unchanged).
- The store never reads or writes `~/.kube`, `~/.ssh`, `~/.aws`, `~/.gnupg` (B14); tests use temp dirs only.

## 8. Out of scope
Everything in design §9: `layout.json` / startup restore, pods column state, recent + pins, named views, `keybindings.json`, `cluster.profiles.<ctx>.readOnly`, connect timeout, logs default tail lines, terminal font size, `themes/*.json` / OKLCH engine, "Open settings.json" in an editor, export/import, cluster/workspace/CLI layers and `config_source_of`. Also out: file-watcher hot reload and `schemars` / `config_schema` (new crates), a `settings` activity (the `settings` kind in `ACTIVITY_KINDS` stays unused), any new setting key, any agent/MCP/ACP path to settings, changing `main.tsx`'s boot-time `applyTheme(DEFAULT_THEME_PREFERENCE)` (optional per design §4.3).

## 9. Spec conflicts / open questions

Resolved by the spec owner (design §8 defaults — NOT open): Q1 `%LOCALAPPDATA%`, not Roaming. Q2 hot reload and `schemars` deferred (new crates). Q3 event payload = full snapshot `{keys, snapshot}`. Q4 Settings is a modal overlay, not an activity. Q5 disabling typed delete needs an inline confirm in the panel; force delete always typed (DECISIONS #40). Q6 Unix trust rule blocks other-writable (`0o002`) only.

Gaps (no source decides; the implementer must not guess):
- **G1** B27–B29 (command behaviour, no-store path, reset cap) have no automated test — only `wire_settings.rs` pins the event shape. Needs a spec-owner ruling: add a 07-1 test, or accept code review + EVD-1.
- **G2** EVD-cs-07-settings-3 in design §7 has no step for hand-edit refetch (B50), density revert (B51) or error display (B52).
- **G3** `SettingsPanelProps` (frozen) has no pending/saving prop, so a "saving" indicator is impossible without a props change; the panel is controlled by `snapshot` only. See `ui-ux.md` §9.
- **G4** Interaction of a pending "Turn off" confirm with a broadcast that changes `confirmTypedDelete` or makes the store read-only is unspecified (see `ui-ux.md` §9).
- **G5** Stale `error` text on panel re-open is unspecified (design §4.3 clears it only on the next success).
- **G6** A density-toggle write failure with the panel closed gives no user-visible message (design D13 "shows nothing else") — in tension with ui-quality checklist item 10; accepted by design, flagged.
- **G7** ui-shell §6.3 names the command `settings.open`; the registry id is `workbench.openSettings` (design §4.4). The spec-owner follow-up in tasks.md must reconcile the doc.
- **G8** `docs/vi/design/ipc-contract.md` has no frozen section for these commands yet (§31 is a tasks.md follow-up); this doc cites `design.md` §3.2 instead.
