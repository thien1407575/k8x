//! CS-22-2 acceptance tests — rollout undo and node cordon / uncordon through
//! the CS-12 confirm-ticket machinery, plus the separate `ops_access` matrix
//! (openspec/changes/cs-22-workload-ops/design.md §3.2/§3.3, stubs in
//! `crates/k8x-kube/src/mutation.rs`). Planner-owned — READ-ONLY for
//! implementers.
//!
//! No cluster needed except `e2e_kind_workload_*` (`K8X_E2E=1`, `just it`).

mod support;

use std::sync::Arc;
use std::time::Duration;

use k8x_core::K8xError;
use k8x_kube::client::ClusterConnection;
use k8x_kube::manifest::{ManifestOwner, ResourceRef};
use k8x_kube::mutation::{
    Access, MutationAction, MutationExecuteRequest, MutationKind, MutationPlan, MutationPrepareRequest,
    MutationSession, OpsAccess, ops_access, supports,
};
use serde_json::{Value, json};
use support::{Fake, Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS22";
const T: Duration = Duration::from_secs(5);
const SSAR_PATH: &str = "/apis/authorization.k8s.io/v1/selfsubjectaccessreviews";
const NODE_PATH: &str = "/api/v1/nodes/n1";
const DEPLOY_PATH: &str = "/apis/apps/v1/namespaces/shop/deployments/api";
const STS_PATH: &str = "/apis/apps/v1/namespaces/shop/statefulsets/db";
const RS_PATH: &str = "/apis/apps/v1/namespaces/shop/replicasets";
const CR_PATH: &str = "/apis/apps/v1/namespaces/shop/controllerrevisions";
const NODE_UID: &str = "0b5e0e1c-0000-4000-8000-0000000000f1";
const DEPLOY_UID: &str = "0b5e0e1c-0000-4000-8000-0000000000d1";
const STS_UID: &str = "0b5e0e1c-0000-4000-8000-0000000000e1";
const FOREIGN_UID: &str = "99999999-0000-4000-8000-000000000000";
const DRY_QUERY: &str = "dryRun=All&fieldManager=k8x";
const EXEC_QUERY: &str = "fieldManager=k8x";
const JSON_PATCH: &str = "application/json-patch+json";

// ---------------------------------------------------------------------------
// Fixtures / helpers
// ---------------------------------------------------------------------------

fn gvr(group: &str, version: &str, resource: &str, ns: Option<&str>, name: &str) -> ResourceRef {
    ResourceRef {
        group: group.to_owned(),
        version: version.to_owned(),
        resource: resource.to_owned(),
        namespace: ns.map(str::to_owned),
        name: name.to_owned(),
    }
}

fn node_ref() -> ResourceRef {
    gvr("", "v1", "nodes", None, "n1")
}

fn deploy_ref() -> ResourceRef {
    gvr("apps", "v1", "deployments", Some("shop"), "api")
}

fn sts_ref() -> ResourceRef {
    gvr("apps", "v1", "statefulsets", Some("shop"), "db")
}

fn arc_conn(port: u16) -> Arc<ClusterConnection> {
    Arc::new(conn_for(port))
}

fn owner(window: &str) -> ManifestOwner {
    ManifestOwner {
        window_label: window.to_owned(),
        cluster_id: "kind".to_owned(),
    }
}

fn prep(target: ResourceRef, action: MutationAction) -> MutationPrepareRequest {
    MutationPrepareRequest {
        cluster_id: "kind".to_owned(),
        target,
        action,
    }
}

fn exec_req(confirm_id: &str) -> MutationExecuteRequest {
    MutationExecuteRequest {
        cluster_id: "kind".to_owned(),
        confirm_id: confirm_id.to_owned(),
    }
}

fn body_json(seen: &support::Seen) -> Value {
    serde_json::from_str(&seen.body).expect("request body is JSON")
}

fn assert_validation(err: &K8xError, field: &str) {
    match err {
        K8xError::IpcValidation(msg) => {
            assert!(msg.contains(field), "message must name `{field}`: {msg}");
            assert!(!msg.contains(MARKER));
        }
        other => panic!("expected IpcValidation naming `{field}`, got {other:?}"),
    }
}

fn ssar(allowed: bool) -> Reply {
    json_reply(
        "201 Created",
        &json!({ "apiVersion": "authorization.k8s.io/v1", "kind": "SelfSubjectAccessReview",
                 "spec": {}, "status": { "allowed": allowed, "reason": MARKER } }),
    )
}

/// `spec.resourceAttributes` of every SSAR POST, in request order.
fn attributes(fake: &Fake) -> Vec<Value> {
    fake.seen()
        .iter()
        .filter(|s| s.method == "POST" && s.path() == SSAR_PATH)
        .map(|s| body_json(s)["spec"]["resourceAttributes"].clone())
        .collect()
}

fn attr<'a>(a: &'a Value, key: &str) -> &'a str {
    a.get(key).and_then(Value::as_str).unwrap_or("")
}

