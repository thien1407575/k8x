//! CS-12-1 acceptance tests — confirmed mutations (delete / scale / rollout
//! restart), RBAC preflight via SelfSubjectAccessReview, single-use confirm
//! tickets, wire shapes and error hygiene
//! (openspec/changes/cs-12-mutations/design.md §3.1, module contract in
//! `crates/k8x-kube/src/mutation.rs`). Planner-owned — READ-ONLY for
//! implementers.
//!
//! No cluster needed except `e2e_kind_mutation_*` (`K8X_E2E=1`, `just it`).

mod support;

use std::sync::Arc;
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::manifest::{ManifestOwner, ResourceRef};
use k8x_kube::mutation::{
    ACCESS_TIMEOUT, Access, CONFIRM_ID_PREFIX, CONFIRM_TTL, CONFIRMS_CAP, CONFIRMS_PER_WINDOW_CAP,
    FIELD_MANAGER, MAX_CONFIRM_ID_LEN, MAX_MUTATION_GET_BYTES, MAX_SCALE_REPLICAS, MAX_SSAR_RESPONSE_BYTES,
    MUTATION_TIMEOUT, MutationAccess, MutationAction, MutationDone, MutationExecuteRequest, MutationKind,
    MutationLimits, MutationPlan, MutationPrepareRequest, MutationSession, OBJECT_CHANGED_HINT, OwnerSummary,
    RESTARTABLE, RESTARTED_AT_ANNOTATION, SCALABLE, mutation_access, supports, supports_force_delete,
};
use serde_json::{Value, json};
use support::{Fake, Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS12";
const T: Duration = Duration::from_secs(5);
const SSAR_PATH: &str = "/apis/authorization.k8s.io/v1/selfsubjectaccessreviews";
const POD_PATH: &str = "/api/v1/namespaces/shop/pods/web-0";
const DEPLOY_PATH: &str = "/apis/apps/v1/namespaces/shop/deployments/api";
const SCALE_PATH: &str = "/apis/apps/v1/namespaces/shop/deployments/api/scale";
const POD_UID: &str = "0b5e0e1c-0000-4000-8000-0000000000a1";
const DEPLOY_UID: &str = "0b5e0e1c-0000-4000-8000-0000000000d1";
const DRY_QUERY: &str = "dryRun=All&fieldManager=k8x";
const EXEC_QUERY: &str = "fieldManager=k8x";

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

fn pod_ref() -> ResourceRef {
    gvr("", "v1", "pods", Some("shop"), "web-0")
}

fn deploy_ref() -> ResourceRef {
    gvr("apps", "v1", "deployments", Some("shop"), "api")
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

/// Live pod managed by a ReplicaSet (`data`-like content carries MARKER).
fn live_pod(terminating: bool) -> Value {
    let mut pod = json!({
        "apiVersion": "v1",
        "kind": "Pod",
        "metadata": {
            "name": "web-0",
            "namespace": "shop",
            "uid": POD_UID,
            "resourceVersion": "77",
            "annotations": { "note": MARKER },
            "ownerReferences": [
                { "apiVersion": "apps/v1", "kind": "ReplicaSet", "name": "web-7d9f8b6c4", "uid": "rs-uid", "controller": true },
                { "apiVersion": "v1", "kind": "ConfigMap", "name": "not-the-controller", "uid": "x" }
            ]
        },
        "spec": { "containers": [ { "name": "app", "image": "registry.k8s.io/pause:3.10", "env": [ { "name": "TOKEN", "value": MARKER } ] } ] },
        "status": { "phase": "Running" }
    });
    if terminating {
        pod["metadata"]["deletionTimestamp"] = json!("2026-11-15T10:00:00Z");
    }
    pod
}

fn live_deploy(replicas: u32, paused: bool) -> Value {
    json!({
        "apiVersion": "apps/v1",
        "kind": "Deployment",
        "metadata": { "name": "api", "namespace": "shop", "uid": DEPLOY_UID, "resourceVersion": "900", "generation": 4 },
        "spec": {
            "replicas": replicas,
            "paused": paused,
            "selector": { "matchLabels": { "app": "api" } },
            "template": { "metadata": { "labels": { "app": "api" } }, "spec": { "containers": [ { "name": "app", "image": "x" } ] } }
        },
        "status": { "replicas": replicas }
    })
}

fn scale_reply(replicas: u32) -> Value {
    json!({
        "apiVersion": "autoscaling/v1",
        "kind": "Scale",
        "metadata": { "name": "api", "namespace": "shop", "uid": DEPLOY_UID },
        "spec": { "replicas": replicas },
        "status": { "replicas": 3 }
    })
}

fn ssar(allowed: bool) -> Reply {
    json_reply(
        "201 Created",
        &json!({
            "apiVersion": "authorization.k8s.io/v1",
            "kind": "SelfSubjectAccessReview",
            "spec": {},
            "status": { "allowed": allowed, "reason": MARKER }
        }),
    )
}

fn pod_fake(delete: Reply) -> Fake {
    fake_api(vec![
        (
            "GET /api/v1/namespaces/shop/pods/web-0",
            json_reply("200 OK", &live_pod(false)),
        ),
        ("DELETE /api/v1/namespaces/shop/pods/web-0", delete),
    ])
}

fn deploy_fake(replicas: u32, paused: bool) -> Fake {
    fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(replicas, paused)),
        ),
        (
            "PATCH /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(replicas, paused)),
        ),
        (
            "PATCH /apis/apps/v1/namespaces/shop/deployments/api/scale",
            json_reply("200 OK", &scale_reply(5)),
        ),
    ])
}

fn body_json(seen: &support::Seen) -> Value {
    serde_json::from_str(&seen.body).unwrap_or(Value::Null)
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8s error, got {other:?}"),
    }
}

fn assert_validation(err: &K8xError, field: &str) {
    match err {
        K8xError::IpcValidation(msg) => assert!(msg.contains(field), "message must name `{field}`: {msg}"),
        other => panic!("expected IpcValidation naming `{field}`, got {other:?}"),
    }
}

fn assert_no_marker(text: &str) {
    assert!(!text.contains(MARKER), "server text leaked: {text}");
}

