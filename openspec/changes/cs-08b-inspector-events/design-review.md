# cs-08b-inspector-events — Design review (Claude, 2026-11-13)

Reviewed: `feature.md` + `ui-ux.md` (commit `6405b0c`), against `proposal.md`/`design.md`/`tasks.md`/`specs/inspector/spec.md` (frozen, commits `8990aa6` + `4529cf6` + `5e70278`) and the 58 committed acceptance tests (Rust E1–E27, W1–W7; UI H1–H7, U1–U5, V1–V12).
Reviewer: Claude (architect), per DECISIONS #28. **Scope: CS-08b-1 only** — `resource_events` + the Events section of the pod Inspector; no `App.tsx` change. CS-08b-2 (volumes/mounts/probes/tolerations/nodeSelector/copy-name) is future work: separate DTO + command `resource_describe_pod_spec` (Q9), security rules pre-agreed (Q10).

## Assessment

- All 58 tests map to B-items (feature §3.1); the command body maps to EVD + review + security-reviewer (no `k8x-app` test target).
- Zone B posture is right: boundary + in-crate validation before any request (0-request tests, selector injection impossible with DNS-1123 names, `kind` allow-list `Pod`); list body only via `request_stream` + `take(2 MiB + 1)`, `limit=500`, ≤ 100 items, per-field caps, one 10 s timeout over send and body read; forged `involvedObject` re-filtered; `sanitize_event_text` (zero-width, control/bidi, URL userinfo masking, byte caps) plus a UI second pass and text-only rendering (V12 inert markup); static error reasons only with marker tests; no Secret read, nothing logged.
- Rulings Q1–Q10 recorded as decided (feature §9.1). Section-position choice (after Annotations) and `fieldPath` not rendered are acceptable designer latitude.

## Notes the implementer MUST follow

1. Only files in tasks.md; never `Api::list`/`Client::request`/`request_text` for events; no `tracing` of pod/ns/messages/bodies; no `unwrap`/`expect`/`panic!`/`unsafe`; no new dependency; no Zone A; do not edit any acceptance test.
2. Do not change `describe::sanitize_text` / `sanitizeLogText` behaviour (Q8 deferred); `mask_url_userinfo` only becomes `pub(crate)`.
3. `bindings.ts` via `just gen-types` only — no drift. Coding order: after CS-17 Step A and CS-13a-1; Claude rebases first (ipc-contract/ui-shell §19 may be renumbered).

## Follow-ups (not blocking)

- `uid` filter as an optional argument (StatefulSet name reuse); pagination beyond 500; optional UI note for the Q2 risk.
- Shared M2: `kube_client` tracing filter when a subscriber is added; L3 zero-width for describe/log paths.

Rebase note (Claude, 2026-11-13): rebased onto integration 99ef60b (CS-17 A, CS-13a-1, kube retry fix merged); `git range-diff` 6405b0c = b882440 — approval carried over. Section numbers §19 unchanged.

VERDICT: APPROVED
Reviewed-Commit: b8824402e3382c3dbc77c6b34039173e2bbd6aa7

## Post-implementation security review (Claude, 2026-11-13)

security-reviewer: **MERGE-OK** — no HIGH.
- **M1 — fixed before merge** (`64c61a3` [red] → green): `mask_url_userinfo` cut the authority at the first `/ ? #`, so base64 registry tokens (`https://bot:ab/cd+..==@registry/…`) in image-pull event messages and describe values were not masked. Userinfo now ends at the LAST `@` before the first whitespace/quote (over-masking a path containing `@` is the safe failure).
- **LOW follow-ups:** L1 each of ≤ 500 items decodes as a full `Event` incl. `managedFields`/`FieldsV1(Value)` (~60–130× amplification inside the 2 MiB cap) — decode a narrow struct and skip the rest with `IgnoredAny`; fix the "never a Value tree" comments. L2 add U+206A–206F, tag chars U+E0000–E007F, VS U+FE00–FE0F, U+034F, U+3164 to the U+FFFD set (ASCII smuggling if fed to MCP/LLM). L3 disable Refresh/Retry while an events load is pending (or a backend in-flight cap). L4 tests: > 500 items via fake server (`truncated`), `apiVersion` mismatch.
