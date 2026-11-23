# CS-36 — Tasks (G1 spec pass, planner draft)

Order: **36-1 → 36-2 → 36-3**, and **36-4 after 36-2** (36-3 may start against `sources.ts` stubs once 36-1's bindings exist). Acceptance tests are READ-ONLY for implementers; escalate after 2 CI failures. Contracts: `design.md` (section numbers are cited by the tests). UI: `ui-ux.md` + `mockup.html`.

Lanes (DECISIONS #46, `queue.sh`): 36-1 and 36-4 = Rust lane (Zone A: Opus writes, Fable reviews, #41); 36-2 = Rust lane (Zone B: Sonnet, Opus reviews); 36-3 = UI lane (Zone C: Sonnet, Sonnet review). Files are disjoint between lanes except `ui/src/lib/bindings.ts` (generated: regenerate only via `just gen-types`, rebase on conflict, never hand-edit).

## Gates

- [ ] G1 spec gate (#46): Opus answers "Open questions (planner)" below and writes `design-review.md` (only Opus writes it). No implementation before that.
- [ ] G2 per #46 after the last slice.

## 36-1 Settings key + merged loader + source per context (Zone A — Opus writes, Fable reviews)

Allowed files (exact):
- `crates/k8x-kube/src/kubeconfig/sources.rs` (new) — `design.md` §3 frozen names; capped reader re-applying the relative-path remap (§3.3); manual `Debug`; static error reasons only
- `crates/k8x-kube/src/kubeconfig/mod.rs` — `pub mod sources;`, `ContextInfo.source: Option<String>` (serde default + skip-if-none + `#[specta(optional)]`), `context_infos` keeps `None`, module doc. Do NOT change existing function signatures (`list_contexts`, `list_contexts_from`, `context_infos`)
- `crates/k8x-kube/src/client.rs` — add `ClusterConnection::connect_with_kubeconfig(kc, context, opts, on_phase)`; `connect`/`connect_with` unchanged
- `crates/k8x-config/src/kubeconfig_sources.rs` (new), `crates/k8x-config/src/lib.rs` (`pub mod kubeconfig_sources;`), `crates/k8x-config/src/settings.rs` (the two `SettingsStore` methods, `known` list entry in the duplicate-key check and the unknown-key pass, module doc). Do NOT add a `SettingKey` variant, do NOT touch `Settings`/`SettingsPatch`
- `crates/k8x-core/tests/wire.rs` — **Opus ruling only (OQ-8):** add `source: None` to the one `ContextInfo` literal (line 36); nothing else
- `ui/src/lib/bindings.ts` — only via `just gen-types` (diff must be exactly the optional `source` on `ContextInfo`)
- `openspec/changes/cs-36-kubeconfig-import/**` (ticks, review notes)
- READ-ONLY: `crates/k8x-kube/tests/sources_merge.rs`, `crates/k8x-config/tests/kubeconfig_sources.rs`, `crates/k8x-core/tests/kubeconfig_sources_guard.rs`, `crates/k8x-kube/tests/contexts.rs`, `overlay.rs`, `crates/k8x-config/tests/settings.rs`, every other test

Done: all `cs36_*` and `cs36cfg_*` tests green on Linux/macOS/Windows CI (the unix-only ones on Linux CI); the `cs36_` guard still green; existing suites unchanged; `just check`; `cargo fmt` applied to the planner's Rust test files (formatting only — the planner could not run rustfmt); Fable `security-reviewer` verdict; the pre-existing `{err}` formatting in `mod.rs::map_error` and `client.rs::map_read_error` is either fixed (static reasons) or recorded as a follow-up by Fable (OQ-10).

## 36-2 IPC + app wiring (Zone B — Sonnet, Opus reviews; after 36-1)

Allowed files (exact):
- `crates/k8x-app/src/kubeconfig_sources.rs` (new) — the commands of `design.md` §7 (`kubeconfig_sources_get`, `kubeconfig_source_add`, `kubeconfig_source_remove`; `kubeconfig_source_create_from_paste` is added in 36-4), the entry↔`ExtraSource` conversion with the compile-time cap assert and wildcard-free enum `match` (§2), `spawn_blocking` for all file I/O, no logging of paths at `info` or above
- `crates/k8x-app/src/lib.rs` (`mod` + `invoke_handler` registration) and `crates/k8x-app/src/commands.rs` (`cluster_list_contexts`, `cluster_connect`: read settings → `load_merged` → `connect_with_kubeconfig`; `resolve_cluster`/window-binding order untouched)
- `crates/k8x-app/src/terminal.rs` and `crates/k8x-term/src/kubeconfig_load.rs` (merged variant of `load_user_kubeconfig`; `OpenSpec.user_kubeconfig` = `terminal_kubeconfig_list(...)`)
- `crates/k8x-term/tests/kubeconfig_merged.rs` (new, implementer-written; pure parts only — `k8x-app` has no test target)
- `crates/k8x-core/tests/window_f1_guard.rs` — **Opus ruling only (OQ-8):** add the new command names to `OWNER_ONLY`
- `ui/src/lib/bindings.ts` — only via `just gen-types`
- If `k8x-app/build.rs` / `permissions/*` / capabilities need an entry for the new commands: STOP and escalate to Opus (Zone A, DECISIONS #41)
- READ-ONLY: every test listed under 36-1, `window_lifecycle_guard.rs`, `window_open_guard.rs`, `layout_guard.rs`

Done: `window_f1_guard` and `cs36_agent_crates_*` green; `kubeconfig_sources_get` re-reads files on every call (no cache); adding a source that is `Missing`/`Invalid` is rejected with an actionable `IpcValidation` that names the path, never content; a window that is already connected keeps its client when a source disappears; `just check`; Opus review.

## 36-3 UI: Settings > Kubeconfig sources, picker label, empty state (Zone C — Sonnet; after 36-2 bindings)

Allowed files (exact):
- `ui/src/lib/kubeconfig/sources.ts` — replace the stub bodies, keep exported names/signatures
- `ui/src/lib/api.ts` — wrappers `getKubeconfigSources`, `addKubeconfigSource`, `removeKubeconfigSource` (+ the demo/mock backend branch used by the other wrappers)
- `ui/src/components/settings/KubeconfigSources.tsx` (new) and `ui/src/components/settings/SettingsPanel.tsx` (mount the section; no other change to the panel)
- `ui/src/components/ContextPicker.tsx` (option label via `contextOptionLabel`; the CS-05 text for base contexts is unchanged)
- `ui/src/App.tsx` — load sources with the contexts, refresh on window `focus` and after each command, first-run empty state, shadowed/unavailable banners; keep every existing `data-testid`
- `ui/src/components/settings/KubeconfigSources.test.tsx`, `ui/src/components/ContextPicker.sources.test.tsx` (new, implementer-written component tests from the `ui-ux.md` states; they may NOT edit the READ-ONLY files below)
- READ-ONLY: `ui/src/lib/kubeconfig/sources.test.ts`, `ContextPicker.test.tsx`, every `SettingsPanel.*.test.tsx`, `settingsApp.test.tsx`, `settingsSafety.test.tsx`, every `App.*.test.tsx`, `ui/src/lib/commands/registry.*` (no palette commands, OQ-1)

Done: `sources.test.ts` green; every `ui-ux.md` state has a test (loading, first-run, ok, partial, unavailable, shadowed, add error, read-only settings); keyboard-only pass and live-region announcements per `ui-ux.md`; both themes; `just ui-check`; Sonnet review against `docs/agent/ui-quality-checklist.md`.

## 36-4 Paste import (Zone A — Opus writes, Fable reviews; after 36-2)

Allowed files (exact):
- `crates/k8x-kube/src/kubeconfig/sources.rs` — add `create_pasted_kubeconfig` (design §5)
- `crates/k8x-app/src/kubeconfig_sources.rs` — add `kubeconfig_source_create_from_paste` (profile-dir rule from OQ-5; the text is never logged)
- `ui/src/lib/bindings.ts` — only via `just gen-types`
- `crates/k8x-core/tests/window_f1_guard.rs` — Opus ruling only: add the command name to `OWNER_ONLY`
- The paste field UI belongs to 36-3: before 36-4 merges it shows a disabled button with the reason "Paste import arrives in the next update" (no hidden feature flag); 36-4 itself ships Rust only
- READ-ONLY: `crates/k8x-kube/tests/sources_paste.rs`, `sources_merge.rs`

Done: all `cs36p_*` green (unix-only ones on Linux CI); Fable verdict incl. the Windows ACL decision (OQ-5); `just check`.

## Red status (nothing below was compiled or run by the planner)

The planner session had no approval to run `cargo`, `rustfmt` or `vitest`. "Red" is therefore **by construction**; the implementer's first action is to run the suites and report any test that is red for the wrong reason.

| Test file | Red because | Notes |
|---|---|---|
| `crates/k8x-kube/tests/sources_merge.rs` (prefix `cs36_`) | does not compile: `k8x_kube::kubeconfig::sources` and `ContextInfo.source` are absent (Zone A: no stub possible) | unix-only: file symlink, folder symlink, FIFO (`mkfifo` missing → returns early) |
| `crates/k8x-kube/tests/sources_paste.rs` (`cs36p_`) | does not compile: `create_pasted_kubeconfig` absent | unix-only: mode 0600, dangling symlink; the Windows ACL has no test (OQ-5) |
| `crates/k8x-config/tests/kubeconfig_sources.rs` (`cs36cfg_`) | does not compile: `k8x_config::kubeconfig_sources` and the `SettingsStore` methods are absent | `cs36cfg_generic_patch_cannot_carry_the_sources` would pass alone (already rejected today): it is a guard |
| `crates/k8x-core/tests/kubeconfig_sources_guard.rs` (`cs36_`) | **green today by design** (the names are absent) | must stay green through every slice; checked by hand with Grep over `k8x-{mcp,acp,agent}/src`: 0 hits |
| `ui/src/lib/kubeconfig/sources.test.ts` | stubs throw `CS-36 36-3: not implemented` | `PATH_CHECK_REASONS` and the caps are real constants, so the caps test passes today |

The compile-red files are separate test targets, so `cargo test -p k8x-kube --test contexts` still builds; a plain `cargo test -p k8x-kube` fails to build until 36-1 lands (expected). rustfmt was not run on the Rust test files: the implementer runs `cargo fmt` on them in 36-1 (formatting only, no semantic edits).

## Open questions (planner) — each with a recommended answer

- **OQ-1 (palette / registry).** (a, recommended) v1 has NO palette command: the entry points are Settings > Kubeconfig sources and the first-run empty state. (b) add `workbench.addKubeconfig` (`agentAllowed:false`, registered last) — shifts the frozen position pins and needs test updates; do it in a follow-up if wanted.
- **OQ-2 (native dialog — MAINTAINER, new dependency).** `Cargo.lock` has no `tauri-plugin-dialog`/`rfd`, but Q1 = a says "Save dialog" and the proposal assumes an OS Open dialog. (a, recommended) v1 = typed/pasted path field (`checkSourcePath`) + drag-and-drop if Tauri 2 core gives absolute paths without a plugin (36-3 verifies); the paste target is a typed path. File a separate maintainer request for `tauri-plugin-dialog` (Zone A: `Cargo.toml`, capabilities, `deny.toml` check); no contract here changes when it lands. (b) block 36-2/36-3 on the dependency. (c) accept the plugin now (needs the maintainer).
- **OQ-3 (cross-file name collisions, T8/R6).** (a, recommended) v1 = kubectl parity, silent, documented; only duplicate CONTEXT names are warned. (b) also warn when a context's `cluster`/`user` reference resolves into a different file (needs a per-reference source in `ContextInfo`; follow-up CS-36b).
- **OQ-4 (Q4 "Test connection" button).** A window-less probe conflicts with the window-bound connection model (#34/#43). (a, recommended) v1 has no separate button: selecting the context in the picker is the test; add-time validation is parse + list only. (b) a probe command that builds a client, runs one `/version` call and drops it (new Zone B surface + network egress review).
- **OQ-5 (Windows owner-only ACL for the pasted file, Fable).** (a, recommended) the paste target must be under the user's profile directory (inherited private ACL, same model as #35's `%LOCALAPPDATA%`); no `unsafe`, no `icacls`. (b) refuse paste on Windows in v1. (c) set an explicit DACL (needs `unsafe` or a new dependency — rejected by the rules).
- **OQ-6 (`source` toward agents).** `ContextInfo` is not used by `k8x-mcp`/`k8x-acp`/`k8x-agent` today. (a, recommended) any future agent-facing context list must drop `source` (full local paths); CS-19/20 adds its own DTO. The guard pins the management surface only.
- **OQ-7 (load cost bound).** (a, recommended) add a global cap of 100 files per load across all folders (worst case today 64 × 100 × 1 MiB). (b) keep the per-folder caps only. Needs a design.md edit and one more test if (a).
- **OQ-8 (existing READ-ONLY tests that must change).** `crates/k8x-core/tests/wire.rs:36` (`ContextInfo` literal needs `source: None`) and `crates/k8x-core/tests/window_f1_guard.rs` (`OWNER_ONLY` needs the new commands). (a, recommended) Opus edits both inside 36-1/36-2 as listed. (b) avoid the ripple: keep `ContextInfo` unchanged and return `Vec<ContextSource { context_name, source }>` from the app (UI joins by name; names are unique after first-wins) — rejected here because it splits one fact into two wire types.
- **OQ-9 (legacy `list_contexts()` and the CLI).** (a, recommended) unchanged: extra sources are a desktop-app feature; the CLI keeps `KUBECONFIG` semantics. (b) the CLI reads the same setting (then `k8x-cli` joins 36-2).
- **OQ-10 (existing `{err}` leaks).** `kubeconfig/mod.rs::map_error` and `client.rs::map_read_error` format `KubeconfigError` (`Parse`'s `Display` can embed a snippet of the file). (a, recommended) fix both with static reasons in 36-1 (same zone, small diff) and add a no-echo test. (b) record it for a hardening change.
- **OQ-11 (`current` flag when the base has none).** kubectl-exact: the first non-empty `current-context` across ALL files wins, so an extra file can supply the current context when the base has none. (a, recommended) accept; the UI shows "(current)" as today. (b) `current` only from base files.
