//! CS-08a acceptance tests — bounded, sanitized pod describe for the
//! Inspector (openspec/changes/cs-08a-row-keys-describe/design.md §Rust).
//!
//! No cluster needed: pure fixtures + loopback fake API servers on
//! `std::net` (no new deps). The `e2e_*` test is gated by `K8X_E2E=1`
//! (`just it describe`).

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8s_openapi::api::core::v1::Pod;
use k8x_core::redact::REDACTED;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::describe::{
    ContainerPhase, DESCRIBE_TIMEOUT, EnvFromKind, EnvSource, LAST_APPLIED_ANNOTATION, MAX_ANNOTATIONS,
    MAX_DESCRIBE_CONTAINERS, MAX_ENV_PER_CONTAINER, MAX_ENV_VALUE_BYTES, MAX_LABELS, MAX_MESSAGE_BYTES,
    MAX_VALUE_BYTES, PodDescribe, QosClass, TRUNCATION_MARKER, describe_of, describe_pod, sanitize_text,
};
use k8x_kube::log_stream::ContainerKind;
use serde_json::{Value, json};

const BOUND: Duration = Duration::from_secs(10);
const MARKER: &str = "SECRET-MARKER-CS08A";

// --- fixtures ---------------------------------------------------------------

fn pod_from(v: Value) -> Pod {
    serde_json::from_value(v).expect("valid pod fixture")
}

/// A realistic Burstable pod: 1 main container (OOMKilled last state,
/// requests+limits, env of every kind), 1 init container, conditions,
/// labels, annotations (incl. last-applied with a secret marker).
fn rich_pod() -> Pod {
    pod_from(json!({
        "metadata": {
            "name": "checkout-api-6b8d7f5c9-q8f2j",
            "namespace": "checkout",
            "uid": "11111111-2222-3333-4444-555555555555",
            "creationTimestamp": "2026-11-12T10:00:00Z",
            "labels": { "app": "checkout-api", "pod-template-hash": "6b8d7f5c9" },
            "annotations": {
                "prometheus.io/scrape": "true",
                "vault.example.com/api-token": format!("tok-{MARKER}"),
                LAST_APPLIED_ANNOTATION: format!("{{\"spec\":{{\"env\":\"{MARKER}\"}}}}")
            },
            "ownerReferences": [
                { "apiVersion": "v1", "kind": "Node", "name": "not-the-controller", "uid": "x" },
                { "apiVersion": "apps/v1", "kind": "ReplicaSet", "name": "checkout-api-6b8d7f5c9",
                  "uid": "y", "controller": true }
            ]
        },
        "spec": {
            "nodeName": "worker-2",
            "serviceAccountName": "checkout",
            "priorityClassName": "high",
            "initContainers": [
                { "name": "migrate", "image": "ghcr.io/acme/migrate:1.2" }
            ],
            "containers": [
                {
                    "name": "api",
                    "image": "ghcr.io/acme/checkout-api:2.4.1",
                    "command": ["/bin/api", format!("--password={MARKER}")],
                    "args": [format!("--token={MARKER}")],
                    "ports": [ { "name": "http", "containerPort": 8080, "protocol": "TCP" } ],
                    "resources": {
                        "requests": { "memory": "256Mi", "cpu": "250m" },
                        "limits": { "memory": "512Mi" }
                    },
                    "env": [
                        { "name": "LOG_LEVEL", "value": "debug" },
                        { "name": "DB_PASSWORD", "value": MARKER },
                        { "name": "DB_USER", "valueFrom": { "secretKeyRef": { "name": "db-creds", "key": "username" } } },
                        { "name": "FEATURES", "valueFrom": { "configMapKeyRef": { "name": "flags", "key": "features" } } },
                        { "name": "POD_IP", "valueFrom": { "fieldRef": { "fieldPath": "status.podIP" } } },
                        { "name": "MEM_LIMIT", "valueFrom": { "resourceFieldRef": { "resource": "limits.memory" } } }
                    ],
                    "envFrom": [
                        { "secretRef": { "name": "api-secrets" } },
                        { "configMapRef": { "name": "api-config" }, "prefix": "CFG_" }
                    ]
                }
            ]
        },
        "status": {
            "phase": "Running",
            "podIP": "10.42.0.17",
            "hostIP": "172.18.0.3",
            "qosClass": "Burstable",
            "conditions": [
                { "type": "Ready", "status": "True", "lastTransitionTime": "2026-11-12T10:01:00Z" },
                { "type": "PodScheduled", "status": "True" }
            ],
            "initContainerStatuses": [
                { "name": "migrate", "ready": false, "restartCount": 0, "image": "i", "imageID": "",
                  "state": { "terminated": { "exitCode": 0, "reason": "Completed",
                      "startedAt": "2026-11-12T10:00:05Z", "finishedAt": "2026-11-12T10:00:09Z" } } }
            ],
            "containerStatuses": [
                { "name": "api", "ready": true, "restartCount": 3, "image": "i", "imageID": "",
                  "state": { "running": { "startedAt": "2026-11-12T10:05:00Z" } },
                  "lastState": { "terminated": { "exitCode": 137, "reason": "OOMKilled",
                      "startedAt": "2026-11-12T10:02:00Z", "finishedAt": "2026-11-12T10:04:59Z" } } }
            ]
        }
    }))
}

