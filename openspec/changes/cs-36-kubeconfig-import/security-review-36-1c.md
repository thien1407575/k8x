# CS-36 slice 36-1c — Zone A re-check (Fable)

Reviewer: Fable `security-reviewer` (read-only; transcribed by Opus 2026-11-27, DECISIONS #41)
Scope: `git diff 8c0bb910..eb390ead` (d43d834d, eb390ead) against security-review-36-1b.md N1-N6. No build or test run by the reviewer; `cfg(unix)` paths reviewed by reading only (Linux CI required).

Result: N1, N2, N4, N5, N6 closed as specified, but the N2 cache adds a memory-amplification DoS (P1, MED). Two LOW (P2, P3) also need fixing.

## Verified

- N1 steady state: private `Unpinned` on `ParsedFile`; `file_refusal` consulted in `describe` (Extra) and both `terminal_safe` loops. `connectable` gates on `meta.unavailable` and uses the same first-match `find_cluster` / `find_user`; it is the only function returning a `Kubeconfig`. Duplicate names fail closed (set keyed by name). Non-UTF-8 canonical paths refused for CA / cert / key and `tokenFile`.
- kube-client 5.0.0 `load_from_base64_or_file` never reads the file when `*-data` is `Some` (including `""`).
- N2 cache integrity: cached `None` stays a failure for the load; containment is checked per file before the cache lookup; cache dropped with the `Loader`.
- N4: `single_link` in `read_reference` and folder children; `token_file_ok` lstat on all platforms, failure to `unpinned.users`.
- N5, N6, T12 S4 text accurate; the FIFO test fails if `mkfifo` is missing.
- Hygiene: no new `pub` items, IPC or dependency change; no `unsafe` / `unwrap()` / `expect(` / `panic!` / logging in production lines; tests additions only (0 removed lines in `sources_merge.rs`).

## Findings (`crates/k8x-kube/src/kubeconfig/sources.rs`)

| Id | Sev | Where | Issue | Required fix |
|---|---|---|---|---|
| P1 | MED (regression from N2) | `RefPinner::pinned` :832-839, `pin_references` :866-935 | Cache hits clone the full base64 into every referencing entry with no byte or clock accounting. A 1 MiB `ca.crt` referenced by ~14,000 clusters (bounded by `max_nodes`) inlines ~19 GB per file; allocation failure aborts the app, before any trust decision, and repeats on every reload of the persisted source. Before 36-1c inlined data was bounded at ~21 MiB. | Charge every inlined copy, hits included, against `REFERENCE_MAX_BYTES` (file read counted once per distinct path); over budget returns `None` (name goes to unpinned); check `budget.expired()` on hits. Test: many references to one near-1 MiB file keep total inlined bytes within the cap; the rest are `FileReferenceNotAllowed`. |
| P2 | LOW (N1 not fully closed) | `pin_references` :872-875, :892-931 vs `refusal` :1280 | Containment is evaluated twice (pin time and `resolve()`). A folder writer makes `sub` (in `sub/ca.crt`) an outside symlink during pinning, so nothing is pinned or recorded as unpinned, then flips it back before `resolve()`: `refusal` passes and kube-client gets the bare path (uncapped, FIFO-blocking, re-flippable). | Decide once at load: a present reference whose `contained_reference` is `None` also goes into `unpinned`; or `file_refusal` refuses any extra-file CA / cert / key path without `*-data`. Unix test: reference through a symlinked directory refused via the unpinned set. |
| P3 | LOW (regression from N3) | `merge_same_name` :1095-1112 (`absolute &=`) | Same-name PATH and absolute programs merge into one "PATH" indicator, hiding e.g. `C:\Users\Public\Downloads\kubelogin.exe` behind `kubelogin.exe`. | Merge on `(name, absolute)`, then apply the interpreter-first cap. Test: same-name absolute + bare pair yields two indicators. |
| P4 | NIT | :1779-1788 | Cut above 16 still silent (`FileReport` frozen, no `truncated`). | 36-3 condition. |
| P5 | NIT (availability) | `RefPinner` budget | One file with 256 small distinct references exhausts the budget for later sources (fails closed, misleading reason). | Backlog CS-H2. |
| P6 | NIT | `RefPinner.cache` | Client-key base64 in a plain `String` during load. | Fold into N7 / CS-H2. |
| P7 | NIT (residual) | `single_link` :758-762 | Always `true` on Windows (NTFS hard links undetected); on unix hard-linked certs (Nix store) become unavailable. | Record in design §4 T13; no code change. |

## Rulings

1. N1 closed for every deterministic case; not for the containment flip (P2).
2. N2: 512 files / 32 MiB I/O per load on one clock is acceptable; cache sound for integrity; not acceptable for memory until P1 (after the fix retained base64 ≤ ~21 MiB).
3. N3: interpreter-first stable cap correct (also `runs_programs`); merging `env_names` / `arg_count` acceptable; merging `absolute` not (P3).
4. N4 accepted; `tokenFile` leaf swap remains the T13 residual; Windows hard-link gap is P7.
5. N5, N6, T12 S4 text accepted.
6. No other regression to earlier "checked, no finding" items.

## Conditions

- P1, P2 fixed with tests in Zone A 36-1d and re-checked before 36-2 starts; P3 folded into 36-1d (required before 36-3 renders the trust block).
- 36-3 shows `ProgramDetails.truncated` and treats `programs.len() == PROGRAM_DETAIL_MAX_PROGRAMS` or `runs_programs.len() == 16` as "may be more" with a visible warning (P4).
- Linux CI green on `cs36_s1_*`, `cs36_s2_*`, `cs36_n1_*`, `cs36_n4_*`, in-module `n6_*`.
- security-review-36-1.md conditions 2-4, 6, 7, 9 unchanged (caller-side timeout releasing `ReloadGate`; never serialise or log what `connectable` returns).
- P5, P6 (with N7), P7 to backlog CS-H2; P7 residual text in design §4 T13 (do it in 36-1d).

VERDICT: CHANGES_REQUIRED
Reviewed-Commit: eb390ead
