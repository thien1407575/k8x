//! CS-15 wire-contract tests — logs viewer IPC (Channel payloads, request,
//! handle, pod containers) + boundary validation
//! (openspec/changes/cs-15-logs-viewer/design.md §Frozen interfaces).
//!
//! Lives in `k8x-core` because `k8x-app` has no test targets (tauri#14580).

use std::time::Duration;

use k8x_app_lib::ipc_error::IpcError;
use k8x_app_lib::logs::{
    LOG_BATCH_MAX_BYTES, LOG_BATCH_MAX_LINES, LOG_CREDIT_WINDOW_BYTES, LOG_FLUSH_TICK, LOG_LINE_QUEUE,
    LOG_SESSION_ID_PREFIX, LOG_SESSIONS_PER_CLUSTER_CAP, LOG_SESSIONS_PER_WINDOW_CAP, LOGS_OPEN_TIMEOUT,
    LogEndReason, LogEvent, LogStatus, LogsHandle, LogsStartRequest, MAX_SESSION_ID_LEN, MAX_SINCE_SECONDS,
    MAX_TAIL_LINES, validate_logs_request,
};
use k8x_kube::log_stream::{ContainerInfo, ContainerKind, LogLine, PodContainers};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

#[test]
fn frozen_constants() {
    // Values frozen by design.md (ipc-contract §11.7 credit window, 03-security
    // "logs 50k lines"); changing one is a contract change.
    assert_eq!(LOG_CREDIT_WINDOW_BYTES, 256 * 1024);
    assert_eq!(LOG_BATCH_MAX_LINES, 500);
    assert_eq!(LOG_BATCH_MAX_BYTES, 64 * 1024);
    assert_eq!(LOG_FLUSH_TICK, Duration::from_millis(50));
    assert_eq!(LOG_LINE_QUEUE, 256);
    assert_eq!(LOG_SESSIONS_PER_CLUSTER_CAP, 8);
    assert_eq!(LOG_SESSIONS_PER_WINDOW_CAP, 16);
    assert_eq!(MAX_TAIL_LINES, 50_000);
    assert_eq!(MAX_SINCE_SECONDS, 31_536_000);
    assert_eq!(LOGS_OPEN_TIMEOUT, Duration::from_secs(30));
    assert_eq!(LOG_SESSION_ID_PREFIX, "l-");
    assert_eq!(MAX_SESSION_ID_LEN, 64);
}

#[test]
fn lines_event_wire_shape() {
    assert_specta_type::<LogEvent>();
    let ev = LogEvent::Lines {
        seq: 2,
        lines: vec![
            LogLine {
                ts: Some("2026-11-12T10:00:00.000000001Z".to_owned()),
                text: "hello".to_owned(),
            },
            LogLine {
                ts: None,
                text: "cont".to_owned(),
            },
        ],
        bytes: 39,
    };
    assert_eq!(
        serde_json::to_value(&ev).expect("ser"),
        json!({
            "kind": "lines",
            "seq": 2,
            "lines": [
                { "ts": "2026-11-12T10:00:00.000000001Z", "text": "hello" },
                { "ts": null, "text": "cont" }
            ],
            "bytes": 39
        })
    );
}

#[test]
fn status_event_variants_are_state_tagged() {
    assert_specta_type::<LogStatus>();
    let cases = vec![
        (LogStatus::Live, json!({ "state": "live" })),
        (
            LogStatus::Ended {
                reason: LogEndReason::Eof,
            },
            json!({ "state": "ended", "reason": "eof" }),
        ),
        (
            LogStatus::Ended {
                reason: LogEndReason::Stopped,
            },
            json!({ "state": "ended", "reason": "stopped" }),
        ),
        (
            LogStatus::Failed {
                error: IpcError::K8s {
                    code: 404,
                    reason: "NotFound".to_owned(),
                    hint: "pod \"x\" not found".to_owned(),
                },
            },
            json!({ "state": "failed", "error": {
                "kind": "k8s", "code": 404, "reason": "NotFound", "hint": "pod \"x\" not found"
            }}),
        ),
    ];
    for (status, want) in cases {
        let ev = LogEvent::Status { seq: 1, status };
        assert_eq!(
            serde_json::to_value(&ev).expect("ser"),
            json!({ "kind": "status", "seq": 1, "status": want })
        );
    }
}

#[test]
fn start_request_deserializes_from_camel_case() {
    assert_specta_type::<LogsStartRequest>();
    let req: LogsStartRequest = serde_json::from_value(json!({
        "clusterId": "kind-k8x-test",
        "namespace": "checkout",
        "pod": "checkout-api-6b8d7f5c9-q8f2j",
        "container": "api",
        "previous": false,
        "follow": true,
        "tailLines": 500,
        "sinceSeconds": null
    }))
    .expect("de");
    assert_eq!(req.cluster_id, "kind-k8x-test");
    assert_eq!(req.container, "api");
    assert!(req.follow);
    assert_eq!(req.tail_lines, Some(500));
    assert_eq!(req.since_seconds, None);
}

