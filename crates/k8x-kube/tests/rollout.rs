//! CS-22-1 acceptance tests — rollout status / history (read-only)
//! (openspec/changes/cs-22-workload-ops/design.md §3.1, module contract in
//! `crates/k8x-kube/src/rollout.rs`). Planner-owned — READ-ONLY for
//! implementers. No cluster needed.

mod support;

use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::manifest::ResourceRef;
use k8x_kube::rollout::{
    HISTORY_LIST_LIMIT, MAX_CHANGE_CAUSE_CHARS, MAX_HISTORY_LIST_BYTES, MAX_HISTORY_REVISIONS,
    MAX_IMAGE_CHARS, MAX_REVISION_IMAGES, MAX_ROLLOUT_GET_BYTES, ROLLOUT_KINDS, ROLLOUT_TIMEOUT, RolloutKind,
    RolloutObservation, RolloutPhase, classify_rollout, rollout_history, rollout_status, supports_rollout,
};
use serde_json::{Value, json};
use support::{Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS22";
const T: Duration = Duration::from_secs(5);
const DEPLOY: &str = "/apis/apps/v1/namespaces/shop/deployments/api";
const RS_LIST: &str = "/apis/apps/v1/namespaces/shop/replicasets";
const CR_LIST: &str = "/apis/apps/v1/namespaces/shop/controllerrevisions";
const DEPLOY_UID: &str = "0b5e0e1c-0000-4000-8000-0000000000d1";
const STS_UID: &str = "0b5e0e1c-0000-4000-8000-0000000000e1";

fn gvr(group: &str, version: &str, resource: &str, ns: Option<&str>, name: &str) -> ResourceRef {
    ResourceRef {
        group: group.to_owned(),
        version: version.to_owned(),
        resource: resource.to_owned(),
        namespace: ns.map(str::to_owned),
        name: name.to_owned(),
    }
}

fn deploy_ref() -> ResourceRef {
    gvr("apps", "v1", "deployments", Some("shop"), "api")
}

fn sts_ref() -> ResourceRef {
    gvr("apps", "v1", "statefulsets", Some("shop"), "db")
}

fn obs(kind: RolloutKind) -> RolloutObservation {
    RolloutObservation {
        kind,
        generation: 3,
        observed_generation: 3,
        paused: false,
        deadline_exceeded: false,
        on_delete: false,
        desired: 3,
        total: 3,
        updated: 3,
        ready: 3,
        available: 3,
        partition: 0,
        revisions_converged: true,
    }
}

// ---------------------------------------------------------------------------
// Frozen surface + pure classification
// ---------------------------------------------------------------------------

#[test]
fn frozen_constants_and_wire_shapes() {
    assert_eq!(ROLLOUT_TIMEOUT, Duration::from_secs(15));
    assert_eq!(MAX_ROLLOUT_GET_BYTES, 4 * 1024 * 1024);
    assert_eq!(MAX_HISTORY_LIST_BYTES, 8 * 1024 * 1024);
    assert_eq!(HISTORY_LIST_LIMIT, 500);
    assert_eq!(MAX_HISTORY_REVISIONS, 50);
    assert_eq!(MAX_CHANGE_CAUSE_CHARS, 256);
    assert_eq!(MAX_REVISION_IMAGES, 16);
    assert_eq!(MAX_IMAGE_CHARS, 512);
    assert_eq!(
        ROLLOUT_KINDS.map(|g| g.2),
        ["deployments", "statefulsets", "daemonsets"]
    );
    assert_eq!(
        serde_json::to_value(RolloutPhase::InProgress).unwrap(),
        json!("inProgress")
    );
    assert_eq!(
        serde_json::to_value(RolloutPhase::NotTracked).unwrap(),
        json!("notTracked")
    );
    let status = classify_rollout(&obs(RolloutKind::Deployment));
    let wire = serde_json::to_value(&status).unwrap();
    for key in [
        "phase",
        "message",
        "generation",
        "observedGeneration",
        "desired",
        "updated",
        "ready",
        "available",
    ] {
        assert!(wire.get(key).is_some(), "missing `{key}` in {wire}");
    }
}

#[test]
fn supports_rollout_matrix() {
    assert!(supports_rollout(&deploy_ref()));
    assert!(supports_rollout(&sts_ref()));
    assert!(supports_rollout(&gvr(
        "apps",
        "v1",
        "daemonsets",
        Some("s"),
        "ds"
    )));
    // ReplicaSets have no rollout; lookalike groups and cluster scope are refused.
    assert!(!supports_rollout(&gvr(
        "apps",
        "v1",
        "replicasets",
        Some("s"),
        "rs"
    )));
    assert!(!supports_rollout(&gvr(
        "extensions",
        "v1beta1",
        "deployments",
        Some("s"),
        "d"
    )));
    assert!(!supports_rollout(&gvr("apps", "v1", "deployments", None, "d")));
    assert!(!supports_rollout(&gvr("", "v1", "pods", Some("s"), "p")));
}

#[test]
fn classify_deployment_follows_kubectl_rollout_status() {
    let d = |f: &dyn Fn(&mut RolloutObservation)| {
        let mut o = obs(RolloutKind::Deployment);
        f(&mut o);
        classify_rollout(&o)
    };
    let s = d(&|_| {});
    assert_eq!(s.phase, RolloutPhase::Complete);
    assert_eq!(s.message, "successfully rolled out");

    let s = d(&|o| o.paused = true);
    assert_eq!(s.phase, RolloutPhase::Paused);

    let s = d(&|o| {
        o.deadline_exceeded = true;
        o.updated = 1;
    });
    assert_eq!(s.phase, RolloutPhase::Stalled);
    assert_eq!(s.message, "progress deadline exceeded");

    let s = d(&|o| o.observed_generation = 2);
    assert_eq!(s.phase, RolloutPhase::InProgress);
    assert_eq!(s.message, "waiting for the controller to observe the new spec");

    let s = d(&|o| o.updated = 1);
    assert_eq!(s.phase, RolloutPhase::InProgress);
    assert_eq!(s.message, "1 of 3 replicas updated");

    let s = d(&|o| o.total = 4);
    assert_eq!(s.phase, RolloutPhase::InProgress);
    assert_eq!(s.message, "1 old replicas pending termination");

    let s = d(&|o| o.available = 2);
    assert_eq!(s.phase, RolloutPhase::InProgress);
    assert_eq!(s.message, "2 of 3 updated replicas are available");

    // Paused wins over a stalled deadline; stalled wins over progress counters.
    let s = d(&|o| {
        o.paused = true;
        o.deadline_exceeded = true;
    });
    assert_eq!(s.phase, RolloutPhase::Paused);
}

#[test]
fn classify_statefulset_and_daemonset() {
    let mut o = obs(RolloutKind::StatefulSet);
    assert_eq!(classify_rollout(&o).phase, RolloutPhase::Complete);

    o.ready = 2;
    let s = classify_rollout(&o);
    assert_eq!(s.phase, RolloutPhase::InProgress);
    assert_eq!(s.message, "2 of 3 replicas ready");

    let mut o = obs(RolloutKind::StatefulSet);
    o.revisions_converged = false;
    let s = classify_rollout(&o);
    assert_eq!(s.phase, RolloutPhase::InProgress);
    assert_eq!(s.message, "waiting for the update revision to become current");

    // Partitioned roll out: only `desired - partition` pods are expected updated.
    let mut o = obs(RolloutKind::StatefulSet);
    o.partition = 1;
    o.updated = 1;
    o.revisions_converged = false;
    assert_eq!(classify_rollout(&o).phase, RolloutPhase::InProgress);
    o.updated = 2;
    assert_eq!(classify_rollout(&o).phase, RolloutPhase::Complete);

    let mut o = obs(RolloutKind::StatefulSet);
    o.on_delete = true;
    assert_eq!(classify_rollout(&o).phase, RolloutPhase::NotTracked);

    let mut o = obs(RolloutKind::DaemonSet);
    assert_eq!(classify_rollout(&o).phase, RolloutPhase::Complete);
    o.updated = 1;
    let s = classify_rollout(&o);
    assert_eq!(s.phase, RolloutPhase::InProgress);
    assert_eq!(s.message, "1 of 3 pods updated");
    let mut o = obs(RolloutKind::DaemonSet);
    o.available = 2;
    let s = classify_rollout(&o);
    assert_eq!(s.phase, RolloutPhase::InProgress);
    assert_eq!(s.message, "2 of 3 updated pods are available");
    let mut o = obs(RolloutKind::DaemonSet);
    o.on_delete = true;
    assert_eq!(classify_rollout(&o).phase, RolloutPhase::NotTracked);
}

// ---------------------------------------------------------------------------
// rollout_status (fake API)
// ---------------------------------------------------------------------------

fn live_deploy(paused: bool) -> Value {
    json!({
        "apiVersion": "apps/v1", "kind": "Deployment",
        "metadata": {
            "name": "api", "namespace": "shop", "uid": DEPLOY_UID, "generation": 4,
            "annotations": { "deployment.kubernetes.io/revision": "3" }
        },
        "spec": { "replicas": 3, "paused": paused,
                  "selector": { "matchLabels": { "app": "api" } },
                  "template": { "spec": { "containers": [ { "name": "app", "image": "api:3" } ] } } },
        "status": {
            "observedGeneration": 4, "replicas": 3, "updatedReplicas": 2,
            "readyReplicas": 3, "availableReplicas": 3,
            "conditions": [ { "type": "Progressing", "reason": "ReplicaSetUpdated", "message": MARKER } ]
        }
    })
}

#[tokio::test]
async fn status_is_one_get_and_zero_writes() {
    let fake = fake_api(vec![(
        "GET /apis/apps/v1/namespaces/shop/deployments/api",
        json_reply("200 OK", &live_deploy(false)),
    )]);
    let conn = conn_for(fake.port);
    let status = rollout_status(&conn, &deploy_ref(), T).await.expect("status");
    assert_eq!(status.phase, RolloutPhase::InProgress);
    assert_eq!(status.message, "2 of 3 replicas updated");
    assert_eq!((status.generation, status.observed_generation), (4, 4));
    assert_eq!(
        (status.desired, status.updated, status.ready, status.available),
        (3, 2, 3, 3)
    );
    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "exactly one request: {seen:?}");
    assert_eq!(seen[0].method, "GET");
    assert_eq!(seen[0].path(), DEPLOY);
    // Cluster text (condition messages) never reaches the result.
    assert!(!format!("{status:?}").contains(MARKER));
}

