//! CS-33 G2-33-2b MED-1 — the helm READ gate (`HelmReadSlots`): ≤ 4 helm
//! read processes app-wide, ≤ 2 per window, released on drop, independent of
//! the mutation slots (`HelmSlots`, 2 / 1). Opus fix round, 2026-11-21.

use std::sync::Arc;

use k8x_helm::{
    HelmReadSlots, HelmSlots, HelmUnavailableReason, MAX_CONCURRENT, MAX_CONCURRENT_READS,
    MAX_READS_PER_WINDOW, hint,
};

#[test]
fn read_caps_are_the_documented_constants() {
    assert_eq!(MAX_CONCURRENT_READS, 4);
    assert_eq!(MAX_READS_PER_WINDOW, 2);
    assert_eq!(MAX_CONCURRENT, 2, "mutation slots unchanged");
}

#[test]
fn the_per_window_cap_is_two_reads() {
    let slots = Arc::new(HelmReadSlots::new());
    let a = slots.try_acquire("w1").expect("first read");
    let b = slots.try_acquire("w1").expect("second read");
    assert!(slots.try_acquire("w1").is_none(), "≤ 2 reads per window");
    assert!(slots.try_acquire("w2").is_some(), "another window is not blocked");
    drop(a);
    assert!(slots.try_acquire("w1").is_some(), "a freed read slot is reusable");
    drop(b);
}

#[test]
fn the_app_wide_cap_is_four_reads() {
    let slots = Arc::new(HelmReadSlots::new());
    let held: Vec<_> = ["w1", "w1", "w2", "w2"]
        .iter()
        .map(|w| slots.try_acquire(w).expect("under the cap"))
        .collect();
    assert_eq!(slots.held(), 4);
    assert!(slots.try_acquire("w3").is_none(), "≤ 4 reads app-wide");
    drop(held);
    assert_eq!(slots.held(), 0);
    assert!(slots.try_acquire("w3").is_some());
}

#[test]
fn every_guard_releases_its_slot_on_drop() {
    let slots = Arc::new(HelmReadSlots::new());
    for _ in 0..10 {
        let a = slots.try_acquire("w1").expect("free");
        let b = slots.try_acquire("w1").expect("free");
        assert_eq!(slots.held(), 2);
        drop(a);
        drop(b);
        assert_eq!(slots.held(), 0, "no leak across rounds");
    }
}

#[test]
fn a_guard_moved_into_a_thread_releases_when_the_thread_ends() {
    let slots = Arc::new(HelmReadSlots::new());
    let guard = slots.try_acquire("w1").expect("free");
    let handle = std::thread::spawn(move || drop(guard));
    assert!(handle.join().is_ok());
    assert_eq!(slots.held(), 0);
}

#[test]
fn reads_and_mutation_slots_are_independent() {
    let reads = Arc::new(HelmReadSlots::new());
    let mutations = Arc::new(HelmSlots::new());
    let r: Vec<_> = ["w1", "w1", "w2", "w2"]
        .iter()
        .map(|w| reads.try_acquire(w).expect("read"))
        .collect();
    // Reads full: mutations still available (a read never blocks a mutation).
    let m1 = mutations
        .try_acquire("w1")
        .expect("mutation slot free while reads are full");
    let m2 = mutations.try_acquire("w2").expect("second mutation slot");
    assert!(mutations.try_acquire("w3").is_none(), "mutation cap unchanged");
    drop(r);
    // Mutations full: reads available again.
    assert!(
        reads.try_acquire("w1").is_some(),
        "reads unaffected by mutation slots"
    );
    drop(m1);
    drop(m2);
}

#[test]
fn debug_of_the_read_gate_prints_counts_only() {
    let slots = Arc::new(HelmReadSlots::new());
    let guard = slots.try_acquire("secret-window-label").expect("free");
    let text = format!("{slots:?} {guard:?}");
    assert!(!text.contains("secret-window-label"), "{text}");
}

#[test]
fn busy_is_a_camel_case_reason_with_a_static_hint() {
    assert_eq!(
        serde_json::to_value(HelmUnavailableReason::Busy).expect("ser"),
        serde_json::json!("busy")
    );
    assert!(!hint(HelmUnavailableReason::Busy).is_empty());
}