fn minimal_pod(name: &str) -> Pod {
    pod_from(json!({
        "metadata": { "name": name, "namespace": "default" },
        "spec": { "containers": [ { "name": "app", "image": "nginx" } ] }
    }))
}

// --- sanitize_text ----------------------------------------------------------

#[test]
fn sanitize_text_replaces_controls_and_bidi() {
    assert_eq!(sanitize_text("plain text", 100), "plain text");
    assert_eq!(sanitize_text("a\nb\r\nc\td", 100), "a b  c d");
    assert_eq!(sanitize_text("x\u{1b}[31my", 100), "x\u{FFFD}[31my");
    assert_eq!(sanitize_text("del\u{7f}c1\u{85}", 100), "del\u{FFFD}c1\u{FFFD}");
    assert_eq!(
        sanitize_text("\u{202E}evil\u{2066}\u{200F}\u{061C}", 100),
        "\u{FFFD}evil\u{FFFD}\u{FFFD}\u{FFFD}"
    );
    assert_eq!(sanitize_text("", 100), "");
}

#[test]
fn sanitize_text_truncates_on_char_boundary_with_marker() {
    let long = "a".repeat(2000);
    let out = sanitize_text(&long, 1024);
    assert_eq!(out, format!("{}{TRUNCATION_MARKER}", "a".repeat(1024)));
    // multi-byte: never splits a char, never exceeds the cap before the marker
    let wide = "é".repeat(10); // 20 bytes
    let out = sanitize_text(&wide, 5);
    assert_eq!(out, format!("éé{TRUNCATION_MARKER}"));
    // exactly at the cap → no marker
    assert_eq!(sanitize_text("abcde", 5), "abcde");
}

// --- describe_of: summary ---------------------------------------------------

#[test]
fn summary_fields() {
    let d = describe_of(&rich_pod());
    assert_eq!(d.name, "checkout-api-6b8d7f5c9-q8f2j");
    assert_eq!(d.namespace, "checkout");
    assert_eq!(d.status, "Running");
    assert_eq!(d.phase.as_deref(), Some("Running"));
    assert_eq!(d.node.as_deref(), Some("worker-2"));
    assert_eq!(d.pod_ip.as_deref(), Some("10.42.0.17"));
    assert_eq!(d.host_ip.as_deref(), Some("172.18.0.3"));
    assert_eq!(d.qos_class, Some(QosClass::Burstable));
    assert_eq!(d.service_account.as_deref(), Some("checkout"));
    assert_eq!(d.priority_class.as_deref(), Some("high"));
    let owner = d.controlled_by.expect("controller owner");
    assert_eq!(
        (owner.kind.as_str(), owner.name.as_str()),
        ("ReplicaSet", "checkout-api-6b8d7f5c9")
    );
    assert_eq!(d.created_at.as_deref(), Some("2026-11-12T10:00:00Z"));
    assert!(!d.truncated);
}