#[tokio::test]
async fn status_detects_paused_and_deadline_exceeded() {
    let fake = fake_api(vec![(
        "GET /apis/apps/v1/namespaces/shop/deployments/api",
        json_reply("200 OK", &live_deploy(true)),
    )]);
    let conn = conn_for(fake.port);
    let status = rollout_status(&conn, &deploy_ref(), T).await.expect("status");
    assert_eq!(status.phase, RolloutPhase::Paused);

    let mut stalled = live_deploy(false);
    stalled["status"]["conditions"] = json!([
        { "type": "Progressing", "status": "False", "reason": "ProgressDeadlineExceeded" }
    ]);
    let fake = fake_api(vec![(
        "GET /apis/apps/v1/namespaces/shop/deployments/api",
        json_reply("200 OK", &stalled),
    )]);
    let conn = conn_for(fake.port);
    let status = rollout_status(&conn, &deploy_ref(), T).await.expect("status");
    assert_eq!(status.phase, RolloutPhase::Stalled);
}

#[tokio::test]
async fn status_refuses_invalid_and_unsupported_targets_before_any_request() {
    let fake = fake_api(vec![]);
    let conn = conn_for(fake.port);
    for (target, field) in [
        (gvr("apps", "v1", "replicasets", Some("shop"), "rs"), "resource"),
        (gvr("", "v1", "pods", Some("shop"), "p"), "resource"),
        (gvr("apps", "v1", "deployments", None, "api"), "namespace"),
        (gvr("apps", "v1", "deployments", Some("shop"), "../x"), "name"),
    ] {
        for call in 0..2 {
            let err = if call == 0 {
                rollout_status(&conn, &target, T).await.map(|_| ()).unwrap_err()
            } else {
                rollout_history(&conn, &target, T).await.map(|_| ()).unwrap_err()
            };
            match err {
                K8xError::IpcValidation(msg) => {
                    assert!(msg.contains(field), "{target:?} must name `{field}`: {msg}");
                }
                other => panic!("{target:?}: expected IpcValidation, got {other:?}"),
            }
        }
    }
    assert!(fake.seen().is_empty(), "validation must send nothing");
}

