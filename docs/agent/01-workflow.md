# Task workflow (OpenSpec-based)

Every task = one **OpenSpec change** in `openspec/changes/<change-id>/` (created by the planner — Claude subagent `task-planner`):

- `proposal.md` — why
- `design.md` — frozen interfaces (Rust/TS signatures), Zone (A/B/C), implementer, mini threat model (Zone A/B), **Evidence plan**
- `tasks.md` — exact allowed files, check commands, Definition of Done
- `specs/` — spec deltas
- `feature.md` — **feature description** (user-visible behaviour, flows, states, errors, out of scope). Mandatory for every change.
- `ui-ux.md` — **UI/UX description** (layout, components, every state, keyboard/a11y, mockup). Mandatory when the change touches `ui/`.
- `design-review.md` — written by **Claude Opus** (reviewer, never the planner): findings + `VERDICT: APPROVED | CHANGES REQUIRED` + `Reviewed-Commit: <sha>`.

`feature.md`/`ui-ux.md` are written by the **planner in the same pass** as proposal/design/tasks and the failing acceptance tests (DECISIONS #46). Templates: `docs/agent/templates/feature.md`, `docs/agent/templates/ui-ux.md`.

## Spec gate G1 (DECISIONS #28, #46) — no approved design, no code

1. **Spec pass:** the planner writes everything in **one pass** — proposal, design (frozen interfaces), tasks, spec deltas, `feature.md` (+ `ui-ux.md` if `ui/` is touched), the failing acceptance tests, and open questions each with a recommended answer. Grounded in the committed acceptance tests, `docs/vi/design/ui-shell.md` and `docs/vi/design/ipc-contract.md`. There is no separate designer stage.
2. **Review:** Claude Opus answers the open questions and edits the docs in **one commit** (the edit commit). For **Zone A/B** the `security-reviewer` then reviews the **design** (threat model + frozen interfaces) at that commit, before any code is written. Only after it approves does Opus write `design-review.md` in the **next commit**, with `VERDICT`, `Reviewed-Commit: <sha of the edit commit>` and, for Zone A/B, a line `Security-Design-Review: APPROVED (<model>)`. `VERDICT: APPROVED` MUST NOT be written for a Zone A/B change without that line. (A commit cannot contain its own SHA, hence two commits.)
3. A doc that contradicts committed acceptance tests or frozen interfaces is a **blocking spec issue** (replan the change) — never approved, never "fixed" by the implementer.
4. **Approval is bound to a commit:** `Reviewed-Commit` = the last commit touching `feature.md`, `ui-ux.md`, `design.md` or `specs/` of the change. Any later edit to those voids the approval until Claude Opus re-approves the diff and updates `Reviewed-Commit` (delta review of the diff, not a full re-review); for Zone A/B the delta re-approval includes the `security-reviewer`. `tasks.md` and the acceptance tests are not in the binding: `tasks.md` checkboxes are ticked during the build, and committed acceptance tests are protected by test-integrity (`just guard`).
5. **Build:** implementers start only when `design-review.md` says `VERDICT: APPROVED` and the SHA matches. Only Claude Opus (the reviewer) writes `design-review.md`; the planner, implementers and any `ai/oc/*` agent MUST NOT create or edit it. Enforcement today is the maintainer's local worker script (outside the repo); in-repo enforcement (Zone A protection of `design-review.md` + CI SHA check) is a planned follow-up. The approved docs are part of the spec: behaviour not described there is out of scope.

## Review gate G2 and fix rounds (DECISIONS #46)

- Code review happens **once, on the diff of the whole change**. Zone A/B additionally get the `security-reviewer`, which runs the full code checklist of `03-security.md` on the whole-change diff **and** checks conformance to the design approved at G1. The G1 design review reduces rework; it never replaces or narrows the G2 code review.
- **Non-blocking between slices:** a slice whose verifier passed does not wait for review before the next slice starts; findings become fix tasks in the queue. **Exceptions (blocking):** a slice that defines interfaces later slices depend on (Zone B: the blocking review includes the `security-reviewer`), and anything in Zone A.
- **At most one fix round:** BLOCKER/HIGH are fixed and only the fix diff is re-reviewed. MED/LOW/NIT and accepted residuals are recorded in the hardening change (CS-H2), not a new round. The list of accepted residuals MUST be included in the first review prompt.
  - **Fail closed:** the cap bounds review rounds, not severity. A change with any open BLOCKER/HIGH (including one found in, or left by, the fix diff) MUST NOT enter the merge train — stop and escalate to the maintainer (replan or split).
  - Only the maintainer accepts a residual; each accepted residual is listed with its source (DECISIONS row or prior review id). The `security-reviewer` may still raise an accepted residual when the change alters its exposure.
  - The severity of a `security-reviewer` finding is never downgraded by the author or the code reviewer. Every finding deferred to CS-H2 is recorded there with change id and `file:line`.
- None of this relaxes Zone A authorship/review (DECISIONS #41: Opus writes, `security-reviewer` on Fable approves), CI gates, `just guard`, test-integrity, or the requirement of `security-reviewer` approval before merging any Zone A/B change.

## Acceptance-test pins: contract, not structure

- Acceptance tests MUST NOT pin counts or exhaustive lists (command-registry size, keybinding tables) **unless the exhaustive list itself is the security contract** — e.g. Tauri capability allow-lists and agent-forbidden sets stay pinned exactly. Security contracts include at least Tauri capability/permission allow-lists, CSP, the IPC command allow-list, agent-allowed/forbidden command sets, redaction key lists, and anything in a Zone A test file; when in doubt it is a security contract.
- Otherwise assert invariants: unique ids, correct prefix, item X present / item Y absent.
- Implementers MUST NOT edit existing frozen tests to fit this rule. Changing a pin is still a planner/Claude action under the test-integrity rules. Loosening or removing an existing exact pin on a security contract requires Claude Opus + `security-reviewer` approval and `integrity-ack`, never the planner alone.

## Slices and parallel lanes

- About **2–3 slices per change**; a slice is a checkpoint commit for the verifier, not a review unit.
- Zone A work is split into its **own small change** that MUST pass G2 (`security-reviewer` on Fable approves) before any slice depending on it starts.
- **One writer per worktree.** Worktrees may share one cargo target dir; `CARGO_BUILD_JOBS=2`.
- At most **2 Rust workers + 1 UI worker** at a time. The UI lane verifier runs `just ui-check` and `just guard`; the slice fails if its diff contains any path outside `ui/` and the change's `openspec/changes/<id>/` dir, or contains `ui/src/lib/bindings.ts`, `ui/package.json` or `ui/pnpm-lock.yaml` — such a slice belongs to the Rust lane. A UI-lane change is still covered by `just check` in the merge train and by CI before merge; rule 4 applies at change level.
- Changes touching the same hot files (`ui/src/App.tsx`, the command registry, `ui/src/lib/bindings.ts`, `docs/vi/TASKS.md`) MUST NOT run in parallel.

## Keep the queue running (DECISIONS #47)

- The lane queue MUST NOT sit idle while eligible work exists. Every Claude Opus turn (interactive or headless tick) checks `queue.sh status` and whether a queue process is alive before other work.
- **Stopped row (rc != 0):** in the same turn, triage it, then either fix/ack and record the outcome (append `lane|wt|change|slice|0|<date>` with the accepting commit to `logs/queue.done`, or delete the row's line to re-run it), or move the row to `hold` with a reason. Never leave a lane blocked on a row that is already resolved.
- **Lane out of rows:** refill it at once with the next Zone C/B slice that has committed red tests and an approved G1. If no slice has red tests yet, start the planner (Sonnet) red-test pass now so rows exist. Zone A is still never queued; Opus writes it in parallel.
- After any fix or refill, restart the queue immediately (`nohup bash queue.sh run </dev/null >>logs/queue.out 2>&1 &`).
- The queue may be empty only when all remaining work is Zone A, waits on the maintainer (design, principle, push) or is on `hold` with a stated reason; write that reason in `STATE.md`.
- This does not relax any DECISIONS #46 gate (fail closed, one fix round, G1/G2, Zone A authorship and review).

## Parallel docs lane (DECISIONS #48)

- Spec/plan/design work (Sonnet task-planner, G1) does not build, so it is NOT limited by the 2 Rust + 1 UI code lanes.
- Opus runs up to 4 planners in parallel, each in its own worktree and branch cut from the integration branch.
- Planners never edit `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts` or Zone A files; Opus updates TASKS.md when it accepts the result.
- Goal: keep 1-2 CS with approved G1 and committed red tests waiting at all times, so code lanes never run dry (#47).
- New UI mockups are batched for maintainer design approval.

## Typed job queues (DECISIONS #49)

- The scheduler is `k8x-wt/jobs.sh run|status|check` reading `k8x-wt/jobs.tsv`; it replaces the lane-only `queue.sh` (#46).
- Row: `type|id|wt|change|base|zone|deps|cond|model|note` (`-` = empty).
- Executed types and caps: `plan` 4 (Sonnet planner, brief in `k8x-wt/briefs/`), `rust` 2, `ui` 1, `e2e` 1 (runs alone).
- `zonea`, `g2`, `merge` are never run headless; `status` shows them READY for Opus. Opus closes them by appending `<type>|<wt>|<change>|<id>|0|<date>` to `logs/queue.done`.
- `maint` rows list what waits on the maintainer (design, principle, push), so an idle queue always has a visible reason.
- Start conditions: `deps` (listed ids PASS), `g1` (design-review `VERDICT: APPROVED` and design files unchanged since `Reviewed-Commit`), `red` (base commit is an ancestor of the worktree HEAD). Zone A rows of an executed type are rejected. One writer per worktree for every type.
- A failed job blocks only its dependents (`BLOCKED by <id>`); triage it in the same turn (#47). #46 gates still apply.
- **Merge train:** 2–3 change branches that passed G2 and are green are merged into the integration branch, then **one** `just check` + integration run; on red, bisect by branch.

## Lifecycle

```
openspec change created (acceptance tests committed, currently FAILING)
  → G1: planner one-pass spec (+ feature.md/ui-ux.md, open questions)
        → Claude Opus design-review.md APPROVED (Zone A/B: security-reviewer on the design)
  → branch ai/oc/<change-id> (OpenCode) | ai/cc/<change-id> (Claude) | feat/... (human)
  → build slices: implement ONLY files listed in tasks.md, behaviour per approved feature.md/ui-ux.md;
        verifier per slice: just check (+ just ui-check if ui/, + just it <name> if kube-touching);
        UI lane: just ui-check + just guard
  → just guard   (zone-guard + test-integrity vs origin/main)
  → G2: one review of the whole-change diff (Zone A/B: + security-reviewer),
        at most one fix round, then just guard again
  → merge train into integration branch (one just check + integration run)
  → capture evidence (04-evidence.md)
  → PR using .github/pull_request_template.md (AI disclosure + Zone + security checklist + Evidence)
  → CI gates → PR-Agent review → Claude review (ai/* or Zone A/B) → maintainer merges
    (solo maintainer, DECISIONS #6: no required approval yet — required checks + Claude review instead;
     CODEOWNERS approval becomes required once a second maintainer joins)
  → squash merge → openspec archive <change-id>
```

## Rules

1. **No change, no code. No approved design (G1), no code.** If `openspec/changes/<id>/` for your task is missing or ambiguous, or `design-review.md` is missing / not `APPROVED` / bound to an older commit of `feature.md`/`ui-ux.md`/`design.md`/`specs/`, stop and report — do not invent scope. No merge without G2 review, CI gates and `just guard`.
2. **Worktree isolation:** one change = one worktree/branch. Never commit to `main`, never `git push` (humans/CI only).
3. **Escalation:** CI fails twice on the same task, or the task requires touching Zone A → stop and report (OpenCode hands over to Claude `implementer`/human). Never retry-loop, never weaken tests/lints.
4. **Before reporting done:** run `just check` + `just guard`, paste summarized output into the PR (template section "Kết quả kiểm tra").
5. **Session limits:** respect configured time/step/cost budgets.

## Commits

Conventional Commits (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`), scope = crate or `ui`, plus the mandatory trailer:

```
AI-Assisted: <tool>/<model>      # e.g. opencode/<model>, claude-code/claude-sonnet
```

`Co-Authored-By:` may be added in addition, never instead.
