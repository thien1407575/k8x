//! CS-08a wire-contract tests — `resource_describe_pod` payload shape +
//! boundary validation (openspec/changes/cs-08a-row-keys-describe/design.md
//! §Frozen interfaces).
//!
//! Lives in `k8x-core` because `k8x-app` has no test targets (tauri#14580).

use k8x_app_lib::inspect::validate_describe_args;
use k8x_app_lib::ipc_error::IpcError;
use k8x_kube::describe::{
    ConditionInfo, ContainerDescribe, ContainerPhase, ContainerResources, ContainerStateInfo, EnvFromInfo,
    EnvFromKind, EnvSource, EnvVarInfo, KeyValue, OwnerInfo, PodDescribe, PortInfo, QosClass,
    ResourceQuantity,
};
use k8x_kube::log_stream::ContainerKind;
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

fn sample() -> PodDescribe {
    PodDescribe {
        name: "api-1".to_owned(),
        namespace: "checkout".to_owned(),
        status: "Running".to_owned(),
        phase: Some("Running".to_owned()),
        node: Some("worker-2".to_owned()),
        pod_ip: Some("10.0.0.1".to_owned()),
        host_ip: None,
        qos_class: Some(QosClass::BestEffort),
        service_account: Some("default".to_owned()),
        priority_class: None,
        controlled_by: Some(OwnerInfo {
            kind: "ReplicaSet".to_owned(),
            name: "api".to_owned(),
        }),
        created_at: Some("2026-11-12T10:00:00Z".to_owned()),
        labels: vec![KeyValue {
            key: "app".to_owned(),
            value: "api".to_owned(),
        }],
        annotations: vec![],
        last_applied_bytes: Some(42),
        conditions: vec![ConditionInfo {
            type_: "Ready".to_owned(),
            status: "True".to_owned(),
            reason: None,
            message: None,
            last_transition: Some("2026-11-12T10:01:00Z".to_owned()),
        }],
        containers: vec![ContainerDescribe {
            name: "api".to_owned(),
            kind: ContainerKind::Main,
            image: "nginx".to_owned(),
            ready: true,
            restart_count: 1,
            state: ContainerStateInfo {
                state: ContainerPhase::Running,
                reason: None,
                message: None,
                exit_code: None,
                started_at: Some("2026-11-12T10:00:30Z".to_owned()),
                finished_at: None,
            },
            last_state: Some(ContainerStateInfo {
                state: ContainerPhase::Terminated,
                reason: Some("OOMKilled".to_owned()),
                message: None,
                exit_code: Some(137),
                started_at: None,
                finished_at: None,
            }),
            oom_killed: true,
            resources: ContainerResources {
                requests: vec![ResourceQuantity {
                    resource: "cpu".to_owned(),
                    value: "250m".to_owned(),
                }],
                limits: vec![],
            },
            ports: vec![PortInfo {
                name: None,
                container_port: 8080,
                protocol: Some("TCP".to_owned()),
            }],
            env: vec![
                EnvVarInfo {
                    name: "A".to_owned(),
                    from: EnvSource::Value {
                        value: "1".to_owned(),
                        redacted: false,
                    },
                },
                EnvVarInfo {
                    name: "B".to_owned(),
                    from: EnvSource::SecretKeyRef {
                        name: "s".to_owned(),
                        key: "k".to_owned(),
                    },
                },
                EnvVarInfo {
                    name: "C".to_owned(),
                    from: EnvSource::Unknown,
                },
            ],
            env_from: vec![EnvFromInfo {
                kind: EnvFromKind::ConfigMap,
                name: "cfg".to_owned(),
                prefix: None,
            }],
        }],
        truncated: false,
    }
}