#[test]
fn status_matches_pods_table_column() {
    let pod = pod_from(json!({
        "metadata": { "name": "p", "namespace": "default" },
        "spec": { "containers": [ { "name": "app", "image": "x" } ] },
        "status": { "phase": "Running", "containerStatuses": [
            { "name": "app", "ready": false, "restartCount": 9, "image": "x", "imageID": "",
              "state": { "waiting": { "reason": "CrashLoopBackOff", "message": "back-off 5m0s" } } } ] }
    }));
    let d = describe_of(&pod);
    let row = k8x_kube::resources::pod_row(&pod, k8s_openapi::jiff::Timestamp::now());
    assert_eq!(d.status, row.status);
    assert_eq!(d.status, "CrashLoopBackOff");
    let c = &d.containers[0];
    assert_eq!(c.state.state, ContainerPhase::Waiting);
    assert_eq!(c.state.reason.as_deref(), Some("CrashLoopBackOff"));
    assert_eq!(c.state.message.as_deref(), Some("back-off 5m0s"));
    assert_eq!(c.restart_count, 9);
    assert!(!c.ready);
}

#[test]
fn qos_classes_and_unknown_values() {
    for (raw, want) in [
        ("Guaranteed", Some(QosClass::Guaranteed)),
        ("Burstable", Some(QosClass::Burstable)),
        ("BestEffort", Some(QosClass::BestEffort)),
        ("Platinum", None),
    ] {
        let pod = pod_from(json!({
            "metadata": { "name": "p", "namespace": "default" },
            "spec": { "containers": [ { "name": "app", "image": "x" } ] },
            "status": { "qosClass": raw }
        }));
        assert_eq!(describe_of(&pod).qos_class, want, "qosClass {raw}");
    }
    assert_eq!(describe_of(&minimal_pod("p")).qos_class, None);
}

#[test]
fn minimal_pod_has_empty_optionals() {
    let d = describe_of(&minimal_pod("bare"));
    assert_eq!(d.name, "bare");
    assert_eq!(d.status, "Unknown", "no status → kubectl column `Unknown`");
    assert!(d.node.is_none() && d.pod_ip.is_none() && d.controlled_by.is_none() && d.created_at.is_none());
    assert!(d.labels.is_empty() && d.annotations.is_empty() && d.conditions.is_empty());
    assert_eq!(d.last_applied_bytes, None);
    assert_eq!(d.containers.len(), 1);
    let c = &d.containers[0];
    assert_eq!(c.state.state, ContainerPhase::Unknown, "no status → unknown");
    assert!(c.last_state.is_none());
    assert!(!c.oom_killed);
    assert!(c.resources.requests.is_empty() && c.resources.limits.is_empty());
}

// --- describe_of: containers, resources, OOM --------------------------------

#[test]
fn containers_order_kinds_and_state() {
    let d = describe_of(&rich_pod());
    let names: Vec<(&str, ContainerKind)> = d.containers.iter().map(|c| (c.name.as_str(), c.kind)).collect();
    assert_eq!(
        names,
        vec![("api", ContainerKind::Main), ("migrate", ContainerKind::Init)]
    );
    let api = &d.containers[0];
    assert_eq!(api.image, "ghcr.io/acme/checkout-api:2.4.1");
    assert!(api.ready);
    assert_eq!(api.restart_count, 3);
    assert_eq!(api.state.state, ContainerPhase::Running);
    assert_eq!(api.state.started_at.as_deref(), Some("2026-11-12T10:05:00Z"));
    let last = api.last_state.as_ref().expect("last state");
    assert_eq!(last.state, ContainerPhase::Terminated);
    assert_eq!(last.reason.as_deref(), Some("OOMKilled"));
    assert_eq!(last.exit_code, Some(137));
    assert_eq!(last.finished_at.as_deref(), Some("2026-11-12T10:04:59Z"));
    let migrate = &d.containers[1];
    assert_eq!(migrate.state.state, ContainerPhase::Terminated);
    assert_eq!(migrate.state.reason.as_deref(), Some("Completed"));
    assert_eq!(migrate.state.exit_code, Some(0));
    assert!(!migrate.oom_killed);
}

