//! CS-10b-1 acceptance tests — pod exec session registry + wire
//! (openspec/changes/cs-10b-pod-exec/design.md §3.2; module contract in
//! `crates/k8x-term/src/pod_exec.rs`). Planner-owned — READ-ONLY for
//! implementers.
//!
//! Unit tests drive `PodExecManager` with a fake `ExecConnector` built on
//! `tokio::io::duplex` (no cluster, no WebSocket). `e2e_kind_exec_*` run the
//! real `KubeExecConnector` on kind (`K8X_E2E=1`, `just it "-E 'test(e2e_kind_exec)'"`).

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::exec::{EXEC_RESIZE_QUEUE, ExecChannels, ExecExit, ExecShell, ExecSize, ExecTarget};
use k8x_term::pod_exec::{
    ExecConnectFuture, ExecConnector, KubeExecConnector, POD_EXEC_SESSION_ID_PREFIX, POD_EXEC_SESSIONS_CAP,
    POD_EXEC_SESSIONS_PER_WINDOW_CAP, PodExecEvent, PodExecHandle, PodExecManager, PodExecOpenRequest,
    PodExecOwner, PodExecSink,
};
use k8x_term::session::{TERMINAL_CREDIT_WINDOW_BYTES, TERMINAL_MAX_WRITE_BYTES, TERMINAL_READ_CHUNK};
use k8x_term::shell::PtySize;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream};
use tokio::sync::{mpsc, oneshot};

const WAIT: Duration = Duration::from_secs(5);

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

/// The "pod side" of one fake exec.
struct Remote {
    /// Reads what the session wrote to stdin.
    stdin: DuplexStream,
    /// Writes remote output (dropping it = stdout EOF).
    stdout: Option<DuplexStream>,
    resize: mpsc::Receiver<ExecSize>,
    status: Option<oneshot::Sender<Option<kube::core::Status>>>,
    aborted: Arc<AtomicBool>,
}

fn fake_channels() -> (ExecChannels, Remote) {
    let (stdin_local, stdin_remote) = tokio::io::duplex(256 * 1024);
    let (stdout_remote, stdout_local) = tokio::io::duplex(1024 * 1024);
    let (resize_tx, resize_rx) = mpsc::channel(EXEC_RESIZE_QUEUE);
    let (status_tx, status_rx) = oneshot::channel::<Option<kube::core::Status>>();
    let aborted = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&aborted);
    let channels = ExecChannels {
        stdin: Box::pin(stdin_local),
        stdout: Box::pin(stdout_local),
        resize: resize_tx,
        status: Box::pin(async move { status_rx.await.ok().flatten() }),
        abort: Box::new(move || flag.store(true, Ordering::SeqCst)),
    };
    let remote = Remote {
        stdin: stdin_remote,
        stdout: Some(stdout_remote),
        resize: resize_rx,
        status: Some(status_tx),
        aborted,
    };
    (channels, remote)
}

#[derive(Default)]
struct FakeConnector {
    calls: Mutex<Vec<(ExecTarget, ExecShell, ExecSize)>>,
    next: Mutex<VecDeque<Result<ExecChannels, K8xError>>>,
}

impl FakeConnector {
    fn push_ok(&self) -> Remote {
        let (channels, remote) = fake_channels();
        self.next.lock().expect("lock").push_back(Ok(channels));
        remote
    }
    fn push_err(&self, err: K8xError) {
        self.next.lock().expect("lock").push_back(Err(err));
    }
    fn calls(&self) -> usize {
        self.calls.lock().expect("lock").len()
    }
}

impl ExecConnector for FakeConnector {
    fn connect(&self, target: ExecTarget, shell: ExecShell, size: ExecSize) -> ExecConnectFuture {
        self.calls.lock().expect("lock").push((target, shell, size));
        let next = self
            .next
            .lock()
            .expect("lock")
            .pop_front()
            .unwrap_or_else(|| Err(K8xError::IpcValidation("fake: no scripted connect".to_owned())));
        Box::pin(async move { next })
    }
}

type Events = Arc<Mutex<Vec<PodExecEvent>>>;

fn sink() -> (PodExecSink, Events) {
    let events: Events = Arc::new(Mutex::new(Vec::new()));
    let e = Arc::clone(&events);
    (Box::new(move |ev| e.lock().expect("lock").push(ev)), events)
}

