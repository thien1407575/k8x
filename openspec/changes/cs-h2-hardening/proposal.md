# cs-h2-hardening — P1 close-out hardening (clippy gate, guard from base ref, CSP)

## Why

DECISIONS #42 and TASKS.md "P1 close-out" row d list three hardening items to land before `p1-integration` goes to
`main` (milestone M2). All three are carried-over Fable findings or lint debt:

- **Clippy gate.** The rule "no `unwrap`/`expect`/`panic!` in production paths" is enforced by humans and by
  `test-integrity.sh` (diff-only). CI never runs `clippy::unwrap_used`. The CS-ZA-GUARD-2 review (Fable) asked for it.
- **`guard.yml` runs head scripts.** On `pull_request` the job checks out the merge commit and runs
  `scripts/ci/zone-guard.sh`, `scripts/ci/test-integrity.sh` and reads `zones.toml` from that tree. A PR can edit
  those three files to approve itself. They must come from the base commit.
- **CSP gaps.** `app.security.csp` has no `base-uri`, `form-action` or `object-src` (CS-14 and CS-ZA-HARDENING
  reviews, "needs its own Zone A review"). Without them an injected `<base>` retargets relative script/asset URLs,
  an injected `<form>` can post to any origin, and plugin content falls back to `default-src`.

## What changes

| Slice | Zone | Summary |
|---|---|---|
| H2-0 | B path (planner, done) | Red acceptance tests `crates/k8x-core/tests/hardening_h2.rs` + this spec |
| H2-1 | A | New CI / `just check` step: clippy `unwrap_used` + `expect_used` denied on production code |
| H2-2 | A | `guard.yml` checks out the base commit separately and runs scripts + `zones.toml` from it |
| H2-3 | A | CSP adds `base-uri 'none'; form-action 'none'; object-src 'none'`; `packaging.rs` frozen CSP follows |

**Unwrap census (non-test code, measured by grep on this branch): ZERO occurrences in every crate.** All 28
`.unwrap()`/`.expect(` hits in `crates/*/src` sit after the first `#[cfg(test)]` (unit-test modules). No Zone B/C
fix-up slices are needed; a contingency rule is in `tasks.md`.

## Out of scope

- Workspace `[lints]` table and `clippy.toml` (design D1): would flag about 1 265 test-code hits in `crates/*/tests/`
  (k8x-kube 771, core 284, term 130, config 80) for no security gain.
- `panic!` / `unreachable!` / `todo!` lints (the 6 `panic!` hits are in test modules).
- `frame-ancestors` (ignored in meta CSP), Trusted Types, `upgrade-insecure-requests`.
- Making the workflow file itself tamper-proof (needs a repo ruleset, not repo code; design Q1).
