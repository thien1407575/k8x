//! CS-11-1 acceptance tests — port-forward target/port validation, start
//! preflight, WebSocket handshake request and error mapping
//! (openspec/changes/cs-11-port-forward/design.md §3.1, module contract in
//! `crates/k8x-kube/src/port_forward.rs`). Planner-owned — READ-ONLY for
//! implementers.
//!
//! No cluster needed: pure functions + the loopback fake API server in
//! `tests/support` (kube's `connect` maps a 4xx `Status` to `Error::Api`
//! BEFORE the WebSocket upgrade check, so 403/404/hang are testable without a
//! WebSocket peer). The byte round trip is `e2e_kind_port_forward_*` in
//! `tests/port_forward_session.rs`.

mod support;

use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::port_forward::{
    MAX_POD_NAME_LEN, MIN_LOCAL_PORT, PORT_FORWARD_PREFLIGHT_TIMEOUT, PortForwardTarget,
    map_port_forward_error, open_port_forward, preflight_port_forward, validate_local_port,
};
use serde_json::json;
use support::{Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS11";
const POD_PATH: &str = "/api/v1/namespaces/shop/pods/web-0";
const PF_PATH: &str = "/api/v1/namespaces/shop/pods/web-0/portforward";
const SSAR_PATH: &str = "/apis/authorization.k8s.io/v1/selfsubjectaccessreviews";
const BOUND: Duration = Duration::from_secs(10);

fn target() -> PortForwardTarget {
    PortForwardTarget::new("shop", "web-0", 8080).expect("valid target")
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8xError::K8s, got {other:?}"),
    }
}

fn validation_text(err: K8xError) -> String {
    match err {
        K8xError::IpcValidation(text) => text,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

fn pod_reply(phase: &str) -> Reply {
    json_reply(
        "200 OK",
        &json!({
            "apiVersion": "v1",
            "kind": "Pod",
            "metadata": { "name": "web-0", "namespace": "shop" },
            "spec": { "containers": [{ "name": "app", "image": "busybox:1.36" }] },
            "status": { "phase": phase }
        }),
    )
}

fn ssar_reply(allowed: bool) -> Reply {
    json_reply(
        "201 Created",
        &json!({
            "apiVersion": "authorization.k8s.io/v1",
            "kind": "SelfSubjectAccessReview",
            "spec": {},
            "status": { "allowed": allowed, "reason": format!("{MARKER} rbac detail") }
        }),
    )
}

// ---------------------------------------------------------------------------
// Validation (T1: names reach an un-encoded URL path; ports are numbers only)
// ---------------------------------------------------------------------------

#[test]
fn target_accepts_valid_names_and_ports() {
    let t = PortForwardTarget::new("shop", "web-0", 8080).expect("valid");
    assert_eq!((t.namespace(), t.pod(), t.remote_port()), ("shop", "web-0", 8080));
    let long = "a".repeat(MAX_POD_NAME_LEN);
    assert!(PortForwardTarget::new("kube-system", &long, 1).is_ok());
    assert!(PortForwardTarget::new("a", "web.v2-0", 65535).is_ok());
    // Privileged REMOTE ports are fine (pods listen on 80/443/53).
    assert!(PortForwardTarget::new("shop", "web-0", 80).is_ok());
}

#[test]
fn target_rejects_invalid_values_naming_the_field() {
    for ns in ["", "Shop", "shop/x", "-shop", "a\u{0}b"] {
        let text = validation_text(PortForwardTarget::new(ns, "web-0", 8080).expect_err(ns));
        assert!(text.contains("namespace"), "{ns:?}: {text}");
        assert!(!text.contains('\u{0}'), "{text:?}");
    }
    let too_long = "a".repeat(MAX_POD_NAME_LEN + 1);
    for pod in [
        "",
        "../secrets",
        "web..0",
        "web-0/exec",
        "Web-0",
        "web 0",
        "web-0\u{1b}[31m",
        too_long.as_str(),
    ] {
        let text = validation_text(PortForwardTarget::new("shop", pod, 8080).expect_err(pod));
        assert!(text.contains("pod"), "{pod:?}: {text}");
        assert!(!text.contains('\u{1b}'), "never echo control chars: {text:?}");
    }
    let text = validation_text(PortForwardTarget::new("shop", "web-0", 0).expect_err("port 0"));
    assert!(text.contains("remotePort"), "{text}");
}

#[test]
fn local_port_is_ephemeral_or_unprivileged() {
    assert_eq!(MIN_LOCAL_PORT, 1024);
    assert_eq!(validate_local_port(0).expect("0 = any free port"), 0);
    assert_eq!(validate_local_port(1024).expect("1024"), 1024);
    assert_eq!(validate_local_port(65535).expect("65535"), 65535);
    for port in [1u16, 22, 80, 443, 1023] {
        let text = validation_text(validate_local_port(port).expect_err("privileged"));
        assert!(text.contains("localPort"), "{port}: {text}");
        assert!(text.contains("1024"), "{port}: {text}");
    }
}

// ---------------------------------------------------------------------------
// Start preflight: capped pod GET + SSAR (fail open)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn preflight_missing_pod_is_not_found_after_one_request() {
    let fake = fake_api(vec![(
        POD_PATH,
        status_reply("404 Not Found", 404, "NotFound", MARKER),
    )]);
    let conn = conn_for(fake.port);
    let err = tokio::time::timeout(
        BOUND,
        preflight_port_forward(&conn, &target(), Duration::from_secs(5)),
    )
    .await
    .expect("bounded")
    .expect_err("404 must fail");
    let (code, _reason, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::NotFound);
    assert!(hint.contains("web-0") && hint.contains("shop"), "{hint}");
    assert!(!format!("{err:?} {err}").contains(MARKER));
    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "no SSAR and no handshake after a 404: {seen:?}");
    assert_eq!((seen[0].method.as_str(), seen[0].path()), ("GET", POD_PATH));
}

