//! CS-H5 H5-2 (G2 LOW-2) — `kubeconfig_is_absolute` must not pass a `KUBECONFIG`
//! that has no non-empty entry (only separators) vacuously (planner, READ-ONLY
//! for implementers). Lives in `k8x-core` because `k8x-app` has no test targets
//! (tauri#14580); same route as `wire_helm.rs`.
//!
//! Contract: absent `KUBECONFIG` and an EMPTY value stay `true` (the caller pins
//! the default first); a NON-empty value with zero non-empty entries is `false`
//! (helm would fall back to its own home default). Every other case as before.

use std::ffi::OsString;

use k8x_app_lib::helm::kubeconfig_is_absolute;

fn env(value: &str) -> Vec<(OsString, OsString)> {
    vec![(OsString::from("KUBECONFIG"), OsString::from(value))]
}

fn sep() -> &'static str {
    if cfg!(windows) { ";" } else { ":" }
}

#[test]
fn a_separator_only_value_is_refused() {
    assert!(!kubeconfig_is_absolute(&env(sep())));
    assert!(!kubeconfig_is_absolute(&env(&sep().repeat(3))));
}

#[test]
fn the_key_match_stays_case_insensitive_for_separator_only() {
    assert!(!kubeconfig_is_absolute(&[(
        OsString::from("kubeconfig"),
        OsString::from(sep())
    )]));
}

#[test]
fn absent_and_empty_stay_accepted() {
    assert!(kubeconfig_is_absolute(&[]));
    assert!(kubeconfig_is_absolute(&env("")));
}

#[test]
fn absolute_entries_around_separators_stay_accepted() {
    let abs = if cfg!(windows) {
        r"C:\k\config"
    } else {
        "/k/config"
    };
    assert!(kubeconfig_is_absolute(&env(&format!("{}{abs}{}", sep(), sep()))));
}

#[test]
fn a_relative_entry_is_still_refused() {
    assert!(!kubeconfig_is_absolute(&env(&format!("{}rel", sep()))));
}
