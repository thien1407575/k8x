# CS-36 — Tasks (G1 fix rounds 1 and 2 applied, planner revision)

Order: **36-1 → 36-2 → 36-3**, and **36-4 after 36-2 and after the maintainer approves the #29 amendment** (36-3 may start against `sources.ts` stubs once 36-1's bindings exist). Acceptance tests are READ-ONLY for implementers; escalate after 2 CI failures. Contracts: `design.md` (section numbers are cited by the tests). UI: `ui-ux.md` + `mockup.html`. Findings: `security-design-review.md`; the finding → change mapping is the last section of `design.md`.

Lanes (DECISIONS #46, `queue.sh`): 36-1 and 36-4 = Rust lane (Zone A: Opus writes, Fable reviews, #41); 36-2 = Rust lane (Zone B: Sonnet, Opus reviews); 36-3 = UI lane (Zone C: Sonnet, Sonnet review). Files are disjoint between lanes except `ui/src/lib/bindings.ts` (generated: regenerate only via `just gen-types`, rebase on conflict, never hand-edit).

## Gates

- [x] G1 fix round 1 (#46, one fail-closed round): every High and Medium of `security-design-review.md` is resolved in the spec and pinned by a red test; every Low is folded in or deferred with a reason (design.md, last section).
- [x] G1 fix round 2 (response to `security-design-review-r2.md`): C1-C4 resolved in the spec and pinned by red tests; N5 and the N7 proposal text folded in (design.md, "G1 fix round 2" section). C5, C7 and the rest of C6 keep their later gates.
- [x] G1 re-check of C1 (Fable, at 33df9f2): APPROVED_WITH_CONDITIONS, N1 closed; conditions F1-F5 + OQ-13 folded into the spec (2ee7cfe, design.md "Fable C1 re-check" table) and pinned by red tests (Opus G1 2026-11-26).
- [ ] Opus writes `design-review.md` (only Opus writes it). No implementation before that.
- [ ] G2 per #46 after the last slice.

## Opus / maintainer items (not slice work)

| # | Item | Who | Notes |
|---|---|---|---|
| I-1 | **DECISIONS #29 amendment** for the paste file (`proposal.md` "Open questions (maintainer)") | maintainer | blocks 36-4 only; recommendation: approve with the stated limits |
| I-2 | **`sha2` as a direct dependency of `k8x-kube`** | Opus, maintainer ack | `sha2 0.10.9` is already in `Cargo.lock` (transitive via tauri-codegen/wry: `cargo tree -i sha2`); the change is one line in root `[workspace.dependencies]` + `crates/k8x-kube/Cargo.toml` and one edge in `Cargo.lock`, no new package. Allowed by the fix-round ruling; done in 36-1 by Opus, nobody else. |
| I-3 | **Integrity-ack edit of `crates/k8x-core/tests/wire.rs:36`** | Opus (label `integrity-ack`) | add `source: None` to the one `ContextInfo` literal; nothing else |
| I-4 | **Integrity-ack edit of `crates/k8x-core/tests/window_f1_guard.rs`** | Opus (label `integrity-ack`) | add the seven command names to `OWNER_ONLY`: `kubeconfig_sources_get`, `kubeconfig_source_add`, `kubeconfig_source_remove`, `kubeconfig_source_trust`, `kubeconfig_source_untrust`, `kubeconfig_source_program_detail` (OQ-13), `kubeconfig_source_create_from_paste`. Pinned by the NEW `kubeconfig_sources_ipc_guard.rs` (the planner does not edit `window_f1_guard.rs`/`wire.rs`). |
| I-5 | OQ-2 native dialog (`tauri-plugin-dialog`) | maintainer | unchanged; v1 = typed path field |

## 36-1 Settings key + trust store + merged loader + connect gate (Zone A — Opus writes, Fable reviews)

Allowed files (exact):
- `crates/k8x-kube/src/kubeconfig/sources.rs` (new) — `design.md` §3 frozen names (round 2 adds `UnavailableReason::ProgramEnvNotAllowed`, `ProgramInfo`, `FileReport.{programs, trust_key}`, `MergedKubeconfig::trust_keys_for`, `exec_env_allowed`, `is_shell_or_interpreter`; C1 re-check adds `UnavailableReason::ConflictingAuth`, `exec_env_allowed(name, value, proxy_url: Option<&str>)`, `PROGRAM_DETAIL_MAX_*`, `ProgramDetail`, `ProgramDetails`, `program_detail` (§3.7 F1-F5, OQ-13); absolute program paths held to the §2 lexical rules; per-file trust over unreferenced users, §3.5 N5); capped reader with the tight YAML budget (§3.2) re-applying the relative-path remap for the four file references (§3.3); per-file resolution, `connectable`, trust/flags, containment, global caps/timeout, `ReloadGate`, `terminal_kubeconfig_value`, `trust_candidate`, `add_error_for`, `same_file_identity` (the paste functions are 36-4); manual `Debug`; static error reasons only; **no logging macro of any kind** (lint)
- `crates/k8x-kube/src/kubeconfig/mod.rs` — `pub mod sources;`, `ContextInfo.source: Option<String>` (serde default + skip-if-none + `#[specta(optional)]`), `ContextInfo::for_agent`, `context_infos` keeps `None`, module doc, **static reasons for `map_error`** (L1). Do NOT change existing function signatures
- `crates/k8x-kube/src/client.rs` — `ClusterConnection::connect_with_kubeconfig(kc, context, opts, on_phase)`; `connect`/`connect_with` unchanged; **static reasons for `map_read_error` and `map_config_error`** (L1)
- `crates/k8x-kube/src/auth/mod.rs` — only the `other =>` error arm (static reason, L1)
- unit tests next to the code for the three private mappers and the `auth` arm (no-echo; they cannot be integration tests because the functions are private)
- `Cargo.toml` (root, one `[workspace.dependencies]` line), `crates/k8x-kube/Cargo.toml` (one line), `Cargo.lock` (edge only) — **I-2, Opus only**
- `crates/k8x-config/src/kubeconfig_sources.rs` (new), `crates/k8x-config/src/kubeconfig_trust.rs` (new), `crates/k8x-config/src/lib.rs`, `crates/k8x-config/src/settings.rs` (the `SettingsStore` methods of §2/§2.1, `untrust_kubeconfig_file -> Result<bool, _>` by the exact canonical key (C4), `known` list entry, module doc). Do NOT add a `SettingKey` variant, do NOT touch `Settings`/`SettingsPatch`. **No logging macro in the two new files** (lint)
- `crates/k8x-core/tests/wire.rs` — **I-3 only**
- `ui/src/lib/bindings.ts` — only via `just gen-types`
- `openspec/changes/cs-36-kubeconfig-import/**` (ticks, review notes)
- READ-ONLY: every test file listed in "Red status" below, `crates/k8x-kube/tests/contexts.rs`, `overlay.rs`, `crates/k8x-config/tests/settings.rs`, every other test

Done: all `cs36_*`, `cs36cfg_*`, `cs36trust_*` tests green on Linux/macOS/Windows CI (the unix-only ones on Linux CI); the `cs36_` guards green; existing suites unchanged; `just check`; Fable `security-reviewer` verdict.

- [x] 36-1 implemented (Opus, 2026-11-27): k8x-config half bb300581, k8x-kube half cb0ee445, static-error unit tests d0c08ef2. Windows: `sources_merge` 74/76, `kubeconfig_trust` all but one, existing suites green.
- [x] Planner fixes to the READ-ONLY tests (Opus, 2026-11-27: canonical_key `\?`, `tokenFile` in tests+design+spec, `slice::from_ref`) (implementer did not edit them): (1) `k8x-config/tests/kubeconfig_trust.rs:319-325` `canonical_key()` builds `\?\C:\…` (one backslash missing; Windows only); (2) `sources_merge.rs` :960, :1002, :1079 use `token-file`, kube-client 5 reads `tokenFile` (`token-file` lands in `AuthInfo.other`); the same wording is in design.md and spec.md; (3) `sources_merge.rs` :219, :250, :552, :563, :1062 fail `clippy -D warnings` (`cloned_ref_to_slice_refs`), so `just check` stays red until fixed.
- [x] Design §3 deviation to ratify — RATIFIED option A (Opus 2026-11-27): explicit `into_error()`, no `From`; 36-2 calls it explicitly: `From<ConnectBlock> for K8xError` is shipped as `ConnectBlock::into_error()`; a second `From` impl for `K8xError` breaks `?` inference at `crates/k8x-kube/src/mutation.rs:817` (file outside 36-1). Alternative: a one-line `Ok::<_, K8xError>(..)` annotation at mutation.rs:817 restores the frozen `From` (needs authorization to touch that file). Decide before 36-2 codes against it.
- [x] Fable `security-reviewer` verdict: APPROVED_WITH_CONDITIONS (security-review-36-1.md; S1-S4 fixed in 36-1b, conditions bind 36-2).

## 36-2 IPC + app wiring (Zone B — Sonnet, Opus reviews; after 36-1)

Allowed files (exact):
- `crates/k8x-app/src/kubeconfig_sources.rs` (new) — a **thin wrapper** (design §7, M3): the six commands (`kubeconfig_sources_get`, `kubeconfig_source_add`, `kubeconfig_source_remove`, `kubeconfig_source_trust`, `kubeconfig_source_untrust`, `kubeconfig_source_program_detail` (OQ-13: calls `program_detail` only, never logged, no settings write, no event); the paste command is added in 36-4), reading settings and the trust store, calling the Zone A functions in the documented order (trust: `trust_candidate` before `trust_kubeconfig_file`; untrust takes `trust_key` and returns `removed`; remove untrusts `trust_keys_for(kind, path)`: round-2 wiring lints, design §7), `spawn_blocking` for blocking calls, wildcard-free enum `match`, the compile-time `const _: () = assert!(k8x_config::kubeconfig_sources::MAX_EXTRA_SOURCES == k8x_kube::kubeconfig::sources::MAX_EXTRA_SOURCES);` (the only crate that sees both), one shared `ReloadGate`. **No `std::fs`, no path analysis, no hashing, no logging macro** (lint tests `cs36_k8x_app_wrapper_is_thin_*`, `cs36_no_logging_*`). Add/refusal errors come from `add_error_for`/`plan_add_source` (static text; the old "names the path" wording is dropped)
- `crates/k8x-app/src/lib.rs` (`mod` + `invoke_handler` registration) and `crates/k8x-app/src/commands.rs` (`cluster_list_contexts`, `cluster_connect`: read settings + trust → `load_merged_with` → list / `connectable(name)` → `connect_with_kubeconfig`; **`cluster_connect(None)` uses `connectable(None)`**; `resolve_cluster`/window-binding order untouched)
- `crates/k8x-app/src/terminal.rs` and `crates/k8x-term/src/kubeconfig_load.rs` (extra files from `terminal_extra_files()` only, never `readable_extra_files` (lint); merged variant of `load_user_kubeconfig`; overlay from `connectable(name)`; `OpenSpec.user_kubeconfig` = `terminal_kubeconfig_value(..).value`; the dropped count reaches the view)
- `crates/k8x-term/tests/kubeconfig_merged.rs` (new, implementer-written; pure parts only — `k8x-app` has no test target)
- `crates/k8x-core/tests/window_f1_guard.rs` — **I-4 only**
- `ui/src/lib/bindings.ts` — only via `just gen-types`
- If `k8x-app/build.rs` / `permissions/*` / capabilities need an entry for the new commands: STOP and escalate to Opus (Zone A, DECISIONS #41)
- READ-ONLY: every test under 36-1, `kubeconfig_sources_ipc_guard.rs`, `window_lifecycle_guard.rs`, `window_open_guard.rs`, `layout_guard.rs`

Done: `window_f1_guard`, `kubeconfig_sources_ipc_guard` and `cs36_agent_crates_*` green; `kubeconfig_sources_get` re-reads files on every call (no cache) through the reload gate; adding a source whose report is not `Ok` is rejected with the static `add_error_for` text; a window that is already connected keeps its client when a source disappears; `just check`; Opus review.

## 36-3 UI: Settings > Kubeconfig sources, trust block, picker label, empty state (Zone C — Sonnet; after 36-2 bindings)

Allowed files (exact):
- `ui/src/lib/kubeconfig/sources.ts` — replace the stub bodies (round 2 adds `programLine`, `programWarning`, `revokeKey`, `revokeAnnouncement`; C1 re-check adds `trustEnabled` and the `conflictingAuth` copy), keep exported names/signatures (the lint failure of the stubs, unused `_x` parameters, disappears with the bodies)
- `ui/src/lib/api.ts` — wrappers `getKubeconfigSources`, `addKubeconfigSource`, `removeKubeconfigSource`, `trustKubeconfigSource`, `untrustKubeconfigSource`, `kubeconfigSourceProgramDetail` (OQ-13) (+ the demo/mock backend branch used by the other wrappers)
- `ui/src/components/settings/KubeconfigSources.tsx` (new) and `ui/src/components/settings/SettingsPanel.tsx` (CS-52 IA: new optional props `kubeconfig?: KubeconfigSourcesProps` and `initialSection?: SectionId`; render `<div data-section="kubeconfig" hidden={hiddenSections.has("kubeconfig")}>` after the `clusters` block, only when `kubeconfig` is given, and add it to the `renderedSections` filter; `initialSection` calls the existing `selectSection` once on mount and focuses the path field; keep the CS-52 modal size; no other change to the panel)
- `ui/src/lib/settings/settingsIndex.ts` (CS-52 file, added by the CS-52 overlap ruling): `SectionId` += `"kubeconfig"`, `SETTINGS_SECTIONS` += `{ id: "kubeconfig", label: "Kubeconfig sources" }` after `clusters`, `SETTINGS_INDEX` += one row `{ id: "kubeconfig", section: "kubeconfig", label: "Kubeconfig sources", hint: "add kubeconfig file folder trust", keys: [] }`
- `ui/src/components/shell/EmptyMain.tsx` (optional `onAddKubeconfig` prop and the "Add kubeconfig" CTA, ui-ux §5; existing heading/button/`data-testid`s unchanged)
- `ui/src/components/ContextPicker.tsx` (option label via `contextOptionLabel` + `contextOptionSuffix`; disabled for `needsTrust`/`unavailable`; the CS-05 text for base contexts is unchanged)
- `ui/src/App.tsx` — load sources with the contexts, refresh on window `focus` (never start a reload while one is pending) and after each command, first-run empty state (pass `onAddKubeconfig` to `EmptyMain` when `isFirstRun`; open the overlay with `initialSection="kubeconfig"`), the `kubeconfig` prop of `SettingsPanel`, shadowed/unavailable banners; keep every existing `data-testid`
- `ui/src/components/settings/KubeconfigSources.test.tsx`, `ui/src/components/ContextPicker.sources.test.tsx` (new, implementer-written component tests from the `ui-ux.md` states, including the trust block states of §2.4)
- **Planned Integrity-ack (CS-52 overlap, Opus ruling):** `ui/src/lib/settings/settingsIndex.test.ts:14-22` (section ids list) and `:23-31` (section labels list) gain `"kubeconfig"` / `"Kubeconfig sources"` as the last entry. Own commit `test(cs-36): integrity-ack settingsIndex sections [integrity-ack]`, additions only. No other CS-52 test changes: `SettingsPanel.ia.test.tsx:35,42` list nav buttons without the prop (section absent), and `App.emptyState.test.tsx:56-58` keeps its heading and "Reload contexts" button. No ack is planned for `ui/src/lib/kubeconfig/sources.test.ts`: it tests pure helpers/copy only and does not depend on nav or modal layout (verify when 36-3 starts; if a case conflicts, list it as an ack, do not edit it).
- READ-ONLY: `ui/src/lib/kubeconfig/sources.test.ts`, `ContextPicker.test.tsx`, every `SettingsPanel.*.test.tsx`, `settingsApp.test.tsx`, `settingsSafety.test.tsx`, every `App.*.test.tsx` (incl. `App.emptyState.test.tsx`), `ui/src/lib/settings/settingsIndex.test.ts` (except the ack above), `ui/src/components/settings/ClustersSection.tsx`, `ui/src/lib/commands/registry.*` (no palette commands, OQ-1)

Done: `sources.test.ts` green; every `ui-ux.md` state has a test (loading, first-run, ok, partial, unavailable, shadowed, add error, read-only settings, **needs trust, trust confirmation with Cancel focus, trusted/revoke (Revoke sends `revokeKey`, "Nothing to revoke" on `removed: false`), program lines + interpreter warning, Show program details (plain text, truncated note, "No programs.", dropped on reload/digest change) and Trust disabled until loaded (`trustEnabled`), refused contexts without a Trust button (incl. the env refusal), not-in-terminal chip, terminal drop note**); keyboard-only pass and live-region announcements per `ui-ux.md`; both themes; `just ui-check`; Sonnet review against `docs/agent/ui-quality-checklist.md`.

## 36-4 Paste import (Zone A — Opus writes, Fable reviews; after 36-2; **BLOCKED on I-1, the #29 amendment**)

Allowed files (exact):
- `crates/k8x-kube/src/kubeconfig/sources.rs` — add `paste_dir`, `validate_paste_name`, `PastedKubeconfig`, `create_pasted_kubeconfig`, `PASTE_NAME_MAX_CHARS` (design §5)
- `crates/k8x-app/src/kubeconfig_sources.rs` — add `kubeconfig_source_create_from_paste` (**takes `file_name` and `text`, no path**; thin wrapper over `create_pasted_kubeconfig` then `plan_add_source`; the text is never logged)
- `ui/src/lib/bindings.ts` — only via `just gen-types`
- `crates/k8x-core/tests/window_f1_guard.rs` — covered by I-4
- The paste field UI belongs to 36-3: before 36-4 merges it shows a disabled button with the reason "Paste import arrives in the next update" (no hidden feature flag); 36-4 itself ships Rust only
- READ-ONLY: `crates/k8x-kube/tests/sources_paste.rs`, `sources_merge.rs`

Done: all `cs36p_*` green (unix-only ones on Linux CI); Fable verdict incl. the Windows ACL decision (inherited per-user LocalAppData ACL, #35 model) and a code review of the half-written-file removal; `just check`.

## Replaced and changed tests (all added by this change after 6c35982; nothing that existed at 6c35982 was edited)

| Test | Change | Finding |
|---|---|---|
| `cs36_cluster_reference_resolves_over_the_merged_set_first_definition_wins` | **removed**, replaced by `cs36_cluster_reference_that_resolves_to_another_file_is_refused` (+ user clash, not-defined-in-file, extra-never-supplies-base) | H2 |
| `cs36_current_context_is_the_first_non_empty_one` | **removed**, replaced by `cs36_current_context_comes_from_base_files_only` (+ base-names-extra-context) | M6 |
| `cs36_relative_file_references_resolve_against_the_files_directory` | now creates the referenced files (containment canonicalizes) and reads through `connectable` | M1 |
| `cs36_overlay_for_an_extra_source_context_*` | reads through `connectable` (the whole-merge `kubeconfig()` accessor was removed from the contract) | H2 |
| `cs36_extra_source_count_is_capped`, `cs36_folder_*` | unique cluster/user names per file so they do not silently depend on H2 | H2 |
| `cs36_folder_with_a_fifo_*` | now FAILS (assert) when `mkfifo` is missing instead of returning early | L5 |
| `cs36p_*` | rewritten for the fixed app-owned folder + file name; `cs36p_target_must_be_absolute_and_its_folder_must_exist` and the arbitrary-target tests are gone | M4 |
| `cs36cfg_validate_rejects_*` | extended (case-insensitive, `.azure`, `.docker`, `.password-store`; Windows trailing dot/space, streams, verbatim prefix) | M2 |
| `sources.test.ts` | `FileReport` literals use a `file()` helper (new required fields); the two `sourceLabels` lookups are lazy so a stub throw is per-test red instead of a collection error; new status/trust/terminal/paste-name suites | H1, M5, L3 |
| `kubeconfig_sources_guard.rs` | trust identifiers added to `FORBIDDEN_IN_AGENT_CRATES` | H1 |
| `sources_merge.rs` `exec_user` fixture (round 2) | env NAME `PLUGIN_ENV` -> `AWS_PROFILE` (value still `ENVMARKER`): under C1 `PLUGIN_ENV` would make every round-1 exec test `ProgramEnvNotAllowed`; the round-1 tests keep testing trust/paths/leaks. Fixture change, not a weakening | N1 |
| `cs36_absolute_program_path_is_held_to_the_source_path_rules` (C1 re-check) | one Windows row added (`//server/share/aws.exe`); nothing removed | F4 |
| `kubeconfig_trust.rs` (round 2) | `untrust_kubeconfig_file` now returns `Result<bool, _>`; new `cs36trust_untrust_removes_the_exact_canonical_key_and_reports_it`; no existing assertion changed | N4 |
| `sources_merge.rs` `cs36_exec_env_allowed_is_an_allow_list` (C1 re-check) | **interface change, Opus G1 2026-11-26**: the third parameter `proxy_flag: bool` became `proxy_url: Option<&str>` (F5: a proxy value must equal the shown proxy). The 48 existing rows were rewritten mechanically (`true` -> `Some(P)`, `false` -> `None`, `P = "http://10.0.0.9:3128"`); every expected verdict is unchanged; new rows for F1-F3/F5 appended | F1-F5 |
| `sources.test.ts` (round 2) | `file()` helper gets the new required fields `programs: []`, `trustKey: null`; new suites for `programLine`/`programWarning`, `revokeKey`/`revokeAnnouncement`, the env refusal copy; the strict `trustBlock` `toEqual` is unchanged (`TrustBlock` has no new field) | N1, N2, N4 |

## Red status (run by the planner on 2026-11-24, re-run for round 2 and for the C1 re-check on 2026-11-26, Windows, `cargo nextest run -j 2 -p <crate> --test <file>`; `-j 2` = `CARGO_BUILD_JOBS=2`)

Counts are `#[test]` functions; `cfg`-gated tests only compile on their platform (11 in total: 7 in `sources_merge.rs`, 2 in `sources_paste.rs`, 2 in `kubeconfig_trust.rs`, all unix).

| Test file | Tests | Red because (verified) | Notes |
|---|---|---|---|
| `crates/k8x-kube/tests/sources_merge.rs` (`cs36_`) | 83 (C1 re-check: +11: `cs36_bare_program_name_with_a_colon_*`, `cs36_exec_and_auth_provider_*`, `cs36_gcp_cmd_drop_env_*`, `cs36_exec_env_refused_after_an_allowed_entry_*`, `cs36_exec_env_entry_without_a_value_*`, `cs36_exec_env_proxy_value_must_equal_*`, `cs36_program_detail_*` (5); round 2: +12: `cs36_exec_env_that_steers_*`, `cs36_exec_env_on_the_allow_list_*`, `cs36_exec_env_proxy_names_*`, `cs36_exec_env_allowed_is_an_allow_list`, `cs36_absolute_program_path_*`, `cs36_program_path_refusal_wins_*`, `cs36_program_indicators_*`, `cs36_is_shell_or_interpreter_*`, `cs36_trust_key_*`, `cs36_unreferenced_exec_user_*`, `cs36_unreferenced_user_with_a_refused_env_*`, `cs36_unreferenced_flagged_cluster_*`) | does not compile (re-verified round 2 and C1 re-check: still exactly 2 errors, E0432 + E0609): E0432 `k8x_kube::kubeconfig::sources` missing, E0609 `ContextInfo.source` missing. **Only missing-item errors are visible**: rustc stops before type-checking the bodies, so type errors in the test code itself surface when 36-1 lands and are then reported by the implementer (not editable by them: escalate) | unix-only: file symlink, folder symlink, symlink into denied dir, hard link, same-file identity, FIFO (now asserts), symlink out of the folder (7). Deferred: Windows junction/reparse tests, real handle-swap race, half-written-file |
| `crates/k8x-kube/tests/sources_paste.rs` (`cs36p_`) | 10 | does not compile: E0432 (`paste_dir`, `validate_paste_name`, `create_pasted_kubeconfig`, `PASTE_NAME_MAX_CHARS`) | unix-only: 0700/0600 modes, symlink chain (2). Not tested: Windows ACL, half-written file removal (no fault-injection seam) |
| `crates/k8x-config/tests/kubeconfig_sources.rs` (`cs36cfg_`) | 15 | does not compile: E0432 (`kubeconfig_sources` module), E0599 (`SettingsStore::{kubeconfig_sources, set_kubeconfig_sources}`) — 18 errors, all missing items | `cs36cfg_generic_patch_cannot_carry_the_sources` would pass alone (already rejected today): a guard |
| `crates/k8x-config/tests/kubeconfig_trust.rs` (`cs36trust_`) | 10 (round 2: +`cs36trust_untrust_removes_the_exact_canonical_key_and_reports_it`) | does not compile: E0432 (`kubeconfig_trust` module), E0599 (`SettingsStore::{kubeconfig_trust, trust_kubeconfig_file, untrust_kubeconfig_file}`) — 27 errors (round 2), all missing items | unix-only: mode 0600, untrusted directory (2) |
| `crates/k8x-core/tests/kubeconfig_sources_ipc_guard.rs` (`cs36_`) | 14 | **compiles; 11 FAIL on assertions, 3 PASS** (C1 re-check measured). C1 re-check adds: `kubeconfig_source_program_detail` to `COMMANDS_36_2` (covered by OWNER_ONLY + no-selector), FAIL `cs36_program_detail_command_calls_program_detail` (wrapper missing). Round 2 measured 13 / 10 FAIL / 3 PASS. Round 2 adds: FAIL `cs36_terminal_wiring_uses_terminal_extra_files` (no `terminal_extra_files(` in `terminal.rs`/`k8x-term`), `cs36_connect_wiring_uses_connectable_not_connect_with` (`cluster_connect` has no `connectable(`), `cs36_trust_command_checks_trust_candidate_first`, `cs36_untrust_command_takes_the_trust_key`, `cs36_remove_command_drops_trust_keys` (wrapper file missing); PASS guard `cs36_terminal_wiring_never_names_readable_extra_files` (must stay green). Round 1: FAIL `cs36_owner_only_lists_every_source_management_command` (the six names are absent from `OWNER_ONLY`, I-4), `cs36_wrapper_declares_the_commands_*`, `cs36_paste_command_exists_*`, `cs36_k8x_app_wrapper_is_thin_*` (`k8x-app/src/kubeconfig_sources.rs` missing), `cs36_no_logging_in_source_code_*` (the four source files missing). PASS (guards, must stay green): `cs36_agent_crates_use_for_agent_*`, `cs36_only_the_config_crate_names_the_trust_file` | |
| `crates/k8x-core/tests/kubeconfig_sources_guard.rs` (`cs36_`) | 2 | **green today by design, verified** (2 passed; C1 re-check adds `program_detail`, `ProgramDetail` to the forbidden identifiers) | must stay green through every slice |
| `ui/src/lib/kubeconfig/sources.test.ts` | 46 | **runs; 43 FAIL "CS-36 36-3: not implemented", 3 PASS** (C1 re-check measured; +5: `conflictingAuth` copy 1, `trustEnabled` 3, detail copy constants 1 (passes: real constants); round 2 measured 41 / 39 / 2; +7: program indicators 3, revoke 3, env refusal copy 1) (the real constants: `caps mirror the Rust contract`, `pasteNameCheck > caps and reason are pinned`) | `just ui-check`: `tsc` passes; `eslint` reports 34 `no-unused-vars` errors (C1 re-check; round 2: 32; round 1: 27) on the stub parameters (the committed stub already had this by construction; it disappears when 36-3 replaces the bodies; no `eslint-disable` was added) |

Formatting: `cargo fmt -p k8x-kube -p k8x-config -p k8x-core` was run; only the planner's own test files changed. `mockup.html`'s script was reviewed by hand (the sandbox did not approve a `node` syntax check) — the 36-3 implementer opens it once in a browser.

## Open questions

Decided (spec owner, fix round 1):
- **OQ-3** cross-file references: **refuse** (design §3.1 item 5). **OQ-5** paste target: **app-owned folder + file name** (design §5). **OQ-7** load cost: **superseded by M5** (256 files, 16 MiB, 10 000 entries, 5 s). **OQ-10** `{err}` leaks: **fixed in 36-1** with static reasons (L1). **OQ-11** `current`: **base files only** (M6). **OQ-6** `source` toward agents: `ContextInfo::for_agent` + lint (L2). **OQ-8** existing tests: Opus integrity-ack items I-3/I-4, not slice edits.

Decided (Opus G1 2026-11-26, on the Fable C1 re-check):
- **OQ-13** full program path: `FileReport` stays no-leak (basename + indicators); the owner sees the full path and arguments on demand through the owner-only `kubeconfig_source_program_detail` / `program_detail` (digest-bound, capped, control/bidi characters stripped, plain text, never logged, absent from MCP/ACP, agent-forbidden identifiers); Trust is enabled only after the detail was shown (design §3.7, ui-ux §2.4).
- **OQ-14** env rule: keep the inner denials and the path-valued-value rule, plus the C1 re-check substring (`PAGER`, `EDITOR`, `BROWSER`, `PROXY`, `ENDPOINT`, `_COMMAND`, `_PROCESS`, `EXECUTABLE`) and suffix (`_URL`, `_URI`, `_HOST`, `_FILE`, `_DIR`, `_PATH`, `_CONFIG`, `_CREDENTIALS`, `_BUNDLE`, `_HOME`) denials, the `://` value rule and the ASCII charset (F1-F3). `AWS_CONFIG_FILE` stays refused.
- **OQ-15** keep `env` in `is_shell_or_interpreter`.
- **OQ-16** reuse the "program next to it" copy for lexically refused absolute paths in v1.

Still open, each with a recommended answer:
- **OQ-1 (palette / registry).** (a, recommended) v1 has NO palette command: the entry points are Settings > Kubeconfig sources and the first-run empty state. (b) add `workbench.addKubeconfig` (`agentAllowed:false`, registered last) — shifts the frozen position pins; do it in a follow-up if wanted.
- **OQ-2 (native dialog — MAINTAINER, new dependency).** (a, recommended) v1 = typed/pasted path field + drag-and-drop if Tauri 2 core gives absolute paths without a plugin (36-3 verifies); paste needs no dialog any more. File a separate request for `tauri-plugin-dialog` (Zone A). (b) block 36-2/36-3 on it. (c) accept the plugin now.
- **OQ-4 ("Test connection" button).** (a, recommended) none in v1: selecting the context is the test; add-time validation is parse + list only. (b) a probe command (new Zone B surface + network egress review).
- **OQ-9 (legacy `list_contexts()` and the CLI).** (a, recommended) unchanged: extra sources are a desktop-app feature. (b) the CLI reads the same setting (then `k8x-cli` joins 36-2).
- **OQ-12 (new, YAML budget numbers).** The proposed budget (design §3.2: 16 documents, 64 anchors, 64 aliases, 100 000 nodes, 400 000 events, depth 32) is the planner's proposal. (a, recommended) accept as the starting values; Fable may tighten. (b) set anchors/aliases to 0 like manifests (breaks the rare kubeconfig that uses YAML anchors).
