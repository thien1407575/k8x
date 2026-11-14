//! CS-09-1 acceptance tests — manifest view (Secrets masked), SSA dry-run,
//! single-use apply tickets, conflict owners, caps and error hygiene
//! (openspec/changes/cs-09-yaml-apply/design.md §3, module contract in
//! `crates/k8x-kube/src/manifest.rs`). Planner-owned — READ-ONLY for
//! implementers.
//!
//! Format-neutral on purpose: returned texts are read back with
//! `parse_manifest_text` (JSON in CS-09-1; YAML once design Q1 is approved —
//! the inputs below are JSON, which is valid YAML 1.2).
//!
//! No cluster needed except `e2e_kind_manifest_*` (`K8X_E2E=1`, `just it`).

mod support;

use std::sync::Arc;
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::manifest::{
    APPLY_STRIPPED_METADATA, ApplyOutcome, DISPLAY_STRIPPED_METADATA, DryRunOutcome, FIELD_MANAGER,
    FieldConflict, InvalidCause, LAST_APPLIED_ANNOTATION, MANIFEST_TICKET_TTL, MANIFEST_TICKETS_CAP,
    MANIFEST_TICKETS_PER_WINDOW_CAP, MANIFEST_TIMEOUT, MAX_MANIFEST_DEPTH, MAX_MANIFEST_RESPONSE_BYTES,
    MAX_MANIFEST_TEXT_BYTES, ManifestApplyRequest, ManifestDryRunRequest, ManifestFormat, ManifestLimits,
    ManifestOwner, ManifestSession, ManifestView, ResourceRef, SECRET_MASK, TICKET_ID_PREFIX,
    parse_manifest_text, prepare_apply_body, render_manifest, view_manifest,
};
use serde_json::{Value, json};
use support::{Fake, Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS09";
const B64_MARKER: &str = "QjY0LU1BUktFUi1DUzA5";
const CM_PATH: &str = "/api/v1/namespaces/shop/configmaps/app-config";
const SECRET_PATH: &str = "/api/v1/namespaces/shop/secrets/db";
const T: Duration = Duration::from_secs(5);
const DRY_RUN_QUERY: &str = "dryRun=All&fieldManager=k8x&fieldValidation=Strict";
const APPLY_QUERY: &str = "fieldManager=k8x&fieldValidation=Strict";

fn cm_ref() -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "configmaps".to_owned(),
        namespace: Some("shop".to_owned()),
        name: "app-config".to_owned(),
    }
}

fn secret_ref() -> ResourceRef {
    ResourceRef {
        resource: "secrets".to_owned(),
        name: "db".to_owned(),
        ..cm_ref()
    }
}

/// Connection handle in the shape `dry_run`/`apply` take (tickets are bound to
/// its identity — spec-owner ruling after the Zone B security review).
fn arc_conn(port: u16) -> Arc<k8x_kube::client::ClusterConnection> {
    Arc::new(conn_for(port))
}

fn owner(window: &str) -> ManifestOwner {
    ManifestOwner {
        window_label: window.to_owned(),
        cluster_id: "kind".to_owned(),
    }
}

/// Live ConfigMap as the API server returns it (server-set fields included).
fn live_cm(mode: &str) -> Value {
    json!({
        "apiVersion": "v1",
        "kind": "ConfigMap",
        "metadata": {
            "name": "app-config",
            "namespace": "shop",
            "uid": "6f1c2d3e-0000-4000-8000-000000000001",
            "resourceVersion": "4242",
            "creationTimestamp": "2026-11-01T10:00:00Z",
            "labels": { "app": "shop" },
            "managedFields": [
                { "manager": "kubectl", "operation": "Apply", "apiVersion": "v1", "fieldsType": "FieldsV1",
                  "fieldsV1": { "f:data": { "f:mode": {} } } }
            ]
        },
        "data": { "mode": mode }
    })
}

/// `live_cm` after display normalization (managedFields + resourceVersion gone).
fn shown_cm(mode: &str) -> Value {
    let mut v = live_cm(mode);
    let meta = v["metadata"].as_object_mut().expect("metadata");
    meta.remove("managedFields");
    meta.remove("resourceVersion");
    v
}

/// What the user sends back after editing `data.mode` (everything else as shown,
/// plus a `status` and the server fields — all must be stripped from the body).
fn edited_text(mode: &str) -> String {
    let mut v = live_cm(mode);
    v["status"] = json!({ "phase": "ignored" });
    v.to_string()
}

/// The SSA body k8x must send for `edited_text(mode)`.
fn apply_body(mode: &str) -> Value {
    json!({
        "apiVersion": "v1",
        "kind": "ConfigMap",
        "metadata": { "name": "app-config", "namespace": "shop", "labels": { "app": "shop" } },
        "data": { "mode": mode }
    })
}

fn dry_run_request(text: String, force: bool) -> ManifestDryRunRequest {
    ManifestDryRunRequest {
        cluster_id: "kind".to_owned(),
        target: cm_ref(),
        text,
        force,
    }
}

fn apply_request(ticket: &str) -> ManifestApplyRequest {
    ManifestApplyRequest {
        cluster_id: "kind".to_owned(),
        ticket_id: ticket.to_owned(),
    }
}

fn parsed(text: &str) -> Value {
    parse_manifest_text(text).expect("returned text parses back")
}

fn invalid_msg(err: K8xError) -> String {
    match err {
        K8xError::IpcValidation(m) => m,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8xError::K8s, got {other:?}"),
    }
}

fn ticket_of(outcome: &DryRunOutcome) -> String {
    match outcome {
        DryRunOutcome::Ready { ticket_id, .. } => ticket_id.clone(),
        other => panic!("expected Ready, got {other:?}"),
    }
}

fn ok_cm_fake(result_mode: &str) -> Fake {
    let mut result = live_cm(result_mode);
    result["metadata"]["resourceVersion"] = json!("4243");
    fake_api(vec![
        (
            "GET /api/v1/namespaces/shop/configmaps/app-config",
            json_reply("200 OK", &live_cm("blue")),
        ),
        (
            "PATCH /api/v1/namespaces/shop/configmaps/app-config",
            json_reply("200 OK", &result),
        ),
    ])
}

fn status_409(causes: Value) -> Reply {
    json_reply(
        "409 Conflict",
        &json!({
            "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
            "message": format!("Apply failed with conflicts: {MARKER}"),
            "reason": "Conflict", "code": 409,
            "details": { "name": "app-config", "kind": "configmaps", "causes": causes }
        }),
    )
}

// ---------------------------------------------------------------------------
// frozen surface
// ---------------------------------------------------------------------------

#[test]
fn frozen_constants() {
    assert_eq!(MANIFEST_TIMEOUT, Duration::from_secs(15));
    assert_eq!(MAX_MANIFEST_RESPONSE_BYTES, 4 * 1024 * 1024);
    assert_eq!(MAX_MANIFEST_TEXT_BYTES, 1024 * 1024);
    assert_eq!(MAX_MANIFEST_DEPTH, 64);
    assert_eq!(FIELD_MANAGER, "k8x");
    assert_eq!(SECRET_MASK, "<masked>");
    assert_eq!(
        LAST_APPLIED_ANNOTATION,
        "kubectl.kubernetes.io/last-applied-configuration"
    );
    assert_eq!(DISPLAY_STRIPPED_METADATA, ["managedFields", "resourceVersion"]);
    assert!(APPLY_STRIPPED_METADATA.contains(&"managedFields"));
    assert!(APPLY_STRIPPED_METADATA.contains(&"uid"));
    assert_eq!(TICKET_ID_PREFIX, "m-");
    assert_eq!(MANIFEST_TICKET_TTL, Duration::from_secs(600));
    assert_eq!((MANIFEST_TICKETS_PER_WINDOW_CAP, MANIFEST_TICKETS_CAP), (4, 16));
}

