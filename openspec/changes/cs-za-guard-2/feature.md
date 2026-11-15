# cs-za-guard-2 — Feature description

> Author: planner (no UI; `ui-ux.md` N/A). Grounded in `proposal.md`, `design.md` and the committed acceptance tests
> (`crates/k8x-core/tests/guard_scripts.rs` `zag2_*`, `crates/k8x-core/tests/packaging.rs` section `cs-za-guard-2`).
> Behaviour not described here is out of scope.

## 1. Summary

The Zone A guards read git's raw output. A file's name, its type (symlink or submodule), repository attributes and
local diff settings can no longer hide a Zone A change or a suspicious added line. Build-script lines that run Tauri or
install cargo tools must match a reviewed list exactly.

## 2. Actors

- **Cheap-model implementers** (`ai/oc/*`) whose PRs are checked by `zone-guard` and `test-integrity`.
- **Maintainer / Claude** on `ai/cc/*`. They are classified the same way and never blocked by zone-guard.
- **CI** (`guard.yml`), which runs both scripts.

## 3. Behaviour

Z1. Given a branch adds or edits a Zone A path containing `"`, `\`, TAB or a control character, then zone-guard lists
    it as `[A]` (raw name) and an `ai/oc/*` branch exits 1.
Z2. Given a branch adds a symlink or a submodule entry anywhere, or a symlink or file named like a Zone A directory
    (e.g. `.cargo`), then it is Zone A.
Z3. Given a branch touches `.justfile`, a nested `justfile`/`.justfile`, any `.gitattributes`, or `.gitmodules`, then
    it is Zone A.
Z4. Given the base ref does not exist or git fails, then zone-guard and test-integrity exit non-zero. They never report
    "nothing changed".
T1. Given an added `.unwrap()` (or `#[ignore`, `#[allow(`, the unchecked-code keyword) in production Rust, then
    test-integrity reports it even when the file name contains a space. It also reports it under any of these:
    - the file contains a NUL byte;
    - `.gitattributes` marks it `-diff`/`binary` or assigns a textconv driver;
    - the local git config sets `diff.noprefix`/`diff.mnemonicPrefix`;
    - `GIT_EXTERNAL_DIFF` is set.
T2. Given a diff header git had to C-quote, then test-integrity reports "diff header không parse được (fail closed)" and
    exits 1 unless `integrity-ack` is set.
P1. Given a justfile, workflow, `build.rs` or root `.cargo/config` line that mentions Tauri, `binstall` or
    `cargo … install`, then it must equal a reviewed line exactly, or the packaging tests fail. Examples:
    `cargo tauri -v build`, `cargo +stable install`, `tauri-cli@x`, an extra `--config`.
P2. Given the app `Cargo.toml` gains a quoted or escaped key/header or a key before the first header, then the
    packaging tests fail.
P3. Given `crates/k8x-app/src` mentions `generate_context` other than one `tauri::generate_context!()`, or uses
    `config_mut`, `tauri_build_context` or `set_config`, then the packaging tests fail.
P4. Given a repo-root `.cargo` that is a symlink, junction or file, then the packaging tests fail.
