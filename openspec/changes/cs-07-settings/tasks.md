# CS-07 — Tasks

> Routing: **07-0 (Zone A)** → **Claude only** on `ai/cc/cs-07-0-settings-store`, stacked on this branch; Claude
> `security-reviewer` before merge. **07-1 (Zone B)** → OpenCode on `ai/oc/cs-07-1-settings-ipc`, stacked on 07-0
> green. **07-2 (Zone C)** → OpenCode on `ai/oc/cs-07-2-settings-ui`, stacked on 07-1 green. **No slice starts
> before the design gate is APPROVED** (DECISIONS #28). Interfaces, constants, wire names, pinned ids/strings in `design.md` are FROZEN. Acceptance tests
> are READ-ONLY. Escalate (Sonnet) after 2 CI failures. No new dependencies.

## Before any code
- [ ] Maintainer: answer design §8 Q1–Q6 (defaults chosen there apply if no answer; a changed answer = planner
      re-edits the pinned tests first).
- [x] Design gate (DECISIONS #28) — APPROVED, `design-review.md` (Reviewed-Commit 7dc94eb) — blocks ALL slices (07-0, 07-1, 07-2): designer (OpenCode, docs only) writes
      `feature.md` for the whole change (store behaviour, IPC, two-way flow, warnings, read-only states) and
      `ui-ux.md` for 07-2 — MUST include the Settings overlay mockup (3 rows, Modified + Reset, read-only note,
      warning list, the typed-delete OFF confirm step, focus order/return, light + dark) — from this design + the
      committed tests. Claude writes `design-review.md` (`VERDICT: APPROVED` + `Reviewed-Commit`).

## Allowed files — 07-0 (Zone A, Claude)
- `crates/k8x-config/src/settings.rs` — stub → implement (design §3.1); private helpers in the same file only.
- `crates/k8x-config/src/jsonc.rs` — `remove_key_preserve` stub → implement; existing functions/tests untouched.
- `crates/k8x-config/src/error.rs` — `From<ConfigError> for K8xError` mapping for the 4 new variants (§3.1).
- Read-only: `crates/k8x-config/tests/settings.rs`, `crates/k8x-config/{Cargo.toml,src/lib.rs}` (done in `[red]`).

## Allowed files — 07-1 (Zone B)
- `crates/k8x-app/src/settings.rs` — stub → implement (design §3.2); may add `SettingsState::from_env` and replace
  the derived `Default` (field names frozen).
- `crates/k8x-app/src/state.rs` — add `pub settings: crate::settings::SettingsState` (+ `Default`) only.
- `ui/src/lib/bindings.ts` — regenerate with `just gen-types` only if a doc comment changes (shapes are frozen);
  never commit CR-only noise (`git diff --ignore-cr-at-eol`).
- Read-only: `crates/k8x-core/tests/wire_settings.rs`, `crates/k8x-app/src/lib.rs` (registration done in `[red]`).

## Allowed files — 07-2 (Zone C)
- `ui/src/lib/settings/settings.ts` — stub → implement (design §4.1).
- `ui/src/components/settings/SettingsPanel.tsx` — stub → implement (design §4.2); extra components in
  `ui/src/components/settings/*` (new) + implementer tests (`*.test.tsx`), names per approved `ui-ux.md`.
- `ui/src/lib/commands/registry.ts` — append `workbench.openSettings` (last) + descriptor + doc-comment list (§4.4).
- `ui/src/lib/commands/keybindings.ts` — insert the `mod+,` binding after `mod+shift+m` (§4.4).
- `ui/src/App.tsx` — settings load/subscribe, theme/density/typedDelete wiring, `settings` overlay, density toggle
  (§4.3); remove the `TODO(CS-07)` at the `MutationDialog` call.
- `ui/src/main.tsx` — only if `ui-ux.md` requires a boot change (default: untouched).
- `ui/src/index.css` — only tokens/classes the approved `ui-ux.md` requires.
- Read-only (planner-owned / planner-evolved in `[red]`): `ui/src/test-setup.ts` (global `afterEach` → `resetMockSettings()`), `settings.test.ts`, `SettingsPanel.test.tsx`,
  `App.settings.test.tsx`, `registry.test.ts`, `registry.goto.test.ts`, `keybindings.test.ts`, and every other
  existing test (`App.live.test.tsx`, `App.mutation.test.tsx`, `AppWiring.test.tsx`, `MutationDialog.test.tsx`,
  `theme.test.ts`, `activity.test.ts`, `cheatsheet.test.ts` must stay green unchanged).

## Spec-owner follow-ups (Claude, at merge — not the implementer)
- `docs/vi/design/ipc-contract.md` — §6.3 CS-07 row + §6.4 `config-changed` row → FROZEN, new §31 (commands, event,
  types, D9 deviations); §5.2 "Config types" row.
- `docs/vi/design/ui-shell.md` — §13 #7 key `workbench.theme` ratified; §173 note "overlay in L1 (D10)"; §398 note
  "`layout.json` split out of CS-07".
- `docs/agent/03-security.md` (Zone A) — settings store line (typed keys only, untrusted file ⇒ defaults, atomic
  owner-only writes, no values in logs).
- `docs/vi/TASKS.md` — CS-07 row status; follow-up rows (design §9).
- `docs/vi/DECISIONS.md` + `docs/agent/` mirror — only if the maintainer answers §8 differently from the defaults.

## Verification
- 07-0: `cargo nextest run -p k8x-config` — all 25 settings tests green on Linux CI, 23 on Windows; existing jsonc /
  layered / error tests green.
- 07-1: `cargo nextest run -p k8x-core -E 'binary(wire_settings)'` + `just gen-types` produces no shape diff.
- 07-2: `pnpm -C ui exec vitest run src/lib/settings src/components/settings src/App.settings.test.tsx src/lib/commands src/App.live.test.tsx src/App.mutation.test.tsx src/components/mutation`.
- Every stage: `just check`, `just ui-check` (07-2), `just guard`. No `just it` (no kube I/O).

## Constraints
- No `unwrap()`/`expect()`/`panic!` in production paths; no `unsafe`; no new dependency.
- Never log setting values or file content; errors carry paths/operations/key names only.
- Never read or write outside the settings directory; never touch `~/.kube` (DECISIONS #29).
- Tests never use the real per-user directory (temp dirs only).

## Definition of Done
- [x] 07-0 (code): all `tests/settings.rs` green (Windows 23/23; unix 2 pending Linux CI); security-reviewer (Zone A) APPROVE recorded in `security-review-zone-a.md`.
- [x] 07-1 (code): wire test green; commands return the store results (B27–B29: code review + EVD-1, gap G1);
      broadcast two-window manual = EVD-3 `deferred (pre-demo)` per DECISIONS #32.
- [x] 07-2: all UI acceptance tests green, no other test changed; design gate approved; `TODO(CS-07)` at
      `MutationDialog` removed.
- [x] 07-2 security review (Zone C) round 2: M1/M2/L1 fixed — typed-delete gate frozen at flow open,
      read-only fail-safe (`confirmTypedDelete || !writable`), monotonic fetch ordering; force delete
      unchanged (EVD-cs-07-settings-4; [red] 804635a → [green] 646d567).
- [x] `just check` + `just ui-check` + `just guard` green; no new `unsafe` / dependencies.
- [ ] PR from template: AI disclosure + Zone + security checklist + Evidence (EVD-cs-07-settings-1/2; GUI EVD-3
      `deferred (pre-demo)` per DECISIONS #32).
- [x] New setting → entry in design §3.1 (no JSON Schema in L1 — §8 Q2); new action → command id + default
      keybinding (`workbench.openSettings`, `mod+,`).
