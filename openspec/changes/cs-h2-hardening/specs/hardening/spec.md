## ADDED Requirements

### Requirement: Production code is free of unwrap and expect
CI and `just check` SHALL run `cargo clippy --workspace --lib --bins --locked -- -D clippy::unwrap_used -D clippy::expect_used`
and fail on any finding. Test code (`#[cfg(test)]` modules, `tests/`) is out of scope of this gate.

#### Scenario: A production unwrap is added
- **WHEN** a PR adds `x.unwrap()` to a file under `crates/*/src` outside a `#[cfg(test)]` module
- **THEN** the clippy gate fails with `clippy::unwrap_used`

#### Scenario: A unit test uses expect
- **WHEN** a `#[cfg(test)]` module uses `.expect("...")`
- **THEN** the production-code gate does not fail

### Requirement: The guard runs trusted scripts
`.github/workflows/guard.yml` SHALL run `zone-guard.sh` and `test-integrity.sh` from a checkout of the pull request
base commit (`github.event.pull_request.base.sha`) and SHALL read `zones.toml` from that same checkout. It SHALL
remain a `pull_request` workflow with `contents: read` and credentials not persisted.

#### Scenario: A PR weakens the guard scripts
- **WHEN** a PR edits `scripts/ci/zone-guard.sh` to always succeed
- **THEN** the guard job still executes the base version and reports the Zone A change

#### Scenario: A PR removes a Zone A glob from zones.toml
- **WHEN** a PR deletes a path from `zones.toml` and edits a formerly Zone A file
- **THEN** the guard classifies using the base `zones.toml` and reports Zone A

## MODIFIED Requirements

### Requirement: Content Security Policy
`app.security.csp` SHALL equal the pre-existing policy followed by `; base-uri 'none'; form-action 'none'; object-src 'none'`.
No other directive or source SHALL change.

#### Scenario: Injected base element
- **WHEN** rendered content contains `<base href="https://evil.example/">`
- **THEN** the webview ignores it (`base-uri 'none'`)

#### Scenario: Injected form
- **WHEN** rendered content contains a form whose action is a foreign origin
- **THEN** submission is blocked (`form-action 'none'`)
