# cs-h3-findings — Tasks

> Routing: H3-1 Zone B rust lane, H3-2 Zone C ui lane, H3-3 Zone B rust lane (conditional, OQ-1), **H3-A Zone A = Claude Opus writes,
> Fable 5.2 `security-reviewer` approves (DECISIONS #41)**. Branch `ai/cc/cs-h3-findings` carries the red tests. Finding ids, fixes and
> verdicts: `design.md` section 1. Design gate (#52): Opus self-approves, then writes `design-review.md`; the planner does not.
> Conflicts with hot files: slice H3-2 edits `ui/src/App.tsx` — it MUST NOT run in parallel with another change touching `App.tsx`
> (e.g. CS-32) (01-workflow "Slices and parallel lanes"). Escalate after 2 CI failures. Never edit a READ-ONLY test.

## Slice H3-0 (planner, Zone B path — DONE in these commits)
- `openspec/changes/cs-h3-findings/**` (this spec; `ui-ux.md` and `feature.md` because H3-12 adds one visible toast)
- `crates/k8x-term/tests/hardening_h3.rs` (new, **7 tests, all red, verified**: `cargo test -p k8x-term --test hardening_h3` = 0 passed / 7 failed,
  each failing on the intended assertion, not on a compile or setup error)

## Slice H3-1 — k8x-term hardening (Zone B, rust lane, ~75 min) — findings H3-1..H3-7
Allowed files:
- `crates/k8x-term/src/osc.rs` (H3-1: private `ct_eq`, used in `parse_payload` only)
- `crates/k8x-term/src/integration/mod.rs` (H3-2 quoting, H3-3/H3-4 conflicts, H3-5 early `rm -f` in `BASH_SCRIPT` and `ZSHRC_SCRIPT`, H3-7 `ZPROFILE_SCRIPT` + `.zprofile` file)
- `crates/k8x-term/src/integration/dir.rs` (H3-6 owner check, `#[cfg(unix)]`)

READ-ONLY tests (red until this slice lands): `crates/k8x-term/tests/hardening_h3.rs`. Must stay green: `integration_scripts.rs`, `integration_dir.rs`,
`osc_detector.rs`, `hardening.rs`, `detect_*.rs`, `pin.rs`, `session.rs`.

Do:
1. H3-1: `fn ct_eq(a: &[u8], b: &[u8]) -> bool` (length check, then OR-fold of XOR); replace the `candidate != nonce.as_bytes()` comparison.
   No behaviour change; the pin is a source lint (`*_source_lint`), the behaviour is already pinned by `osc_detector.rs`.
2. H3-2: build the quoted pointer by doubling `'`, U+2018, U+2019, U+201A, U+201B. Keep the `>= 1024` fail-closed check.
3. H3-3: `fish_conflict`: `chars.contains('c') || chars.contains('C')` for a single-dash cluster (`-ic`, `-fc`); keep the `--command`/`--init-command` prefixes.
4. H3-4: `bash_conflict` / `zsh_conflict`: an arg not starting with `-` or `+` is a conflict (script operand, fail closed, OQ-5). Keep the `-c`/`-l` rules.
5. H3-5: in `BASH_SCRIPT` and `ZSHRC_SCRIPT` move the `rm -f -- ...` line to directly after the `__k8x_nonce=` assignment; the delete must precede the
   `. "$HOME/.bashrc"` / `. "${ZDOTDIR:-$HOME}/.zshrc"` chain. Do not change `ZSHENV_SCRIPT`, `PWSH_SCRIPT`, `FISH_SCRIPT`.
6. H3-6: after `make_dir` of the instance dir, compare `MetadataExt::uid()` of `base` (from the existing `symlink_metadata`) with the uid of the new instance dir;
   mismatch => remove the instance dir and return the existing static `err(..)` style message. No `libc`, no `unsafe`, no new dependency.
7. H3-7: `ZPROFILE_SCRIPT` (no nonce; chain `${K8X_ZSH_USER_ZDOTDIR:-$HOME}/.zprofile` using the same `+K8X_ZSH_USER_ZDOTDIR` test as `.zshenv`; `rm -f -- "${(%):-%x}"`;
   never touch `ZDOTDIR`). Write it with `dir.write_file(".zprofile", ..)` and add it to `files` (script_path stays `.zshrc`).

Verify (worker): `CARGO_BUILD_JOBS=2 cargo nextest run -p k8x-term` all green; `just check`; `just guard`. The cfg(unix) bodies run on CI Linux only.
Constraints: no `unwrap`/`expect`/`panic!`/`unsafe`/new dependency; no logging of the nonce; do not edit any test.

## Slice H3-2 — UI sweep (Zone C, ui lane, ~120 min) — findings H3-9..H3-15 (H3-8 is spec-only)
**Red tests (planner pass 2, OQ-7; all READ-ONLY for the worker; 11 red tests, observed failing on assertions, not setup):**
- `ui/src/lib/terminal/linkify.h3.test.ts` (H3-9): 2 red, 1 guard green (pod tokens still link)
- `ui/src/lib/shell/layout.h3.test.ts` (H3-14): 2 red, 3 guards green (identity-field/live-session keep, purity)
- `ui/src/components/terminal/TerminalView.h3.test.tsx` (H3-10): 2 red, 1 guard green (next linkable get re-enables links)
- `ui/src/App.h3.test.tsx` (H3-11 x2, H3-12, H3-13, H3-15): 5 red
Sanity: a throwaway App.tsx patch (reverted) turned the H3-11 tests green, so those reds are not setup artefacts.
Note for H3-11: after a rejected save the new binding's own `layoutGet` may replace the toast, so the test only requires the `saveFailed` toast to appear.
Allowed files:
- `ui/src/App.tsx` (H3-11 flush in `connectAnd`, H3-12 `loadFailed` toast + `.catch`, H3-13 baseline restore on rejection, H3-15 NUL byte)
- `ui/src/components/terminal/TerminalView.tsx` (H3-10)
- `ui/src/lib/terminal/linkify.ts` (H3-9)
- `ui/src/lib/shell/layout.ts` (H3-14)
- new test files named by the pass-2 planner (READ-ONLY for the worker)
Never: `ui/src/lib/bindings.ts`, `ui/package.json`, `ui/pnpm-lock.yaml`, any Rust file (UI-lane rule: diff outside `ui/` + this change dir fails the slice).

Do (details and rationale in `design.md` sections 2-3):
1. H3-9: `findLinks` early-returns `[]` unless `intent.resource.toLowerCase()` is `po`, `pod` or `pods`.
2. H3-10: in `handleEvent`, set `linkIntent = null` on every `detected` event, and on a `commandFinished` that is not a linkable `get`.
3. H3-11: in `connectAnd`, **before `setPinned(null)` and the `connect()` call**, await the settlement of a pending layout save (via a ref to `flushLayoutSave`;
   rejection => existing `saveFailed` toast, never blocks). Do NOT flush from the `windowClusterId` effect (it would write the old arrangement under the new key).
4. H3-12: `layoutGet().catch` sets `{ kind: "loadFailed" }` (only when still `active`); toast text and one "Reload layout" button per `ui-ux.md`.
5. H3-13: `flushLayoutSave` remembers the previous baseline; on `layoutSave` rejection, if the baseline is still the failed wire's, restore the previous one.
6. H3-14: `mergeRestoredLayout` drops kept activities that are unpinned, session-less and equal a restored activity on (zone, kind, clusterId, namespace, target).
7. H3-15: replace the raw `0x00` in the `requestWindow` key literal with `\0` using a **byte-level** replace (the Edit tool may mangle the byte), then verify
   `grep -c -a -P '\x00' ui/src/App.tsx` prints `0` and `git diff --stat` shows only that line.

Verify: `just ui-check` and `just guard`; `ui/node_modules` required. Existing tests that must stay green (no edits): `layout.merge.test.ts`, `linkify.test.ts`,
`App.layout.test.tsx`, `shellStore*.test.ts`.

## Slice H3-3 — pop-out flag after rebind (Zone B, rust lane) — finding H3-16 — **CONDITIONAL**
Do not start unless Opus answers **OQ-1** with "fix" (recommended: no fix, document). If "fix": planner pass 3 writes one insert-only guard in a new
`crates/k8x-core/tests/layout_rebind_guard.rs`; allowed files then `crates/k8x-app/src/layout.rs` (+ the rebind call site named by OQ-1; touching
`window_f1_guard`-pinned sites needs an integrity-ack). If "document": the only change is the `layout.rs` module comment (Zone B, 5 min, fold into H3-1's PR).

## Slice H3-A — k8x-config layout store (Zone A, **Opus writes, Fable 5.2 reviews**, ~60 min) — H3-17, H3-18, H3-19
Opus writes red + green; `security-reviewer` (Fable) approves before merge; no worker, never queued (#49 `zonea`).
Allowed files:
- `crates/k8x-config/src/layout_store.rs` (H3-17 best-effort sweep of stale `layout.json.tmp-*`: regular + non-link + older than the bound, inside the trusted dir, errors ignored, never `layout.json`)
- `crates/k8x-config/tests/layout_store_h3.rs` (new; H3-18 gaps: `check_dir_path` relative/UNC/credential component, Windows file-level link, handle re-check, temp cleanup on error, `Io` no-path-echo, structural temp-name lint)
- `openspec/changes/cs-31-layout/design.md` (H3-19 wording only; Opus re-binds `Reviewed-Commit`)
Frozen/READ-ONLY: `crates/k8x-config/tests/layout_store.rs`, `settings.rs`, `error.rs` (OQ-2 = no change). Residuals LOW-1/3/4 need no code.
Verify: `cargo nextest run -p k8x-config` (cfg(unix) tests on CI Linux); `just check`; `just guard`; Fable review recorded as `security-review-h3-a.md`.

## Constraints (all slices)
- Only the files listed; `zones.toml`, `docs/vi/*`, `docs/agent/*`, `.github/*`, `ui/src/lib/bindings.ts` untouched. No new dependency, no `unsafe`, no `unwrap`/`expect`/`panic!`.
- Do not edit `hardening_h3.rs` or any existing test; if a frozen string must change, escalate to the planner.
- Never log the nonce, layout content, or any cause text.

## Definition of Done
- [x] `cargo nextest run -p k8x-term --test hardening_h3` all green (7 tests); the rest of k8x-term still green
      (slice H3-1 done: + `hardening_h3_g1` 6 G1-condition tests green, 139/139 k8x-term; see evidence/EVD-cs-h3-findings-1.txt)
- [x] UI tests from pass 2 green (63afa76 lint-only fix; G2-H3-2); `grep -c -a -P '\x00' ui/src/App.tsx` = 0
      (slice H3-2 code done in bf44141: all 11 reds green, NUL = 0, guard OK; NOT ticked because `just ui-check` fails at tsc on 2 unused
      imports (`fireEvent`, `screen`) in the READ-ONLY `TerminalView.h3.test.tsx:9` — planner fix needed; see evidence/EVD-cs-h3-findings-2.txt)
- [x] H3-A: `security-review-h3-a.md` APPROVE-WITH-NITS (Fable, 0f11301), `cargo nextest run -p k8x-config` green
- [x] `just check` and `just guard` green (guard: one Opus integrity-ack); G2 on the whole-change diff (Zone B + A: `security-reviewer`), at most one fix round
- [ ] Residual LOW-2 (multi-process last-writer-wins) stated in the PR description
- [ ] PR from template with AI disclosure; evidence per `04-evidence.md` (no GUI evidence needed before the first demo, DECISIONS #32; toast screenshot at demo)

## G1 answers (Opus, 2026-11-21)

- OQ-1: document, do not fix (H3-3 shrinks to the `layout.rs` module comment, folded into H3-1).
- OQ-2: drop (no change to the frozen `error.rs`).
- OQ-3: no evidence that L4/N1-N3 were checked individually -> G2 of H3-2 asks the reviewer to verify all three on the `TerminalView.tsx` diff;
  a real gap found there is fixed in the H3-2 fix round if trivial, else a new finding.
- OQ-4: the source texts are not recoverable; dropped (the G2-31-2 fix round closed that review).
- OQ-5: accept fail closed for `bash -o vi` / `zsh -o ...` (consistent with `pwsh_conflict`).
- OQ-6: accept the source lint.
- OQ-7: accept; planner pass 2 writes the H3-2 UI reds in a worktree with `ui/node_modules` before H3-2 is queued.
- Order: H3-1 (rust) may run now in parallel with CS-32 32-1; H3-2 (edits `App.tsx`) never in parallel with CS-32 32-3; H3-A is Opus-only.