#[tokio::test]
async fn preflight_pod_not_running_is_refused() {
    let fake = fake_api(vec![(POD_PATH, pod_reply("Pending"))]);
    let conn = conn_for(fake.port);
    let err = tokio::time::timeout(
        BOUND,
        preflight_port_forward(&conn, &target(), Duration::from_secs(5)),
    )
    .await
    .expect("bounded")
    .expect_err("Pending must fail");
    let (code, reason, hint) = k8s_parts(&err);
    assert_eq!((code, reason.as_str()), (K8sErrorCode::Unknown, "PodNotRunning"));
    assert!(hint.contains("web-0") && hint.contains("shop"), "{hint}");
    assert_eq!(fake.seen().len(), 1, "{:?}", fake.seen());
}

#[tokio::test]
async fn preflight_ssar_denied_is_forbidden_with_portforward_hint() {
    let fake = fake_api(vec![
        (POD_PATH, pod_reply("Running")),
        (SSAR_PATH, ssar_reply(false)),
    ]);
    let conn = conn_for(fake.port);
    let err = tokio::time::timeout(
        BOUND,
        preflight_port_forward(&conn, &target(), Duration::from_secs(5)),
    )
    .await
    .expect("bounded")
    .expect_err("denied SSAR must fail");
    let (code, _reason, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Forbidden);
    assert!(hint.contains("pods/portforward"), "{hint}");
    assert!(
        hint.contains("kubectl auth can-i create pods/portforward -n shop"),
        "{hint}"
    );
    assert!(
        !format!("{err:?} {err}").contains(MARKER),
        "SSAR reason never echoed"
    );
    let seen = fake.seen();
    assert_eq!(seen.len(), 2, "{seen:?}");
    assert_eq!((seen[0].method.as_str(), seen[0].path()), ("GET", POD_PATH));
    assert_eq!((seen[1].method.as_str(), seen[1].path()), ("POST", SSAR_PATH));
    let body: serde_json::Value = serde_json::from_str(&seen[1].body).expect("SSAR body is JSON");
    assert_eq!(
        body["spec"]["resourceAttributes"],
        json!({
            "namespace": "shop",
            "verb": "create",
            "resource": "pods",
            "subresource": "portforward",
            "name": "web-0"
        }),
        "{body}"
    );
}

#[tokio::test]
async fn preflight_allowed_passes_with_exactly_two_requests() {
    let fake = fake_api(vec![
        (POD_PATH, pod_reply("Running")),
        (SSAR_PATH, ssar_reply(true)),
    ]);
    let conn = conn_for(fake.port);
    tokio::time::timeout(
        BOUND,
        preflight_port_forward(&conn, &target(), Duration::from_secs(5)),
    )
    .await
    .expect("bounded")
    .expect("Running + allowed passes");
    let seen = fake.seen();
    assert_eq!(seen.len(), 2, "no handshake during preflight: {seen:?}");
    assert!(seen.iter().all(|s| s.path() != PF_PATH), "{seen:?}");
}

#[tokio::test]
async fn preflight_ssar_failure_fails_open() {
    let fake = fake_api(vec![
        (POD_PATH, pod_reply("Running")),
        (
            SSAR_PATH,
            status_reply("500 Internal Server Error", 500, "InternalError", MARKER),
        ),
    ]);
    let conn = conn_for(fake.port);
    tokio::time::timeout(
        BOUND,
        preflight_port_forward(&conn, &target(), Duration::from_secs(5)),
    )
    .await
    .expect("bounded")
    .expect("an SSAR that cannot be evaluated is not a denial (the handshake is authoritative)");
}

// ---------------------------------------------------------------------------
// open_port_forward (one WebSocket per TCP connection)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn open_request_is_one_get_for_only_the_remote_port() {
    let fake = fake_api(vec![(
        PF_PATH,
        status_reply("403 Forbidden", 403, "Forbidden", MARKER),
    )]);
    let conn = conn_for(fake.port);
    let _ = tokio::time::timeout(BOUND, open_port_forward(&conn, &target(), Duration::from_secs(5)))
        .await
        .expect("bounded");
    tokio::time::sleep(Duration::from_millis(200)).await;
    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "exactly one request, no retry: {seen:?}");
    assert_eq!((seen[0].method.as_str(), seen[0].path()), ("GET", PF_PATH));
    // kube emits a leading '&' (CS-10b ruling) — ignore empty pairs.
    let pairs: Vec<&str> = seen[0].query().split('&').filter(|p| !p.is_empty()).collect();
    assert_eq!(pairs, vec!["ports=8080"], "only the remote port, nothing else");
}

