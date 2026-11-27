//! CS-06 acceptance tests — live pods table feed, pure parts
//! (openspec/changes/cs-06-live-table/design.md §Acceptance tests).
//!
//! No cluster needed: `PodTableSync`, `DeltaCoalescer`, `size_gate` and
//! `validate_selector` are pure. Watcher events are built from JSON fixtures.

use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use kube::runtime::watcher::Event;
use serde_json::json;

use k8x_core::K8xError;
use k8x_kube::pod_table::{
    DEFAULT_LARGE_LIST_THRESHOLD, DeltaCoalescer, HARD_MAX_ROWS, ListProbe, MAX_SELECTOR_LEN, PodDelta,
    PodKey, PodTableSync, PodUpsert, PodWatchUpdate, SizeGate, size_gate, validate_selector,
};
use k8x_kube::resources::PodRow;

fn now() -> Timestamp {
    "2026-11-10T12:00:00Z"
        .parse::<Timestamp>()
        .expect("test-only fixed timestamp")
}

fn pod(name: &str, uid: &str, rv: &str, phase: &str) -> Pod {
    serde_json::from_value(json!({
        "metadata": {
            "name": name,
            "namespace": "checkout",
            "uid": uid,
            "resourceVersion": rv,
            "creationTimestamp": "2026-11-10T11:00:00Z",
            "labels": { "app": "SECRET-LABEL-MARKER" },
            "annotations": { "note": "SECRET-ANNOTATION-MARKER" }
        },
        "spec": {
            "nodeName": "node-1",
            "containers": [{
                "name": "api",
                "image": "acme/api:1",
                "env": [{ "name": "TOKEN", "value": "SECRET-ENV-MARKER" }]
            }]
        },
        "status": {
            "phase": phase,
            "podIP": "10.0.0.1",
            "containerStatuses": [{
                "name": "api", "ready": true, "restartCount": 2,
                "state": { "running": { "startedAt": "2026-11-10T11:00:30Z" } }
            }]
        }
    }))
    .expect("valid Pod JSON fixture")
}

fn upsert_of(updates: &[PodWatchUpdate]) -> &PodUpsert {
    match updates {
        [PodWatchUpdate::Delta(PodDelta::Upsert(u))] => u,
        other => panic!("expected exactly one Upsert, got {other:?}"),
    }
}

/// Hand-built upsert (independent of `PodTableSync`, so coalescer tests
/// exercise the coalescer only).
fn up(uid: &str, rv: &str) -> PodDelta {
    PodDelta::Upsert(Box::new(PodUpsert {
        uid: uid.to_owned(),
        resource_version: rv.to_owned(),
        created_at: Some("2026-11-10T11:00:00Z".to_owned()),
        row: PodRow {
            name: format!("pod-{uid}"),
            namespace: "checkout".to_owned(),
            ready: "1/1".to_owned(),
            status: "Running".to_owned(),
            restarts: 0,
            age_secs: Some(3600),
            ip: None,
            node: None,
            ports: Vec::new(),
            containers: Vec::new(),
            default_container: None,
        },
        // CS-06b-2a superseded (design.md §Superseded tests): additive field.
        labels: None,
    }))
}

fn del(uid: &str) -> PodDelta {
    PodDelta::Delete(PodKey { uid: uid.to_owned() })
}

// ---------------------------------------------------------------- PodTableSync

#[test]
fn initial_sync_emits_resync_markers_upserts_then_live() {
    let mut sync = PodTableSync::new(HARD_MAX_ROWS);
    assert_eq!(
        sync.on_event(&Event::Init, now()),
        vec![PodWatchUpdate::Delta(PodDelta::ResyncStart)]
    );
    let a = sync.on_event(&Event::InitApply(pod("a", "uid-a", "10", "Running")), now());
    let u = upsert_of(&a);
    assert_eq!(u.uid, "uid-a");
    assert_eq!(u.resource_version, "10");
    assert_eq!(u.row.name, "a");
    assert_eq!(u.row.status, "Running");
    assert_eq!(u.row.restarts, 2);
    assert_eq!(u.row.age_secs, Some(3600));
    assert_eq!(u.created_at.as_deref(), Some("2026-11-10T11:00:00Z"));
    assert_eq!(
        sync.on_event(&Event::InitDone, now()),
        vec![PodWatchUpdate::Delta(PodDelta::ResyncDone), PodWatchUpdate::Live]
    );
}