#[test]
fn oom_killed_flag_from_last_or_current_state() {
    let d = describe_of(&rich_pod());
    assert!(d.containers[0].oom_killed, "lastState OOMKilled");
    let current = pod_from(json!({
        "metadata": { "name": "p", "namespace": "default" },
        "spec": { "containers": [ { "name": "app", "image": "x" } ] },
        "status": { "containerStatuses": [ { "name": "app", "ready": false, "restartCount": 0,
            "image": "x", "imageID": "",
            "state": { "terminated": { "exitCode": 137, "reason": "OOMKilled" } } } ] }
    }));
    assert!(
        describe_of(&current).containers[0].oom_killed,
        "current state OOMKilled"
    );
}

#[test]
fn requests_and_limits_raw_quantities_sorted() {
    let d = describe_of(&rich_pod());
    let r = &d.containers[0].resources;
    let req: Vec<(&str, &str)> = r
        .requests
        .iter()
        .map(|q| (q.resource.as_str(), q.value.as_str()))
        .collect();
    let lim: Vec<(&str, &str)> = r
        .limits
        .iter()
        .map(|q| (q.resource.as_str(), q.value.as_str()))
        .collect();
    assert_eq!(req, vec![("cpu", "250m"), ("memory", "256Mi")]);
    assert_eq!(
        lim,
        vec![("memory", "512Mi")],
        "absent cpu limit stays absent (UI shows —, never 0)"
    );
}

#[test]
fn ports_are_listed() {
    let d = describe_of(&rich_pod());
    let p = &d.containers[0].ports;
    assert_eq!(p.len(), 1);
    assert_eq!(p[0].name.as_deref(), Some("http"));
    assert_eq!(p[0].container_port, 8080);
    assert_eq!(p[0].protocol.as_deref(), Some("TCP"));
}

// --- describe_of: secrets (hard rule) ---------------------------------------

#[test]
fn env_sources_are_references_only() {
    let d = describe_of(&rich_pod());
    let env = &d.containers[0].env;
    let by = |n: &str| env.iter().find(|e| e.name == n).map(|e| e.from.clone());
    assert_eq!(
        by("LOG_LEVEL"),
        Some(EnvSource::Value {
            value: "debug".to_owned(),
            redacted: false
        })
    );
    assert_eq!(
        by("DB_PASSWORD"),
        Some(EnvSource::Value {
            value: REDACTED.to_owned(),
            redacted: true
        }),
        "sensitive env NAME → literal value redacted"
    );
    assert_eq!(
        by("DB_USER"),
        Some(EnvSource::SecretKeyRef {
            name: "db-creds".to_owned(),
            key: "username".to_owned()
        })
    );
    assert_eq!(
        by("FEATURES"),
        Some(EnvSource::ConfigMapKeyRef {
            name: "flags".to_owned(),
            key: "features".to_owned()
        })
    );
    assert_eq!(
        by("POD_IP"),
        Some(EnvSource::FieldRef {
            path: "status.podIP".to_owned()
        })
    );
    assert_eq!(
        by("MEM_LIMIT"),
        Some(EnvSource::ResourceFieldRef {
            resource: "limits.memory".to_owned()
        })
    );
    let order: Vec<&str> = env.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(
        order,
        vec![
            "LOG_LEVEL",
            "DB_PASSWORD",
            "DB_USER",
            "FEATURES",
            "POD_IP",
            "MEM_LIMIT"
        ]
    );

    let from = &d.containers[0].env_from;
    assert_eq!(from.len(), 2);
    assert_eq!(
        (from[0].kind, from[0].name.as_str(), from[0].prefix.as_deref()),
        (EnvFromKind::Secret, "api-secrets", None)
    );
    assert_eq!(
        (from[1].kind, from[1].name.as_str(), from[1].prefix.as_deref()),
        (EnvFromKind::ConfigMap, "api-config", Some("CFG_"))
    );
}

