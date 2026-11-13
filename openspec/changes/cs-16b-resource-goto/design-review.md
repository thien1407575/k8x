# cs-16b-resource-goto — Design review (Claude, 2026-11-13)

Reviewed: `feature.md` + `ui-ux.md` (commit `07db710`), against `proposal.md`/`design.md`/`tasks.md`/`specs/resource-goto/spec.md` and the 111 committed acceptance tests (`04eef41` `[red]`, incl. supersedes S1/S2).
Author note: the OpenCode designer was blocked twice by the provider content filter (no output); these two docs were written by a Claude Sonnet subagent and reviewed here by Claude (architect) per DECISIONS #28. Zone C only — no security-reviewer needed unless the diff leaves Zone C.

## Assessment

- All 111 test titles appear verbatim in `feature.md` (B1–B111 + S1/S2); B112–B122 list the untested contract branches for manual review.
- DECISIONS #34 holds: a path on another context only yields a user `switchContext {context}` item, never a chained open; no new arg names a cluster/context/kubeconfig; `switchContext` stays `agentAllowed:false`; `--context/--kubeconfig/--cluster` are rejected by `parseGoto`.
- UXR-10 / DoS bounds are explicit and frozen (200/page, ≤ 3 in flight, ≤ 1/kind, ≤ 18 lists per opening, 150 ms debounce, no `continue`); Secrets are names only and only when the kind is typed.
- Errors show only IpcError `reason` or `request failed`; all cluster text renders as text only.
- Deviations D1–D10, Q1–Q11 defaults and supersedes S1/S2 are accepted.

## Rulings on the gaps listed in feature.md §9 (binding for the implementer)

1. Flagged query without a kind while discovery is not ready: follow `objectRequests` literally — pod hits (cache / pods list) are shown, plus the `kinds:*` status row.
2. Exact namespaced path with `-A`: detail text reads `<Kind label> · all namespaces` (never a bare `*`).
3. Cap reached with no hit: show `objects:capped` only; `objects:none` requires every started list to be settled and no un-started wanted list.
4. `goto:ns` label: pods → `Add -n <namespace> to open a pod`; other namespaced kinds → `Add -n <namespace>`.
5. `Ctrl/Cmd+Enter` on an unrecordable item: silent no-op (accepted).
6. Pin discoverability: accepted for P1; add the hint when CS-07 makes pins persistent.
7. Q8 cluster-scoped breadcrumb oddity: accepted.
8. Focus after Enter: the test is authoritative — after a successful go-to the grid MUST hold focus once the palette has closed. Implement it so the palette's focus restore cannot win (e.g. `ResourceTable` applies the `select.token` focus in an effect deferred past the palette close, or the palette skips restore when the dispatched command focuses a main-zone view). Do not add timers longer than one animation frame.
9. Failed `view.showResource {select}` for a pod (missing namespace / invalid name): no new UI surface; the palette never emits such a request (exact paths are validated first), so it is unreachable from the palette. The registry `failed` result is enough.
10. `null` effective namespace: follow the header literally (no request). In practice the window always has a default namespace.

## Notes the implementer MUST follow

1. Implement only against the frozen stub headers; do not change exported signatures, constants or tests (S1/S2 are already applied — no other old test may change).
2. Additive changes only to CS-16a / CS-13a-2 files (`jump.ts`, `palette.ts`, `registry.ts`, `schema.ts`, `CommandPalette.tsx`, `ResourceTable.tsx`); all 850 old UI tests stay green (849 + S1).
3. No `console`, no `dangerouslySetInnerHTML`, no `eslint-disable`, no hex colours, no `throw` out of render/effect/handler/loader, no new dependency, no change to `lib/api.ts`, `bindings.ts`, Rust or cheat sheet.

VERDICT: APPROVED
Reviewed-Commit: 07db71006c99c5ca8f68b4452d63195fa257611d
