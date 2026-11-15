//! cs-p1-hardening B2 — SOURCE PIN for `crates/k8x-app/src/settings.rs`.
//! `k8x-app` has no test targets (`autotests = false`, tauri#14580) and the
//! settings commands need a Tauri runtime, so the two CS-07 07-1 review
//! follow-ups (L1, L3) are pinned structurally, like `packaging.rs` pins
//! `tauri.conf.json`. This is a PIN, not a behaviour test: it fails if the
//! structure regresses; the behaviour is verified by security review of the
//! diff (design D-B2). Planner-owned — READ-ONLY for implementers.
//!
//! - L1: `SettingsState::from_env` must mark the lazy cell RESOLVED
//!   (mention `lazy_store`), otherwise a `None` store falls back to the
//!   process env on the first command.
//! - L3: the write guard must be OWNED (`lock_owned()`) and moved into the
//!   `spawn_blocking` closure, so a dropped command future cannot release the
//!   lock while the blocking write still runs. A borrowed `write_lock.lock()`
//!   must not remain.

use std::fs;
use std::path::PathBuf;

fn settings_rs() -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../k8x-app/src/settings.rs");
    fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
        .replace("\r\n", "\n")
}

/// Source text of `fn <name>` up to the next top-level-ish `\n    fn ` / `\n}`.
fn fn_body<'a>(src: &'a str, name: &str) -> &'a str {
    let start = src
        .find(&format!("fn {name}("))
        .unwrap_or_else(|| panic!("fn {name} not found"));
    let rest = &src[start..];
    let end = rest.find("\n    }\n").map_or(rest.len(), |i| i + 7);
    &rest[..end]
}

/// Non-comment lines only (doc/line comments may mention the old names).
fn code(text: &str) -> String {
    text.lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn from_env_marks_the_lazy_cell_resolved() {
    let src = settings_rs();
    let body = code(fn_body(&src, "from_env"));
    assert!(
        body.contains("lazy_store"),
        "SettingsState::from_env must set `lazy_store` (e.g. OnceLock::from(resolved)) so a \
         no-directory result is final and never re-resolved from the process env:\n{body}"
    );
}

#[test]
fn write_guard_is_owned_and_moved_into_the_blocking_closure() {
    let src = settings_rs();
    let all = code(&src);
    assert!(
        all.contains("lock_owned()"),
        "config_set/config_reset must take an OWNED write guard (`Arc<Mutex>::lock_owned`)"
    );
    assert!(
        !all.contains("write_lock.lock()"),
        "a borrowed `write_lock.lock()` guard must not remain (it dies with the command future)"
    );
    assert_eq!(
        all.matches("lock_owned()").count(),
        2,
        "exactly config_set and config_reset take the owned guard"
    );
    // Each blocking write closure must capture the guard (named `_guard` /
    // `guard`) — `spawn_blocking(move || { let _held = guard; ... })`.
    for name in ["config_set", "config_reset"] {
        let body = code(fn_body(&src, name));
        let closure = body
            .split("spawn_blocking(")
            .nth(1)
            .unwrap_or_else(|| panic!("{name}: no spawn_blocking"));
        assert!(
            closure.contains("guard"),
            "{name}: the owned guard must be moved into the spawn_blocking closure:\n{closure}"
        );
    }
}