#[tokio::test]
async fn status_errors_are_static_and_bounded() {
    let fake = fake_api(vec![(
        "GET /apis/apps/v1/namespaces/shop/deployments/api",
        status_reply("403 Forbidden", 403, "Forbidden", MARKER),
    )]);
    let conn = conn_for(fake.port);
    let err = rollout_status(&conn, &deploy_ref(), T).await.unwrap_err();
    assert!(
        !format!("{err:?} {err}").contains(MARKER),
        "server message echoed"
    );
    assert!(matches!(
        err,
        K8xError::K8s {
            code: K8sErrorCode::Forbidden,
            ..
        }
    ));

    // Oversized body: refused as too large, never decoded.
    let huge = vec![b' '; MAX_ROLLOUT_GET_BYTES + 1024];
    let fake = fake_api(vec![(
        "GET /apis/apps/v1/namespaces/shop/deployments/api",
        raw_reply("200 OK", huge),
    )]);
    let conn = conn_for(fake.port);
    match rollout_status(&conn, &deploy_ref(), T).await {
        Err(K8xError::K8s { reason, .. }) => assert_eq!(reason, "response too large"),
        other => panic!("expected `response too large`, got {other:?}"),
    }

    // Hanging server: bounded by the caller's timeout.
    let fake = fake_api(vec![(
        "GET /apis/apps/v1/namespaces/shop/deployments/api",
        Reply::Hang,
    )]);
    let conn = conn_for(fake.port);
    let started = std::time::Instant::now();
    assert!(
        rollout_status(&conn, &deploy_ref(), Duration::from_millis(300))
            .await
            .is_err()
    );
    assert!(started.elapsed() < Duration::from_secs(5));
}