#[test]
fn apply_and_delete_map_to_upsert_and_delete() {
    let mut sync = PodTableSync::new(HARD_MAX_ROWS);
    let a = sync.on_event(&Event::Apply(pod("a", "uid-a", "11", "Pending")), now());
    assert_eq!(upsert_of(&a).row.status, "Pending");
    assert_eq!(
        sync.on_event(&Event::Delete(pod("a", "uid-a", "12", "Running")), now()),
        vec![PodWatchUpdate::Delta(del("uid-a"))]
    );
}

#[test]
fn relist_after_gone_is_bracketed_so_ui_can_drop_vanished_rows() {
    // 410 Gone → kube-runtime relists: Init, InitApply*, InitDone again.
    let mut sync = PodTableSync::new(HARD_MAX_ROWS);
    for ev in [
        Event::Init,
        Event::InitApply(pod("a", "uid-a", "1", "Running")),
        Event::InitDone,
    ] {
        let _ = sync.on_event(&ev, now());
    }
    assert_eq!(
        sync.on_event(&Event::Init, now()),
        vec![PodWatchUpdate::Delta(PodDelta::ResyncStart)]
    );
    let b = sync.on_event(&Event::InitApply(pod("b", "uid-b", "5", "Running")), now());
    assert_eq!(upsert_of(&b).uid, "uid-b");
    let done = sync.on_event(&Event::InitDone, now());
    assert_eq!(done.first(), Some(&PodWatchUpdate::Delta(PodDelta::ResyncDone)));
}

#[test]
fn transient_errors_report_reconnecting_then_live_on_recovery() {
    let mut sync = PodTableSync::new(HARD_MAX_ROWS);
    assert_eq!(
        sync.on_transient_error(),
        vec![PodWatchUpdate::Reconnecting { attempt: 1 }]
    );
    assert_eq!(
        sync.on_transient_error(),
        vec![PodWatchUpdate::Reconnecting { attempt: 2 }]
    );
    let next = sync.on_event(&Event::Apply(pod("a", "uid-a", "7", "Running")), now());
    assert_eq!(next.first(), Some(&PodWatchUpdate::Live));
    assert!(matches!(
        next.get(1),
        Some(PodWatchUpdate::Delta(PodDelta::Upsert(_)))
    ));
    assert_eq!(next.len(), 2);
    // Counter resets after recovery.
    assert_eq!(
        sync.on_transient_error(),
        vec![PodWatchUpdate::Reconnecting { attempt: 1 }]
    );
}

#[test]
fn hard_cap_stops_the_subscription() {
    let mut sync = PodTableSync::new(2);
    let _ = sync.on_event(&Event::Init, now());
    let _ = sync.on_event(&Event::InitApply(pod("a", "uid-a", "1", "Running")), now());
    let _ = sync.on_event(&Event::InitApply(pod("b", "uid-b", "1", "Running")), now());
    let over = sync.on_event(&Event::InitApply(pod("c", "uid-c", "1", "Running")), now());
    assert_eq!(over, vec![PodWatchUpdate::TooLarge { count: 3, limit: 2 }]);
    assert!(sync.is_stopped());
    assert!(sync.on_event(&Event::InitDone, now()).is_empty());
    assert!(sync.on_transient_error().is_empty());
}