#[test]
fn wire_shapes() {
    let ready = DryRunOutcome::Ready {
        ticket_id: "m-1".into(),
        live: "{}".into(),
        result: "{}".into(),
        format: ManifestFormat::Json,
        changed: true,
        force: false,
    };
    assert_eq!(
        serde_json::to_value(&ready).expect("ser"),
        json!({ "type": "ready", "ticketId": "m-1", "live": "{}", "result": "{}", "format": "json",
                "changed": true, "force": false })
    );
    let conflict = DryRunOutcome::Conflict {
        conflicts: vec![FieldConflict {
            manager: Some("helm".into()),
            field: ".data.mode".into(),
        }],
    };
    assert_eq!(
        serde_json::to_value(&conflict).expect("ser"),
        json!({ "type": "conflict", "conflicts": [{ "manager": "helm", "field": ".data.mode" }] })
    );
    let invalid = ApplyOutcome::Invalid {
        causes: vec![InvalidCause {
            field: None,
            reason: "Invalid".into(),
        }],
    };
    assert_eq!(
        serde_json::to_value(&invalid).expect("ser"),
        json!({ "type": "invalid", "causes": [{ "field": null, "reason": "Invalid" }] })
    );
    let applied = ApplyOutcome::Applied {
        text: "{}".into(),
        format: ManifestFormat::Yaml,
    };
    assert_eq!(
        serde_json::to_value(&applied).expect("ser"),
        json!({ "type": "applied", "text": "{}", "format": "yaml" })
    );
    let view = ManifestView {
        text: "{}".into(),
        format: ManifestFormat::Json,
        masked: false,
        editable: true,
        kind: "ConfigMap".into(),
        api_version: "v1".into(),
    };
    assert_eq!(
        serde_json::to_value(&view).expect("ser"),
        json!({ "text": "{}", "format": "json", "masked": false, "editable": true, "kind": "ConfigMap",
                "apiVersion": "v1" })
    );
    // Untrusted requests: exact keys, unknown keys refused (no context/kubeconfig smuggling).
    let ok: ManifestDryRunRequest = serde_json::from_value(json!({
        "clusterId": "kind", "text": "{}", "force": false,
        "target": { "group": "", "version": "v1", "resource": "configmaps", "namespace": "shop", "name": "a" }
    }))
    .expect("exact keys deserialize");
    assert_eq!(ok.target.namespace.as_deref(), Some("shop"));
    for extra in [json!({ "context": "prod" }), json!({ "kubeconfig": "/x" })] {
        let mut req = json!({
            "clusterId": "kind", "text": "{}", "force": false,
            "target": { "group": "", "version": "v1", "resource": "configmaps", "namespace": null, "name": "a" }
        });
        req.as_object_mut()
            .expect("obj")
            .extend(extra.as_object().expect("obj").clone());
        assert!(serde_json::from_value::<ManifestDryRunRequest>(req).is_err());
    }
    let bad_target = json!({ "group": "", "version": "v1", "resource": "pods", "namespace": null, "name": "a",
                             "cluster": "prod" });
    assert!(serde_json::from_value::<ResourceRef>(bad_target).is_err());
    assert!(
        serde_json::from_value::<ManifestApplyRequest>(
            json!({ "clusterId": "k", "ticketId": "m-1", "force": true })
        )
        .is_err()
    );
}

// ---------------------------------------------------------------------------
// ResourceRef
// ---------------------------------------------------------------------------

#[test]
fn resource_ref_paths_and_api_version() {
    let pod = ResourceRef {
        resource: "pods".into(),
        name: "web-0".into(),
        ..cm_ref()
    };
    pod.validate().expect("valid pod ref");
    assert_eq!(pod.collection_path(), "/api/v1/namespaces/shop/pods");
    assert_eq!(pod.api_version(), "v1");
    assert!(!pod.is_secret());
    assert!(secret_ref().is_secret());

    let deploy = ResourceRef {
        group: "apps".into(),
        version: "v1".into(),
        resource: "deployments".into(),
        namespace: Some("shop".into()),
        name: "api".into(),
    };
    deploy.validate().expect("valid deployment ref");
    assert_eq!(
        deploy.collection_path(),
        "/apis/apps/v1/namespaces/shop/deployments"
    );
    assert_eq!(deploy.api_version(), "apps/v1");

    // Cluster-scoped, RBAC-style name with ':' (path-segment rules, not DNS).
    let role = ResourceRef {
        group: "rbac.authorization.k8s.io".into(),
        version: "v1".into(),
        resource: "clusterroles".into(),
        namespace: None,
        name: "system:controller:job-controller".into(),
    };
    role.validate().expect("valid clusterrole ref");
    assert_eq!(
        role.collection_path(),
        "/apis/rbac.authorization.k8s.io/v1/clusterroles"
    );
    // A "secrets" resource of another group is not the core Secret.
    let other = ResourceRef {
        group: "example.com".into(),
        ..secret_ref()
    };
    assert!(!other.is_secret());
}

#[test]
fn resource_ref_rejects_path_injection_without_echo() {
    let cases: Vec<(ResourceRef, &str)> = vec![
        (
            ResourceRef {
                name: "a/b".into(),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                name: "..".into(),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                name: ".".into(),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                name: "a%2fb".into(),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                name: "a?watch=1".into(),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                name: "a#b".into(),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                name: String::new(),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                name: "x".repeat(254),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                name: format!("a\u{202E}{MARKER}"),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                name: "a b".into(),
                ..cm_ref()
            },
            "name",
        ),
        (
            ResourceRef {
                namespace: Some("Shop".into()),
                ..cm_ref()
            },
            "namespace",
        ),
        (
            ResourceRef {
                namespace: Some("a/b".into()),
                ..cm_ref()
            },
            "namespace",
        ),
        (
            ResourceRef {
                group: "apps/x".into(),
                ..cm_ref()
            },
            "group",
        ),
        (
            ResourceRef {
                group: "Apps".into(),
                ..cm_ref()
            },
            "group",
        ),
        (
            ResourceRef {
                version: "v1/x".into(),
                ..cm_ref()
            },
            "version",
        ),
        (
            ResourceRef {
                version: String::new(),
                ..cm_ref()
            },
            "version",
        ),
        (
            ResourceRef {
                resource: "pods/exec".into(),
                ..cm_ref()
            },
            "resource",
        ),
        (
            ResourceRef {
                resource: "Pods".into(),
                ..cm_ref()
            },
            "resource",
        ),
    ];
    for (r, field) in cases {
        let msg = invalid_msg(r.validate().expect_err("must be rejected"));
        assert!(msg.contains(field), "{field}: {msg}");
        assert!(
            !msg.contains('\u{202E}') && !msg.chars().any(char::is_control),
            "{msg:?}"
        );
    }
}

