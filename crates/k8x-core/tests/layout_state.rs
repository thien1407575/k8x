//! CS-31 slice 31-1 acceptance tests — window ownership + in-memory layout
//! state (openspec/changes/cs-31-layout/design.md §2.5 — frozen, READ-ONLY for
//! the implementer). Pure bookkeeping that `k8x-app` (no test targets) only
//! wires. Contracts, not structure.

use std::collections::BTreeSet;

use k8x_core::layout::{
    ContextLayout, Kind, LayoutState, LoadStatus, SaveDecision, TabLayout, Zone, owner_window,
    parse_layout_file, window_order,
};

fn labels(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| (*s).to_owned()).collect()
}

fn popouts(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| (*s).to_owned()).collect()
}

fn one_tab_layout() -> ContextLayout {
    ContextLayout {
        tabs: vec![TabLayout {
            kind: Kind::Workloads,
            namespace: "*".to_owned(),
            target: "v1/pods".to_owned(),
            zone: Zone::Main,
            group: 0,
        }],
        ..ContextLayout::default()
    }
}

const GOOD: &str = r#"{"version":1,"layouts":{"prod":{"tabs":[
{"kind":"workloads","namespace":"*","target":"v1/pods","zone":"main","group":0}]}}}"#;

// ---- ordering / ownership ---------------------------------------------------

#[test]
fn window_order_is_numeric_and_only_for_canonical_labels() {
    assert_eq!(window_order("main"), Some(0));
    assert_eq!(window_order("cw-1"), Some(1));
    assert_eq!(window_order("cw-2"), Some(2));
    assert_eq!(window_order("cw-10"), Some(10));
    for bad in [
        "", "cw-", "cw-0", "cw-01", "CW-1", "main2", "x", "cw-1 ", "../main",
    ] {
        assert_eq!(window_order(bad), None, "{bad:?} has no order");
    }
}

#[test]
fn owner_is_the_lowest_numeric_non_popout_window() {
    let none = BTreeSet::new();
    assert_eq!(owner_window(&labels(&["cw-10", "cw-2"]), &none), Some("cw-2"));
    assert_eq!(
        owner_window(&labels(&["cw-3", "main", "cw-1"]), &none),
        Some("main")
    );
    assert_eq!(
        owner_window(&labels(&["cw-2", "cw-3"]), &popouts(&["cw-2"])),
        Some("cw-3"),
        "a pop-out is never the owner"
    );
    assert_eq!(owner_window(&labels(&["cw-2"]), &popouts(&["cw-2"])), None);
    assert_eq!(owner_window(&labels(&[]), &none), None);
    assert_eq!(
        owner_window(&labels(&["bogus", "cw-4"]), &none),
        Some("cw-4"),
        "labels with no order are ignored"
    );
}

// ---- state: loads -----------------------------------------------------------

#[test]
fn a_fresh_state_is_writable_generation_zero_and_empty() {
    let state = LayoutState::new();
    assert!(state.writable());
    assert_eq!(state.generation(), 0);
    assert!(state.doc().layouts.is_empty());
    assert!(state.layout_for("prod").is_none());
}

#[test]
fn an_ok_load_replaces_the_doc_and_bumps_the_generation() {
    let mut state = LayoutState::new();
    let status = state.apply_load(parse_layout_file(GOOD.as_bytes()));
    assert_eq!(status, LoadStatus::Ok);
    assert_eq!(state.generation(), 1);
    assert_eq!(state.layout_for("prod").map(|l| l.tabs.len()), Some(1));
}

#[test]
fn a_defaulted_load_keeps_the_last_good_doc_and_generation() {
    let mut state = LayoutState::new();
    state.apply_load(parse_layout_file(GOOD.as_bytes()));
    let before = state.generation();
    let status = state.apply_load(parse_layout_file(b"not json"));
    assert!(matches!(status, LoadStatus::Defaulted(_)));
    assert_eq!(state.generation(), before);
    assert!(state.layout_for("prod").is_some(), "last good doc is kept");
    assert!(state.writable());
}

