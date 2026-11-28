# CS-36 slice 36-1d — Zone A re-check (Fable)

Reviewer: Fable `security-reviewer` (read-only; transcribed by Opus 2026-11-27, DECISIONS #41)
Scope: `git diff 4bf6fc9c..72ec7da2` (706edcce, 72ec7da2) against security-review-36-1c.md P1-P3, P7 and the carried conditions of security-review-36-1.md / -36-1b.md. Ran `cargo nextest run -p k8x-kube --lib --test sources_merge` on Windows: 142 pass. `cfg(unix)` tests reviewed by reading only (Linux CI required).

Result: P1, P2, P3, P7 closed as specified. No new HIGH / MED / LOW; four NITs, none blocking 36-2.

## Verified (`crates/k8x-kube/src/kubeconfig/sources.rs`)

- P1 (`RefPinner::pinned` :838-860): `budget.expired()` checked first, before the cache lookup; expiry not cached. Read only on a miss, so `budget.files/bytes` count a distinct path once. Every returned copy charged by raw length with `saturating_add`; `total > REFERENCE_MAX_BYTES` returns `None` and leaves `inlined` unchanged (reaching the cap exactly is allowed; no off-by-one or overflow). `u64::try_from(len).unwrap_or(u64::MAX)` fails closed. Cached failure stays `None`. Per load: at most 16 MiB raw (~21.3 MiB base64) inlined plus at most ~21.3 MiB cache, dropped with the `Loader`. Refusal reaches `unpinned` via `failed` for CA, cert and key.
- P2 (`pin_references` :889-966): all four fields use `map(contained_reference)`; a present reference failing containment sets `failed` and lands in `unpinned`, including `tokenFile`. `file_refusal` (:1368-1393) consults `unpinned`, then the structural check, then `refusal`. Only production callers: `describe` (Extra arm) and the two `terminal_safe` loops. `connectable` gates on `meta.unavailable` with the same `find_cluster` / `find_user`.
- No bare path reaches kube-client for an Extra-file CA / cert / key: `path_without_data` / `paths_without_data` refuse any `Some(path)` with no `*-data`, whatever the file system says at resolve time. `tokenFile` remains the only path-only field (T13 residual).
- Base files unaffected: `pin_references` runs only for `SourceOrigin::Extra` (:1473); the new check is guarded by `file.origin == SourceOrigin::Extra`.
- `tokenFile`: no new refusal class; P2 only makes the earlier `reference_ok` decision sticky.
- P3: merge on adjacent `(name, absolute)` after sorting by name then `absolute`; interpreter-first cap unchanged; `runs_programs` untouched.
- P7 / docs: design §4 T13 carries the 36-1d text, P7 residual, P5/P6 backlog; §3 `FileReport.programs` comment updated.
- Hygiene: no `unsafe`, `.unwrap()`, `expect(`, `panic!`, logging or new `pub` items in added production lines; `sources_merge.rs` +111 / -0.

## Findings

| Id | Sev | Where | Issue | Required fix |
|---|---|---|---|---|
| Q1 | NIT (test strength) | `tests/sources_merge.rs` `cs36_p2_a_reference_through_a_symlinked_directory_is_refused` | Static symlink; `refusal` alone refused it before 36-1d, so the test does not discriminate the fix. In-module `p2_a_directory_swapped_back_after_load_stays_refused` (unix, CA only) and `p2_references_failing_containment_are_recorded_at_load` (all four fields) do. | None for merge. Optional: extend the flip test to cert / key / `tokenFile`. Linux CI must run in-module `p2_*`. |
| Q2 | NIT (doc) | design §4 T13 | `tokenFile` residual names only a leaf swap; a parent-component swap after `resolve()` is the same residual. | Reword "leaf or any path component" at the next docs touch. |
| Q3 | NIT (availability, extends P5) | `RefPinner.inlined` | Inline cap is per load, not per file; an early folder file can spend it and later extra sources fail closed with a misleading `FileReferenceNotAllowed`. Base sources unaffected. | Backlog CS-H2 with P5. |
| Q4 | NIT (trust display) | `merge_same_name` | Two different absolute paths with the same basename still merge (`ProgramInfo` carries the basename only, frozen). | 36-3: trust block takes full paths from `program_detail` when `absolute` is true. |

## Rulings

1. P1 closed (≈21 MiB inlined + ≈21 MiB transient cache; saturating, fail-closed accounting).
2. P2 closed. CA / cert / key containment is structural (never a path without data on Extra). `tokenFile` load-time flip closed by `unpinned`; post-load swap remains the accepted T13 residual.
3. P3 closed (bare + absolute same-name programs yield two indicators; test asserts exact counts).
4. P7 closed (text). P4, P5, P6 stay as recorded.
5. No regression to earlier "checked, no finding" items; 36-1c N1-N6 rulings stand.

## Conditions for 36-2

- Linux CI green on `cs36_s1_*`, `cs36_s2_*`, `cs36_n1_*`, `cs36_n4_*`, `cs36_p1_*`, `cs36_p2_*` and in-module `n6_*`, `p1_*`, `p2_*` (including `p2_a_directory_swapped_back_after_load_stays_refused`).
- security-review-36-1.md conditions 2-4, 6, 7, 9 unchanged (caller-side timeout releasing `ReloadGate`; C5 Windows junction test; seven commands `OWNER_ONLY`; `ContextInfo::for_agent`, no `ContextMeta.file` / `FileReport.path` / `trust_key` to MCP/ACP; integrity-ack label).
- 36-2 calls `load_merged_with` + `connectable` fresh on every connect; never serialises or logs what `connectable` returns.
- 36-3: `ProgramDetails.truncated` + "may be more" warning at 16 (P4); full absolute paths from `program_detail` (Q4).
- Backlog CS-H2: P5 + Q3, P6 + N7, Q2 wording.

VERDICT: APPROVED_WITH_CONDITIONS
Reviewed-Commit: 72ec7da2