fn owner(window: &str, cluster: &str) -> PodExecOwner {
    PodExecOwner {
        window_label: window.to_owned(),
        cluster_id: cluster.to_owned(),
    }
}

fn target() -> ExecTarget {
    ExecTarget::new("shop", "web-0", "app").expect("valid target")
}

fn size() -> PtySize {
    PtySize::new(120, 30).expect("valid size")
}

fn output_text(events: &Events) -> String {
    events
        .lock()
        .expect("lock")
        .iter()
        .filter_map(|e| match e {
            PodExecEvent::Output { data, .. } => Some(data.clone()),
            PodExecEvent::Exit { .. } => None,
        })
        .collect()
}

fn output_bytes(events: &Events) -> u64 {
    events
        .lock()
        .expect("lock")
        .iter()
        .map(|e| match e {
            PodExecEvent::Output { bytes, .. } => u64::from(*bytes),
            PodExecEvent::Exit { .. } => 0,
        })
        .sum()
}

fn last_exit(events: &Events) -> Option<ExecExit> {
    events.lock().expect("lock").iter().find_map(|e| match e {
        PodExecEvent::Exit { exit, .. } => Some(exit.clone()),
        PodExecEvent::Output { .. } => None,
    })
}

async fn wait_until(what: &str, mut cond: impl FnMut() -> bool) {
    let start = Instant::now();
    while !cond() {
        assert!(start.elapsed() < WAIT, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

async fn open_one(
    mgr: &PodExecManager,
    conn: &FakeConnector,
    window: &str,
    cluster: &str,
) -> (String, Events) {
    let (sink, events) = sink();
    let id = mgr
        .open(
            conn,
            owner(window, cluster),
            target(),
            ExecShell::Sh,
            size(),
            sink,
        )
        .await
        .expect("open");
    (id, events)
}

fn exit_status(code: u32) -> kube::core::Status {
    serde_json::from_value(json!({
        "status": "Failure",
        "reason": "NonZeroExitCode",
        "message": "command terminated with non-zero exit code",
        "details": { "causes": [ { "reason": "ExitCode", "message": code.to_string() } ] }
    }))
    .expect("status fixture")
}

// ---------------------------------------------------------------------------
// Wire
// ---------------------------------------------------------------------------

#[test]
fn open_request_wire_shape_rejects_unknown_fields_and_shell_strings() {
    let ok = json!({
        "clusterId": "kind-k8x-test", "namespace": "shop", "pod": "web-0",
        "container": "app", "shell": "bash", "cols": 120, "rows": 30
    });
    let req: PodExecOpenRequest = serde_json::from_value(ok.clone()).expect("valid request");
    assert_eq!(req.shell, ExecShell::Bash);
    for (key, value) in [
        ("command", json!(["/bin/sh", "-c", "id"])),
        ("context", json!("prod")),
        ("kubeconfig", json!("/tmp/kc")),
        ("env", json!({})),
    ] {
        let mut bad = ok.clone();
        bad[key] = value;
        assert!(
            serde_json::from_value::<PodExecOpenRequest>(bad).is_err(),
            "`{key}` must be rejected"
        );
    }
    let mut bad = ok;
    bad["shell"] = json!("/bin/bash -c id");
    assert!(serde_json::from_value::<PodExecOpenRequest>(bad).is_err());
}

#[test]
fn open_request_validation_names_the_field() {
    let base = PodExecOpenRequest {
        cluster_id: "kind-k8x-test".to_owned(),
        namespace: "shop".to_owned(),
        pod: "web-0".to_owned(),
        container: "app".to_owned(),
        shell: ExecShell::Sh,
        cols: 120,
        rows: 30,
    };
    let (t, s) = base.validate().expect("valid");
    assert_eq!((t.namespace(), t.pod(), t.container()), ("shop", "web-0", "app"));
    assert_eq!((s.cols, s.rows), (120, 30));
    let cases: Vec<(PodExecOpenRequest, &str)> = vec![
        (
            PodExecOpenRequest {
                cluster_id: " ".into(),
                ..base.clone()
            },
            "clusterId",
        ),
        (
            PodExecOpenRequest {
                cluster_id: "c".repeat(254),
                ..base.clone()
            },
            "clusterId",
        ),
        (
            PodExecOpenRequest {
                namespace: "a/b".into(),
                ..base.clone()
            },
            "namespace",
        ),
        (
            PodExecOpenRequest {
                pod: "../x".into(),
                ..base.clone()
            },
            "pod",
        ),
        (
            PodExecOpenRequest {
                container: "a&b".into(),
                ..base.clone()
            },
            "container",
        ),
        (
            PodExecOpenRequest {
                cols: 0,
                ..base.clone()
            },
            "cols",
        ),
        (
            PodExecOpenRequest {
                rows: 9999,
                ..base.clone()
            },
            "rows",
        ),
    ];
    for (req, field) in cases {
        match req.validate() {
            Err(K8xError::IpcValidation(msg)) => assert!(msg.contains(field), "{msg:?} must name `{field}`"),
            other => panic!("`{field}` case must be IpcValidation, got {other:?}"),
        }
    }
}

#[test]
fn event_and_handle_wire_shapes() {
    let out = PodExecEvent::Output {
        seq: 1,
        data: "é".to_owned(),
        bytes: 2,
    };
    assert_eq!(
        serde_json::to_value(&out).ok(),
        Some(json!({ "type": "output", "seq": 1, "data": "é", "bytes": 2 }))
    );
    let exit = PodExecEvent::Exit {
        seq: 2,
        exit: ExecExit::Exited { code: 3 },
    };
    assert_eq!(
        serde_json::to_value(&exit).ok(),
        Some(json!({ "type": "exit", "seq": 2, "exit": { "kind": "exited", "code": 3 } }))
    );
    let handle = PodExecHandle {
        session_id: "x-1".to_owned(),
    };
    assert_eq!(
        serde_json::to_value(&handle).ok(),
        Some(json!({ "sessionId": "x-1" }))
    );
}

// ---------------------------------------------------------------------------
// PodExecManager (fake connector)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn open_connects_once_and_streams_output_with_seq_and_bytes() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let mut remote = conn.push_ok();
    let (id, events) = open_one(&mgr, &conn, "main", "kind").await;
    assert!(id.starts_with(POD_EXEC_SESSION_ID_PREFIX), "{id}");
    assert_eq!(mgr.len(), 1);
    {
        let calls = conn.calls.lock().expect("lock");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, target());
        assert_eq!(calls[0].1, ExecShell::Sh);
        assert_eq!(calls[0].2, ExecSize { cols: 120, rows: 30 });
    }
    let stdout = remote.stdout.as_mut().expect("stdout");
    stdout.write_all(b"/ # ").await.expect("write");
    wait_until("output", || output_text(&events) == "/ # ").await;
    let evs = events.lock().expect("lock").clone();
    assert_eq!(
        evs[0],
        PodExecEvent::Output {
            seq: 1,
            data: "/ # ".to_owned(),
            bytes: 4
        }
    );
}

#[tokio::test]
async fn write_reaches_remote_stdin_and_oversized_write_is_rejected() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let mut remote = conn.push_ok();
    let (id, _events) = open_one(&mgr, &conn, "main", "kind").await;
    mgr.write("main", &id, b"ls -la\r").await.expect("write");
    let mut buf = [0u8; 7];
    tokio::time::timeout(WAIT, remote.stdin.read_exact(&mut buf))
        .await
        .expect("bounded")
        .expect("read stdin");
    assert_eq!(&buf, b"ls -la\r");
    let big = vec![b'a'; TERMINAL_MAX_WRITE_BYTES + 1];
    assert!(matches!(
        mgr.write("main", &id, &big).await,
        Err(K8xError::IpcValidation(_))
    ));
}

