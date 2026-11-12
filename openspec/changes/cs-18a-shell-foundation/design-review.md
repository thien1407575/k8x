# cs-18a-shell-foundation — Design review (Claude, 2026-11-12)

Reviewed: `feature.md` + `ui-ux.md` (commit `b9c1fb8`), against `proposal.md`/`design.md`/`tasks.md`/`specs/` (frozen, commits `25d5dc5` + `108e78a` + `3efe08b` + `c2481a3`), the committed acceptance tests, `docs/vi/design/ui-shell.md` v1.0 and `ipc-contract.md` v1.0 + §13.
Reviewer: Claude (architect), per DECISIONS #28.

## Assessment

- All 90 committed tests map to B-items (feature §3.1). B-items without automated tests (B13 command body — `k8x-app` has no test targets; B95/B96 unreachable guards; the macOS editable-focus exemption inside B97) map to EVD-cs-18a-2/3/4 or are folded into helper tests. No contradiction with frozen interfaces or tests found.
- Security posture is right for Zone B: `/version` reduced in Rust to ≤ 64 ASCII-graphic chars, every other `Info` field dropped (B1–B9); bounded by `tokio::time::timeout` with the `connections` lock released before the await (B10/B13); `map_kube_error` invariant with a body-marker test (B11); `validate_arg` ≤ 253, never auto-connect (B13/B77); `restoreLayout` treats input as untrusted and is wired to nothing (B61–B65); kubeconfig never written (B80, DECISIONS #29); no new dependency.
- R5 / UXR-1 model is coherent: a single subscription effect keyed on `liveWorkloadsId` (B92), `windowClusterId` as the single source for badges and liveness (B99), stale tabs never show foreign data (B80).
- State matrix (feature §5, ui-ux §4 S1–S17) is complete; copy catalog (feature §6) is exact and English; † designer copy accepted as written.

## Rulings on open questions (confirmed — same as relayed to the designer)

- **Q1:** Win/Linux: `Alt+←/→` always `preventDefault`. macOS: do **not** intercept when the event target is an editable element (`input`, `textarea`, `[contenteditable]`); intercept everywhere else. Detect macOS from `navigator.platform`/`navigator.userAgent`; jsdom is non-mac, so the committed tests exercise the Win/Linux path. `Ctrl+-`/`Ctrl+Shift+-` stay unbound until CS-16. The exemption applies to `Alt+←/→` only — `Ctrl|Cmd+J` and `Ctrl|Cmd+Shift+Y` always intercept.
- **Q2:** Close all keeps pinned and live-session tabs — confirmed.
- **Q3:** hiding a zone stops its live watch; showing resubscribes with the same args — confirmed.
- **Q4:** filter resets on every `liveId` change — confirmed (per-tab filter = CS-06b/CS-07).
- **Q5:** `/version` failure never gates `Connected` — confirmed; finalized in CS-18b.
- **Q6:** stale Rust connections after a window context switch — out of scope, follow-up for the planner.
- **Q7:** hand-written TabStrip, no new dependency — confirmed.
- **N1:** the committed test files are the source of truth; the implementer corrects the Rust count in `tasks.md` when ticking.
- **N2 / ui-ux OQ-1..OQ-5:** accepted as written.

## Corrections the implementer MUST follow (feature.md wins over ui-ux.md)

1. **Close does not prune history.** ui-ux §5.4 says Close "prunes it from history" — wrong. B35 is authoritative: history entries of a closed activity **stay** and are skipped by `navigateBack/Forward` (B46/B48).
2. ui-ux §5.4 "focus moves to the neighbour/recency per B33–B36" → the rule is B35 only: the remaining tab of that zone latest in `recency`, else `null`.
3. The B98 request-ordering guard is mandatory (a late version result of a previous cluster must be dropped) even though only the sequential refetch is tested — use a request counter or an `ignore` flag in the effect cleanup.

## Notes for the implementer

- Order: Rust first (`k8x-kube::version`, `k8x-app` command, `just gen-types` — bindings must not drift), then pure UI (`activity.ts` → `shellStore.ts` → `layout.ts` → `api.serverVersion`), then `TabStrip.tsx`, then `App.tsx`.
- `App.test.tsx` and `App.live.test.tsx` must stay green **unmodified**; the B92 effect must preserve every CS-06 filter/refresh/reconnect path.
- No `tracing` in `version.rs`; no `unwrap`/`expect`/`panic!`; no new crate or npm package; no Zone A file.

VERDICT: APPROVED
Reviewed-Commit: b9c1fb838ed22724158502b88a932cdd157a4c4a

## Post-implementation — security review (Claude, 2026-11-12)

`security-reviewer` on `44769bb..361d19f`: **MERGE-OK** (no Critical/High). Fixed red → green (red `7ab9866`):

- **M1 (MEDIUM)** — rapid `liveId` flips stacked concurrent `watchPods` calls (per-cluster cap 8 → live tab refused). `startWatch` is now serialized on a promise chain; a run superseded while queued or while unwatching never calls `watchPods`. Test: `App.shell.hardening` M1.
- **L1** — a 200 `/version` body that is not an `Info` object went through `map_kube_error`, whose `reason` carries serde's message quoting server bytes. `kube::Error::SerdeError` now maps to the static `invalid version response`. Tests: `server_version_hardening.rs` (2).
- **L3** — unmount did not invalidate an in-flight `startWatch`; the cleanup now bumps the watch token so a late result is unwatched. Test: `App.shell.hardening` L3.
- **L4** — the version state is keyed by cluster id; the banner renders `v…` unless the value was fetched for the window's cluster. Tests: `App.shell.hardening` L4 (2, regression guards).

Follow-ups (not blocking):
- **L2** — `notFound` messages echo `cluster_id` (frozen wording, same in every CS-05 command; text-only sink). Revisit with the L1 error-message sanitization follow-up before CS-10.
- **L5** — no body-size cap on kube responses (systemic); `restoreLayout` could stop iterating once all zones are full; exec-plugin blocking → CS-18b. Pre-existing: `Status.reason` passes through `map_kube_error` uncapped/unsanitized.
- Any future tracing subscriber must set `kube_client` to `error`/off (kube logs response bodies at warn on decode errors).
- TabStrip Arrow keys ignore modifiers (Alt+← on a focused tab also moves strip focus) — UX polish, CS-16.