#[test]
fn no_secret_marker_ever_serialized() {
    // Marker sits in: sensitive literal env, sensitive annotation, the
    // last-applied annotation, command and args. None may cross IPC.
    let d = describe_of(&rich_pod());
    let wire = serde_json::to_string(&d).expect("serialize");
    assert!(!wire.contains(MARKER), "secret marker leaked: {wire}");
    assert!(
        !wire.contains("--password") && !wire.contains("--token"),
        "command/args must not be in the DTO"
    );
}

#[test]
fn annotations_sensitive_values_redacted_and_last_applied_dropped() {
    let d = describe_of(&rich_pod());
    let keys: Vec<&str> = d.annotations.iter().map(|kv| kv.key.as_str()).collect();
    assert_eq!(
        keys,
        vec!["prometheus.io/scrape", "vault.example.com/api-token"],
        "sorted, last-applied dropped"
    );
    assert_eq!(d.annotations[0].value, "true");
    assert_eq!(d.annotations[1].value, REDACTED);
    let expected_len = format!("{{\"spec\":{{\"env\":\"{MARKER}\"}}}}").len();
    assert_eq!(
        d.last_applied_bytes,
        Some(u32::try_from(expected_len).expect("small"))
    );
    let labels: Vec<(&str, &str)> = d
        .labels
        .iter()
        .map(|kv| (kv.key.as_str(), kv.value.as_str()))
        .collect();
    assert_eq!(
        labels,
        vec![("app", "checkout-api"), ("pod-template-hash", "6b8d7f5c9")]
    );
}

// --- describe_of: bounds + sanitizing ---------------------------------------

#[test]
fn untrusted_strings_are_sanitized_and_capped() {
    let long_msg = format!("\u{1b}]8;;http://evil\u{7}{}", "m".repeat(5000));
    let pod = pod_from(json!({
        "metadata": { "name": "p", "namespace": "default",
            "annotations": { "note": format!("\u{202E}{}", "v".repeat(5000)) } },
        "spec": { "containers": [ { "name": "app", "image": "x",
            "env": [ { "name": "BIG", "value": "z".repeat(5000) } ] } ] },
        "status": {
            "conditions": [ { "type": "Ready", "status": "False", "reason": "X", "message": long_msg.clone() } ],
            "containerStatuses": [ { "name": "app", "ready": false, "restartCount": 0, "image": "x", "imageID": "",
                "state": { "waiting": { "reason": "ErrImagePull", "message": long_msg } } } ]
        }
    }));
    let d = describe_of(&pod);
    let note = &d.annotations[0].value;
    assert!(
        note.starts_with('\u{FFFD}'),
        "bidi mark replaced: {:?}",
        &note[..8]
    );
    assert!(note.ends_with(TRUNCATION_MARKER));
    assert!(note.len() <= MAX_VALUE_BYTES + TRUNCATION_MARKER.len());

    let cond = d.conditions[0].message.as_deref().expect("message");
    assert!(
        !cond.contains('\u{1b}') && !cond.contains('\u{7}'),
        "controls replaced"
    );
    assert!(cond.len() <= MAX_MESSAGE_BYTES + TRUNCATION_MARKER.len());

    let waiting = d.containers[0].state.message.as_deref().expect("message");
    assert!(waiting.len() <= MAX_MESSAGE_BYTES + TRUNCATION_MARKER.len());

    match &d.containers[0].env[0].from {
        EnvSource::Value { value, redacted } => {
            assert!(!redacted);
            assert!(value.ends_with(TRUNCATION_MARKER));
            assert!(value.len() <= MAX_ENV_VALUE_BYTES + TRUNCATION_MARKER.len());
        }
        other => panic!("expected literal value, got {other:?}"),
    }
}

