# cs-18b-auth-wait — Design review (Claude, 2026-11-12)

Reviewed: `feature.md` + `ui-ux.md` (commit `cfcc3ed`), against `proposal.md`/`design.md`/`tasks.md`/`specs/` (commits `fce780a` + `61e34d1`), the committed acceptance tests, `docs/vi/design/ui-shell.md` §4.2 and `ipc-contract.md` §6.3/§6.4/§14.
Reviewer: Claude (architect), per DECISIONS #28. Implementer: Claude (Zone A).

## Assessment

- All 39 committed tests map to B-items (feature §3.1); untested rows (B16 remaining error rows, B24–B26/B28 command bodies — `k8x-app` has no test targets, B44 same-name rule, B46 statusbar, B47 no kubeconfig write) map to EVD-cs-18b-1/2/3 + code review.
- Security posture is right: static error table with a marker-tested invariant (argv/env/stdout/stderr/token never in a message) — this also fixes the pre-existing `AuthExecRun` leak for UI **and** CLI; sanitized plugin basename (ASCII graphic, ≤ 64); global `BuildLimiter` cap 4 with permits held until the plugin exits; per-window registry keyed on the Tauri-provided label; `finish(ticket)` + insert under the same lock; teardown on reload/destroy; `emit_to(label)` only; kubeconfig read-only.
- Rulings Q1–Q6 are baked in correctly (feature §9); N1/N2 accepted.

## Rulings (confirmed)

Q1 connect-only auth-wait (refresh re-login = follow-up) · Q2 no `interactive_mode` forcing / no `set_var`; GUI limitation in the copy · Q3 no `/version` in connect · Q4 cancel per calling window · Q5 120 s constant until CS-07 · Q6 `map_config_error`/`map_read_error` → L1 sanitization follow-up before CS-10.

## Notes the implementer MUST follow

1. **B16 "other `kube::Error`" row:** the 160-char passthrough applies only to non-`kube::Error::Auth` variants — every `Auth(_)` variant goes through the static rows, including any variant not listed. Truncate on a **char** boundary (`chars().take(160)`), never byte slicing.
2. The fake-plugin `.sh` branch has never run (Windows host); keep it simple POSIX `sh` and do not rely on bash-isms.
3. Lock order `pending_connects → connections → (release) → watches` exactly as B24; never await while holding `pending_connects`.

VERDICT: APPROVED
Reviewed-Commit: cfcc3ed4f1bb8680ce35a2bf264bd42ad44d9617