// ---------------------------------------------------------------------------
// view
// ---------------------------------------------------------------------------

#[tokio::test]
async fn view_gets_once_strips_noise_and_renders() {
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &live_cm("blue")))]);
    let view = view_manifest(&conn_for(fake.port), &cm_ref(), T)
        .await
        .expect("view");
    assert_eq!(parsed(&view.text), shown_cm("blue"));
    assert!(!view.masked);
    assert!(view.editable);
    assert_eq!(
        (view.kind.as_str(), view.api_version.as_str()),
        ("ConfigMap", "v1")
    );
    let seen = fake.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!(
        (seen[0].method.as_str(), seen[0].target.as_str()),
        ("GET", CM_PATH)
    );
}

#[tokio::test]
async fn view_masks_secret_values_and_last_applied() {
    let secret = json!({
        "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
        "metadata": {
            "name": "db", "namespace": "shop", "resourceVersion": "7",
            "annotations": {
                "team": "payments",
                LAST_APPLIED_ANNOTATION: format!("{{\"data\":{{\"password\":\"{B64_MARKER}\"}},\"x\":\"{MARKER}\"}}")
            }
        },
        "data": { "password": B64_MARKER, "user": B64_MARKER },
        "stringData": { "token": MARKER }
    });
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &secret))]);
    let view = view_manifest(&conn_for(fake.port), &secret_ref(), T)
        .await
        .expect("view");
    assert!(view.masked);
    assert!(!view.editable, "Secrets are view-only");
    assert!(!view.text.contains(MARKER) && !view.text.contains(B64_MARKER));
    assert!(!format!("{view:?}").contains(MARKER));
    let v = parsed(&view.text);
    assert_eq!(v["data"], json!({ "password": SECRET_MASK, "user": SECRET_MASK }));
    assert_eq!(v["stringData"], json!({ "token": SECRET_MASK }));
    assert_eq!(
        v["metadata"]["annotations"][LAST_APPLIED_ANNOTATION],
        json!(SECRET_MASK)
    );
    assert_eq!(v["metadata"]["annotations"]["team"], json!("payments"));
    assert_eq!(v["type"], json!("Opaque"));

    // Defense in depth: a Secret body behind a non-secret path is masked too.
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &secret))]);
    let view = view_manifest(&conn_for(fake.port), &cm_ref(), T)
        .await
        .expect("view");
    assert!(view.masked && !view.editable);
    assert!(!view.text.contains(MARKER) && !view.text.contains(B64_MARKER));
}

#[tokio::test]
async fn view_errors_are_static_and_never_echo_the_server_message() {
    let fake = fake_api(vec![(
        CM_PATH,
        status_reply("403 Forbidden", 403, "Forbidden", MARKER),
    )]);
    let err = view_manifest(&conn_for(fake.port), &cm_ref(), T)
        .await
        .expect_err("403");
    let (code, reason, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Forbidden);
    assert!(
        hint.contains("get") && hint.contains("configmaps") && hint.contains("shop"),
        "{hint}"
    );
    assert!(!reason.contains(MARKER) && !hint.contains(MARKER));

    let fake = fake_api(vec![(
        CM_PATH,
        status_reply("404 Not Found", 404, "NotFound", MARKER),
    )]);
    let err = view_manifest(&conn_for(fake.port), &cm_ref(), T)
        .await
        .expect_err("404");
    assert_eq!(k8s_parts(&err).0, K8sErrorCode::NotFound);
    assert!(!format!("{err:?}").contains(MARKER));

    let fake = fake_api(vec![(
        CM_PATH,
        raw_reply("200 OK", format!("{{\"kind\": {MARKER}").into_bytes()),
    )]);
    let err = view_manifest(&conn_for(fake.port), &cm_ref(), T)
        .await
        .expect_err("garbage");
    assert!(!format!("{err:?}").contains(MARKER));

    let fake = fake_api(vec![(CM_PATH, Reply::Hang)]);
    let err = view_manifest(&conn_for(fake.port), &cm_ref(), Duration::from_millis(300))
        .await
        .expect_err("hang");
    assert_eq!(k8s_parts(&err).1, "timeout");
}

#[tokio::test]
async fn view_over_cap_is_response_too_large() {
    let mut big = live_cm("blue");
    big["data"]["blob"] = json!("x".repeat(MAX_MANIFEST_RESPONSE_BYTES));
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &big))]);
    let err = view_manifest(&conn_for(fake.port), &cm_ref(), T)
        .await
        .expect_err("too large");
    assert_eq!(k8s_parts(&err).1, "response too large");
}

#[tokio::test]
async fn invalid_refs_make_zero_requests() {
    let fake = fake_api(vec![]);
    let conn = arc_conn(fake.port);
    let bad = ResourceRef {
        name: "a/../../secrets/x".into(),
        ..cm_ref()
    };
    invalid_msg(view_manifest(&conn, &bad, T).await.expect_err("bad ref"));
    let session = ManifestSession::new();
    let req = ManifestDryRunRequest {
        target: bad,
        ..dry_run_request(edited_text("green"), false)
    };
    invalid_msg(
        session
            .dry_run(&conn, owner("w1"), &req, T)
            .await
            .expect_err("bad ref"),
    );
    assert!(fake.seen().is_empty());
}

// ---------------------------------------------------------------------------
// parse / render / prepare (pure)
// ---------------------------------------------------------------------------

#[test]
fn parse_rejects_bad_documents_with_static_errors() {
    assert_eq!(
        parse_manifest_text("{\"a\": 1}").expect("object"),
        json!({ "a": 1 })
    );

    let over = format!("{{\"a\": \"{}\"}}", "x".repeat(MAX_MANIFEST_TEXT_BYTES));
    let msg = invalid_msg(parse_manifest_text(&over).expect_err("over cap"));
    assert!(msg.contains("MiB"), "{msg}");

    for not_object in ["[1, 2]", "\"just a string\"", "42", ""] {
        invalid_msg(parse_manifest_text(not_object).expect_err(not_object));
    }

    let broken = format!("{{\n  \"data\": {{\n    \"k\": {MARKER}\n");
    let msg = invalid_msg(parse_manifest_text(&broken).expect_err("syntax"));
    assert!(!msg.contains(MARKER), "parser text must never be echoed: {msg}");
    assert!(msg.contains("line"), "{msg}");

    let deep = format!(
        "{}1{}",
        "{\"a\":".repeat(MAX_MANIFEST_DEPTH + 1),
        "}".repeat(MAX_MANIFEST_DEPTH + 1)
    );
    invalid_msg(parse_manifest_text(&deep).expect_err("too deep"));
    let ok_depth = format!(
        "{}1{}",
        "{\"a\":".repeat(MAX_MANIFEST_DEPTH - 1),
        "}".repeat(MAX_MANIFEST_DEPTH - 1)
    );
    parse_manifest_text(&ok_depth).expect("within depth");
}

