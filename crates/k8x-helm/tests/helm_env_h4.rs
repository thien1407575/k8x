//! CS-H4 H4-10 / G1-A1 acceptance tests — `pin_default_kubeconfig` (pass-2
//! planner, READ-ONLY for implementers). [red: compile-red until
//! `k8x_helm::pin_default_kubeconfig` exists.]
//!
//! Contract (design-review G1-A1):
//!   `pub fn pin_default_kubeconfig(env: &mut Vec<(OsString, OsString)>, default: Option<PathBuf>)`
//! is applied AFTER `scrub_env` (it is not part of it). It pushes
//! `KUBECONFIG=<default>` only when the env has no `KUBECONFIG` entry (name
//! matched ASCII case-insensitively) or EVERY such entry has an empty value,
//! and only when `default` is `Some` and absolute. In every other case the env
//! is left byte-for-byte unchanged. Unconditional (not `cfg(windows)`).
//! After an injection no empty `KUBECONFIG` entry remains.

use std::ffi::OsString;
use std::path::PathBuf;

use k8x_helm::{pin_default_kubeconfig, scrub_env};

type Env = Vec<(OsString, OsString)>;

fn abs_default() -> PathBuf {
    // `temp_dir()` is absolute on every platform the CI runs on.
    std::env::temp_dir().join(".kube").join("config")
}

fn os(s: &str) -> OsString {
    OsString::from(s)
}

fn is_kubeconfig(name: &OsString) -> bool {
    name.to_str()
        .is_some_and(|n| n.eq_ignore_ascii_case("KUBECONFIG"))
}

fn kubeconfig_values(env: &Env) -> Vec<OsString> {
    env.iter()
        .filter(|(k, _)| is_kubeconfig(k))
        .map(|(_, v)| v.clone())
        .collect()
}

/// A realistic scrubbed env: what `scrub_env` yields for a typical parent.
fn scrubbed(extra: &[(&str, &str)]) -> Env {
    let mut inherited: Env = vec![
        (os("HOME"), os("/home/u")),
        (os("USERPROFILE"), os("C:\\Users\\u")),
        (os("LANG"), os("en_US.UTF-8")),
        (os("HELM_DEBUG"), os("1")),
    ];
    inherited.extend(extra.iter().map(|(k, v)| (os(k), os(v))));
    scrub_env(inherited)
}

#[test]
fn the_precondition_scrub_env_alone_never_adds_a_kubeconfig() {
    // Pins the G1-A1 split: the injection is NOT inside `scrub_env`.
    assert!(kubeconfig_values(&scrubbed(&[])).is_empty());
}

#[test]
fn an_absent_kubeconfig_is_injected_with_the_absolute_default() {
    let mut env = scrubbed(&[]);
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    assert_eq!(kubeconfig_values(&env), vec![abs_default().into_os_string()]);
}

#[test]
fn an_empty_kubeconfig_value_is_replaced_by_the_default() {
    let mut env = scrubbed(&[("KUBECONFIG", "")]);
    assert_eq!(
        kubeconfig_values(&env),
        vec![os("")],
        "precondition: scrub_env keeps the empty entry"
    );
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    let values = kubeconfig_values(&env);
    assert!(!values.is_empty(), "KUBECONFIG must be present");
    assert!(
        values.iter().all(|v| *v == abs_default().into_os_string()),
        "no empty KUBECONFIG entry may remain next to the injected one: {values:?}"
    );
}

#[test]
fn several_empty_kubeconfig_entries_count_as_empty() {
    let mut env = scrubbed(&[]);
    env.push((os("KUBECONFIG"), os("")));
    env.push((os("kubeconfig"), os("")));
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    let values = kubeconfig_values(&env);
    assert!(!values.is_empty());
    assert!(
        values.iter().all(|v| *v == abs_default().into_os_string()),
        "{values:?}"
    );
}

#[test]
fn a_present_non_empty_kubeconfig_is_left_unchanged() {
    let mine = std::env::temp_dir().join("mine.yaml").into_os_string();
    let mut env = scrubbed(&[]);
    env.push((os("KUBECONFIG"), mine));
    let before = env.clone();
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    assert_eq!(env, before);
}

#[test]
fn the_name_is_matched_case_insensitively() {
    let mut env = scrubbed(&[]);
    env.push((
        os("kubeconfig"),
        std::env::temp_dir().join("lower.yaml").into_os_string(),
    ));
    let before = env.clone();
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    assert_eq!(env, before, "a non-empty `kubeconfig` entry counts as present");
}

#[test]
fn one_non_empty_entry_among_empty_ones_keeps_the_env_unchanged() {
    let mut env = scrubbed(&[]);
    env.push((os("KUBECONFIG"), os("")));
    env.push((
        os("Kubeconfig"),
        std::env::temp_dir().join("x.yaml").into_os_string(),
    ));
    let before = env.clone();
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    assert_eq!(
        env, before,
        "only when EVERY entry is empty is the default injected"
    );
}

#[test]
fn a_none_default_changes_nothing() {
    let mut absent = scrubbed(&[]);
    let before_absent = absent.clone();
    pin_default_kubeconfig(&mut absent, None);
    assert_eq!(absent, before_absent);

    let mut empty = scrubbed(&[("KUBECONFIG", "")]);
    let before_empty = empty.clone();
    pin_default_kubeconfig(&mut empty, None);
    assert_eq!(empty, before_empty);
}

#[test]
fn a_relative_default_is_never_injected() {
    let relative = PathBuf::from("rel").join(".kube").join("config");
    assert!(!relative.is_absolute(), "precondition");

    let mut absent = scrubbed(&[]);
    let before_absent = absent.clone();
    pin_default_kubeconfig(&mut absent, Some(relative.clone()));
    assert_eq!(absent, before_absent);

    let mut empty = scrubbed(&[("KUBECONFIG", "")]);
    let before_empty = empty.clone();
    pin_default_kubeconfig(&mut empty, Some(relative));
    assert_eq!(empty, before_empty);
}

#[test]
fn every_other_entry_survives_an_injection() {
    let mut env = scrubbed(&[]);
    let before = env.clone();
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    for entry in &before {
        assert!(env.contains(entry), "{entry:?} was lost");
    }
    assert_eq!(
        env.len(),
        before.len() + 1,
        "exactly one entry is added for an absent KUBECONFIG"
    );
    assert!(
        env.iter().any(|(k, v)| *k == "HELM_NO_PLUGINS" && *v == "1"),
        "the scrub pin must survive"
    );
}

#[test]
fn pinning_twice_is_the_same_as_pinning_once() {
    let mut once = scrubbed(&[]);
    pin_default_kubeconfig(&mut once, Some(abs_default()));
    let mut twice = once.clone();
    pin_default_kubeconfig(&mut twice, Some(abs_default()));
    assert_eq!(once, twice);
}

#[test]
fn the_injected_value_is_an_absolute_path() {
    let mut env = scrubbed(&[]);
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    for v in kubeconfig_values(&env) {
        assert!(PathBuf::from(v).is_absolute());
    }
}
