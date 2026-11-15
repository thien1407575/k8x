# cs-za-hardening — Feature description

> Author: planner (no UI is involved; `ui-ux.md` N/A). Grounded in `proposal.md`, `design.md`, `tasks.md` and the
> committed acceptance tests (`crates/k8x-core/tests/packaging.rs` section za-14, `crates/k8x-config/tests/settings.rs`
> section za-07). Behaviour not described here is out of scope.

## 1. Summary

This change hardens two Zone A areas that the independent Fable 5.2 re-reviews approved with findings. Packaging
inputs can no longer be overridden outside the reviewed config, and AppImage is no longer built. The settings store no
longer lets a hand-edited file switch typed delete off silently, no longer touches network paths, and stays editable
with any whitespace the parser accepts.

## 2. Actors and entry points

- **Developer / maintainer** running `just icons` and `just bundle` locally on Windows, macOS or Linux.
- **CI** running `build-check.yml`. Its behaviour is unchanged; the tests now pin it exactly.
- **Contributors and agents** editing files near `crates/k8x-app`. Zone A now covers every Tauri/Cargo config input.
- **App user** whose `settings.json` is loaded at start-up and written from the Settings UI. The UI itself is
  unchanged.

## 3. Behaviour — packaging (za-14)

P1. Given `tauri.conf.json`, then `bundle.targets` lists exactly `nsis`, `msi`, `app`, `dmg`, `deb`, `rpm`. AppImage
    is not built anywhere.
P2. Given a developer runs `just bundle`, then the matching OS recipe runs and passes explicit bundles:
    - Windows: `nsis,msi`;
    - macOS: `app,dmg`;
    - Linux: `deb,rpm`.
    It runs only after the CLI version check passes.
P3. Given a developer runs `just icons` or `just bundle` and `cargo tauri --version` is not exactly
    `tauri-cli 2.12.4` (or the CLI is missing), then the recipe stops at the check with a non-zero exit, and nothing
    is generated or built.
P4. Given someone adds a platform or alternate Tauri config file in `crates/k8x-app` (any case), adds `--config`/`-c`
    to a Tauri command, or sets `TAURI_CONFIG` / `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR`, then the packaging tests fail.
P5. Given someone edits `crates/k8x-app/build.rs`, the app `Cargo.toml`, any `crates/k8x-app/tauri*`/`Tauri*` file or
    `.cargo/` at any depth on a cheap-model branch, then zone-guard rejects it as a Zone A edit, and CODEOWNERS names the
    maintainer.
P6. Given `tauri.conf.json` gains a key outside the allowlists, or `build.*` changes, then the packaging tests fail
    until a reviewed Zone A change updates them.
P7. Given `build-check.yml` changes its triggers, permissions, secrets use, action syntax, cache saving, CLI install
    source/version or lockfile flags, then the packaging tests fail.

## 4. Behaviour — settings store (za-07)

S1. Given `settings.json` contains the same known key twice (including `settingsVersion`, or an escaped spelling of
    the same key), then on load:
    - every setting is at its default and typed delete is ON;
    - the snapshot carries one `corrupt` warning;
    - the store is still writable.
S2. Given such a file and the user changes or resets any setting, then the original file is saved byte-exact as
    `settings.json.bak` and a fresh file is written. This also works with 65 duplicates.
S3. Given an unknown key appears twice, then only the usual unknown-key warning is shown; known keys still apply.
S4. Given a key is followed by a non-breaking space, a vertical tab or another Unicode space and then a comma, then
    resetting or adding a setting works, keeps the other keys and comments, and leaves valid JSONC.
S5. Given Windows and a `%LOCALAPPDATA%` that is a UNC share, a `\\.\` device path or a non-drive `\\?\` path, then no
    file-system or network access happens. Settings load as read-only defaults, shown through the existing
    "no settings directory" state.
S6. Given the settings folder is a junction, then it is ignored: typed delete ON, read-only, nothing written into the
    junction target.
S7. Given `settings.json` is hard-linked elsewhere, then a write replaces it and the other name keeps its old content.
S8. Given a folder named `settings.json.bak` blocks the backup, then the write fails with an I/O error, the original
    file is unchanged, and no temporary file remains.

## 5. Errors and messages

- No new error types or messages. Duplicate keys use the existing `corrupt` warning. A refused Windows path uses the
  existing `NotWritable` error, which the app maps to the read-only "no directory" state. A blocked backup uses the
  existing `Io` error (path + operation, never content).
- Just recipes fail with the shell's `test` exit status. The failing command line is printed by `just`.

## 6. Out of scope

- Re-enabling AppImage, signing, updater, CSP changes, and NSIS hash strength.
- Sweeping orphaned temp files (CS-07 L6). Changing read-only semantics for newer settings versions (L3 is mitigated
  in the UI).
- Any UI change, IPC change or public Rust API change.
