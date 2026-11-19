//! CS-11-1 acceptance tests — port-forward registry + wire
//! (openspec/changes/cs-11-port-forward/design.md §3.2; module contract in
//! `crates/k8x-kube/src/port_forward_session.rs`). Planner-owned — READ-ONLY
//! for implementers.
//!
//! Unit tests drive `PortForwardManager` with real `127.0.0.1` TCP clients and
//! a fake `PortForwardConnector` whose streams are `tokio::io::duplex` echoes
//! (no cluster, no WebSocket). `e2e_kind_port_forward_*` run the real
//! `KubePortForwardConnector` on kind (`K8X_E2E=1`,
//! `just it "-E 'test(e2e_kind_port_forward)'"`).

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::port_forward::{PortForwardStream, PortForwardTarget};
use k8x_kube::port_forward_session::{
    KubePortForwardConnector, PORT_FORWARD_CONNECTIONS_CAP, PORT_FORWARD_CONNECTIONS_PER_FORWARD_CAP,
    PORT_FORWARD_ID_PREFIX, PORT_FORWARDS_CAP, PORT_FORWARDS_PER_WINDOW_CAP, PortForwardConnectFuture,
    PortForwardConnector, PortForwardEndReason, PortForwardEvent, PortForwardInfo, PortForwardLimits,
    PortForwardManager, PortForwardOwner, PortForwardPreflightFuture, PortForwardSink,
    PortForwardStartRequest,
};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::oneshot;

const WAIT: Duration = Duration::from_secs(5);
const MARKER: &str = "KUBELET-ERROR-MARKER-CS11";

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

enum Script {
    /// The handshake fails with this error.
    Fail(K8xError),
    /// The handshake succeeds; the error channel reports this text at once.
    ErrorChannel(String),
}

/// Test-side handle of one fake stream.
struct Remote {
    aborted: Arc<AtomicBool>,
    /// Kept alive so the error future stays pending (a dropped sender = normal end).
    _error_tx: Option<oneshot::Sender<Option<String>>>,
}

#[derive(Default)]
struct FakeConnector {
    preflight_calls: AtomicUsize,
    preflight_err: Mutex<Option<K8xError>>,
    preflight_hang: AtomicBool,
    connect_calls: AtomicUsize,
    script: Mutex<VecDeque<Script>>,
    remotes: Mutex<Vec<Remote>>,
}

impl FakeConnector {
    fn preflights(&self) -> usize {
        self.preflight_calls.load(Ordering::SeqCst)
    }
    fn connects(&self) -> usize {
        self.connect_calls.load(Ordering::SeqCst)
    }
    fn push(&self, s: Script) {
        self.script.lock().expect("lock").push_back(s);
    }
    fn all_aborted(&self) -> bool {
        let remotes = self.remotes.lock().expect("lock");
        !remotes.is_empty() && remotes.iter().all(|r| r.aborted.load(Ordering::SeqCst))
    }
    /// A stream whose pod side echoes every byte back.
    fn stream(&self, error: Option<String>) -> PortForwardStream {
        let (local, mut pod) = tokio::io::duplex(64 * 1024);
        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            loop {
                match pod.read(&mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if pod.write_all(&buf[..n]).await.is_err() {
                            break;
                        }
                    }
                }
            }
        });
        let (tx, rx) = oneshot::channel::<Option<String>>();
        let tx = match error {
            Some(text) => {
                let _ = tx.send(Some(text));
                None
            }
            None => Some(tx),
        };
        let aborted = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&aborted);
        self.remotes.lock().expect("lock").push(Remote {
            aborted,
            _error_tx: tx,
        });
        PortForwardStream {
            io: local,
            error: Box::pin(async move { rx.await.ok().flatten() }),
            abort: Box::new(move || flag.store(true, Ordering::SeqCst)),
        }
    }
}

impl PortForwardConnector for FakeConnector {
    fn preflight(&self, _target: PortForwardTarget) -> PortForwardPreflightFuture {
        self.preflight_calls.fetch_add(1, Ordering::SeqCst);
        if self.preflight_hang.load(Ordering::SeqCst) {
            return Box::pin(std::future::pending());
        }
        let result = match self.preflight_err.lock().expect("lock").take() {
            Some(err) => Err(err),
            None => Ok(()),
        };
        Box::pin(async move { result })
    }

    fn connect(&self, _target: PortForwardTarget) -> PortForwardConnectFuture {
        self.connect_calls.fetch_add(1, Ordering::SeqCst);
        let next = self.script.lock().expect("lock").pop_front();
        let result = match next {
            Some(Script::Fail(err)) => Err(err),
            Some(Script::ErrorChannel(text)) => Ok(self.stream(Some(text))),
            None => Ok(self.stream(None)),
        };
        Box::pin(async move { result })
    }
}