/// `YYYY-MM-DDTHH:MM:SSZ` (UTC, seconds — kubectl's RFC 3339 form).
fn is_rfc3339_utc_seconds(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 20
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            10 => *c == b'T',
            13 | 16 => *c == b':',
            19 => *c == b'Z',
            _ => c.is_ascii_digit(),
        })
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
fn frozen_constants_and_wire_shapes() {
    assert_eq!(MUTATION_TIMEOUT, Duration::from_secs(15));
    assert_eq!(ACCESS_TIMEOUT, Duration::from_secs(10));
    assert_eq!(MAX_MUTATION_GET_BYTES, 4 * 1024 * 1024);
    assert_eq!(MAX_SSAR_RESPONSE_BYTES, 64 * 1024);
    assert_eq!(MAX_SCALE_REPLICAS, 1000);
    assert_eq!(FIELD_MANAGER, "k8x");
    assert_eq!(RESTARTED_AT_ANNOTATION, "kubectl.kubernetes.io/restartedAt");
    assert_eq!(CONFIRM_ID_PREFIX, "c-");
    assert_eq!(MAX_CONFIRM_ID_LEN, 64);
    assert_eq!(CONFIRM_TTL, Duration::from_secs(120));
    assert_eq!((CONFIRMS_PER_WINDOW_CAP, CONFIRMS_CAP), (4, 16));
    assert_eq!(
        SCALABLE.map(|g| g.2),
        ["deployments", "statefulsets", "replicasets"]
    );
    assert_eq!(
        RESTARTABLE.map(|g| g.2),
        ["deployments", "statefulsets", "daemonsets"]
    );

    assert_eq!(
        serde_json::to_value(MutationAction::Delete).unwrap(),
        json!({"type": "delete"})
    );
    assert_eq!(
        serde_json::to_value(MutationAction::Scale { replicas: 3 }).unwrap(),
        json!({"type": "scale", "replicas": 3})
    );
    assert_eq!(
        serde_json::to_value(MutationAction::Restart).unwrap(),
        json!({"type": "restart"})
    );
    assert_eq!(MutationAction::Scale { replicas: 1 }.kind(), MutationKind::Scale);
    let access = MutationAccess {
        delete: Access::Allowed,
        scale: Access::Denied,
        restart: Access::NotApplicable,
    };
    assert_eq!(
        serde_json::to_value(access).unwrap(),
        json!({"delete": "allowed", "scale": "denied", "restart": "notApplicable"})
    );
    assert_eq!(serde_json::to_value(Access::Unknown).unwrap(), json!("unknown"));

    let req: MutationPrepareRequest = serde_json::from_value(json!({
        "clusterId": "kind",
        "target": {"group": "apps", "version": "v1", "resource": "deployments", "namespace": "shop", "name": "api"},
        "action": {"type": "scale", "replicas": 2}
    }))
    .unwrap();
    assert_eq!(req.action, MutationAction::Scale { replicas: 2 });
    // Context / kubeconfig smuggling and unknown action types are refused (serde
    // ignores extra keys on the parameterless `delete`/`restart` variants —
    // nothing reads them; design §3.1).
    for bad in [
        json!({"clusterId": "kind", "context": "prod", "target": {"group": "", "version": "v1", "resource": "pods", "namespace": "a", "name": "b"}, "action": {"type": "delete"}}),
        json!({"clusterId": "kind", "target": {"group": "", "version": "v1", "resource": "pods", "namespace": "a", "name": "b"}, "action": {"type": "kill"}}),
    ] {
        assert!(serde_json::from_value::<MutationPrepareRequest>(bad).is_err());
    }
    assert!(
        serde_json::from_value::<MutationExecuteRequest>(
            json!({"clusterId": "k", "confirmId": "c-1", "replicas": 9})
        )
        .is_err()
    );

    let plan = MutationPlan {
        confirm_id: "c-1".into(),
        action: MutationAction::Delete,
        kind: "Pod".into(),
        namespace: "shop".into(),
        name: "web-0".into(),
        controller: Some(OwnerSummary {
            kind: "ReplicaSet".into(),
            name: "web-1".into(),
        }),
        current_replicas: None,
        terminating: false,
        expires_in_secs: 120,
    };
    let v = serde_json::to_value(&plan).unwrap();
    for key in [
        "confirmId",
        "action",
        "kind",
        "namespace",
        "name",
        "controller",
        "currentReplicas",
        "terminating",
        "expiresInSecs",
    ] {
        assert!(v.get(key).is_some(), "plan key {key}");
    }
    let done = MutationDone {
        action: MutationAction::Restart,
        namespace: "shop".into(),
        name: "api".into(),
    };
    assert_eq!(
        serde_json::to_value(done).unwrap(),
        json!({"action": {"type": "restart"}, "namespace": "shop", "name": "api"})
    );
}

#[test]
fn supports_matrix() {
    use MutationKind::{Delete, Restart, Scale};
    let all = |t: &ResourceRef| [supports(t, Delete), supports(t, Scale), supports(t, Restart)];
    assert_eq!(all(&pod_ref()), [true, false, false]);
    assert_eq!(all(&deploy_ref()), [true, true, true]);
    assert_eq!(
        all(&gvr("apps", "v1", "statefulsets", Some("s"), "db")),
        [true, true, true]
    );
    assert_eq!(
        all(&gvr("apps", "v1", "replicasets", Some("s"), "rs")),
        [true, true, false]
    );
    assert_eq!(
        all(&gvr("apps", "v1", "daemonsets", Some("s"), "ds")),
        [true, false, true]
    );
    assert_eq!(
        all(&gvr("", "v1", "configmaps", Some("s"), "cm")),
        [true, false, false]
    );
    assert_eq!(
        all(&gvr("example.com", "v1", "widgets", Some("s"), "w")),
        [true, false, false]
    );
    // Lookalike groups/versions are not scalable/restartable.
    assert_eq!(
        all(&gvr("extensions", "v1beta1", "deployments", Some("s"), "d")),
        [true, false, false]
    );
    assert_eq!(
        all(&gvr("apps", "v1beta2", "deployments", Some("s"), "d")),
        [true, false, false]
    );
    // Cluster-scoped targets (nodes, namespaces, CRDs, PVs) support nothing.
    assert_eq!(
        all(&gvr("", "v1", "namespaces", None, "shop")),
        [false, false, false]
    );
    assert_eq!(all(&gvr("", "v1", "nodes", None, "n1")), [false, false, false]);
    assert_eq!(
        all(&gvr("apps", "v1", "deployments", None, "api")),
        [false, false, false]
    );
}

// ---------------------------------------------------------------------------
// Validation: refused before any request
// ---------------------------------------------------------------------------