fn node_object(unschedulable: bool) -> Value {
    json!({ "apiVersion": "v1", "kind": "Node",
            "metadata": { "name": "n1", "uid": NODE_UID, "annotations": { "note": MARKER } },
            "spec": { "unschedulable": unschedulable } })
}

fn node_fake(unschedulable: bool) -> Fake {
    fake_api(vec![
        (
            "GET /api/v1/nodes/n1",
            json_reply("200 OK", &node_object(unschedulable)),
        ),
        ("PATCH /api/v1/nodes/n1", json_reply("200 OK", &node_object(true))),
    ])
}

fn template(image: &str, with_hash: bool) -> Value {
    let mut labels = json!({ "app": "api" });
    if with_hash {
        labels["pod-template-hash"] = json!("5d8f7");
    }
    json!({ "metadata": { "labels": labels },
            "spec": { "containers": [ { "name": "app", "image": image } ] } })
}

fn live_deploy(paused: bool) -> Value {
    json!({
        "apiVersion": "apps/v1", "kind": "Deployment",
        "metadata": { "name": "api", "namespace": "shop", "uid": DEPLOY_UID, "generation": 6,
                      "annotations": { "deployment.kubernetes.io/revision": "3" } },
        "spec": { "replicas": 2, "paused": paused,
                  "selector": { "matchLabels": { "app": "api" } },
                  "template": template("api:3", false) },
        "status": { "observedGeneration": 6 }
    })
}

fn replicaset(revision: u64, owner_uid: &str, image: &str) -> Value {
    json!({
        "metadata": { "name": format!("api-{revision}"), "namespace": "shop",
                      "annotations": { "deployment.kubernetes.io/revision": revision.to_string() },
                      "ownerReferences": [ { "apiVersion": "apps/v1", "kind": "Deployment", "name": "api",
                                             "uid": owner_uid, "controller": true } ] },
        "spec": { "template": template(image, true) }
    })
}

fn rs_list(items: Vec<Value>) -> Reply {
    json_reply(
        "200 OK",
        &json!({ "apiVersion": "apps/v1", "kind": "ReplicaSetList", "metadata": {}, "items": items }),
    )
}

fn deploy_undo_fake(paused: bool) -> Fake {
    fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(paused)),
        ),
        (
            "GET /apis/apps/v1/namespaces/shop/replicasets",
            rs_list(vec![
                replicaset(1, DEPLOY_UID, "api:1"),
                replicaset(2, DEPLOY_UID, "api:2"),
                replicaset(3, DEPLOY_UID, "api:3"),
                replicaset(9, FOREIGN_UID, "evil:9"),
            ]),
        ),
        (
            "PATCH /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(false)),
        ),
    ])
}

fn writes(fake: &Fake) -> Vec<support::Seen> {
    fake.seen().into_iter().filter(|s| s.method != "GET").collect()
}

async fn prepare_ok(
    session: &MutationSession,
    conn: &Arc<ClusterConnection>,
    window: &str,
    req: &MutationPrepareRequest,
) -> MutationPlan {
    session
        .prepare(conn, owner(window), req, T)
        .await
        .expect("prepare must succeed")
}

// ---------------------------------------------------------------------------
// Frozen surface
// ---------------------------------------------------------------------------

#[test]
fn frozen_wire_shapes() {
    assert_eq!(
        serde_json::to_value(MutationAction::Undo { revision: 3 }).unwrap(),
        json!({"type": "undo", "revision": 3})
    );
    assert_eq!(
        serde_json::to_value(MutationAction::Cordon).unwrap(),
        json!({"type": "cordon"})
    );
    assert_eq!(
        serde_json::to_value(MutationAction::Uncordon).unwrap(),
        json!({"type": "uncordon"})
    );
    assert!(serde_json::from_value::<MutationAction>(json!({"type": "undo", "revision": -1})).is_err());
    assert!(serde_json::from_value::<MutationAction>(json!({"type": "undo"})).is_err());
    assert_eq!(MutationAction::Undo { revision: 1 }.kind(), MutationKind::Undo);
    assert_eq!(MutationAction::Cordon.kind(), MutationKind::Cordon);
    assert_eq!(MutationAction::Uncordon.kind(), MutationKind::Cordon);
    let access = OpsAccess {
        undo: Access::Allowed,
        cordon: Access::Denied,
        drain: Access::NotApplicable,
    };
    assert_eq!(
        serde_json::to_value(access).unwrap(),
        json!({"undo": "allowed", "cordon": "denied", "drain": "notApplicable"})
    );
}

