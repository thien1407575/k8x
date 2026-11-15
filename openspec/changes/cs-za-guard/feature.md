# cs-za-guard — Feature description

> Author: planner (no UI; `ui-ux.md` N/A). Grounded in `proposal.md`, `design.md` and the committed acceptance tests
> (`crates/k8x-core/tests/guard_scripts.rs`, `crates/k8x-core/tests/packaging.rs` section `cs-za-guard`,
> `crates/k8x-kube/tests/overlay.rs` `zag_*`). Behaviour not described here is out of scope.

## 1. Summary

The Zone A guard can no longer be bypassed by renaming a protected file or changing the case of its path. Every file
that feeds the Tauri build, the justfile and the packaging/guard pins themselves are now Zone A. Terminal overlays
are never placed on a network share.

## 2. Actors

- **Cheap-model implementers** (`ai/oc/*` branches) whose PRs are checked by `zone-guard` and `test-integrity`.
- **Maintainer / Claude** working on `ai/cc/*` branches. They are classified the same way and never blocked.
- **App user on Windows** whose `%LOCALAPPDATA%` decides where pinned-terminal overlays are written.

## 3. Behaviour

G1. Given an `ai/oc/*` branch `git mv`s a Zone A file to a Zone C path, then zone-guard lists the original path as
    `[A]` and exits 1.
G2. Given an `ai/oc/*` branch adds or edits a path that matches a Zone A glob in any letter case, then zone-guard
    lists it as `[A]` and exits 1. Examples: `.CARGO/config.toml`, `crates/k8x-kube/.Cargo/config.toml`,
    `crates/k8x-app/TAURI.WINDOWS.CONF.JSON`, `CRATES/K8X-CONFIG/…`.
G3. Given any branch edits one of the following, then zone-guard classifies it as Zone A, and CODEOWNERS names the
    maintainer for the exact-case path:
    - `crates/k8x-app/Info.plist`;
    - `crates/k8x-app/permissions/…`;
    - `crates/k8x-app/.taurignore`;
    - `justfile`;
    - `crates/k8x-core/tests/packaging.rs`;
    - `crates/k8x-core/tests/guard_scripts.rs`.
G4. Given a branch renames a test file out of a `tests/` directory (any case), or deletes it, then test-integrity
    reports "test bị xoá: <old path>" and exits 1 unless `integrity-ack` is set.
G5. Given a Zone C-only change on `ai/oc/*`, then zone-guard exits 0 (unchanged). Given the same Zone A change on
    `ai/cc/*`, then it is classified and exits 0 (unchanged).
G6. Given someone does any of the following, then the packaging tests fail:
    - adds a new top-level entry to `crates/k8x-app`;
    - adds a case-variant `.cargo` directory on the Cargo config search path;
    - puts a `-c…`/`--config…` token or a `TAURI_APP_PATH`/`TAURI_FRONTEND_PATH`/`TAURI_CLI_CONFIG_DEPTH`/
      `TAURI_CONFIG*` name on a build line;
    - writes `cargo tauri build` with irregular spacing or quoting;
    - adds `cargo install --git …` (or a non-crates.io source, or no `--locked`) to the justfile;
    - sets `package.build` in the app manifest in any TOML spelling;
    - passes an argument to `tauri::generate_context!`.
O1. Given Windows and a `%LOCALAPPDATA%` that is a UNC share, `\\?\UNC\…`, a `\\.\` device path, `\\?\GLOBALROOT…`
    or `\\?\Volume{…}`, then no overlay base directory is chosen and no file-system or network access happens. The
    pinned terminal falls back to the existing "no per-user directory" error path. `C:\…` and `\\?\C:\…` work as
    before.
