# cs-16a-palette-registry — Design review (Claude, 2026-11-13)

Reviewed: `feature.md` + `ui-ux.md` (commit `c146e31`), against `proposal.md`/`design.md`/`tasks.md`/`specs/command-palette/spec.md` (commits `81f75e2`, `deb7506`, ruling `bf0f8ec` = DECISIONS #34) and the 144 committed acceptance tests.
Reviewer: Claude (architect), per DECISIONS #28. Zone C only (no Rust/IPC/`bindings.ts`/dependency) — no security-reviewer needed unless the diff leaves Zone C.

## Assessment

- Every committed test maps to B1–B14; B5 covers DECISIONS #34 (`agentAllowed`/`agentForbidden`) and the `approvalRequired` rule; GUI evidence EVD-cs-16a-2 is `deferred (pre-demo)` (DECISIONS #32).
- Registry is the single dispatch path (keyboard / palette / menu; agent later via CS-20): pure-JSON descriptors, closed arg schemas, no `clusterId`, values never echoed, one audit entry per dispatch, no logging.
- States (loading / empty / forbidden / truncated / invalid / disconnected / long data) all have wireframes; untrusted names render as text only; loader errors show only `err.reason` or "request failed".
- Q1–Q5 defaults from `design.md` stand.

## Notes the implementer MUST follow

1. Dispatch order is `source → id → agentAllowed (2b) → args → when → mutating&&agent → handler` (`registry.ts` header). feature.md B4's short list omits step 2b — the stub header + B5 are authoritative.
2. ui-ux §1 mentions a titlebar search trigger: do NOT add new UI for it in CS-16a (no test covers it). Keys + palette only.
3. Old UI suites (`App.shell*`, `App.inspector`, `App.logs`, …) must stay green unchanged; no edit to any acceptance test or frozen stub signature.
4. Zone C files listed in `tasks.md` only; no `console`, no `dangerouslySetInnerHTML`, no new dependency.

## Follow-ups (not blocking)

- ui-shell §6.3 still shows the old `Ctrl+K` row for quickOpen — fix in the next ui-shell edit (§13.11 already wins).
- CS-20: agent drives the app via the kubectl-style command line (DECISIONS #34 direction) — plan when CS-20 starts.
- AGENTS.md #34 line lands on integration as a Claude commit at merge. `docs/vi/DECISIONS.md` #34 was added by Claude's ruling commit `bf0f8ec` — not an implementer file, not a scope finding.
- Ruling (Claude, 2026-11-13): `keybindings.test.ts` "fixed args validate" applies to global bindings only; view row keys (enter/d/l) carry no fixed args — the view dispatches `{namespace,name}` of the selected row.

VERDICT: APPROVED
Reviewed-Commit: c146e31b7cab16b653bd87940b2f133c84ab15f2
