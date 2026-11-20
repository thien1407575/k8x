//! CS-31 red pass 2 (security-design review, condition 7b) — `owner_window` /
//! `WindowManager::windows_bound_to` never elect a pop-out or an unbound
//! window. Frozen, READ-ONLY for the implementer. Uses the real CS-23
//! `WindowManager` so the pure `owner_window` rule is checked against the
//! bound-set the app will actually pass.

use std::collections::BTreeSet;

use k8x_core::layout::{LayoutState, SaveDecision, owner_window, window_order};
use k8x_core::window::{MAIN_WINDOW_LABEL, WindowManager};

fn manager_with(bindings: &[(&str, Option<&str>)]) -> WindowManager {
    let mut wm = WindowManager::new(8);
    wm.register_main().expect("main");
    for (label, cluster) in bindings {
        if *label != MAIN_WINDOW_LABEL {
            while !wm.is_registered(label) {
                wm.allocate().expect("room");
            }
        }
        if let Some(cluster) = cluster {
            let _ = wm.bind(label, cluster).expect("bind");
        }
    }
    wm
}

fn popouts(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| (*s).to_owned()).collect()
}

#[test]
fn an_unbound_window_is_never_the_owner_even_when_it_is_main() {
    // main is unbound; cw-1 and cw-2 hold prod.
    let wm = manager_with(&[("main", None), ("cw-1", Some("prod")), ("cw-2", Some("prod"))]);
    let bound = wm.windows_bound_to("prod");
    assert!(!bound.contains(&MAIN_WINDOW_LABEL.to_owned()));
    assert_eq!(owner_window(&bound, &BTreeSet::new()), Some("cw-1"));
}

#[test]
fn a_window_bound_to_another_cluster_is_never_the_owner() {
    let wm = manager_with(&[("main", Some("staging")), ("cw-1", Some("prod"))]);
    let bound = wm.windows_bound_to("prod");
    assert_eq!(bound, ["cw-1"]);
    assert_eq!(owner_window(&bound, &BTreeSet::new()), Some("cw-1"));
    assert_eq!(
        owner_window(&wm.windows_bound_to("staging"), &BTreeSet::new()),
        Some("main")
    );
}

#[test]
fn a_popout_is_never_elected_even_when_it_is_the_only_bound_window() {
    let wm = manager_with(&[("main", None), ("cw-1", Some("prod"))]);
    let bound = wm.windows_bound_to("prod");
    assert_eq!(owner_window(&bound, &popouts(&["cw-1"])), None);

    let mut state = LayoutState::new();
    state.mark_popout("cw-1");
    assert_eq!(
        state.save_decision("cw-1", &bound),
        SaveDecision::NotOwner,
        "a pop-out never saves"
    );
}

#[test]
fn the_elected_owner_is_always_a_bound_non_popout_member() {
    // Every subset of {main, cw-1, cw-2, cw-3} bound, every subset flagged pop-out.
    let all = ["main", "cw-1", "cw-2", "cw-3"];
    let pick = |mask: u8| -> Vec<String> {
        all.iter()
            .enumerate()
            .filter(|(i, _)| mask & (1 << i) != 0)
            .map(|(_, l)| (*l).to_owned())
            .collect()
    };
    for bound_mask in 0u8..16 {
        for popout_mask in 0u8..16 {
            let bound = pick(bound_mask);
            let flagged: BTreeSet<String> = pick(popout_mask).into_iter().collect();
            let eligible: Vec<&String> = bound.iter().filter(|l| !flagged.contains(*l)).collect();
            match owner_window(&bound, &flagged) {
                Some(o) => {
                    assert!(
                        eligible.iter().any(|l| l.as_str() == o),
                        "owner {o:?} must be bound and not a pop-out ({bound:?}/{flagged:?})"
                    );
                    let lowest = eligible
                        .iter()
                        .min_by_key(|l| window_order(l).unwrap_or(u64::MAX))
                        .map(|l| l.as_str());
                    assert_eq!(Some(o), lowest, "lowest numeric order wins");
                }
                None => assert!(
                    eligible.is_empty(),
                    "an eligible window exists: {bound:?}/{flagged:?}"
                ),
            }
        }
    }
}

#[test]
fn a_window_outside_the_bound_set_is_unbound_never_allowed() {
    let wm = manager_with(&[("main", Some("prod")), ("cw-1", None)]);
    let bound = wm.windows_bound_to("prod");
    let state = LayoutState::new();
    assert_eq!(state.save_decision("main", &bound), SaveDecision::Allowed);
    assert_eq!(
        state.save_decision("cw-1", &bound),
        SaveDecision::Unbound,
        "an unbound window cannot save, nor claim ownership"
    );
    assert_eq!(state.save_decision("cw-9", &bound), SaveDecision::Unbound);
}