#[test]
fn list_caps_set_truncated() {
    let labels: serde_json::Map<String, Value> = (0..MAX_LABELS + 5)
        .map(|i| (format!("l{i:03}"), json!("v")))
        .collect();
    let annotations: serde_json::Map<String, Value> = (0..MAX_ANNOTATIONS + 5)
        .map(|i| (format!("a{i:03}"), json!("v")))
        .collect();
    let env: Vec<Value> = (0..MAX_ENV_PER_CONTAINER + 5)
        .map(|i| json!({ "name": format!("E{i}"), "value": "v" }))
        .collect();
    let mut containers: Vec<Value> = vec![json!({ "name": "c0", "image": "x", "env": env })];
    for i in 1..MAX_DESCRIBE_CONTAINERS + 5 {
        containers.push(json!({ "name": format!("c{i}"), "image": "x" }));
    }
    let pod = pod_from(json!({
        "metadata": { "name": "p", "namespace": "default", "labels": labels, "annotations": annotations },
        "spec": { "containers": containers }
    }));
    let d = describe_of(&pod);
    assert_eq!(d.labels.len(), MAX_LABELS);
    assert_eq!(d.labels[0].key, "l000", "first keys kept (sorted)");
    assert_eq!(d.annotations.len(), MAX_ANNOTATIONS);
    assert_eq!(d.containers.len(), MAX_DESCRIBE_CONTAINERS);
    assert_eq!(d.containers[0].env.len(), MAX_ENV_PER_CONTAINER);
    assert!(d.truncated);
}

// --- describe_pod: fake API server --------------------------------------------

struct Fake {
    port: u16,
    requests: Arc<Mutex<Vec<String>>>,
}

fn fake_server(status_line: &'static str, body: Vec<u8>) -> Fake {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&requests);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 8192];
            let n = stream.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]);
            if let Some(first) = head.lines().next()
                && let Ok(mut v) = seen.lock()
            {
                v.push(first.to_owned());
            }
            let mut response = format!(
                "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .into_bytes();
            response.extend_from_slice(&body);
            let _ = stream.write_all(&response);
            let _ = stream.flush();
        }
    });
    Fake { port, requests }
}

fn hung_server() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for stream in listener.incoming().flatten() {
            held.push(stream);
        }
    });
    port
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let client = kube::Client::try_from(kube::Config::new(uri)).expect("client");
    ClusterConnection::from_client(client, "describe-test")
}

async fn run(
    conn: &ClusterConnection,
    ns: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodDescribe, K8xError> {
    tokio::time::timeout(BOUND, describe_pod(conn, ns, pod, timeout))
        .await
        .unwrap_or_else(|_| Err(K8xError::IpcValidation("test bound elapsed".to_owned())))
}

fn status_body(code: u16, reason: &str) -> Vec<u8> {
    serde_json::to_vec(&json!({
        "kind": "Status", "apiVersion": "v1", "status": "Failure",
        "message": format!("pods \"x\" is forbidden: {MARKER}"),
        "reason": reason, "code": code
    }))
    .expect("json")
}

#[tokio::test]
async fn invalid_names_make_zero_requests() {
    let fake = fake_server("200 OK", b"{}".to_vec());
    let conn = conn_for(fake.port);
    for (ns, pod, field) in [
        ("default/secrets?", "p", "namespace"),
        ("*", "p", "namespace"),
        ("", "p", "namespace"),
        ("Default", "p", "namespace"),
        ("default", "../secrets", "pod"),
        ("default", "", "pod"),
        ("default", "p?watch=1", "pod"),
        ("default", &"a".repeat(254), "pod"),
    ] {
        match run(&conn, ns, pod, DESCRIBE_TIMEOUT).await {
            Err(K8xError::IpcValidation(msg)) => {
                assert!(msg.starts_with(field), "message must start with `{field}`: {msg}");
            }
            other => panic!("({ns:?}, {pod:?}) expected IpcValidation, got {other:?}"),
        }
    }
    assert!(
        fake.requests.lock().expect("lock").is_empty(),
        "no request may be sent"
    );
}

#[tokio::test]
async fn gets_the_pod_and_describes_it() {
    let body = serde_json::to_vec(&serde_json::to_value(rich_pod()).expect("pod json")).expect("json");
    let fake = fake_server("200 OK", body);
    let conn = conn_for(fake.port);
    let d = run(
        &conn,
        "checkout",
        "checkout-api-6b8d7f5c9-q8f2j",
        DESCRIBE_TIMEOUT,
    )
    .await
    .expect("describe ok");
    assert_eq!(d, describe_of(&rich_pod()));
    let reqs = fake.requests.lock().expect("lock").clone();
    assert_eq!(reqs.len(), 1, "exactly one request: {reqs:?}");
    assert!(
        reqs[0].starts_with("GET /api/v1/namespaces/checkout/pods/checkout-api-6b8d7f5c9-q8f2j"),
        "read-only GET of the pod: {}",
        reqs[0]
    );
}

#[tokio::test]
async fn forbidden_maps_to_rbac_hint_without_body() {
    let fake = fake_server("403 Forbidden", status_body(403, "Forbidden"));
    let conn = conn_for(fake.port);
    match run(&conn, "checkout", "p", DESCRIBE_TIMEOUT).await {
        Err(e @ K8xError::K8s { .. }) => {
            let msg = e.to_string();
            assert!(!msg.contains(MARKER), "body leaked: {msg}");
            assert!(
                msg.contains("get") && msg.contains("pods") && msg.contains("checkout"),
                "{msg}"
            );
            match e {
                K8xError::K8s { code, .. } => assert_eq!(code, K8sErrorCode::Forbidden),
                _ => unreachable!(),
            }
        }
        other => panic!("expected K8s 403, got {other:?}"),
    }
}

#[tokio::test]
async fn not_found_maps_without_body() {
    let fake = fake_server("404 Not Found", status_body(404, "NotFound"));
    let conn = conn_for(fake.port);
    match run(&conn, "checkout", "gone", DESCRIBE_TIMEOUT).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::NotFound);
            assert!(!reason.contains(MARKER) && !hint.contains(MARKER));
        }
        other => panic!("expected K8s 404, got {other:?}"),
    }
}

