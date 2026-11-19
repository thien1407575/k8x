//! CS-28-1 acceptance tests — delete of CLUSTER-SCOPED objects (Namespace,
//! CRD, ClusterRole, Node, PV, …): scope proof from discovery, protected
//! list, delete-only RBAC preflight, GET → dry-run → ticket → execute
//! (openspec/changes/cs-28-cluster-scoped-delete/design.md §3). Planner-owned
//! — READ-ONLY for implementers. The CS-12 tests in `mutation.rs` are
//! UNCHANGED and keep pinning that the namespaced entry points refuse
//! `namespace: None` (design D2).
//!
//! No cluster needed except `e2e_kind_mutation_cluster_scoped_*`
//! (`K8X_E2E=1`, `just it`; Kiri k3s works too).

mod support;

use std::sync::Arc;
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ApiResourceInfo, ClusterDiscovery};
use k8x_kube::manifest::{ManifestOwner, ResourceRef};
use k8x_kube::mutation::{
    Access, ClusterScopeProof, MUTATION_TIMEOUT, MutationAction, MutationExecuteRequest, MutationPlan,
    MutationPrepareRequest, MutationSession, PROTECTED_NAMESPACES, mutation_access,
    mutation_access_cluster_scoped, protected_cluster_object,
};
use serde_json::{Value, json};
use support::{Fake, Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS28";
const T: Duration = Duration::from_secs(5);
const SSAR_PATH: &str = "/apis/authorization.k8s.io/v1/selfsubjectaccessreviews";
const NS_PATH: &str = "/api/v1/namespaces/scratch";
const CRD_PATH: &str = "/apis/apiextensions.k8s.io/v1/customresourcedefinitions/widgets.example.com";
const CR_PATH: &str = "/apis/rbac.authorization.k8s.io/v1/clusterroles/scratch-reader";
const NS_UID: &str = "0b5e0e1c-0000-4000-8000-0000000000c1";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

fn cluster_ref(group: &str, version: &str, resource: &str, name: &str) -> ResourceRef {
    ResourceRef {
        group: group.to_owned(),
        version: version.to_owned(),
        resource: resource.to_owned(),
        namespace: None,
        name: name.to_owned(),
    }
}

fn ns_ref(name: &str) -> ResourceRef {
    cluster_ref("", "v1", "namespaces", name)
}

fn info(
    group: &str,
    version: &str,
    resource: &str,
    kind: &str,
    namespaced: bool,
    verbs: &[&str],
) -> ApiResourceInfo {
    ApiResourceInfo {
        group: group.to_owned(),
        version: version.to_owned(),
        resource: resource.to_owned(),
        kind: kind.to_owned(),
        singular: kind.to_lowercase(),
        namespaced,
        verbs: verbs.iter().map(|v| (*v).to_owned()).collect(),
        short_names: vec![],
        categories: vec![],
        preferred: true,
    }
}

fn discovery_with(stale: &[&str]) -> ClusterDiscovery {
    let all = ["get", "list", "watch", "create", "update", "patch", "delete"];
    ClusterDiscovery {
        resources: vec![
            info("", "v1", "namespaces", "Namespace", false, &all),
            info("", "v1", "nodes", "Node", false, &all),
            info("", "v1", "pods", "Pod", true, &all),
            info("apps", "v1", "deployments", "Deployment", true, &all),
            info(
                "apiextensions.k8s.io",
                "v1",
                "customresourcedefinitions",
                "CustomResourceDefinition",
                false,
                &all,
            ),
            info(
                "rbac.authorization.k8s.io",
                "v1",
                "clusterroles",
                "ClusterRole",
                false,
                &all,
            ),
            info(
                "rbac.authorization.k8s.io",
                "v1",
                "clusterrolebindings",
                "ClusterRoleBinding",
                false,
                &all,
            ),
            // A cluster-scoped kind the API does not allow to delete.
            info(
                "example.com",
                "v1",
                "readonlies",
                "Readonly",
                false,
                &["get", "list"],
            ),
        ],
        stale_group_versions: stale.iter().map(|s| (*s).to_owned()).collect(),
        skipped: 0,
        truncated: false,
        fetched_at: "2026-11-19T00:00:00Z".to_owned(),
    }
}

fn proof_for(target: &ResourceRef) -> ClusterScopeProof {
    ClusterScopeProof::verify(&discovery_with(&[]), target).expect("proof")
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

fn live_object(api_version: &str, kind: &str, name: &str, uid: &str, with_namespace: Option<&str>) -> Value {
    let mut meta = json!({ "name": name, "uid": uid, "resourceVersion": "7" });
    if let (Some(ns), Some(obj)) = (with_namespace, meta.as_object_mut()) {
        obj.insert("namespace".to_owned(), json!(ns));
    }
    json!({ "apiVersion": api_version, "kind": kind, "metadata": meta })
}

fn live_namespace(name: &str, terminating: bool) -> Value {
    let mut v = live_object("v1", "Namespace", name, NS_UID, None);
    if terminating && let Some(m) = v["metadata"].as_object_mut() {
        m.insert("deletionTimestamp".to_owned(), json!("2026-11-19T00:00:00Z"));
    }
    v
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

fn ns_fake() -> Fake {
    fake_api(vec![
        (
            "GET /api/v1/namespaces/scratch",
            json_reply("200 OK", &live_namespace("scratch", false)),
        ),
        (
            "DELETE /api/v1/namespaces/scratch",
            json_reply("200 OK", &live_namespace("scratch", true)),
        ),
    ])
}

fn body_json(seen: &support::Seen) -> Value {
    serde_json::from_str(&seen.body).unwrap_or(Value::Null)
}

fn assert_validation(err: &K8xError, field: &str) {
    match err {
        K8xError::IpcValidation(msg) => assert!(msg.contains(field), "message must name `{field}`: {msg}"),
        other => panic!("expected IpcValidation naming `{field}`, got {other:?}"),
    }
}

fn k8s_code(err: &K8xError) -> K8sErrorCode {
    match err {
        K8xError::K8s { code, .. } => *code,
        other => panic!("expected K8s error, got {other:?}"),
    }
}

async fn prepare_ok(
    session: &MutationSession,
    conn: &Arc<ClusterConnection>,
    target: &ResourceRef,
) -> MutationPlan {
    let proof = proof_for(target);
    session
        .prepare_cluster_scoped(
            conn,
            owner("main"),
            &prep(target.clone(), MutationAction::Delete),
            &proof,
            T,
        )
        .await
        .expect("prepare_cluster_scoped must succeed")
}

// ---------------------------------------------------------------------------
// D4 — protected list
// ---------------------------------------------------------------------------

#[test]
fn protected_list_is_pinned() {
    assert_eq!(
        PROTECTED_NAMESPACES,
        ["default", "kube-system", "kube-public", "kube-node-lease"]
    );
    for ns in PROTECTED_NAMESPACES {
        assert!(
            protected_cluster_object(&ns_ref(ns)),
            "namespace {ns} is protected"
        );
    }
    let rbac = "rbac.authorization.k8s.io";
    for resource in ["clusterroles", "clusterrolebindings"] {
        for name in ["cluster-admin", "system:node", "system:controller:job-controller"] {
            assert!(
                protected_cluster_object(&cluster_ref(rbac, "v1", resource, name)),
                "{resource}/{name} is protected"
            );
        }
        for name in ["scratch-reader", "my-system:x", "cluster-admins", "systemx:y"] {
            assert!(
                !protected_cluster_object(&cluster_ref(rbac, "v1", resource, name)),
                "{resource}/{name} is NOT protected"
            );
        }
    }
    // Everything else is deletable: user namespaces, nodes, CRDs, lookalikes.
    assert!(!protected_cluster_object(&ns_ref("scratch")));
    assert!(!protected_cluster_object(&ns_ref("kube-system2")));
    assert!(!protected_cluster_object(&cluster_ref(
        "",
        "v1",
        "nodes",
        "kube-system"
    )));
    assert!(!protected_cluster_object(&cluster_ref(
        "apiextensions.k8s.io",
        "v1",
        "customresourcedefinitions",
        "default"
    )));
    // Lookalike group: same resource name, other API group.
    assert!(!protected_cluster_object(&cluster_ref(
        "example.com",
        "v1",
        "clusterroles",
        "cluster-admin"
    )));
    // Matching ignores the version.
    assert!(protected_cluster_object(&cluster_ref(
        "rbac.authorization.k8s.io",
        "v1beta1",
        "clusterroles",
        "cluster-admin"
    )));
}

// ---------------------------------------------------------------------------
// D1 — scope proof from discovery (fail closed)
// ---------------------------------------------------------------------------

#[test]
fn proof_accepts_verified_cluster_scoped_targets() {
    let d = discovery_with(&[]);
    for target in [
        ns_ref("scratch"),
        cluster_ref("", "v1", "nodes", "worker-1"),
        cluster_ref(
            "apiextensions.k8s.io",
            "v1",
            "customresourcedefinitions",
            "widgets.example.com",
        ),
        cluster_ref(
            "rbac.authorization.k8s.io",
            "v1",
            "clusterroles",
            "scratch-reader",
        ),
    ] {
        let proof = ClusterScopeProof::verify(&d, &target).expect("cluster-scoped target verifies");
        assert_eq!(proof.target(), &target);
    }
}

#[test]
fn proof_refusals_name_the_field() {
    let d = discovery_with(&[]);
    let cases: Vec<(ResourceRef, &str)> = vec![
        // namespace given -> the namespaced entry points own this.
        (
            ResourceRef {
                namespace: Some("shop".to_owned()),
                ..ns_ref("scratch")
            },
            "namespace",
        ),
        // A namespaced kind with a missing namespace is NOT cluster-scoped.
        (cluster_ref("", "v1", "pods", "web-0"), "namespace"),
        (cluster_ref("apps", "v1", "deployments", "api"), "namespace"),
        // Unknown to discovery (also: wrong version / lookalike group).
        (cluster_ref("", "v1", "widgets", "w"), "resource"),
        (cluster_ref("", "v2", "nodes", "n"), "resource"),
        (cluster_ref("extensions", "v1", "nodes", "n"), "resource"),
        // Cluster-scoped but the API serves no `delete` verb.
        (cluster_ref("example.com", "v1", "readonlies", "r"), "action"),
        // Protected objects.
        (ns_ref("kube-system"), "name"),
        (ns_ref("default"), "name"),
        (
            cluster_ref("rbac.authorization.k8s.io", "v1", "clusterroles", "cluster-admin"),
            "name",
        ),
        (
            cluster_ref(
                "rbac.authorization.k8s.io",
                "v1",
                "clusterrolebindings",
                "system:node",
            ),
            "name",
        ),
        // validate() fields come first.
        (cluster_ref("", "v1", "namespaces", "a/../b"), "name"),
        (cluster_ref("", "V1", "namespaces", "scratch"), "version"),
    ];
    for (target, field) in &cases {
        let err = ClusterScopeProof::verify(&d, target).expect_err("verify must refuse");
        assert_validation(&err, field);
    }
    // A stale (unavailable aggregated) group/version is not trusted.
    let stale = discovery_with(&["rbac.authorization.k8s.io/v1"]);
    let err = ClusterScopeProof::verify(
        &stale,
        &cluster_ref(
            "rbac.authorization.k8s.io",
            "v1",
            "clusterroles",
            "scratch-reader",
        ),
    )
    .expect_err("stale group");
    assert_validation(&err, "resource");
    let stale_core = discovery_with(&["v1"]);
    let err = ClusterScopeProof::verify(&stale_core, &ns_ref("scratch")).expect_err("stale core");
    assert_validation(&err, "resource");
    // Errors never echo the object name's control characters or server text.
    let err = ClusterScopeProof::verify(&d, &cluster_ref("", "v1", "widgets", "w")).expect_err("unknown");
    assert!(!err.to_string().contains(MARKER));
}

// ---------------------------------------------------------------------------
// D3 — delete-only RBAC preflight, NO `namespace` key
// ---------------------------------------------------------------------------

fn attrs(fake: &Fake) -> Vec<Value> {
    fake.seen()
        .iter()
        .filter(|s| s.method == "POST" && s.path() == SSAR_PATH)
        .map(|s| body_json(s)["spec"]["resourceAttributes"].clone())
        .collect()
}

#[tokio::test]
async fn cluster_access_sends_one_exact_ssar_without_namespace() {
    let fake = fake_api(vec![(SSAR_PATH, ssar(true))]);
    let conn = conn_for(fake.port);
    let proof = proof_for(&ns_ref("scratch"));
    let access = mutation_access_cluster_scoped(&conn, &proof, T).await;
    assert_eq!(access.delete, Access::Allowed);
    assert_eq!(access.scale, Access::NotApplicable);
    assert_eq!(access.restart, Access::NotApplicable);
    let sent = attrs(&fake);
    assert_eq!(sent.len(), 1, "exactly one review: {:?}", fake.seen());
    // Core group: no `group` key; no `namespace` key at all (not "").
    assert_eq!(
        sent[0],
        json!({"verb": "delete", "resource": "namespaces", "name": "scratch"})
    );
    // A grouped resource carries `group`, still no `namespace`.
    let fake = fake_api(vec![(SSAR_PATH, ssar(false))]);
    let conn = conn_for(fake.port);
    let proof = proof_for(&cluster_ref(
        "apiextensions.k8s.io",
        "v1",
        "customresourcedefinitions",
        "widgets.example.com",
    ));
    let access = mutation_access_cluster_scoped(&conn, &proof, T).await;
    assert_eq!(access.delete, Access::Denied);
    assert_eq!(
        attrs(&fake)[0],
        json!({
            "verb": "delete",
            "group": "apiextensions.k8s.io",
            "resource": "customresourcedefinitions",
            "name": "widgets.example.com"
        })
    );
}

#[tokio::test]
async fn cluster_access_failures_are_unknown_never_errors() {
    let big = format!(
        "{{\"status\":{{\"allowed\":false,\"reason\":\"{}\"}}}}",
        "x".repeat(70 * 1024)
    );
    for reply in [
        status_reply("500 Internal Server Error", 500, "InternalError", MARKER),
        raw_reply("201 Created", b"{not json".to_vec()),
        raw_reply("201 Created", big.into_bytes()),
        json_reply("201 Created", &json!({"status": {}})),
    ] {
        let fake = fake_api(vec![(SSAR_PATH, reply)]);
        let conn = conn_for(fake.port);
        let access = mutation_access_cluster_scoped(&conn, &proof_for(&ns_ref("scratch")), T).await;
        assert_eq!(access.delete, Access::Unknown);
        assert_eq!(access.scale, Access::NotApplicable);
    }
    let fake = fake_api(vec![(SSAR_PATH, Reply::Hang)]);
    let conn = conn_for(fake.port);
    let started = std::time::Instant::now();
    let access =
        mutation_access_cluster_scoped(&conn, &proof_for(&ns_ref("scratch")), Duration::from_millis(300))
            .await;
    assert_eq!(access.delete, Access::Unknown);
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[tokio::test]
async fn namespaced_access_still_refuses_cluster_targets() {
    // D2 regression guard: the CS-12 entry point is unchanged.
    let fake = fake_api(vec![(SSAR_PATH, ssar(true))]);
    let conn = conn_for(fake.port);
    let err = mutation_access(&conn, &ns_ref("scratch"), T)
        .await
        .expect_err("namespaced entry point refuses cluster-scoped");
    assert_validation(&err, "namespace");
    assert!(fake.seen().is_empty());
}

// ---------------------------------------------------------------------------
// D2 — prepare_cluster_scoped / execute
// ---------------------------------------------------------------------------

#[tokio::test]
async fn namespace_delete_reads_then_dry_runs_then_executes_the_same_request() {
    let fake = ns_fake();
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(&session, &conn, &ns_ref("scratch")).await;
    assert!(plan.confirm_id.starts_with("c-"));
    assert_eq!(plan.action, MutationAction::Delete);
    assert_eq!(
        (plan.kind.as_str(), plan.namespace.as_str(), plan.name.as_str()),
        ("Namespace", "", "scratch"),
        "cluster-scoped: namespace is the empty string on the wire"
    );
    assert_eq!(plan.controller, None);
    assert_eq!(plan.current_replicas, None);
    assert_eq!(plan.expires_in_secs, 120);
    assert_eq!(session.len(), 1);

    let seen = fake.seen();
    assert_eq!(seen.len(), 2, "one GET then one dry-run DELETE: {seen:?}");
    assert_eq!((seen[0].method.as_str(), seen[0].path()), ("GET", NS_PATH));
    assert_eq!((seen[1].method.as_str(), seen[1].path()), ("DELETE", NS_PATH));
    assert!(seen[1].content_type.starts_with("application/json"));
    let body = body_json(&seen[1]);
    assert_eq!(body["dryRun"], json!(["All"]), "{body}");
    assert_eq!(body["propagationPolicy"], "Background");
    assert_eq!(body["preconditions"]["uid"], NS_UID);
    assert!(
        body.get("gracePeriodSeconds").is_none_or(Value::is_null),
        "{body}"
    );

    let done = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect("execute");
    assert_eq!(done.action, MutationAction::Delete);
    assert_eq!((done.namespace.as_str(), done.name.as_str()), ("", "scratch"));
    let seen = fake.seen();
    assert_eq!(seen.len(), 3);
    assert_eq!((seen[2].method.as_str(), seen[2].path()), ("DELETE", NS_PATH));
    assert!(!seen[2].query().contains("dryRun"), "{}", seen[2].target);
    let mut dry = body_json(&seen[1]);
    let mut real = body_json(&seen[2]);
    for v in [&mut dry, &mut real] {
        if let Some(o) = v.as_object_mut() {
            o.remove("dryRun");
        }
    }
    assert_eq!(real, dry, "execute replays the reviewed request");
    assert_eq!(real["preconditions"]["uid"], NS_UID);
    // Single use.
    let err = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), T)
        .await
        .expect_err("consumed");
    assert_validation(&err, "confirm");
    assert_eq!(fake.seen().len(), 3);
    assert!(session.is_empty());
}

#[tokio::test]
async fn crd_and_clusterrole_use_the_group_collection_path_without_namespace_segment() {
    for (target, path, api_version, kind) in [
        (
            cluster_ref(
                "apiextensions.k8s.io",
                "v1",
                "customresourcedefinitions",
                "widgets.example.com",
            ),
            CRD_PATH,
            "apiextensions.k8s.io/v1",
            "CustomResourceDefinition",
        ),
        (
            cluster_ref(
                "rbac.authorization.k8s.io",
                "v1",
                "clusterroles",
                "scratch-reader",
            ),
            CR_PATH,
            "rbac.authorization.k8s.io/v1",
            "ClusterRole",
        ),
    ] {
        let get_key: &'static str = Box::leak(format!("GET {path}").into_boxed_str());
        let del_key: &'static str = Box::leak(format!("DELETE {path}").into_boxed_str());
        let obj = live_object(api_version, kind, &target.name, NS_UID, None);
        let fake = fake_api(vec![
            (get_key, json_reply("200 OK", &obj)),
            (del_key, json_reply("200 OK", &obj)),
        ]);
        let conn = arc_conn(fake.port);
        let session = MutationSession::new();
        let plan = prepare_ok(&session, &conn, &target).await;
        assert_eq!((plan.kind.as_str(), plan.namespace.as_str()), (kind, ""));
        let seen = fake.seen();
        assert_eq!(seen[0].path(), path);
        assert!(!seen[1].path().contains("/namespaces/"), "{}", seen[1].path());
    }
}

#[tokio::test]
async fn prepare_marks_a_terminating_cluster_scoped_object() {
    let fake = fake_api(vec![
        (
            "GET /api/v1/namespaces/scratch",
            json_reply("200 OK", &live_namespace("scratch", true)),
        ),
        (
            "DELETE /api/v1/namespaces/scratch",
            json_reply("200 OK", &live_namespace("scratch", true)),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    assert!(prepare_ok(&session, &conn, &ns_ref("scratch")).await.terminating);
}

#[tokio::test]
async fn other_actions_and_mismatched_targets_are_refused_before_any_request() {
    let fake = ns_fake();
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let proof = proof_for(&ns_ref("scratch"));
    let cases: Vec<(MutationPrepareRequest, &str)> = vec![
        (prep(ns_ref("scratch"), MutationAction::ForceDelete), "action"),
        (
            prep(ns_ref("scratch"), MutationAction::Scale { replicas: 1 }),
            "action",
        ),
        (prep(ns_ref("scratch"), MutationAction::Restart), "action"),
        // The request names another object than the proof verified.
        (prep(ns_ref("other"), MutationAction::Delete), "target"),
        (
            prep(cluster_ref("", "v1", "nodes", "scratch"), MutationAction::Delete),
            "target",
        ),
        (
            MutationPrepareRequest {
                cluster_id: "  ".into(),
                ..prep(ns_ref("scratch"), MutationAction::Delete)
            },
            "clusterId",
        ),
    ];
    for (req, field) in &cases {
        let err = session
            .prepare_cluster_scoped(&conn, owner("main"), req, &proof, T)
            .await
            .expect_err("must refuse");
        assert_validation(&err, field);
    }
    // Owner cluster mismatch.
    let req = MutationPrepareRequest {
        cluster_id: "prod".into(),
        ..prep(ns_ref("scratch"), MutationAction::Delete)
    };
    let err = session
        .prepare_cluster_scoped(&conn, owner("main"), &req, &proof, T)
        .await
        .expect_err("foreign cluster");
    assert_validation(&err, "clusterId");
    assert!(fake.seen().is_empty(), "nothing may be sent: {:?}", fake.seen());
    assert!(session.is_empty());
}

#[tokio::test]
async fn namespaced_prepare_still_refuses_cluster_targets() {
    // D2 regression guard: the CS-12 entry point is unchanged.
    let fake = ns_fake();
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let req = prep(ns_ref("scratch"), MutationAction::Delete);
    assert_validation(&req.validate().expect_err("validate"), "namespace");
    let err = session
        .prepare(&conn, owner("main"), &req, T)
        .await
        .expect_err("namespaced prepare refuses");
    assert_validation(&err, "namespace");
    assert!(fake.seen().is_empty());
}

#[tokio::test]
async fn an_object_that_comes_back_with_a_namespace_is_refused_before_the_dry_run() {
    // Defence in depth (D1): discovery said cluster-scoped, the object says
    // otherwise — never dry-run, never issue a ticket.
    let fake = fake_api(vec![
        (
            "GET /api/v1/namespaces/scratch",
            json_reply(
                "200 OK",
                &live_object("v1", "Namespace", "scratch", NS_UID, Some("shop")),
            ),
        ),
        (
            "DELETE /api/v1/namespaces/scratch",
            json_reply("200 OK", &live_namespace("scratch", false)),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let proof = proof_for(&ns_ref("scratch"));
    let err = session
        .prepare_cluster_scoped(
            &conn,
            owner("main"),
            &prep(ns_ref("scratch"), MutationAction::Delete),
            &proof,
            T,
        )
        .await
        .expect_err("namespaced object on the cluster path");
    assert!(
        matches!(err, K8xError::K8s { .. } | K8xError::IpcValidation(_)),
        "{err:?}"
    );
    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "GET only: {seen:?}");
    assert!(session.is_empty());
}

#[tokio::test]
async fn cluster_scoped_errors_are_static_and_issue_no_ticket() {
    for (reply, code) in [
        (
            status_reply("403 Forbidden", 403, "Forbidden", MARKER),
            K8sErrorCode::Forbidden,
        ),
        (
            status_reply("409 Conflict", 409, "Conflict", MARKER),
            K8sErrorCode::Conflict,
        ),
    ] {
        let fake = fake_api(vec![
            (
                "GET /api/v1/namespaces/scratch",
                json_reply("200 OK", &live_namespace("scratch", false)),
            ),
            ("DELETE /api/v1/namespaces/scratch", reply),
        ]);
        let conn = arc_conn(fake.port);
        let session = MutationSession::new();
        let proof = proof_for(&ns_ref("scratch"));
        let err = session
            .prepare_cluster_scoped(
                &conn,
                owner("main"),
                &prep(ns_ref("scratch"), MutationAction::Delete),
                &proof,
                T,
            )
            .await
            .expect_err("dry-run refused");
        assert_eq!(k8s_code(&err), code);
        assert!(!err.to_string().contains(MARKER), "server text leaked: {err}");
        assert!(session.is_empty());
    }
    // GET 404: static not-found, no dry-run.
    let fake = fake_api(vec![]);
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let err = session
        .prepare_cluster_scoped(
            &conn,
            owner("main"),
            &prep(ns_ref("scratch"), MutationAction::Delete),
            &proof_for(&ns_ref("scratch")),
            T,
        )
        .await
        .expect_err("not found");
    assert_eq!(k8s_code(&err), K8sErrorCode::NotFound);
    assert_eq!(fake.seen().len(), 1);
}

#[tokio::test]
async fn a_cluster_scoped_ticket_is_bound_to_its_window() {
    let fake = ns_fake();
    let conn = arc_conn(fake.port);
    let session = MutationSession::new();
    let plan = prepare_ok(&session, &conn, &ns_ref("scratch")).await;
    let sent = fake.seen().len();
    let err = session
        .execute(&conn, "other-window", &exec_req(&plan.confirm_id), T)
        .await
        .expect_err("foreign window");
    assert_validation(&err, "confirm");
    assert_eq!(fake.seen().len(), sent, "refusal sends nothing");
    assert_eq!(session.len(), 1, "refusal keeps the ticket");
}

// ---------------------------------------------------------------------------
// e2e — `just it "-E 'test(e2e_kind_mutation_cluster_scoped)'"`; throwaway
// Namespace + ClusterRole, no image pulls.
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

fn kubectl_quiet(args: &[&str]) {
    let _ = std::process::Command::new("kubectl")
        .arg("--request-timeout=20s")
        .args(args)
        .output();
}

async fn e2e_conn() -> Arc<ClusterConnection> {
    Arc::new(
        ClusterConnection::connect(None)
            .await
            .expect("cluster reachable via KUBECONFIG set by `just it`"),
    )
}

#[tokio::test]
async fn e2e_kind_mutation_cluster_scoped_namespace_and_clusterrole() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it`)");
        return;
    }
    let ns = "k8x-e2e-cs28-scratch";
    let role = "k8x-e2e-cs28-reader";
    kubectl_quiet(&[
        "delete",
        "namespace",
        ns,
        "--wait=true",
        "--timeout=60s",
        "--ignore-not-found",
    ]);
    kubectl_quiet(&["delete", "clusterrole", role, "--ignore-not-found"]);
    kubectl(&["create", "namespace", ns]);
    kubectl(&["create", "clusterrole", role, "--verb=get", "--resource=pods"]);

    let conn = e2e_conn().await;
    let discovery = k8x_kube::discovery::discover(&conn, Duration::from_secs(30))
        .await
        .expect("discovery");
    let session = MutationSession::new();
    let owner = ManifestOwner {
        window_label: "main".into(),
        cluster_id: "kind".into(),
    };

    // RBAC preflight for the real user (admin on the fixture cluster).
    let ns_target = ns_ref(ns);
    let proof = ClusterScopeProof::verify(&discovery, &ns_target).expect("namespace proof");
    let access = mutation_access_cluster_scoped(&conn, &proof, T).await;
    assert_eq!(access.delete, Access::Allowed);

    // Namespace: dry-run does not delete; execute starts termination.
    let plan = session
        .prepare_cluster_scoped(
            &conn,
            owner.clone(),
            &prep(ns_target.clone(), MutationAction::Delete),
            &proof,
            MUTATION_TIMEOUT,
        )
        .await
        .expect("prepare namespace");
    assert_eq!((plan.kind.as_str(), plan.namespace.as_str()), ("Namespace", ""));
    assert!(!plan.terminating);
    assert_eq!(
        kubectl(&[
            "get",
            "namespace",
            ns,
            "-o",
            "jsonpath={.metadata.deletionTimestamp}"
        ]),
        ""
    );
    session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), MUTATION_TIMEOUT)
        .await
        .expect("execute namespace");
    let gone = kubectl(&["get", "namespace", ns, "--ignore-not-found", "-o", "name"]).is_empty();
    let terminating = !kubectl(&[
        "get",
        "namespace",
        ns,
        "--ignore-not-found",
        "-o",
        "jsonpath={.metadata.deletionTimestamp}",
    ])
    .is_empty();
    assert!(gone || terminating, "namespace neither gone nor terminating");

    // ClusterRole + uid precondition: deleted and recreated before execute.
    let role_target = cluster_ref("rbac.authorization.k8s.io", "v1", "clusterroles", role);
    let proof = ClusterScopeProof::verify(&discovery, &role_target).expect("clusterrole proof");
    let plan = session
        .prepare_cluster_scoped(
            &conn,
            owner,
            &prep(role_target, MutationAction::Delete),
            &proof,
            MUTATION_TIMEOUT,
        )
        .await
        .expect("prepare clusterrole");
    kubectl(&["delete", "clusterrole", role, "--wait=true"]);
    kubectl(&["create", "clusterrole", role, "--verb=list", "--resource=pods"]);
    let err = session
        .execute(&conn, "main", &exec_req(&plan.confirm_id), MUTATION_TIMEOUT)
        .await
        .expect_err("uid precondition must fail");
    assert_eq!(k8s_code(&err), K8sErrorCode::Conflict);
    assert!(
        !kubectl(&["get", "clusterrole", role, "-o", "name"]).is_empty(),
        "recreated role survives"
    );

    kubectl_quiet(&["delete", "clusterrole", role, "--ignore-not-found"]);
    kubectl_quiet(&["delete", "namespace", ns, "--wait=false", "--ignore-not-found"]);
}