#[test]
fn render_escapes_invisible_and_bidi_chars_losslessly() {
    let tricky = "a\u{202E}b\u{200B}c\u{2028}d\u{7F}e\u{FEFF}f\u{E0041}g";
    let v = json!({ "apiVersion": "v1", "kind": "ConfigMap", "metadata": { "name": "x", "labels": { "l": tricky } },
                    "data": { tricky: "multi\nline" } });
    let text = render_manifest(&v).expect("render");
    for c in [
        '\u{202E}',
        '\u{200B}',
        '\u{2028}',
        '\u{7F}',
        '\u{FEFF}',
        '\u{E0041}',
    ] {
        assert!(!text.contains(c), "{c:?} must be escaped");
    }
    assert_eq!(parsed(&text), v, "escaping is lossless");
}

#[test]
fn prepare_apply_body_strips_server_fields_and_checks_identity() {
    let doc = parsed(&edited_text("green"));
    assert_eq!(
        prepare_apply_body(&cm_ref(), doc.clone()).expect("body"),
        apply_body("green")
    );

    // namespace absent ⇒ the target's
    let mut no_ns = doc.clone();
    no_ns["metadata"]
        .as_object_mut()
        .expect("meta")
        .remove("namespace");
    assert_eq!(
        prepare_apply_body(&cm_ref(), no_ns).expect("body"),
        apply_body("green")
    );

    let mutate = |f: &dyn Fn(&mut Value)| {
        let mut d = doc.clone();
        f(&mut d);
        d
    };
    let cases: Vec<(Value, &str)> = vec![
        (
            mutate(&|d| d["metadata"]["name"] = json!("other")),
            "metadata.name",
        ),
        (
            mutate(&|d| d["metadata"]["namespace"] = json!("prod")),
            "metadata.namespace",
        ),
        (mutate(&|d| d["apiVersion"] = json!("apps/v1")), "apiVersion"),
        (
            mutate(&|d| {
                d.as_object_mut().expect("obj").remove("kind");
            }),
            "kind",
        ),
        (mutate(&|d| d["kind"] = json!("Secret")), "Secret"),
    ];
    for (d, needle) in cases {
        let msg = invalid_msg(prepare_apply_body(&cm_ref(), d).expect_err(needle));
        assert!(msg.contains(needle), "{needle}: {msg}");
    }
    let secret_doc =
        json!({ "apiVersion": "v1", "kind": "Secret", "metadata": { "name": "db" }, "data": {} });
    let msg = invalid_msg(prepare_apply_body(&secret_ref(), secret_doc).expect_err("secret"));
    assert!(msg.contains("Secret"), "{msg}");
}

// ---------------------------------------------------------------------------
// dry-run / apply
// ---------------------------------------------------------------------------

#[tokio::test]
async fn dry_run_sends_one_ssa_patch_and_issues_a_ticket() {
    let fake = ok_cm_fake("green");
    let session = ManifestSession::new();
    let outcome = session
        .dry_run(
            &arc_conn(fake.port),
            owner("w1"),
            &dry_run_request(edited_text("green"), false),
            T,
        )
        .await
        .expect("dry-run");
    let DryRunOutcome::Ready {
        ticket_id,
        live,
        result,
        changed,
        force,
        ..
    } = &outcome
    else {
        panic!("expected Ready, got {outcome:?}");
    };
    assert!(ticket_id.starts_with(TICKET_ID_PREFIX), "{ticket_id}");
    assert!(*changed && !*force);
    assert_eq!(parsed(live), shown_cm("blue"));
    assert_eq!(parsed(result), shown_cm("green"));
    assert_eq!(session.len(), 1);

    let seen = fake.seen();
    assert_eq!(seen.len(), 2, "one live GET + one dry-run PATCH");
    assert_eq!(
        (seen[0].method.as_str(), seen[0].target.as_str()),
        ("GET", CM_PATH)
    );
    assert_eq!((seen[1].method.as_str(), seen[1].path()), ("PATCH", CM_PATH));
    assert_eq!(seen[1].query(), DRY_RUN_QUERY);
    assert_eq!(seen[1].content_type, "application/apply-patch+yaml");
    let body: Value = serde_json::from_str(&seen[1].body).expect("JSON body");
    assert_eq!(body, apply_body("green"));
}

#[tokio::test]
async fn dry_run_without_effect_reports_unchanged() {
    let fake = ok_cm_fake("blue");
    let session = ManifestSession::new();
    let outcome = session
        .dry_run(
            &arc_conn(fake.port),
            owner("w1"),
            &dry_run_request(edited_text("blue"), false),
            T,
        )
        .await
        .expect("dry-run");
    assert!(
        matches!(outcome, DryRunOutcome::Ready { changed: false, .. }),
        "{outcome:?}"
    );
}

#[tokio::test]
async fn dry_run_conflict_returns_owners_without_echo() {
    let causes = json!([
        { "reason": "FieldManagerConflict", "message": "conflict with \"helm\" using v1", "field": ".data.mode" },
        { "reason": "FieldManagerConflict",
          "message": "conflict with \"kube-controller-manager\" with subresource \"status\" using v1",
          "field": ".data.size" },
        { "reason": "FieldManagerConflict", "message": format!("{MARKER} no manager here"), "field": ".data.x" },
        { "reason": "FieldValueInvalid", "message": MARKER, "field": ".data.y" }
    ]);
    let fake = fake_api(vec![
        (
            "GET /api/v1/namespaces/shop/configmaps/app-config",
            json_reply("200 OK", &live_cm("blue")),
        ),
        (
            "PATCH /api/v1/namespaces/shop/configmaps/app-config",
            status_409(causes),
        ),
    ]);
    let session = ManifestSession::new();
    let outcome = session
        .dry_run(
            &arc_conn(fake.port),
            owner("w1"),
            &dry_run_request(edited_text("green"), false),
            T,
        )
        .await
        .expect("conflict is an outcome, not an error");
    assert_eq!(
        outcome,
        DryRunOutcome::Conflict {
            conflicts: vec![
                FieldConflict {
                    manager: Some("helm".into()),
                    field: ".data.mode".into()
                },
                FieldConflict {
                    manager: Some("kube-controller-manager".into()),
                    field: ".data.size".into()
                },
                FieldConflict {
                    manager: None,
                    field: ".data.x".into()
                },
            ]
        }
    );
    assert!(session.is_empty(), "no ticket without a successful dry-run");
    assert!(!serde_json::to_string(&outcome).expect("ser").contains(MARKER));
}

#[tokio::test]
async fn forced_dry_run_ticket_applies_with_force_and_the_same_body() {
    let fake = ok_cm_fake("green");
    let conn = arc_conn(fake.port);
    let session = ManifestSession::new();
    let outcome = session
        .dry_run(
            &conn,
            owner("w1"),
            &dry_run_request(edited_text("green"), true),
            T,
        )
        .await
        .expect("dry-run");
    assert!(
        matches!(outcome, DryRunOutcome::Ready { force: true, .. }),
        "{outcome:?}"
    );
    let applied = session
        .apply(&conn, "w1", &apply_request(&ticket_of(&outcome)), T)
        .await
        .expect("apply");
    assert!(matches!(applied, ApplyOutcome::Applied { .. }), "{applied:?}");
    let seen = fake.seen();
    let patches: Vec<_> = seen.iter().filter(|s| s.method == "PATCH").collect();
    assert_eq!(patches.len(), 2);
    assert_eq!(
        patches[0].query(),
        "dryRun=All&force=true&fieldManager=k8x&fieldValidation=Strict"
    );
    assert_eq!(
        patches[1].query(),
        "force=true&fieldManager=k8x&fieldValidation=Strict"
    );
    assert_eq!(
        patches[0].body, patches[1].body,
        "apply sends exactly what was dry-run"
    );
}