#[tokio::test]
async fn resize_is_forwarded_to_the_remote_tty() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let mut remote = conn.push_ok();
    let (id, _events) = open_one(&mgr, &conn, "main", "kind").await;
    mgr.resize("main", &id, PtySize::new(100, 40).expect("size"))
        .await
        .expect("resize");
    let got = tokio::time::timeout(WAIT, remote.resize.recv())
        .await
        .expect("bounded");
    assert_eq!(got, Some(ExecSize { cols: 100, rows: 40 }));
}

#[tokio::test]
async fn output_is_credit_gated_until_ack() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let mut remote = conn.push_ok();
    let (id, events) = open_one(&mgr, &conn, "main", "kind").await;
    let total = 3 * TERMINAL_CREDIT_WINDOW_BYTES as usize;
    let mut stdout = remote.stdout.take().expect("stdout");
    let writer = tokio::spawn(async move {
        let _ = stdout.write_all(&vec![b'a'; total]).await;
        stdout
    });
    wait_until("first window", || output_bytes(&events) > 0).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let cap = u64::from(TERMINAL_CREDIT_WINDOW_BYTES) + TERMINAL_READ_CHUNK as u64;
    let delivered = output_bytes(&events);
    assert!(
        delivered <= cap,
        "{delivered} > window + one chunk ({cap}) without ack"
    );
    let ack = u32::try_from(delivered).expect("fits");
    mgr.ack("main", &id, ack).expect("ack");
    wait_until("more output after ack", || output_bytes(&events) > delivered).await;
    writer.abort();
}

