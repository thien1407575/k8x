//! CS-22-3 acceptance tests — node drain: classification, dry-run preview,
//! frozen pod set, PDB-respecting Eviction API, cancel, tickets
//! (openspec/changes/cs-22-workload-ops/design.md §3.4, stubs in
//! `crates/k8x-kube/src/drain.rs`). Planner-owned — READ-ONLY for
//! implementers.
//!
//! No cluster needed except `e2e_kind_drain_*` (`K8X_E2E=1`, `just it`). The
//! kind node is NEVER drained by a test.

mod support;

use std::sync::Arc;
use std::time::{Duration, Instant};

use k8x_core::K8xError;
use k8x_kube::client::ClusterConnection;
use k8x_kube::drain::{
    DRAIN_DEFAULT_TIMEOUT_SECS, DRAIN_ID_PREFIX, DRAIN_MAX_TIMEOUT_SECS, DRAIN_PREPARE_TIMEOUT,
    DRAIN_REQUEST_TIMEOUT, DRAIN_RETRY_INITIAL, DRAIN_RETRY_MAX, DRAIN_TICKET_TTL, DRAINS_CAP,
    DRAINS_PER_WINDOW_CAP, DrainEvent, DrainExecuteRequest, DrainLimits, DrainOptions, DrainPlan,
    DrainPrepareRequest, DrainSession, DrainState, DrainSummary, MAX_DRAIN_ID_LEN, MAX_DRAIN_LIST_BYTES,
    MAX_DRAIN_PODS, MIRROR_POD_ANNOTATION, PdbPreview, PodDisposition, PodFacts, PodOutcome, PodResult,
    classify_pod,
};
use k8x_kube::manifest::ManifestOwner;
use serde_json::{Value, json};
use support::{Fake, Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS22";
const T: Duration = Duration::from_secs(5);
const NODE_UID: &str = "0b5e0e1c-0000-4000-8000-0000000000f1";
const WEB0_EVICT: &str = "/api/v1/namespaces/shop/pods/web-0/eviction";
const WEB1_EVICT: &str = "/api/v1/namespaces/shop/pods/web-1/eviction";

// ---------------------------------------------------------------------------
// Fixtures / helpers
// ---------------------------------------------------------------------------

fn arc_conn(port: u16) -> Arc<ClusterConnection> {
    Arc::new(conn_for(port))
}

fn owner(window: &str) -> ManifestOwner {
    ManifestOwner {
        window_label: window.to_owned(),
        cluster_id: "kind".to_owned(),
    }
}

fn request(options: DrainOptions) -> DrainPrepareRequest {
    DrainPrepareRequest {
        cluster_id: "kind".to_owned(),
        node: "n1".to_owned(),
        options,
    }
}

fn exec_req(id: &str) -> DrainExecuteRequest {
    DrainExecuteRequest {
        cluster_id: "kind".to_owned(),
        drain_id: id.to_owned(),
    }
}

fn fast() -> DrainLimits {
    DrainLimits {
        retry_initial: Duration::from_millis(5),
        retry_max: Duration::from_millis(20),
        timeout_cap: Duration::from_millis(400),
        ..DrainLimits::default()
    }
}

fn pod(ns: &str, name: &str, controller: Option<&str>, tweak: impl FnOnce(&mut Value)) -> Value {
    let mut p = json!({
        "metadata": { "name": name, "namespace": ns, "uid": format!("u-{name}"),
                      "annotations": { "note": MARKER } },
        "spec": { "nodeName": "n1", "volumes": [ { "name": "cfg", "configMap": { "name": "x" } } ] },
        "status": { "phase": "Running" }
    });
    if let Some(kind) = controller {
        p["metadata"]["ownerReferences"] = json!([ { "apiVersion": "apps/v1", "kind": kind, "name": "owner", "uid": "o-1", "controller": true } ]);
    }
    tweak(&mut p);
    p
}

/// Listing order: web-0, ds-x, static, old-0, web-1.
/// Evictable: web-0, web-1. Skipped: DaemonSet, mirror, terminating.
fn standard_pods() -> Vec<Value> {
    vec![
        pod("shop", "web-0", Some("ReplicaSet"), |_| {}),
        pod("kube-system", "ds-x", Some("DaemonSet"), |_| {}),
        pod("kube-system", "static", None, |p| {
            p["metadata"]["annotations"][MIRROR_POD_ANNOTATION] = json!("abc");
        }),
        pod("shop", "old-0", Some("ReplicaSet"), |p| {
            p["metadata"]["deletionTimestamp"] = json!("2026-11-16T10:00:00Z");
        }),
        pod("shop", "web-1", Some("ReplicaSet"), |_| {}),
    ]
}

/// Adds an `emptyDir` pod (managed) and a bare pod (unmanaged).
fn blocked_pods() -> Vec<Value> {
    let mut pods = standard_pods();
    pods.push(pod("shop", "cache-0", Some("StatefulSet"), |p| {
        p["spec"]["volumes"] = json!([ { "name": "scratch", "emptyDir": {} } ]);
    }));
    pods.push(pod("shop", "bare", None, |_| {}));
    pods
}

fn pod_list(items: Vec<Value>) -> Reply {
    json_reply(
        "200 OK",
        &json!({ "apiVersion": "v1", "kind": "PodList", "metadata": {}, "items": items }),
    )
}

fn node_object(unschedulable: bool) -> Value {
    json!({ "apiVersion": "v1", "kind": "Node",
            "metadata": { "name": "n1", "uid": NODE_UID }, "spec": { "unschedulable": unschedulable } })
}

fn created() -> Reply {
    json_reply(
        "201 Created",
        &json!({ "kind": "Status", "apiVersion": "v1", "status": "Success", "code": 201 }),
    )
}

/// Base routes: node GET/PATCH, pod LIST, every eviction (dry-run and real)
/// accepted. `extra` routes take precedence (listed first). Convention for `seq` routes: the FIRST entry
/// answers prepare's dry-run of that pod/node, the rest answer the real execute calls.
/// Several routes with the same key answer successive requests in order, the last repeats
/// (`support::serve`).
fn seq(key: &'static str, replies: Vec<Reply>) -> Vec<(&'static str, Reply)> {
    replies.into_iter().map(|r| (key, r)).collect()
}

fn drain_fake(pods: Vec<Value>, extra: Vec<(&'static str, Reply)>) -> Fake {
    // IA-22-3-a: a default only fills keys the test did not script, so a
    // scripted reply (or sequence) is what BOTH the dry-run and the real
    // eviction see — the last scripted reply repeats (support::fake_api).
    let defaults = [
        ("GET /api/v1/nodes/n1", json_reply("200 OK", &node_object(false))),
        ("PATCH /api/v1/nodes/n1", json_reply("200 OK", &node_object(true))),
        ("GET /api/v1/pods", pod_list(pods)),
        ("POST /api/v1/namespaces/shop/pods/web-0/eviction", created()),
        ("POST /api/v1/namespaces/shop/pods/web-1/eviction", created()),
        ("POST /api/v1/namespaces/shop/pods/cache-0/eviction", created()),
        ("POST /api/v1/namespaces/shop/pods/bare/eviction", created()),
    ];
    let mut routes = extra;
    for (key, reply) in defaults {
        if !routes.iter().any(|(k, _)| *k == key) {
            routes.push((key, reply));
        }
    }
    fake_api(routes)
}

fn body_json(seen: &support::Seen) -> Value {
    serde_json::from_str(&seen.body).expect("request body is JSON")
}

fn is_eviction(s: &support::Seen) -> bool {
    s.method == "POST" && s.path().ends_with("/eviction")
}

async fn prepared(session: &DrainSession, conn: &Arc<ClusterConnection>, options: DrainOptions) -> DrainPlan {
    session
        .prepare(conn, owner("w1"), &request(options), T)
        .await
        .expect("prepare must succeed")
}

struct Run {
    summary: Result<DrainSummary, K8xError>,
    events: Vec<DrainEvent>,
}

async fn run(session: &DrainSession, conn: &Arc<ClusterConnection>, id: &str) -> Run {
    let mut events = Vec::new();
    let summary = session
        .execute(conn, "w1", &exec_req(id), &mut |e| events.push(e))
        .await;
    Run { summary, events }
}

fn results(summary: &DrainSummary) -> Vec<(String, PodOutcome)> {
    summary
        .results
        .iter()
        .map(|r| (r.name.clone(), r.outcome))
        .collect()
}

fn facts(f: impl FnOnce(&mut PodFacts)) -> PodFacts {
    let mut p = PodFacts {
        namespace: "shop".into(),
        name: "p".into(),
        uid: "u".into(),
        phase: Some("Running".into()),
        terminating: false,
        mirror: false,
        controller_kind: Some("ReplicaSet".into()),
        has_emptydir: false,
    };
    f(&mut p);
    p
}

// ---------------------------------------------------------------------------
// Frozen surface + pure classification + validation
// ---------------------------------------------------------------------------

#[test]
fn frozen_constants_and_wire_shapes() {
    assert_eq!(DRAIN_ID_PREFIX, "d-");
    assert_eq!(MAX_DRAIN_ID_LEN, 64);
    assert_eq!(DRAIN_TICKET_TTL, Duration::from_secs(300));
    assert_eq!((DRAINS_PER_WINDOW_CAP, DRAINS_CAP), (2, 8));
    assert_eq!(MAX_DRAIN_PODS, 200);
    assert_eq!(MAX_DRAIN_LIST_BYTES, 16 * 1024 * 1024);
    assert_eq!(DRAIN_PREPARE_TIMEOUT, Duration::from_secs(30));
    assert_eq!(DRAIN_REQUEST_TIMEOUT, Duration::from_secs(15));
    assert_eq!((DRAIN_DEFAULT_TIMEOUT_SECS, DRAIN_MAX_TIMEOUT_SECS), (300, 1800));
    assert_eq!(DRAIN_RETRY_INITIAL, Duration::from_secs(1));
    assert_eq!(DRAIN_RETRY_MAX, Duration::from_secs(16));
    assert_eq!(MIRROR_POD_ANNOTATION, "kubernetes.io/config.mirror");
    let d = DrainLimits::default();
    assert_eq!(
        (d.drains_per_window, d.drains_total, d.ticket_ttl),
        (2, 8, Duration::from_secs(300))
    );

    // Both risk options default OFF.
    assert_eq!(
        DrainOptions::default(),
        DrainOptions {
            delete_emptydir_data: false,
            force: false,
            timeout_secs: None
        }
    );
    let req: DrainPrepareRequest = serde_json::from_value(json!({"clusterId": "k", "node": "n1"})).unwrap();
    assert_eq!(req.options, DrainOptions::default());
    // No context / cluster / kubeconfig smuggling (DECISIONS #34).
    for extra in ["context", "kubeconfig", "cluster", "namespace"] {
        let bad = json!({"clusterId": "k", "node": "n1", extra: "prod"});
        assert!(
            serde_json::from_value::<DrainPrepareRequest>(bad).is_err(),
            "{extra}"
        );
    }
    assert!(serde_json::from_value::<DrainOptions>(json!({"ignoreDaemonSets": false})).is_err());
    assert!(
        serde_json::from_value::<DrainExecuteRequest>(
            json!({"clusterId": "k", "drainId": "d-1", "force": true})
        )
        .is_err(),
        "execute carries no target/options: the ticket holds what was reviewed"
    );

    assert_eq!(
        serde_json::to_value(PodDisposition::SkipDaemonSet).unwrap(),
        json!("skipDaemonSet")
    );
    assert_eq!(
        serde_json::to_value(PodDisposition::BlockedEmptyDir).unwrap(),
        json!("blockedEmptyDir")
    );
    assert_eq!(
        serde_json::to_value(PdbPreview::NotChecked).unwrap(),
        json!("notChecked")
    );
    assert_eq!(
        serde_json::to_value(PodOutcome::NotAttempted).unwrap(),
        json!("notAttempted")
    );
    assert_eq!(
        serde_json::to_value(DrainState::TimedOut).unwrap(),
        json!("timedOut")
    );
    let result = PodResult {
        namespace: "shop".into(),
        name: "web-0".into(),
        outcome: PodOutcome::Evicted,
        attempts: 2,
    };
    assert_eq!(
        serde_json::to_value(&result).unwrap(),
        json!({"namespace": "shop", "name": "web-0", "outcome": "evicted", "attempts": 2})
    );
    assert_eq!(
        serde_json::to_value(DrainEvent::Started { total: 2 }).unwrap(),
        json!({"kind": "started", "total": 2})
    );
    assert_eq!(
        serde_json::to_value(DrainEvent::Cordoned).unwrap(),
        json!({"kind": "cordoned"})
    );
    assert_eq!(
        serde_json::to_value(DrainEvent::PodRetrying {
            namespace: "shop".into(),
            name: "web-0".into(),
            attempt: 1
        })
        .unwrap(),
        json!({"kind": "podRetrying", "namespace": "shop", "name": "web-0", "attempt": 1})
    );
    assert_eq!(
        serde_json::to_value(DrainEvent::PodDone {
            result: result.clone()
        })
        .unwrap(),
        json!({"kind": "podDone", "result": {"namespace": "shop", "name": "web-0", "outcome": "evicted", "attempts": 2}})
    );
    let summary = DrainSummary {
        state: DrainState::Completed,
        cordoned: true,
        results: vec![result],
    };
    assert_eq!(
        serde_json::to_value(DrainEvent::Finished { summary }).unwrap()["summary"]["state"],
        json!("completed")
    );
}

#[test]
fn classify_pod_priority_table() {
    let none = DrainOptions::default();
    let force = DrainOptions {
        force: true,
        ..DrainOptions::default()
    };
    let empty = DrainOptions {
        delete_emptydir_data: true,
        ..DrainOptions::default()
    };
    let both = DrainOptions {
        force: true,
        delete_emptydir_data: true,
        timeout_secs: None,
    };
    use PodDisposition::{
        BlockedEmptyDir, BlockedUnmanaged, Evict, SkipDaemonSet, SkipMirror, SkipTerminating,
    };

    assert_eq!(classify_pod(&facts(|_| {}), &none), Evict);
    // Always skipped, whatever the options.
    for opts in [none, force, empty, both] {
        assert_eq!(
            classify_pod(&facts(|p| p.controller_kind = Some("DaemonSet".into())), &opts),
            SkipDaemonSet
        );
        assert_eq!(
            classify_pod(
                &facts(|p| {
                    p.mirror = true;
                    p.controller_kind = None;
                }),
                &opts
            ),
            SkipMirror
        );
        assert_eq!(
            classify_pod(&facts(|p| p.terminating = true), &opts),
            SkipTerminating
        );
    }
    // Priority: terminating > mirror > DaemonSet > blocked.
    assert_eq!(
        classify_pod(
            &facts(|p| {
                p.terminating = true;
                p.mirror = true;
            }),
            &none
        ),
        SkipTerminating
    );
    assert_eq!(
        classify_pod(
            &facts(|p| {
                p.mirror = true;
                p.controller_kind = Some("DaemonSet".into());
            }),
            &none
        ),
        SkipMirror
    );
    // Finished pods are evictable even when unmanaged / emptyDir.
    for phase in ["Succeeded", "Failed"] {
        let f = facts(|p| {
            p.phase = Some(phase.into());
            p.controller_kind = None;
            p.has_emptydir = true;
        });
        assert_eq!(classify_pod(&f, &none), Evict, "{phase}");
    }
    // Unmanaged: blocked unless `force`; the emptyDir option does not help.
    let bare = facts(|p| p.controller_kind = None);
    assert_eq!(classify_pod(&bare, &none), BlockedUnmanaged);
    assert_eq!(classify_pod(&bare, &empty), BlockedUnmanaged);
    assert_eq!(classify_pod(&bare, &force), Evict);
    // emptyDir: blocked unless `delete_emptydir_data`; `force` does not help.
    let scratch = facts(|p| p.has_emptydir = true);
    assert_eq!(classify_pod(&scratch, &none), BlockedEmptyDir);
    assert_eq!(classify_pod(&scratch, &force), BlockedEmptyDir);
    assert_eq!(classify_pod(&scratch, &empty), Evict);
    // Unmanaged + emptyDir: unmanaged is reported first, both options needed.
    let both_bad = facts(|p| {
        p.controller_kind = None;
        p.has_emptydir = true;
    });
    assert_eq!(classify_pod(&both_bad, &none), BlockedUnmanaged);
    assert_eq!(classify_pod(&both_bad, &force), BlockedEmptyDir);
    assert_eq!(classify_pod(&both_bad, &both), Evict);
}

#[tokio::test]
async fn prepare_validation_refuses_before_any_request() {
    let fake = fake_api(vec![]);
    let conn = arc_conn(fake.port);
    let session = DrainSession::new();
    let cases: Vec<(DrainPrepareRequest, &str)> = vec![
        (
            DrainPrepareRequest {
                cluster_id: " ".into(),
                ..request(DrainOptions::default())
            },
            "clusterId",
        ),
        (
            DrainPrepareRequest {
                node: String::new(),
                ..request(DrainOptions::default())
            },
            "node",
        ),
        (
            DrainPrepareRequest {
                node: "../etc".into(),
                ..request(DrainOptions::default())
            },
            "node",
        ),
        (
            DrainPrepareRequest {
                node: "a/b".into(),
                ..request(DrainOptions::default())
            },
            "node",
        ),
        (
            request(DrainOptions {
                timeout_secs: Some(0),
                ..DrainOptions::default()
            }),
            "timeoutSecs",
        ),
        (
            request(DrainOptions {
                timeout_secs: Some(1801),
                ..DrainOptions::default()
            }),
            "timeoutSecs",
        ),
    ];
    for (req, field) in cases {
        match session.prepare(&conn, owner("w1"), &req, T).await {
            Err(K8xError::IpcValidation(msg)) => assert!(msg.contains(field), "{field}: {msg}"),
            other => panic!("expected IpcValidation naming `{field}`, got {other:?}"),
        }
    }
    // Owner/request cluster mismatch.
    let mismatch = DrainPrepareRequest {
        cluster_id: "other".into(),
        ..request(DrainOptions::default())
    };
    match session.prepare(&conn, owner("w1"), &mismatch, T).await {
        Err(K8xError::IpcValidation(msg)) => assert!(msg.contains("clusterId"), "{msg}"),
        other => panic!("expected IpcValidation, got {other:?}"),
    }
    assert!(
        request(DrainOptions {
            timeout_secs: Some(1800),
            ..DrainOptions::default()
        })
        .validate()
        .is_ok()
    );
    assert!(
        fake.seen().is_empty(),
        "validation must send nothing: {:?}",
        fake.seen()
    );
}

// ---------------------------------------------------------------------------
// prepare: preview = classification + dry-runs only
// ---------------------------------------------------------------------------

#[tokio::test]
async fn prepare_lists_the_nodes_pods_and_sends_only_dry_runs() {
    let fake = drain_fake(standard_pods(), vec![]);
    let conn = arc_conn(fake.port);
    let session = DrainSession::new();
    let plan = prepared(&session, &conn, DrainOptions::default()).await;

    assert_eq!(plan.node, "n1");
    assert!(!plan.already_cordoned);
    assert_eq!((plan.evict_count, plan.skip_count, plan.blocked_count), (2, 3, 0));
    let id = plan.drain_id.clone().expect("no blockers => ticket");
    assert!(id.starts_with(DRAIN_ID_PREFIX));
    assert_eq!(
        plan.expires_in_secs,
        u32::try_from(DRAIN_TICKET_TTL.as_secs()).unwrap()
    );
    // Listing order is the eviction order.
    let listed: Vec<(&str, PodDisposition, PdbPreview)> = plan
        .pods
        .iter()
        .map(|p| (p.name.as_str(), p.disposition, p.pdb))
        .collect();
    assert_eq!(
        listed,
        vec![
            ("web-0", PodDisposition::Evict, PdbPreview::Allowed),
            ("ds-x", PodDisposition::SkipDaemonSet, PdbPreview::NotChecked),
            ("static", PodDisposition::SkipMirror, PdbPreview::NotChecked),
            ("old-0", PodDisposition::SkipTerminating, PdbPreview::NotChecked),
            ("web-1", PodDisposition::Evict, PdbPreview::Allowed),
        ]
    );
    assert!(
        !format!("{plan:?}").contains(MARKER),
        "cluster annotations must not reach the plan"
    );

    let seen = fake.seen();
    // ONE node GET and ONE capped, node-scoped, all-namespaces pod LIST.
    assert_eq!(
        seen.iter()
            .filter(|s| s.path() == "/api/v1/nodes/n1" && s.method == "GET")
            .count(),
        1
    );
    let list: Vec<_> = seen
        .iter()
        .filter(|s| s.method == "GET" && s.path() == "/api/v1/pods")
        .collect();
    assert_eq!(list.len(), 1, "{seen:?}");
    let q = list[0].query().replace("%3D", "=").replace("%3d", "=");
    assert!(q.contains("fieldSelector=spec.nodeName=n1"), "{q}");
    assert!(q.contains("limit="), "{q}");
    // Every write in prepare is a dry-run: cordon PATCH + one dry-run eviction per evictable pod.
    let writes: Vec<_> = seen.iter().filter(|s| s.method != "GET").collect();
    assert_eq!(writes.len(), 3, "{writes:?}");
    for w in &writes {
        assert!(
            w.query().contains("dryRun=All"),
            "non-dry-run write in prepare: {} {}",
            w.method,
            w.target
        );
    }
    let patch = writes
        .iter()
        .find(|s| s.method == "PATCH")
        .expect("cordon dry-run");
    assert_eq!(
        body_json(patch),
        json!({ "metadata": { "uid": NODE_UID }, "spec": { "unschedulable": true } })
    );
    let evictions: Vec<_> = writes.iter().filter(|s| is_eviction(s)).collect();
    assert_eq!(
        evictions.iter().map(|s| s.path()).collect::<Vec<_>>(),
        vec![WEB0_EVICT, WEB1_EVICT]
    );
    for e in evictions {
        // BOTH the query and the body carry the dry-run flag (an Eviction that
        // ignored one of them would really evict).
        assert_eq!(e.query(), "dryRun=All", "{}", e.target);
        let b = body_json(e);
        assert_eq!(b["deleteOptions"]["dryRun"], json!(["All"]), "{b}");
        assert_eq!(b["apiVersion"], json!("policy/v1"));
        assert_eq!(b["kind"], json!("Eviction"));
    }
}

#[tokio::test]
async fn blockers_prevent_the_ticket_until_the_matching_option_is_chosen() {
    let fake = drain_fake(blocked_pods(), vec![]);
    let conn = arc_conn(fake.port);
    let session = DrainSession::new();

    let plan = prepared(&session, &conn, DrainOptions::default()).await;
    assert_eq!((plan.evict_count, plan.skip_count, plan.blocked_count), (2, 3, 2));
    assert!(plan.drain_id.is_none(), "a plan with blockers has no ticket");
    assert!(session.is_empty());
    let by_name = |n: &str| plan.pods.iter().find(|p| p.name == n).map(|p| p.disposition);
    assert_eq!(by_name("cache-0"), Some(PodDisposition::BlockedEmptyDir));
    assert_eq!(by_name("bare"), Some(PodDisposition::BlockedUnmanaged));
    // No dry-run eviction for pods that would not be evicted.
    assert!(
        fake.seen()
            .iter()
            .all(|s| !(is_eviction(s) && (s.path().contains("cache-0") || s.path().contains("bare"))))
    );

    // One option is not enough ...
    let plan = prepared(
        &session,
        &conn,
        DrainOptions {
            force: true,
            ..DrainOptions::default()
        },
    )
    .await;
    assert!(plan.drain_id.is_none());
    assert_eq!(plan.blocked_count, 1);
    // ... both explicit options unblock everything and the options are echoed.
    let both = DrainOptions {
        force: true,
        delete_emptydir_data: true,
        timeout_secs: Some(60),
    };
    let plan = prepared(&session, &conn, both).await;
    assert_eq!(plan.blocked_count, 0);
    assert_eq!(plan.evict_count, 4);
    assert!(plan.drain_id.is_some());
    assert_eq!(plan.options, both);
    assert_eq!(session.len(), 1);
}

#[tokio::test]
async fn pdb_preview_reflects_a_429_dry_run_but_does_not_block_the_ticket() {
    let fake = drain_fake(
        standard_pods(),
        vec![(
            "POST /api/v1/namespaces/shop/pods/web-1/eviction?dryRun=All",
            status_reply("429 Too Many Requests", 429, "TooManyRequests", MARKER),
        )],
    );
    let conn = arc_conn(fake.port);
    let session = DrainSession::new();
    let plan = prepared(&session, &conn, DrainOptions::default()).await;
    let pdb = |n: &str| plan.pods.iter().find(|p| p.name == n).map(|p| p.pdb);
    assert_eq!(pdb("web-0"), Some(PdbPreview::Allowed));
    assert_eq!(pdb("web-1"), Some(PdbPreview::Blocked));
    assert!(
        plan.drain_id.is_some(),
        "a PDB block is retried at execute, it is not a prepare blocker"
    );
    assert!(!format!("{plan:?}").contains(MARKER));
}

#[tokio::test]
async fn prepare_refuses_too_many_pods_and_bounds_the_list() {
    let pods: Vec<Value> = (0..=MAX_DRAIN_PODS)
        .map(|i| pod("shop", &format!("p-{i}"), Some("ReplicaSet"), |_| {}))
        .collect();
    let fake = drain_fake(pods, vec![]);
    let conn = arc_conn(fake.port);
    let session = DrainSession::new();
    match session
        .prepare(&conn, owner("w1"), &request(DrainOptions::default()), T)
        .await
    {
        Err(K8xError::IpcValidation(msg)) => assert!(msg.contains("too many"), "{msg}"),
        other => panic!("expected `too many pods`, got {other:?}"),
    }
    assert!(
        fake.seen().iter().all(|s| s.method == "GET"),
        "no write before the pod cap is checked"
    );
    assert!(session.is_empty());

    let huge = raw_reply("200 OK", vec![b' '; MAX_DRAIN_LIST_BYTES + 1024]);
    let fake = fake_api(vec![
        ("GET /api/v1/nodes/n1", json_reply("200 OK", &node_object(false))),
        ("GET /api/v1/pods", huge),
    ]);
    let conn = arc_conn(fake.port);
    assert!(
        session
            .prepare(&conn, owner("w1"), &request(DrainOptions::default()), T)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn prepare_errors_are_static_and_issue_no_ticket() {
    // Positive control: the happy path prepares and issues a ticket.
    let ok = drain_fake(standard_pods(), vec![]);
    let ok_conn = arc_conn(ok.port);
    let control = DrainSession::new();
    assert!(
        prepared(&control, &ok_conn, DrainOptions::default())
            .await
            .drain_id
            .is_some()
    );

    let fake = drain_fake(
        standard_pods(),
        vec![(
            "PATCH /api/v1/nodes/n1",
            status_reply("403 Forbidden", 403, "Forbidden", MARKER),
        )],
    );
    let conn = arc_conn(fake.port);
    let session = DrainSession::new();
    let err = session
        .prepare(&conn, owner("w1"), &request(DrainOptions::default()), T)
        .await
        .unwrap_err();
    assert!(
        !format!("{err:?} {err}").contains(MARKER),
        "server message echoed"
    );
    assert!(session.is_empty());

    let fake = fake_api(vec![(
        "GET /api/v1/nodes/n1",
        status_reply("404 Not Found", 404, "NotFound", MARKER),
    )]);
    let conn = arc_conn(fake.port);
    let err = session
        .prepare(&conn, owner("w1"), &request(DrainOptions::default()), T)
        .await
        .unwrap_err();
    assert!(!format!("{err:?} {err}").contains(MARKER));

    // A hanging server is bounded by the caller's timeout and issues no ticket.
    let fake = fake_api(vec![("GET /api/v1/nodes/n1", Reply::Hang)]);
    let conn = arc_conn(fake.port);
    let started = Instant::now();
    let slow = session
        .prepare(
            &conn,
            owner("w1"),
            &request(DrainOptions::default()),
            Duration::from_millis(300),
        )
        .await;
    assert!(slow.is_err() && started.elapsed() < Duration::from_secs(5));
    assert!(session.is_empty());
}

// ---------------------------------------------------------------------------
// execute: frozen pod set, Eviction API, retry, cancel, abort
// ---------------------------------------------------------------------------

#[tokio::test]
async fn execute_cordons_then_evicts_only_the_reviewed_pods() {
    let fake = drain_fake(standard_pods(), vec![]);
    let conn = arc_conn(fake.port);
    let session = DrainSession::with_limits(fast());
    let plan = prepared(&session, &conn, DrainOptions::default()).await;
    let id = plan.drain_id.expect("ticket");
    let before = fake.seen().len();

    let Run { summary, events } = run(&session, &conn, &id).await;
    let summary = summary.expect("execute");
    assert_eq!(summary.state, DrainState::Completed);
    assert!(summary.cordoned);
    assert_eq!(
        results(&summary),
        vec![
            ("web-0".to_owned(), PodOutcome::Evicted),
            ("web-1".to_owned(), PodOutcome::Evicted)
        ]
    );
    assert!(session.is_empty(), "the ticket is single-use");

    let seen: Vec<_> = fake.seen().into_iter().skip(before).collect();
    // The pod set is frozen: execute never re-lists pods, never deletes, never uncordons.
    assert!(
        seen.iter().all(|s| s.method != "GET" && s.method != "DELETE"),
        "{seen:?}"
    );
    assert_eq!(seen[0].method, "PATCH", "cordon first: {seen:?}");
    assert_eq!(seen[0].query(), "fieldManager=k8x");
    assert_eq!(seen[0].content_type, "application/merge-patch+json");
    assert_eq!(
        body_json(&seen[0]),
        json!({ "metadata": { "uid": NODE_UID }, "spec": { "unschedulable": true } })
    );
    let evictions: Vec<_> = seen.iter().filter(|s| is_eviction(s)).collect();
    assert_eq!(
        evictions.iter().map(|s| s.path()).collect::<Vec<_>>(),
        vec![WEB0_EVICT, WEB1_EVICT]
    );
    assert_eq!(seen.len(), 3, "cordon + 2 evictions, nothing else: {seen:?}");
    for (e, name) in evictions.iter().zip(["web-0", "web-1"]) {
        assert_eq!(
            e.query(),
            "",
            "the real eviction carries no dry-run flag: {}",
            e.target
        );
        assert_eq!(
            body_json(e),
            json!({ "apiVersion": "policy/v1", "kind": "Eviction",
                    "metadata": { "name": name, "namespace": "shop" },
                    "deleteOptions": { "preconditions": { "uid": format!("u-{name}") } } }),
            "uid precondition binds the eviction to the reviewed pod"
        );
    }

    let kinds: Vec<&str> = events
        .iter()
        .map(|e| match e {
            DrainEvent::Started { .. } => "started",
            DrainEvent::Cordoned => "cordoned",
            DrainEvent::PodRetrying { .. } => "retrying",
            DrainEvent::PodDone { .. } => "done",
            DrainEvent::Finished { .. } => "finished",
        })
        .collect();
    assert_eq!(kinds, vec!["started", "cordoned", "done", "done", "finished"]);
    assert!(matches!(events.first(), Some(DrainEvent::Started { total: 2 })));
    assert!(
        matches!(events.last(), Some(DrainEvent::Finished { summary: s }) if s.state == DrainState::Completed)
    );
}

#[tokio::test]
async fn a_pdb_429_is_retried_with_backoff_until_it_succeeds() {
    let fake = drain_fake(
        standard_pods(),
        seq(
            "POST /api/v1/namespaces/shop/pods/web-0/eviction",
            vec![
                created(),
                status_reply("429 Too Many Requests", 429, "TooManyRequests", MARKER),
                status_reply("429 Too Many Requests", 429, "TooManyRequests", MARKER),
                created(),
            ],
        ),
    );
    let conn = arc_conn(fake.port);
    let session = DrainSession::with_limits(fast());
    let id = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let Run { summary, events } = run(&session, &conn, &id).await;
    let summary = summary.expect("execute");
    assert_eq!(summary.state, DrainState::Completed);
    let web0 = summary.results.iter().find(|r| r.name == "web-0").expect("web-0");
    assert_eq!((web0.outcome, web0.attempts), (PodOutcome::Evicted, 3));
    let retries: Vec<u32> = events
        .iter()
        .filter_map(|e| match e {
            DrainEvent::PodRetrying { name, attempt, .. } if name == "web-0" => Some(*attempt),
            _ => None,
        })
        .collect();
    assert_eq!(retries, vec![1, 2], "attempt = attempts made so far");
    assert!(!format!("{summary:?} {events:?}").contains(MARKER));
}

#[tokio::test]
async fn a_pdb_that_never_allows_blocks_the_pod_and_times_out_without_uncordoning() {
    let fake = drain_fake(
        standard_pods(),
        vec![(
            "POST /api/v1/namespaces/shop/pods/web-0/eviction",
            status_reply("429 Too Many Requests", 429, "TooManyRequests", MARKER),
        )],
    );
    let conn = arc_conn(fake.port);
    // `timeout_cap` (400 ms in `fast()`) bounds the overall budget.
    let session = DrainSession::with_limits(fast());
    let id = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let before = fake.seen().len();
    let started = Instant::now();
    let Run { summary, .. } = run(&session, &conn, &id).await;
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "the overall timeout must bound the drain"
    );
    let summary = summary.expect("execute");
    assert_eq!(summary.state, DrainState::TimedOut);
    assert!(summary.cordoned, "the node stays cordoned");
    let web0 = summary.results.iter().find(|r| r.name == "web-0").expect("web-0");
    assert_eq!(web0.outcome, PodOutcome::Blocked);
    assert!(web0.attempts >= 2);
    let web1 = summary.results.iter().find(|r| r.name == "web-1").expect("web-1");
    assert_eq!(web1.outcome, PodOutcome::NotAttempted);
    let seen: Vec<_> = fake.seen().into_iter().skip(before).collect();
    assert!(
        seen.iter().all(|s| !s.path().contains("web-1")),
        "web-1 must not be touched: {seen:?}"
    );
    assert!(seen.iter().all(|s| s.method != "DELETE"));
    assert_eq!(
        seen.iter().filter(|s| s.method == "PATCH").count(),
        1,
        "cordon only, never an uncordon"
    );
    assert!(!format!("{summary:?}").contains(MARKER));
}

#[tokio::test]
async fn cancel_stops_further_evictions_and_leaves_the_node_cordoned() {
    let fake = drain_fake(
        standard_pods(),
        vec![(
            "POST /api/v1/namespaces/shop/pods/web-0/eviction",
            status_reply("429 Too Many Requests", 429, "TooManyRequests", MARKER),
        )],
    );
    let conn = arc_conn(fake.port);
    // Long budget: only cancel can end this run in time.
    let limits = DrainLimits {
        timeout_cap: Duration::from_secs(60),
        ..fast()
    };
    let session = DrainSession::with_limits(limits);
    let id = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let started = Instant::now();
    let mut events = Vec::new();
    let req = exec_req(&id);
    let mut sink = |e: DrainEvent| events.push(e);
    let runner = session.execute(&conn, "w1", &req, &mut sink);
    let canceller = async {
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert!(
            !session.cancel("w2", &id),
            "another window cannot cancel this drain"
        );
        assert!(session.cancel("w1", &id));
    };
    let (summary, ()) = tokio::join!(runner, canceller);
    assert!(started.elapsed() < Duration::from_secs(5));
    let summary = summary.expect("execute");
    assert_eq!(summary.state, DrainState::Cancelled);
    assert!(summary.cordoned);
    assert_eq!(
        results(&summary),
        vec![
            ("web-0".to_owned(), PodOutcome::Blocked),
            ("web-1".to_owned(), PodOutcome::NotAttempted)
        ]
    );
    assert!(
        fake.seen()
            .iter()
            .all(|s| !s.path().contains("web-1/eviction") || s.query().contains("dryRun"))
    );
    assert!(!session.cancel("w1", &id), "nothing is running any more");
}

#[tokio::test]
async fn closing_the_window_cancels_a_running_drain() {
    let fake = drain_fake(
        standard_pods(),
        vec![(
            "POST /api/v1/namespaces/shop/pods/web-0/eviction",
            status_reply("429 Too Many Requests", 429, "TooManyRequests", MARKER),
        )],
    );
    let conn = arc_conn(fake.port);
    let limits = DrainLimits {
        timeout_cap: Duration::from_secs(60),
        ..fast()
    };
    let session = DrainSession::with_limits(limits);
    let id = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let started = Instant::now();
    let mut events = Vec::new();
    let req = exec_req(&id);
    let mut sink = |e: DrainEvent| events.push(e);
    let runner = session.execute(&conn, "w1", &req, &mut sink);
    let closer = async {
        tokio::time::sleep(Duration::from_millis(150)).await;
        session.close_window("w1");
    };
    let (summary, ()) = tokio::join!(runner, closer);
    assert!(started.elapsed() < Duration::from_secs(5));
    assert_eq!(summary.expect("execute").state, DrainState::Cancelled);
}

#[tokio::test]
async fn conflict_gone_failure_and_forbidden_are_reported_per_pod() {
    // 409 (uid precondition) and 404: web-0 Changed, web-1 Gone.
    let fake = drain_fake(
        standard_pods(),
        vec![
            (
                "POST /api/v1/namespaces/shop/pods/web-0/eviction",
                status_reply("409 Conflict", 409, "Conflict", MARKER),
            ),
            (
                "POST /api/v1/namespaces/shop/pods/web-1/eviction",
                status_reply("404 Not Found", 404, "NotFound", MARKER),
            ),
        ],
    );
    let conn = arc_conn(fake.port);
    let session = DrainSession::with_limits(fast());
    // The dry-runs also see 409/404 but are previews: only the ticket matters here.
    let plan = session
        .prepare(&conn, owner("w1"), &request(DrainOptions::default()), T)
        .await
        .expect("prepare");
    let id = plan.drain_id.expect("ticket");
    let summary = run(&session, &conn, &id).await.summary.expect("execute");
    assert_eq!(
        results(&summary),
        vec![
            ("web-0".to_owned(), PodOutcome::Changed),
            ("web-1".to_owned(), PodOutcome::Gone)
        ]
    );
    assert_eq!(summary.results[0].attempts, 1, "409 is not retried");
    assert_eq!(summary.state, DrainState::Incomplete);

    // 500: Failed, the drain continues with the next pod; no body echoed.
    let fake = drain_fake(
        standard_pods(),
        seq(
            "POST /api/v1/namespaces/shop/pods/web-0/eviction",
            vec![
                created(),
                status_reply("500 Internal Server Error", 500, "InternalError", MARKER),
            ],
        ),
    );
    let conn = arc_conn(fake.port);
    let id = session
        .prepare(&conn, owner("w1"), &request(DrainOptions::default()), T)
        .await
        .expect("prepare")
        .drain_id
        .expect("ticket");
    let Run { summary, events } = run(&session, &conn, &id).await;
    let summary = summary.expect("execute");
    assert_eq!(
        results(&summary),
        vec![
            ("web-0".to_owned(), PodOutcome::Failed),
            ("web-1".to_owned(), PodOutcome::Evicted)
        ]
    );
    assert_eq!(summary.state, DrainState::Incomplete);
    assert!(!format!("{summary:?} {events:?}").contains(MARKER));

    // 403 on an eviction: RBAC will not improve — abort, nothing more is sent.
    let fake = drain_fake(
        standard_pods(),
        seq(
            "POST /api/v1/namespaces/shop/pods/web-0/eviction",
            vec![created(), status_reply("403 Forbidden", 403, "Forbidden", MARKER)],
        ),
    );
    let conn = arc_conn(fake.port);
    let id = session
        .prepare(&conn, owner("w1"), &request(DrainOptions::default()), T)
        .await
        .expect("prepare")
        .drain_id
        .expect("ticket");
    let before = fake.seen().len();
    let summary = run(&session, &conn, &id).await.summary.expect("execute");
    assert_eq!(summary.state, DrainState::Aborted);
    assert_eq!(
        results(&summary),
        vec![
            ("web-0".to_owned(), PodOutcome::Failed),
            ("web-1".to_owned(), PodOutcome::NotAttempted)
        ]
    );
    assert!(
        fake.seen()
            .iter()
            .skip(before)
            .all(|s| !s.path().contains("web-1"))
    );
}

#[tokio::test]
async fn a_failing_cordon_aborts_before_any_eviction() {
    let fake = drain_fake(
        standard_pods(),
        seq(
            "PATCH /api/v1/nodes/n1",
            vec![
                json_reply("200 OK", &node_object(true)),
                status_reply("403 Forbidden", 403, "Forbidden", MARKER),
            ],
        ),
    );
    let conn = arc_conn(fake.port);
    let session = DrainSession::with_limits(fast());
    let id = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let before = fake.seen().len();
    let Run { summary, events } = run(&session, &conn, &id).await;
    let summary = summary.expect("execute");
    assert_eq!(summary.state, DrainState::Aborted);
    assert!(!summary.cordoned);
    assert!(
        fake.seen().iter().skip(before).all(|s| !is_eviction(s)),
        "no eviction after a failed cordon"
    );
    assert!(!format!("{summary:?} {events:?}").contains(MARKER));
}

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------

#[tokio::test]
async fn tickets_are_bound_single_use_expiring_and_capped() {
    let fake = drain_fake(standard_pods(), vec![]);
    let conn = arc_conn(fake.port);
    let session = DrainSession::with_limits(fast());
    let id = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let before = fake.seen().len();

    // Other window / other connection / blank / unknown: ONE static refusal, zero requests, ticket kept.
    let mut sink = |_e: DrainEvent| {};
    let refusals = [
        session.execute(&conn, "w2", &exec_req(&id), &mut sink).await,
        session
            .execute(&arc_conn(fake.port), "w1", &exec_req(&id), &mut sink)
            .await,
        session.execute(&conn, "w1", &exec_req("d-999"), &mut sink).await,
    ];
    for r in refusals {
        match r {
            Err(K8xError::IpcValidation(msg)) => assert!(msg.contains("confirm"), "{msg}"),
            other => panic!("expected the static confirm refusal, got {other:?}"),
        }
    }
    for bad in ["", &"x".repeat(MAX_DRAIN_ID_LEN + 1)] {
        match session.execute(&conn, "w1", &exec_req(bad), &mut sink).await {
            Err(K8xError::IpcValidation(msg)) => assert!(msg.contains("drainId"), "{msg}"),
            other => panic!("expected IpcValidation naming drainId, got {other:?}"),
        }
    }
    assert_eq!(fake.seen().len(), before, "refusals send nothing");
    assert_eq!(session.len(), 1);

    // Revoke / close_window / close_cluster drop tickets.
    assert!(session.revoke(&id));
    assert!(!session.revoke(&id));
    let id2 = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    assert_eq!(session.close_window("w1"), 1);
    assert!(
        session
            .execute(&conn, "w1", &exec_req(&id2), &mut sink)
            .await
            .is_err()
    );
    let id3 = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    assert_eq!(session.close_cluster("kind"), 1);
    assert!(
        session
            .execute(&conn, "w1", &exec_req(&id3), &mut sink)
            .await
            .is_err()
    );

    // Per-window cap (2): the oldest ticket is evicted.
    let first = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let _second = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let _third = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    assert_eq!(session.len(), DRAINS_PER_WINDOW_CAP);
    assert!(
        session
            .execute(&conn, "w1", &exec_req(&first), &mut sink)
            .await
            .is_err()
    );

    // TTL: an expired ticket is refused with the same static text.
    let short = DrainSession::with_limits(DrainLimits {
        ticket_ttl: Duration::from_millis(50),
        ..fast()
    });
    let id = prepared(&short, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    tokio::time::sleep(Duration::from_millis(120)).await;
    match short.execute(&conn, "w1", &exec_req(&id), &mut sink).await {
        Err(K8xError::IpcValidation(msg)) => assert!(msg.contains("confirm"), "{msg}"),
        other => panic!("expected the static confirm refusal, got {other:?}"),
    }
}

#[tokio::test]
async fn only_one_drain_per_node_runs_at_a_time() {
    let fake = drain_fake(
        standard_pods(),
        vec![(
            "POST /api/v1/namespaces/shop/pods/web-0/eviction",
            status_reply("429 Too Many Requests", 429, "TooManyRequests", MARKER),
        )],
    );
    let conn = arc_conn(fake.port);
    let limits = DrainLimits {
        timeout_cap: Duration::from_secs(60),
        ..fast()
    };
    let session = DrainSession::with_limits(limits);
    let first = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let second = prepared(&session, &conn, DrainOptions::default())
        .await
        .drain_id
        .expect("ticket");
    let mut events = Vec::new();
    let req = exec_req(&first);
    let mut sink = |e: DrainEvent| events.push(e);
    let runner = session.execute(&conn, "w1", &req, &mut sink);
    let rival = async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        let mut sink = |_e: DrainEvent| {};
        let refused = session.execute(&conn, "w1", &exec_req(&second), &mut sink).await;
        session.cancel("w1", &first);
        refused
    };
    let (summary, refused) = tokio::join!(runner, rival);
    match refused {
        Err(K8xError::IpcValidation(msg)) => assert!(msg.contains("already running"), "{msg}"),
        other => panic!("expected `already running`, got {other:?}"),
    }
    assert_eq!(summary.expect("first drain").state, DrainState::Cancelled);
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1, `just it`) — validates the API-server assumption the
// dry-run preview relies on. The kind node is never drained. NOT smoke-checked
// by the planner; a fix commit is allowed if a kubectl detail is wrong.
// ---------------------------------------------------------------------------

fn kubectl(args: &[&str]) -> String {
    let mut all = vec!["--request-timeout=20s"];
    all.extend_from_slice(args);
    let out = std::process::Command::new("kubectl")
        .args(&all)
        .output()
        .expect("kubectl must be on PATH for `just it` (K8X_E2E=1)");
    assert!(
        out.status.success(),
        "kubectl {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

#[test]
fn e2e_kind_drain_dry_run_eviction_leaves_the_pod_alone() {
    if !e2e() {
        eprintln!("skipping: K8X_E2E not set");
        return;
    }
    let ns = "k8x-e2e-drain";
    let _ = std::process::Command::new("kubectl")
        .args([
            "--request-timeout=20s",
            "delete",
            "namespace",
            ns,
            "--wait=true",
            "--timeout=60s",
            "--ignore-not-found",
        ])
        .output();
    kubectl(&["create", "namespace", ns]);
    kubectl(&[
        "-n",
        ns,
        "run",
        "p",
        "--image=registry.k8s.io/pause:3.10",
        "--image-pull-policy=IfNotPresent",
        "--restart=Never",
    ]);
    let uid = kubectl(&["-n", ns, "get", "pod", "p", "-o", "jsonpath={.metadata.uid}"]);
    // Exactly the dry-run request shape the backend pins: query AND body.
    let body = json!({ "apiVersion": "policy/v1", "kind": "Eviction",
                       "metadata": { "name": "p", "namespace": ns },
                       "deleteOptions": { "dryRun": ["All"], "preconditions": { "uid": uid } } });
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("k8x-e2e-drain-eviction.json");
    std::fs::write(&path, body.to_string()).expect("write body");
    let path = path.to_str().expect("utf8 path").to_owned();
    kubectl(&[
        "create",
        "--raw",
        &format!("/api/v1/namespaces/{ns}/pods/p/eviction?dryRun=All"),
        "-f",
        path.as_str(),
    ]);
    let after = kubectl(&[
        "-n",
        ns,
        "get",
        "pod",
        "p",
        "-o",
        "jsonpath={.metadata.uid}/{.metadata.deletionTimestamp}",
    ]);
    assert_eq!(
        after,
        format!("{uid}/"),
        "a dry-run eviction must not delete or terminate the pod"
    );
    let _ = std::process::Command::new("kubectl")
        .args([
            "--request-timeout=20s",
            "delete",
            "namespace",
            ns,
            "--wait=false",
            "--ignore-not-found",
        ])
        .output();
}