#[tokio::test]
async fn dry_run_422_returns_causes_without_messages() {
    let body = json!({
        "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
        "message": format!("ConfigMap is invalid: {MARKER}"), "reason": "Invalid", "code": 422,
        "details": { "causes": [
            { "reason": "FieldValueInvalid", "message": MARKER, "field": "data.mode" },
            { "reason": "not a token!", "message": MARKER, "field": "data.other" },
            { "reason": "FieldValueRequired", "message": MARKER }
        ] }
    });
    let fake = fake_api(vec![
        (
            "GET /api/v1/namespaces/shop/configmaps/app-config",
            json_reply("200 OK", &live_cm("blue")),
        ),
        (
            "PATCH /api/v1/namespaces/shop/configmaps/app-config",
            json_reply("422 Unprocessable Entity", &body),
        ),
    ]);
    let session = ManifestSession::new();
    let outcome = session
        .dry_run(
            &arc_conn(fake.port),
            owner("w1"),
            &dry_run_request(edited_text("green"), false),
            T,
        )
        .await
        .expect("invalid is an outcome");
    assert_eq!(
        outcome,
        DryRunOutcome::Invalid {
            causes: vec![
                InvalidCause {
                    field: Some("data.mode".into()),
                    reason: "FieldValueInvalid".into()
                },
                InvalidCause {
                    field: Some("data.other".into()),
                    reason: "Invalid".into()
                },
                InvalidCause {
                    field: None,
                    reason: "FieldValueRequired".into()
                },
            ]
        }
    );
    assert!(session.is_empty());
}

#[tokio::test]
async fn dry_run_403_is_static_and_names_patch() {
    let fake = fake_api(vec![
        (
            "GET /api/v1/namespaces/shop/configmaps/app-config",
            json_reply("200 OK", &live_cm("blue")),
        ),
        (
            "PATCH /api/v1/namespaces/shop/configmaps/app-config",
            status_reply("403 Forbidden", 403, "Forbidden", MARKER),
        ),
    ]);
    let session = ManifestSession::new();
    let err = session
        .dry_run(
            &arc_conn(fake.port),
            owner("w1"),
            &dry_run_request(edited_text("green"), false),
            T,
        )
        .await
        .expect_err("403");
    let (code, reason, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Forbidden);
    assert!(
        hint.contains("patch") && hint.contains("configmaps") && hint.contains("shop"),
        "{hint}"
    );
    assert!(!reason.contains(MARKER) && !hint.contains(MARKER));
    assert!(session.is_empty());
}

#[tokio::test]
async fn dry_run_refuses_secrets_mismatches_and_oversize_with_zero_requests() {
    let fake = fake_api(vec![]);
    let conn = arc_conn(fake.port);
    let session = ManifestSession::new();
    let secret_doc =
        json!({ "apiVersion": "v1", "kind": "Secret", "metadata": { "name": "db", "namespace": "shop" },
                             "data": { "password": B64_MARKER } })
        .to_string();
    let cases: Vec<(ManifestOwner, ManifestDryRunRequest, &str)> = vec![
        (
            owner("w1"),
            ManifestDryRunRequest {
                target: secret_ref(),
                ..dry_run_request(secret_doc.clone(), false)
            },
            "Secret",
        ),
        (
            owner("w1"),
            dry_run_request(secret_doc.replace("\"db\"", "\"app-config\""), false),
            "Secret",
        ),
        (
            owner("w1"),
            dry_run_request(edited_text("green").replace("app-config", "other"), false),
            "metadata.name",
        ),
        (
            owner("w1"),
            dry_run_request(
                format!("{{\"a\":\"{}\"}}", "x".repeat(MAX_MANIFEST_TEXT_BYTES)),
                false,
            ),
            "text",
        ),
        (
            owner("w1"),
            ManifestDryRunRequest {
                cluster_id: " ".into(),
                ..dry_run_request(edited_text("green"), false)
            },
            "clusterId",
        ),
        (
            ManifestOwner {
                window_label: "w1".into(),
                cluster_id: "other".into(),
            },
            dry_run_request(edited_text("green"), false),
            "clusterId",
        ),
    ];
    for (who, req, needle) in cases {
        let msg = invalid_msg(session.dry_run(&conn, who, &req, T).await.expect_err(needle));
        assert!(msg.contains(needle), "{needle}: {msg}");
        assert!(!msg.contains(MARKER) && !msg.contains(B64_MARKER));
    }
    assert!(fake.seen().is_empty(), "refused before any request");
    assert!(session.is_empty());
}

#[tokio::test]
async fn apply_consumes_the_ticket_and_sends_the_dry_run_body() {
    let fake = ok_cm_fake("green");
    let conn = arc_conn(fake.port);
    let session = ManifestSession::new();
    let outcome = session
        .dry_run(
            &conn,
            owner("w1"),
            &dry_run_request(edited_text("green"), false),
            T,
        )
        .await
        .expect("dry-run");
    let ticket = ticket_of(&outcome);
    let applied = session
        .apply(&conn, "w1", &apply_request(&ticket), T)
        .await
        .expect("apply");
    let ApplyOutcome::Applied { text, .. } = &applied else {
        panic!("expected Applied, got {applied:?}");
    };
    assert_eq!(parsed(text), shown_cm("green"));
    assert!(session.is_empty(), "single use");
    let seen = fake.seen();
    assert_eq!(seen.len(), 3);
    assert_eq!((seen[2].method.as_str(), seen[2].path()), ("PATCH", CM_PATH));
    assert_eq!(seen[2].query(), APPLY_QUERY);
    assert_eq!(seen[2].content_type, "application/apply-patch+yaml");
    assert_eq!(seen[2].body, seen[1].body);

    let msg = invalid_msg(
        session
            .apply(&conn, "w1", &apply_request(&ticket), T)
            .await
            .expect_err("reused"),
    );
    assert!(msg.contains("unknown or expired apply ticket"), "{msg}");
    assert_eq!(fake.seen().len(), 3, "a reused ticket sends nothing");
}

#[tokio::test]
async fn apply_refuses_foreign_and_unknown_tickets_without_consuming() {
    let fake = ok_cm_fake("green");
    let conn = arc_conn(fake.port);
    let session = ManifestSession::new();
    let ticket = ticket_of(
        &session
            .dry_run(
                &conn,
                owner("w1"),
                &dry_run_request(edited_text("green"), false),
                T,
            )
            .await
            .expect("dry-run"),
    );
    let before = fake.seen().len();
    let foreign_cluster = ManifestApplyRequest {
        cluster_id: "other".into(),
        ..apply_request(&ticket)
    };
    for (window, req) in [
        ("w2", apply_request(&ticket)),
        ("w1", foreign_cluster),
        ("w1", apply_request("m-999")),
    ] {
        let msg = invalid_msg(session.apply(&conn, window, &req, T).await.expect_err("refused"));
        assert!(msg.contains("unknown or expired apply ticket"), "{msg}");
    }
    for bad in [String::new(), "x".repeat(65)] {
        invalid_msg(
            session
                .apply(&conn, "w1", &apply_request(&bad), T)
                .await
                .expect_err("bad id"),
        );
    }
    assert_eq!(fake.seen().len(), before, "refusals send nothing");
    assert_eq!(session.len(), 1, "foreign attempts do not consume the ticket");
    session
        .apply(&conn, "w1", &apply_request(&ticket), T)
        .await
        .expect("owner applies");
}

