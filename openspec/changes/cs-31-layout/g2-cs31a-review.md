# G2 security review — cs-31a (layout.json byte store, Zone A)

Reviewer: security-reviewer (Fable 5.2), 2026-11-20. Diff: `9eed42c..06f3e3b` (f4b1d77 red, 06f3e3b green).
Verdict: **APPROVE-WITH-NITS** — 0 Critical/High/Medium, 5 Low, 3 Nit; none blocking.
Tests: `cargo nextest run -p k8x-config` 70/70 on Windows; 4 `#[cfg(unix)]` tests run only on CI Linux.

## Conditions
- Condition 3 / LOW-1 (reset replaces corrupt/oversized file): met at store level — write checks only metadata of the existing file, never content. Read-only-after-Defaulted policy lives in `LayoutState` (31-2, Zone B).
- Condition 4 (no key -> file name/path): met — 2 `pub fn`, no `&str`/`String` param; only joins are `LAYOUT_FILE_NAME` and `tmp_name` (constant + pid + nanos).
- LOW-2 (last-writer-wins): met — atomic rename, `create_new` temp with pid+nanos.
- Checklist §4.2: no unsafe/unwrap/expect/panic, no logging, no new deps; read bounded to cap+1, write refuses > cap before touching disk.
- Helpers vs frozen `settings.rs`: logic identical; divergences are stricter (io_err omits dir, write re-checks trust itself, lexical `check_dir_path` on both paths) or neutral (no handle `len()` check; `take(cap+1)` suffices).

## Findings (carried forward)
- LOW-1 TOCTOU between dir check and temp/rename (same-user attacker only; same residual as settings; fix needs handle-relative ops). -> note residual in cs-31 design threat model.
- LOW-2 `check_dir_path` is lexical only (ancestor junction / 8.3 alias). Safe while the only caller passes `settings_dir()`. -> **31-2 G2 must confirm `k8x-app` layout commands take `dir` only from `settings_dir(&SettingsDirEnv::from_process())`, never from IPC.**
- LOW-3 Unix: no owner check; open may block on a swapped-in FIFO (accepted CS-07 residual).
- LOW-4 Windows: no ACL check (inherited `%LOCALAPPDATA%` ACL), same as settings; UNC/device paths rejected lexically.
- LOW-5 Test gaps (tests frozen): no `check_dir_path` tests (relative/UNC/credential component), no Windows file-level link test, no handle re-check test, no temp-cleanup-on-error test, `Io` errors not covered by no-path-echo assertion, temp-name lint is substring based. -> CS-H2.
- NIT-1 design.md §3 says "metadata AND a bounded read"; code uses bounded read only (behaviour pinned by tests). -> fix wording in a docs PR.
- NIT-2 `NotWritable` renders as "settings are read-only"; non-NotFound metadata errors report as "link / writable by others" (no leak; error.rs frozen). -> CS-H2.
- NIT-3 orphan temp after kill between open and rename; no cleanup sweep. -> CS-H2.