// ---------------------------------------------------------------------------
// rollout_history (fake API)
// ---------------------------------------------------------------------------

fn replicaset(name: &str, owner_uid: &str, revision: u64, image: &str) -> Value {
    json!({
        "metadata": {
            "name": name, "namespace": "shop", "uid": format!("rs-{name}"),
            "creationTimestamp": "2026-11-01T10:00:00Z",
            "annotations": { "deployment.kubernetes.io/revision": revision.to_string() },
            "ownerReferences": [ { "apiVersion": "apps/v1", "kind": "Deployment", "name": "api",
                                   "uid": owner_uid, "controller": true } ]
        },
        "spec": { "template": { "metadata": { "labels": { "app": "api", "pod-template-hash": "abc" } },
                                "spec": { "containers": [ { "name": "app", "image": image } ] } } }
    })
}

fn rs_list(items: Vec<Value>) -> Reply {
    json_reply(
        "200 OK",
        &json!({ "apiVersion": "apps/v1", "kind": "ReplicaSetList", "metadata": {}, "items": items }),
    )
}

#[tokio::test]
async fn history_deployment_lists_owned_replicasets_newest_first() {
    let mut r1 = replicaset("api-1", DEPLOY_UID, 1, "api:1");
    r1["metadata"]["annotations"]["kubernetes.io/change-cause"] = json!("initial");
    let r3 = replicaset("api-3", DEPLOY_UID, 3, "api:3");
    let r2 = replicaset("api-2", DEPLOY_UID, 2, "api:2");
    // Same labels, other owner (a different Deployment): must be ignored.
    let foreign = replicaset("other-9", "99999999-0000-4000-8000-000000000000", 9, "evil:9");
    // No owner at all: ignored too.
    let mut orphan = replicaset("orphan", DEPLOY_UID, 8, "orphan:8");
    orphan["metadata"]["ownerReferences"] = json!([]);
    let fake = fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(false)),
        ),
        (
            "GET /apis/apps/v1/namespaces/shop/replicasets",
            rs_list(vec![r1, foreign, r3, orphan, r2]),
        ),
    ]);
    let conn = conn_for(fake.port);
    let history = rollout_history(&conn, &deploy_ref(), T).await.expect("history");
    let revisions: Vec<u64> = history.revisions.iter().map(|r| r.revision).collect();
    assert_eq!(revisions, vec![3, 2, 1]);
    assert!(!history.truncated);
    assert_eq!(history.revisions[0].images, vec!["api:3".to_owned()]);
    assert_eq!(
        history.revisions[0].created.as_deref(),
        Some("2026-11-01T10:00:00Z")
    );
    assert_eq!(history.revisions[2].change_cause.as_deref(), Some("initial"));
    // `current` = the Deployment's own revision annotation (3).
    let current: Vec<bool> = history.revisions.iter().map(|r| r.current).collect();
    assert_eq!(current, vec![true, false, false]);
    // Reads only; the LIST is bounded.
    let seen = fake.seen();
    assert!(seen.iter().all(|s| s.method == "GET"), "{seen:?}");
    let list = seen
        .iter()
        .find(|s| s.path() == RS_LIST)
        .expect("replicaset LIST");
    assert!(
        list.query().contains(&format!("limit={HISTORY_LIST_LIMIT}")),
        "{}",
        list.target
    );
}