#[tokio::test]
async fn utf8_split_across_reads_is_reassembled() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let mut remote = conn.push_ok();
    let (_id, events) = open_one(&mgr, &conn, "main", "kind").await;
    let text = "héllo — 日本";
    let bytes = text.as_bytes();
    let stdout = remote.stdout.as_mut().expect("stdout");
    stdout.write_all(&bytes[..2]).await.expect("write");
    stdout.flush().await.expect("flush");
    tokio::time::sleep(Duration::from_millis(50)).await;
    stdout.write_all(&bytes[2..]).await.expect("write");
    wait_until("full text", || output_text(&events) == text).await;
    assert!(!output_text(&events).contains('\u{FFFD}'));
}

#[tokio::test]
async fn exit_status_is_the_last_event_and_frees_the_slot() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let mut remote = conn.push_ok();
    let (id, events) = open_one(&mgr, &conn, "main", "kind").await;
    remote
        .stdout
        .as_mut()
        .expect("stdout")
        .write_all(b"bye\r\n")
        .await
        .expect("write");
    remote
        .status
        .take()
        .expect("status")
        .send(Some(exit_status(3)))
        .expect("send");
    drop(remote.stdout.take());
    wait_until("exit", || last_exit(&events).is_some()).await;
    let evs = events.lock().expect("lock").clone();
    assert!(
        matches!(
            evs.last(),
            Some(PodExecEvent::Exit {
                exit: ExecExit::Exited { code: 3 },
                ..
            })
        ),
        "{evs:?}"
    );
    let seqs: Vec<u32> = evs
        .iter()
        .map(|e| match e {
            PodExecEvent::Output { seq, .. } | PodExecEvent::Exit { seq, .. } => *seq,
        })
        .collect();
    assert_eq!(
        seqs,
        (1..=u32::try_from(seqs.len()).expect("fits")).collect::<Vec<_>>()
    );
    wait_until("slot freed", || mgr.is_empty()).await;
    // Closing an exited session of the same window is idempotent.
    mgr.close("main", &id).await.expect("idempotent close");
}

#[tokio::test]
async fn stream_lost_without_status_reports_connection_lost() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let mut remote = conn.push_ok();
    let (_id, events) = open_one(&mgr, &conn, "main", "kind").await;
    drop(remote.status.take());
    drop(remote.stdout.take());
    wait_until("exit", || last_exit(&events).is_some()).await;
    assert_eq!(last_exit(&events), Some(ExecExit::ConnectionLost));
}

#[tokio::test]
async fn close_aborts_and_nothing_is_delivered_afterwards() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let mut remote = conn.push_ok();
    let (id, events) = open_one(&mgr, &conn, "main", "kind").await;
    mgr.close("main", &id).await.expect("close");
    assert!(
        remote.aborted.load(Ordering::SeqCst),
        "close must abort the stream"
    );
    assert!(mgr.is_empty());
    let before = events.lock().expect("lock").len();
    if let Some(stdout) = remote.stdout.as_mut() {
        let _ = stdout.write_all(b"late output").await;
    }
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(events.lock().expect("lock").len(), before, "no event after close");
    mgr.close("main", &id).await.expect("second close is Ok");
    assert!(matches!(
        mgr.close("main", "x-999").await,
        Err(K8xError::IpcValidation(_))
    ));
}

#[tokio::test]
async fn foreign_window_is_treated_like_an_unknown_id() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let _remote = conn.push_ok();
    let (id, _events) = open_one(&mgr, &conn, "main", "kind").await;
    let unknown = mgr.ack("other", "x-999", 1).expect_err("unknown id");
    let foreign = mgr.ack("other", &id, 1).expect_err("foreign window");
    assert_eq!(format!("{unknown}").replace("x-999", &id), format!("{foreign}"));
    assert!(mgr.write("other", &id, b"id\r").await.is_err());
    assert!(mgr.resize("other", &id, size()).await.is_err());
    assert!(mgr.close("other", &id).await.is_err());
    assert_eq!(mgr.len(), 1, "a foreign close must not close the session");
}

