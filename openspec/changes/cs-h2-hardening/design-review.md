# CS-H2 design review (G1, DECISIONS #46)

Reviewer: Opus 5.5 (interactive session 060af4bf), 2026-11-19.

## Scope

Config/CI only (clippy deny gate, guard.yml scripts from the base ref, three CSP directives). No user-visible
change, so no feature.md/ui-ux.md (tasks.md header). All slices are Zone A: Opus writes, Fable 5.2 reviews each slice.

## Rulings

- D1 command-line clippy gate on `--lib --bins`: accepted. Q2 (workspace `[lints]` + `clippy.toml`): default **no**.
  `clippy.toml` is not in `zones.toml`, so it would be a Zone C file that can relax a Zone A gate.
- D2 base-ref scripts on `pull_request` with `base.sha`: accepted. It fails closed when a PR deletes the scripts.
- D3/D4 CSP `base-uri`/`form-action`/`object-src 'none'` with a prefix pin: accepted. The H2-3 STOP rule on
  `preventDefault` stays in force.
- Q3 (`frame-ancestors`, `upgrade-insecure-requests`): default **no**.
- Q1 (repo ruleset + CODEOWNERS on `.github/**`, `guard` as a required check): maintainer 2026-11-19 "ok, để sau".
  Deferred. It is a residual risk: a PR can still edit `guard.yml` itself. Zone A flagging of `.github/*` is the
  only control until Q1 is done.

## Security (design level)

The threat model in design.md covers guard self-edit, privilege escalation of the workflow, webview injection via
`<base>`/`<form>`/`<object>`, and CSP loosening. Residual risks are accepted as listed: `style-src 'unsafe-inline'`
and Q1. No new dependency or Action.

VERDICT: APPROVED
Reviewed-Commit: d1f7f93