#[test]
fn pods_without_uid_are_skipped() {
    let mut sync = PodTableSync::new(HARD_MAX_ROWS);
    let no_uid: Pod = serde_json::from_value(json!({
        "metadata": { "name": "x", "namespace": "ns" },
        "spec": { "containers": [{ "name": "a" }] }
    }))
    .expect("fixture");
    assert!(sync.on_event(&Event::Apply(no_uid), now()).is_empty());
}

#[test]
fn deltas_never_carry_labels_annotations_or_env() {
    let mut sync = PodTableSync::new(HARD_MAX_ROWS);
    let out = sync.on_event(&Event::Apply(pod("a", "uid-a", "1", "Running")), now());
    let wire = serde_json::to_string(&upsert_of(&out)).expect("serializable");
    for marker in [
        "SECRET-LABEL-MARKER",
        "SECRET-ANNOTATION-MARKER",
        "SECRET-ENV-MARKER",
    ] {
        assert!(
            !wire.contains(marker),
            "{marker} leaked into the wire row: {wire}"
        );
    }
}

// ------------------------------------------------------------- wire shape

#[test]
fn pod_delta_wire_shape_is_op_tagged_camel_case() {
    assert_eq!(
        serde_json::to_value(PodDelta::ResyncStart).expect("ser"),
        json!({ "op": "resyncStart" })
    );
    assert_eq!(
        serde_json::to_value(PodDelta::ResyncDone).expect("ser"),
        json!({ "op": "resyncDone" })
    );
    assert_eq!(
        serde_json::to_value(del("u1")).expect("ser"),
        json!({ "op": "delete", "uid": "u1" })
    );
    let v = serde_json::to_value(up("u2", "9")).expect("ser");
    assert_eq!(v["op"], "upsert");
    assert_eq!(v["uid"], "u2");
    assert_eq!(v["resourceVersion"], "9");
    assert_eq!(v["createdAt"], "2026-11-10T11:00:00Z");
    assert_eq!(v["row"]["ageSecs"], 3600);
}

// ---------------------------------------------------------- DeltaCoalescer

#[test]
fn coalescer_dedupes_by_uid_keeping_first_position_and_last_value() {
    let mut c = DeltaCoalescer::new(100);
    c.push(up("a", "1"));
    c.push(up("b", "1"));
    c.push(up("a", "2"));
    assert!(!c.is_empty());
    assert_eq!(c.drain_batch(), vec![up("a", "2"), up("b", "1")]);
    assert!(c.is_empty());
    assert!(c.drain_batch().is_empty());
}

#[test]
fn coalescer_upsert_then_delete_collapses_to_delete() {
    let mut c = DeltaCoalescer::new(100);
    c.push(up("a", "1"));
    c.push(del("a"));
    assert_eq!(c.drain_batch(), vec![del("a")]);
}

#[test]
fn coalescer_never_merges_across_resync_markers() {
    let mut c = DeltaCoalescer::new(100);
    c.push(up("a", "1"));
    c.push(PodDelta::ResyncStart);
    c.push(up("a", "2"));
    c.push(PodDelta::ResyncDone);
    assert_eq!(
        c.drain_batch(),
        vec![
            up("a", "1"),
            PodDelta::ResyncStart,
            up("a", "2"),
            PodDelta::ResyncDone
        ]
    );
}

#[test]
fn coalescer_batches_are_bounded() {
    let mut c = DeltaCoalescer::new(2);
    for uid in ["a", "b", "c"] {
        c.push(up(uid, "1"));
    }
    assert_eq!(c.drain_batch(), vec![up("a", "1"), up("b", "1")]);
    assert_eq!(c.drain_batch(), vec![up("c", "1")]);
    assert!(c.is_empty());
}

// --------------------------------------------------------------- size gate