type Events = Arc<Mutex<Vec<PortForwardEvent>>>;

fn sink() -> (PortForwardSink, Events) {
    let events: Events = Arc::new(Mutex::new(Vec::new()));
    let e = Arc::clone(&events);
    (Box::new(move |ev| e.lock().expect("lock").push(ev)), events)
}

fn owner(window: &str, cluster: &str) -> PortForwardOwner {
    PortForwardOwner {
        window_label: window.to_owned(),
        cluster_id: cluster.to_owned(),
    }
}

fn target() -> PortForwardTarget {
    PortForwardTarget::new("shop", "web-0", 8080).expect("valid target")
}

fn free_port() -> u16 {
    let l = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
    l.local_addr().expect("addr").port()
}

fn port_is_free(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}

fn small(per_window: usize, total: usize, per_forward: usize, conns_total: usize) -> PortForwardLimits {
    PortForwardLimits {
        forwards_per_window: per_window,
        forwards_total: total,
        connections_per_forward: per_forward,
        connections_total: conns_total,
        idle_timeout: Duration::from_secs(60),
    }
}

async fn wait_until(what: &str, cond: impl Fn() -> bool) {
    let deadline = Instant::now() + WAIT;
    while !cond() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

async fn start(
    mgr: &PortForwardManager,
    fake: &Arc<FakeConnector>,
    window: &str,
    cluster: &str,
    local_port: u16,
) -> Result<(PortForwardInfo, Events), K8xError> {
    let (s, events) = sink();
    let connector: Arc<dyn PortForwardConnector> = Arc::clone(fake) as Arc<dyn PortForwardConnector>;
    let info = tokio::time::timeout(
        WAIT,
        mgr.start(connector, owner(window, cluster), target(), local_port, s),
    )
    .await
    .expect("start must be bounded")?;
    Ok((info, events))
}

async fn client(port: u16) -> TcpStream {
    tokio::time::timeout(WAIT, TcpStream::connect(("127.0.0.1", port)))
        .await
        .expect("connect bounded")
        .expect("connect to the forward")
}

async fn echo(c: &mut TcpStream, text: &[u8]) {
    c.write_all(text).await.expect("write");
    let mut got = vec![0u8; text.len()];
    tokio::time::timeout(WAIT, c.read_exact(&mut got))
        .await
        .expect("echo bounded")
        .expect("read echo");
    assert_eq!(got, text);
}

async fn assert_closed(c: &mut TcpStream) {
    let mut buf = [0u8; 64];
    let r = tokio::time::timeout(WAIT, c.read(&mut buf))
        .await
        .expect("the forward must close this connection");
    assert!(matches!(r, Ok(0) | Err(_)), "{r:?}");
}

fn info_of(mgr: &PortForwardManager, window: &str, id: &str) -> Option<PortForwardInfo> {
    mgr.list(window).into_iter().find(|i| i.forward_id == id)
}

fn events_of(events: &Events) -> Vec<PortForwardEvent> {
    events.lock().expect("lock").clone()
}

fn validation_text(err: K8xError) -> String {
    match err {
        K8xError::IpcValidation(text) => text,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// Wire shapes (T1)
// ---------------------------------------------------------------------------

#[test]
fn start_request_wire_shape_and_validation() {
    let ok = json!({ "clusterId": "kind", "namespace": "shop", "pod": "web-0", "remotePort": 8080, "localPort": 0 });
    let req: PortForwardStartRequest = serde_json::from_value(ok.clone()).expect("wire shape");
    let (t, local) = req.validate().expect("valid");
    assert_eq!(
        (t.namespace(), t.pod(), t.remote_port(), local),
        ("shop", "web-0", 8080, 0)
    );
    // Never a bind address/host, context, kubeconfig or container from the webview.
    for extra in [
        "address",
        "host",
        "bindAddress",
        "context",
        "kubeconfig",
        "container",
    ] {
        let mut v = ok.clone();
        v[extra] = json!("0.0.0.0");
        assert!(
            serde_json::from_value::<PortForwardStartRequest>(v).is_err(),
            "{extra} must be rejected"
        );
    }
    for (field, bad) in [
        ("remotePort", json!(-1)),
        ("localPort", json!(70000)),
        ("remotePort", json!("80")),
    ] {
        let mut v = ok.clone();
        v[field] = bad;
        assert!(
            serde_json::from_value::<PortForwardStartRequest>(v).is_err(),
            "{field}"
        );
    }
    let cases = [
        ("clusterId", json!({ "clusterId": " " })),
        ("clusterId", json!({ "clusterId": "x".repeat(254) })),
        ("namespace", json!({ "namespace": "Shop" })),
        ("pod", json!({ "pod": "../secrets" })),
        ("remotePort", json!({ "remotePort": 0 })),
        ("localPort", json!({ "localPort": 443 })),
    ];
    for (field, patch) in cases {
        let mut v = ok.clone();
        for (k, val) in patch.as_object().expect("object") {
            v[k] = val.clone();
        }
        let req: PortForwardStartRequest = serde_json::from_value(v).expect("shape ok");
        let text = validation_text(req.validate().expect_err(field));
        assert!(text.contains(field), "{field}: {text}");
    }
}

#[test]
fn info_and_event_wire_shape() {
    let info = PortForwardInfo {
        forward_id: "f-1".to_owned(),
        cluster_id: "kind".to_owned(),
        namespace: "shop".to_owned(),
        pod: "web-0".to_owned(),
        remote_port: 8080,
        local_port: 18080,
        local_address: "127.0.0.1:18080".to_owned(),
        active_connections: 1,
        total_connections: 2,
        rejected_connections: 3,
        connection_errors: 4,
        bytes_to_pod: 5_000_000_000,
        bytes_from_pod: 7,
        service: None,
        service_port: None,
    };
    assert_eq!(
        serde_json::to_value(&info).expect("json"),
        json!({
            "forwardId": "f-1", "clusterId": "kind", "namespace": "shop", "pod": "web-0",
            "remotePort": 8080, "localPort": 18080, "localAddress": "127.0.0.1:18080",
            "activeConnections": 1, "totalConnections": 2, "rejectedConnections": 3,
            "connectionErrors": 4, "bytesToPod": 5_000_000_000_u64, "bytesFromPod": 7
        })
    );
    for (reason, kind) in [
        (PortForwardEndReason::PodNotFound, "podNotFound"),
        (PortForwardEndReason::Forbidden, "forbidden"),
        (PortForwardEndReason::ListenerFailed, "listenerFailed"),
        (PortForwardEndReason::ClusterDisconnected, "clusterDisconnected"),
    ] {
        assert_eq!(
            serde_json::to_value(PortForwardEvent::Ended { reason }).expect("json"),
            json!({ "type": "ended", "reason": { "kind": kind } })
        );
    }
    assert_eq!(PORT_FORWARD_ID_PREFIX, "f-");
    assert_eq!(
        (PORT_FORWARDS_PER_WINDOW_CAP, PORT_FORWARDS_CAP),
        (8, 16),
        "design §3.2 caps"
    );
    assert_eq!(
        (
            PORT_FORWARD_CONNECTIONS_PER_FORWARD_CAP,
            PORT_FORWARD_CONNECTIONS_CAP
        ),
        (16, 32)
    );
}

// ---------------------------------------------------------------------------
// Start / bind
// ---------------------------------------------------------------------------

#[tokio::test]
async fn start_binds_loopback_and_reports_the_bound_port() {
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let (info, _events) = start(&mgr, &fake, "main", "kind", 0)
        .await
        .expect("ephemeral start");
    assert!(
        info.forward_id.starts_with(PORT_FORWARD_ID_PREFIX),
        "{}",
        info.forward_id
    );
    assert_ne!(info.local_port, 0, "the OS-chosen port is reported");
    assert_eq!(
        info.local_address,
        format!("127.0.0.1:{}", info.local_port),
        "loopback only"
    );
    assert_eq!(
        (
            info.cluster_id.as_str(),
            info.namespace.as_str(),
            info.pod.as_str(),
            info.remote_port
        ),
        ("kind", "shop", "web-0", 8080)
    );
    assert_eq!(
        (fake.preflights(), fake.connects()),
        (1, 0),
        "no handshake before a TCP client"
    );
    assert_eq!(mgr.list("main"), vec![info.clone()]);

    let wanted = free_port();
    let (fixed, _e) = start(&mgr, &fake, "main", "kind", wanted)
        .await
        .expect("fixed start");
    assert_eq!(
        (fixed.local_port, fixed.local_address.clone()),
        (wanted, format!("127.0.0.1:{wanted}"))
    );
    assert_ne!(fixed.forward_id, info.forward_id, "ids are never reused");
    assert_eq!(mgr.len(), 2);
}

#[tokio::test]
async fn local_port_in_use_is_refused_before_any_request() {
    let held = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
    let port = held.local_addr().expect("addr").port();
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let err = start(&mgr, &fake, "main", "kind", port)
        .await
        .expect_err("in use");
    let text = validation_text(err);
    assert!(text.contains(&port.to_string()), "{text}");
    assert_eq!(fake.preflights(), 0, "bind happens before the preflight");
    assert!(mgr.is_empty());
    start(&mgr, &fake, "main", "kind", 0)
        .await
        .expect("the slot was freed");
}

#[tokio::test]
async fn preflight_failure_releases_the_listener_and_slot() {
    let mgr = PortForwardManager::with_limits(small(1, 1, 4, 4));
    let fake = Arc::new(FakeConnector::default());
    *fake.preflight_err.lock().expect("lock") = Some(K8xError::K8s {
        code: K8sErrorCode::Forbidden,
        reason: "Forbidden".to_owned(),
        hint: "pods/portforward".to_owned(),
    });
    let port = free_port();
    let err = start(&mgr, &fake, "main", "kind", port)
        .await
        .expect_err("preflight denied");
    assert!(
        matches!(
            err,
            K8xError::K8s {
                code: K8sErrorCode::Forbidden,
                ..
            }
        ),
        "{err:?}"
    );
    assert!(mgr.is_empty() && mgr.list("main").is_empty());
    assert_eq!(fake.connects(), 0);
    wait_until("listener released", || port_is_free(port)).await;
    // The (single) slot is free again.
    start(&mgr, &fake, "main", "kind", 0)
        .await
        .expect("slot released");
}

#[tokio::test]
async fn forward_caps_per_window_and_process() {
    let mgr = PortForwardManager::with_limits(small(2, 3, 4, 8));
    let fake = Arc::new(FakeConnector::default());
    let (a, _) = start(&mgr, &fake, "main", "kind", 0).await.expect("1st");
    start(&mgr, &fake, "main", "kind", 0).await.expect("2nd");
    validation_text(
        start(&mgr, &fake, "main", "kind", 0)
            .await
            .expect_err("window cap"),
    );
    start(&mgr, &fake, "side", "kind", 0).await.expect("other window");
    validation_text(
        start(&mgr, &fake, "third", "kind", 0)
            .await
            .expect_err("process cap"),
    );
    assert_eq!(
        fake.preflights(),
        3,
        "a refused start never reaches the API server"
    );
    mgr.stop("main", &a.forward_id).await.expect("stop");
    start(&mgr, &fake, "main", "kind", 0)
        .await
        .expect("slot freed by stop");
}

// ---------------------------------------------------------------------------
// Connections: bytes, counters, caps, idle
// ---------------------------------------------------------------------------

#[tokio::test]
async fn bytes_round_trip_and_are_counted() {
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let (info, events) = start(&mgr, &fake, "main", "kind", 0).await.expect("start");
    let mut c = client(info.local_port).await;
    echo(&mut c, b"ping-k8x").await;
    echo(&mut c, b"second-chunk").await;
    // Counted live (while the connection is open), both directions.
    wait_until("20 bytes each way", || {
        info_of(&mgr, "main", &info.forward_id)
            .is_some_and(|i| (i.bytes_to_pod, i.bytes_from_pod) == (20, 20))
    })
    .await;
    let live = info_of(&mgr, "main", &info.forward_id).expect("listed");
    assert_eq!((live.active_connections, live.total_connections), (1, 1));
    drop(c);
    wait_until("connection released", || {
        info_of(&mgr, "main", &info.forward_id).is_some_and(|i| i.active_connections == 0)
    })
    .await;
    wait_until("stream aborted on a normal end", || fake.all_aborted()).await;
    assert!(
        events_of(&events).is_empty(),
        "a closed client is not a forward end"
    );
}

#[tokio::test]
async fn each_tcp_connection_opens_its_own_stream() {
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let (info, _events) = start(&mgr, &fake, "main", "kind", 0).await.expect("start");
    let mut a = client(info.local_port).await;
    let mut b = client(info.local_port).await;
    echo(&mut a, b"from-a").await;
    echo(&mut b, b"from-b").await;
    echo(&mut a, b"again-a").await;
    assert_eq!(fake.connects(), 2, "one WebSocket per TCP connection");
    assert_eq!(fake.preflights(), 1, "preflight only at start");
    let live = info_of(&mgr, "main", &info.forward_id).expect("listed");
    assert_eq!((live.active_connections, live.total_connections), (2, 2));
}

#[tokio::test]
async fn connection_caps_reject_excess_without_a_handshake() {
    let mgr = PortForwardManager::with_limits(small(4, 4, 2, 3));
    let fake = Arc::new(FakeConnector::default());
    let (fa, _) = start(&mgr, &fake, "main", "kind", 0).await.expect("A");
    let (fb, _) = start(&mgr, &fake, "main", "kind", 0).await.expect("B");
    let mut a1 = client(fa.local_port).await;
    echo(&mut a1, b"a1").await;
    let mut a2 = client(fa.local_port).await;
    echo(&mut a2, b"a2").await;
    // Per-forward cap (2): closed at once, no handshake.
    let mut a3 = client(fa.local_port).await;
    assert_closed(&mut a3).await;
    let mut b1 = client(fb.local_port).await;
    echo(&mut b1, b"b1").await;
    // Process cap (3 live connections): closed at once, no handshake.
    let mut b2 = client(fb.local_port).await;
    assert_closed(&mut b2).await;
    assert_eq!(fake.connects(), 3);
    let a = info_of(&mgr, "main", &fa.forward_id).expect("A listed");
    let b = info_of(&mgr, "main", &fb.forward_id).expect("B listed");
    assert_eq!((a.active_connections, a.rejected_connections), (2, 1));
    assert_eq!((b.active_connections, b.rejected_connections), (1, 1));
    echo(&mut a1, b"still-alive").await;
}

#[tokio::test]
async fn idle_connection_is_closed_and_its_stream_aborted() {
    let mgr = PortForwardManager::with_limits(PortForwardLimits {
        idle_timeout: Duration::from_millis(300),
        ..PortForwardLimits::default()
    });
    let fake = Arc::new(FakeConnector::default());
    let (info, events) = start(&mgr, &fake, "main", "kind", 0).await.expect("start");
    let mut c = client(info.local_port).await;
    echo(&mut c, b"hello").await;
    assert_closed(&mut c).await;
    wait_until("idle stream aborted", || fake.all_aborted()).await;
    let live = info_of(&mgr, "main", &info.forward_id).expect("the forward stays");
    assert_eq!(live.active_connections, 0);
    assert!(events_of(&events).is_empty());
}

#[tokio::test]
async fn connection_error_closes_only_that_connection() {
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let (info, events) = start(&mgr, &fake, "main", "kind", 0).await.expect("start");
    fake.push(Script::ErrorChannel(format!(
        "an error occurred forwarding 8080 -> 8080: connection refused {MARKER}"
    )));
    let mut bad = client(info.local_port).await;
    assert_closed(&mut bad).await;
    wait_until("error counted", || {
        info_of(&mgr, "main", &info.forward_id).is_some_and(|i| i.connection_errors == 1)
    })
    .await;
    // A handshake failure that is neither 404 nor 403 is per-connection too.
    fake.push(Script::Fail(K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "timeout".to_owned(),
        hint: "the handshake timed out".to_owned(),
    }));
    let mut slow = client(info.local_port).await;
    assert_closed(&mut slow).await;
    wait_until("second error counted", || {
        info_of(&mgr, "main", &info.forward_id).is_some_and(|i| i.connection_errors == 2)
    })
    .await;
    let mut good = client(info.local_port).await;
    echo(&mut good, b"still-forwarding").await;
    assert!(events_of(&events).is_empty(), "the forward did not end");
    let dump = format!("{mgr:?} {:?}", mgr.list("main"));
    assert!(!dump.contains(MARKER), "kubelet error text is never kept: {dump}");
}

// ---------------------------------------------------------------------------
// Forward end: pod gone / RBAC (stream error ⇒ state error)
// ---------------------------------------------------------------------------

async fn ends_with(code: K8sErrorCode, reason: PortForwardEndReason) {
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let port = free_port();
    let (info, events) = start(&mgr, &fake, "main", "kind", port).await.expect("start");
    fake.push(Script::Fail(K8xError::K8s {
        code,
        reason: "x".to_owned(),
        hint: "y".to_owned(),
    }));
    let mut c = client(port).await;
    assert_closed(&mut c).await;
    wait_until("ended event", || !events_of(&events).is_empty()).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(
        events_of(&events),
        vec![PortForwardEvent::Ended { reason }],
        "exactly one, last"
    );
    assert!(
        mgr.list("main").is_empty() && mgr.is_empty(),
        "an ended forward is removed"
    );
    wait_until("listener closed", || port_is_free(port)).await;
    mgr.stop("main", &info.forward_id)
        .await
        .expect("stop of an ended id is idempotent");
}

#[tokio::test]
async fn handshake_not_found_ends_the_forward_with_pod_not_found() {
    ends_with(K8sErrorCode::NotFound, PortForwardEndReason::PodNotFound).await;
}

#[tokio::test]
async fn handshake_forbidden_ends_the_forward_with_forbidden() {
    ends_with(K8sErrorCode::Forbidden, PortForwardEndReason::Forbidden).await;
}

// ---------------------------------------------------------------------------
// Stop / ownership / cleanup (T6)
// ---------------------------------------------------------------------------

/// A connector whose stream abort closures drive the M1 race: the FIRST abort
/// teardown calls drops the armed client sockets and then stalls, so the
/// connection tasks of the not-yet-drained connections see EOF and reach their
/// own release while teardown is still in its drain loop.
struct RaceConnector {
    inner: Arc<FakeConnector>,
    /// Client sockets dropped (once) by the first abort.
    clients: Arc<Mutex<Vec<std::net::TcpStream>>>,
}

impl PortForwardConnector for RaceConnector {
    fn preflight(&self, target: PortForwardTarget) -> PortForwardPreflightFuture {
        self.inner.preflight(target)
    }

    fn connect(&self, target: PortForwardTarget) -> PortForwardConnectFuture {
        let clients = Arc::clone(&self.clients);
        let fut = self.inner.connect(target);
        Box::pin(async move {
            let mut stream = fut.await?;
            let real = std::mem::replace(&mut stream.abort, Box::new(|| {}));
            stream.abort = Box::new(move || {
                let taken = std::mem::take(&mut *clients.lock().expect("lock"));
                if !taken.is_empty() {
                    drop(taken);
                    std::thread::sleep(Duration::from_millis(150));
                }
                real();
            });
            Ok(stream)
        })
    }
}

/// Security-review ruling M1 (cs-11 Zone B round 1): a connection closing
/// while `stop` is draining must release its process-cap slot exactly once.
/// A double release (teardown's bulk subtract + the task's own) drifts
/// `live_connections` low and silently raises the effective process cap.
/// Forward P keeps a baseline of live connections (so a drift is not hidden
/// by `saturating_sub` at zero); forward A is stopped while its clients close
/// (driven deterministically by `RaceConnector`); afterwards a probe forward
/// must get exactly the remaining room.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stop_racing_connection_close_does_not_double_release_slots() {
    const BASELINE: usize = 10;
    const RACERS: usize = 12;
    const TOTAL: usize = 25;
    const ROOM: usize = TOTAL - BASELINE;
    const ROUNDS: usize = 5;
    let mgr = PortForwardManager::with_limits(small(4, 4, 20, TOTAL));
    let fake = Arc::new(FakeConnector::default());
    let (p, _) = start(&mgr, &fake, "main", "kind", 0).await.expect("P");
    let mut held = Vec::new();
    for i in 0..BASELINE {
        let mut c = client(p.local_port).await;
        echo(&mut c, format!("p{i}").as_bytes()).await;
        held.push(c);
    }
    for _ in 0..ROUNDS {
        let clients = Arc::new(Mutex::new(Vec::new()));
        let race: Arc<dyn PortForwardConnector> = Arc::new(RaceConnector {
            inner: Arc::clone(&fake),
            clients: Arc::clone(&clients),
        });
        let (s, _events) = sink();
        let a = mgr
            .start(race, owner("main", "kind"), target(), 0, s)
            .await
            .expect("A");
        let base = fake.connects();
        for _ in 0..RACERS {
            let c = std::net::TcpStream::connect(("127.0.0.1", a.local_port)).expect("connect A");
            clients.lock().expect("lock").push(c);
        }
        wait_until("A handshakes done", || {
            info_of(&mgr, "main", &a.forward_id).is_some_and(|i| i.active_connections as usize == RACERS)
                && fake.connects() >= base + RACERS
        })
        .await;
        mgr.stop("main", &a.forward_id).await.expect("stop A");
        // Let every connection task finish its release before the next round.
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let (probe, _) = start(&mgr, &fake, "main", "kind", 0).await.expect("probe");
    let mut accepted = Vec::new();
    for i in 0..ROOM {
        let mut c = client(probe.local_port).await;
        echo(&mut c, format!("q{i}").as_bytes()).await;
        accepted.push(c);
    }
    // Exactly the process cap in total: the next one is closed at once.
    let mut over = client(probe.local_port).await;
    assert_closed(&mut over).await;
    let info = info_of(&mgr, "main", &probe.forward_id).expect("probe listed");
    assert_eq!(
        (info.active_connections as usize, info.rejected_connections),
        (ROOM, 1),
        "process connection cap drifted after stop/close races"
    );
    drop(held);
}

#[tokio::test]
async fn stop_closes_listener_aborts_streams_and_is_idempotent() {
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let port = free_port();
    let (info, events) = start(&mgr, &fake, "main", "kind", port).await.expect("start");
    let mut c = client(port).await;
    echo(&mut c, b"x").await;
    mgr.stop("main", &info.forward_id).await.expect("stop");
    assert!(fake.all_aborted(), "streams aborted before stop returns");
    assert_closed(&mut c).await;
    assert!(mgr.is_empty() && mgr.list("main").is_empty());
    wait_until("listener closed", || port_is_free(port)).await;
    mgr.stop("main", &info.forward_id).await.expect("idempotent");
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(events_of(&events).is_empty(), "stop delivers no event");
}

#[tokio::test]
async fn foreign_window_is_treated_as_unknown() {
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let (info, _events) = start(&mgr, &fake, "main", "kind", 0).await.expect("start");
    let foreign = mgr.stop("other", &info.forward_id).await.expect_err("foreign id");
    let unknown = PortForwardManager::new()
        .stop("other", &info.forward_id)
        .await
        .expect_err("unknown id");
    assert_eq!(
        format!("{foreign:?}"),
        format!("{unknown:?}"),
        "no existence oracle"
    );
    assert!(mgr.list("other").is_empty(), "list is per window");
    assert_eq!(mgr.list("main").len(), 1, "the owner's forward is untouched");
}

#[tokio::test]
async fn close_window_stops_only_that_window_without_events() {
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let (_, e1) = start(&mgr, &fake, "main", "kind", 0).await.expect("main 1");
    let (_, e2) = start(&mgr, &fake, "main", "kind", 0).await.expect("main 2");
    let (side, _) = start(&mgr, &fake, "side", "kind", 0).await.expect("side");
    assert_eq!(mgr.close_window("main").await, 2);
    assert_eq!(mgr.len(), 1);
    assert!(mgr.list("main").is_empty());
    let mut c = client(side.local_port).await;
    echo(&mut c, b"side-alive").await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(
        events_of(&e1).is_empty() && events_of(&e2).is_empty(),
        "the page is gone"
    );
}

#[tokio::test]
async fn close_cluster_ends_forwards_with_cluster_disconnected() {
    let mgr = PortForwardManager::new();
    let fake = Arc::new(FakeConnector::default());
    let port = free_port();
    let (_, gone) = start(&mgr, &fake, "main", "kind", port).await.expect("kind");
    let (other, kept) = start(&mgr, &fake, "main", "prod", 0).await.expect("prod");
    assert_eq!(mgr.close_cluster("kind").await, 1);
    assert_eq!(
        events_of(&gone),
        vec![PortForwardEvent::Ended {
            reason: PortForwardEndReason::ClusterDisconnected
        }],
        "delivered before close_cluster returns"
    );
    assert!(events_of(&kept).is_empty());
    assert_eq!(mgr.list("main"), vec![other]);
    wait_until("listener closed", || port_is_free(port)).await;
}

#[tokio::test]
async fn close_window_and_close_cluster_cancel_pending_starts() {
    for by_cluster in [false, true] {
        let mgr = Arc::new(PortForwardManager::new());
        let fake = Arc::new(FakeConnector::default());
        fake.preflight_hang.store(true, Ordering::SeqCst);
        let port = free_port();
        let pending = {
            let mgr = Arc::clone(&mgr);
            let fake = Arc::clone(&fake);
            tokio::spawn(async move {
                let (s, events) = sink();
                let connector: Arc<dyn PortForwardConnector> = fake as Arc<dyn PortForwardConnector>;
                let r = mgr
                    .start(connector, owner("main", "kind"), target(), port, s)
                    .await;
                (r, events)
            })
        };
        wait_until("preflight in flight", || fake.preflights() == 1).await;
        if by_cluster {
            mgr.close_cluster("kind").await;
        } else {
            mgr.close_window("main").await;
        }
        let (result, events) = tokio::time::timeout(WAIT, pending)
            .await
            .expect("a cancelled start must return")
            .expect("join");
        assert!(result.is_err(), "by_cluster={by_cluster}: {result:?}");
        assert!(mgr.is_empty(), "by_cluster={by_cluster}");
        assert!(events_of(&events).is_empty(), "by_cluster={by_cluster}");
        wait_until("listener released", || port_is_free(port)).await;
        assert_eq!(fake.connects(), 0);
    }
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1) — real KubePortForwardConnector
// ---------------------------------------------------------------------------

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

/// Namespace + busybox httpd serving a marker on :8080 (`IfNotPresent`; pulled
/// on first use — network required for e2e).
fn http_fixture(ns: &str) {
    let manifest = format!(
        r#"apiVersion: v1
kind: Namespace
metadata: {{ name: {ns} }}
---
apiVersion: v1
kind: Pod
metadata: {{ name: web, namespace: {ns} }}
spec:
  terminationGracePeriodSeconds: 0
  containers:
    - name: http
      image: "busybox:1.36"
      imagePullPolicy: IfNotPresent
      command: ["sh", "-c", "mkdir -p /www && echo k8x-pf-ok > /www/index.html && exec httpd -f -p 8080 -h /www"]
      ports: [{{ containerPort: 8080 }}]
      readinessProbe: {{ tcpSocket: {{ port: 8080 }}, periodSeconds: 1 }}
"#
    );
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{ns}.yaml"));
    std::fs::write(&path, manifest).expect("write manifest");
    let path = path.to_str().expect("utf8 path").to_owned();
    kubectl(&["apply", "-f", &path]);
    kubectl(&[
        "wait",
        "--for=condition=Ready",
        "pod/web",
        "-n",
        ns,
        "--timeout=120s",
    ]);
}

async fn e2e_connector() -> Arc<dyn PortForwardConnector> {
    let conn = k8x_kube::client::ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    Arc::new(KubePortForwardConnector::new(Arc::new(conn)))
}

/// Reads until the marker arrives or the stream ends (does NOT require the
/// in-pod close to propagate as EOF), bounded by 30 s overall.
async fn http_get(port: u16) -> String {
    let mut c = TcpStream::connect(("127.0.0.1", port)).await.expect("connect");
    c.write_all(b"GET / HTTP/1.0\r\nHost: localhost\r\n\r\n")
        .await
        .expect("write");
    let mut body = Vec::new();
    let read = async {
        let mut buf = [0u8; 4096];
        loop {
            match c.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => body.extend_from_slice(&buf[..n]),
            }
            if String::from_utf8_lossy(&body).contains("k8x-pf-ok") {
                break;
            }
        }
    };
    let _ = tokio::time::timeout(Duration::from_secs(30), read).await;
    String::from_utf8_lossy(&body).into_owned()
}

#[tokio::test]
async fn e2e_kind_port_forward_http_round_trip() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_port_forward)'\"`)");
        return;
    }
    let ns = "k8x-e2e-pf-http";
    http_fixture(ns);
    let mgr = PortForwardManager::new();
    let (s, events) = sink();
    let t = PortForwardTarget::new(ns, "web", 8080).expect("target");
    let info = mgr
        .start(e2e_connector().await, owner("main", "kind"), t, 0, s)
        .await
        .expect("start");
    assert_eq!(info.local_address, format!("127.0.0.1:{}", info.local_port));
    let first = http_get(info.local_port).await;
    assert!(first.contains("k8x-pf-ok"), "{first}");
    let second = http_get(info.local_port).await;
    assert!(second.contains("k8x-pf-ok"), "{second}");
    let live = info_of(&mgr, "main", &info.forward_id).expect("listed");
    assert_eq!(live.total_connections, 2);
    assert!(live.bytes_to_pod > 0 && live.bytes_from_pod > 0, "{live:?}");
    mgr.stop("main", &info.forward_id).await.expect("stop");
    assert!(events_of(&events).is_empty());
    let _ = kubectl(&["delete", "namespace", ns, "--wait=false"]);
}

#[tokio::test]
async fn e2e_kind_port_forward_pod_deleted_ends_forward() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_port_forward)'\"`)");
        return;
    }
    let ns = "k8x-e2e-pf-gone";
    http_fixture(ns);
    let mgr = PortForwardManager::new();
    let (s, events) = sink();
    let t = PortForwardTarget::new(ns, "web", 8080).expect("target");
    let info = mgr
        .start(e2e_connector().await, owner("main", "kind"), t, 0, s)
        .await
        .expect("start");
    assert!(http_get(info.local_port).await.contains("k8x-pf-ok"));
    kubectl(&[
        "delete",
        "pod",
        "web",
        "-n",
        ns,
        "--grace-period=0",
        "--wait=true",
    ]);
    // The next connection's handshake gets 404 ⇒ the whole forward ends.
    let _ = tokio::time::timeout(Duration::from_secs(30), http_get(info.local_port)).await;
    let deadline = Instant::now() + Duration::from_secs(30);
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
    assert!(mgr.is_empty());
    let _ = kubectl(&["delete", "namespace", ns, "--wait=false"]);
}
