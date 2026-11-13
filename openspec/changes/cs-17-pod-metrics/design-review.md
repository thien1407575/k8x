# cs-17-pod-metrics — Design review, gate A (Claude, 2026-11-12)

Reviewed: `feature.md` + `ui-ux.md` (commit `5e95635`), against `proposal.md`/`design.md`/`tasks.md`/`specs/pod-usage/spec.md` (frozen, commits `621d5a9` + `221006b`) and the 70 committed acceptance tests.
Reviewer: Claude (architect), per DECISIONS #28. **Scope: Step A only** (ruling Q8) — Rust `k8x-kube/src/metrics.rs`, `k8x-app/src/metrics.rs`, `ui/src/lib/metrics/usage.ts`, `api.podUsage`/`podUsageList`, `RefreshGate`. Step B (inspector section, table columns, App wiring) requires a ui-ux.md addendum, its own `[red]` tests and a second review after CS-08a merges.

## Assessment

- All 70 tests map to B1–B41; B30 (command bodies, no k8x-app test target) maps to EVD-cs-17-1 + review + security-reviewer.
- Security posture is right for Zone B: validation before any request at both the IPC boundary and inside `k8x-kube` (0-request tests); read-only GETs; metrics bodies only via capped `request_stream` (256 KiB / 8 MiB, 2000 items, 64 rows, 64-byte quantities) because kube's `Api::get`/`Client::request` log raw bodies on decode errors; overflow-safe integer arithmetic with `None` instead of panics; static hints, MARKER tests prove no server text crosses IPC; another pod's sample → `invalidResponse`; no Rust task/event/state (nothing to leak), pacing in a disposable `RefreshGate`.
- Metrics failures are `Ok {sample: unavailable}`, never `IpcError`; missing data is never `0`. Rulings Q1–Q9 applied verbatim (feature §9).

## Notes the implementer MUST follow

1. Never use `Api::get`, `Client::request`, `request_text` or `Api::<PodMetrics>` for metrics — only the capped `request_stream` path; the pod GET may use `Api::get` (mapped errors).
2. Timeouts cover send **and** body read (B21).
3. No `tracing` of pod/ns/quantities/bodies; no `unwrap`/`expect`/`panic!`/`unsafe`; no new dependency (`k8s_openapi::serde_json` re-export only); no Zone A file; do not touch CS-08a/CS-06b-1 files.
4. `bindings.ts` regen only — must not drift. Do not start Step B.
5. Coding order: this change codes **after** CS-06b-1 and CS-08a (one worker at a time); Claude rebases the branch onto the integration branch first.

## Follow-ups (not blocking)

- Q5: shared capped GET helper (or a `kube_client` tracing filter) for the pod GET paths of CS-08a/CS-15/CS-17.
- Q3: request/limit in table tooltips.

Rebase note (Claude, 2026-11-13): rebased onto integration f7bf9e1 (CS-06b-1 + CS-08a merged); `git range-diff` 5e95635 = caa4bf1 (identical), then 8e126a6 only renumbers ui-shell references (CS-17 = §17; CS-06b-1 column mechanics = §15) — approval carried over. Step B may now be planned (CS-08a merged).

Rebase note 2 (Claude, 2026-11-13): rebased onto integration 5510717 (kube default-retry fix); `git range-diff` 8e126a6 = 99bf5bc — approval carried over.

VERDICT: APPROVED
Reviewed-Commit: 99bf5bccad0f37d9ea7de987c59d920dd40c918f

## Step A post-implementation security review (Claude, 2026-11-13)

security-reviewer (independent; the implementer-written `security-review-stepA.md` is not a review): **MERGE-OK** for Step A — no HIGH. The IPCs have no caller until Step B wires the 15 s poller, so the MEDIUMs are **mandatory before Step B merges**:
- **M1:** 4xx/5xx metrics bodies are collected uncapped (and `debug!`-logged) inside kube's `handle_api_errors` before `request_stream` returns — `take(cap+1)` only bounds 2xx. Timeout still bounds time, not bytes. Fix = `Client::send` + own capped error-body read (needs `http-body-util` as a direct dependency → maintainer decision), or document the limit and correct the module comments (`metrics.rs` ~63-68, ~1078-1080 "Nothing here reaches tracing" is wrong for the error path).
- **M2:** the 2000-item cap is applied after full deserialization — `{"items":[{},{},…]}` < 8 MiB inflates to ~0.5 GB. Fix without deps: bounded `SeqAccess` visitor (`IgnoredAny` beyond cap) for `items` and `containers`, + acceptance test (`{} × 100000` → `truncated`).
- **LOW (fix with Step B):** L1 a present-but-unparseable quantity is summed as missing → totals must become `None`; L2 return normalized `ts.to_string()` not the raw timestamp; L3 far-future sample timestamps (> ~300 s) → `InvalidResponse`; L4 `RefreshGate` NaN floor disables throttling — guard with `Number.isFinite`; L5 `connected()` echoes `clusterId` unescaped (also pre-existing in `commands.rs`/`logs.rs`); L6 add a body-phase slow-loris test.

## Gate B — Step B design review (Claude, 2026-11-13)

Reviewed: `feature.md` Step B items + `ui-ux.md` addendum B.1–B.9 (commit `47aaa6b`) against design.md §Bước B (frozen, `ee803fe`, `f2eb0c4`, `b5ec78b`) and the 81 Step B tests (listScope 7, usePodUsageList 18, PodsTable.usage 13, PodsUsageTable 16, InspectorView.usage 21, App.usage 6).
- Mockups cover every state (available, unavailable/no metrics-server, stale, partial/missing figure "—" + reason, truncated, error + Retry, loading); roles/captions pinned; text-only rendering; every number carries source + sample time (DECISIONS #30).
- Rulings decided: Q7 columns hidden + one notice until the scope was ever available; Q10 notice dismissed per scope; Q11 keep polling every 15 s while unavailable; Q12 inspector usage loads after describe, no auto-refresh (each `podUsage` also GETs the pod — uncapped `Api::get`, ipc-contract §20.8); S1–S4 superseded items accepted. Q3 request/limit tooltip stays a follow-up. GUI evidence deferred (DECISIONS #32).
- Implementer: Zone C only (no Rust/IPC/deps); `App.tsx` limited to the three edits in design.md; old InspectorView/App tests must stay green unchanged — if the fake-timer flush-depth tests fail only on flush depth, escalate (do not edit tests).

VERDICT: APPROVED
Reviewed-Commit: 7af996b3e0275573e091187a6525c2ba71add42d
Rebase note (Claude, 2026-11-13): Step B rebased onto integration b403fce (DECISIONS #33 docs); range-diff 47aaa6b = 7af996b; Gate B approval carried over. Step B is Zone C only (no IPC/Rust/deps) — security-reviewer not required; Claude reviewed the App.tsx diff (3 edits) and the RefreshGate-paced poller (single in-flight, 15 s auto, 1 s manual floor, paused when hidden).