#[tokio::test]
async fn caps_are_enforced_before_connecting() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let mut remotes = Vec::new();
    for _ in 0..POD_EXEC_SESSIONS_PER_WINDOW_CAP {
        remotes.push(conn.push_ok());
        let _ = open_one(&mgr, &conn, "w1", "kind").await;
    }
    let (s, _e) = sink();
    let refused = mgr
        .open(&conn, owner("w1", "kind"), target(), ExecShell::Sh, size(), s)
        .await;
    assert!(
        matches!(refused, Err(K8xError::IpcValidation(_))),
        "per-window cap"
    );
    assert_eq!(
        conn.calls(),
        POD_EXEC_SESSIONS_PER_WINDOW_CAP,
        "refused open never connects"
    );
    let mut opened = POD_EXEC_SESSIONS_PER_WINDOW_CAP;
    while opened < POD_EXEC_SESSIONS_CAP {
        let window = 1 + opened / POD_EXEC_SESSIONS_PER_WINDOW_CAP;
        remotes.push(conn.push_ok());
        let _ = open_one(&mgr, &conn, &format!("w{window}"), "kind").await;
        opened += 1;
    }
    assert_eq!(mgr.len(), POD_EXEC_SESSIONS_CAP);
    let calls = conn.calls();
    let (s, _e) = sink();
    let refused = mgr
        .open(&conn, owner("w-new", "kind"), target(), ExecShell::Sh, size(), s)
        .await;
    assert!(matches!(refused, Err(K8xError::IpcValidation(_))), "process cap");
    assert_eq!(conn.calls(), calls);
}

#[tokio::test]
async fn connect_error_is_returned_once_and_frees_the_slot() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    conn.push_err(K8xError::K8s {
        code: K8sErrorCode::Forbidden,
        reason: "Forbidden".to_owned(),
        hint: "needs pods/exec".to_owned(),
    });
    let (s, events) = sink();
    let err = mgr
        .open(&conn, owner("main", "kind"), target(), ExecShell::Sh, size(), s)
        .await
        .expect_err("forbidden");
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
    assert_eq!(conn.calls(), 1, "no retry");
    assert!(mgr.is_empty());
    assert!(events.lock().expect("lock").is_empty());
}

#[tokio::test]
async fn close_window_and_close_cluster_close_only_their_sessions() {
    let mgr = PodExecManager::new();
    let conn = FakeConnector::default();
    let r1 = conn.push_ok();
    let _ = open_one(&mgr, &conn, "w1", "a").await;
    let r2 = conn.push_ok();
    let _ = open_one(&mgr, &conn, "w2", "a").await;
    let r3 = conn.push_ok();
    let _ = open_one(&mgr, &conn, "w2", "b").await;
    assert_eq!(mgr.close_window("w1").await, 1);
    assert!(r1.aborted.load(Ordering::SeqCst));
    assert!(!r2.aborted.load(Ordering::SeqCst));
    assert_eq!(mgr.close_cluster("b").await, 1);
    assert!(r3.aborted.load(Ordering::SeqCst));
    assert!(!r2.aborted.load(Ordering::SeqCst));
    assert_eq!(mgr.len(), 1);
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1) — real KubeExecConnector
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

/// Namespace + 2-container busybox pod (preloaded on the kind node, `IfNotPresent`).
fn exec_fixture(ns: &str) {
    let manifest = format!(
        r#"apiVersion: v1
kind: Namespace
metadata: {{ name: {ns} }}
---
apiVersion: v1
kind: Pod
metadata: {{ name: shell, namespace: {ns} }}
spec:
  terminationGracePeriodSeconds: 0
  containers:
    - {{ name: first, image: "busybox:1.36", imagePullPolicy: IfNotPresent, command: ["sleep", "3600"] }}
    - {{ name: second, image: "busybox:1.36", imagePullPolicy: IfNotPresent, command: ["sleep", "3600"] }}
"#
    );
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{ns}.yaml"));
    std::fs::write(&path, manifest).expect("write manifest");
    let path = path.to_str().expect("utf8 path").to_owned();
    kubectl(&["apply", "-f", &path]);
    kubectl(&[
        "wait",
        "--for=condition=Ready",
        "pod/shell",
        "-n",
        ns,
        "--timeout=120s",
    ]);
}