#[tokio::test]
async fn prepare_validation_refuses_before_any_request() {
    let fake = fake_api(vec![]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let cases: Vec<(MutationPrepareRequest, &str)> = vec![
        (
            prep(
                gvr("", "v1", "pods", Some("shop"), "a/../../secrets/x"),
                MutationAction::Delete,
            ),
            "name",
        ),
        (
            prep(
                gvr("", "v1", "pods", Some("Shop"), "web-0"),
                MutationAction::Delete,
            ),
            "namespace",
        ),
        (
            prep(gvr("", "v1", "pods", None, "web-0"), MutationAction::Delete),
            "namespace",
        ),
        (
            prep(gvr("", "v1", "namespaces", None, "shop"), MutationAction::Delete),
            "namespace",
        ),
        (prep(pod_ref(), MutationAction::Scale { replicas: 2 }), "action"),
        (prep(pod_ref(), MutationAction::Restart), "action"),
        (
            prep(
                gvr("apps", "v1", "replicasets", Some("shop"), "rs"),
                MutationAction::Restart,
            ),
            "action",
        ),
        (
            prep(
                deploy_ref(),
                MutationAction::Scale {
                    replicas: MAX_SCALE_REPLICAS + 1,
                },
            ),
            "replicas",
        ),
        (
            MutationPrepareRequest {
                cluster_id: "  ".into(),
                ..prep(pod_ref(), MutationAction::Delete)
            },
            "clusterId",
        ),
    ];
    for (req, field) in &cases {
        let err = req.validate().expect_err("validate must refuse");
        assert_validation(&err, field);
        let err = session
            .prepare(&conn, owner("main"), req, T)
            .await
            .expect_err("prepare must refuse");
        assert_validation(&err, field);
    }
    // Owner cluster mismatch: the request names another cluster than the window's.
    let req = MutationPrepareRequest {
        cluster_id: "prod".into(),
        ..prep(pod_ref(), MutationAction::Delete)
    };
    let err = session
        .prepare(&conn, owner("main"), &req, T)
        .await
        .expect_err("foreign cluster");
    assert_validation(&err, "clusterId");
    assert!(
        prep(deploy_ref(), MutationAction::Scale { replicas: 0 })
            .validate()
            .is_ok()
    );
    assert!(
        prep(
            deploy_ref(),
            MutationAction::Scale {
                replicas: MAX_SCALE_REPLICAS
            }
        )
        .validate()
        .is_ok()
    );
    assert!(fake.seen().is_empty(), "nothing may be sent: {:?}", fake.seen());
    assert!(session.is_empty());
}

// ---------------------------------------------------------------------------
// RBAC preflight (SelfSubjectAccessReview)
// ---------------------------------------------------------------------------

fn resource_attributes(fake: &Fake) -> Vec<Value> {
    let mut attrs: Vec<Value> = fake
        .seen()
        .iter()
        .map(|s| {
            assert_eq!(s.method, "POST");
            assert_eq!(s.path(), SSAR_PATH);
            let body = body_json(s);
            assert_eq!(body["kind"], "SelfSubjectAccessReview");
            assert_eq!(body["apiVersion"], "authorization.k8s.io/v1");
            body["spec"]["resourceAttributes"].clone()
        })
        .collect();
    attrs.sort_by_key(|a| a.to_string());
    attrs
}

#[tokio::test]
async fn access_pod_sends_one_exact_ssar() {
    let fake = fake_api(vec![(SSAR_PATH, ssar(true))]);
    let conn = conn_for(fake.port);
    let access = mutation_access(&conn, &pod_ref(), T).await.expect("access");
    assert_eq!(
        access,
        MutationAccess {
            delete: Access::Allowed,
            scale: Access::NotApplicable,
            restart: Access::NotApplicable
        }
    );
    let attrs = resource_attributes(&fake);
    assert_eq!(attrs.len(), 1);
    let a = &attrs[0];
    assert_eq!(a["verb"], "delete");
    assert_eq!(a["resource"], "pods");
    assert_eq!(a["namespace"], "shop");
    assert_eq!(a["name"], "web-0");
    assert!(a.get("group").is_none_or(|g| g == ""), "core group: {a}");
    assert!(
        a.get("subresource").is_none_or(|s| s == ""),
        "no subresource: {a}"
    );
}

#[tokio::test]
async fn access_deployment_reviews_delete_scale_subresource_and_patch() {
    let fake = fake_api(vec![(SSAR_PATH, ssar(false))]);
    let conn = conn_for(fake.port);
    let access = mutation_access(&conn, &deploy_ref(), T).await.expect("access");
    assert_eq!(
        access,
        MutationAccess {
            delete: Access::Denied,
            scale: Access::Denied,
            restart: Access::Denied
        }
    );
    let attrs = resource_attributes(&fake);
    assert_eq!(attrs.len(), 3, "{attrs:?}");
    let pick = |verb: &str, sub: &str| {
        attrs
            .iter()
            .find(|a| {
                a["verb"] == verb && a.get("subresource").map_or("", |s| s.as_str().unwrap_or("")) == sub
            })
            .unwrap_or_else(|| panic!("missing SSAR {verb} {sub}: {attrs:?}"))
            .clone()
    };
    for a in [pick("delete", ""), pick("patch", "scale"), pick("patch", "")] {
        assert_eq!(a["group"], "apps");
        assert_eq!(a["resource"], "deployments");
        assert_eq!(a["namespace"], "shop");
        assert_eq!(a["name"], "api");
    }
}

#[tokio::test]
async fn access_review_failures_are_unknown_never_errors() {
    // 500, an undecodable body and an over-cap body: each review is Unknown.
    let big = format!(
        "{{\"status\":{{\"allowed\":false,\"reason\":\"{}\"}}}}",
        "x".repeat(MAX_SSAR_RESPONSE_BYTES + 1)
    );
    for reply in [
        status_reply("500 Internal Server Error", 500, "InternalError", MARKER),
        raw_reply("201 Created", b"{not json".to_vec()),
        raw_reply("201 Created", big.into_bytes()),
        json_reply("201 Created", &json!({"status": {}})),
    ] {
        let fake = fake_api(vec![(SSAR_PATH, reply)]);
        let conn = conn_for(fake.port);
        let access = mutation_access(&conn, &pod_ref(), T)
            .await
            .expect("fail-open, not Err");
        assert_eq!(access.delete, Access::Unknown);
        assert_eq!(access.scale, Access::NotApplicable);
    }
    // A hung API server: bounded by the timeout, still Unknown.
    let fake = fake_api(vec![(SSAR_PATH, Reply::Hang)]);
    let conn = conn_for(fake.port);
    let started = std::time::Instant::now();
    let access = mutation_access(&conn, &pod_ref(), Duration::from_millis(300))
        .await
        .expect("fail-open on timeout");
    assert_eq!(access.delete, Access::Unknown);
    assert!(started.elapsed() < Duration::from_secs(5));
    // Invalid / cluster-scoped targets are validation errors with zero requests.
    let fake = fake_api(vec![(SSAR_PATH, ssar(true))]);
    let conn = conn_for(fake.port);
    let err = mutation_access(&conn, &gvr("", "v1", "nodes", None, "n1"), T)
        .await
        .expect_err("cluster-scoped");
    assert_validation(&err, "namespace");
    let err = mutation_access(&conn, &gvr("", "v1", "pods", Some("shop"), "../x"), T)
        .await
        .expect_err("bad name");
    assert_validation(&err, "name");
    assert!(fake.seen().is_empty());
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

#[tokio::test]
async fn prepare_delete_pod_reads_then_dry_runs_with_uid_precondition() {
    let fake = pod_fake(json_reply("200 OK", &live_pod(false)));
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(&session, &conn, "main", &prep(pod_ref(), MutationAction::Delete)).await;
    assert!(plan.confirm_id.starts_with(CONFIRM_ID_PREFIX));
    assert!(plan.confirm_id.len() <= MAX_CONFIRM_ID_LEN);
    assert_eq!(plan.action, MutationAction::Delete);
    assert_eq!(
        (plan.kind.as_str(), plan.namespace.as_str(), plan.name.as_str()),
        ("Pod", "shop", "web-0")
    );
    assert_eq!(
        plan.controller,
        Some(OwnerSummary {
            kind: "ReplicaSet".into(),
            name: "web-7d9f8b6c4".into()
        })
    );
    assert_eq!(plan.current_replicas, None);
    assert!(!plan.terminating);
    assert_eq!(plan.expires_in_secs, 120);
    assert_eq!(session.len(), 1);

    let seen = fake.seen();
    assert_eq!(seen.len(), 2, "one GET then one dry-run DELETE: {seen:?}");
    assert_eq!((seen[0].method.as_str(), seen[0].path()), ("GET", POD_PATH));
    assert_eq!((seen[1].method.as_str(), seen[1].path()), ("DELETE", POD_PATH));
    assert!(
        seen[1].content_type.starts_with("application/json"),
        "{}",
        seen[1].content_type
    );
    let body = body_json(&seen[1]);
    assert_eq!(body["dryRun"], json!(["All"]), "{body}");
    assert_eq!(body["propagationPolicy"], "Background");
    assert_eq!(body["preconditions"]["uid"], POD_UID);
    assert!(
        body.get("gracePeriodSeconds").is_none_or(Value::is_null),
        "no force/grace override: {body}"
    );
    assert_no_marker(&format!("{plan:?}"));
    assert_no_marker(&serde_json::to_string(&plan).unwrap());
}

#[tokio::test]
async fn prepare_marks_a_terminating_object() {
    let fake = fake_api(vec![
        (
            "GET /api/v1/namespaces/shop/pods/web-0",
            json_reply("200 OK", &live_pod(true)),
        ),
        (
            "DELETE /api/v1/namespaces/shop/pods/web-0",
            json_reply("200 OK", &live_pod(true)),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(&session, &conn, "main", &prep(pod_ref(), MutationAction::Delete)).await;
    assert!(plan.terminating);
}

#[tokio::test]
async fn execute_delete_sends_the_reviewed_request_once_without_dry_run() {
    let fake = pod_fake(json_reply("200 OK", &live_pod(false)));
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(&session, &conn, "main", &prep(pod_ref(), MutationAction::Delete)).await;
    let done = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect("execute");
    assert_eq!(
        done,
        MutationDone {
            action: MutationAction::Delete,
            namespace: "shop".into(),
            name: "web-0".into()
        }
    );
    let seen = fake.seen();
    assert_eq!(seen.len(), 3);
    assert_eq!((seen[2].method.as_str(), seen[2].path()), ("DELETE", POD_PATH));
    assert!(!seen[2].query().contains("dryRun"), "{}", seen[2].target);
    let mut dry = body_json(&seen[1]);
    let real = body_json(&seen[2]);
    assert!(
        real.get("dryRun").is_none_or(|d| d.is_null() || d == &json!([])),
        "{real}"
    );
    // Same request apart from the dry-run flag (uid precondition included).
    if let Some(o) = dry.as_object_mut() {
        o.remove("dryRun");
    }
    let mut real_clean = real.clone();
    if let Some(o) = real_clean.as_object_mut() {
        o.remove("dryRun");
    }
    assert_eq!(real_clean, dry);
    assert_eq!(real["preconditions"]["uid"], POD_UID);
    // Single use: a second execute is refused with zero requests.
    let err = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect_err("consumed");
    assert_validation(&err, "confirm");
    assert_eq!(fake.seen().len(), 3);
    assert!(session.is_empty());
}

#[tokio::test]
async fn secret_delete_never_reads_values() {
    let secret = json!({
        "apiVersion": "v1", "kind": "Secret",
        "metadata": { "name": "db", "namespace": "shop", "uid": "s-uid", "annotations": { "kubectl.kubernetes.io/last-applied-configuration": MARKER } },
        "data": { "password": MARKER }, "stringData": { "p": MARKER }
    });
    let fake = fake_api(vec![
        (
            "GET /api/v1/namespaces/shop/secrets/db",
            json_reply("200 OK", &secret),
        ),
        (
            "DELETE /api/v1/namespaces/shop/secrets/db",
            json_reply("200 OK", &secret),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(
        &session,
        &conn,
        "main",
        &prep(
            gvr("", "v1", "secrets", Some("shop"), "db"),
            MutationAction::Delete,
        ),
    )
    .await;
    assert_eq!(plan.kind, "Secret");
    assert_no_marker(&format!("{plan:?} {session:?}"));
    assert_no_marker(&serde_json::to_string(&plan).unwrap());
    let body = body_json(&fake.seen()[1]);
    assert_no_marker(&body.to_string());
    assert_eq!(body["preconditions"]["uid"], "s-uid");
}

// ---------------------------------------------------------------------------
// Force delete (maintainer ruling 2026-11-15): pods only, grace period 0
// ---------------------------------------------------------------------------

#[test]
fn force_delete_wire_kind_and_pods_only_matrix() {
    assert_eq!(
        serde_json::to_value(MutationAction::ForceDelete).unwrap(),
        json!({"type": "forceDelete"})
    );
    let back: MutationAction = serde_json::from_value(json!({"type": "forceDelete"})).unwrap();
    assert_eq!(back, MutationAction::ForceDelete);
    assert_eq!(MutationAction::ForceDelete.kind(), MutationKind::Delete);
    assert_ne!(MutationAction::ForceDelete, MutationAction::Delete);
    assert!(supports_force_delete(&pod_ref()));
    for not_pod in [
        deploy_ref(),
        gvr("", "v1", "configmaps", Some("shop"), "cm"),
        gvr("", "v1", "secrets", Some("shop"), "db"),
        gvr("example.com", "v1", "pods", Some("shop"), "lookalike"),
        gvr("", "v1beta1", "pods", Some("shop"), "lookalike"),
        gvr("", "v1", "pods", None, "web-0"),
        gvr("", "v1", "nodes", None, "n1"),
    ] {
        assert!(!supports_force_delete(&not_pod), "{not_pod:?}");
    }
    assert!(prep(pod_ref(), MutationAction::ForceDelete).validate().is_ok());
}

#[tokio::test]
async fn force_delete_of_a_non_pod_is_refused_before_any_request() {
    let fake = fake_api(vec![]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    for target in [
        deploy_ref(),
        gvr("", "v1", "configmaps", Some("shop"), "cm"),
        gvr("", "v1", "pods", None, "web-0"),
    ] {
        let req = prep(target, MutationAction::ForceDelete);
        assert_validation(&req.validate().expect_err("validate must refuse"), "action");
        let err = session
            .prepare(&conn, owner("main"), &req, T)
            .await
            .expect_err("prepare must refuse");
        assert_validation(&err, "action");
    }
    assert!(fake.seen().is_empty(), "zero requests: {:?}", fake.seen());
    assert!(session.is_empty());
}

#[tokio::test]
async fn prepare_force_delete_dry_runs_grace_zero_with_uid_precondition() {
    let fake = pod_fake(json_reply("200 OK", &live_pod(false)));
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(
        &session,
        &conn,
        "main",
        &prep(pod_ref(), MutationAction::ForceDelete),
    )
    .await;
    assert_eq!(plan.action, MutationAction::ForceDelete);
    assert_eq!(session.len(), 1);
    let seen = fake.seen();
    assert_eq!(seen.len(), 2, "one GET then one dry-run DELETE: {seen:?}");
    assert_eq!((seen[1].method.as_str(), seen[1].path()), ("DELETE", POD_PATH));
    let body = body_json(&seen[1]);
    assert_eq!(body["dryRun"], json!(["All"]), "{body}");
    assert_eq!(body["gracePeriodSeconds"], json!(0), "{body}");
    assert_eq!(body["propagationPolicy"], "Background");
    assert_eq!(body["preconditions"]["uid"], POD_UID);
}

#[tokio::test]
async fn the_force_flag_is_bound_to_the_ticket() {
    let fake = pod_fake(json_reply("200 OK", &live_pod(false)));
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let normal = prepare_ok(&session, &conn, "main", &prep(pod_ref(), MutationAction::Delete)).await;
    let force = prepare_ok(
        &session,
        &conn,
        "main",
        &prep(pod_ref(), MutationAction::ForceDelete),
    )
    .await;
    assert_ne!(normal.confirm_id, force.confirm_id);
    // execute carries only the ticket id: a normal ticket cannot become force.
    let done = session
        .execute(&conn, "main", &exec_req(&normal.confirm_id), T)
        .await
        .expect("execute normal");
    assert_eq!(done.action, MutationAction::Delete);
    let done = session
        .execute(&conn, "main", &exec_req(&force.confirm_id), T)
        .await
        .expect("execute force");
    assert_eq!(done.action, MutationAction::ForceDelete);
    let seen = fake.seen();
    assert_eq!(seen.len(), 6, "2 x (GET + dry-run) then 2 real DELETEs: {seen:?}");
    let (real_normal, real_force) = (body_json(&seen[4]), body_json(&seen[5]));
    for real in [&real_normal, &real_force] {
        assert!(!real.to_string().contains("dryRun\":[\"All"), "{real}");
        assert_eq!(real["preconditions"]["uid"], POD_UID);
    }
    assert!(
        real_normal.get("gracePeriodSeconds").is_none_or(Value::is_null),
        "a normal ticket never sends a grace override: {real_normal}"
    );
    assert_eq!(real_force["gracePeriodSeconds"], json!(0), "{real_force}");
    assert!(session.is_empty());
}

// ---------------------------------------------------------------------------
// Scale
// ---------------------------------------------------------------------------

#[tokio::test]
async fn scale_merge_patches_the_scale_subresource() {
    let fake = deploy_fake(3, false);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(
        &session,
        &conn,
        "main",
        &prep(deploy_ref(), MutationAction::Scale { replicas: 5 }),
    )
    .await;
    assert_eq!(plan.kind, "Deployment");
    assert_eq!(plan.current_replicas, Some(3));
    assert_eq!(plan.action, MutationAction::Scale { replicas: 5 });
    assert_eq!(plan.controller, None);

    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect("execute");
    let seen = fake.seen();
    assert_eq!(seen.len(), 3, "{seen:?}");
    assert_eq!((seen[0].method.as_str(), seen[0].path()), ("GET", DEPLOY_PATH));
    for (s, query) in [(&seen[1], DRY_QUERY), (&seen[2], EXEC_QUERY)] {
        assert_eq!((s.method.as_str(), s.path()), ("PATCH", SCALE_PATH));
        assert_eq!(s.query(), query);
        assert!(
            s.content_type.starts_with("application/merge-patch+json"),
            "{}",
            s.content_type
        );
        // cs-p1-hardening B1 (CS-12 L2): the prepared uid rides in the body
        // (apiserver answers 409 for a same-name recreated object).
        assert_eq!(
            body_json(s),
            json!({"metadata": {"uid": DEPLOY_UID}, "spec": {"replicas": 5}})
        );
    }
}

#[tokio::test]
async fn scale_to_zero_is_allowed_and_reads_current_replicas() {
    let fake = deploy_fake(2, false);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(
        &session,
        &conn,
        "main",
        &prep(deploy_ref(), MutationAction::Scale { replicas: 0 }),
    )
    .await;
    assert_eq!(plan.current_replicas, Some(2));
    assert_eq!(
        body_json(&fake.seen()[1]),
        json!({"metadata": {"uid": DEPLOY_UID}, "spec": {"replicas": 0}})
    );
}

// ---------------------------------------------------------------------------
// Rollout restart
// ---------------------------------------------------------------------------

#[tokio::test]
async fn restart_strategic_merge_patches_the_template_annotation() {
    let fake = deploy_fake(3, false);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(
        &session,
        &conn,
        "main",
        &prep(deploy_ref(), MutationAction::Restart),
    )
    .await;
    assert_eq!(plan.action, MutationAction::Restart);
    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect("execute");
    let seen = fake.seen();
    assert_eq!(seen.len(), 3, "{seen:?}");
    for (s, query) in [(&seen[1], DRY_QUERY), (&seen[2], EXEC_QUERY)] {
        assert_eq!((s.method.as_str(), s.path()), ("PATCH", DEPLOY_PATH));
        assert_eq!(s.query(), query);
        assert!(
            s.content_type
                .starts_with("application/strategic-merge-patch+json"),
            "{}",
            s.content_type
        );
    }
    let body = body_json(&seen[1]);
    let annotations = body["spec"]["template"]["metadata"]["annotations"]
        .as_object()
        .expect("annotations object");
    assert_eq!(annotations.len(), 1, "{body}");
    let stamp = annotations[RESTARTED_AT_ANNOTATION]
        .as_str()
        .expect("timestamp string");
    assert!(is_rfc3339_utc_seconds(stamp), "{stamp}");
    // cs-p1-hardening B1 (CS-12 L2): `metadata.uid` (prepared uid) + `spec` only.
    assert_eq!(body["metadata"], json!({"uid": DEPLOY_UID}), "{body}");
    assert_eq!(body.as_object().map(|o| o.len()), Some(2));
    assert_eq!(body["spec"].as_object().map(|o| o.len()), Some(1));
    // Execute sends byte-for-byte the reviewed body (same timestamp).
    assert_eq!(seen[2].body, seen[1].body);
}

#[tokio::test]
async fn restart_refuses_a_paused_deployment_after_the_get() {
    let fake = deploy_fake(3, true);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let err = session
        .prepare(
            &conn,
            owner("main"),
            &prep(deploy_ref(), MutationAction::Restart),
            T,
        )
        .await
        .expect_err("paused");
    let text = err.to_string();
    assert!(text.contains("paused"), "{text}");
    assert_eq!(fake.seen().len(), 1, "GET only: {:?}", fake.seen());
    assert!(session.is_empty());
}

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------

#[tokio::test]
async fn confirm_is_bound_to_window_cluster_and_connection() {
    let fake = pod_fake(json_reply("200 OK", &live_pod(false)));
    let conn = arc_conn(fake.port);
    let other_conn = arc_conn(fake.port); // same server, different connection identity
    let session = MutationSession::new();
    let plan = prepare_ok(&session, &conn, "main", &prep(pod_ref(), MutationAction::Delete)).await;
    let refusals = [
        session
            .execute(&conn, "other-window", &exec_req(&plan.confirm_id), T)
            .await,
        session
            .execute(
                &conn,
                "main",
                &MutationExecuteRequest {
                    cluster_id: "prod".into(),
                    confirm_id: plan.confirm_id.clone(),
                },
                T,
            )
            .await,
        session
            .execute(&other_conn, "main", &exec_req(&plan.confirm_id), T)
            .await,
        session.execute(&conn, "main", &exec_req("c-999999"), T).await,
    ];
    let mut messages = Vec::new();
    for r in refusals {
        let err = r.expect_err("refused");
        assert_validation(&err, "confirm");
        messages.push(err.to_string());
    }
    messages.dedup();
    assert_eq!(
        messages.len(),
        1,
        "one static message for every refusal: {messages:?}"
    );
    for bad in ["", "   ", &"c".repeat(MAX_CONFIRM_ID_LEN + 1)] {
        let err = session
            .execute(&conn, "main", &exec_req(bad), T)
            .await
            .expect_err("bad id");
        assert_validation(&err, "confirmId");
    }
    assert_eq!(fake.seen().len(), 2, "refusals send nothing");
    assert_eq!(session.len(), 1, "refusals keep the ticket");
    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect("the owner still can execute");
}

#[tokio::test]
async fn confirm_expiry_caps_and_cleanup() {
    let fake = pod_fake(json_reply("200 OK", &live_pod(false)));
    let conn = arc_conn(fake.port);
    let req = prep(pod_ref(), MutationAction::Delete);

    // Expired ⇒ refused, discarded, nothing sent.
    let session = MutationSession::with_limits(MutationLimits {
        confirm_ttl: Duration::ZERO,
        ..MutationLimits::default()
    });
    let plan = prepare_ok(&session, &conn, "main", &req).await;
    let before = fake.seen().len();
    let err = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect_err("expired");
    assert_validation(&err, "confirm");
    assert_eq!(fake.seen().len(), before);
    assert!(session.is_empty());

    // Per-window cap evicts the window's oldest; the total cap the process-wide oldest.
    let session = MutationSession::with_limits(MutationLimits {
        confirms_per_window: 1,
        confirms_total: 2,
        confirm_ttl: CONFIRM_TTL,
    });
    let a1 = prepare_ok(&session, &conn, "a", &req).await;
    let a2 = prepare_ok(&session, &conn, "a", &req).await;
    assert_ne!(a1.confirm_id, a2.confirm_id);
    assert_eq!(session.len(), 1);
    let b1 = prepare_ok(&session, &conn, "b", &req).await;
    let c1 = prepare_ok(&session, &conn, "c", &req).await;
    assert_eq!(session.len(), 2);
    let before = fake.seen().len();
    assert!(
        session
            .execute(&conn, "a", &exec_req(&a1.confirm_id), T)
            .await
            .is_err()
    );
    assert!(
        session
            .execute(&conn, "a", &exec_req(&a2.confirm_id), T)
            .await
            .is_err()
    );
    assert_eq!(fake.seen().len(), before, "evicted tickets send nothing");

    // close_window / close_cluster drop tickets (counts returned).
    assert_eq!(session.close_window("b"), 1);
    assert!(
        session
            .execute(&conn, "b", &exec_req(&b1.confirm_id), T)
            .await
            .is_err()
    );
    assert_eq!(session.close_cluster("kind"), 1);
    assert!(
        session
            .execute(&conn, "c", &exec_req(&c1.confirm_id), T)
            .await
            .is_err()
    );
    assert!(session.is_empty());
    assert!(!session.revoke(&c1.confirm_id));
    let d1 = prepare_ok(&session, &conn, "d", &req).await;
    assert!(session.revoke(&d1.confirm_id));
    assert!(session.is_empty());
}

// ---------------------------------------------------------------------------
// Errors: static, capped, no ticket
// ---------------------------------------------------------------------------

#[tokio::test]
async fn dry_run_errors_are_static_and_issue_no_ticket() {
    // 403 on the dry-run: RBAC hint names the verb, resource and namespace.
    let fake = pod_fake(status_reply("403 Forbidden", 403, "Forbidden", MARKER));
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let err = session
        .prepare(&conn, owner("main"), &prep(pod_ref(), MutationAction::Delete), T)
        .await
        .expect_err("forbidden");
    let (code, _, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Forbidden);
    assert!(
        hint.contains("delete") && hint.contains("pods") && hint.contains("shop"),
        "{hint}"
    );
    assert_no_marker(&err.to_string());

    // 409 (e.g. uid precondition) ⇒ static "changed" hint.
    let fake = pod_fake(status_reply("409 Conflict", 409, "Conflict", MARKER));
    let conn = arc_conn(fake.port);
    let err = session
        .prepare(&conn, owner("main"), &prep(pod_ref(), MutationAction::Delete), T)
        .await
        .expect_err("conflict");
    let (code, _, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Conflict);
    assert_eq!(hint, OBJECT_CHANGED_HINT);
    assert_no_marker(&err.to_string());

    // 422 ⇒ reason `Invalid`, no cause message.
    let fake = fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(3, false)),
        ),
        (
            "PATCH /apis/apps/v1/namespaces/shop/deployments/api/scale",
            status_reply("422 Unprocessable Entity", 422, "Invalid", MARKER),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let err = session
        .prepare(
            &conn,
            owner("main"),
            &prep(deploy_ref(), MutationAction::Scale { replicas: 4 }),
            T,
        )
        .await
        .expect_err("invalid");
    assert_eq!(k8s_parts(&err).1, "Invalid");
    assert_no_marker(&err.to_string());

    // 404 on the GET: no dry-run is sent.
    let fake = fake_api(vec![(
        "GET /api/v1/namespaces/shop/pods/web-0",
        status_reply("404 Not Found", 404, "NotFound", MARKER),
    )]);
    let conn = arc_conn(fake.port);
    let err = session
        .prepare(&conn, owner("main"), &prep(pod_ref(), MutationAction::Delete), T)
        .await
        .expect_err("not found");
    assert_eq!(k8s_parts(&err).0, K8sErrorCode::NotFound);
    assert_no_marker(&err.to_string());
    assert_eq!(fake.seen().len(), 1);
    assert!(session.is_empty(), "no ticket on any error");
}

#[tokio::test]
async fn execute_conflict_is_static_and_consumes_the_ticket() {
    // The dry-run (query `dryRun=All&…`) succeeds; the real PATCH (query
    // `fieldManager=k8x` only) is refused — exact-target routes tell them apart.
    let fake = fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(3, false)),
        ),
        (
            "PATCH /apis/apps/v1/namespaces/shop/deployments/api/scale?dryRun=All&fieldManager=k8x",
            json_reply("200 OK", &scale_reply(1)),
        ),
        (
            "PATCH /apis/apps/v1/namespaces/shop/deployments/api/scale?fieldManager=k8x",
            status_reply("409 Conflict", 409, "Conflict", MARKER),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(
        &session,
        &conn,
        "main",
        &prep(deploy_ref(), MutationAction::Scale { replicas: 1 }),
    )
    .await;
    let err = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect_err("conflict at execute");
    let (code, _, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Conflict);
    assert_eq!(hint, OBJECT_CHANGED_HINT);
    assert_no_marker(&err.to_string());
    // Every execute attempt with a valid ticket consumes it.
    assert!(session.is_empty());
    let sent = fake.seen().len();
    let err = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect_err("consumed");
    assert_validation(&err, "confirm");
    assert_eq!(fake.seen().len(), sent);

    // A 403 at execute keeps the RBAC hint (verb `patch`, resource, namespace).
    let fake = fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(3, false)),
        ),
        (
            "PATCH /apis/apps/v1/namespaces/shop/deployments/api?dryRun=All&fieldManager=k8x",
            json_reply("200 OK", &live_deploy(3, false)),
        ),
        (
            "PATCH /apis/apps/v1/namespaces/shop/deployments/api?fieldManager=k8x",
            status_reply("403 Forbidden", 403, "Forbidden", MARKER),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let plan = prepare_ok(
        &session,
        &conn,
        "main",
        &prep(deploy_ref(), MutationAction::Restart),
    )
    .await;
    let err = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect_err("forbidden at execute");
    let (code, _, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Forbidden);
    assert!(
        hint.contains("patch") && hint.contains("deployments") && hint.contains("shop"),
        "{hint}"
    );
    assert_no_marker(&err.to_string());
}

#[tokio::test]
async fn oversized_and_slow_responses_are_bounded() {
    // GET over the cap ⇒ "response too large", no dry-run.
    let huge = format!(
        "{{\"apiVersion\":\"v1\",\"kind\":\"Pod\",\"metadata\":{{\"name\":\"web-0\",\"uid\":\"u\",\"annotations\":{{\"a\":\"{}\"}}}}}}",
        "x".repeat(MAX_MUTATION_GET_BYTES)
    );
    let fake = fake_api(vec![(
        "GET /api/v1/namespaces/shop/pods/web-0",
        raw_reply("200 OK", huge.into_bytes()),
    )]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let err = session
        .prepare(&conn, owner("main"), &prep(pod_ref(), MutationAction::Delete), T)
        .await
        .expect_err("too large");
    assert_eq!(k8s_parts(&err).1, "response too large");
    assert_eq!(fake.seen().len(), 1);

    // An error body over 64 KiB is classified by the status code alone.
    let big = format!(
        "{{\"kind\":\"Status\",\"code\":403,\"reason\":\"Forbidden\",\"message\":\"{MARKER}{}\"}}",
        "y".repeat(70 * 1024)
    );
    let fake = pod_fake(raw_reply("403 Forbidden", big.into_bytes()));
    let conn = arc_conn(fake.port);
    let err = session
        .prepare(&conn, owner("main"), &prep(pod_ref(), MutationAction::Delete), T)
        .await
        .expect_err("forbidden");
    assert_eq!(k8s_parts(&err).0, K8sErrorCode::Forbidden);
    assert_no_marker(&err.to_string());

    // A hung dry-run ⇒ static timeout, no ticket.
    let fake = pod_fake(Reply::Hang);
    let conn = arc_conn(fake.port);
    let started = std::time::Instant::now();
    let err = session
        .prepare(
            &conn,
            owner("main"),
            &prep(pod_ref(), MutationAction::Delete),
            Duration::from_millis(300),
        )
        .await
        .expect_err("timeout");
    assert_eq!(k8s_parts(&err).1, "timeout");
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(session.is_empty());
}

// ---------------------------------------------------------------------------
// e2e on kind — `just kind-up`, then `just it "-E 'test(e2e_kind_mutation)'"`.
// No image pulls are required: assertions read the API objects only.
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

fn kubectl_apply(ns: &str, manifest: &str) {
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{ns}.json"));
    std::fs::write(&path, manifest).expect("write manifest");
    let path = path.to_str().expect("utf8 path").to_owned();
    kubectl(&["apply", "-f", path.as_str()]);
}

fn fresh_namespace(ns: &str) {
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
}

fn cleanup(ns: &str) {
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

/// Deployment `api` (1 replica). The image need not be pulled: the tests
/// only read `spec`, annotations and ReplicaSets.
fn deployment_fixture(ns: &str) {
    let manifest = json!({
        "apiVersion": "apps/v1",
        "kind": "Deployment",
        "metadata": { "name": "api", "namespace": ns },
        "spec": {
            "replicas": 1,
            "selector": { "matchLabels": { "app": "api" } },
            "template": {
                "metadata": { "labels": { "app": "api" } },
                "spec": { "containers": [ { "name": "app", "image": "registry.k8s.io/pause:3.10", "imagePullPolicy": "IfNotPresent" } ] }
            }
        }
    });
    kubectl_apply(ns, &manifest.to_string());
}

async fn e2e_conn() -> Arc<ClusterConnection> {
    Arc::new(
        ClusterConnection::connect(None)
            .await
            .expect("kind cluster reachable via KUBECONFIG set by `just it`"),
    )
}

fn e2e_owner() -> ManifestOwner {
    ManifestOwner {
        window_label: "main".into(),
        cluster_id: "kind".into(),
    }
}

#[tokio::test]
async fn e2e_kind_mutation_scale_deployment() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_mutation)'\"`)");
        return;
    }
    let ns = "k8x-e2e-mut-scale";
    fresh_namespace(ns);
    deployment_fixture(ns);
    let conn = e2e_conn().await;
    let target = gvr("apps", "v1", "deployments", Some(ns), "api");
    let access = mutation_access(&conn, &target, ACCESS_TIMEOUT)
        .await
        .expect("access");
    assert_eq!(
        (access.delete, access.scale, access.restart),
        (Access::Allowed, Access::Allowed, Access::Allowed)
    );
    let session = MutationSession::new();
    let plan = session
        .prepare(
            &conn,
            e2e_owner(),
            &prep(target.clone(), MutationAction::Scale { replicas: 2 }),
            MUTATION_TIMEOUT,
        )
        .await
        .expect("prepare");
    assert_eq!(plan.current_replicas, Some(1));
    // Dry-run only: nothing changed yet.
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "deploy",
            "api",
            "-o",
            "jsonpath={.spec.replicas}"
        ]),
        "1"
    );
    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), MUTATION_TIMEOUT)
        .await
        .expect("execute");
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "deploy",
            "api",
            "-o",
            "jsonpath={.spec.replicas}"
        ]),
        "2"
    );
    cleanup(ns);
}

