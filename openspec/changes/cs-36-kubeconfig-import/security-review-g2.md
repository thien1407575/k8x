# CS-36 G2 — whole-change Zone A security review (Fable)

Reviewer: Fable `security-reviewer` (read-only; transcribed by Opus 2026-11-28, DECISIONS #41, #46)
Scope: `git diff aff06371..30ad206b` (whole change, including the G2 pre-fixes 1b45db48, d0e9921e, 1381d068, ec314c68, 30ad206b). Zone guard vs aff06371: 61 files, 11 Zone A, 19 Zone B. Ran on Windows: `sources_g2_fixes` + `sources_paste` 12/12; `safe_cluster_merged_sources_pin`, `window_f1_guard`, `kubeconfig_sources_ipc_guard`, `kubeconfig_sources_guard`, `window_lifecycle_guard` 51/51; `safe_cluster_guard` 4/4. Not run: unix tests, test-integrity, full nextest, `cargo deny`.
This review also stands as the Opus/Fable review record for slices 36-2 and 36-3 (no separate `security-review-36-2*` / `-36-3*` file).

Result: no HIGH or MED. 6 LOW, 3 NIT.

## Verified

- `MergedKubeconfig::kube_cluster_for` picks the same first-wins context as `connectable`; a context missing from the merged view is `Err` -> `forget_connected`, so the safe-cluster guard refuses (fail closed).
- R1 (36-4): unix base with `mode & 0o022 != 0` refused with `PASTE_NO_BASE` before parse or any folder creation; ownership covered by the uid match in `ensure_paste_folder`.
- `RESERVED_DEVICE_NAMES` has `COM0`, `LPT0` (24 names).
- Agent reachability: all seven source commands are `OWNER_ONLY` and `NOT_GUARDED`; no MCP / ACP / agent crate references sources.
- No logging of secrets; error strings static. No `unwrap` / `expect` / `panic!` / `unsafe` in production lines.
- `sha2` is a new direct dependency of an existing `Cargo.lock` crate; no new crate. No Tauri capability, config or CSP change.

## Findings

| Id | Sev | Where | Issue | Disposition |
|---|---|---|---|---|
| G1 | LOW | `safe_cluster.rs` / `commands.rs` connect | A second fresh load can record a different cluster name than the live connection used (notably on the reuse path). | Follow-up: take the cluster name from the merged view used by the connect; do not overwrite on reuse. |
| G2 | LOW | `forget_connected` | Keyed by context: a transient load error in window B breaks window A's guarded writes. | Same follow-up as G1. |
| G3 | LOW | `run_change` | A failed merged load aborts strengthening changes too. | Follow-up: let strengthening changes proceed. |
| G4 | NIT | `safe_cluster_list` | Silent partial list on load failure. | Backlog: partial flag. |
| G5 | LOW | `tests/sources_paste.rs` | Test dirs depend on the runner umask (36-4 R5). | Fixed 8c4aa235 (0700 on unix, integrity-ack). |
| G6 | LOW | `tasks.md` | No 36-2 / 36-3 review record; 36-2 still `[ ]`. | Fixed in `tasks.md` before merge (this file is the record). |
| G7 | LOW | `run_blocking` callers | Write lock held in the blocking closure past the 8 s caller timeout. | Backlog. |
| G8 | NIT | `require_configured`; remove | Ungated load; trust entries orphaned when removing an unreadable source. | Backlog. |
| G9 | NIT | `tasks.md` G2 pre-fixes | Out-of-list line omits `lib.rs`, `safe_cluster_guard.rs`. | Fixed in `tasks.md`. |

## Rulings

1. `Err` -> `forget_connected` is correct.
2. G1, G2 are backlog, not merge blockers.
3. `run_change` abort is correct for weakening changes.
4. Umask is not a security issue (ubuntu runners use 022); G5 recommended.
5. Out-of-list files accepted with the `integrity-ack` label.
6. R1 closes the 36-4 condition.
7. `COM0` / `LPT0` correct.
8. `sha2` ruling stands; skipping the needle edit is acceptable.

## Merge conditions

- Linux CI green on `cs36g2_*` base-mode tests, `cs36p_folders_are_created_0700_and_the_file_0600`, `cs36p_a_symlink_at_the_target_or_in_the_folder_chain_is_refused_not_followed`, `cs36_s1_*`, `cs36_s2_*`, `cs36_n1_*`, `cs36_n4_*`, `cs36_p1_*`, `cs36_p2_*`, in-module `n6_*`, `p1_*`, `p2_*`.
- `BASE_REF=aff06371 just guard` green; `integrity-ack` label.
- G6 resolved; G5 applied.
- cargo-deny fails only on RUSTSEC-2026-0600 (pre-existing, tracked separately).

## After merge

- G1 + G2 in one follow-up; G3, G4, G7, G8 backlog.
- Carried: paste UI (when enabled) shows the folder location, refreshes after any error, never echoes pasted text (36-4 R2); C5 Windows junction test; `ContextInfo::for_agent` stays the only agent-facing shape; never serialise or log what `connectable` returns; CS-H2 backlog (P5 + Q3, P6 + N7, Q2); 36-3 P4 / Q4; RUSTSEC-2026-0600.

VERDICT: APPROVED_WITH_CONDITIONS
Reviewed-Commit: 30ad206b