#[test]
fn size_gate_uses_remaining_item_count_when_present() {
    let t = DEFAULT_LARGE_LIST_THRESHOLD;
    assert_eq!(t, 2000);
    let big = ListProbe {
        returned: 1,
        remaining: Some(4999),
        has_continue: true,
    };
    assert_eq!(size_gate(&big, t), SizeGate::TooLarge { count: 5000 });
    let edge = ListProbe {
        returned: 1,
        remaining: Some(1999),
        has_continue: true,
    };
    assert_eq!(
        size_gate(&edge, t),
        SizeGate::Within,
        "equal to threshold is within"
    );
    let small = ListProbe {
        returned: 1,
        remaining: Some(10),
        has_continue: true,
    };
    assert_eq!(size_gate(&small, t), SizeGate::Within);
}

#[test]
fn size_gate_without_remaining_count() {
    let t = 2000;
    // Selectors present → apiserver omits remainingItemCount.
    let unknown = ListProbe {
        returned: 1,
        remaining: None,
        has_continue: true,
    };
    assert_eq!(size_gate(&unknown, t), SizeGate::Undetermined);
    let over = ListProbe {
        returned: 2001,
        remaining: None,
        has_continue: true,
    };
    assert_eq!(size_gate(&over, t), SizeGate::TooLarge { count: 2001 });
    let all = ListProbe {
        returned: 37,
        remaining: None,
        has_continue: false,
    };
    assert_eq!(size_gate(&all, t), SizeGate::Within);
    let exact = ListProbe {
        returned: 2000,
        remaining: None,
        has_continue: false,
    };
    assert_eq!(size_gate(&exact, t), SizeGate::Within);
}

#[test]
fn size_gate_saturates_huge_counts() {
    let p = ListProbe {
        returned: 1,
        remaining: Some(u64::MAX),
        has_continue: true,
    };
    assert_eq!(size_gate(&p, 2000), SizeGate::TooLarge { count: u32::MAX });
}

// -------------------------------------------------------- selector validation

#[test]
fn selector_validation_accepts_kubectl_selectors() {
    for ok in [
        "app=web,tier!=db",
        "env in (prod,stg)",
        "!canary",
        "status.phase!=Running",
    ] {
        assert!(
            validate_selector("label_selector", ok).is_ok(),
            "{ok} should pass"
        );
    }
    let max = "a".repeat(MAX_SELECTOR_LEN);
    assert!(validate_selector("label_selector", &max).is_ok());
}

#[test]
fn selector_validation_rejects_blank_oversized_and_control_chars() {
    let too_long = "a".repeat(MAX_SELECTOR_LEN + 1);
    for bad in ["", "   ", too_long.as_str(), "app=web\u{0}", "app=web\nx=y"] {
        match validate_selector("field_selector", bad) {
            Err(K8xError::IpcValidation(msg)) => {
                assert!(
                    msg.contains("field_selector"),
                    "message must name the field: {msg}"
                );
                assert!(!msg.contains("app=web"), "raw value must not be echoed: {msg}");
            }
            other => panic!("{bad:?} must be rejected with IpcValidation, got {other:?}"),
        }
    }
}

#[test]
fn bad_request_gets_a_selector_hint_other_errors_untouched() {
    use k8x_core::K8sErrorCode;
    use k8x_kube::pod_table::refine_selector_error;

    let bad = K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "BadRequest".to_owned(),
        hint: "unexpected API response".to_owned(),
    };
    match refine_selector_error(bad) {
        K8xError::K8s { reason, hint, .. } => {
            assert_eq!(reason, "BadRequest");
            assert!(hint.contains("selector"), "{hint}");
        }
        other => panic!("kind must stay K8s, got {other:?}"),
    }

    let forbidden = K8xError::K8s {
        code: K8sErrorCode::Forbidden,
        reason: "Forbidden".to_owned(),
        hint: "check RBAC".to_owned(),
    };
    match refine_selector_error(forbidden) {
        K8xError::K8s { hint, .. } => assert_eq!(hint, "check RBAC"),
        other => panic!("unexpected {other:?}"),
    }
}
