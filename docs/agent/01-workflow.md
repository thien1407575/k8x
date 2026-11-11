# Task workflow (OpenSpec-based)

Every task = one **OpenSpec change** in `openspec/changes/<change-id>/` (created by the planner — Claude subagent `task-planner`):

- `proposal.md` — why
- `design.md` — frozen interfaces (Rust/TS signatures), Zone (A/B/C), implementer, mini threat model (Zone A/B), **Evidence plan**
- `tasks.md` — exact allowed files, check commands, Definition of Done
- `specs/` — spec deltas
- `feature.md` — **feature description** (user-visible behaviour, flows, states, errors, out of scope). Mandatory for every change.
- `ui-ux.md` — **UI/UX description** (layout, components, every state, keyboard/a11y, mockup). Mandatory when the change touches `ui/`.
- `design-review.md` — written by **Claude** (reviewer): findings + `VERDICT: APPROVED | CHANGES REQUIRED` + `Reviewed-Commit: <sha>`.

Templates: `docs/agent/templates/feature.md`, `docs/agent/templates/ui-ux.md`.

## Design gate (DECISIONS #28) — no approved design, no code

1. **Design phase:** a designer agent (OpenCode, docs only — no code, no cargo) writes `feature.md` (+ `ui-ux.md` if `ui/` is touched), grounded in `proposal.md`/`design.md`/`tasks.md`, the committed acceptance tests, `docs/vi/design/ui-shell.md` and `docs/vi/design/ipc-contract.md`.
2. **Review phase:** Claude reviews and writes `design-review.md`. A doc that contradicts committed acceptance tests or frozen interfaces is a **blocking spec issue** (replan the change) — never approved, never "fixed" by the implementer.
3. **Approval is bound to a commit:** `Reviewed-Commit` = the last commit touching `feature.md`/`ui-ux.md`. Any later edit to those files voids the approval (re-review).
4. **Build phase:** implementers start only when `design-review.md` says `VERDICT: APPROVED` and the SHA matches. Enforcement today is the maintainer's local worker script (outside the repo); in-repo enforcement (Zone A protection of `design-review.md` + CI SHA check) is a planned follow-up. Until then, an `ai/oc/*` agent MUST NOT create or edit `design-review.md`. The approved docs are part of the spec: behaviour not described there is out of scope.

## Lifecycle

```
openspec change created (acceptance tests committed, currently FAILING)
  → design phase: feature.md (+ ui-ux.md) → Claude design-review.md → APPROVED
  → branch ai/oc/<change-id> (OpenCode) | ai/cc/<change-id> (Claude) | feat/... (human)
  → implement ONLY files listed in tasks.md, behaviour per approved feature.md/ui-ux.md
  → just check (+ just ui-check if ui/, + just it <name> if kube-touching)
  → just guard   (zone-guard + test-integrity vs origin/main)
  → capture evidence (04-evidence.md)
  → PR using .github/pull_request_template.md (AI disclosure + Zone + security checklist + Evidence)
  → CI gates → PR-Agent review → Claude review (ai/* or Zone A/B) → maintainer merges
    (solo maintainer, DECISIONS #6: no required approval yet — required checks + Claude review instead;
     CODEOWNERS approval becomes required once a second maintainer joins)
  → squash merge → openspec archive <change-id>
```

## Rules

1. **No change, no code. No approved design, no code.** If `openspec/changes/<id>/` for your task is missing or ambiguous, or `design-review.md` is missing / not `APPROVED` / bound to an older commit of `feature.md`/`ui-ux.md`, stop and report — do not invent scope.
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
