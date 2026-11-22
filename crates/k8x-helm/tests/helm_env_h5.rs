//! CS-H5 H5-2 (G2 LOW-2) acceptance tests — a `KUBECONFIG` with no non-empty
//! entry (only path separators / empties) counts as unset for
//! `pin_default_kubeconfig` (planner, READ-ONLY for implementers).
//!
//! Contract (design.md H5-2): "set" means some `KUBECONFIG` entry (name matched
//! ASCII case-insensitively) whose value has at least one NON-EMPTY path entry
//! when split with the platform separator. Otherwise (and when `default` is
//! `Some` + absolute) every `KUBECONFIG` entry is removed and the default is
//! injected. All H4-10 behaviour for other inputs is unchanged.

use std::ffi::OsString;
use std::path::PathBuf;

use k8x_helm::{pin_default_kubeconfig, scrub_env};

type Env = Vec<(OsString, OsString)>;

fn sep() -> &'static str {
    if cfg!(windows) { ";" } else { ":" }
}

fn abs_default() -> PathBuf {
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

fn scrubbed_with(value: &str) -> Env {
    scrub_env(vec![(os("HOME"), os("/home/u")), (os("KUBECONFIG"), os(value))])
}

#[test]
fn a_lone_separator_counts_as_unset_and_is_pinned() {
    let mut env = scrubbed_with(sep());
    assert_eq!(
        kubeconfig_values(&env),
        vec![os(sep())],
        "precondition: scrub_env keeps the value"
    );
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    assert_eq!(kubeconfig_values(&env), vec![abs_default().into_os_string()]);
}

#[test]
fn only_separators_count_as_unset_whatever_their_number() {
    for n in [2_usize, 3, 5] {
        let mut env = scrubbed_with(&sep().repeat(n));
        pin_default_kubeconfig(&mut env, Some(abs_default()));
        assert_eq!(
            kubeconfig_values(&env),
            vec![abs_default().into_os_string()],
            "{n} separators"
        );
    }
}

#[test]
fn separator_only_and_empty_entries_together_are_replaced_by_one_default() {
    let mut env = scrubbed_with(sep());
    env.push((os("kubeconfig"), os("")));
    env.push((os("KubeConfig"), os(&sep().repeat(2))));
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    assert_eq!(kubeconfig_values(&env), vec![abs_default().into_os_string()]);
}

#[test]
fn a_real_entry_among_separators_is_left_unchanged() {
    let mine = std::env::temp_dir()
        .join("mine.yaml")
        .to_string_lossy()
        .into_owned();
    for value in [
        format!("{}{mine}", sep()),
        format!("{mine}{}", sep()),
        format!("{}{mine}{}", sep(), sep()),
    ] {
        let mut env = scrubbed_with(&value);
        let before = env.clone();
        pin_default_kubeconfig(&mut env, Some(abs_default()));
        assert_eq!(env, before, "{value:?}");
    }
}

#[test]
fn a_separator_only_entry_next_to_a_real_one_leaves_the_env_unchanged() {
    let mut env = scrubbed_with(sep());
    env.push((
        os("Kubeconfig"),
        std::env::temp_dir().join("x.yaml").into_os_string(),
    ));
    let before = env.clone();
    pin_default_kubeconfig(&mut env, Some(abs_default()));
    assert_eq!(env, before);
}

#[test]
fn a_separator_only_value_is_untouched_without_a_usable_default() {
    let relative = PathBuf::from("rel").join("config");
    for default in [None, Some(relative)] {
        let mut env = scrubbed_with(sep());
        let before = env.clone();
        pin_default_kubeconfig(&mut env, default);
        assert_eq!(env, before, "never invent a default");
    }
}

#[test]
fn pinning_a_separator_only_value_twice_is_the_same_as_once() {
    let mut once = scrubbed_with(sep());
    pin_default_kubeconfig(&mut once, Some(abs_default()));
    let mut twice = once.clone();
    pin_default_kubeconfig(&mut twice, Some(abs_default()));
    assert_eq!(once, twice);
}