#[tokio::test]
async fn e2e_kind_mutation_restart_deployment() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_mutation)'\"`)");
        return;
    }
    let ns = "k8x-e2e-mut-restart";
    fresh_namespace(ns);
    deployment_fixture(ns);
    let conn = e2e_conn().await;
    let target = gvr("apps", "v1", "deployments", Some(ns), "api");
    let generation = kubectl(&[
        "-n",
        ns,
        "get",
        "deploy",
        "api",
        "-o",
        "jsonpath={.metadata.generation}",
    ]);
    let session = MutationSession::new();
    let plan = session
        .prepare(
            &conn,
            e2e_owner(),
            &prep(target, MutationAction::Restart),
            MUTATION_TIMEOUT,
        )
        .await
        .expect("prepare");
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "deploy",
            "api",
            "-o",
            "jsonpath={.metadata.generation}"
        ]),
        generation,
        "dry-run must not change the object"
    );
    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), MUTATION_TIMEOUT)
        .await
        .expect("execute");
    let stamp = kubectl(&[
        "-n",
        ns,
        "get",
        "deploy",
        "api",
        "-o",
        "jsonpath={.spec.template.metadata.annotations.kubectl\\.kubernetes\\.io/restartedAt}",
    ]);
    assert!(is_rfc3339_utc_seconds(&stamp), "restartedAt = {stamp:?}");
    assert_ne!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "deploy",
            "api",
            "-o",
            "jsonpath={.metadata.generation}"
        ]),
        generation,
        "a new rollout (template change) bumps the generation"
    );
    cleanup(ns);
}

