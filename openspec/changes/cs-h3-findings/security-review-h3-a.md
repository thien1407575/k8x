# Security review — CS-H3 slice H3-A (Zone A, DECISIONS #41)

Reviewed-Commit: 0f11301
Reviewer: security-reviewer (Claude Fable 5.2)
Date: 2026-11-21
Diff: a0bd1e3..0f11301 (acbafe7 red tests, 58391a9 fix, 0f11301 docs re-bind)
Verdict: APPROVE-WITH-NITS

(Recorded verbatim by Opus; the reviewer agent is read-only.)

## Scope checked
- crates/k8x-config/src/layout_store.rs (`sweep_stale_temps`, `is_temp_name`, call site in `write_layout_bytes`)
- crates/k8x-config/tests/layout_store_h3.rs (new, 16 tests)
- openspec/changes/cs-31-layout/design.md + design-review.md (H3-19 wording only; matches code)
- Frozen files untouched: tests/layout_store.rs, settings.rs, error.rs, Cargo manifests.
- `cargo test -p k8x-config --test layout_store --test layout_store_h3` on Windows: 15/15 and 16/16 pass
  (cfg(unix) tests not run locally).
- Rules: no unwrap/expect/panic in production, no unsafe, no new dependency, no logging, no path echo.

## Production code: no finding
- Name: exact, case-sensitive `layout.json.tmp-<1..40 ASCII digits>-<1..40 ASCII digits>`; non-UTF-8 rejected;
  `layout.json` cannot match.
- Type: `symlink_metadata` + `trusted_file` skips symlinks, Windows reparse points, directories, other-writable files.
- Age: mtime >= 3600 s in the past; future or unreadable mtime keeps the file.
- TOCTOU (`symlink_metadata` -> `remove_file`): worst case is removal of the directory entry, never a target.
  Unix `unlink` removes a swapped-in symlink/hard link by name only and fails on a directory. Windows std 1.99.1
  `unlink` = `DeleteFileW`, fallback open with FILE_FLAG_OPEN_REPARSE_POINT and no FILE_FLAG_BACKUP_SEMANTICS:
  a file symlink is removed as a link, a directory or junction is never removed.
- Swap of `dir` after the trust check (needs write access to the parent): the sweep could run in another directory
  but still only removes regular, >= 1 h old files with the exact temp name. Same window already exists for
  `open_new`/`rename`.
- Bounds: at most 256 entries inspected per save, one lstat each; `Err` entries count toward the bound.
- Errors: all ignored; the save cannot be failed by the sweep. Write path only, after size cap, dir trust and
  `layout.json` trust checks.

## Findings

### LOW-1 — "bounded" lint is vacuous
tests/layout_store_h3.rs, `h3a_sweep_is_bounded_deletes_files_only_and_lives_on_the_write_path`:
`code.contains(".take(")` is satisfied by `file.take(limit)` in `read_layout_bytes` (layout_store.rs:97). Removing
`.take(MAX_SWEEP_ENTRIES)` (layout_store.rs:178) keeps the suite green; C4 "bounded scan count" is unpinned.
Fix: assert `.take(MAX_SWEEP_ENTRIES)` inside the `fn sweep_stale_temps` body, or create ~300 stale temps and assert
at least 44 survive one save.

### LOW-2 — link tests do not pin the link check
`h3a_windows_junction_named_like_a_temp_survives_with_its_target`,
`h3a_unix_symlink_named_like_a_temp_survives_with_its_target`: the link objects are young, so the age check alone
keeps them, and `remove_file` cannot remove a junction. Both pass with `trusted_file`/`is_link_like` removed from the
sweep. No Windows file-symlink case. Impact of such a regression: only the link entry is removed, never the target.
Fix: source lint on the sweep body (`symlink_metadata` and `trusted_file` present, `fs::metadata(` absent);
optionally a Windows file-symlink case, skipped when not creatable.

### LOW-3 — stale bound not pinned
`h3a_young_and_future_dated_temps_survive`: "young" is mtime = now, so the test passes with `STALE_TEMP_SECS = 1`.
A tiny bound would let one instance delete another instance's in-flight temp (that save fails with `Io`).
Fix: a temp aged ~30 min must survive; one aged ~2 h must be removed.

### NIT-1 — directory test vacuous on the type check
`h3a_directory_named_like_a_temp_survives_and_save_succeeds`: the directory is young and `remove_file` cannot remove
a directory. Acceptable; the `remove_dir` lint covers the real risk.

### NIT-2 — near-miss gaps
Add non-ASCII digits, a digit run longer than 40, and `LAYOUT.JSON.tmp-1-2`.

### NIT-3 — ordering lint is partial
Pins the sweep after `trusted_dir` only, not after the `layout.json` trust check. A behavioural test (untrusted
`layout.json`, save refused, stale temp still present) would pin it.

### INFO-1 — bound counts all entries
layout_store.rs:178: with more than 256 entries ordered before the temps, stale temps are never reached.
Availability only, fails safe. No change requested.

### INFO-2 — multi-instance edge
A second process can sweep a live temp only if that save stalled >= 1 h between write and rename (suspend, clock
jump, FAT DST shift). Result: one `Io` error; `layout.json` intact. Consistent with residual LOW-2 (multi-process).

## Recommendation
Mergeable as is. LOW-1..3 are test-only additions to `layout_store_h3.rs`; fold into this slice or the
whole-change G2 fix round.

## Disposition (Opus, 2026-11-21)
Folded into this slice as test-only additions (no production change): LOW-1 (300 stale temps -> 44..299 survive one
save + `.take(MAX_SWEEP_ENTRIES)` lint scoped to the sweep body), LOW-2 (sweep-body lint: `symlink_metadata(` and
`trusted_file(` present, `fs::metadata(` absent), LOW-3 (30 min survives, 2 h swept), NIT-2 (Arabic-Indic digits,
41-digit runs, `LAYOUT.JSON.tmp-1-2`), NIT-3 (directory at `layout.json` -> save refused, stale temp kept).
k8x-config 111/111 green. NIT-1, INFO-1, INFO-2 accepted as is.

## Integrity-ack (Opus, 2026-11-21)
`BASE_REF=efedf11 just guard`: zone-guard OK (Zone A = layout_store.rs + layout_store_h3.rs, both in the H3-A allowed
list). test-integrity reports one finding: the new Opus-authored test file `layout_store_h3.rs` opens with the
standard test-crate header `#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]` (same header as every
k8x integration test file; tests are outside the production no-unwrap rule). Not a weakened assertion -> integrity-ack
granted (insert-only, new file). Merge with INTEGRITY_ACK=true for this finding only. A second finding (the word
"unsafe" inside an assert message) was removed by rewording.
