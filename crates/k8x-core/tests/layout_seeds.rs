//! CS-31 slice 31-1 acceptance tests — pop-out / re-dock activity seeds
//! (openspec/changes/cs-31-layout/design.md §2.4 — frozen, READ-ONLY for the
//! implementer). Contracts, not structure.

use k8x_core::layout::{
    ActivitySeed, ActivitySeeds, Kind, LayoutError, MAX_LAYOUT_NAME_CHARS, MAX_LAYOUT_TARGET_CHARS,
    MAX_PENDING_SEEDS,
};

fn seed(kind: Kind) -> ActivitySeed {
    ActivitySeed {
        kind,
        namespace: "web".to_owned(),
        target: "apps/v1/deployments/api".to_owned(),
    }
}

#[test]
fn data_kinds_validate_and_session_kinds_cannot_move() {
    for kind in [
        Kind::Workloads,
        Kind::Resources,
        Kind::Yaml,
        Kind::Diff,
        Kind::Topology,
        Kind::Sessions,
        Kind::Settings,
    ] {
        assert_eq!(ActivitySeed::validated(seed(kind)).expect("movable").kind, kind);
    }
    for kind in [Kind::Logs, Kind::Terminal] {
        assert_eq!(
            ActivitySeed::validated(seed(kind)),
            Err(LayoutError::NotMovable),
            "live sessions are window-scoped (interim rule) and cannot be popped out"
        );
    }
}

#[test]
fn seed_strings_are_bounded_and_non_empty() {
    let long_ns = ActivitySeed {
        namespace: "n".repeat(MAX_LAYOUT_NAME_CHARS + 1),
        ..seed(Kind::Yaml)
    };
    let long_target = ActivitySeed {
        target: "t".repeat(MAX_LAYOUT_TARGET_CHARS + 1),
        ..seed(Kind::Yaml)
    };
    let empty_ns = ActivitySeed {
        namespace: String::new(),
        ..seed(Kind::Yaml)
    };
    for bad in [long_ns, long_target, empty_ns] {
        assert!(ActivitySeed::validated(bad).is_err());
    }
    let max = ActivitySeed {
        namespace: "n".repeat(MAX_LAYOUT_NAME_CHARS),
        target: "t".repeat(MAX_LAYOUT_TARGET_CHARS),
        ..seed(Kind::Yaml)
    };
    assert!(ActivitySeed::validated(max).is_ok());
}

#[test]
fn a_seed_is_one_shot_and_scoped_to_its_window() {
    let mut seeds = ActivitySeeds::new();
    assert!(seeds.is_empty());
    seeds.put("cw-2", seed(Kind::Yaml)).expect("room");
    assert_eq!(seeds.len(), 1);
    assert!(seeds.take("cw-3").is_none(), "another window cannot take it");
    assert_eq!(seeds.take("cw-2"), Some(seed(Kind::Yaml)));
    assert!(seeds.take("cw-2").is_none(), "second take is empty");
    assert!(seeds.is_empty());
}

#[test]
fn putting_again_for_the_same_window_replaces_the_slot() {
    let mut seeds = ActivitySeeds::new();
    seeds.put("cw-2", seed(Kind::Yaml)).expect("room");
    seeds.put("cw-2", seed(Kind::Diff)).expect("replace");
    assert_eq!(seeds.len(), 1);
    assert_eq!(seeds.take("cw-2").map(|s| s.kind), Some(Kind::Diff));
}

#[test]
fn pending_seeds_are_capped_but_replacing_at_the_cap_is_allowed() {
    let mut seeds = ActivitySeeds::new();
    for i in 0..MAX_PENDING_SEEDS {
        seeds
            .put(&format!("cw-{}", i + 1), seed(Kind::Yaml))
            .expect("below cap");
    }
    assert_eq!(
        seeds.put("cw-99", seed(Kind::Yaml)),
        Err(LayoutError::TooManySeeds)
    );
    assert_eq!(seeds.len(), MAX_PENDING_SEEDS);
    seeds
        .put("cw-1", seed(Kind::Diff))
        .expect("replace existing slot at the cap");
}

#[test]
fn a_closed_window_drops_its_slot() {
    let mut seeds = ActivitySeeds::new();
    seeds.put("cw-2", seed(Kind::Yaml)).expect("room");
    seeds.remove_window("cw-2");
    assert!(seeds.is_empty());
    assert!(seeds.take("cw-2").is_none());
    seeds.remove_window("cw-404"); // unknown window: no-op, no panic
}