#[test]
fn supports_matrix_for_undo_and_cordon() {
    use MutationKind::{Cordon, Delete, Restart, Scale, Undo};
    let all = |t: &ResourceRef| {
        [
            supports(t, Delete),
            supports(t, Scale),
            supports(t, Restart),
            supports(t, Undo),
            supports(t, Cordon),
        ]
    };
    assert_eq!(all(&deploy_ref()), [true, true, true, true, false]);
    assert_eq!(all(&sts_ref()), [true, true, true, true, false]);
    assert_eq!(
        all(&gvr("apps", "v1", "daemonsets", Some("s"), "ds")),
        [true, false, true, true, false]
    );
    // ReplicaSets and pods have no rollout history to undo.
    assert_eq!(
        all(&gvr("apps", "v1", "replicasets", Some("s"), "rs")),
        [true, true, false, false, false]
    );
    assert_eq!(
        all(&gvr("", "v1", "pods", Some("s"), "p")),
        [true, false, false, false, false]
    );
    // `v1/nodes` is the ONLY cluster-scoped target, and only for cordon.
    // Node delete / scale / restart stay refused (CS-12 D3).
    assert_eq!(all(&node_ref()), [false, false, false, false, true]);
    assert_eq!(all(&gvr("", "v1", "namespaces", None, "shop")), [false; 5]);
    assert_eq!(all(&gvr("apps", "v1", "deployments", None, "api")), [false; 5]);
    // A namespaced "nodes" lookalike or another group is not a node.
    assert_eq!(
        all(&gvr("", "v1", "nodes", Some("s"), "n1")),
        [true, false, false, false, false]
    );
    assert_eq!(all(&gvr("example.com", "v1", "nodes", None, "n1")), [false; 5]);
    // Lookalike apps versions are not undoable.
    assert!(!supports(
        &gvr("apps", "v1beta2", "deployments", Some("s"), "d"),
        Undo
    ));
}