#[tokio::test]
async fn history_sanitizes_and_caps_cluster_text() {
    let mut rs = replicaset("api-5", DEPLOY_UID, 5, "api:5");
    let long = format!("{}\u{1b}[31mred\u{202e}", "x".repeat(MAX_CHANGE_CAUSE_CHARS * 2));
    rs["metadata"]["annotations"]["kubernetes.io/change-cause"] = json!(long);
    let containers: Vec<Value> = (0..40)
        .map(|i| json!({ "name": format!("c{i}"), "image": format!("{}{i}", "i".repeat(MAX_IMAGE_CHARS * 2)) }))
        .collect();
    rs["spec"]["template"]["spec"]["containers"] = json!(containers);
    let fake = fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(false)),
        ),
        ("GET /apis/apps/v1/namespaces/shop/replicasets", rs_list(vec![rs])),
    ]);
    let conn = conn_for(fake.port);
    let history = rollout_history(&conn, &deploy_ref(), T).await.expect("history");
    let rev = &history.revisions[0];
    let cause = rev.change_cause.as_deref().expect("cause");
    assert!(
        cause.chars().count() <= MAX_CHANGE_CAUSE_CHARS,
        "{}",
        cause.chars().count()
    );
    assert!(
        !cause.contains('\u{1b}') && !cause.contains('\u{202e}'),
        "control/bidi kept"
    );
    assert_eq!(rev.images.len(), MAX_REVISION_IMAGES);
    assert!(rev.images.iter().all(|i| i.chars().count() <= MAX_IMAGE_CHARS));
}

#[tokio::test]
async fn history_returns_at_most_fifty_revisions_and_flags_truncation() {
    let items: Vec<Value> = (1..=60u64)
        .map(|n| replicaset(&format!("api-{n}"), DEPLOY_UID, n, "api:x"))
        .collect();
    let fake = fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(false)),
        ),
        ("GET /apis/apps/v1/namespaces/shop/replicasets", rs_list(items)),
    ]);
    let conn = conn_for(fake.port);
    let history = rollout_history(&conn, &deploy_ref(), T).await.expect("history");
    assert_eq!(history.revisions.len(), MAX_HISTORY_REVISIONS);
    assert_eq!(history.revisions[0].revision, 60);
    assert_eq!(history.revisions[MAX_HISTORY_REVISIONS - 1].revision, 11);
    assert!(history.truncated);
}

