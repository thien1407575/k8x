//! CS-25-1 acceptance tests — Service port-forward resolution, request
//! validation, wire shape and registry reuse
//! (openspec/changes/cs-25-service-port-forward/design.md §1-§2; contracts in
//! `src/port_forward.rs` and `src/port_forward_session.rs`). Planner-owned —
//! READ-ONLY for implementers.
//!
//! Pure `pick_target` cases use JSON-built k8s objects; `resolve_service_target`
//! runs against the loopback fake API server (`tests/support`). The Kiri e2e is
//! 25-3 (`service_port_forward_e2e.rs`), not here.

#[allow(dead_code)] // shared fake API server; this suite uses a subset of its helpers
mod support;

use std::sync::Arc;
use std::time::Duration;

use k8s_openapi::api::core::v1::{Pod, Service};
use k8s_openapi::api::discovery::v1::EndpointSlice;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::port_forward::{
    NotForwardableReason, PortForwardStream, PortForwardTarget, ResolvedTarget, SERVICE_LIST_LIMIT,
    ServiceForwardError, pick_target, resolve_service_target,
};
use k8x_kube::port_forward_session::{
    PortForwardConnectFuture, PortForwardConnector, PortForwardInfo, PortForwardLimits, PortForwardManager,
    PortForwardOwner, PortForwardPreflightFuture, PortForwardSink, ServiceOrigin, ServicePortForwardRequest,
};
use serde_json::{Value, json};
use support::{Reply, conn_for, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS25";
const BOUND: Duration = Duration::from_secs(10);
const SVC_PATH: &str = "/api/v1/namespaces/shop/services/web";
const SLICES_PATH: &str = "/apis/discovery.k8s.io/v1/namespaces/shop/endpointslices";
const PODS_PATH: &str = "/api/v1/namespaces/shop/pods";

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

fn svc_json(spec: Value) -> Value {
    json!({ "apiVersion": "v1", "kind": "Service",
            "metadata": { "name": "web", "namespace": "shop" }, "spec": spec })
}

fn svc(spec: Value) -> Service {
    serde_json::from_value(svc_json(spec)).expect("service")
}

/// ClusterIP Service `web`, selector `app=web`, one port.
fn web_svc(port: Value) -> Service {
    svc(json!({ "selector": { "app": "web" }, "ports": [port] }))
}

fn tcp80(target: Value) -> Value {
    json!({ "port": 80, "protocol": "TCP", "targetPort": target })
}

fn ep(pod: &str, ready: Option<bool>) -> Value {
    let mut e = json!({
        "addresses": ["10.0.0.1"],
        "targetRef": { "kind": "Pod", "name": pod, "namespace": "shop" }
    });
    if let Some(r) = ready {
        e["conditions"] = json!({ "ready": r });
    }
    e
}

fn slice_json(endpoints: Vec<Value>, ports: Value) -> Value {
    json!({ "apiVersion": "discovery.k8s.io/v1", "kind": "EndpointSlice",
            "metadata": { "name": "web-abc", "namespace": "shop",
                          "labels": { "kubernetes.io/service-name": "web" } },
            "addressType": "IPv4", "endpoints": endpoints, "ports": ports })
}

fn slice(endpoints: Vec<Value>, ports: Value) -> EndpointSlice {
    serde_json::from_value(slice_json(endpoints, ports)).expect("slice")
}

fn pod_json(name: &str, phase: &str, ready: bool, container_ports: Value) -> Value {
    json!({ "apiVersion": "v1", "kind": "Pod",
            "metadata": { "name": name, "namespace": "shop", "labels": { "app": "web" } },
            "spec": { "containers": [{ "name": "app", "image": "x", "ports": container_ports }] },
            "status": { "phase": phase,
                        "conditions": [{ "type": "Ready", "status": if ready { "True" } else { "False" } }] } })
}

fn pod(name: &str, container_ports: Value) -> Pod {
    serde_json::from_value(pod_json(name, "Running", true, container_ports)).expect("pod")
}

fn resolved(pod: &str, port: u16) -> Result<ResolvedTarget, ServiceForwardError> {
    Ok(ResolvedTarget {
        pod: pod.to_owned(),
        pod_port: port,
    })
}

fn text(err: K8xError) -> String {
    match err {
        K8xError::IpcValidation(t) => t,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// pick_target — Service gate (rule 1)
// ---------------------------------------------------------------------------

#[test]
fn external_name_is_not_forwardable_even_with_ports() {
    let s = svc(json!({ "type": "ExternalName", "externalName": "db.example.com",
                        "ports": [{ "port": 80 }] }));
    assert_eq!(
        pick_target(&s, &[], &[], 80),
        Err(ServiceForwardError::NotForwardable(
            NotForwardableReason::ExternalName
        ))
    );
}

#[test]
fn external_name_without_selector_or_ports_is_external_name() {
    let s = svc(json!({ "type": "ExternalName", "externalName": "db.example.com" }));
    assert_eq!(
        pick_target(&s, &[], &[], 80),
        Err(ServiceForwardError::NotForwardable(
            NotForwardableReason::ExternalName
        ))
    );
}

#[test]
fn no_selector_is_not_forwardable_absent_or_empty() {
    for spec in [
        json!({ "ports": [{ "port": 80 }] }),
        json!({ "selector": {}, "ports": [{ "port": 80 }] }),
    ] {
        assert_eq!(
            pick_target(&svc(spec), &[], &[], 80),
            Err(ServiceForwardError::NotForwardable(
                NotForwardableReason::NoSelector
            ))
        );
    }
}

#[test]
fn undeclared_service_port_is_port_not_declared() {
    let s = web_svc(tcp80(json!(8080)));
    let p = [pod("web-0", json!([]))];
    assert_eq!(
        pick_target(&s, &[], &p, 81),
        Err(ServiceForwardError::PortNotDeclared)
    );
    let no_ports = svc(json!({ "selector": { "app": "web" } }));
    assert_eq!(
        pick_target(&no_ports, &[], &p, 80),
        Err(ServiceForwardError::PortNotDeclared)
    );
}

#[test]
fn udp_and_sctp_ports_are_rejected_tcp_and_absent_protocol_accepted() {
    let p = [pod("web-0", json!([]))];
    for proto in ["UDP", "SCTP"] {
        let s = web_svc(json!({ "port": 53, "protocol": proto, "targetPort": 53 }));
        assert_eq!(
            pick_target(&s, &[], &p, 53),
            Err(ServiceForwardError::NotTcp {
                protocol: proto.to_owned()
            })
        );
    }
    // Absent protocol defaults to TCP; explicit TCP is fine.
    let absent = web_svc(json!({ "port": 80, "targetPort": 8080 }));
    assert_eq!(pick_target(&absent, &[], &p, 80), resolved("web-0", 8080));
    let tcp = web_svc(tcp80(json!(8080)));
    assert_eq!(pick_target(&tcp, &[], &p, 80), resolved("web-0", 8080));
}

#[test]
fn error_texts_are_pinned() {
    let t = |e: ServiceForwardError, port| text(e.to_k8x_error(port));
    assert_eq!(
        t(
            ServiceForwardError::NotTcp {
                protocol: "UDP".to_owned()
            },
            53
        ),
        "Port 53 is UDP; only TCP can be forwarded"
    );
    assert_eq!(
        t(
            ServiceForwardError::NotTcp {
                protocol: "SCTP".to_owned()
            },
            9
        ),
        "Port 9 is SCTP; only TCP can be forwarded"
    );
    assert_eq!(t(ServiceForwardError::NoReadyEndpoints, 80), "No ready endpoints");
    assert_eq!(
        t(ServiceForwardError::PortNotDeclared, 81),
        "Port 81 is not declared on this Service"
    );
    assert_eq!(
        t(
            ServiceForwardError::NotForwardable(NotForwardableReason::ExternalName),
            80
        ),
        "ExternalName services cannot be port-forwarded"
    );
    assert_eq!(
        t(
            ServiceForwardError::NotForwardable(NotForwardableReason::NoSelector),
            80
        ),
        "Service has no selector, so there are no pods to forward to"
    );
}

// ---------------------------------------------------------------------------
// pick_target — EndpointSlice path (rule 2)
// ---------------------------------------------------------------------------

#[test]
fn slice_is_preferred_over_selector_pods() {
    let s = web_svc(tcp80(json!(8080)));
    let sl = [slice(
        vec![ep("web-b", Some(true))],
        json!([{ "port": 9090, "protocol": "TCP" }]),
    )];
    // Selector pod would resolve to 8080 on web-a — the slice wins.
    let pods = [pod("web-a", json!([]))];
    assert_eq!(pick_target(&s, &sl, &pods, 80), resolved("web-b", 9090));
}

#[test]
fn slice_port_matched_by_service_port_name() {
    let s = web_svc(json!({ "name": "http", "port": 80, "protocol": "TCP", "targetPort": "http" }));
    let sl = [slice(
        vec![ep("web-0", Some(true))],
        json!([{ "name": "metrics", "port": 9100 }, { "name": "http", "port": 8080 }]),
    )];
    assert_eq!(pick_target(&s, &sl, &[], 80), resolved("web-0", 8080));
}

#[test]
fn slice_unnamed_single_port_matches_absent_or_empty_name() {
    let s = web_svc(tcp80(json!(8080)));
    for ports in [json!([{ "port": 8080 }]), json!([{ "name": "", "port": 8080 }])] {
        let sl = [slice(vec![ep("web-0", None)], ports)];
        assert_eq!(pick_target(&s, &sl, &[], 80), resolved("web-0", 8080));
    }
}

#[test]
fn slice_not_ready_skipped_absent_ready_counts_as_ready() {
    let s = web_svc(tcp80(json!(8080)));
    let sl = [slice(
        vec![ep("web-a", Some(false)), ep("web-b", None)],
        json!([{ "port": 8080 }]),
    )];
    assert_eq!(pick_target(&s, &sl, &[], 80), resolved("web-b", 8080));
}

#[test]
fn slice_foreign_namespace_non_pod_and_hostile_refs_ignored() {
    let s = web_svc(tcp80(json!(8080)));
    let foreign = json!({ "addresses": ["10.0.0.2"],
        "targetRef": { "kind": "Pod", "name": "a-evil", "namespace": "other" } });
    let not_pod = json!({ "addresses": ["10.0.0.3"],
        "targetRef": { "kind": "Node", "name": "a-node", "namespace": "shop" } });
    let traversal = json!({ "addresses": ["10.0.0.4"],
        "targetRef": { "kind": "Pod", "name": "../secrets", "namespace": "shop" } });
    let no_ref = json!({ "addresses": ["10.0.0.5"] });
    let sl = [slice(
        vec![foreign, not_pod, traversal, no_ref, ep("web-z", Some(true))],
        json!([{ "port": 8080 }]),
    )];
    assert_eq!(pick_target(&s, &sl, &[], 80), resolved("web-z", 8080));
}

#[test]
fn slice_targetref_without_namespace_is_same_namespace() {
    let s = web_svc(tcp80(json!(8080)));
    let e = json!({ "addresses": ["10.0.0.9"], "targetRef": { "kind": "Pod", "name": "web-0" } });
    let sl = [slice(vec![e], json!([{ "port": 8080 }]))];
    assert_eq!(pick_target(&s, &sl, &[], 80), resolved("web-0", 8080));
}

#[test]
fn slice_pick_is_deterministic_lowest_pod_name_across_slices() {
    let s = web_svc(tcp80(json!(8080)));
    let a = slice(
        vec![ep("web-9", Some(true)), ep("web-3", Some(true))],
        json!([{ "port": 8080 }]),
    );
    let b = slice(vec![ep("web-1", Some(true))], json!([{ "port": 8080 }]));
    assert_eq!(
        pick_target(&s, &[a.clone(), b.clone()], &[], 80),
        resolved("web-1", 8080)
    );
    assert_eq!(pick_target(&s, &[b, a], &[], 80), resolved("web-1", 8080));
}

#[test]
fn slice_of_another_service_is_ignored() {
    let s = web_svc(tcp80(json!(8080)));
    let mut other = slice_json(vec![ep("db-0", Some(true))], json!([{ "port": 8080 }]));
    other["metadata"]["labels"]["kubernetes.io/service-name"] = json!("db");
    let other: EndpointSlice = serde_json::from_value(other).expect("slice");
    assert_eq!(
        pick_target(&s, &[other], &[], 80),
        Err(ServiceForwardError::NoReadyEndpoints)
    );
}

// ---------------------------------------------------------------------------
// pick_target — selector fallback (rule 3) and no-candidate (rule 4)
// ---------------------------------------------------------------------------

#[test]
fn fallback_to_selector_pods_when_no_slices() {
    let s = web_svc(tcp80(json!(8080)));
    let pods = [pod("web-1", json!([])), pod("web-0", json!([]))];
    assert_eq!(pick_target(&s, &[], &pods, 80), resolved("web-0", 8080));
}

#[test]
fn fallback_when_slices_yield_no_candidate() {
    let s = web_svc(tcp80(json!(8080)));
    // Slice has only a not-ready endpoint and a port that does not match.
    let sl = [slice(
        vec![ep("web-x", Some(false))],
        json!([{ "name": "other", "port": 1 }]),
    )];
    let pods = [pod("web-0", json!([]))];
    assert_eq!(pick_target(&s, &sl, &pods, 80), resolved("web-0", 8080));
}

#[test]
fn target_port_integer_string_and_absent() {
    // Integer.
    let p = [pod("web-0", json!([]))];
    assert_eq!(
        pick_target(&web_svc(tcp80(json!(8081))), &[], &p, 80),
        resolved("web-0", 8081)
    );
    // Absent targetPort defaults to the service port.
    let absent = web_svc(json!({ "port": 80, "protocol": "TCP" }));
    assert_eq!(pick_target(&absent, &[], &p, 80), resolved("web-0", 80));
    // Named: resolved against the container ports of the chosen pod.
    let named = web_svc(tcp80(json!("http")));
    let p = [pod("web-0", json!([{ "name": "http", "containerPort": 8080 }]))];
    assert_eq!(pick_target(&named, &[], &p, 80), resolved("web-0", 8080));
}

#[test]
fn named_target_port_unresolved_on_pod_is_no_ready_endpoints() {
    let named = web_svc(tcp80(json!("http")));
    let p = [pod(
        "web-0",
        json!([{ "name": "metrics", "containerPort": 9100 }]),
    )];
    assert_eq!(
        pick_target(&named, &[], &p, 80),
        Err(ServiceForwardError::NoReadyEndpoints)
    );
}

#[test]
fn named_target_port_skips_pods_that_cannot_resolve_it() {
    let named = web_svc(tcp80(json!("http")));
    let p = [
        pod("web-0", json!([])),
        pod("web-1", json!([{ "name": "http", "containerPort": 8080 }])),
    ];
    assert_eq!(pick_target(&named, &[], &p, 80), resolved("web-1", 8080));
}

#[test]
fn fallback_keeps_only_running_ready_undeleted_pods_matching_selector() {
    let s = web_svc(tcp80(json!(8080)));
    let mut deleting = pod_json("web-a", "Running", true, json!([]));
    deleting["metadata"]["deletionTimestamp"] = json!("2026-11-17T00:00:00Z");
    let mut other_label = pod_json("web-b", "Running", true, json!([]));
    other_label["metadata"]["labels"] = json!({ "app": "db" });
    let pods: Vec<Pod> = [
        deleting,
        other_label,
        pod_json("web-c", "Pending", true, json!([])),
        pod_json("web-d", "Running", false, json!([])),
        pod_json("web-e", "Running", true, json!([])),
    ]
    .into_iter()
    .map(|v| serde_json::from_value(v).expect("pod"))
    .collect();
    assert_eq!(pick_target(&s, &[], &pods, 80), resolved("web-e", 8080));
}

#[test]
fn no_candidates_anywhere_is_no_ready_endpoints() {
    let s = web_svc(tcp80(json!(8080)));
    assert_eq!(
        pick_target(&s, &[], &[], 80),
        Err(ServiceForwardError::NoReadyEndpoints)
    );
    let not_ready = [slice(vec![ep("web-0", Some(false))], json!([{ "port": 8080 }]))];
    assert_eq!(
        pick_target(&s, &not_ready, &[], 80),
        Err(ServiceForwardError::NoReadyEndpoints)
    );
}

// ---------------------------------------------------------------------------
// ServicePortForwardRequest — wire + validate (local port rule, T1)
// ---------------------------------------------------------------------------

fn req_json() -> Value {
    json!({ "clusterId": "kind", "namespace": "shop", "service": "web",
            "servicePort": 80, "localPort": 8080 })
}

fn req(v: Value) -> ServicePortForwardRequest {
    serde_json::from_value(v).expect("wire shape")
}

#[test]
fn request_wire_shape_rejects_unknown_and_mistyped_fields() {
    req(req_json()).validate().expect("valid");
    for (k, v) in [
        ("bindAddress", json!("0.0.0.0")),
        ("host", json!("evil")),
        ("pod", json!("web-0")),
        ("context", json!("prod")),
        ("kubeconfig", json!("x")),
    ] {
        let mut j = req_json();
        j[k] = v;
        assert!(
            serde_json::from_value::<ServicePortForwardRequest>(j).is_err(),
            "{k}"
        );
    }
    for (k, v) in [
        ("servicePort", json!(70000)),
        ("localPort", json!(-1)),
        ("servicePort", json!("80")),
    ] {
        let mut j = req_json();
        j[k] = v;
        assert!(
            serde_json::from_value::<ServicePortForwardRequest>(j).is_err(),
            "{k}"
        );
    }
}

#[test]
fn request_validation_names_first_invalid_field() {
    let cases = [
        ("clusterId", json!({ "clusterId": " " })),
        ("clusterId", json!({ "clusterId": "x".repeat(254) })),
        ("namespace", json!({ "namespace": "Shop" })),
        ("namespace", json!({ "namespace": "../kube-system" })),
        ("service", json!({ "service": "../secrets" })),
        ("service", json!({ "service": "" })),
        ("service", json!({ "service": "a".repeat(254) })),
        ("service", json!({ "service": "Web" })),
        ("servicePort", json!({ "servicePort": 0 })),
        ("localPort", json!({ "localPort": 443 })),
        ("localPort", json!({ "localPort": 1023 })),
    ];
    for (field, patch) in cases {
        let mut j = req_json();
        for (k, v) in patch.as_object().expect("object") {
            j[k] = v.clone();
        }
        let t = text(req(j).validate().expect_err(field));
        assert!(t.contains(field), "{field}: {t}");
    }
}

#[test]
fn request_local_port_zero_and_unprivileged_range_accepted() {
    for lp in [0, 1024, 8080, 65535] {
        let mut j = req_json();
        j["localPort"] = json!(lp);
        req(j)
            .validate()
            .unwrap_or_else(|e| panic!("localPort {lp}: {e:?}"));
    }
}

// ---------------------------------------------------------------------------
// PortForwardInfo additive fields (OQ-25-7)
// ---------------------------------------------------------------------------

fn info(service: Option<&str>, service_port: Option<u16>) -> PortForwardInfo {
    PortForwardInfo {
        forward_id: "f-1".to_owned(),
        cluster_id: "kind".to_owned(),
        namespace: "shop".to_owned(),
        pod: "web-0".to_owned(),
        remote_port: 8080,
        local_port: 18080,
        local_address: "127.0.0.1:18080".to_owned(),
        active_connections: 0,
        total_connections: 0,
        rejected_connections: 0,
        connection_errors: 0,
        bytes_to_pod: 0,
        bytes_from_pod: 0,
        service: service.map(str::to_owned),
        service_port,
    }
}

#[test]
fn info_service_fields_are_additive_and_omitted_for_pod_forwards() {
    let pod_fwd = serde_json::to_value(info(None, None)).expect("json");
    assert!(
        pod_fwd.get("service").is_none() && pod_fwd.get("servicePort").is_none(),
        "{pod_fwd}"
    );
    let svc_fwd = serde_json::to_value(info(Some("web"), Some(80))).expect("json");
    assert_eq!(svc_fwd["service"], json!("web"));
    assert_eq!(svc_fwd["servicePort"], json!(80));
}

// ---------------------------------------------------------------------------
// Registry reuse (CS-11 caps/ownership) via PortForwardManager::start_service
// ---------------------------------------------------------------------------

struct OkConnector;

impl PortForwardConnector for OkConnector {
    fn preflight(&self, _t: PortForwardTarget) -> PortForwardPreflightFuture {
        Box::pin(async { Ok(()) })
    }
    fn connect(&self, _t: PortForwardTarget) -> PortForwardConnectFuture {
        Box::pin(async {
            Err::<PortForwardStream, _>(K8xError::IpcValidation("no connections in this test".to_owned()))
        })
    }
}

fn owner(window: &str) -> PortForwardOwner {
    PortForwardOwner {
        window_label: window.to_owned(),
        cluster_id: "kind".to_owned(),
    }
}

fn sink() -> PortForwardSink {
    Box::new(|_| {})
}

fn origin(port: u16) -> ServiceOrigin {
    ServiceOrigin {
        service: "web".to_owned(),
        service_port: port,
    }
}

fn target() -> PortForwardTarget {
    PortForwardTarget::new("shop", "web-0", 8080).expect("target")
}

#[tokio::test]
async fn start_service_reports_origin_in_info_and_list() {
    let m = PortForwardManager::new();
    let conn: Arc<dyn PortForwardConnector> = Arc::new(OkConnector);
    let started = m
        .start_service(Arc::clone(&conn), owner("w1"), target(), 0, origin(80), sink())
        .await
        .expect("start");
    assert_eq!(started.service.as_deref(), Some("web"));
    assert_eq!(started.service_port, Some(80));
    assert_eq!(started.pod, "web-0");
    assert_eq!(started.remote_port, 8080);
    assert!(
        started.local_address.starts_with("127.0.0.1:"),
        "{}",
        started.local_address
    );
    let listed = m.list("w1");
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].service.as_deref(), Some("web"));
    assert_eq!(listed[0].service_port, Some(80));
    // A plain pod forward stays unlabelled.
    let plain = m
        .start(conn, owner("w1"), target(), 0, sink())
        .await
        .expect("start");
    assert_eq!((plain.service, plain.service_port), (None, None));
    m.close_window("w1").await;
}

#[tokio::test]
async fn service_forwards_count_toward_window_and_process_caps() {
    let limits = PortForwardLimits {
        forwards_per_window: 2,
        forwards_total: 3,
        ..PortForwardLimits::default()
    };
    let m = PortForwardManager::with_limits(limits);
    let conn: Arc<dyn PortForwardConnector> = Arc::new(OkConnector);
    // One pod forward + one service forward fill window w1.
    m.start(Arc::clone(&conn), owner("w1"), target(), 0, sink())
        .await
        .expect("pod");
    m.start_service(Arc::clone(&conn), owner("w1"), target(), 0, origin(80), sink())
        .await
        .expect("svc");
    let err = m
        .start_service(Arc::clone(&conn), owner("w1"), target(), 0, origin(80), sink())
        .await
        .expect_err("per-window cap");
    assert!(text(err).contains("per window"));
    // Another window may start one more, then the process cap bites.
    m.start_service(Arc::clone(&conn), owner("w2"), target(), 0, origin(80), sink())
        .await
        .expect("w2");
    let err = m
        .start_service(conn, owner("w3"), target(), 0, origin(80), sink())
        .await
        .expect_err("process cap");
    assert!(text(err).contains("per process"));
    assert_eq!(m.close_window("w1").await, 2);
}

#[tokio::test]
async fn start_service_rejects_privileged_local_port_before_binding() {
    let m = PortForwardManager::new();
    let err = m
        .start_service(
            Arc::new(OkConnector),
            owner("w1"),
            target(),
            443,
            origin(80),
            sink(),
        )
        .await
        .expect_err("privileged");
    assert!(text(err).contains("localPort"));
    assert!(m.is_empty());
}

// ---------------------------------------------------------------------------
// resolve_service_target over the fake API server (capped GETs, fallback)
// ---------------------------------------------------------------------------

fn request() -> ServicePortForwardRequest {
    req(req_json())
}

fn list_reply(kind: &str, items: Vec<Value>) -> Reply {
    json_reply(
        "200 OK",
        &json!({ "apiVersion": "v1", "kind": kind, "metadata": {}, "items": items }),
    )
}

fn svc_reply(port: Value) -> Reply {
    json_reply(
        "200 OK",
        &svc_json(json!({ "selector": { "app": "web" }, "ports": [port] })),
    )
}

async fn resolve(fake: &support::Fake) -> Result<ResolvedTarget, K8xError> {
    let conn = conn_for(fake.port);
    tokio::time::timeout(BOUND, resolve_service_target(conn.client(), &request()))
        .await
        .expect("bounded")
}

fn decoded(target: &str) -> String {
    target.replace("%3D", "=").replace("%2F", "/")
}

#[tokio::test]
async fn resolve_uses_labelled_endpoint_slice_with_bounded_get_only_requests() {
    let fake = fake_api(vec![
        (SVC_PATH, svc_reply(tcp80(json!("http")))),
        (
            SLICES_PATH,
            list_reply(
                "EndpointSliceList",
                vec![slice_json(
                    vec![ep("web-0", Some(true))],
                    json!([{ "port": 8080 }]),
                )],
            ),
        ),
    ]);
    // Unnamed service port + single unnamed slice port => pod_port 8080.
    let got = resolve(&fake).await.expect("resolved");
    assert_eq!(
        got,
        ResolvedTarget {
            pod: "web-0".to_owned(),
            pod_port: 8080
        }
    );
    let seen = fake.seen();
    assert!(seen.iter().all(|s| s.method == "GET"), "{seen:?}");
    let slices = seen.iter().find(|s| s.path() == SLICES_PATH).expect("slice list");
    let q = decoded(slices.query());
    assert!(q.contains("labelSelector=kubernetes.io/service-name=web"), "{q}");
    assert!(q.contains(&format!("limit={SERVICE_LIST_LIMIT}")), "{q}");
    assert!(
        seen.iter().all(|s| s.path() != PODS_PATH),
        "pod list must not run: {seen:?}"
    );
}

#[tokio::test]
async fn resolve_falls_back_to_selector_when_slice_list_is_denied() {
    let fake = fake_api(vec![
        (SVC_PATH, svc_reply(tcp80(json!("http")))),
        (
            SLICES_PATH,
            status_reply("403 Forbidden", 403, "Forbidden", MARKER),
        ),
        (
            PODS_PATH,
            list_reply(
                "PodList",
                vec![pod_json(
                    "web-0",
                    "Running",
                    true,
                    json!([{ "name": "http", "containerPort": 8080 }]),
                )],
            ),
        ),
    ]);
    let got = resolve(&fake).await.expect("fallback, not a hard error");
    assert_eq!(
        got,
        ResolvedTarget {
            pod: "web-0".to_owned(),
            pod_port: 8080
        }
    );
    let seen = fake.seen();
    let pods = seen.iter().find(|s| s.path() == PODS_PATH).expect("pod list");
    let q = decoded(pods.query());
    assert!(q.contains("labelSelector=app=web"), "{q}");
    assert!(q.contains(&format!("limit={SERVICE_LIST_LIMIT}")), "{q}");
    assert!(seen.iter().all(|s| s.method == "GET"), "{seen:?}");
}

#[tokio::test]
async fn resolve_no_ready_endpoints_is_the_pinned_text() {
    let fake = fake_api(vec![
        (SVC_PATH, svc_reply(tcp80(json!(8080)))),
        (SLICES_PATH, list_reply("EndpointSliceList", vec![])),
        (
            PODS_PATH,
            list_reply("PodList", vec![pod_json("web-0", "Running", false, json!([]))]),
        ),
    ]);
    assert_eq!(
        text(resolve(&fake).await.expect_err("none ready")),
        "No ready endpoints"
    );
}

#[tokio::test]
async fn resolve_external_name_and_udp_stop_after_the_service_get() {
    let ext = fake_api(vec![(
        SVC_PATH,
        json_reply(
            "200 OK",
            &svc_json(json!({ "type": "ExternalName", "externalName": "db.example.com" })),
        ),
    )]);
    assert_eq!(
        text(resolve(&ext).await.expect_err("external")),
        "ExternalName services cannot be port-forwarded"
    );
    assert_eq!(ext.seen().len(), 1, "{:?}", ext.seen());

    let udp = fake_api(vec![(
        SVC_PATH,
        svc_reply(json!({ "port": 80, "protocol": "UDP", "targetPort": 80 })),
    )]);
    assert_eq!(
        text(resolve(&udp).await.expect_err("udp")),
        "Port 80 is UDP; only TCP can be forwarded"
    );
    assert_eq!(udp.seen().len(), 1, "{:?}", udp.seen());
}

#[tokio::test]
async fn resolve_errors_never_echo_server_text() {
    for (status, code, reason, want) in [
        ("403 Forbidden", 403, "Forbidden", K8sErrorCode::Forbidden),
        ("404 Not Found", 404, "NotFound", K8sErrorCode::NotFound),
    ] {
        let fake = fake_api(vec![(SVC_PATH, status_reply(status, code, reason, MARKER))]);
        match resolve(&fake).await.expect_err("service get fails") {
            K8xError::K8s { code, reason, hint } => {
                assert_eq!(code, want);
                assert!(
                    !reason.contains(MARKER) && !hint.contains(MARKER),
                    "{reason} {hint}"
                );
            }
            other => panic!("expected K8s, got {other:?}"),
        }
    }
}

#[tokio::test]
async fn resolve_service_body_over_cap_is_refused_without_echo() {
    let mut huge = svc_json(json!({ "selector": { "app": "web" }, "ports": [{ "port": 80 }] }));
    huge["metadata"]["annotations"] = json!({ "pad": "x".repeat(1024 * 1024 + 1024) });
    let fake = fake_api(vec![(
        SVC_PATH,
        raw_reply("200 OK", huge.to_string().into_bytes()),
    )]);
    let err = resolve(&fake).await.expect_err("over cap");
    assert!(!format!("{err:?}").contains("xxxxxxxx"));
}