#[tokio::test]
async fn apply_conflict_is_an_outcome_and_consumes_the_ticket() {
    // Same connection (tickets are bound to it): the dry-run PATCH succeeds,
    // then "someone else took the field" — the real apply answers 409.
    let api = gated_api(PatchMode::ConflictOnApply);
    let conn = arc_conn(api.port);
    let session = ManifestSession::new();
    let ticket = ticket_of(
        &session
            .dry_run(
                &conn,
                owner("w1"),
                &dry_run_request(edited_text("green"), false),
                T,
            )
            .await
            .expect("dry-run"),
    );
    let outcome = session
        .apply(&conn, "w1", &apply_request(&ticket), T)
        .await
        .expect("conflict is an outcome");
    assert_eq!(
        outcome,
        ApplyOutcome::Conflict {
            conflicts: vec![FieldConflict {
                manager: Some("helm".into()),
                field: ".data.mode".into()
            }]
        }
    );
    assert!(session.is_empty());
}

#[tokio::test]
async fn tickets_are_capped_evicted_oldest_and_closed_with_window_or_cluster() {
    let fake = ok_cm_fake("green");
    let conn = arc_conn(fake.port);
    let session = ManifestSession::with_limits(ManifestLimits {
        tickets_per_window: 2,
        tickets_total: 3,
        ticket_ttl: MANIFEST_TICKET_TTL,
    });
    let mut ids = Vec::new();
    for window in ["w1", "w1", "w1", "w2", "w2"] {
        let o = session
            .dry_run(
                &conn,
                owner(window),
                &dry_run_request(edited_text("green"), false),
                T,
            )
            .await
            .expect("dry-run");
        ids.push(ticket_of(&o));
    }
    // w1: t0 evicted by t2 (window cap 2); then w2's second ticket hits the
    // process cap 3 ⇒ the oldest overall (t1) is evicted.
    assert_eq!(session.len(), 3);
    let before = fake.seen().len();
    for evicted in [&ids[0], &ids[1]] {
        invalid_msg(
            session
                .apply(&conn, "w1", &apply_request(evicted), T)
                .await
                .expect_err("evicted"),
        );
    }
    assert_eq!(fake.seen().len(), before);
    assert_eq!(session.close_window("w2"), 2);
    assert_eq!(session.close_cluster("kind"), 1);
    assert!(session.is_empty());
    invalid_msg(
        session
            .apply(&conn, "w1", &apply_request(&ids[2]), T)
            .await
            .expect_err("closed"),
    );
}

#[tokio::test]
async fn tickets_expire() {
    let fake = ok_cm_fake("green");
    let conn = arc_conn(fake.port);
    let session = ManifestSession::with_limits(ManifestLimits {
        ticket_ttl: Duration::from_millis(50),
        ..ManifestLimits::default()
    });
    let ticket = ticket_of(
        &session
            .dry_run(
                &conn,
                owner("w1"),
                &dry_run_request(edited_text("green"), false),
                T,
            )
            .await
            .expect("dry-run"),
    );
    tokio::time::sleep(Duration::from_millis(150)).await;
    let before = fake.seen().len();
    let msg = invalid_msg(
        session
            .apply(&conn, "w1", &apply_request(&ticket), T)
            .await
            .expect_err("expired"),
    );
    assert!(msg.contains("unknown or expired apply ticket"), "{msg}");
    assert_eq!(fake.seen().len(), before);
}

// ---------------------------------------------------------------------------
// ruling after the Zone B security review (M1 / L1 / L3): tickets are bound to
// the dry-run's connection identity and to the window / cluster epoch; a 2xx
// body failing mid-read is an invalid response, not "too large".
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum PatchMode {
    /// Hold the PATCH reply until the test releases it.
    Gated,
    /// Dry-run (`dryRun=All`) succeeds at once; the real apply answers 409.
    ConflictOnApply,
    /// 2xx whose body is cut off mid-read (declared length never delivered).
    Truncated,
}

struct GatedApi {
    port: u16,
    patches: Arc<std::sync::atomic::AtomicUsize>,
    arrived: std::sync::mpsc::Receiver<()>,
    release: std::sync::mpsc::Sender<()>,
}

/// Minimal loopback API for the ConfigMap: GET answers `live_cm("blue")`
/// at once; the PATCH is gated or truncated per `mode`.
fn gated_api(mode: PatchMode) -> GatedApi {
    use std::io::{Read, Write};
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let patches = Arc::new(AtomicUsize::new(0));
    let (arrived_tx, arrived) = std::sync::mpsc::channel::<()>();
    let (release, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = Arc::new(Mutex::new(release_rx));
    let counter = Arc::clone(&patches);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let counter = Arc::clone(&counter);
            let arrived_tx = arrived_tx.clone();
            let release_rx = Arc::clone(&release_rx);
            std::thread::spawn(move || {
                let mut head = Vec::new();
                let mut buf = [0u8; 1024];
                while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buf) {
                        Ok(0) | Err(_) => return,
                        Ok(n) => head.extend_from_slice(&buf[..n]),
                    }
                }
                let split = head.windows(4).position(|w| w == b"\r\n\r\n").unwrap_or(0) + 4;
                let text = String::from_utf8_lossy(&head[..split]).to_string();
                let method = text.split(' ').next().unwrap_or_default().to_owned();
                let want: usize = text
                    .lines()
                    .find_map(|l| {
                        l.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(str::to_owned)
                    })
                    .and_then(|v| v.trim().parse().ok())
                    .unwrap_or(0);
                let mut have = head.len() - split;
                while have < want {
                    match stream.read(&mut buf) {
                        Ok(0) | Err(_) => return,
                        Ok(n) => have += n,
                    }
                }
                let ok = |v: &Value| {
                    let body = v.to_string();
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                };
                if method == "PATCH" {
                    counter.fetch_add(1, Ordering::SeqCst);
                    if mode == PatchMode::Truncated {
                        let _ = stream.write_all(
                            b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 4096\r\nConnection: close\r\n\r\n{\"apiVersion\":\"v1\"",
                        );
                        let _ = stream.flush();
                        return; // drop: the declared body never arrives
                    }
                    let mut result = live_cm("green");
                    result["metadata"]["resourceVersion"] = json!("4243");
                    if mode == PatchMode::ConflictOnApply {
                        if text.split(' ').nth(1).unwrap_or_default().contains("dryRun=All") {
                            let _ = stream.write_all(ok(&result).as_bytes());
                        } else {
                            let body = json!({
                                "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
                                "message": format!("Apply failed with conflicts: {MARKER}"),
                                "reason": "Conflict", "code": 409,
                                "details": { "name": "app-config", "kind": "configmaps", "causes": [
                                    { "reason": "FieldManagerConflict",
                                      "message": "conflict with \"helm\" using v1", "field": ".data.mode" }
                                ] }
                            })
                            .to_string();
                            let _ = stream.write_all(
                                format!(
                                    "HTTP/1.1 409 Conflict\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                                    body.len()
                                )
                                .as_bytes(),
                            );
                        }
                        let _ = stream.flush();
                        return;
                    }
                    let _ = arrived_tx.send(());
                    let _ = release_rx.lock().map(|rx| rx.recv());
                    let _ = stream.write_all(ok(&result).as_bytes());
                } else {
                    let _ = stream.write_all(ok(&live_cm("blue")).as_bytes());
                }
                let _ = stream.flush();
            });
        }
    });
    GatedApi {
        port,
        patches,
        arrived,
        release,
    }
}

