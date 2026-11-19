# cs-h2-hardening — design

- Zone: **A** (H2-1, H2-2, H2-3); the H2-0 test file is a Zone B path (written by the planner)
- Implementer: **Claude Opus** writes H2-1..H2-3; **Claude Fable 5.2** security review (DECISIONS #41). No cheap-model slice.
- New dependencies: NONE (no crate, npm package or GitHub Action; reuse the already pinned `actions/checkout` SHA)

## Context

DECISIONS #42(1) CS-H2; findings in `cs-14-packaging/security-review-fable.md` (CSP),
`cs-za-guard-2/security-review-fable.md` (unwrap lint), `cs-za-hardening/design.md` line ~265 (CSP).
DEV-WORKFLOW §2/§6.3 define the guard scripts; `zones.toml` is the single source of Zone A paths.

## Frozen values (tests pin these)

CSP: append to the existing string, nothing else changes; the pre-H2 prefix stays byte-identical:

```
<old CSP>; base-uri 'none'; form-action 'none'; object-src 'none'
```

Clippy gate (identical text in `.github/workflows/ci.yml` and the `check` recipe of `justfile`, next to the existing
`--all-targets -D warnings` step, which stays):

```
cargo clippy --workspace --lib --bins --locked -- -D clippy::unwrap_used -D clippy::expect_used
```

`guard.yml` shape (abridged):

```yaml
steps:
  - uses: actions/checkout@<same pinned SHA>      # PR merge commit: the code under review
    with: { fetch-depth: 0, persist-credentials: false }
  - uses: actions/checkout@<same pinned SHA>      # trusted: base commit, scripts + zones only
    with:
      ref: ${{ github.event.pull_request.base.sha }}
      path: base-ref
      persist-credentials: false
  - name: zone-guard
    env: { BASE_REF: ..., HEAD_BRANCH: ..., ZONES_FILE: base-ref/zones.toml }
    run: bash base-ref/scripts/ci/zone-guard.sh "$BASE_REF" "$HEAD_BRANCH"
  - name: test-integrity
    env: { BASE_REF: ..., INTEGRITY_ACK: ... }
    run: bash base-ref/scripts/ci/test-integrity.sh "$BASE_REF"
```

The scripts run with cwd = PR tree (they diff it against `origin/<base_ref>`); only their code and `zones.toml` come
from `base-ref/`. No Rust signature changes.

## Decisions

- **D1 clippy scope: command-line gate on `--lib --bins`, not workspace `[lints]`.** `--lib --bins` compiles
  `#[cfg(test)]` code out, so unit-test modules and `tests/` are excluded with zero churn and no config file. The
  census shows 0 production hits, so the gate lands green and acts as a regression guard. A workspace
  `[lints.clippy]` table would need `[lints] workspace = true` in 13 `Cargo.toml` (3 are Zone A: k8x-app,
  k8x-config, k8x-store), plus a `clippy.toml` (not listed in `zones.toml`, so Zone C: it could silently relax the
  lint unless `zones.toml` gains an entry first), and would still flag integration-test helper fns outside `#[test]`.
  `expect_used` is included because the repo rule bans both. `panic!` is excluded.
- **D2 base-ref scripts.** `pull_request` (not `pull_request_target`) keeps the job unprivileged (no secrets,
  read-only token); the trusted part is only the checked-out script bytes. `base.sha` (immutable) rather than a
  branch name avoids a race if base moves mid-run. `ZONES_FILE` is an existing env of `zone-guard.sh`;
  `test-integrity.sh` takes no zones file. A PR that deletes the scripts fails closed (base still has them).
- **D3 CSP `'none'`.** The UI has no `<base>`, `<object>`, `<embed>`, `<iframe>`. Three `<form onSubmit>` dialogs
  exist (`PortForwardDialog`, `ServicePortPopover`, `PodExecPicker`); H2-3 must verify each calls `preventDefault`
  (`form-action` only blocks real navigation submits, not React handlers). Tauri injects its own script/style
  nonces/hashes; adding directives does not interact with that.
- **D4 `packaging.rs` stays a CSP pin.** Its `FROZEN_CSP` constant and `csp_is_frozen` must be updated in H2-3
  (Zone A, `integrity-ack` label: an assertion value changes). `hardening_h2.rs` checks "old prefix + exactly three
  directives" so the two tests cannot drift.

## Security acceptance — mini threat model (Zone A)

| Asset | Threat | Input / trust | Control | Test |
|---|---|---|---|---|
| Guard integrity | PR edits `zone-guard.sh`, `test-integrity.sh` or `zones.toml` to pass itself | PR head tree: untrusted | scripts + zones from base commit in `base-ref/` | `guard_workflow_runs_scripts_from_the_base_ref_not_the_pr_head` |
| Guard integrity | switch to `pull_request_target` / persisted token | workflow edit | pinned shape: no `pull_request_target`, `contents: read`, `persist-credentials: false` twice | `guard_workflow_stays_unprivileged` |
| Guard integrity | PR edits `guard.yml` itself (workflow file is read from the merge commit) | PR head | not fixable in repo code: repo ruleset / required workflow + CODEOWNERS (Q1); `.github/*` is Zone A so it is at least flagged | none |
| Webview | injected `<base href>` rebases relative URLs | cluster output / YAML rendered as DOM (data, untrusted) | `base-uri 'none'` | `csp_locks_*` |
| Webview | injected `<form action=//evil>` exfiltrates | same | `form-action 'none'` | `csp_locks_*` |
| Webview | `<object>`/`<embed>` plugin content | same | `object-src 'none'` | `csp_locks_*` |
| Webview | CSP loosened while adding directives | implementer | prefix + tail pin, plus existing `packaging.rs` allowlist test | `csp_keeps_every_pre_h2_directive_unchanged` |
| Code quality | new `unwrap`/`expect` reaches production | any PR | clippy deny in CI + src scan | `clippy_gate_*`, `no_production_unwrap_expect_in_src` |

Residual risks: `style-src 'unsafe-inline'` remains (pre-existing); `connect-src` unchanged; the src-scan test
relies on the repo convention "unit tests last in the file".

## Open questions (defaults apply if unanswered)

- **Q1** Repo ruleset requiring review on `.github/**` + making `guard` a required check (outside repo code).
  Default: recommend to maintainer; not a blocker.
- **Q2** Workspace `[lints]` + `clippy.toml` instead of the command-line gate? Default: no (D1).
- **Q3** Add `frame-ancestors`/`upgrade-insecure-requests`? Default: no.

## Evidence plan

Docs/CI/config only, no UI change. EVD-H2-1: `just check` output with the new clippy step green plus the mutation
run. EVD-H2-2: local simulation transcript (tasks H2-2). EVD-H2-3: dev-run note that the three dialogs submit with no
CSP console error (GUI evidence deferred, DECISIONS #32).
