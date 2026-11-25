//! CS-40 slice 40-1 acceptance tests — `PodRow` gains `ports`, `containers`,
//! `default_container` (openspec/changes/cs-40-pod-columns-actions/design.md §2).
//!
//! RED until 40-1: these fail to COMPILE because `PodRow` has no such fields and
//! `resources` has no `PodPortRow` / `PortProtocol` / `PodContainerRow` /
//! `PodContainerState` / `MAX_POD_PORTS` / `MAX_POD_CONTAINERS`. Pure mapping
//! only: no cluster. Fixtures use example values; no real cluster data.

use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use serde_json::{Value, json};

use k8x_kube::resources::{
    MAX_POD_CONTAINERS, MAX_POD_PORTS, MAX_POD_TEXT_CHARS, PodContainerState, PortProtocol, pod_row,
};

fn now() -> Timestamp {
    "2026-11-10T12:00:00Z"
        .parse::<Timestamp>()
        .expect("test-only fixed timestamp")
}

fn pod_from(v: Value) -> Pod {
    serde_json::from_value(v).expect("valid Pod JSON fixture")
}

fn ports_of(pod: &Pod) -> Vec<(String, Option<String>, u16, PortProtocol)> {
    pod_row(pod, now())
        .ports
        .into_iter()
        .map(|p| (p.container, p.name, p.port, p.protocol))
        .collect()
}

#[test]
fn ports_come_from_main_containers_in_spec_order_and_skip_init_containers() {
    let pod = pod_from(json!({
        "metadata": { "name": "web-1", "namespace": "shop" },
        "spec": {
            "initContainers": [{ "name": "migrate", "ports": [{ "containerPort": 5432 }] }],
            "containers": [
                { "name": "app", "ports": [
                    { "name": "http", "containerPort": 8080, "protocol": "TCP" },
                    { "containerPort": 9090 }
                ] },
                { "name": "dns", "ports": [{ "name": "dns-udp", "containerPort": 53, "protocol": "UDP" }] },
                { "name": "mesh", "ports": [{ "containerPort": 15020, "protocol": "SCTP" }] }
            ]
        }
    }));
    assert_eq!(
        ports_of(&pod),
        vec![
            ("app".to_owned(), Some("http".to_owned()), 8080, PortProtocol::Tcp),
            // protocol omitted => Kubernetes default TCP
            ("app".to_owned(), None, 9090, PortProtocol::Tcp),
            (
                "dns".to_owned(),
                Some("dns-udp".to_owned()),
                53,
                PortProtocol::Udp
            ),
            ("mesh".to_owned(), None, 15020, PortProtocol::Sctp),
        ]
    );
}

#[test]
fn invalid_ports_and_unknown_protocols_are_dropped_without_panicking() {
    let pod = pod_from(json!({
        "metadata": { "name": "odd", "namespace": "shop" },
        "spec": { "containers": [{ "name": "app", "ports": [
            { "containerPort": 0 },
            { "containerPort": -5 },
            { "containerPort": 65536 },
            { "containerPort": 2147483647 },
            { "containerPort": 80, "protocol": "ICMP" },
            { "containerPort": 81, "protocol": "tcp" },
            { "containerPort": 65535 },
            { "containerPort": 1 }
        ] }] }
    }));
    let ports: Vec<u16> = ports_of(&pod).into_iter().map(|p| p.2).collect();
    // only 65535 and 1 survive: 0 / negative / > 65535 are out of range, ICMP and
    // lower-case "tcp" are not valid protocols (Kubernetes validates upper case).
    assert_eq!(ports, vec![65535, 1]);
}

#[test]
fn ports_are_capped_in_count() {
    let many: Vec<Value> = (1..=100).map(|n| json!({ "containerPort": 1000 + n })).collect();
    let pod = pod_from(json!({
        "metadata": { "name": "big", "namespace": "shop" },
        "spec": { "containers": [{ "name": "app", "ports": many }] }
    }));
    let ports = pod_row(&pod, now()).ports;
    assert_eq!(ports.len(), MAX_POD_PORTS);
    assert_eq!(MAX_POD_PORTS, 32);
    assert_eq!(ports[0].port, 1001, "the FIRST ports in spec order are kept");
}

#[test]
fn port_and_container_text_is_sanitised_and_capped() {
    let long = "x".repeat(MAX_POD_TEXT_CHARS * 2);
    let pod = pod_from(json!({
        "metadata": { "name": "evil", "namespace": "shop" },
        "spec": { "containers": [{
            "name": "app\u{1b}[31m",
            "ports": [{ "name": format!("http\u{1b}]0;pwn\u{7}{long}"), "containerPort": 8080 }]
        }] }
    }));
    let row = pod_row(&pod, now());
    let port = &row.ports[0];
    let name = port.name.as_deref().expect("name kept (sanitised)");
    for text in [port.container.as_str(), name, row.containers[0].name.as_str()] {
        assert!(
            !text.chars().any(char::is_control),
            "control chars neutralised: {text:?}"
        );
        assert!(
            text.chars().count() <= MAX_POD_TEXT_CHARS,
            "capped to MAX_POD_TEXT_CHARS"
        );
    }
}

