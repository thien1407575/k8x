//! CS-33 slice 33-2a network tests — `MultiDocSession::{dry_run, apply}`
//! against a loopback fake API server (design §3; design-review A8).
//! Implementer-written; the pure pieces are pinned by `multidoc_batch.rs`.
//!
//! Covers: dry-run all / apply per document, partial failure (apply continues),
//! Secret refused with zero requests, deferred namespace, NO confirm id unless
//! every document is Ready/Deferred (A8), ticket single use, caps, and that no
//! document marker surfaces in any output surface.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use k8x_core::K8xError;
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ApiResourceInfo, ClusterDiscovery};
use k8x_kube::manifest::ManifestOwner;
use k8x_kube::multidoc::{
    BatchApply, BatchDryRun, DocApplyOutcome, DocDryRun, DocFailReason, DocInvalidReason, MAX_DOCS,
    MultiDocApplyRequest, MultiDocDryRunRequest, MultiDocSession,
};
use serde_json::{Value, json};

const MARKER: &str = "CS33-DOC-MARKER";
const BOUND: Duration = Duration::from_secs(30);
const TIMEOUT: Duration = Duration::from_secs(8);
const CM_A: &str = "/api/v1/namespaces/shop/configmaps/a";
const CM_B: &str = "/api/v1/namespaces/shop/configmaps/b";
const NS_TEAM: &str = "/api/v1/namespaces/team-a";

// ---------------------------------------------------------------------------
// Fake API server: routes by (method, path, dry-run?) → reply; request log.
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct Route {
    method: &'static str,
    path: &'static str,
    /// `Some(true)` = only `dryRun=All` requests, `Some(false)` = only real
    /// ones, `None` = any.
    dry: Option<bool>,
    status: &'static str,
    body: String,
}

fn route(
    method: &'static str,
    path: &'static str,
    dry: Option<bool>,
    status: &'static str,
    body: Value,
) -> Route {
    Route {
        method,
        path,
        dry,
        status,
        body: body.to_string(),
    }
}

struct Fake {
    port: u16,
    requests: Arc<Mutex<Vec<String>>>,
}

fn fake_api(routes: Vec<Route>) -> Fake {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&requests);
    let routes = Arc::new(routes);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let log = Arc::clone(&log);
            let routes = Arc::clone(&routes);
            std::thread::spawn(move || serve(stream, &log, &routes));
        }
    });
    Fake { port, requests }
}

fn serve(mut stream: TcpStream, log: &Mutex<Vec<String>>, routes: &[Route]) {
    let mut data = Vec::new();
    let mut buf = [0u8; 4096];
    let (head_end, content_len) = loop {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => return,
            Ok(n) => data.extend_from_slice(&buf[..n]),
        }
        if let Some(pos) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&data[..pos]).to_ascii_lowercase();
            let len = head
                .lines()
                .find_map(|l| {
                    l.strip_prefix("content-length:")
                        .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                })
                .unwrap_or(0);
            break (pos + 4, len);
        }
        if data.len() > 256 * 1024 {
            return;
        }
    };
    while data.len() < head_end + content_len {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => data.extend_from_slice(&buf[..n]),
        }
    }
    let text = String::from_utf8_lossy(&data[..head_end]).into_owned();
    let first = text.lines().next().unwrap_or_default().to_owned();
    let mut parts = first.split(' ');
    let method = parts.next().unwrap_or_default().to_owned();
    let target = parts.next().unwrap_or_default().to_owned();
    log.lock().expect("lock").push(format!("{method} {target}"));
    let path = target.split('?').next().unwrap_or_default();
    let is_dry = target.contains("dryRun=All");
    let found = routes
        .iter()
        .find(|r| r.method == method && r.path == path && r.dry.is_none_or(|d| d == is_dry));
    let (status, body) = match found {
        Some(r) => (r.status, r.body.clone()),
        None => ("404 Not Found", status_body(404).to_string()),
    };
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