#[tokio::test]
async fn e2e_kind_mutation_delete_pod_and_uid_precondition() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_mutation)'\"`)");
        return;
    }
    let ns = "k8x-e2e-mut-delete";
    fresh_namespace(ns);
    // A bare pod (no controller) — Pending is fine, no pull needed for delete.
    kubectl_apply(
        ns,
        &json!({
            "apiVersion": "v1", "kind": "Pod",
            "metadata": { "name": "solo", "namespace": ns },
            "spec": { "terminationGracePeriodSeconds": 0, "containers": [ { "name": "app", "image": "registry.k8s.io/pause:3.10", "imagePullPolicy": "IfNotPresent" } ] }
        })
        .to_string(),
    );
    let conn = e2e_conn().await;
    let session = MutationSession::new();
    let plan = session
        .prepare(
            &conn,
            e2e_owner(),
            &prep(gvr("", "v1", "pods", Some(ns), "solo"), MutationAction::Delete),
            MUTATION_TIMEOUT,
        )
        .await
        .expect("prepare");
    assert_eq!(plan.controller, None);
    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), MUTATION_TIMEOUT)
        .await
        .expect("execute");
    let left = kubectl(&[
        "-n",
        ns,
        "get",
        "pod",
        "solo",
        "--ignore-not-found",
        "-o",
        "jsonpath={.metadata.deletionTimestamp}",
    ]);
    // Gone, or terminating (grace period) — never untouched.
    let gone = kubectl(&["-n", ns, "get", "pod", "solo", "--ignore-not-found", "-o", "name"]).is_empty();
    assert!(gone || !left.is_empty(), "pod neither gone nor terminating");

    // uid precondition: the reviewed ConfigMap is deleted and recreated with
    // the same name before execute ⇒ Conflict, the new object survives.
    kubectl(&["-n", ns, "create", "configmap", "same-name", "--from-literal=v=1"]);
    let plan = session
        .prepare(
            &conn,
            e2e_owner(),
            &prep(
                gvr("", "v1", "configmaps", Some(ns), "same-name"),
                MutationAction::Delete,
            ),
            MUTATION_TIMEOUT,
        )
        .await
        .expect("prepare cm");
    kubectl(&[
        "-n",
        ns,
        "delete",
        "configmap",
        "same-name",
        "--wait=true",
        "--timeout=30s",
    ]);
    kubectl(&["-n", ns, "create", "configmap", "same-name", "--from-literal=v=2"]);
    let err = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), MUTATION_TIMEOUT)
        .await
        .expect_err("uid precondition must fail");
    assert_eq!(k8s_parts(&err).0, K8sErrorCode::Conflict);
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "configmap",
            "same-name",
            "-o",
            "jsonpath={.data.v}"
        ]),
        "2"
    );
    cleanup(ns);
}

