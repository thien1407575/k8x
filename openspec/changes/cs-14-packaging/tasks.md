# CS-14 — Tasks

> Routing: **14-0 and 14-1 are Zone A** → Claude only (`implementer` subagent = Sonnet, assigned in `design.md`),
> on `ai/cc/cs-14-packaging`. Claude `security-reviewer` before each slice is proposed for merge. **No slice starts
> before the design gate is APPROVED** (DECISIONS #28). Values pinned in `design.md` §3 are FROZEN. The acceptance
> test file is READ-ONLY. Escalate after 2 CI failures. No new dependencies (crates, npm packages, GitHub Actions).

## Before any code
- [ ] Maintainer: answer `design.md` §8 Q1–Q10 (defaults apply if no answer; a changed answer = planner re-edits
      `crates/k8x-core/tests/packaging.rs` first).
- [ ] Design gate (DECISIONS #28): designer (OpenCode, docs only) writes `feature.md` — packaging behaviour per OS,
      installer formats, what the user sees (installer name, app name, icon concept + 16/32/256 px legibility, no
      Kubernetes logo), what is explicitly NOT done (signing/updater). **`ui-ux.md`: N/A (no `ui/` change).** Claude
      writes `design-review.md` (`VERDICT: APPROVED` + `Reviewed-Commit`).

## Allowed files — 14-0 (Zone A, Claude/Sonnet)
- `crates/k8x-app/icons/source/k8x.svg` — new (inert SVG, design §3.3).
- `crates/k8x-app/icons/{32x32.png,128x128.png,128x128@2x.png,icon.png,icon.ico,icon.icns}` — regenerate/add via
  `cargo tauri icon` only (never hand-edited); nothing else in `icons/`.
- `crates/k8x-app/tauri.conf.json` — `identifier`, `bundle.*` per design §3.1; `build.beforeBuildCommand` /
  `build.beforeDevCommand` only if §4.3-1 requires it. Nothing under `app.*` changes.
- `justfile` — add `icons` and `bundle` recipes (design §4.1/§4.2); existing recipes untouched.
- `openspec/changes/cs-14-packaging/evidence/EVD-cs-14-packaging-1.txt` (+ `-2` note), `security-review-14-0.md`.
- Read-only: `crates/k8x-core/tests/packaging.rs`, `crates/k8x-app/capabilities/*`, `crates/k8x-app/Cargo.toml`,
  workspace `Cargo.toml`/`Cargo.lock`, `ui/**`.

## Allowed files — 14-1 (Zone A, Claude/Sonnet)
- `.github/workflows/build-check.yml` — new (design §3.4).
- `openspec/changes/cs-14-packaging/evidence/EVD-cs-14-packaging-3.txt`, `security-review-14-1.md`.
- Read-only: every other workflow (`ci.yml` SHAs are the vetted source), `zones.toml`, `deny.toml`.

## Follow-ups from 14-1
- [ ] Before release (CS-14b): add `appimage` to Linux bundles only after linuxdeploy/plugin-appimage downloads are hash-pinned or mirrored (tauri-bundler downloads them unverified; plugin uses a `continuous` URL) — see EVD-cs-14-packaging-3.txt.
- [ ] On push: confirm "validating hash" for WiX in the Windows job log; consider taiki-e/install-action for tauri-cli if supported (speed).

## Spec-owner follow-ups (Claude, at merge — not the implementer)
- `docs/vi/PLAN.md` §10 — glibc floor 2.35 (Q4), arm64-only build-check (Q5); `docs/vi/DEV-WORKFLOW.md` §6.2
  `build-check` row → ✅ exists (not yet required, Q6).
- `docs/vi/TASKS.md` — CS-14 row status; follow-up row "CS-14b release: signing/notarization/updater/SBOM" (Q8).
- `docs/agent/03-security.md` (Zone A) — Tauri specifics: identifier, no updater/signing without maintainer,
  build-check rules (vetted SHAs only, contents: read).
- `docs/vi/DECISIONS.md` + `docs/agent/` mirror — only if the maintainer answers §8 differently from the defaults
  or approves Q3 (tool) explicitly.

## Verification
- 14-0: `cargo nextest run -p k8x-core --locked -E 'binary(packaging)'` — all 9 14-0 tests + 11 pins green (the
  5 `build_check_*` tests stay red until 14-1). Local: `cd crates/k8x-app && cargo tauri build --debug --bundles nsis -- --locked`.
- 14-1: same command — all 25 green. CI evidence only after the maintainer pushes.
- Every stage: `just check`, `just guard` (`zone-guard` passes because branch is `ai/cc/*`). No `just ui-check`
  changes expected (run it once in 14-0 if `build.*` changed). No `just it` (no kube I/O).
- Cargo env on this machine: `CARGO_TARGET_DIR=C:/Users/tutat/workspace/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4`,
  wrap long commands in `timeout`.

## Constraints
- No new crate/npm dependency; no new GitHub Action; no `tauri-action`; no `@tauri-apps/cli`.
- No signing fields, certificates, secrets, updater, plugin config; CSP/capabilities/windows unchanged.
- tauri-cli: exact version only, installed outside the repo (scratch `--root`), never committed.
- Do not commit `target/`, bundles, installers, or mobile/Store icon outputs.

## Definition of Done
- [ ] 14-0: 9 RED → green, 11 pins green; `just check` + `just guard` green; Windows local bundle smoke recorded
      (EVD-1); security-reviewer APPROVE in `security-review-14-0.md`.
- [x] 14-1 (impl): 5 RED → green (25/25); `build-check.yml` reviewed; security-reviewer APPROVE in `security-review-14-1.md`;
      EVD-3 `pending (needs push)` until the maintainer pushes, then CI links on 3 OS.
- [ ] No new `unsafe` / dependencies; acceptance test file unchanged since `[red]`.
- [ ] PR from template: AI disclosure + Zone A + security checklist + Evidence (EVD-1/3/4/5; EVD-2 `deferred (pre-demo)`).