#[test]
fn containers_carry_state_and_the_default_container() {
    let pod = pod_from(json!({
        "metadata": {
            "name": "multi", "namespace": "shop",
            "annotations": { "kubectl.kubernetes.io/default-container": "sidecar" }
        },
        "spec": {
            "initContainers": [{ "name": "init" }],
            "containers": [{ "name": "app" }, { "name": "sidecar" }, { "name": "job" }, { "name": "fresh" }]
        },
        "status": {
            "initContainerStatuses": [{ "name": "init", "ready": true, "restartCount": 0,
                "state": { "terminated": { "exitCode": 0 } } }],
            "containerStatuses": [
                { "name": "app", "ready": true, "restartCount": 0, "state": { "running": {} } },
                { "name": "sidecar", "ready": false, "restartCount": 2,
                  "state": { "waiting": { "reason": "CrashLoopBackOff" } } },
                { "name": "job", "ready": false, "restartCount": 0,
                  "state": { "terminated": { "exitCode": 1 } } }
            ]
        }
    }));
    let row = pod_row(&pod, now());
    let got: Vec<(&str, PodContainerState)> = row
        .containers
        .iter()
        .map(|c| (c.name.as_str(), c.state))
        .collect();
    assert_eq!(
        got,
        vec![
            ("app", PodContainerState::Running),
            ("sidecar", PodContainerState::Waiting),
            ("job", PodContainerState::Terminated),
            // no matching status yet => unknown (never "running")
            ("fresh", PodContainerState::Unknown),
        ],
        "main containers only, spec order"
    );
    assert_eq!(
        row.default_container.as_deref(),
        Some("sidecar"),
        "annotation naming a listed main container"
    );
}

#[test]
fn default_container_falls_back_to_the_first_main_container() {
    let annotated_unknown = pod_from(json!({
        "metadata": { "name": "a", "namespace": "shop",
            "annotations": { "kubectl.kubernetes.io/default-container": "ghost" } },
        "spec": { "containers": [{ "name": "app" }, { "name": "side" }] }
    }));
    assert_eq!(
        pod_row(&annotated_unknown, now()).default_container.as_deref(),
        Some("app")
    );

    let plain = pod_from(json!({
        "metadata": { "name": "b", "namespace": "shop" },
        "spec": { "containers": [{ "name": "only" }] }
    }));
    assert_eq!(pod_row(&plain, now()).default_container.as_deref(), Some("only"));
}

#[test]
fn containers_are_capped_in_count() {
    let many: Vec<Value> = (0..40).map(|n| json!({ "name": format!("c{n}") })).collect();
    let pod = pod_from(json!({
        "metadata": { "name": "wide", "namespace": "shop" },
        "spec": { "containers": many }
    }));
    let row = pod_row(&pod, now());
    assert_eq!(row.containers.len(), MAX_POD_CONTAINERS);
    assert_eq!(MAX_POD_CONTAINERS, 16);
    // the "ready" column still counts every container (unchanged behaviour)
    assert_eq!(row.ready, "0/40");
}

#[test]
fn a_pod_without_spec_maps_to_empty_lists_and_no_default() {
    let pod = pod_from(json!({ "metadata": { "name": "bare" } }));
    let row = pod_row(&pod, now());
    assert!(row.ports.is_empty());
    assert!(row.containers.is_empty());
    assert_eq!(row.default_container, None);
}

#[test]
fn wire_shape_is_camel_case_with_upper_case_protocols() {
    let pod = pod_from(json!({
        "metadata": { "name": "wire", "namespace": "shop" },
        "spec": { "containers": [{ "name": "app", "ports": [
            { "name": "http", "containerPort": 8080 },
            { "containerPort": 53, "protocol": "UDP" }
        ] }] },
        "status": { "containerStatuses": [
            { "name": "app", "ready": true, "restartCount": 0, "state": { "running": {} } }
        ] }
    }));
    let v = serde_json::to_value(pod_row(&pod, now())).expect("serialise PodRow");
    assert_eq!(
        v["ports"][0],
        json!({ "container": "app", "name": "http", "port": 8080, "protocol": "TCP" })
    );
    assert_eq!(
        v["ports"][1],
        json!({ "container": "app", "name": null, "port": 53, "protocol": "UDP" })
    );
    assert_eq!(v["containers"][0], json!({ "name": "app", "state": "running" }));
    assert_eq!(v["defaultContainer"], json!("app"));
}