#[tokio::test]
async fn undecodable_body_is_a_static_error() {
    let fake = fake_server(
        "200 OK",
        format!("{{\"kind\":\"Pod\",\"spec\":\"{MARKER}\"}}").into_bytes(),
    );
    let conn = conn_for(fake.port);
    match run(&conn, "default", "p", DESCRIBE_TIMEOUT).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "invalid pod response");
            assert!(!hint.contains(MARKER), "server bytes leaked: {hint}");
        }
        other => panic!("expected static decode error, got {other:?}"),
    }
}

#[tokio::test]
async fn hung_server_times_out() {
    let conn = conn_for(hung_server());
    let started = Instant::now();
    match run(&conn, "default", "p", Duration::from_millis(300)).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "timeout");
            assert!(!hint.is_empty());
        }
        other => panic!("expected timeout, got {other:?}"),
    }
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "timeout must bound the call"
    );
}

#[test]
fn frozen_constants() {
    assert_eq!(DESCRIBE_TIMEOUT, Duration::from_secs(10));
    assert_eq!(TRUNCATION_MARKER, " …[truncated]");
    assert_eq!(
        LAST_APPLIED_ANNOTATION,
        "kubectl.kubernetes.io/last-applied-configuration"
    );
    assert_eq!(
        (MAX_LABELS, MAX_ANNOTATIONS, MAX_DESCRIBE_CONTAINERS),
        (64, 64, 64)
    );
    assert_eq!((MAX_ENV_PER_CONTAINER, MAX_ENV_VALUE_BYTES), (128, 256));
    assert_eq!((MAX_VALUE_BYTES, MAX_MESSAGE_BYTES), (1024, 1024));
}

/// Real apiserver (kind): describe a pod of `kube-system`. `just it describe`.
#[tokio::test]
async fn e2e_describe_kube_system_pod() {
    if std::env::var("K8X_E2E").as_deref() != Ok("1") {
        return;
    }
    let conn = ClusterConnection::connect(None).await.expect("connect to kind");
    let pods: kube::Api<Pod> = kube::Api::namespaced(conn.client().clone(), "kube-system");
    let list = pods
        .list(&kube::api::ListParams::default().limit(1))
        .await
        .expect("list");
    let name = list.items[0].metadata.name.clone().expect("name");
    let d = describe_pod(&conn, "kube-system", &name, DESCRIBE_TIMEOUT)
        .await
        .expect("describe");
    assert_eq!(d.name, name);
    assert!(!d.containers.is_empty());
    assert!(d.qos_class.is_some());
}