async fn wait_for_patch(api: &GatedApi) {
    for _ in 0..500 {
        if api.arrived.try_recv().is_ok() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the dry-run PATCH never reached the fake API");
}

fn spawn_dry_run(
    session: &Arc<ManifestSession>,
    conn: &Arc<k8x_kube::client::ClusterConnection>,
    window: &str,
) -> tokio::task::JoinHandle<Result<DryRunOutcome, K8xError>> {
    let (session, conn, window) = (Arc::clone(session), Arc::clone(conn), window.to_owned());
    tokio::spawn(async move {
        session
            .dry_run(
                &conn,
                owner(&window),
                &dry_run_request(edited_text("green"), false),
                T,
            )
            .await
    })
}

fn patch_count(fake: &Fake) -> usize {
    fake.seen().iter().filter(|s| s.method == "PATCH").count()
}

#[tokio::test]
async fn apply_with_a_different_connection_is_refused_and_sends_nothing() {
    let fake = ok_cm_fake("green");
    let (conn_a, conn_b) = (arc_conn(fake.port), arc_conn(fake.port));
    let session = ManifestSession::new();
    let ticket = ticket_of(
        &session
            .dry_run(
                &conn_a,
                owner("w1"),
                &dry_run_request(edited_text("green"), false),
                T,
            )
            .await
            .expect("dry-run"),
    );
    assert_eq!(patch_count(&fake), 1, "only the dry-run PATCH so far");
    let msg = invalid_msg(
        session
            .apply(&conn_b, "w1", &apply_request(&ticket), T)
            .await
            .expect_err("a different connection must be refused"),
    );
    assert!(msg.contains("unknown or expired apply ticket"), "{msg}");
    assert_eq!(patch_count(&fake), 1, "zero requests for the refused apply");
    // Refusals keep the ticket (D8): the owning connection still applies it.
    session
        .apply(&conn_a, "w1", &apply_request(&ticket), T)
        .await
        .expect("same connection applies");
    assert_eq!(patch_count(&fake), 2);
}

#[tokio::test]
async fn revoke_drops_one_ticket() {
    let fake = ok_cm_fake("green");
    let conn = arc_conn(fake.port);
    let session = ManifestSession::new();
    let ticket = ticket_of(
        &session
            .dry_run(
                &conn,
                owner("w1"),
                &dry_run_request(edited_text("green"), false),
                T,
            )
            .await
            .expect("dry-run"),
    );
    assert!(session.revoke(&ticket));
    assert!(!session.revoke(&ticket), "second revoke finds nothing");
    assert!(session.is_empty());
    invalid_msg(
        session
            .apply(&conn, "w1", &apply_request(&ticket), T)
            .await
            .expect_err("revoked"),
    );
}

#[tokio::test]
async fn close_cluster_during_an_inflight_dry_run_leaves_no_usable_ticket() {
    let api = gated_api(PatchMode::Gated);
    let conn = arc_conn(api.port);
    let session = Arc::new(ManifestSession::new());
    let task = spawn_dry_run(&session, &conn, "w1");
    wait_for_patch(&api).await;
    // Disconnect / reconnect-replace runs while the dry-run awaits the PATCH.
    assert_eq!(session.close_cluster("kind"), 0, "no ticket exists yet");
    api.release.send(()).expect("release PATCH");
    let outcome = task.await.expect("join");
    let msg = invalid_msg(outcome.expect_err("no ticket may be issued after close_cluster"));
    assert!(!msg.is_empty());
    assert!(session.is_empty(), "no ticket survives");
    assert_eq!(api.patches.load(std::sync::atomic::Ordering::SeqCst), 1);
}

#[tokio::test]
async fn close_window_during_an_inflight_dry_run_leaves_no_usable_ticket() {
    let api = gated_api(PatchMode::Gated);
    let conn = arc_conn(api.port);
    let session = Arc::new(ManifestSession::new());
    let task = spawn_dry_run(&session, &conn, "w1");
    wait_for_patch(&api).await;
    // The window reloads (same label) while the dry-run awaits the PATCH.
    assert_eq!(session.close_window("w1"), 0, "no ticket exists yet");
    api.release.send(()).expect("release PATCH");
    let outcome = task.await.expect("join");
    invalid_msg(outcome.expect_err("no ticket may be issued after close_window"));
    assert!(session.is_empty(), "no ticket survives the reload");
    // Another window is unaffected.
    let other = spawn_dry_run(&session, &conn, "w2");
    wait_for_patch(&api).await;
    api.release.send(()).expect("release PATCH");
    ticket_of(&other.await.expect("join").expect("w2 dry-run"));
}

#[tokio::test]
async fn a_2xx_body_failing_mid_read_is_an_invalid_response_not_too_large() {
    let api = gated_api(PatchMode::Truncated);
    let conn = arc_conn(api.port);
    let session = ManifestSession::new();
    let err = session
        .dry_run(
            &conn,
            owner("w1"),
            &dry_run_request(edited_text("green"), false),
            T,
        )
        .await
        .expect_err("truncated body");
    assert_eq!(k8s_parts(&err).1, "invalid response");
    assert!(session.is_empty());
}

#[test]
fn debug_never_prints_document_text() {
    let req = dry_run_request(format!("{{\"data\":{{\"k\":\"{MARKER}\"}}}}"), false);
    assert!(!format!("{req:?}").contains(MARKER));
    let ready = DryRunOutcome::Ready {
        ticket_id: "m-1".into(),
        live: MARKER.into(),
        result: MARKER.into(),
        format: ManifestFormat::Json,
        changed: true,
        force: false,
    };
    assert!(!format!("{ready:?}").contains(MARKER));
    let applied = ApplyOutcome::Applied {
        text: MARKER.into(),
        format: ManifestFormat::Json,
    };
    assert!(!format!("{applied:?}").contains(MARKER));
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1): `just kind-up`, then
// `just it "-E 'test(e2e_kind_manifest)'"`
// ---------------------------------------------------------------------------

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

fn kubectl_apply(ns: &str, manifest: &str, extra: &[&str]) {
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{ns}-{}.yaml", extra.len()));
    std::fs::write(&path, manifest).expect("write manifest");
    let path = path.to_str().expect("utf8 path").to_owned();
    let mut args = vec!["apply", "-f", path.as_str()];
    args.extend_from_slice(extra);
    kubectl(&args);
}

/// Fresh namespace + ConfigMap `app-config` (`data.mode = blue`) + Secret `db`.
fn fixture(ns: &str) {
    let _ = std::process::Command::new("kubectl")
        .args(["delete", "namespace", ns, "--wait=true", "--ignore-not-found"])
        .output();
    kubectl(&["create", "namespace", ns]);
    kubectl(&[
        "-n",
        ns,
        "create",
        "configmap",
        "app-config",
        "--from-literal=mode=blue",
    ]);
    kubectl(&[
        "-n",
        ns,
        "create",
        "secret",
        "generic",
        "db",
        &format!("--from-literal=password={MARKER}"),
    ]);
}

fn cleanup(ns: &str) {
    let _ = std::process::Command::new("kubectl")
        .args(["delete", "namespace", ns, "--wait=false", "--ignore-not-found"])
        .output();
}

async fn e2e_conn() -> Arc<k8x_kube::client::ClusterConnection> {
    Arc::new(
        k8x_kube::client::ClusterConnection::connect(None)
            .await
            .expect("kind cluster reachable via KUBECONFIG set by `just it`"),
    )
}

fn ns_ref(ns: &str, resource: &str, name: &str) -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".into(),
        resource: resource.into(),
        namespace: Some(ns.into()),
        name: name.into(),
    }
}