#[test]
fn pod_describe_wire_shape() {
    assert_specta_type::<PodDescribe>();
    assert_eq!(
        serde_json::to_value(sample()).expect("ser"),
        json!({
            "name": "api-1",
            "namespace": "checkout",
            "status": "Running",
            "phase": "Running",
            "node": "worker-2",
            "podIp": "10.0.0.1",
            "hostIp": null,
            "qosClass": "BestEffort",
            "serviceAccount": "default",
            "priorityClass": null,
            "controlledBy": { "kind": "ReplicaSet", "name": "api" },
            "createdAt": "2026-11-12T10:00:00Z",
            "labels": [ { "key": "app", "value": "api" } ],
            "annotations": [],
            "lastAppliedBytes": 42,
            "conditions": [ { "type": "Ready", "status": "True", "reason": null, "message": null,
                              "lastTransition": "2026-11-12T10:01:00Z" } ],
            "containers": [ {
                "name": "api",
                "kind": "main",
                "image": "nginx",
                "ready": true,
                "restartCount": 1,
                "state": { "state": "running", "reason": null, "message": null, "exitCode": null,
                           "startedAt": "2026-11-12T10:00:30Z", "finishedAt": null },
                "lastState": { "state": "terminated", "reason": "OOMKilled", "message": null, "exitCode": 137,
                               "startedAt": null, "finishedAt": null },
                "oomKilled": true,
                "resources": { "requests": [ { "resource": "cpu", "value": "250m" } ], "limits": [] },
                "ports": [ { "name": null, "containerPort": 8080, "protocol": "TCP" } ],
                "env": [
                    { "name": "A", "from": { "source": "value", "value": "1", "redacted": false } },
                    { "name": "B", "from": { "source": "secretKeyRef", "name": "s", "key": "k" } },
                    { "name": "C", "from": { "source": "unknown" } }
                ],
                "envFrom": [ { "kind": "configMap", "name": "cfg", "prefix": null } ]
            } ],
            "truncated": false
        })
    );
}

#[test]
fn env_source_variants_wire_tags() {
    let tag = |s: EnvSource| serde_json::to_value(s).expect("ser");
    assert_eq!(
        tag(EnvSource::ConfigMapKeyRef {
            name: "c".to_owned(),
            key: "k".to_owned()
        }),
        json!({ "source": "configMapKeyRef", "name": "c", "key": "k" })
    );
    assert_eq!(
        tag(EnvSource::FieldRef {
            path: "status.podIP".to_owned()
        }),
        json!({ "source": "fieldRef", "path": "status.podIP" })
    );
    assert_eq!(
        tag(EnvSource::ResourceFieldRef {
            resource: "limits.cpu".to_owned()
        }),
        json!({ "source": "resourceFieldRef", "resource": "limits.cpu" })
    );
    assert_eq!(
        serde_json::to_value(EnvFromKind::Secret).expect("ser"),
        json!("secret")
    );
    assert_eq!(
        serde_json::to_value(QosClass::Guaranteed).expect("ser"),
        json!("Guaranteed")
    );
    assert_eq!(
        serde_json::to_value(QosClass::Burstable).expect("ser"),
        json!("Burstable")
    );
    for (phase, wire) in [
        (ContainerPhase::Waiting, "waiting"),
        (ContainerPhase::Terminated, "terminated"),
        (ContainerPhase::Unknown, "unknown"),
    ] {
        assert_eq!(serde_json::to_value(phase).expect("ser"), json!(wire));
    }
}

fn invalid_message(r: Result<(), IpcError>) -> String {
    match r {
        Err(IpcError::Invalid { message }) => message,
        other => panic!("expected Invalid, got {other:?}"),
    }
}

#[test]
fn validate_accepts_valid_args() {
    assert!(validate_describe_args("kind-k8x-test", "default", "nginx-7d9f8b6c4-x2k9p").is_ok());
    assert!(
        validate_describe_args(
            "arn:aws:eks:eu-west-1:123:cluster/prod",
            "kube-system",
            "coredns.v1"
        )
        .is_ok()
    );
    assert!(validate_describe_args(&"c".repeat(253), &"n".repeat(63), &"p".repeat(253)).is_ok());
}

#[test]
fn validate_rejects_bad_cluster_id() {
    for id in ["", "   ", &"c".repeat(254)] {
        let msg = invalid_message(validate_describe_args(id, "default", "p"));
        assert!(msg.contains("clusterId"), "{msg}");
    }
}

#[test]
fn validate_rejects_bad_namespace() {
    for ns in ["", "*", "Default", "default/secrets?", "-a", &"n".repeat(64)] {
        let msg = invalid_message(validate_describe_args("c", ns, "p"));
        assert!(msg.contains("namespace"), "{ns:?}: {msg}");
    }
}

#[test]
fn validate_rejects_bad_pod_without_echoing_long_input() {
    for pod in ["", "../secrets", "p?watch=1", "P", "a..b", &"p".repeat(254)] {
        let msg = invalid_message(validate_describe_args("c", "default", pod));
        assert!(msg.contains("pod"), "{pod:?}: {msg}");
    }
    let hostile = format!("x\u{1b}[2J{}", "y".repeat(500));
    let msg = invalid_message(validate_describe_args("c", "default", &hostile));
    assert!(!msg.contains('\u{1b}'), "control chars must be escaped: {msg:?}");
    assert!(
        !msg.contains(&"y".repeat(100)),
        "input echo must be capped at 64 chars: {msg}"
    );
}
