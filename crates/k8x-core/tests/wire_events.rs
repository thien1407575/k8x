//! CS-08b-1 wire-contract tests — `resource_events` payload shape +
//! boundary validation (openspec/changes/cs-08b-inspector-events/design.md
//! §Frozen interfaces).
//!
//! Lives in `k8x-core` because `k8x-app` has no test targets (tauri#14580).

use k8x_app_lib::inspect::{EVENTS_KIND_POD, validate_events_args};
use k8x_app_lib::ipc_error::IpcError;
use k8x_kube::events::{KubeEvent, KubeEventType, ResourceEvents};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

#[test]
fn resource_events_wire_shape() {
    assert_specta_type::<ResourceEvents>();
    let sample = ResourceEvents {
        events: vec![
            KubeEvent {
                type_: KubeEventType::Warning,
                reason: Some("BackOff".to_owned()),
                message: Some("Back-off restarting failed container".to_owned()),
                count: 12,
                source: Some("kubelet, worker-2".to_owned()),
                field_path: Some("spec.containers{api}".to_owned()),
                first_seen: Some("2026-11-13T11:00:00Z".to_owned()),
                last_seen: Some("2026-11-13T11:55:00Z".to_owned()),
                age_secs: Some(300),
                first_age_secs: Some(3600),
            },
            KubeEvent {
                type_: KubeEventType::Other,
                reason: None,
                message: None,
                count: 1,
                source: None,
                field_path: None,
                first_seen: None,
                last_seen: None,
                age_secs: None,
                first_age_secs: None,
            },
        ],
        truncated: true,
    };
    assert_eq!(
        serde_json::to_value(sample).expect("ser"),
        json!({
            "events": [
                {
                    "type": "Warning",
                    "reason": "BackOff",
                    "message": "Back-off restarting failed container",
                    "count": 12,
                    "source": "kubelet, worker-2",
                    "fieldPath": "spec.containers{api}",
                    "firstSeen": "2026-11-13T11:00:00Z",
                    "lastSeen": "2026-11-13T11:55:00Z",
                    "ageSecs": 300,
                    "firstAgeSecs": 3600
                },
                {
                    "type": "Other",
                    "reason": null,
                    "message": null,
                    "count": 1,
                    "source": null,
                    "fieldPath": null,
                    "firstSeen": null,
                    "lastSeen": null,
                    "ageSecs": null,
                    "firstAgeSecs": null
                }
            ],
            "truncated": true
        })
    );
    assert_eq!(
        serde_json::to_value(KubeEventType::Normal).expect("ser"),
        json!("Normal")
    );
}

fn invalid_message(r: Result<(), IpcError>) -> String {
    match r {
        Err(IpcError::Invalid { message }) => message,
        other => panic!("expected Invalid, got {other:?}"),
    }
}

#[test]
fn validate_events_accepts_valid_args() {
    assert_eq!(EVENTS_KIND_POD, "Pod");
    assert!(validate_events_args("kind-k8x-test", "default", "Pod", "nginx-7d9f8b6c4-x2k9p").is_ok());
    assert!(
        validate_events_args(
            "arn:aws:eks:eu-west-1:123:cluster/prod",
            "kube-system",
            "Pod",
            "coredns.v1"
        )
        .is_ok()
    );
    assert!(validate_events_args(&"c".repeat(253), &"n".repeat(63), "Pod", &"p".repeat(253)).is_ok());
}

#[test]
fn validate_events_rejects_bad_cluster_id() {
    for id in ["", "   ", &"c".repeat(254)] {
        let msg = invalid_message(validate_events_args(id, "default", "Pod", "p"));
        assert!(msg.contains("clusterId"), "{msg}");
    }
}

#[test]
fn validate_events_rejects_bad_namespace() {
    for ns in ["", "*", "Default", "default/secrets?", "-a", &"n".repeat(64)] {
        let msg = invalid_message(validate_events_args("c", ns, "Pod", "p"));
        assert!(msg.contains("namespace"), "{ns:?}: {msg}");
    }
}

#[test]
fn validate_events_rejects_unsupported_kind() {
    for kind in ["", "pod", "Pods", "Secret", "ReplicaSet", "Pod "] {
        let msg = invalid_message(validate_events_args("c", "default", kind, "p"));
        assert!(msg.contains("kind"), "{kind:?}: {msg}");
    }
}

#[test]
fn validate_events_rejects_bad_name_without_echoing_long_input() {
    for name in [
        "",
        "../secrets",
        "p,involvedObject.kind=Secret",
        "p=x",
        "P",
        "a..b",
        &"p".repeat(254),
    ] {
        let msg = invalid_message(validate_events_args("c", "default", "Pod", name));
        assert!(msg.contains("name"), "{name:?}: {msg}");
    }
    let hostile = format!("x\u{1b}[2J{}", "y".repeat(500));
    let msg = invalid_message(validate_events_args("c", "default", "Pod", &hostile));
    assert!(!msg.contains('\u{1b}'), "control chars must be escaped: {msg:?}");
    assert!(
        !msg.contains(&"y".repeat(100)),
        "input echo must be capped at 64 chars: {msg}"
    );
}

#[test]
fn validate_events_checks_fields_in_order() {
    let msg = invalid_message(validate_events_args("", "*", "Secret", "../x"));
    assert!(msg.contains("clusterId"), "{msg}");
    let msg = invalid_message(validate_events_args("c", "*", "Secret", "../x"));
    assert!(msg.contains("namespace"), "{msg}");
    let msg = invalid_message(validate_events_args("c", "default", "Secret", "../x"));
    assert!(msg.contains("kind"), "{msg}");
}