fn status_body(code: u16) -> Value {
    json!({ "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
        "message": format!("{MARKER} server text"), "code": code })
}

fn conflict_body() -> Value {
    json!({ "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure", "reason": "Conflict",
        "message": format!("{MARKER} server text"), "code": 409,
        "details": { "causes": [ { "reason": "FieldManagerConflict", "field": ".data.k",
            "message": "conflict with \"helm\": .data.k" } ] } })
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let mut config = kube::Config::new(uri);
    config.default_retry = false;
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "multidoc-test")
}

fn requests_of(fake: &Fake) -> Vec<String> {
    fake.requests.lock().expect("lock").clone()
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

fn res(group: &str, version: &str, resource: &str, kind: &str, namespaced: bool) -> ApiResourceInfo {
    ApiResourceInfo {
        group: group.to_owned(),
        version: version.to_owned(),
        resource: resource.to_owned(),
        kind: kind.to_owned(),
        singular: String::new(),
        namespaced,
        verbs: ["get", "list", "create", "patch", "delete"]
            .iter()
            .map(|v| (*v).to_owned())
            .collect(),
        short_names: Vec::new(),
        categories: Vec::new(),
        preferred: true,
    }
}

fn discovery() -> ClusterDiscovery {
    ClusterDiscovery {
        resources: vec![
            res("", "v1", "configmaps", "ConfigMap", true),
            res("", "v1", "namespaces", "Namespace", false),
            res("", "v1", "secrets", "Secret", true),
        ],
        stale_group_versions: Vec::new(),
        skipped: 0,
        truncated: false,
        fetched_at: "2026-11-21T00:00:00Z".to_owned(),
    }
}

fn cm_doc(name: &str, ns: Option<&str>, value: &str) -> String {
    let ns = ns.map(|n| format!("\n  namespace: {n}")).unwrap_or_default();
    format!("apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: {name}{ns}\ndata:\n  k: {value}\n")
}

fn object(name: &str, ns: &str, value: &str) -> Value {
    json!({ "apiVersion": "v1", "kind": "ConfigMap",
        "metadata": { "name": name, "namespace": ns, "uid": "u", "resourceVersion": "1" },
        "data": { "k": value } })
}

fn owner() -> ManifestOwner {
    ManifestOwner {
        window_label: "w1".to_owned(),
        cluster_id: "c1".to_owned(),
    }
}

fn dry_request(text: &str, force: bool) -> MultiDocDryRunRequest {
    MultiDocDryRunRequest {
        cluster_id: "c1".to_owned(),
        text: text.to_owned(),
        default_namespace: "shop".to_owned(),
        force,
    }
}

async fn dry(session: &MultiDocSession, port: u16, text: &str, force: bool) -> Result<BatchDryRun, K8xError> {
    tokio::time::timeout(
        BOUND,
        session.dry_run(
            &conn_for(port),
            1,
            &discovery(),
            owner(),
            &dry_request(text, force),
            TIMEOUT,
        ),
    )
    .await
    .expect("bounded")
}

async fn apply(session: &MultiDocSession, port: u16, confirm: &str) -> Result<BatchApply, K8xError> {
    let request = MultiDocApplyRequest {
        cluster_id: "c1".to_owned(),
        confirm_id: confirm.to_owned(),
    };
    tokio::time::timeout(
        BOUND,
        session.apply(&conn_for(port), 1, &discovery(), "w1", &request, TIMEOUT),
    )
    .await
    .expect("bounded")
}

fn assert_no_marker(label: &str, text: &str) {
    assert!(!text.contains(MARKER), "{label}: marker leaked: {text}");
}

/// a exists (value changes), b does not exist (created).
fn two_docs_routes() -> Vec<Route> {
    vec![
        route("GET", CM_A, None, "200 OK", object("a", "shop", "old")),
        route("PATCH", CM_A, None, "200 OK", object("a", "shop", "new")),
        // GET b → default 404 (create)
        route("PATCH", CM_B, None, "200 OK", object("b", "shop", "new")),
    ]
}

fn two_docs_text() -> String {
    format!("{}---\n{}", cm_doc("a", None, "new"), cm_doc("b", None, "new"))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[tokio::test]
async fn dry_run_all_ready_issues_one_confirm_id_and_sends_dry_run_patches() {
    let fake = fake_api(two_docs_routes());
    let session = MultiDocSession::new();
    let out = dry(&session, fake.port, &two_docs_text(), false)
        .await
        .expect("dry-run");
    assert!(out.can_apply);
    let id = out
        .confirm_id
        .clone()
        .expect("confirm id when every document is ready");
    assert!(id.starts_with("b-"), "{id}");
    assert_eq!(out.documents.len(), 2);
    assert_eq!(
        out.documents[0].outcome,
        DocDryRun::Ready {
            changed: true,
            created: false
        }
    );
    assert_eq!(
        out.documents[1].outcome,
        DocDryRun::Ready {
            changed: true,
            created: true
        }
    );
    assert_eq!(out.documents[0].name.as_deref(), Some("a"));
    assert_eq!(
        session.tickets().len(),
        1,
        "ONE batch ticket, not one per document"
    );
    let log = requests_of(&fake);
    assert_eq!(log.len(), 4, "one GET + one dry-run PATCH per document: {log:?}");
    assert!(
        log.iter()
            .filter(|r| r.starts_with("PATCH "))
            .all(|r| r.contains("dryRun=All")),
        "{log:?}"
    );
}

#[tokio::test]
async fn an_unchanged_document_is_ready_but_not_changed() {
    let fake = fake_api(vec![
        route("GET", CM_A, None, "200 OK", object("a", "shop", "same")),
        route("PATCH", CM_A, None, "200 OK", object("a", "shop", "same")),
    ]);
    let out = dry(
        &MultiDocSession::new(),
        fake.port,
        &cm_doc("a", None, "same"),
        false,
    )
    .await
    .expect("dry-run");
    assert_eq!(
        out.documents[0].outcome,
        DocDryRun::Ready {
            changed: false,
            created: false
        }
    );
}

#[tokio::test]
async fn apply_consumes_the_ticket_and_applies_each_document_in_order() {
    let fake = fake_api(two_docs_routes());
    let session = MultiDocSession::new();
    let out = dry(&session, fake.port, &two_docs_text(), false)
        .await
        .expect("dry-run");
    let id = out.confirm_id.expect("confirm id");
    let done = apply(&session, fake.port, &id).await.expect("apply");
    assert_eq!((done.applied, done.failed), (2, 0));
    assert!(
        done.documents
            .iter()
            .all(|d| d.outcome == DocApplyOutcome::Applied)
    );
    assert!(session.tickets().is_empty(), "the ticket is consumed");
    let real: Vec<String> = requests_of(&fake)
        .into_iter()
        .filter(|r| r.starts_with("PATCH ") && !r.contains("dryRun=All"))
        .collect();
    assert_eq!(real.len(), 2, "{real:?}");
    assert!(
        real[0].contains("/configmaps/a") && real[1].contains("/configmaps/b"),
        "order: {real:?}"
    );
    // single use
    let again = apply(&session, fake.port, &id)
        .await
        .expect_err("second apply refused");
    assert!(matches!(again, K8xError::IpcValidation(_)));
    assert!(!format!("{again:?}").contains(&id), "never echoes the id");
}

#[tokio::test]
async fn apply_continues_past_a_failing_document_and_reports_per_document() {
    // dry-run passes for both; the REAL patch of `a` answers 500.
    let fake = fake_api(vec![
        route("GET", CM_A, None, "200 OK", object("a", "shop", "old")),
        route("PATCH", CM_A, Some(true), "200 OK", object("a", "shop", "new")),
        route(
            "PATCH",
            CM_A,
            Some(false),
            "500 Internal Server Error",
            status_body(500),
        ),
        route("GET", CM_B, None, "200 OK", object("b", "shop", "old")),
        route("PATCH", CM_B, None, "200 OK", object("b", "shop", "new")),
    ]);
    let session = MultiDocSession::new();
    let out = dry(&session, fake.port, &two_docs_text(), false)
        .await
        .expect("dry-run");
    let done = apply(&session, fake.port, &out.confirm_id.expect("id"))
        .await
        .expect("apply");
    assert_eq!((done.applied, done.failed), (1, 1));
    assert_eq!(
        done.documents[0].outcome,
        DocApplyOutcome::Failed {
            reason: DocFailReason::Server
        }
    );
    assert_eq!(done.documents[1].outcome, DocApplyOutcome::Applied);
    assert_no_marker("apply", &format!("{done:?}"));
    assert_no_marker("apply json", &serde_json::to_string(&done).expect("ser"));
}

#[tokio::test]
async fn a_conflict_withholds_the_confirm_id_a8() {
    let fake = fake_api(vec![
        route("GET", CM_A, None, "200 OK", object("a", "shop", "old")),
        route("PATCH", CM_A, None, "409 Conflict", conflict_body()),
        route("PATCH", CM_B, None, "200 OK", object("b", "shop", "new")),
    ]);
    let session = MultiDocSession::new();
    let out = dry(&session, fake.port, &two_docs_text(), false)
        .await
        .expect("dry-run");
    assert!(!out.can_apply);
    assert!(
        out.confirm_id.is_none(),
        "no confirm id unless every document is ready/deferred"
    );
    assert_eq!(out.documents[0].outcome, DocDryRun::Conflict { conflicts: 1 });
    assert!(matches!(out.documents[1].outcome, DocDryRun::Ready { .. }));
    assert!(session.tickets().is_empty(), "no ticket stored");
    assert_no_marker("dry-run", &format!("{out:?}"));
    assert_no_marker("dry-run json", &serde_json::to_string(&out).expect("ser"));
}

#[tokio::test]
async fn a_secret_is_refused_with_zero_requests_and_no_confirm_id() {
    let fake = fake_api(Vec::new());
    let secret = format!("apiVersion: v1\nkind: Secret\nmetadata:\n  name: s\ndata:\n  k: {MARKER}\n");
    let out = dry(&MultiDocSession::new(), fake.port, &secret, false)
        .await
        .expect("dry-run");
    assert_eq!(
        out.documents[0].outcome,
        DocDryRun::Refused {
            reason: DocInvalidReason::Secret
        }
    );
    assert!(out.confirm_id.is_none());
    assert!(requests_of(&fake).is_empty(), "a refused document sends nothing");
    assert_no_marker("dry-run", &format!("{out:?}"));
    assert_no_marker("dry-run json", &serde_json::to_string(&out).expect("ser"));
}

#[tokio::test]
async fn an_invalid_unknown_or_duplicate_document_withholds_the_confirm_id() {
    let fake = fake_api(two_docs_routes());
    let unknown = "apiVersion: example.com/v1\nkind: Widget\nmetadata:\n  name: w\n";
    let text = format!(
        "{}---\n{unknown}---\n{}",
        cm_doc("a", None, "new"),
        cm_doc("a", None, "new")
    );
    let session = MultiDocSession::new();
    let out = dry(&session, fake.port, &text, false).await.expect("dry-run");
    assert!(!out.can_apply && out.confirm_id.is_none());
    assert_eq!(
        out.documents[1].outcome,
        DocDryRun::Invalid {
            reason: DocInvalidReason::UnknownKind
        }
    );
    assert_eq!(
        out.documents[2].outcome,
        DocDryRun::Invalid {
            reason: DocInvalidReason::Duplicate
        }
    );
    assert!(session.tickets().is_empty());
}

#[tokio::test]
async fn a_namespace_created_earlier_defers_the_document_without_a_request() {
    let ns_doc = "apiVersion: v1\nkind: Namespace\nmetadata:\n  name: team-a\n";
    let text = format!("{ns_doc}---\n{}", cm_doc("t", Some("team-a"), "new"));
    let fake = fake_api(vec![route(
        "PATCH",
        NS_TEAM,
        None,
        "200 OK",
        json!({ "apiVersion": "v1", "kind": "Namespace", "metadata": { "name": "team-a" } }),
    )]);
    let session = MultiDocSession::new();
    let out = dry(&session, fake.port, &text, false).await.expect("dry-run");
    assert!(matches!(
        out.documents[0].outcome,
        DocDryRun::Ready { created: true, .. }
    ));
    assert_eq!(out.documents[1].outcome, DocDryRun::Deferred);
    assert!(
        out.can_apply && out.confirm_id.is_some(),
        "Ready + Deferred may apply"
    );
    assert!(
        !requests_of(&fake).iter().any(|r| r.contains("/configmaps/t")),
        "the deferred document sends no request: {:?}",
        requests_of(&fake)
    );
}

#[tokio::test]
async fn a_forbidden_document_is_invalid_not_a_whole_call_failure() {
    let fake = fake_api(vec![route("GET", CM_A, None, "403 Forbidden", status_body(403))]);
    let out = dry(
        &MultiDocSession::new(),
        fake.port,
        &cm_doc("a", None, "new"),
        false,
    )
    .await
    .expect("dry-run");
    assert_eq!(
        out.documents[0].outcome,
        DocDryRun::Invalid {
            reason: DocInvalidReason::VerbNotAllowed
        }
    );
    assert!(out.confirm_id.is_none());
}

#[tokio::test]
async fn caps_and_empty_text_are_validation_errors_with_zero_requests() {
    let fake = fake_api(Vec::new());
    let session = MultiDocSession::new();
    let many: String = (0..=MAX_DOCS)
        .map(|i| format!("---\n{}", cm_doc(&format!("c{i}"), None, "v")))
        .collect();
    let e = dry(&session, fake.port, &many, false)
        .await
        .expect_err("too many");
    assert!(
        matches!(&e, K8xError::IpcValidation(m) if m.contains("documents")),
        "{e:?}"
    );
    let e = dry(&session, fake.port, "# only a comment\n", false)
        .await
        .expect_err("empty");
    assert!(matches!(e, K8xError::IpcValidation(_)));
    assert!(requests_of(&fake).is_empty());
}

#[tokio::test]
async fn a_foreign_connection_cannot_take_the_ticket() {
    let fake = fake_api(two_docs_routes());
    let session = MultiDocSession::new();
    let out = dry(&session, fake.port, &two_docs_text(), false)
        .await
        .expect("dry-run");
    let id = out.confirm_id.expect("id");
    let request = MultiDocApplyRequest {
        cluster_id: "c1".to_owned(),
        confirm_id: id.clone(),
    };
    let err = session
        .apply(&conn_for(fake.port), 2, &discovery(), "w1", &request, TIMEOUT)
        .await
        .expect_err("another connection");
    assert!(matches!(err, K8xError::IpcValidation(_)));
    assert_eq!(
        session.tickets().len(),
        1,
        "a foreign attempt does not burn the ticket"
    );
    assert!(apply(&session, fake.port, &id).await.is_ok());
}

#[test]
fn request_validation_rejects_bad_ids_and_namespaces_and_debug_omits_the_text() {
    let mut r = dry_request("a: b", false);
    r.default_namespace = "Bad NS".to_owned();
    assert!(r.validate().is_err());
    r = dry_request("a: b", false);
    r.cluster_id = "  ".to_owned();
    assert!(r.validate().is_err());
    assert!(!format!("{:?}", dry_request(MARKER, false)).contains(MARKER));
    let bad = MultiDocApplyRequest {
        cluster_id: "c1".to_owned(),
        confirm_id: String::new(),
    };
    assert!(bad.validate().is_err());
}
