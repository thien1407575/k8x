//! CS-25-3 e2e evidence — Service port-forward on the Kiri k3s cluster
//! (openspec/changes/cs-25-service-port-forward/design.md Evidence plan
//! EVD-cs-25-3; tasks.md "25-3 placeholder").
//!
//! Scenarios (all `just it` gated, K8X_E2E=1):
//! - named targetPort: Service port 8080 -> the container port named `http`
//!   (80); an HTTP GET through the bound local port returns 200 (nginx);
//! - delete the chosen pod -> `ended{podNotFound}` event, forward removed;
//! - a Running but not-Ready pod -> exactly `No ready endpoints`.
//!
//! Run: `just kubeconfig=<Kiri kubeconfig> it e2e_kiri_service_port_forward`.
//! The kubeconfig path is only handed to the cluster client / kubectl by
//! `just it`; these tests never read or print its content. The start flow
//! mirrors `k8x-app/src/port_forward.rs::service_port_forward_start`:
//! validate -> `resolve_service_target` -> `PortForwardTarget::new` ->
//! `start_service` (same caps/ownership/events as CS-11). Without K8X_E2E=1
//! every test prints SKIP and passes (the unit lane never touches a cluster).

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8x_core::K8xError;
use k8x_kube::client::ClusterConnection;
use k8x_kube::port_forward::{PortForwardTarget, ResolvedTarget, resolve_service_target};
use k8x_kube::port_forward_session::{
    KubePortForwardConnector, PortForwardConnector, PortForwardEndReason, PortForwardEvent, PortForwardInfo,
    PortForwardManager, PortForwardOwner, PortForwardSink, ServiceOrigin, ServicePortForwardRequest,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const WAIT: Duration = Duration::from_secs(30);

fn e2e() -> bool {
    std::env::var("K8X_E2E").as_deref() == Ok("1")
}

fn kubectl(args: &[&str]) -> String {
    let out = std::process::Command::new("kubectl")
        .args(args)
        .output()
        .expect("kubectl must be on PATH for `just it` (K8X_E2E=1)");
    assert!(
        out.status.success(),
        "kubectl {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

/// Apply a fixture manifest into a fresh namespace (a stale namespace left by
/// an interrupted run would make `apply` fail while it is terminating).
fn apply(ns: &str, manifest: String) {
    let _ = kubectl(&[
        "delete",
        "namespace",
        ns,
        "--ignore-not-found",
        "--wait=true",
        "--timeout=90s",
    ]);
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{ns}.yaml"));
    std::fs::write(&path, manifest).expect("write manifest");
    let path = path.to_str().expect("utf8 path").to_owned();
    kubectl(&["apply", "-f", &path]);
}

fn cleanup(ns: &str) {
    let _ = kubectl(&["delete", "namespace", ns, "--wait=false"]);
}

/// nginx pod with a NAMED container port `http` (80) behind a Service whose
/// port 8080 names `targetPort: http` — resolution must yield 80, not 8080.
fn web_fixture(ns: &str) {
    let manifest = format!(
        r#"apiVersion: v1
kind: Namespace
metadata: {{ name: {ns} }}
---
apiVersion: v1
kind: Pod
metadata:
  name: web
  namespace: {ns}
  labels: {{ app: k8x-spf-web }}
spec:
  terminationGracePeriodSeconds: 0
  containers:
    - name: http
      image: nginx:1.27-alpine
      imagePullPolicy: IfNotPresent
      ports: [{{ name: http, containerPort: 80 }}]
      readinessProbe: {{ httpGet: {{ path: /, port: 80 }}, periodSeconds: 1 }}
---
apiVersion: v1
kind: Service
metadata: {{ name: web, namespace: {ns} }}
spec:
  selector: {{ app: k8x-spf-web }}
  ports: [{{ name: http, port: 8080, targetPort: http }}]
"#
    );
    apply(ns, manifest);
    kubectl(&[
        "wait",
        "--for=condition=Ready",
        "pod/web",
        "-n",
        ns,
        "--timeout=120s",
    ]);
}

/// A Running pod that never becomes Ready (readiness probe points at a closed
/// port) behind a matching Service: no ready endpoints on either path.
fn not_ready_fixture(ns: &str) {
    let manifest = format!(
        r#"apiVersion: v1
kind: Namespace
metadata: {{ name: {ns} }}
---
apiVersion: v1
kind: Pod
metadata:
  name: web
  namespace: {ns}
  labels: {{ app: k8x-spf-nr }}
spec:
  terminationGracePeriodSeconds: 0
  containers:
    - name: idle
      image: busybox:1.36
      imagePullPolicy: IfNotPresent
      command: ["sh", "-c", "sleep 3600"]
      readinessProbe: {{ tcpSocket: {{ port: 8080 }}, periodSeconds: 1, failureThreshold: 1 }}
---
apiVersion: v1
kind: Service
metadata: {{ name: web, namespace: {ns} }}
spec:
  selector: {{ app: k8x-spf-nr }}
  ports: [{{ name: http, port: 8080, targetPort: 8080 }}]
"#
    );
    apply(ns, manifest);
    kubectl(&[
        "wait",
        "--for=jsonpath={.status.phase}=Running",
        "pod/web",
        "-n",
        ns,
        "--timeout=120s",
    ]);
}

async fn wait_not_ready(ns: &str) {
    let deadline = Instant::now() + WAIT;
    loop {
        let status = kubectl(&[
            "get",
            "pod",
            "web",
            "-n",
            ns,
            "-o",
            "jsonpath={.status.conditions[?(@.type==\"Ready\")].status}",
        ]);
        if status == "False" {
            return;
        }
        assert!(Instant::now() < deadline, "pod/web never became not-Ready");
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

async fn connect() -> Arc<ClusterConnection> {
    let conn = ClusterConnection::connect(None)
        .await
        .expect("Kiri cluster reachable via KUBECONFIG set by `just it`");
    Arc::new(conn)
}

fn request(ns: &str) -> ServicePortForwardRequest {
    ServicePortForwardRequest {
        cluster_id: "kiri".to_owned(),
        namespace: ns.to_owned(),
        service: "web".to_owned(),
        service_port: 8080,
        local_port: 0,
    }
}

type Events = Arc<Mutex<Vec<PortForwardEvent>>>;

fn sink() -> (PortForwardSink, Events) {
    let events: Events = Arc::new(Mutex::new(Vec::new()));
    let e = Arc::clone(&events);
    (Box::new(move |ev| e.lock().expect("lock").push(ev)), events)
}

fn events_of(events: &Events) -> Vec<PortForwardEvent> {
    events.lock().expect("lock").clone()
}

/// The `service_port_forward_start` flow without the Tauri glue: validate ->
/// resolve -> target -> `start_service` with the Service origin.
async fn start_from_service(
    mgr: &PortForwardManager,
    conn: &Arc<ClusterConnection>,
    req: &ServicePortForwardRequest,
) -> Result<(PortForwardInfo, Events, ResolvedTarget), K8xError> {
    req.validate()?;
    let resolved = resolve_service_target(conn.client(), req).await?;
    let target = PortForwardTarget::new(&req.namespace, &resolved.pod, resolved.pod_port)?;
    let connector: Arc<dyn PortForwardConnector> = Arc::new(KubePortForwardConnector::new(Arc::clone(conn)));
    let owner = PortForwardOwner {
        window_label: "main".to_owned(),
        cluster_id: req.cluster_id.clone(),
    };
    let origin = ServiceOrigin {
        service: req.service.clone(),
        service_port: req.service_port,
    };
    let (s, events) = sink();
    let info = mgr
        .start_service(connector, owner, target, req.local_port, origin, s)
        .await?;
    Ok((info, events, resolved))
}

/// One HTTP/1.0 GET through the forward; reads to EOF (nginx closes after the
/// response), bounded overall and capped at 64 KiB.
async fn http_get(port: u16) -> String {
    let mut c = TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connect to the forward");
    c.write_all(b"GET / HTTP/1.0\r\nHost: localhost\r\n\r\n")
        .await
        .expect("write request");
    let mut body = Vec::new();
    let read = async {
        let mut buf = [0u8; 4096];
        loop {
            match c.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => body.extend_from_slice(&buf[..n]),
            }
            if body.len() >= 64 * 1024 {
                break;
            }
        }
    };
    let _ = tokio::time::timeout(WAIT, read).await;
    String::from_utf8_lossy(&body).into_owned()
}

#[tokio::test]
async fn e2e_kiri_service_port_forward_named_target_port_http_200() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it e2e_kiri_service_port_forward`)");
        return;
    }
    let ns = "k8x-e2e-spf-http";
    web_fixture(ns);
    let conn = connect().await;
    let mgr = PortForwardManager::new();
    let (info, events, resolved) = start_from_service(&mgr, &conn, &request(ns))
        .await
        .expect("service forward start");
    // Named targetPort resolved against the pod's container ports: 80, never
    // the Service port 8080 (a wrong resolution cannot serve nginx on 80).
    assert_eq!(resolved.pod, "web");
    assert_eq!(resolved.pod_port, 80);
    assert_eq!(info.pod, "web");
    assert_eq!(info.remote_port, 80);
    assert_eq!(info.service.as_deref(), Some("web"));
    assert_eq!(info.service_port, Some(8080));
    assert_eq!(info.local_address, format!("127.0.0.1:{}", info.local_port));
    let first = http_get(info.local_port).await;
    assert!(first.starts_with("HTTP/1.1 200"), "{first}");
    assert!(first.contains("Welcome to nginx!"), "{first}");
    // A second TCP connection gets its own WebSocket and also serves 200.
    let second = http_get(info.local_port).await;
    assert!(second.starts_with("HTTP/1.1 200"), "{second}");
    let live = mgr
        .list("main")
        .into_iter()
        .find(|i| i.forward_id == info.forward_id)
        .expect("listed");
    assert_eq!(live.total_connections, 2);
    assert!(live.bytes_to_pod > 0 && live.bytes_from_pod > 0, "{live:?}");
    mgr.stop("main", &info.forward_id).await.expect("stop");
    assert!(events_of(&events).is_empty(), "stop delivers no event");
    cleanup(ns);
}

#[tokio::test]
async fn e2e_kiri_service_port_forward_pod_deleted_ends_forward() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it e2e_kiri_service_port_forward`)");
        return;
    }
    let ns = "k8x-e2e-spf-gone";
    web_fixture(ns);
    let conn = connect().await;
    let mgr = PortForwardManager::new();
    let (info, events, _resolved) = start_from_service(&mgr, &conn, &request(ns))
        .await
        .expect("service forward start");
    assert!(http_get(info.local_port).await.starts_with("HTTP/1.1 200"));
    kubectl(&[
        "delete",
        "pod",
        "web",
        "-n",
        ns,
        "--grace-period=0",
        "--wait=true",
    ]);
    // The next connection's handshake gets 404 => the whole forward ends
    // (the pod is fixed at start; no auto re-pick, OQ-25-4).
    if let Ok(Ok(mut c)) =
        tokio::time::timeout(WAIT, TcpStream::connect(("127.0.0.1", info.local_port))).await
    {
        let _ = c.write_all(b"GET / HTTP/1.0\r\nHost: localhost\r\n\r\n").await;
        let mut buf = [0u8; 1024];
        let _ = tokio::time::timeout(WAIT, c.read(&mut buf)).await;
    }
    let deadline = Instant::now() + WAIT;
    while events_of(&events).is_empty() {
        assert!(Instant::now() < deadline, "no ended event after pod deletion");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(
        events_of(&events),
        vec![PortForwardEvent::Ended {
            reason: PortForwardEndReason::PodNotFound
        }]
    );
    assert!(mgr.is_empty(), "an ended forward is removed");
    cleanup(ns);
}

#[tokio::test]
async fn e2e_kiri_service_port_forward_no_ready_endpoints() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it e2e_kiri_service_port_forward`)");
        return;
    }
    let ns = "k8x-e2e-spf-nr";
    not_ready_fixture(ns);
    wait_not_ready(ns).await;
    let conn = connect().await;
    let req = request(ns);
    // The EndpointSlice controller may lag the pod condition by a moment;
    // retry until the not-ready state is visible on BOTH resolution paths.
    let deadline = Instant::now() + WAIT;
    let err = loop {
        match resolve_service_target(conn.client(), &req).await {
            Err(err) => break err,
            Ok(target) => {
                assert!(
                    Instant::now() < deadline,
                    "a not-Ready pod kept being resolved: {target:?}"
                );
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        }
    };
    match err {
        K8xError::IpcValidation(text) => assert_eq!(text, "No ready endpoints"),
        other => panic!("expected IpcValidation(\"No ready endpoints\"), got {other:?}"),
    }
    cleanup(ns);
}