#[tokio::test]
async fn prepare_validation_refuses_before_any_request() {
    let fake = fake_api(vec![]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let refuse = |target: ResourceRef, action: MutationAction| {
        let session = &session;
        let conn = &conn;
        async move {
            session
                .prepare(conn, owner("w1"), &prep(target, action), T)
                .await
                .map(|_| ())
                .unwrap_err()
        }
    };
    // Undo needs revision >= 1 (kubectl's "0 = previous" is resolved by the UI).
    assert_validation(
        &refuse(deploy_ref(), MutationAction::Undo { revision: 0 }).await,
        "revision",
    );
    // Undo on a non-rollout target names `action`.
    assert_validation(
        &refuse(
            gvr("", "v1", "pods", Some("shop"), "p"),
            MutationAction::Undo { revision: 1 },
        )
        .await,
        "action",
    );
    assert_validation(
        &refuse(
            gvr("apps", "v1", "replicasets", Some("shop"), "rs"),
            MutationAction::Undo { revision: 1 },
        )
        .await,
        "action",
    );
    // Cordon needs a cluster-scoped v1 node.
    assert_validation(
        &refuse(gvr("", "v1", "nodes", Some("shop"), "n1"), MutationAction::Cordon).await,
        "namespace",
    );
    assert_validation(
        &refuse(
            gvr("", "v1", "namespaces", None, "shop"),
            MutationAction::Uncordon,
        )
        .await,
        "action",
    );
    assert_validation(&refuse(deploy_ref(), MutationAction::Cordon).await, "action");
    // Node delete / scale / restart remain refused (zero requests).
    assert_validation(&refuse(node_ref(), MutationAction::Delete).await, "namespace");
    assert_validation(
        &refuse(node_ref(), MutationAction::Scale { replicas: 1 }).await,
        "namespace",
    );
    assert_validation(&refuse(node_ref(), MutationAction::Restart).await, "namespace");
    // Invalid node names never reach a request path.
    assert_validation(
        &refuse(gvr("", "v1", "nodes", None, "../x"), MutationAction::Cordon).await,
        "name",
    );
    assert!(
        fake.seen().is_empty(),
        "validation must send nothing: {:?}",
        fake.seen()
    );
    assert!(session.is_empty());
}

// ---------------------------------------------------------------------------
// ops_access
// ---------------------------------------------------------------------------

#[tokio::test]
async fn ops_access_node_reviews_patch_list_and_eviction() {
    let fake = fake_api(vec![(
        "POST /apis/authorization.k8s.io/v1/selfsubjectaccessreviews",
        ssar(true),
    )]);
    let conn = conn_for(fake.port);
    let access = ops_access(&conn, &node_ref(), T).await.expect("access");
    assert_eq!(
        access,
        OpsAccess {
            undo: Access::NotApplicable,
            cordon: Access::Allowed,
            drain: Access::Allowed
        }
    );
    let attrs = attributes(&fake);
    assert_eq!(
        attrs.len(),
        3,
        "patch nodes + list pods + create pods/eviction: {attrs:?}"
    );
    let has = |verb: &str, resource: &str, sub: &str| {
        attrs.iter().any(|a| {
            attr(a, "verb") == verb
                && attr(a, "resource") == resource
                && attr(a, "subresource") == sub
                && attr(a, "group").is_empty()
                && attr(a, "namespace").is_empty()
        })
    };
    assert!(has("patch", "nodes", ""), "{attrs:?}");
    assert!(has("list", "pods", ""), "{attrs:?}");
    assert!(has("create", "pods", "eviction"), "{attrs:?}");
    assert!(
        attrs
            .iter()
            .any(|a| attr(a, "resource") == "nodes" && attr(a, "name") == "n1")
    );
}

#[tokio::test]
async fn ops_access_deployment_reviews_patch_only() {
    let fake = fake_api(vec![(
        "POST /apis/authorization.k8s.io/v1/selfsubjectaccessreviews",
        ssar(false),
    )]);
    let conn = conn_for(fake.port);
    let access = ops_access(&conn, &deploy_ref(), T).await.expect("access");
    assert_eq!(
        access,
        OpsAccess {
            undo: Access::Denied,
            cordon: Access::NotApplicable,
            drain: Access::NotApplicable
        }
    );
    let attrs = attributes(&fake);
    assert_eq!(attrs.len(), 1, "{attrs:?}");
    let a = &attrs[0];
    assert_eq!(
        (
            attr(a, "verb"),
            attr(a, "group"),
            attr(a, "resource"),
            attr(a, "namespace"),
            attr(a, "name")
        ),
        ("patch", "apps", "deployments", "shop", "api")
    );
    assert_eq!(attr(a, "subresource"), "");
}

#[tokio::test]
async fn ops_access_failures_are_unknown_and_validation_sends_nothing() {
    let fake = fake_api(vec![(
        "POST /apis/authorization.k8s.io/v1/selfsubjectaccessreviews",
        status_reply("500 Internal Server Error", 500, "InternalError", MARKER),
    )]);
    let conn = conn_for(fake.port);
    let access = ops_access(&conn, &node_ref(), T)
        .await
        .expect("never Err on review failure");
    assert_eq!(
        access,
        OpsAccess {
            undo: Access::NotApplicable,
            cordon: Access::Unknown,
            drain: Access::Unknown
        }
    );
    assert!(!format!("{access:?}").contains(MARKER));

    // Nothing applicable: no request. Invalid target: Err, no request.
    let fake = fake_api(vec![]);
    let conn = conn_for(fake.port);
    let pod = gvr("", "v1", "pods", Some("shop"), "p");
    let access = ops_access(&conn, &pod, T).await.expect("access");
    assert_eq!(
        access,
        OpsAccess {
            undo: Access::NotApplicable,
            cordon: Access::NotApplicable,
            drain: Access::NotApplicable
        }
    );
    let bad = gvr("", "v1", "nodes", None, "../x");
    assert!(matches!(
        ops_access(&conn, &bad, T).await,
        Err(K8xError::IpcValidation(_))
    ));
    assert!(fake.seen().is_empty());
}

// ---------------------------------------------------------------------------
// Cordon / uncordon
// ---------------------------------------------------------------------------

#[tokio::test]
async fn cordon_reads_the_node_then_dry_runs_and_executes_the_same_patch() {
    let fake = node_fake(false);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(&session, &conn, "w1", &prep(node_ref(), MutationAction::Cordon)).await;
    assert_eq!(plan.kind, "Node");
    assert_eq!((plan.namespace.as_str(), plan.name.as_str()), ("", "n1"));
    assert!(plan.controller.is_none() && !plan.terminating);

    let seen = fake.seen();
    assert_eq!(seen.len(), 2, "GET + dry-run PATCH only: {seen:?}");
    assert_eq!((seen[0].method.as_str(), seen[0].path()), ("GET", NODE_PATH));
    let dry = &seen[1];
    assert_eq!(
        (dry.method.as_str(), dry.path(), dry.query()),
        ("PATCH", NODE_PATH, DRY_QUERY)
    );
    assert_eq!(dry.content_type, "application/merge-patch+json");
    let expected = json!({ "metadata": { "uid": NODE_UID }, "spec": { "unschedulable": true } });
    assert_eq!(body_json(dry), expected);

    let done = session
        .execute(&conn, "w1", &exec_req(&plan.confirm_id), T)
        .await
        .expect("execute");
    assert_eq!(done.action, MutationAction::Cordon);
    assert_eq!((done.namespace.as_str(), done.name.as_str()), ("", "n1"));
    let real = fake.seen().pop().expect("seen");
    assert_eq!(
        (real.method.as_str(), real.path(), real.query()),
        ("PATCH", NODE_PATH, EXEC_QUERY)
    );
    assert_eq!(body_json(&real), expected, "execute sends the reviewed body");
    // Single use.
    assert!(
        session
            .execute(&conn, "w1", &exec_req(&plan.confirm_id), T)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn uncordon_patches_unschedulable_false_and_cordoned_nodes_are_idempotent() {
    // Uncordon of a cordoned node.
    let fake = node_fake(true);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(&session, &conn, "w1", &prep(node_ref(), MutationAction::Uncordon)).await;
    session
        .execute(&conn, "w1", &exec_req(&plan.confirm_id), T)
        .await
        .expect("execute");
    let patches: Vec<Value> = fake
        .seen()
        .iter()
        .filter(|s| s.method == "PATCH")
        .map(body_json)
        .collect();
    assert_eq!(patches.len(), 2);
    assert!(patches.iter().all(|b| b["spec"]["unschedulable"] == json!(false)));
    assert!(patches.iter().all(|b| b["metadata"]["uid"] == json!(NODE_UID)));

    // Cordon of an already cordoned node still prepares (idempotent).
    let fake = node_fake(true);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = session
        .prepare(&conn, owner("w1"), &prep(node_ref(), MutationAction::Cordon), T)
        .await;
    assert!(plan.is_ok(), "{plan:?}");
}

#[tokio::test]
async fn cordon_errors_are_static_and_issue_no_ticket() {
    let fake = fake_api(vec![
        ("GET /api/v1/nodes/n1", json_reply("200 OK", &node_object(false))),
        (
            "PATCH /api/v1/nodes/n1",
            status_reply("403 Forbidden", 403, "Forbidden", MARKER),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let err = session
        .prepare(&conn, owner("w1"), &prep(node_ref(), MutationAction::Cordon), T)
        .await
        .unwrap_err();
    assert!(
        !format!("{err:?} {err}").contains(MARKER),
        "server message echoed"
    );
    assert!(session.is_empty());

    // A hanging server is bounded by the caller's timeout and issues no ticket.
    let fake = fake_api(vec![("GET /api/v1/nodes/n1", Reply::Hang)]);
    let conn = arc_conn(fake.port);
    let started = std::time::Instant::now();
    let slow = session
        .prepare(
            &conn,
            owner("w1"),
            &prep(node_ref(), MutationAction::Cordon),
            Duration::from_millis(300),
        )
        .await;
    assert!(slow.is_err() && started.elapsed() < Duration::from_secs(5));
    assert!(session.is_empty());

    // The node object's annotations (cluster text) never reach the plan.
    let fake = node_fake(false);
    let conn = arc_conn(fake.port);
    let plan = prepare_ok(&session, &conn, "w1", &prep(node_ref(), MutationAction::Cordon)).await;
    assert!(!format!("{plan:?}").contains(MARKER));
}

// ---------------------------------------------------------------------------
// Rollout undo
// ---------------------------------------------------------------------------

#[tokio::test]
async fn undo_deployment_replaces_the_template_with_a_uid_guarded_json_patch() {
    let fake = deploy_undo_fake(false);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let req = prep(deploy_ref(), MutationAction::Undo { revision: 2 });
    let plan = prepare_ok(&session, &conn, "w1", &req).await;
    assert_eq!(plan.kind, "Deployment");
    assert_eq!(plan.name, "api");

    let seen = fake.seen();
    assert!(seen.iter().any(|s| s.method == "GET" && s.path() == DEPLOY_PATH));
    assert!(seen.iter().any(|s| s.method == "GET" && s.path() == RS_PATH));
    let w = writes(&fake);
    assert_eq!(w.len(), 1, "exactly one dry-run write: {w:?}");
    let dry = &w[0];
    assert_eq!(
        (dry.method.as_str(), dry.path(), dry.query()),
        ("PATCH", DEPLOY_PATH, DRY_QUERY)
    );
    assert_eq!(dry.content_type, JSON_PATCH);
    // The revision's template, without the controller-managed `pod-template-hash`.
    let expected = json!([
        { "op": "test", "path": "/metadata/uid", "value": DEPLOY_UID },
        { "op": "replace", "path": "/spec/template", "value": template("api:2", false) }
    ]);
    assert_eq!(body_json(dry), expected);

    let done = session
        .execute(&conn, "w1", &exec_req(&plan.confirm_id), T)
        .await
        .expect("execute");
    assert_eq!(done.action, MutationAction::Undo { revision: 2 });
    let real = writes(&fake).pop().expect("real write");
    assert_eq!(
        (real.method.as_str(), real.path(), real.query()),
        ("PATCH", DEPLOY_PATH, EXEC_QUERY)
    );
    assert_eq!(real.content_type, JSON_PATCH);
    assert_eq!(
        body_json(&real),
        expected,
        "execute sends the reviewed body byte-for-byte"
    );
    assert_eq!(real.body, dry.body);
}

#[tokio::test]
async fn undo_refuses_unknown_foreign_and_current_revisions_without_a_dry_run() {
    let fake = deploy_undo_fake(false);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    for revision in [42u64, 9] {
        // 9 exists only in a ReplicaSet owned by ANOTHER Deployment.
        let err = session
            .prepare(
                &conn,
                owner("w1"),
                &prep(deploy_ref(), MutationAction::Undo { revision }),
                T,
            )
            .await
            .unwrap_err();
        assert_validation(&err, "revision");
    }
    // Revision 3 already equals the Deployment's template ("skipped rollback").
    let err = session
        .prepare(
            &conn,
            owner("w1"),
            &prep(deploy_ref(), MutationAction::Undo { revision: 3 }),
            T,
        )
        .await
        .unwrap_err();
    assert_validation(&err, "revision");
    assert!(
        writes(&fake).is_empty(),
        "no dry-run for a refused revision: {:?}",
        writes(&fake)
    );
    assert!(session.is_empty());
}

#[tokio::test]
async fn undo_refuses_a_paused_deployment_after_the_get() {
    let fake = deploy_undo_fake(true);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let err = session
        .prepare(
            &conn,
            owner("w1"),
            &prep(deploy_ref(), MutationAction::Undo { revision: 2 }),
            T,
        )
        .await
        .unwrap_err();
    match &err {
        K8xError::IpcValidation(msg) => assert!(msg.contains("paused"), "{msg}"),
        other => panic!("expected IpcValidation, got {other:?}"),
    }
    assert!(writes(&fake).is_empty());
}

fn live_sts() -> Value {
    json!({
        "apiVersion": "apps/v1", "kind": "StatefulSet",
        "metadata": { "name": "db", "namespace": "shop", "uid": STS_UID, "generation": 2 },
        "spec": { "replicas": 2, "selector": { "matchLabels": { "app": "db" } },
                  "template": { "metadata": { "labels": { "app": "db" } },
                                "spec": { "containers": [ { "name": "db", "image": "db:8" } ] } } },
        "status": { "observedGeneration": 2, "currentRevision": "db-7", "updateRevision": "db-8" }
    })
}

fn controller_revision(revision: u64, data: Value) -> Value {
    json!({
        "metadata": { "name": format!("db-{revision}"), "namespace": "shop",
                      "ownerReferences": [ { "apiVersion": "apps/v1", "kind": "StatefulSet", "name": "db",
                                             "uid": STS_UID, "controller": true } ] },
        "revision": revision,
        "data": data
    })
}

fn sts_fake(revisions: Vec<Value>) -> Fake {
    fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/statefulsets/db",
            json_reply("200 OK", &live_sts()),
        ),
        (
            "GET /apis/apps/v1/namespaces/shop/controllerrevisions",
            json_reply(
                "200 OK",
                &json!({ "apiVersion": "apps/v1", "kind": "ControllerRevisionList", "metadata": {}, "items": revisions }),
            ),
        ),
        (
            "PATCH /apis/apps/v1/namespaces/shop/statefulsets/db",
            json_reply("200 OK", &live_sts()),
        ),
    ])
}

#[tokio::test]
async fn undo_statefulset_uses_only_spec_template_of_the_controller_revision() {
    let data = json!({ "spec": { "template": { "$patch": "replace",
        "metadata": { "labels": { "app": "db" } },
        "spec": { "containers": [ { "name": "db", "image": "db:7" } ] } } } });
    let fake = sts_fake(vec![controller_revision(7, data)]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(
        &session,
        &conn,
        "w1",
        &prep(sts_ref(), MutationAction::Undo { revision: 7 }),
    )
    .await;
    assert_eq!(plan.kind, "StatefulSet");
    assert!(fake.seen().iter().any(|s| s.path() == CR_PATH));
    let dry = writes(&fake).pop().expect("dry-run");
    assert_eq!((dry.path(), dry.content_type.as_str()), (STS_PATH, JSON_PATCH));
    assert_eq!(
        body_json(&dry),
        json!([
            { "op": "test", "path": "/metadata/uid", "value": STS_UID },
            { "op": "replace", "path": "/spec/template", "value": {
                "metadata": { "labels": { "app": "db" } },
                "spec": { "containers": [ { "name": "db", "image": "db:7" } ] } } }
        ]),
        "the `$patch` directive must not be forwarded"
    );
}

#[tokio::test]
async fn undo_rejects_controller_revision_data_outside_spec_template() {
    let template_only = json!({ "template": { "$patch": "replace",
        "spec": { "containers": [ { "name": "db", "image": "db:7" } ] } } });
    let poisoned = [
        // extra spec field
        json!({ "spec": { "replicas": 0, "template": template_only["template"].clone() } }),
        // extra top-level key
        json!({ "metadata": { "labels": { "x": MARKER } },
                "spec": { "template": template_only["template"].clone() } }),
        // no template at all
        json!({ "spec": { "paused": true } }),
        // not an object
        json!("replace-everything"),
    ];
    // Positive control: the same revision with clean data prepares fine.
    let clean = json!({ "spec": { "template": template_only["template"].clone() } });
    let fake = sts_fake(vec![controller_revision(7, clean)]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let ok = session
        .prepare(
            &conn,
            owner("w1"),
            &prep(sts_ref(), MutationAction::Undo { revision: 7 }),
            T,
        )
        .await;
    assert!(ok.is_ok(), "clean revision data must prepare: {ok:?}");
    for data in poisoned {
        let fake = sts_fake(vec![controller_revision(7, data)]);
        let conn = arc_conn(fake.port);
        let session = MutationSession::new();
        let err = session
            .prepare(
                &conn,
                owner("w1"),
                &prep(sts_ref(), MutationAction::Undo { revision: 7 }),
                T,
            )
            .await
            .unwrap_err();
        assert!(!format!("{err:?} {err}").contains(MARKER), "cluster text echoed");
        assert!(
            writes(&fake).is_empty(),
            "poisoned revision data must never be sent"
        );
        assert!(session.is_empty());
    }
}

#[tokio::test]
async fn undo_list_is_bounded() {
    let huge = vec![b' '; 9 * 1024 * 1024];
    let fake = fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(false)),
        ),
        (
            "GET /apis/apps/v1/namespaces/shop/replicasets",
            raw_reply("200 OK", huge),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let err = session
        .prepare(
            &conn,
            owner("w1"),
            &prep(deploy_ref(), MutationAction::Undo { revision: 2 }),
            T,
        )
        .await;
    match err {
        Err(K8xError::K8s { reason, .. }) => assert_eq!(reason, "response too large"),
        other => panic!("expected `response too large`, got {other:?}"),
    }
    assert!(writes(&fake).is_empty());
}

#[tokio::test]
async fn undo_and_cordon_tickets_reuse_the_cs12_binding() {
    let fake = deploy_undo_fake(false);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(
        &session,
        &conn,
        "w1",
        &prep(deploy_ref(), MutationAction::Undo { revision: 1 }),
    )
    .await;
    let before = fake.seen().len();
    // Another window cannot execute w1's ticket; the refusal sends nothing and keeps it.
    let err = session
        .execute(&conn, "w2", &exec_req(&plan.confirm_id), T)
        .await
        .unwrap_err();
    match &err {
        K8xError::IpcValidation(msg) => assert!(msg.contains("confirm"), "{msg}"),
        other => panic!("expected IpcValidation, got {other:?}"),
    }
    assert_eq!(fake.seen().len(), before);
    assert_eq!(session.len(), 1);
    // Closing the window drops the ticket.
    assert_eq!(session.close_window("w1"), 1);
    assert!(
        session
            .execute(&conn, "w1", &exec_req(&plan.confirm_id), T)
            .await
            .is_err()
    );

    // Cordon tickets count against the same per-window cap (4) as every other action.
    let fake = node_fake(false);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    for _ in 0..6 {
        prepare_ok(&session, &conn, "w1", &prep(node_ref(), MutationAction::Cordon)).await;
    }
    assert_eq!(session.len(), 4);
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1, `just it`) — NOT smoke-checked by the planner; a fix
// commit is allowed if a kubectl detail is wrong, the assertions stay.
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

async fn e2e_conn() -> Arc<ClusterConnection> {
    Arc::new(
        ClusterConnection::connect(None)
            .await
            .expect("kind cluster reachable via KUBECONFIG set by `just it`"),
    )
}

/// Reverts the cordon even when an assertion fails.
struct UncordonOnDrop(String);

impl Drop for UncordonOnDrop {
    fn drop(&mut self) {
        let _ = std::process::Command::new("kubectl")
            .args(["--request-timeout=20s", "uncordon", &self.0])
            .output();
    }
}

#[tokio::test]
async fn e2e_kind_workload_cordon_uncordon_round_trip() {
    if !e2e() {
        eprintln!("skipping: K8X_E2E not set");
        return;
    }
    let node = kubectl(&["get", "nodes", "-o", "jsonpath={.items[0].metadata.name}"]);
    let _revert = UncordonOnDrop(node.clone());
    let conn = e2e_conn().await;
    let session = MutationSession::new();
    let target = gvr("", "v1", "nodes", None, &node);
    let owner = ManifestOwner {
        window_label: "main".into(),
        cluster_id: "kind".into(),
    };
    let unschedulable = || kubectl(&["get", "node", &node, "-o", "jsonpath={.spec.unschedulable}"]);

    let plan = session
        .prepare(
            &conn,
            owner.clone(),
            &prep(target.clone(), MutationAction::Cordon),
            T,
        )
        .await
        .expect("prepare cordon");
    assert_eq!(unschedulable(), "", "dry-run must not cordon");
    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect("cordon");
    assert_eq!(unschedulable(), "true");

    let plan = session
        .prepare(&conn, owner, &prep(target, MutationAction::Uncordon), T)
        .await
        .expect("prepare uncordon");
    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect("uncordon");
    assert!(matches!(unschedulable().as_str(), "" | "false"));
}

#[tokio::test]
async fn e2e_kind_workload_undo_deployment() {
    if !e2e() {
        eprintln!("skipping: K8X_E2E not set");
        return;
    }
    let ns = "k8x-e2e-undo";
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
        "create",
        "deployment",
        "api",
        "--image=registry.k8s.io/pause:3.10",
        "--replicas=0",
    ]);
    kubectl(&[
        "-n",
        ns,
        "set",
        "image",
        "deployment/api",
        "pause=registry.k8s.io/pause:3.9",
    ]);
    let conn = e2e_conn().await;
    let target = gvr("apps", "v1", "deployments", Some(ns), "api");
    // Wait for the controller to record two revisions.
    let mut history = None;
    for _ in 0..40 {
        if let Ok(h) = k8x_kube::rollout::rollout_history(&conn, &target, T).await
            && h.revisions.len() >= 2
        {
            history = Some(h);
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    let history = history.expect("two revisions recorded");
    let first = history.revisions.last().expect("oldest").revision;
    let session = MutationSession::new();
    let owner = ManifestOwner {
        window_label: "main".into(),
        cluster_id: "kind".into(),
    };
    let plan = session
        .prepare(
            &conn,
            owner,
            &prep(target, MutationAction::Undo { revision: first }),
            T,
        )
        .await
        .expect("prepare undo");
    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect("undo");
    let image = kubectl(&[
        "-n",
        ns,
        "get",
        "deployment",
        "api",
        "-o",
        "jsonpath={.spec.template.spec.containers[0].image}",
    ]);
    assert_eq!(image, "registry.k8s.io/pause:3.10");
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