/// The viewed object with `data.<key>` set, as the editor would send it.
/// SSA (`force=false`) conflicts with ANY manager owning a field whose value
/// changes — including the Update manager `kubectl-create` — so the happy path
/// adds a field nobody owns; `edit_mode` is for the owned/conflict path.
fn edit_key(view_text: &str, key: &str, value: &str) -> String {
    let mut v = parsed(view_text);
    v["data"][key] = json!(value);
    v.to_string()
}

fn edit_mode(view_text: &str, mode: &str) -> String {
    edit_key(view_text, "mode", mode)
}

#[tokio::test]
async fn e2e_kind_manifest_configmap_view_dry_run_apply() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_manifest)'\"`)");
        return;
    }
    let ns = "k8x-e2e-yaml-apply";
    fixture(ns);
    let conn = e2e_conn().await;
    let target = ns_ref(ns, "configmaps", "app-config");
    let view = view_manifest(&conn, &target, MANIFEST_TIMEOUT)
        .await
        .expect("view");
    assert!(view.editable && !view.masked);
    assert!(parsed(&view.text)["metadata"].get("managedFields").is_none());

    let session = ManifestSession::new();
    let req = ManifestDryRunRequest {
        cluster_id: "kind".into(),
        target: target.clone(),
        text: edit_key(&view.text, "extra", "green"),
        force: false,
    };
    let own = ManifestOwner {
        window_label: "main".into(),
        cluster_id: "kind".into(),
    };
    let outcome = session
        .dry_run(&conn, own, &req, MANIFEST_TIMEOUT)
        .await
        .expect("dry-run");
    let DryRunOutcome::Ready {
        ticket_id,
        live,
        result,
        changed: true,
        ..
    } = &outcome
    else {
        panic!("expected a changed Ready, got {outcome:?}");
    };
    assert!(parsed(live)["data"].get("extra").is_none());
    assert_eq!(parsed(result)["data"]["extra"], json!("green"));
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "configmap",
            "app-config",
            "-o",
            "jsonpath={.data.extra}"
        ]),
        "",
        "dry-run must not persist"
    );
    let applied = session
        .apply(&conn, "main", &apply_request(ticket_id), MANIFEST_TIMEOUT)
        .await
        .expect("apply");
    assert!(matches!(applied, ApplyOutcome::Applied { .. }), "{applied:?}");
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "configmap",
            "app-config",
            "-o",
            "jsonpath={.data.extra}"
        ]),
        "green"
    );
    let managers = kubectl(&[
        "-n",
        ns,
        "get",
        "configmap",
        "app-config",
        "--show-managed-fields",
        "-o",
        "jsonpath={.metadata.managedFields[*].manager}",
    ]);
    assert!(
        managers.split_whitespace().any(|m| m == FIELD_MANAGER),
        "{managers}"
    );
    cleanup(ns);
}

#[tokio::test]
async fn e2e_kind_manifest_conflict_then_force() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_manifest)'\"`)");
        return;
    }
    let ns = "k8x-e2e-yaml-conflict";
    fixture(ns);
    // Another field manager owns data.mode via SSA.
    kubectl_apply(
        ns,
        &format!(
            "apiVersion: v1\nkind: ConfigMap\nmetadata: {{ name: app-config, namespace: {ns} }}\ndata: {{ mode: red }}\n"
        ),
        &["--server-side", "--field-manager=e2e-other", "--force-conflicts"],
    );
    let conn = e2e_conn().await;
    let target = ns_ref(ns, "configmaps", "app-config");
    let view = view_manifest(&conn, &target, MANIFEST_TIMEOUT)
        .await
        .expect("view");
    let session = ManifestSession::new();
    let own = || ManifestOwner {
        window_label: "main".into(),
        cluster_id: "kind".into(),
    };
    let req = |force| ManifestDryRunRequest {
        cluster_id: "kind".into(),
        target: target.clone(),
        text: edit_mode(&view.text, "green"),
        force,
    };
    let outcome = session
        .dry_run(&conn, own(), &req(false), MANIFEST_TIMEOUT)
        .await
        .expect("dry-run");
    let DryRunOutcome::Conflict { conflicts } = &outcome else {
        panic!("expected Conflict, got {outcome:?}");
    };
    assert!(
        conflicts
            .iter()
            .any(|c| c.manager.as_deref() == Some("e2e-other") && c.field.contains("mode")),
        "{conflicts:?}"
    );
    let forced = session
        .dry_run(&conn, own(), &req(true), MANIFEST_TIMEOUT)
        .await
        .expect("forced dry-run");
    let applied = session
        .apply(
            &conn,
            "main",
            &apply_request(&ticket_of(&forced)),
            MANIFEST_TIMEOUT,
        )
        .await
        .expect("forced apply");
    assert!(matches!(applied, ApplyOutcome::Applied { .. }), "{applied:?}");
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "configmap",
            "app-config",
            "-o",
            "jsonpath={.data.mode}"
        ]),
        "green"
    );
    cleanup(ns);
}

#[tokio::test]
async fn e2e_kind_manifest_secret_view_is_masked_and_read_only() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_manifest)'\"`)");
        return;
    }
    let ns = "k8x-e2e-yaml-secret";
    fixture(ns);
    let conn = e2e_conn().await;
    let target = ns_ref(ns, "secrets", "db");
    let view = view_manifest(&conn, &target, MANIFEST_TIMEOUT)
        .await
        .expect("view");
    assert!(view.masked && !view.editable);
    assert!(!view.text.contains(MARKER));
    assert_eq!(parsed(&view.text)["data"]["password"], json!(SECRET_MASK));
    let session = ManifestSession::new();
    let req = ManifestDryRunRequest {
        cluster_id: "kind".into(),
        target,
        text: view.text.clone(),
        force: false,
    };
    let own = ManifestOwner {
        window_label: "main".into(),
        cluster_id: "kind".into(),
    };
    invalid_msg(
        session
            .dry_run(&conn, own, &req, MANIFEST_TIMEOUT)
            .await
            .expect_err("view-only"),
    );
    cleanup(ns);
}
