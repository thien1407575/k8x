# cs-13a-discovery-generic-table — Design review (Claude, 2026-11-12)

Reviewed: `feature.md` + `ui-ux.md` (commit `afe6340`), against `proposal.md`/`design.md`/`tasks.md`/`specs/resource-discovery/spec.md` (frozen, commits `2916340` + `604e072` + `973db6a`) and the 88 committed acceptance tests (Rust D1–D20, R1–R27; UI K1–K17, T1–T11, M1–M10, A1–A3).
Reviewer: Claude (architect), per DECISIONS #28. **Scope: CS-13a-1 only** — discovery + Table API in `k8x-kube`, `resource_discover` / `resource_list_table` in `k8x-app`, pure `ui/src/lib/discovery/*`, `api.ts` adapter + mock. The ui-ux.md states S1–S15 describe the 13a-2 view and are reference only: **no component, no App wiring in this change**; 13a-2 needs its own `[red]` tests and a re-review after CS-08a merges.

## Assessment

- All 88 tests map to B-items (feature §3.1); the two command bodies (B8, B20) map to EVD-cs-13a-1/2 + review + security-reviewer (no `k8x-app` test target).
- Security posture is right for Zone B: every API-server body goes through `fetch_capped` (`request_stream` + `take(cap+1)`, 16 MiB) — `Client::request`, `request_text`, `Api::list/get`, `list_api_groups_aggregated`, `Discovery::run_aggregated` are forbidden; static reasons/hints only with `SECRET-BODY-MARKER-CS13A` marker tests; Rust-side `sanitize_text` + 256-char cell cap; row metadata into a narrow struct (no `last-applied-configuration`); no `includeObject`, no plain-JSON Table fallback; read-only GETs; bounded resources/rows/columns/continue token; timeouts 15 s / 30 s.
- Rulings Q1–Q8 and the five foundation-doc deviations are recorded as decided (feature §9.1/§9.2).

## Notes the implementer MUST follow

1. Only the files in tasks.md; no `App.tsx`, `PodsTable.tsx`, `components/**`, `lib/shell/**`, `mock-data.ts`, `commands.rs`; no Zone A file; no new dependency.
2. No `tracing` of names, selectors, continue tokens, bodies or `Status.message`; no `unwrap`/`expect`/`panic!`/`unsafe`.
3. Discovery cache keyed per connection with `Weak` (reconnect = miss); cap 32 clusters, TTL 300 s.
4. `bindings.ts` regenerated only via `just gen-types` — must not drift.
5. Coding order: after CS-08a and CS-17 Step A (one worker at a time); Claude rebases onto integration first. Section numbers (ipc-contract §18, ui-shell §17) may need renumbering at merge.

## Follow-ups (not blocking)

- Shared with CS-17 Q5: kube `handle_api_errors` reads/logs error bodies uncapped at `debug` — shared capped helper or `kube_client` tracing filter.
- Legacy discovery fallback, CRD watch, single-flight discovery, CI perf job — revisit with CS-13b/CS-13.

Rebase note (Claude, 2026-11-13): rebased onto integration 0858eda (CS-08a, CS-17 A, kube retry fix merged); `git range-diff` afe6340 = d807bb0; then 50767c0 only renumbers ui-shell references (CS-13a-1 = §18; ipc-contract stays §18) — approval carried over.

VERDICT: APPROVED
Reviewed-Commit: 50767c0caefb49459a333fb7a61c307d7608bd4b

## Post-implementation security review (Claude, 2026-11-13)

security-reviewer: **MERGE-OK** for CS-13a-1 — no HIGH; no UI caller exists yet. **Mandatory before CS-13a-2 wires a caller** (acceptance tests required):
- **M1:** 4xx/5xx bodies collected uncapped (and `debug!`-logged) inside kube `handle_api_errors` before `request_stream` returns — same as CS-17 M1; module comments ("Bounded reads only") are wrong for the error path. Shared fix planned (capped error-body read; needs maintainer decision on `http-body-util`).
- **M2:** amplification inside `serde_json::Value` (cells, `priority`, `remainingItemCount`, discovery resource entries, buffered out-of-order `Value`s) — `[0 × 8M]` in one cell ≈ 0.4–0.5 GB. Fix without deps: capped compact-JSON cell visitor, numeric-only visitors, narrow typed discovery entry with bounded vecs, drop/bound the buffered paths.
- **M3:** server `Status.reason` reaches IPC errors unsanitized/uncapped (`table.rs` 410 branch + shared `error.rs::map_kube_error`) — accept only `^[A-Za-z]{1,64}$`, else `http <code>`; add MARKER/bidi-in-reason tests. Shared fix with CS-08a/CS-15/CS-17.
- **LOW:** L1 `sanitize_text` misses zero-width/LRM/RLM/U+061C/U+2028-9 (inconsistent with `describe.rs`); L2 `connected()` echoes `clusterId` unescaped; L3 no body-phase slow-loris test; L4 every unknown-GVR call forces a full discovery — add a per-cluster minimum refresh interval.