#[test]
fn a_newer_version_load_makes_the_state_read_only_until_a_later_ok_load() {
    let mut state = LayoutState::new();
    state.apply_load(parse_layout_file(GOOD.as_bytes()));
    let status = state.apply_load(parse_layout_file(br#"{"version":2,"layouts":{}}"#));
    assert_eq!(status, LoadStatus::NewerVersion);
    assert!(!state.writable());
    assert!(state.layout_for("prod").is_some(), "doc kept");
    state.apply_load(parse_layout_file(GOOD.as_bytes()));
    assert!(state.writable(), "a valid file makes it writable again");
}

// ---- state: who may save ----------------------------------------------------

#[test]
fn save_decision_checks_unbound_then_read_only_then_owner() {
    let mut state = LayoutState::new();
    let bound = labels(&["main", "cw-2"]);
    assert_eq!(state.save_decision("main", &bound), SaveDecision::Allowed);
    assert_eq!(state.save_decision("cw-2", &bound), SaveDecision::NotOwner);
    assert_eq!(
        state.save_decision("cw-9", &bound),
        SaveDecision::Unbound,
        "a window outside the bound set is unbound"
    );
    assert_eq!(state.save_decision("main", &[]), SaveDecision::Unbound);
    state.apply_load(parse_layout_file(br#"{"version":2,"layouts":{}}"#));
    assert_eq!(state.save_decision("main", &bound), SaveDecision::ReadOnly);
    assert_eq!(
        state.save_decision("main", &[]),
        SaveDecision::Unbound,
        "unbound wins over read-only"
    );
}

#[test]
fn a_popout_never_saves_and_ownership_moves_when_the_owner_closes() {
    let mut state = LayoutState::new();
    state.mark_popout("cw-2");
    assert!(state.is_popout("cw-2"));
    assert!(!state.is_popout("main"));
    let bound = labels(&["main", "cw-2"]);
    assert_eq!(state.save_decision("cw-2", &bound), SaveDecision::NotOwner);
    // The primary window closes: the next non-pop-out window becomes the owner.
    let bound = labels(&["cw-2", "cw-3"]);
    assert_eq!(state.save_decision("cw-3", &bound), SaveDecision::Allowed);
    assert_eq!(state.save_decision("cw-2", &bound), SaveDecision::NotOwner);
    state.clear_window("cw-2");
    assert!(!state.is_popout("cw-2"));
    state.clear_window("cw-2"); // idempotent
}

// ---- state: two-phase save --------------------------------------------------

#[test]
fn prepare_save_does_not_touch_the_state_and_finish_commits_once() {
    let mut state = LayoutState::new();
    let prepared = state.prepare_save("prod", one_tab_layout()).expect("valid");
    assert!(!prepared.bytes.is_empty());
    assert_eq!(state.generation(), 0, "prepare is pure");
    assert!(state.layout_for("prod").is_none(), "prepare is pure");
    // The write failed: the caller drops `prepared` — memory stays the last good doc.
    drop(prepared);
    assert_eq!(state.generation(), 0);
    assert!(state.layout_for("prod").is_none());

    let prepared = state.prepare_save("prod", one_tab_layout()).expect("valid");
    let bytes = prepared.bytes.clone();
    state.finish_save(prepared);
    assert_eq!(
        state.generation(),
        1,
        "bumped by exactly one, only after the write"
    );
    assert_eq!(state.layout_for("prod").map(|l| l.tabs.len()), Some(1));
    // The bytes are exactly what a reload would read back.
    let back = parse_layout_file(&bytes);
    assert_eq!(back.status, LoadStatus::Ok);
    assert_eq!(&back.doc, state.doc());
}

#[test]
fn prepare_save_rejects_bad_keys_without_side_effects() {
    let state = LayoutState::new();
    assert!(state.prepare_save("", one_tab_layout()).is_err());
    assert!(state.prepare_save("a\nb", one_tab_layout()).is_err());
    assert_eq!(state.generation(), 0);
    assert!(state.doc().layouts.is_empty());
}

#[test]
fn prepare_reset_removes_only_that_key() {
    let mut state = LayoutState::new();
    for key in ["prod", "staging"] {
        let prepared = state.prepare_save(key, one_tab_layout()).expect("valid");
        state.finish_save(prepared);
    }
    let reset = state.prepare_reset("prod").expect("valid key");
    state.finish_save(reset);
    assert!(state.layout_for("prod").is_none());
    assert!(state.layout_for("staging").is_some());
    assert_eq!(state.generation(), 3);
}