#[test]
fn handle_and_containers_wire_shape() {
    assert_specta_type::<LogsHandle>();
    assert_specta_type::<PodContainers>();
    assert_eq!(
        serde_json::to_value(LogsHandle {
            session_id: "l-1".to_owned()
        })
        .expect("ser"),
        json!({ "sessionId": "l-1" })
    );
    let pc = PodContainers {
        containers: vec![
            ContainerInfo {
                name: "api".to_owned(),
                kind: ContainerKind::Main,
                restart_count: 3,
            },
            ContainerInfo {
                name: "init-db".to_owned(),
                kind: ContainerKind::Init,
                restart_count: 0,
            },
            ContainerInfo {
                name: "debugger".to_owned(),
                kind: ContainerKind::Ephemeral,
                restart_count: 0,
            },
        ],
        default_container: Some("api".to_owned()),
    };
    assert_eq!(
        serde_json::to_value(&pc).expect("ser"),
        json!({
            "containers": [
                { "name": "api", "kind": "main", "restartCount": 3 },
                { "name": "init-db", "kind": "init", "restartCount": 0 },
                { "name": "debugger", "kind": "ephemeral", "restartCount": 0 }
            ],
            "defaultContainer": "api"
        })
    );
}

// --- validate_logs_request (pure boundary validation) ---

fn ok_req() -> LogsStartRequest {
    LogsStartRequest {
        cluster_id: "kind-k8x-test".to_owned(),
        namespace: "checkout".to_owned(),
        pod: "checkout-api-6b8d7f5c9-q8f2j".to_owned(),
        container: "api".to_owned(),
        previous: true,
        follow: true,
        tail_lines: Some(500),
        since_seconds: Some(600),
    }
}

fn invalid_message(r: Result<k8x_kube::logs::LogRequest, IpcError>) -> String {
    match r {
        Err(IpcError::Invalid { message }) => message,
        other => panic!("expected IpcError::Invalid, got {other:?}"),
    }
}

#[test]
fn valid_request_maps_to_cs04_log_request_with_timestamps() {
    let lr = validate_logs_request(&ok_req()).expect("valid");
    assert_eq!(lr.namespace, "checkout");
    assert_eq!(lr.pod, "checkout-api-6b8d7f5c9-q8f2j");
    assert_eq!(lr.container.as_deref(), Some("api"));
    assert_eq!(lr.tail, Some(500));
    assert_eq!(lr.since_secs, Some(600));
    assert!(lr.follow);
    assert!(lr.previous);
    assert!(
        lr.timestamps,
        "UI stream always carries timestamps (display toggle only)"
    );
}

#[test]
fn optional_bounds_may_be_absent() {
    let lr = validate_logs_request(&LogsStartRequest {
        tail_lines: None,
        since_seconds: None,
        previous: false,
        follow: false,
        ..ok_req()
    })
    .expect("valid");
    assert_eq!(lr.tail, None);
    assert_eq!(lr.since_secs, None);
    assert!(!lr.follow);
    assert!(!lr.previous);
}

#[test]
fn bad_names_are_invalid_and_name_the_field() {
    let long = "a".repeat(254);
    for (req, field) in [
        (
            LogsStartRequest {
                cluster_id: "  ".to_owned(),
                ..ok_req()
            },
            "cluster",
        ),
        (
            LogsStartRequest {
                cluster_id: long.clone(),
                ..ok_req()
            },
            "cluster",
        ),
        (
            LogsStartRequest {
                namespace: "*".to_owned(),
                ..ok_req()
            },
            "namespace",
        ),
        (
            LogsStartRequest {
                namespace: "../x".to_owned(),
                ..ok_req()
            },
            "namespace",
        ),
        (
            LogsStartRequest {
                pod: "a/b?c".to_owned(),
                ..ok_req()
            },
            "pod",
        ),
        (
            LogsStartRequest {
                pod: long,
                ..ok_req()
            },
            "pod",
        ),
        (
            LogsStartRequest {
                container: String::new(),
                ..ok_req()
            },
            "container",
        ),
        (
            LogsStartRequest {
                container: "Api".to_owned(),
                ..ok_req()
            },
            "container",
        ),
    ] {
        let msg = invalid_message(validate_logs_request(&req));
        assert!(msg.contains(field), "message names `{field}`: {msg}");
    }
}

#[test]
fn tail_and_since_bounds() {
    for tail in [0, MAX_TAIL_LINES + 1] {
        let msg = invalid_message(validate_logs_request(&LogsStartRequest {
            tail_lines: Some(tail),
            ..ok_req()
        }));
        assert!(msg.contains("tailLines"), "{msg}");
    }
    for since in [0, MAX_SINCE_SECONDS + 1] {
        let msg = invalid_message(validate_logs_request(&LogsStartRequest {
            since_seconds: Some(since),
            ..ok_req()
        }));
        assert!(msg.contains("sinceSeconds"), "{msg}");
    }
    let edge = validate_logs_request(&LogsStartRequest {
        tail_lines: Some(MAX_TAIL_LINES),
        since_seconds: Some(MAX_SINCE_SECONDS),
        ..ok_req()
    })
    .expect("upper bounds are inclusive");
    assert_eq!(edge.tail, Some(MAX_TAIL_LINES));
    assert_eq!(edge.since_secs, Some(i64::from(MAX_SINCE_SECONDS)));
}