async fn e2e_connector() -> KubeExecConnector {
    let conn = k8x_kube::client::ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    KubeExecConnector::new(Arc::new(conn))
}

#[tokio::test]
async fn e2e_kind_exec_sh_roundtrip_resize_and_exit_code() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_exec)'\"`)");
        return;
    }
    let ns = "k8x-e2e-exec-sh";
    exec_fixture(ns);
    let conn = e2e_connector().await;
    let mgr = PodExecManager::new();
    let (s, events) = sink();
    let t = ExecTarget::new(ns, "shell", "second").expect("target");
    let id = mgr
        .open(&conn, owner("main", "kind"), t, ExecShell::Sh, size(), s)
        .await
        .expect("open /bin/sh");
    // Computed marker: the tty echo of the input never contains "k8x-42".
    mgr.write("main", &id, b"echo k8x-$((6*7))\n")
        .await
        .expect("write");
    wait_until("marker", || output_text(&events).contains("k8x-42")).await;
    mgr.resize("main", &id, PtySize::new(100, 30).expect("size"))
        .await
        .expect("resize");
    tokio::time::sleep(Duration::from_millis(300)).await;
    mgr.write("main", &id, b"stty size\n").await.expect("write");
    wait_until("stty size", || output_text(&events).contains("30 100")).await;
    mgr.write("main", &id, b"exit 3\n").await.expect("write");
    wait_until("exit", || last_exit(&events).is_some()).await;
    assert_eq!(last_exit(&events), Some(ExecExit::Exited { code: 3 }));
    let _ = kubectl(&["delete", "namespace", ns, "--wait=false"]);
}

#[tokio::test]
async fn e2e_kind_exec_bash_missing_reports_shell_not_found() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_exec)'\"`)");
        return;
    }
    let ns = "k8x-e2e-exec-bash";
    exec_fixture(ns);
    let conn = e2e_connector().await;
    let mgr = PodExecManager::new();
    let (s, events) = sink();
    let t = ExecTarget::new(ns, "shell", "first").expect("target");
    // busybox has no /bin/bash: the upgrade succeeds, then the status frame
    // reports the missing binary (verified with kubectl on kind 1.33, 2026-11-14).
    let _id = mgr
        .open(&conn, owner("main", "kind"), t, ExecShell::Bash, size(), s)
        .await
        .expect("handshake succeeds");
    wait_until("exit", || last_exit(&events).is_some()).await;
    assert_eq!(last_exit(&events), Some(ExecExit::ShellNotFound));
    let _ = kubectl(&["delete", "namespace", ns, "--wait=false"]);
}

// ---------------------------------------------------------------------------
// Security ruling (zone-B review round 1): M1 in-flight cancel, L1 stdin bound
// ---------------------------------------------------------------------------

/// Connector whose `connect` blocks until the test releases it.
struct GatedConnector {
    entered: Arc<AtomicBool>,
    gate: Mutex<Option<oneshot::Receiver<()>>>,
    channels: Mutex<Option<ExecChannels>>,
}

fn gated() -> (GatedConnector, oneshot::Sender<()>, Remote) {
    let (channels, remote) = fake_channels();
    let (tx, rx) = oneshot::channel();
    let connector = GatedConnector {
        entered: Arc::new(AtomicBool::new(false)),
        gate: Mutex::new(Some(rx)),
        channels: Mutex::new(Some(channels)),
    };
    (connector, tx, remote)
}

impl ExecConnector for GatedConnector {
    fn connect(&self, _t: ExecTarget, _s: ExecShell, _z: ExecSize) -> ExecConnectFuture {
        self.entered.store(true, Ordering::SeqCst);
        let gate = self.gate.lock().expect("lock").take();
        let channels = self.channels.lock().expect("lock").take();
        Box::pin(async move {
            if let Some(gate) = gate {
                let _ = gate.await;
            }
            channels.ok_or_else(|| K8xError::IpcValidation("fake: connect reused".to_owned()))
        })
    }
}

type OpenTask = tokio::task::JoinHandle<Result<String, K8xError>>;

