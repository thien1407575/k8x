# CS-36 slice 36-4 — Zone A security review (Fable)

Reviewer: Fable `security-reviewer` (read-only; transcribed by Opus 2026-11-27, DECISIONS #41)
Scope: `git diff 2376b363..c7f09f10` (41664a18, b773dbc4, af2703f8, 9522dbb3, c7f09f10). Method: read design §5 / T9, tasks.md 36-4, DECISIONS #56, 36-1d conditions; traced `file_name` / `text` from IPC to fs, parse, settings and view sinks. Ran on Windows: `sources_paste` 8/8, `window_f1_guard` + `kubeconfig_sources_ipc_guard` 27/27, `safe_cluster_guard` 4/4, zone-guard vs 2376b363. `cfg(unix)` tests reviewed by reading only.

Result: no HIGH or MED. 2 LOW (R1, R2), 4 NIT.

## Verified

- Name rule (`validate_paste_name`): ASCII allow-list `[A-Za-z0-9-_.]`; leading/trailing dot and `..` refused; `.yaml`/`.yml` with non-empty stem; cap 64; device names on the stem before the first dot, case-insensitive; static error, name never echoed.
- `create_pasted_kubeconfig` order: size cap, name, lexical `is_absolute` + `path_ok(target)`, base exists and is a directory, budgeted parse with ≥ 1 context; only then fs writes (pinned by `cs36p_invalid_input_creates_nothing_not_even_the_folder`).
- Folders: non-recursive `DirBuilder` 0700, re-checked with `symlink_metadata`; links / reparse points refused; unix existing folder uid == base uid, masks 0o022 (`k8x`) / 0o077 (`kubeconfigs`). macOS shared parent is created 0700 by `k8x-config`.
- File: `create_new` (O_EXCL, no overwrite, no final-symlink follow), 0600 at open, verbatim bytes, `flush` + `sync_all`.
- Cleanup only after `create_new` succeeded, handle dropped before `remove_file`; a pre-existing file returns `PASTE_EXISTS` first.
- Wrapper: no trust, no `connectable`, no logging, static `IpcError::Invalid`; `write_lock` in `run_blocking` like `kubeconfig_source_add`. Exec / proxy / insecure pasted files stay untrusted.
- Agent reachability: command in `OWNER_ONLY`, no MCP/ACP reference; `PastedKubeconfig` used only for `created.path`, never logged or serialised; `ContextInfo` has no credential.
- Hygiene: no `unsafe` / `unwrap()` / `expect(` / `panic!` / logging in production lines; no manifest or lockfile change; test changes are inventory lines only (41664a18, integrity-ack); `bindings.ts` generated entry only.
- Zone guard: A = `sources.rs`, `safe_cluster_guard.rs`; B = `kubeconfig_sources.rs`, `lib.rs`, `window_f1_guard.rs`.

## Findings

| Id | Sev | Where | Issue | Required fix |
|---|---|---|---|---|
| R1 | LOW | `sources.rs` `create_pasted_kubeconfig` / `ensure_paste_folder` (unix) | Base dir mode/owner not checked; file opened by path after folder checks. With a group/world-writable non-sticky `local_app_data`, another user can swap `k8x` for a symlink between checks and `open`, then later replace the content at the configured source path. Not reachable with normal `~/.local/share` / `~/Library/Application Support`. | On unix refuse a base with `mode & 0o022 != 0` (static `PASTE_NO_BASE`), or record an accepted residual under T9. |
| R2 | LOW | `kubeconfig_sources.rs` `kubeconfig_source_create_from_paste` | After creation, probe / settings failure or timeout leaves an unreferenced credential file; retry with the same name says "already exists"; timeout message generic though the thread may still add the source. Compliant with #56. | No code change. Paste UI must show the folder location and refresh the list after any error. |
| R3 | NIT | `RESERVED_DEVICE_NAMES` | `COM0`, `LPT0` absent. Not exploitable. | Optional: add. |
| R4 | NIT | cleanup branch | Failed `remove_file` (AV handle) is silent; a prefix may remain. | Accept. |
| R5 | NIT | `tests/sources_paste.rs` unix symlink test part 1 | Pre-creates `kubeconfigs` 0755, so refusal happens at the mode check, not `create_new`. | Planner follow-up: create dirs 0700 in the test. |
| R6 | NIT | wrapper size check | 1 MiB cap after Tauri deserialisation; owner webview only (T7, N7). | None. |

## Rulings

1. `lib.rs` registration and `NOT_GUARDED` classification correct: local fs + settings + parse-only probe, no cluster API, same as `kubeconfig_source_add`. Out-of-list files need the integrity-ack and an Opus note at G2.
2. Reorder (checks before create) approved; strictly safer. Keeping the file on later failure follows #56.
3. Half-written-file removal approved; `sync_all` fine.
4. Path / name checks approved; UNC or device `LocalAppData` fails closed.
5. Unix permissions approved with R1; remaining TOCTOU is same-uid. Windows inherited per-user ACL accepted (#35/#56); ancestor junctions same model as settings.
6. `local_data_dir()` approved (not Roaming; no collision with settings/trust files).
7. Probe approved: empty base, empty trust, no `connectable`, 8 s caller deadline; no `ReloadGate`, like add; late write after timeout benign.
8. IPC cap after deserialisation accepted (R6).
9. `PastedKubeconfig: Debug` accepted (path + `ContextInfo`, never logged or serialised).
10. Unix tests should pass by reading; Linux CI still required.

## Conditions for G2 / merge

- Linux CI green on `cs36p_folders_are_created_0700_and_the_file_0600` and `cs36p_a_symlink_at_the_target_or_in_the_folder_chain_is_refused_not_followed`.
- R1: unix base-mode check, or accepted residual under T9 in design.md.
- Opus records the out-of-list files (`crates/k8x-app/src/lib.rs`, `crates/k8x-config/tests/safe_cluster_guard.rs`) at G2; PR carries the `integrity-ack` label.
- Paste UI (when enabled): show folder location (#56), refresh list after any error, never echo pasted text.
- Carried: caller-side timeout releasing `ReloadGate`; C5 Windows junction test; source commands `OWNER_ONLY`; `ContextInfo::for_agent`, no `ContextMeta.file` / `FileReport.path` / `trust_key` to MCP/ACP; never serialise or log what `connectable` returns.
- cargo-deny RUSTSEC-2026-0600 is pre-existing; tracked separately before `just check` can gate merge.

VERDICT: APPROVED_WITH_CONDITIONS
Reviewed-Commit: c7f09f10