#[tokio::test]
async fn open_forbidden_maps_to_portforward_rbac_hint() {
    let fake = fake_api(vec![(
        PF_PATH,
        status_reply("403 Forbidden", 403, "Forbidden", MARKER),
    )]);
    let conn = conn_for(fake.port);
    let err = tokio::time::timeout(BOUND, open_port_forward(&conn, &target(), Duration::from_secs(5)))
        .await
        .expect("bounded")
        .expect_err("403 must fail");
    let (code, reason, hint) = k8s_parts(&err);
    assert_eq!((code, reason.as_str()), (K8sErrorCode::Forbidden, "Forbidden"));
    assert!(
        hint.contains("pods/portforward") && hint.contains("shop"),
        "{hint}"
    );
    let text = format!("{err:?} {err}");
    assert!(
        !text.contains(MARKER),
        "server message must never be echoed: {text}"
    );
    assert!(!text.contains("ports="), "no URL in errors: {text}");

    // An unparseable 4xx body is classified by the HTTP code alone.
    let fake = fake_api(vec![(
        PF_PATH,
        raw_reply("403 Forbidden", format!("<html>{MARKER}</html>").into_bytes()),
    )]);
    let conn = conn_for(fake.port);
    let err = tokio::time::timeout(BOUND, open_port_forward(&conn, &target(), Duration::from_secs(5)))
        .await
        .expect("bounded")
        .expect_err("403 must fail");
    assert_eq!(k8s_parts(&err).0, K8sErrorCode::Forbidden);
    assert!(!format!("{err:?} {err}").contains(MARKER));
}

#[tokio::test]
async fn open_missing_pod_maps_to_not_found() {
    let fake = fake_api(vec![(
        PF_PATH,
        status_reply("404 Not Found", 404, "NotFound", MARKER),
    )]);
    let conn = conn_for(fake.port);
    let err = tokio::time::timeout(BOUND, open_port_forward(&conn, &target(), Duration::from_secs(5)))
        .await
        .expect("bounded")
        .expect_err("404 must fail");
    let (code, _reason, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::NotFound);
    assert!(hint.contains("web-0"), "{hint}");
    assert!(!format!("{err:?}").contains(MARKER));
}

#[tokio::test]
async fn hung_preflight_and_handshake_time_out_with_static_error() {
    let fake = fake_api(vec![(POD_PATH, Reply::Hang), (PF_PATH, Reply::Hang)]);
    let conn = conn_for(fake.port);
    let started = Instant::now();
    let err = tokio::time::timeout(
        BOUND,
        preflight_port_forward(&conn, &target(), Duration::from_millis(300)),
    )
    .await
    .expect("preflight must honour its own timeout")
    .expect_err("hang must fail");
    assert_eq!(k8s_parts(&err).1, "timeout");
    let err = tokio::time::timeout(
        BOUND,
        open_port_forward(&conn, &target(), Duration::from_millis(300)),
    )
    .await
    .expect("open must honour its own timeout")
    .expect_err("hang must fail");
    let (code, reason, _hint) = k8s_parts(&err);
    assert_eq!((code, reason.as_str()), (K8sErrorCode::Unknown, "timeout"));
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "{:?}",
        started.elapsed()
    );
    assert!(PORT_FORWARD_PREFLIGHT_TIMEOUT <= Duration::from_secs(15));
}

#[test]
fn transport_errors_map_to_static_text() {
    let err = kube::Error::Service(Box::new(std::io::Error::other(format!(
        "Authorization: Bearer abc.def {MARKER} https://10.0.0.1:6443{PF_PATH}?ports=8080"
    ))));
    let mapped = map_port_forward_error(&err, &target());
    let text = format!("{mapped:?} {mapped}");
    assert!(!text.contains(MARKER), "{text}");
    assert!(!text.contains("Bearer"), "{text}");
    assert!(!text.contains("ports="), "{text}");
    assert!(
        matches!(
            mapped,
            K8xError::K8s {
                code: K8sErrorCode::Unknown,
                ..
            }
        ),
        "{mapped:?}"
    );
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn e2e_kind_port_forward_preflight_missing_pod_is_not_found() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_port_forward)'\"`)");
        return;
    }
    let conn = k8x_kube::client::ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let t = PortForwardTarget::new("default", "k8x-no-such-pod", 8080).expect("target");
    let err = preflight_port_forward(&conn, &t, PORT_FORWARD_PREFLIGHT_TIMEOUT)
        .await
        .expect_err("missing pod");
    assert_eq!(k8s_parts(&err).0, K8sErrorCode::NotFound);
}