/// cs-p1-hardening B1 (CS-12 review L2): scale and restart tickets are bound
/// to the uid read at prepare. The reviewed Deployment is deleted and
/// recreated under the same name before execute => both executes are
/// refused (409 Conflict or 422 Invalid — spec-owner ruling 3) and the NEW object is
/// untouched. If the apiserver ignored `metadata.uid` on the scale
/// subresource this test fails — the implementer must then STOP and
/// escalate (design D-B1), never weaken it.
#[tokio::test]
async fn e2e_kind_mutation_scale_and_restart_uid_precondition() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_mutation)'\"`)");
        return;
    }
    let ns = "k8x-e2e-mut-uid";
    fresh_namespace(ns);
    deployment_fixture(ns);
    let conn = e2e_conn().await;
    let target = gvr("apps", "v1", "deployments", Some(ns), "api");
    let session = MutationSession::new();
    let scale = session
        .prepare(
            &conn,
            e2e_owner(),
            &prep(target.clone(), MutationAction::Scale { replicas: 3 }),
            MUTATION_TIMEOUT,
        )
        .await
        .expect("prepare scale");
    let restart = session
        .prepare(
            &conn,
            e2e_owner(),
            &prep(target.clone(), MutationAction::Restart),
            MUTATION_TIMEOUT,
        )
        .await
        .expect("prepare restart");
    kubectl(&[
        "-n",
        ns,
        "delete",
        "deployment",
        "api",
        "--wait=true",
        "--timeout=60s",
    ]);
    deployment_fixture(ns);
    // Spec-owner ruling (design D-B1 amendment 2): on kind v1.33 a stale-uid merge patch on the `scale`
    // subresource was observed as 422 Invalid in some sessions and 409 Conflict (precondition failed) in
    // others. Either is a refusal; the security property (patch refused, recreated object untouched) is what
    // is pinned, together with the unchanged replicas/annotations below.
    let scale_err = session
        .execute(&conn, "main", &exec_req(&scale.confirm_id), MUTATION_TIMEOUT)
        .await
        .expect_err("uid binding must refuse a recreated object (scale)");
    let (scale_code, scale_reason, _) = k8s_parts(&scale_err);
    assert!(
        scale_code == K8sErrorCode::Conflict || scale_reason == "Invalid",
        "scale stale-uid must be refused with 409 Conflict or 422 Invalid: {scale_err:?}"
    );
    let restart_err = session
        .execute(&conn, "main", &exec_req(&restart.confirm_id), MUTATION_TIMEOUT)
        .await
        .expect_err("uid binding must refuse a recreated object (restart)");
    let (restart_code, restart_reason, _) = k8s_parts(&restart_err);
    assert!(
        restart_code == K8sErrorCode::Conflict || restart_reason == "Invalid",
        "restart stale-uid must be refused with 409 Conflict or 422 Invalid: {restart_err:?}"
    );
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "deploy",
            "api",
            "-o",
            "jsonpath={.spec.replicas}"
        ]),
        "1"
    );
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "deploy",
            "api",
            "-o",
            "jsonpath={.spec.template.metadata.annotations}"
        ]),
        ""
    );
    cleanup(ns);
}
