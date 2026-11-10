# Task workflow (OpenSpec-based)

Every task = one **OpenSpec change** in `openspec/changes/<change-id>/` (created by the planner — Claude subagent `task-planner`):

- `proposal.md` — why
- `design.md` — frozen interfaces (Rust/TS signatures), Zone (A/B/C), implementer, mini threat model (Zone A/B), **Evidence plan**
- `tasks.md` — exact allowed files, check commands, Definition of Done
- `specs/` — spec deltas

## Lifecycle

```
openspec change created (acceptance tests committed, currently FAILING)
  → branch ai/oc/<change-id> (OpenCode) | ai/cc/<change-id> (Claude) | feat/... (human)
  → implement ONLY files listed in tasks.md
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

1. **No change, no code.** If `openspec/changes/<id>/` for your task is missing or ambiguous, stop and ask — do not invent scope.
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
