# Security review — CS-H2-2 (guard runs base-ref scripts)

Reviewer: security-reviewer subagent (model fable), commit ce7c1f4.

VERDICT: APPROVE

- Both checkouts pinned to the repo-wide checkout SHA, `persist-credentials: false`, trigger `pull_request`, `contents: read`; no `${{ }}` in `run:`.
- Scripts read only `$ZONES_FILE` (base copy) and git objects; the PR's .gitattributes is neutralised by the diff flags.
- Reviewer reproduced EVD-H2-2: PR-head scripts rc 0; base scripts + base zones.toml rc 1; control with PR-head zones.toml rc 0 (ZONES_FILE is load-bearing).

Low findings (follow-ups, non-blocking):
- L1: `base-ref/` is nested in the PR tree; a committed `base-ref` path fails closed via checkout internals. Follow-up: sibling layout or a `test ! -e base-ref` step.
- L2: `base.sha` can lag the base tip until the PR's next event (freshness only).
- L3: tests are substring pins; planner follow-up to assert no `continue-on-error`/`|| true`/`if:` and that every `run:` starts with `bash base-ref/scripts/ci/`.
- L4 (pre-existing): no `branches:` filter; name-based `ai/oc/*` enforcement. Same ruleset work as Q1.
- Residual Q1 (deferred by maintainer): a PR can still rewrite guard.yml itself.

Reviewed-Commit: ce7c1f4
