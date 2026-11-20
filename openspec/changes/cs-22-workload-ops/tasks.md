# CS-22 — Tasks

> Routing (design §0): **22-0** Claude Opus (docs, Zone A) + Fable review · **22-1/22-2** Sonnet (or OpenCode for 22-1) ·
> **22-3 drain** Sonnet, Opus review + `security-reviewer` · **22-4/22-5** OpenCode/Qwen after the design gate (DECISIONS
> #28) · **22-6** after CS-21 merges. Slices are sequential: 22-1 → 22-2 → 22-3 (backend), then 22-4 → 22-5 (UI).
> One branch per slice, stacked: `ai/oc/cs-22-1-rollout`, `ai/cc/cs-22-2-ops`, `ai/cc/cs-22-3-drain`,
> `ai/oc/cs-22-4-ui`, `ai/oc/cs-22-5-drain-ui`. No Zone A **code** anywhere; if a task seems to need
> `crates/k8x-app/capabilities/*`, `client.rs`, `auth/*`, `justfile` or `zones.toml`, STOP and escalate (Opus + Fable slice).
> Interfaces, constants, wire shapes and pinned strings in `design.md` are FROZEN. Acceptance tests are READ-ONLY.
> Escalate after 2 CI failures. Never `git push`, never commit to `main`.

## Before any code
- [x] **Design gate (22-4/22-5 only, DECISIONS #28):** designer (OpenCode, docs only) writes `feature.md` + `ui-ux.md`
      (rollout panel, undo dialog, cordon/uncordon buttons incl. denied/unverified states, **drain dialog mockup**:
      preview list with dispositions + PDB badge, blocker hints, option checkboxes (re-prepare on toggle), typed phrase,
      progress list, Cancel, final summary, focus order/return). Claude writes `design-review.md`
      (`VERDICT: APPROVED` + `Reviewed-Commit`). Backend slices 22-1..22-3 do **not** wait for the gate.
- [x] At the gate opening the planner commits `test(cs-22): evolve registry [red]` (design §4.2) and the component /
      App-wiring acceptance tests (`RolloutPanel`, `NodeActions`, `DrainDialog`, `App.workload.test.tsx`).
      Done 2026-11-19 (B7 resolved: evolve-registry [red] + `registry.workload.test.ts` + `App.workload.test.tsx`);
      the `DrainDialog` test stays with slice 22-5 (not part of the 22-4 gate).
- [x] Maintainer answers the open questions in `proposal.md` (recommendations are the defaults).
      Ruling recorded 2026-11-16 in proposal "Đã chốt" (drain Confirm-only overrides Q1 typed phrase; design D11 updated).

## 22-0 — spec-owner docs (Zone A docs; Claude Opus, Fable review)
Allowed: `docs/agent/03-security.md` (one line, design §0), `docs/vi/DECISIONS.md` (new decision row after the maintainer
answers Q1/Q2/Q4, if any answer deviates from the defaults). Nothing else.

## 22-1 — rollout status / history (Zone B)
Allowed files:
- `crates/k8x-kube/src/rollout.rs` — stub → implement (design §3.1); private helpers in the same file.
- `crates/k8x-app/src/workload.rs` (new) — commands `workload_rollout_status`, `workload_rollout_history`.
- `crates/k8x-app/src/lib.rs` — `mod workload;` + command registration only.
- `ui/src/lib/bindings.ts` — `just gen-types` output only (never CR-only noise: `git diff --ignore-cr-at-eol`).
Do NOT edit: `crates/k8x-kube/src/{discovery,manifest}.rs` (reuse `fetch_capped`, `sanitize_capped`).
Verification: `cargo nextest run -p k8x-kube -E 'binary(rollout)'` → all green · `just check && just guard`.

> **22-1 status (2026-11-19, commits f6cfec7 + 002e115):** rollout 14/14 green (red baseline: 12 acceptance not green),
> CS-12 mutation 27/27 untouched-green, fmt/clippy/deny/gen-types clean, bindings +112/−1 no CR noise.
> `just check` NOT green — B1: CS-23 READ-ONLY `window_f1_guard.rs` `f1_command_inventory_is_exact` needs
> planner/Claude to classify `workload_rollout_status`/`workload_rollout_history` in `RESOLVED` (precedent 326acf6);
> B2: 22-2 (15) + 22-3 (16) acceptance stubs red by design (stacked slices). `BASE_REF=73f3075 just guard` exit 1
> only from the pre-existing CS-25 `#[allow(dead_code)]` finding (24955c1, merged 99d7dbd); slice-only integrity
> vs a457be6 = OK. One documented deviation: `#[specta(type = u32)]` on `MutationAction::Undo.revision`
> (mutation.rs, CS-05 precedent; wire unchanged) — gen-types was broken at base without it.
> Evidence: `evidence/EVD-cs-22-workload-ops-1.txt`. DoD left unticked until B1 resolved.

## 22-2 — undo, cordon / uncordon, `ops_access` (Zone B + 1 Zone C file)
Allowed files:
- `crates/k8x-kube/src/mutation.rs` — implement the stubbed `Undo` / `Cordon` / `Uncordon` arms, `supports`,
  `validate`, `ops_access` (design §3.2/§3.3, D1–D4); add `WireKind` variants + private helpers. **Existing signatures,
  constants and CS-12 behaviours do not change** (`tests/mutation.rs` stays green untouched).
- `crates/k8x-kube/src/rollout.rs` — only to share private-to-crate helpers (`pub(crate)`) for the history LIST.
- `crates/k8x-app/src/workload.rs` — add `workload_ops_access`.
- `crates/k8x-app/src/mutation.rs` — only the three `action_name` arms already stubbed (logging token).
- `crates/k8x-app/src/lib.rs` — command registration only.
- `ui/src/lib/bindings.ts` — `just gen-types` output (adds the 3 `MutationAction` variants — **known drift**: the
  red commit deliberately did not regenerate it).
- `ui/src/lib/mutation/mutation.ts` — **only** the exhaustive `switch`es that the new `MutationAction` variants break
  (`requiredPhrase`, `planSummary`, `blastRadius`, `doneText`; undo/cordon/uncordon ⇒ no phrase, summaries per design
  §4.1, done text `Undone` / `Cordoned` / `Uncordoned`). No behaviour change for existing actions
  (`mutation.test.ts` stays green untouched).
Verification: `cargo nextest run -p k8x-kube -E 'binary(workload_ops) | binary(mutation)'` (all green) ·
`just ui-check` · `just check && just guard` · `just it "-E 'test(e2e_kind_workload)'"` (kind).

> **22-2 status (2026-11-19, commits d555a73 + 8439f5a + 7651ec9):** workload_ops 18/18 green (red baseline:
> 15 acceptance not green), CS-12 mutation 27/27 untouched-green, 22-1 rollout 14/14 still green (59/59 combined),
> mutation.test.ts 9/9 untouched-green, fmt/clippy/deny/gen-types clean, bindings +27/−0 no CR noise, slice-only
> zone-guard zoneA=0 + test-integrity OK vs 53f54b1. `just check` NOT green — B1': CS-23 READ-ONLY
> `window_f1_guard.rs` `f1_command_inventory_is_exact` needs planner/Claude to classify `workload_ops_access` in
> `RESOLVED` (precedent IA-22-1-a / 53f54b1, count 26→27); B2: 22-3 drain (16) stubs red by design (workspace
> 1076 run, 17 fail = exactly B1'+B2). `just ui-check` NOT green — B4: `MutationDialog.tsx` confirmLabel/executingLabel
> TS2366 ×2 is OUT of the 22-2 allowlist (only mutation.ts is listed; EVD-1 §6 claim wrong — planner ruling needed,
> left untouched); B5: 22-4 workload.test.ts (10) red by design (1877/1887 pass, eslint clean).
> `BASE_REF=73f3075 just guard` exit 1 only from the pre-existing CS-25 `#[allow(dead_code)]` finding (24955c1,
> merged 99d7dbd). `just it` not run per dispatch. Evidence: `evidence/EVD-cs-22-workload-ops-2.txt`.
> DoD left unticked until B1'/B4 resolved.

## 22-3 — drain (Zone B)
Allowed files:
- `crates/k8x-kube/src/drain.rs` — stub → implement (design §3.4, D6–D10); private helpers in the same file.
- `crates/k8x-kube/src/mutation.rs` — **additive only**: `pub(crate)` capped sender(s) for the eviction POST / node
  PATCH and one `WireKind` variant; no change to any existing signature or behaviour.
- `crates/k8x-app/src/workload.rs` — `node_drain_prepare`, `node_drain_execute` (Channel), `node_drain_cancel`.
- `crates/k8x-app/src/state.rs` — `pub drains: Arc<k8x_kube::drain::DrainSession>` (+ `Default`) only.
- `crates/k8x-app/src/lib.rs` — `DrainSession::close_window` next to the CS-12 `stop_window_mutation_confirms` calls
  (both) + command registration.
- `crates/k8x-app/src/commands.rs` — `DrainSession::close_cluster` next to the CS-12 `stop_cluster_mutation_confirms`
  calls only.
- `ui/src/lib/bindings.ts` — `just gen-types` output only.
Verification: `cargo nextest run -p k8x-kube -E 'binary(drain)'` (all green) · **run the kind probe**
`just it "-E 'test(e2e_kind_drain)'"` BEFORE asking for review (design R5) · `just check && just guard`. The kind node is
never drained by any test.
Security: `security-reviewer` + Opus review on the diff; MARKER tests prove no server message/annotation leaks.

> **22-3 status (2026-11-19, commits f4f78c0 + aa89839):** drain 11/18 green (red baseline: 16 acceptance
> not green); the 7 failures are ALL **B6 (NEW)**: kube-client 5.0.0 `Config::default_retry=true` installs an
> internal 429/503/504 retry layer on test clients (`support::conn_for` uses `Config::new` without disabling
> it; production auth/mod.rs:229 sets it false), which consumes the fake's seq routes ("first entry = dry-run,
> rest = execute") and hangs always-429 routes in backoff. Planner fix = ONE line in READ-ONLY
> `tests/support/mod.rs::conn_for`: `config.default_retry = false;` (precedents: tests/no_default_retry.rs,
> pod_metrics.rs:772). No in-allowlist workaround exists; retry/cancel/timeout logic implemented per D8/D9 but
> unverified until the fix. CS-12 mutation 27/27 + rollout 14/14 + workload_ops 18/18 untouched-green (59/59),
> fmt/clippy/deny/gen-types clean, bindings +179/−0 no CR noise, slice-only zone-guard zoneA=0 +
> test-integrity OK vs c9f2f28. `just check` NOT green — **B1''**: READ-ONLY `window_f1_guard.rs`
> `f1_command_inventory_is_exact` needs Opus to classify `node_drain_prepare`/`node_drain_execute` in RESOLVED
> and `node_drain_cancel` in OWNER_ONLY (27→30; precedents IA-22-1-a/IA-22-2-a); workspace 1076 run, 8 fail =
> exactly B1''+B6. **D-22-3-a deviation (ratification needed)**: the CS-12 hook calls live in `lifecycle.rs`
> (CS-23-2b), not lib.rs/commands.rs as written above, and `window_lifecycle_guard.rs` pins lib.rs to delegate —
> the 2 drain hook lines are in lifecycle.rs (outside the allowlist), helpers in the allowed workload.rs;
> commands.rs untouched. `just ui-check`: tsc/eslint clean, vitest 1877/1887 (10 = B5 22-4 stubs by design).
> `BASE_REF=73f3075 just guard` exit 1 only from pre-existing B3 (CS-25 dead_code, acked). `just it` NOT run
> per dispatch — **R5 kind probe REQUIRED before G2/merge**. Evidence: `evidence/EVD-cs-22-workload-ops-3.txt`.
> DoD left unticked until B6 + B1'' resolved and D-22-3-a ratified.

## 22-4 — UI: rollout panel, undo, cordon / uncordon (Zone C) — after the design gate
Allowed files:
- `ui/src/lib/workload/workload.ts` — stub → implement (design §4.1) except `executeDrain` (22-5).
- `ui/src/components/workload/*` (new): `RolloutPanel.tsx`, `UndoDialog.tsx`, `NodeActions.tsx` + implementer tests
  `*.test.tsx` (names per approved `ui-ux.md`).
- `ui/src/components/ResourceTable.tsx` — additive toolbar slot/props only (absent ⇒ unchanged render).
- `ui/src/components/mutation/MutationDialog.tsx` — only if reusing its shell requires an additive prop.
- `ui/src/lib/commands/registry.ts` — append `resource.rolloutUndo`, `resource.cordon`, `resource.uncordon`,
  `resource.drain` LAST (design D12); `ui/src/App.tsx` — handlers + modal wiring only.
- `ui/src/lib/bindings.ts` — NOT edited by hand.
Verification: `pnpm -C ui exec vitest run src/lib/workload src/components/workload` · `just ui-check` · `just guard`.

> **22-4 status (2026-11-19, commits b2ca267 [red] + 3916910 [green]):** in-allowlist work COMPLETE —
> workload.ts adapter (§4.1, except executeDrain = 22-5) acceptance 10/10 green (B5 resolved);
> RolloutPanel/UndoDialog/NodeActions+CordonDialog implementer tests 25/25 green (red baseline 24 fail /
> 1 green-by-design); MutationDialog additive `ops` prop + ResourceTable additive `sidePanel` prop
> (absent ⇒ unchanged render; CS-12 suites untouched-green). `just ui-check` EXIT=0: tsc/eslint clean,
> vitest 213 files / 1912/1912. `BASE_REF=73f3075 just guard` exit 1 only from pre-existing B3 (CS-25
> dead_code, acked IA-22-2-a); slice-only guard vs 5c8c2ac: changed=9 zoneA=0 zoneB=0, test-integrity OK.
> **B7 (NEW, planner-owned):** the gate-opening `test(cs-22): evolve registry [red]` commit (design §4.2,
> checkbox above) was never made — merged READ-ONLY pins (registry.test.ts exact mutating 7-id list L45–53,
> exact agent-forbidden 11-id list L188–200, openSettings length-3 L208; registry.sidebar.test.ts
> toggleSideBar length-2 L19; newWindow.test.ts newWindow length-1 L32–33) redden on any append, and
> `CommandId` blocks App handlers until the ids exist. registry.ts + App.tsx wiring therefore NOT done
> (no in-allowlist workaround; evolving merged tests is planner-owned). Remaining: evolve [red] → append
> 4 D12 commands LAST → App handlers/modal wiring → design-review web demo. Evidence:
> `evidence/EVD-cs-22-workload-ops-4.txt`. DoD left unticked until B7 resolved.
>
> **B7 RESOLVED (2026-11-19, planner):** gate-opening tests committed (see IA-22-4-a..f below). READ-ONLY for the
> worker: `ui/src/lib/commands/{registry,registry.goto,registry.sidebar,newWindow}.test.ts`,
> `ui/src/lib/commands/registry.workload.test.ts` (new), `ui/src/App.workload.test.tsx` (new). Expected red before
> the worker's registry.ts + App.tsx work: 15 tests = registry.test.ts 3, registry.goto 1, registry.sidebar 1,
> newWindow 1, registry.workload 4, App.workload 5. Everything else stays green (full vitest: 1906 pass; one
> `RolloutPanel` poll test is timing-flaky under full-suite load, green in isolation). Remaining for the worker:
> append the 4 ids LAST in `registry.ts` (D12 flags/args), App handlers (`unavailable` with no cluster/stale tab,
> `failed` on unsupported target) + rollout panel / Undo / Cordon dialog wiring, close on cluster switch.
>
> **22-4 RERUN status (2026-11-20, commit b25c7bc [green]):** B7 resolved ⇒ remaining work COMPLETE.
> registry.ts: 4 D12 ids appended LAST (30→34; mutating, agent-forbidden, clusterConnected, Resource, no key,
> no CLI; rolloutUndo ⇒ TARGET_ARGS, node cmds ⇒ closed NODE_ARGS {name} OBJECT_NAME_PATTERN maxLength 253;
> titles per OQ-22-4-b: "Undo Rollout…"/"Cordon Node…"/"Uncordon Node…"/"Drain Node…"). App.tsx: handlers +
> modal wiring only — rollout panel docked beside the anchor main-zone tab (430 px, hides on other-tab focus),
> Confirm-only Undo/Cordon dialogs on the CS-12 ops shell, RolloutButton/NodeActions toolbar (source "menu",
> nodes unschedulable=null ⇒ cordon+uncordon+drain), CS-12-pattern refusals, cluster-switch close effect +
> render-time guard, reloadToken bump after undo. `resource.drain`: NO handler (OQ-22-4-a accepted option) —
> dispatch answers `unavailable` until 22-5. Red baseline re-verified LIVE at f6ac6f5: exactly 15 fail / 41 pass
> (56) across the 6 evolved/new files (planner prediction exact). Acceptance registry.workload 5/5 +
> App.workload 5/5 green; evolved pins green (registry.test 30, goto 4, sidebar 5, newWindow 7); workload
> adapter + components 35/35 untouched-green. `just ui-check` EXIT=0: tsc/eslint clean, vitest 215 files /
> 1922/1922. `BASE_REF=ba40e9e just guard` EXIT=0: changed=9 zoneA=0 zoneB=0, test-integrity OK (B3 pre-dates
> this base). Implementer commit touches NO test file; bindings.ts untouched; no new deps. `just check` NOT
> run — UI lane per dispatch (DoD line 1 left unticked for that reason). Web demo (design-review.md line 23)
> now unblocked — designer/reviewer step before merge. Evidence: `evidence/EVD-cs-22-workload-ops-5.txt`.

## 22-5 — UI: DrainDialog (Zone C) — after 22-3 and the design gate
Allowed files: `ui/src/components/workload/DrainDialog.tsx` (+ test), `ui/src/lib/workload/workload.ts`
(`executeDrain` with the `Channel`, replace hand-written wire types by generated ones), `ui/src/App.tsx` wiring only.
Verification as 22-4.

> **22-5 status (2026-11-20, commits b4d9911 [red] + 3920cce [green]):** in-allowlist work COMPLETE.
> DrainDialog.tsx (options+preparing → preview → progress → summary/error per approved ui-ux §5/§6,
> Confirm-only, new prepare on every option change, execute = {clusterId,drainId}, Esc inert during a
> run, node stays cordoned) + implementer tests 19/19 green (red baseline re-verified LIVE at b4d9911:
> 19 fail / workload.test.ts 10 pass). workload.ts: executeDrain Channel adapter (CS-15 pattern,
> onmessage before invoke, IpcError verbatim, mock rejects) + hand-written wire types replaced by
> generated `_Serialize` aliases (no field changes; bindings.ts read-only). App.tsx wiring only:
> `resource.drain` handler + DrainDialog modal (clusterName from context list Q13, cluster-switch
> close + render-time guard, Uncordon… swap Q11). Acceptance untouched-green: workload.test.ts 10/10,
> registry.workload 5/5, App.workload 5/5; 22-4 components 25/25. `just ui-check` EXIT=0: tsc/eslint
> clean, vitest 216 files / 1941/1941. `BASE_REF=73f3075 just guard` exit 1 ONLY from pre-existing B3
> (CS-25 dead_code, acked IA-22-2-a); slice-only `BASE_REF=8eb0bea just guard` EXIT=0: changed=4
> zoneA=0 zoneB=0, test-integrity OK. One implementer-test harness correction (DrainDialog.test.tsx
> Q7 `reject`: sync→async act to flush the promise-rejection microtask; assertions unchanged — not a
> planner acceptance test). `just check` NOT run — UI lane per dispatch (DoD line 1 left unticked).
> Web demo (design-review.md) unblocked — designer/reviewer step before merge. Evidence:
> `evidence/EVD-cs-22-workload-ops-6.txt`.
>
> **22-5 FIX ROUND 1 (2026-11-20, commit 2c72615, verifier VERDICT=FAIL):** MAJOR-1 fixed —
> DrainDialog.test.tsx focus asserts raced the passive `useEffect([phase])` focus (verifier: full-suite
> ui-check red 1/2 runs at 994cdb3; EVD-6 single-run claim superseded). The three phase-transition
> focus asserts (L466 prepare-failure alert — the finding's site; L386 Q7 reject alert; L367 cancelled
> summary — same race against the same effect) now `await waitFor(() => expect(document.activeElement)
> .toBe(node))`; assertions unchanged, implementer-owned test (22-5 "+ test"), DrainDialog.tsx untouched.
> `just ui-check` run TWICE consecutively: EXIT=0 both, 216 files / 1941/1941. Fix-only
> `BASE_REF=994cdb3 just guard` EXIT=0: changed=1 zoneA=0 zoneB=0, test-integrity OK.
> MAJOR-2 NOT fixable in CS-22: `BASE_REF=73f3075 just guard` EXIT=1 ONLY from pre-existing B3
> (CS-25 `#[allow(dead_code)]` service_port_forward.rs, 24955c1 via merge 99d7dbd, acked IA-22-2-a;
> no CS-22 commit touches that file) — per the finding itself, planner/human must attach the
> `integrity-ack` label at PR review or ratify a new guard base. Evidence:
> `evidence/EVD-cs-22-workload-ops-7.txt`.
>
> **22-5 FIX ROUND 2 (2026-11-20, verifier VERDICT=FAIL again — sole finding = round-1 MAJOR-2):**
> NO code change possible or made. Re-verified LIVE at 4cd5684: `BASE_REF=73f3075 just guard` EXIT=1
> with exactly ONE finding — the CS-25 `#[allow(dead_code)]` (24955c1 NOT an ancestor of base 73f3075;
> whole 833-line READ-ONLY CS-25 test file entered via integration merge 99d7dbd; `git log
> --full-history 73f3075..HEAD` on the file shows only CS-25 commits/merges). All three routes to a
> green guard are outside CS-22 authority: editing the file (outside allowlist + another change's
> READ-ONLY test, forbidden by the finding itself), INTEGRITY_ACK=true (the human PR label per
> guard.yml:33 — self-attaching = lách), or a new ratified BASE_REF (dispatch mandates 73f3075).
> `just ui-check` re-run EXIT=0: tsc/eslint clean, vitest 216 files / 1941/1941 (code identical to
> round-1 fix 2c72615). Second consecutive round failing on the same out-of-scope finding ⇒ STOP +
> escalate per dispatch rule 7. **Planner/human action required:** attach `integrity-ack` to the CS-25
> attribute at PR review, or ratify a guard base including merge 99d7dbd. Evidence:
> `evidence/EVD-cs-22-workload-ops-8.txt`. RESULT: BLOCKED.

## 22-6 — ObjectInspector header (Zone C) — **waits for CS-21 merge**
Allowed files: the CS-21 ObjectInspector header file(s) (additive slot), `ui/src/App.tsx` wiring. Not started until
`ai/cc/cs-21-nav-inspector` is merged into `ai/cc/p1-integration`; no CS-22 slice before it depends on CS-21 files.

## Files touched by the planner (this change's red commits)
- `openspec/changes/cs-22-workload-ops/{proposal,design,tasks}.md`, `openspec/changes/cs-22-workload-ops/specs/workload-ops/spec.md`
- `crates/k8x-kube/src/{rollout.rs,drain.rs}` (new stubs), `crates/k8x-kube/src/lib.rs` (`pub mod drain; pub mod rollout;`)
- `crates/k8x-kube/src/mutation.rs` (stub arms for the 3 new `MutationAction` variants + `OpsAccess`/`ops_access` stub)
- `crates/k8x-app/src/mutation.rs` (3 `action_name` arms so the app still compiles)
- `crates/k8x-kube/tests/{rollout.rs,workload_ops.rs,drain.rs}` (new acceptance tests)
- `crates/k8x-kube/tests/support/mod.rs` (additive: duplicate route keys answer successive requests in order, last repeats)
- `ui/src/lib/workload/{workload.ts,workload.test.ts}` (stub + acceptance test)

## Constraints
- No `unwrap()`/`expect()`/`panic!` in production paths; no `unsafe`; no new dependencies.
- Never log bodies, tokens, pod specs, annotations, server messages; static/token errors only.
- Every list/body capped, every request bounded by a timeout (design T7); `fetch_capped` for GETs.
- Never modify the user's kubeconfig, never take a context/cluster/kubeconfig parameter (DECISIONS #29/#34).
- Drain: Eviction API only; no `DELETE`, no uncordon, no re-list at execute, no `force` defaults.
- No keyboard shortcut and no agent path for any new action (`agentAllowed: false`).

## Red status
Verified on base `5f71a87` + the red commits:
- `cargo nextest run -p k8x-kube --locked` (whole crate) ⇒ 583 run, 540 pass, **43 fail** — exactly the new tests
  (rollout 12, workload_ops 15, drain 16); the rest of k8x-kube incl. CS-12 `mutation.rs` is green (540/540).
  The 7 green new tests are by design: 3 frozen-surface tests + 4 e2e that skip without `K8X_E2E`.
- `pnpm -C ui exec vitest run src/lib/workload` ⇒ **10/10 fail**; `tsc --noEmit` and eslint clean.
- `cargo fmt --all --check` and `cargo clippy -p k8x-kube -p k8x-app --all-targets --locked -- -D warnings` clean.
- Total **60 acceptance tests, 53 red** (Rust 50 / UI 10). CS-12 suites untouched.
- Convention in `tests/drain.rs`: a `seq(..)` route's FIRST entry answers prepare's dry-run of that pod/node,
  the rest answer execute. Every test binary must use every `support::Reply` variant (`Hang`) or clippy
  `-D warnings` fails on dead code — the new suites do (a hanging-server bound test each).

## Integrity acks (Opus rulings)
- **IA-22-1-a** (2026-11-19, Opus): `crates/k8x-core/tests/window_f1_guard.rs` (CS-23 READ-ONLY inventory)
  gains `workload_rollout_status` and `workload_rollout_history` in `RESOLVED` (count 24 -> 26). Semantic
  change required by the approved CS-22 design: 22-1 adds these two cluster-scoped `#[tauri::command]`s, and
  the inventory test turns red by design until they are classified. Both take `window: tauri::WebviewWindow`
  and call `resolve_cluster(` before `connected(`, so the stricter RESOLVED rules (F1 a) apply. No assertion
  was weakened.

## Definition of Done (per slice)
- [ ] Slice's acceptance tests green; `just check` + `just guard` green (+ `just ui-check` for UI slices)
- [x] No new `unsafe` / dependencies; existing CS-12 suites untouched and green
- [ ] Zone B/A diffs reviewed by `security-reviewer` (22-3 mandatory); Zone A docs (22-0) by Fable
- [ ] PR from template: AI disclosure + Zone + checklist + Evidence (`deferred (pre-demo)` for GUI, DECISIONS #32)
- [x] New action ⇒ command ID registered (no default keybinding by design); no new setting

> DoD note (22-4 rerun, 2026-11-20): lines 2 + 5 verified for 22-4 (EVD-5: no new deps/unsafe, CS-12 suites
> untouched-green in the 1922/1922 full run, 4 D12 ids registered LAST with no keybinding, no new setting).
> Line 1: 22-4 acceptance + `just ui-check` + `BASE_REF=ba40e9e just guard` green, but `just check` (cargo)
> NOT run — UI lane per dispatch; left unticked until a cargo lane runs it. Lines 3/4: reviewer/PR process
> steps (22-4 is Zone C; no push per rules).
>
> DoD note (22-5, 2026-11-20): lines 2 + 5 hold for 22-5 (EVD-6: no new deps/unsafe, CS-12 suites
> untouched-green in the 1941/1941 full run, `resource.drain` id already registered in 22-4 with no
> keybinding, no new setting). Line 1: 22-5 acceptance (DrainDialog 19/19) + `just ui-check` (216/1941) +
> slice-only `BASE_REF=8eb0bea just guard` (clean) green; `BASE_REF=73f3075 just guard` exit 1 only from
> pre-existing B3 (acked). `just check` (cargo) NOT run — UI lane per dispatch; left unticked until a cargo
> lane runs it. Lines 3/4: reviewer/PR process steps (22-5 is Zone C; no push per rules).

- **IA-22-2-a / R-22-2-b (Opus, 2026-11-19 headless tick):** 22-2 escalation B1'+B4 resolved.
  B1': `workload_ops_access` added to `RESOLVED` in `window_f1_guard.rs` (handler calls
  `resolve_cluster(` at workload.rs:124; count 26->27; additive classification, no assertion changed).
  B4: allowlist of 22-2 widened to `MutationDialog.tsx` — `confirmLabel`/`executingLabel` arms for
  undo/cordon/uncordon per ui-ux §3/§4 (Undo/Undoing…, Cordon/Cordoning…, Uncordon/Uncordoning…).
  B2/B5 (22-3 drain, 22-4 workload.test.ts) red by design; B3 = pre-existing CS-25 guard finding (acked).
  Verified: tsc 0, window_f1_guard 9/9, mutation vitest 20/20, eslint clean. 22-2 accepted.

- **IA-22-3-a (Opus, 2026-11-19 headless tick):** 22-3 escalation B6+B1''+D-22-3-a resolved.
  B6: `tests/support/mod.rs::conn_for` sets `config.default_retry = false` (matches production
  auth/mod.rs). That alone left 5 drain tests red: `drain_fake` appended default `created()` routes
  under the SAME keys as scripted ones, so the dry-run consumed the scripted 409/404/429 and the real
  eviction saw 201 (contradicting the tests' own "dry-runs also see 409/404" intent). Fix: defaults
  now fill only unscripted keys (last scripted reply repeats). No assertion changed.
  B1'': `node_drain_prepare`/`node_drain_execute` -> RESOLVED (call `resolve_cluster(`), 
  `node_drain_cancel` -> OWNER_ONLY (drain id, owner-checked by window label); RESOLVED 27->29.
  D-22-3-a ratified (provisional, maintainer batch): drain hook lines live in `lifecycle.rs` as
  pinned by CS-23 `window_lifecycle_guard.rs`; commands.rs untouched.
  Verified: workspace nextest 1076/1076, drain 18/18, window_f1_guard 9/9, clippy -D warnings +
  fmt clean. R5 kind/Kiri probe still REQUIRED before G2/merge. 22-3 accepted.

- **IA-22-4-a..f (planner, Sonnet, 2026-11-19 — B7 gate-opening, design §4.2/D12):** merged registry pins evolved
  for the 4 CS-22 commands appended LAST (`resource.rolloutUndo|cordon|uncordon|drain`; real count on this branch
  30 → 34 ids — there are no total-count pins, only position/list pins). Assertions only EXTENDED, never weakened:
  - **a** `registry.test.ts` exact mutating list: + the 4 ids after `resource.restart`.
  - **b** `registry.test.ts` exact agent-forbidden list: + the 4 ids after `workbench.newWindow`.
  - **c** `registry.test.ts` openSettings position: `length - 3` → `length - 7` (same id, 4 more appended after it).
  - **d** `registry.sidebar.test.ts` toggleSideBar position: `length - 2` → `length - 6`.
  - **e** `newWindow.test.ts` newWindow position: `length - 1` → `length - 5` (+ the last-4 order pin; test renamed
    "5th-from-last"); COMMANDS/COMMAND_IDS parallel-order invariant unchanged.
  - **f** `registry.goto.test.ts` agent-forbidden list: + the 4 ids after `workbench.newWindow`.
  `registry.goto.test.ts` has no count pin to change (dropped by IA cs-25-2); `keybindings.test.ts` needs nothing.

## Open questions (planner)

- **OQ-22-4-a** `resource.drain` has no App behaviour pinned in 22-4 (DrainDialog is 22-5); the 22-4 worker either
  registers a handler that returns `unavailable` until 22-5 or no handler (registry then answers `unavailable` too).
  Either is accepted by the gate; 22-5 owns the real tests.
- **OQ-22-4-b** Titles of the 4 commands are not pinned (design D12 gives ids/args/flags only); `when` is pinned to
  `clusterConnected` and category to `Resource` by analogy with CS-12 (`resource.delete|scale|restart`).