#[tokio::test]
async fn history_statefulset_uses_owned_controller_revisions() {
    let sts = json!({
        "apiVersion": "apps/v1", "kind": "StatefulSet",
        "metadata": { "name": "db", "namespace": "shop", "uid": STS_UID, "generation": 2 },
        "spec": { "replicas": 2, "selector": { "matchLabels": { "app": "db" } } },
        "status": { "observedGeneration": 2, "replicas": 2, "updatedReplicas": 2, "readyReplicas": 2,
                    "currentRevision": "db-7", "updateRevision": "db-8" }
    });
    let cr = |name: &str, rev: u64, owner: &str, image: &str| {
        json!({
            "metadata": { "name": name, "namespace": "shop", "creationTimestamp": "2026-11-02T09:00:00Z",
                          "ownerReferences": [ { "apiVersion": "apps/v1", "kind": "StatefulSet",
                                                  "name": "db", "uid": owner, "controller": true } ] },
            "revision": rev,
            "data": { "spec": { "template": { "$patch": "replace",
                      "spec": { "containers": [ { "name": "db", "image": image } ] } } } }
        })
    };
    let list = json!({ "apiVersion": "apps/v1", "kind": "ControllerRevisionList", "metadata": {},
        "items": [ cr("db-7", 7, STS_UID, "db:7"), cr("db-8", 8, STS_UID, "db:8"),
                   cr("zz-1", 99, "99999999-0000-4000-8000-000000000000", "evil:1") ] });
    let fake = fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/statefulsets/db",
            json_reply("200 OK", &sts),
        ),
        (
            "GET /apis/apps/v1/namespaces/shop/controllerrevisions",
            json_reply("200 OK", &list),
        ),
    ]);
    let conn = conn_for(fake.port);
    let history = rollout_history(&conn, &sts_ref(), T).await.expect("history");
    let revisions: Vec<u64> = history.revisions.iter().map(|r| r.revision).collect();
    assert_eq!(revisions, vec![8, 7]);
    assert_eq!(history.revisions[0].images, vec!["db:8".to_owned()]);
    // StatefulSet current = the revision named by `status.updateRevision`.
    assert_eq!(
        history.revisions.iter().map(|r| r.current).collect::<Vec<_>>(),
        vec![true, false]
    );
    assert!(fake.seen().iter().any(|s| s.path() == CR_LIST));
}

#[tokio::test]
async fn history_list_errors_are_static_and_bounded() {
    let fake = fake_api(vec![
        (
            "GET /apis/apps/v1/namespaces/shop/deployments/api",
            json_reply("200 OK", &live_deploy(false)),
        ),
        (
            "GET /apis/apps/v1/namespaces/shop/replicasets",
            status_reply("403 Forbidden", 403, "Forbidden", MARKER),
        ),
    ]);
    let conn = conn_for(fake.port);
    let err = rollout_history(&conn, &deploy_ref(), T).await.unwrap_err();
    assert!(!format!("{err:?} {err}").contains(MARKER));
    assert!(matches!(
        err,
        K8xError::K8s {
            code: K8sErrorCode::Forbidden,
            ..
        }
    ));

    let huge = vec![b' '; MAX_HISTORY_LIST_BYTES + 1024];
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
    let conn = conn_for(fake.port);
    match rollout_history(&conn, &deploy_ref(), T).await {
        Err(K8xError::K8s { reason, .. }) => assert_eq!(reason, "response too large"),
        other => panic!("expected `response too large`, got {other:?}"),
    }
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

#[tokio::test]
async fn e2e_kind_rollout_status_and_history() {
    if !e2e() {
        eprintln!("skipping: K8X_E2E not set");
        return;
    }
    let ns = "k8x-e2e-rollout";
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
    let conn = k8x_kube::client::ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let target = gvr("apps", "v1", "deployments", Some(ns), "api");
    let mut last = None;
    for _ in 0..40 {
        if let Ok(s) = rollout_status(&conn, &target, T).await
            && s.phase == RolloutPhase::Complete
        {
            last = Some(s);
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    assert!(last.is_some(), "a 0-replica Deployment must report Complete");
    let history = rollout_history(&conn, &target, T).await.expect("history");
    assert_eq!(
        history.revisions.iter().map(|r| r.revision).collect::<Vec<_>>(),
        vec![1]
    );
    assert!(history.revisions[0].current);
    assert_eq!(
        history.revisions[0].images,
        vec!["registry.k8s.io/pause:3.10".to_owned()]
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
