//! CS-31 red pass 2 (security-design review LOW-1, ruled by Opus) — a corrupt
//! `layout.json` is never silently replaced. After a `Defaulted(BadShape |
//! NotJson | TooLarge)` load the store is READ-ONLY for the session:
//! `layout_save` is a no-op until `layout_reset` (explicit user action).
//! Frozen, READ-ONLY for the implementer. `layout_state.rs` is untouched: its
//! `a_defaulted_load_keeps_the_last_good_doc_and_generation` still holds
//! (`writable()` keeps meaning "no newer-version file"); the new block is
//! visible through `save_decision` only.

use k8x_core::layout::{
    ContextLayout, Kind, LayoutState, LoadFailure, LoadStatus, MAX_LAYOUT_FILE_BYTES, SaveDecision,
    TabLayout, Zone, parse_layout_file,
};

const GOOD: &str = r#"{"version":1,"layouts":{"prod":{"tabs":[
{"kind":"workloads","namespace":"*","target":"v1/pods","zone":"main","group":0}]}}}"#;

fn bound() -> Vec<String> {
    vec!["main".to_owned()]
}

fn corrupt_files() -> Vec<(LoadFailure, Vec<u8>)> {
    vec![
        (LoadFailure::NotJson, b"not json {".to_vec()),
        (LoadFailure::BadShape, b"[]".to_vec()),
        (LoadFailure::TooLarge, vec![b' '; MAX_LAYOUT_FILE_BYTES + 1]),
    ]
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

#[test]
fn every_corrupt_file_class_blocks_saving_until_reset() {
    for (failure, bytes) in corrupt_files() {
        let mut state = LayoutState::new();
        let status = state.apply_load(parse_layout_file(&bytes));
        assert_eq!(status, LoadStatus::Defaulted(failure));
        assert_eq!(
            state.save_decision("main", &bound()),
            SaveDecision::ReadOnly,
            "{failure:?}: the hand-edited file must not be replaced by a save"
        );
    }
}

#[test]
fn a_corrupt_reload_after_a_good_load_blocks_saving_and_keeps_the_last_good_doc() {
    let mut state = LayoutState::new();
    state.apply_load(parse_layout_file(GOOD.as_bytes()));
    assert_eq!(state.save_decision("main", &bound()), SaveDecision::Allowed);
    let generation = state.generation();

    state.apply_load(parse_layout_file(b"{ truncated"));
    assert_eq!(state.save_decision("main", &bound()), SaveDecision::ReadOnly);
    assert!(
        state.layout_for("prod").is_some(),
        "last good doc stays in memory"
    );
    assert_eq!(
        state.generation(),
        generation,
        "a defaulted load changes nothing else"
    );
}

#[test]
fn the_block_does_not_hide_unbound() {
    let mut state = LayoutState::new();
    state.apply_load(parse_layout_file(b"nope"));
    assert_eq!(
        state.save_decision("main", &[]),
        SaveDecision::Unbound,
        "unbound still wins over read-only (check order unchanged)"
    );
}

#[test]
fn an_explicit_reset_lifts_the_block() {
    let mut state = LayoutState::new();
    state.apply_load(parse_layout_file(b"nope"));
    assert_eq!(state.save_decision("main", &bound()), SaveDecision::ReadOnly);

    let reset = state.prepare_reset("prod").expect("valid key");
    state.finish_save(reset);
    assert_eq!(
        state.save_decision("main", &bound()),
        SaveDecision::Allowed,
        "layout_reset is the explicit user action that replaces the file"
    );
    let prepared = state.prepare_save("prod", one_tab_layout()).expect("valid");
    state.finish_save(prepared);
    assert!(state.layout_for("prod").is_some());
}

#[test]
fn a_prepared_but_uncommitted_reset_does_not_lift_the_block() {
    let mut state = LayoutState::new();
    state.apply_load(parse_layout_file(b"nope"));
    // The reset write failed: the caller dropped the PreparedSave.
    drop(state.prepare_reset("prod").expect("valid key"));
    assert_eq!(state.save_decision("main", &bound()), SaveDecision::ReadOnly);
}

#[test]
fn a_newer_version_file_stays_read_only_after_a_reset() {
    let mut state = LayoutState::new();
    state.apply_load(parse_layout_file(br#"{"version":2,"layouts":{}}"#));
    assert!(!state.writable());
    // Even if a reset were attempted, the newer-version file is never written.
    if let Ok(reset) = state.prepare_reset("prod") {
        state.finish_save(reset);
    }
    assert_eq!(state.save_decision("main", &bound()), SaveDecision::ReadOnly);
}
