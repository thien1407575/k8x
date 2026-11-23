//! CS-H4 H4-5 / H4-8 acceptance tests (pass-2 planner, READ-ONLY for
//! implementers). [red: compile-red until `k8x_helm::HELM_KUBECONFIG_RELATIVE_HINT`
//! and `k8x_helm::cached_program` exist.]
//!
//! H4-5 (design, OQ-3): a relative `KUBECONFIG` fails with a dedicated STATIC
//! hint on the existing `Failed` reason — no new `HelmUnavailableReason`
//! variant, no `bindings.ts` change:
//!   `pub const HELM_KUBECONFIG_RELATIVE_HINT: &str =
//!        "KUBECONFIG must list absolute paths — fix the variable and retry";`
//! The wiring in `k8x-app/src/helm.rs` is pinned by the source lint
//! `k8x-core/tests/h4_pass2_guard.rs`.
//!
//! H4-8 (design): the located-helm cache is re-checked on every hit. The pure
//! helper (the caller holds the lock; `PROGRAM` stays in `k8x-app`):
//!   `pub fn cached_program(cache: &mut Option<PathBuf>, is_file: impl Fn(&Path) -> bool) -> Option<PathBuf>`
//! - empty cache -> `None`, `is_file` is NOT called;
//! - hit and `is_file(path)` -> `Some(path)`, cache kept;
//! - hit and `!is_file(path)` -> `None` and the cache entry is DROPPED
//!   (`*cache == None`), so the caller re-locates and re-version-checks.

use std::cell::{Cell, RefCell};
use std::path::{Path, PathBuf};

use k8x_helm::{HELM_KUBECONFIG_RELATIVE_HINT, HelmUnavailableReason, cached_program, hint};

// ---- H4-5 ---------------------------------------------------------------------

#[test]
fn the_relative_kubeconfig_hint_is_the_designed_static_text() {
    assert_eq!(
        HELM_KUBECONFIG_RELATIVE_HINT,
        "KUBECONFIG must list absolute paths — fix the variable and retry"
    );
}

#[test]
fn the_relative_kubeconfig_hint_says_what_to_fix_unlike_the_generic_failed_hint() {
    assert!(HELM_KUBECONFIG_RELATIVE_HINT.contains("KUBECONFIG"));
    assert!(HELM_KUBECONFIG_RELATIVE_HINT.contains("absolute"));
    assert_ne!(
        HELM_KUBECONFIG_RELATIVE_HINT,
        hint(HelmUnavailableReason::Failed),
        "the point of H4-5 is a hint that differs from the generic Failed one"
    );
}

#[test]
fn the_relative_kubeconfig_hint_is_short_single_line_and_has_no_placeholder() {
    assert!(HELM_KUBECONFIG_RELATIVE_HINT.len() <= 200);
    assert!(!HELM_KUBECONFIG_RELATIVE_HINT.contains('\n'));
    assert!(
        !HELM_KUBECONFIG_RELATIVE_HINT.contains('{'),
        "static: nothing is interpolated"
    );
}

// ---- H4-8 ---------------------------------------------------------------------

#[test]
fn an_empty_cache_is_a_miss_and_never_touches_the_filesystem() {
    let calls = Cell::new(0_u32);
    let mut cache: Option<PathBuf> = None;
    let got = cached_program(&mut cache, |_: &Path| {
        calls.set(calls.get() + 1);
        true
    });
    assert_eq!(got, None);
    assert_eq!(cache, None);
    assert_eq!(calls.get(), 0, "an empty cache must not call is_file");
}

#[test]
fn a_hit_whose_file_still_exists_is_returned_and_kept() {
    let want = std::env::temp_dir().join("helm-h4-cache-hit");
    let seen: RefCell<Vec<PathBuf>> = RefCell::new(Vec::new());
    let mut cache = Some(want.clone());
    let got = cached_program(&mut cache, |p: &Path| {
        seen.borrow_mut().push(p.to_path_buf());
        true
    });
    assert_eq!(got, Some(want.clone()));
    assert_eq!(cache, Some(want.clone()), "a valid entry stays cached");
    assert_eq!(
        *seen.borrow(),
        vec![want],
        "the cached path itself is what gets re-checked, once"
    );
}

#[test]
fn a_hit_whose_file_vanished_is_a_miss_and_drops_the_cache_entry() {
    let gone = std::env::temp_dir().join("helm-h4-cache-gone");
    let mut cache = Some(gone);
    let got = cached_program(&mut cache, |_: &Path| false);
    assert_eq!(got, None, "a removed or replaced binary must not be returned");
    assert_eq!(
        cache, None,
        "the stale entry must be dropped so the caller re-locates + re-checks the version"
    );
}

#[test]
fn after_a_drop_the_next_call_is_a_plain_miss() {
    let mut cache = Some(std::env::temp_dir().join("helm-h4-cache-twice"));
    let _ = cached_program(&mut cache, |_: &Path| false);
    let calls = Cell::new(0_u32);
    let got = cached_program(&mut cache, |_: &Path| {
        calls.set(calls.get() + 1);
        true
    });
    assert_eq!(got, None);
    assert_eq!(calls.get(), 0);
}
