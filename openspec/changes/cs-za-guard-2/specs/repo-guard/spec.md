## ADDED Requirements

### Requirement: Guards read raw git output
`scripts/ci/zone-guard.sh` SHALL classify paths from NUL-separated raw git output, so C-quotable characters cannot
change classification. Symlink and gitlink entries SHALL be Zone A. A path SHALL also be Zone A when the path followed
by `/` matches a Zone A glob.

#### Scenario: Symlink named like a Zone A directory
- **WHEN** an `ai/oc/*` branch adds a symlink `.cargo` pointing to a Zone C directory
- **THEN** zone-guard lists `.cargo` as Zone A and exits 1

#### Scenario: Quoted path
- **WHEN** an `ai/oc/*` branch adds `crates/k8x-config/src/a"b.rs`
- **THEN** zone-guard lists it as Zone A and exits 1

### Requirement: Added-line checks cannot be disabled
`scripts/ci/test-integrity.sh` SHALL inspect added lines as text, without textconv, external diff drivers or
configured prefixes. It SHALL strip git's trailing TAB from file headers and SHALL report any header it cannot parse.

#### Scenario: Attributes mark Rust as binary
- **WHEN** a branch adds `.gitattributes` with `*.rs -diff` and a production `.unwrap()`
- **THEN** test-integrity reports the unwrap and exits 1

### Requirement: Guards fail closed on git errors
Both guard scripts SHALL exit non-zero when a git command they depend on fails, such as an unknown base ref.

#### Scenario: Unknown base ref
- **WHEN** zone-guard runs with a base ref that does not exist
- **THEN** it exits non-zero instead of reporting no changes

### Requirement: Exact build-line allowlist
Every justfile, workflow, `build.rs` or root `.cargo` config line that mentions Tauri, `binstall`, or `cargo` with
`install` SHALL equal one reviewed line of a per-file allowlist.

#### Scenario: Verbose flag before build
- **WHEN** the justfile runs `cargo tauri -v build --bundles deb,rpm -- --locked`
- **THEN** the packaging tests fail