/// Start an `open` that parks inside `connect`; returns once it is parked.
async fn open_pending(
    mgr: &Arc<PodExecManager>,
    conn: &Arc<GatedConnector>,
    window: &str,
    cluster: &str,
) -> (OpenTask, Events) {
    let (s, events) = sink();
    let (m, c, o) = (Arc::clone(mgr), Arc::clone(conn), owner(window, cluster));
    let task = tokio::spawn(async move { m.open(c.as_ref(), o, target(), ExecShell::Sh, size(), s).await });
    let entered = Arc::clone(&conn.entered);
    wait_until("connect entered", move || entered.load(Ordering::SeqCst)).await;
    (task, events)
}

#[tokio::test]
async fn close_window_cancels_a_pending_open() {
    let mgr = Arc::new(PodExecManager::new());
    let (conn, release, remote) = gated();
    let conn = Arc::new(conn);
    let (task, events) = open_pending(&mgr, &conn, "main", "kind").await;
    assert_eq!(mgr.close_window("main").await, 0, "nothing live yet");
    release.send(()).expect("release");
    let res = task.await.expect("join");
    assert!(
        matches!(res, Err(K8xError::IpcValidation(_))),
        "open must fail after cancel"
    );
    wait_until("abort ran", || remote.aborted.load(Ordering::SeqCst)).await;
    assert_eq!(mgr.len(), 0);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(events.lock().expect("lock").is_empty(), "no event after cancel");
}

#[tokio::test]
async fn close_cluster_cancels_a_pending_open() {
    let mgr = Arc::new(PodExecManager::new());
    let (conn, release, remote) = gated();
    let conn = Arc::new(conn);
    let (task, events) = open_pending(&mgr, &conn, "main", "kind").await;
    assert_eq!(mgr.close_cluster("kind").await, 0, "nothing live yet");
    release.send(()).expect("release");
    let res = task.await.expect("join");
    assert!(
        matches!(res, Err(K8xError::IpcValidation(_))),
        "open must fail after cancel"
    );
    wait_until("abort ran", || remote.aborted.load(Ordering::SeqCst)).await;
    assert_eq!(mgr.len(), 0);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(events.lock().expect("lock").is_empty(), "no event after cancel");
}

#[tokio::test]
async fn non_matching_close_does_not_cancel_a_pending_open() {
    let mgr = Arc::new(PodExecManager::new());
    let (conn, release, remote) = gated();
    let conn = Arc::new(conn);
    let (task, _events) = open_pending(&mgr, &conn, "main", "kind").await;
    assert_eq!(mgr.close_window("other").await, 0);
    assert_eq!(mgr.close_cluster("other-cluster").await, 0);
    release.send(()).expect("release");
    let id = task.await.expect("join").expect("open still succeeds");
    assert!(id.starts_with(POD_EXEC_SESSION_ID_PREFIX));
    assert_eq!(mgr.len(), 1);
    assert!(!remote.aborted.load(Ordering::SeqCst));
}

/// L1: a write queued behind a stalled write is bounded by
/// `POD_EXEC_WRITE_TIMEOUT` in total (lock wait included), not 2x.
#[tokio::test]
async fn write_queued_behind_a_stalled_write_is_bounded() {
    let mgr = Arc::new(PodExecManager::new());
    let conn = FakeConnector::default();
    let _remote = conn.push_ok();
    let (id, _events) = open_one(&mgr, &conn, "main", "kind").await;
    // Fill the 256 KiB stdin pipe (remote never reads) so the next write stalls.
    let chunk = vec![b'x'; TERMINAL_MAX_WRITE_BYTES];
    for _ in 0..(256 * 1024 / TERMINAL_MAX_WRITE_BYTES) {
        mgr.write("main", &id, &chunk).await.expect("fill");
    }
    let (m1, id1) = (Arc::clone(&mgr), id.clone());
    let first = tokio::spawn(async move { m1.write("main", &id1, b"a").await });
    tokio::time::sleep(Duration::from_millis(200)).await; // first holds the lock
    let started = Instant::now();
    let second = mgr.write("main", &id, b"b").await;
    let waited = started.elapsed();
    assert!(second.is_err(), "queued write must fail");
    assert!(
        waited < Duration::from_millis(5_800),
        "queued write took {waited:?} (> POD_EXEC_WRITE_TIMEOUT + margin)"
    );
    assert!(first.await.expect("join").is_err());
}
