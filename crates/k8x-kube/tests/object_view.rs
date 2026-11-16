//! CS-21 slice 21-2b.1 acceptance tests — `view_object` / `object_events`
//! (openspec/changes/cs-21-nav-inspector/design.md "21-2b Backend").
//! Planner-owned — READ-ONLY for implementers. RED until 21-2b.2.
//!
//! No cluster needed except `e2e_kind_object_view_*` (`K8X_E2E=1`, `just it`).

mod support;

use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::events::{
    KubeEventType, MAX_EVENT_MESSAGE_BYTES, MAX_EVENT_REASON_BYTES, MAX_EVENTS_FETCH, MAX_EVENTS_LIST_BYTES,
};
use k8x_kube::manifest::{
    LAST_APPLIED_ANNOTATION, MAX_MANIFEST_RESPONSE_BYTES, MAX_MANIFEST_TEXT_BYTES, MAX_OBJECT_NAME_LEN,
    ResourceRef, SECRET_MASK,
};
use k8x_kube::object_view::{ObjectView, object_events, view_object};
use serde_json::{Value, json};
use support::{Fake, Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS21";
const B64_MARKER: &str = "QjY0LU1BUktFUi1DUzIx";
const T: Duration = Duration::from_secs(5);
const DEPLOY_PATH: &str = "/apis/apps/v1/namespaces/shop/deployments/web";
const NODE_PATH: &str = "/api/v1/nodes/worker-1";
const SECRET_PATH: &str = "/api/v1/namespaces/shop/secrets/db";
const NS_EVENTS: &str = "/api/v1/namespaces/shop/events";
const ALL_EVENTS: &str = "/api/v1/events";

fn deploy_ref() -> ResourceRef {
    ResourceRef {
        group: "apps".to_owned(),
        version: "v1".to_owned(),
        resource: "deployments".to_owned(),
        namespace: Some("shop".to_owned()),
        name: "web".to_owned(),
    }
}

fn node_ref() -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "nodes".to_owned(),
        namespace: None,
        name: "worker-1".to_owned(),
    }
}

fn secret_ref() -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "secrets".to_owned(),
        namespace: Some("shop".to_owned()),
        name: "db".to_owned(),
    }
}

fn live_deploy() -> Value {
    json!({
        "apiVersion": "apps/v1", "kind": "Deployment",
        "metadata": {
            "name": "web", "namespace": "shop", "uid": "u-1", "resourceVersion": "9",
            "labels": { "app": "web" }, "finalizers": ["example.com/f"],
            "ownerReferences": [{ "apiVersion": "v1", "kind": "Foo", "name": "o", "uid": "u-2", "controller": true }]
        },
        "spec": { "replicas": 3, "selector": { "matchLabels": { "app": "web" } } },
        "status": { "readyReplicas": 3 }
    })
}

fn live_secret() -> Value {
    json!({
        "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
        "metadata": {
            "name": "db", "namespace": "shop",
            "annotations": {
                "team": "payments",
                LAST_APPLIED_ANNOTATION: format!("{{\"data\":{{\"p\":\"{B64_MARKER}\"}},\"x\":\"{MARKER}\"}}")
            }
        },
        "data": { "password": B64_MARKER, "user": B64_MARKER },
        "stringData": { "token": MARKER }
    })
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8xError::K8s, got {other:?}"),
    }
}

fn is_invalid(err: &K8xError) -> bool {
    matches!(err, K8xError::IpcValidation(_))
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16)
        {
            out.push(v);
            i += 3;
        } else {
            out.push(if b[i] == b'+' { b' ' } else { b[i] });
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Decoded value of query parameter `key` of the single request seen.
fn query_param(fake: &Fake, key: &str) -> Option<String> {
    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "exactly one request expected: {seen:?}");
    seen[0]
        .query()
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .find(|(k, _)| *k == key)
        .map(|(_, v)| pct_decode(v))
}

fn ev(name: &str, kind: &str, obj: &str, ns: Option<&str>, ts: &str, extra: Value) -> Value {
    let mut involved = json!({ "kind": kind, "name": obj, "apiVersion": "v1" });
    if let Some(ns) = ns {
        involved["namespace"] = json!(ns);
    }
    let mut base = json!({
        "metadata": { "name": name, "namespace": ns.unwrap_or("default"), "creationTimestamp": ts },
        "involvedObject": involved,
        "type": "Normal", "reason": "ScalingReplicaSet", "message": "Scaled up replica set web-1 to 3",
        "count": 1, "firstTimestamp": ts, "lastTimestamp": ts,
        "source": { "component": "deployment-controller" }
    });
    if let (Some(b), Some(e)) = (base.as_object_mut(), extra.as_object()) {
        for (k, v) in e {
            b.insert(k.clone(), v.clone());
        }
    }
    base
}

fn list(items: Vec<Value>) -> Value {
    json!({ "apiVersion": "v1", "kind": "EventList", "metadata": {}, "items": items })
}

fn reasons(out: &k8x_kube::events::ResourceEvents) -> Vec<String> {
    out.events
        .iter()
        .map(|e| e.reason.clone().unwrap_or_default())
        .collect()
}

// ---------------------------------------------------------------------------
// view_object
// ---------------------------------------------------------------------------

#[test]
fn wire_shape_is_camel_case_with_five_fields() {
    let v = ObjectView {
        json: "{}".to_owned(),
        kind: "Deployment".to_owned(),
        api_version: "apps/v1".to_owned(),
        masked: false,
        truncated: false,
    };
    assert_eq!(
        serde_json::to_value(&v).expect("serialize"),
        json!({ "json": "{}", "kind": "Deployment", "apiVersion": "apps/v1", "masked": false, "truncated": false })
    );
}

#[tokio::test]
async fn view_object_returns_compact_json_of_any_gvr_with_one_get() {
    let fake = fake_api(vec![(DEPLOY_PATH, json_reply("200 OK", &live_deploy()))]);
    let view = view_object(&conn_for(fake.port), &deploy_ref(), T)
        .await
        .expect("view");
    assert_eq!(
        (view.kind.as_str(), view.api_version.as_str()),
        ("Deployment", "apps/v1")
    );
    assert!(!view.masked && !view.truncated);
    assert!(!view.json.contains('\n'), "compact JSON, not pretty/YAML");
    let v: Value = serde_json::from_str(&view.json).expect("json parses (UI JSON.parse)");
    assert_eq!(v["spec"]["replicas"], json!(3));
    assert_eq!(v["metadata"]["labels"], json!({ "app": "web" }));
    assert_eq!(v["metadata"]["finalizers"], json!(["example.com/f"]));
    assert_eq!(v["metadata"]["ownerReferences"][0]["name"], json!("o"));
    let seen = fake.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!(
        (seen[0].method.as_str(), seen[0].target.as_str()),
        ("GET", DEPLOY_PATH)
    );
}

#[tokio::test]
async fn view_object_cluster_scoped_node_is_ok() {
    let node = json!({ "apiVersion": "v1", "kind": "Node", "metadata": { "name": "worker-1" } });
    let fake = fake_api(vec![(NODE_PATH, json_reply("200 OK", &node))]);
    let view = view_object(&conn_for(fake.port), &node_ref(), T)
        .await
        .expect("view");
    assert_eq!(view.kind, "Node");
    assert_eq!(fake.seen()[0].path(), NODE_PATH);
}

#[tokio::test]
async fn view_object_masks_secret_values_everywhere() {
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &live_secret()))]);
    let view = view_object(&conn_for(fake.port), &secret_ref(), T)
        .await
        .expect("view");
    assert!(view.masked);
    assert!(!view.json.contains(MARKER) && !view.json.contains(B64_MARKER));
    let dbg = format!("{view:?}");
    assert!(!dbg.contains(MARKER) && !dbg.contains(B64_MARKER));
    let v: Value = serde_json::from_str(&view.json).expect("json");
    assert_eq!(v["data"], json!({ "password": SECRET_MASK, "user": SECRET_MASK }));
    assert_eq!(v["stringData"], json!({ "token": SECRET_MASK }));
    assert_eq!(
        v["metadata"]["annotations"][LAST_APPLIED_ANNOTATION],
        json!(SECRET_MASK)
    );
    assert_eq!(v["metadata"]["annotations"]["team"], json!("payments"));
    assert_eq!(v["type"], json!("Opaque"));
}

#[tokio::test]
async fn view_object_masks_a_secret_document_behind_a_non_secret_gvr() {
    // Odd/forged path: the document says Secret, the GVR says deployments.
    let fake = fake_api(vec![(DEPLOY_PATH, json_reply("200 OK", &live_secret()))]);
    let view = view_object(&conn_for(fake.port), &deploy_ref(), T)
        .await
        .expect("view");
    assert!(view.masked);
    assert!(!view.json.contains(MARKER) && !view.json.contains(B64_MARKER));
}

#[tokio::test]
async fn view_object_masks_before_capping_so_a_huge_secret_is_not_truncated() {
    let mut big = live_secret();
    big["data"]["blob"] = json!("x".repeat(MAX_MANIFEST_TEXT_BYTES + 1024));
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &big))]);
    let view = view_object(&conn_for(fake.port), &secret_ref(), T)
        .await
        .expect("view");
    assert!(view.masked && !view.truncated);
    assert!(view.json.len() < MAX_MANIFEST_TEXT_BYTES);
    assert!(!view.json.contains("xxxxxxxx"));
}

#[tokio::test]
async fn view_object_text_over_cap_is_truncated_not_an_error() {
    // Between the text cap (1 MiB) and the response cap (4 MiB).
    let mut big = live_deploy();
    big["status"]["blob"] = json!("y".repeat(MAX_MANIFEST_TEXT_BYTES + 4096));
    let fake = fake_api(vec![(DEPLOY_PATH, json_reply("200 OK", &big))]);
    let view = view_object(&conn_for(fake.port), &deploy_ref(), T)
        .await
        .expect("truncated, not error");
    assert!(view.truncated);
    assert!(view.json.len() <= MAX_MANIFEST_TEXT_BYTES);
    assert!(view.json.is_empty(), "truncation MUST yield empty json (OQ4)");
}

// ---------------------------------------------------------------------------
// 21-2b.1b — security-reviewer additions
// ---------------------------------------------------------------------------

#[test]
fn object_view_debug_never_prints_json() {
    let v = ObjectView {
        json: json!({ "kind": "ConfigMap", "data": { "k": MARKER } }).to_string(),
        kind: "ConfigMap".to_owned(),
        api_version: "v1".to_owned(),
        masked: false,
        truncated: false,
    };
    assert!(!format!("{v:?}").contains(MARKER));
}

#[tokio::test]
async fn events_response_over_list_cap_is_response_too_large() {
    let items = vec![ev(
        "big",
        "Deployment",
        "web",
        Some("shop"),
        "2026-11-13T11:00:00Z",
        json!({ "message": "m".repeat(MAX_EVENTS_LIST_BYTES + 1024) }),
    )];
    let fake = fake_api(vec![(NS_EVENTS, json_reply("200 OK", &list(items)))]);
    let err = object_events(&conn_for(fake.port), &deploy_ref(), "Deployment", T)
        .await
        .expect_err("too large");
    assert_eq!(k8s_parts(&err).1, "response too large");
}

#[tokio::test]
async fn events_garbage_body_is_invalid_response_without_echo() {
    let fake = fake_api(vec![(
        NS_EVENTS,
        raw_reply("200 OK", format!("{{\"items\": {MARKER}").into_bytes()),
    )]);
    let err = object_events(&conn_for(fake.port), &deploy_ref(), "Deployment", T)
        .await
        .expect_err("garbage");
    assert_eq!(k8s_parts(&err).1, "invalid response");
    assert!(!format!("{err:?}").contains(MARKER));
}

#[tokio::test]
async fn events_text_fields_are_capped() {
    // Constants are the ones events.rs applies to message / reason.
    let items = vec![ev(
        "long",
        "Deployment",
        "web",
        Some("shop"),
        "2026-11-13T11:00:00Z",
        json!({ "message": "m".repeat(10_000), "reason": "r".repeat(1_000) }),
    )];
    let fake = fake_api(vec![(NS_EVENTS, json_reply("200 OK", &list(items)))]);
    let out = object_events(&conn_for(fake.port), &deploy_ref(), "Deployment", T)
        .await
        .expect("events");
    assert_eq!(out.events.len(), 1);
    assert!(out.events[0].message.as_deref().unwrap_or_default().len() <= MAX_EVENT_MESSAGE_BYTES);
    assert!(out.events[0].reason.as_deref().unwrap_or_default().len() <= MAX_EVENT_REASON_BYTES);
}

#[tokio::test]
async fn events_selector_is_url_encoded_for_odd_but_valid_names() {
    for name in ["a+b&c", "system:x;y"] {
        let fake = fake_api(vec![(NS_EVENTS, json_reply("200 OK", &list(vec![])))]);
        let target = ResourceRef {
            name: name.to_owned(),
            ..deploy_ref()
        };
        object_events(&conn_for(fake.port), &target, "Deployment", T)
            .await
            .unwrap_or_else(|e| panic!("name {name:?} must be sent, got {e:?}"));
        assert_eq!(
            query_param(&fake, "fieldSelector").as_deref(),
            Some(format!("involvedObject.kind=Deployment,involvedObject.name={name}").as_str())
        );
        let mut keys: Vec<String> = fake.seen()[0]
            .query()
            .split('&')
            .map(|kv| kv.split('=').next().unwrap_or_default().to_owned())
            .collect();
        keys.sort();
        assert_eq!(
            keys,
            vec!["fieldSelector", "limit"],
            "raw query {}",
            fake.seen()[0].query()
        );
    }
}

#[tokio::test]
async fn view_object_truncation_with_multibyte_filler_is_empty_json() {
    let mut big = live_deploy();
    big["status"]["blob"] = json!("é".repeat(MAX_MANIFEST_TEXT_BYTES / 2 + 4096));
    let fake = fake_api(vec![(DEPLOY_PATH, json_reply("200 OK", &big))]);
    let view = view_object(&conn_for(fake.port), &deploy_ref(), T)
        .await
        .expect("truncated, no panic");
    assert!(view.truncated && view.json.is_empty());
}

#[tokio::test]
async fn view_object_kind_and_api_version_are_sanitized_and_capped() {
    let mut doc = live_deploy();
    doc["kind"] = json!(format!("Dep\u{202e}\u{1b}[31m{}", "k".repeat(10_000)));
    doc["apiVersion"] = json!(format!("apps\u{202e}\u{1b}[31m/{}", "v".repeat(10_000)));
    let fake = fake_api(vec![(DEPLOY_PATH, json_reply("200 OK", &doc))]);
    let view = view_object(&conn_for(fake.port), &deploy_ref(), T)
        .await
        .expect("view");
    for s in [&view.kind, &view.api_version] {
        assert!(!s.chars().any(|c| c == '\u{202e}' || c.is_control()), "{s:?}");
        assert!(s.len() <= MAX_OBJECT_NAME_LEN, "{}", s.len());
    }
}

#[tokio::test]
async fn events_cluster_scoped_keeps_empty_involved_namespace_only() {
    let a = ev(
        "a",
        "Node",
        "worker-1",
        None,
        "2026-11-13T11:00:00Z",
        json!({
            "reason": "Keep",
            "metadata": { "name": "a", "namespace": "kube-system", "creationTimestamp": "2026-11-13T11:00:00Z" }
        }),
    );
    let b = ev(
        "b",
        "Node",
        "worker-1",
        Some("shop"),
        "2026-11-13T11:01:00Z",
        json!({ "reason": "Drop" }),
    );
    let fake = fake_api(vec![(ALL_EVENTS, json_reply("200 OK", &list(vec![a, b])))]);
    let out = object_events(&conn_for(fake.port), &node_ref(), "Node", T)
        .await
        .expect("events");
    assert_eq!(reasons(&out), vec!["Keep"]);
}

#[tokio::test]
async fn view_object_deeply_nested_body_is_invalid_response() {
    let depth = 200;
    let nested = format!("{}1{}", "{\"a\":".repeat(depth), "}".repeat(depth));
    let body = format!(
        "{{\"apiVersion\":\"apps/v1\",\"kind\":\"Deployment\",\"metadata\":{{\"name\":\"web\"}},\"status\":{{\"x\":{nested}}}}}"
    );
    let fake = fake_api(vec![(DEPLOY_PATH, raw_reply("200 OK", body.into_bytes()))]);
    let err = view_object(&conn_for(fake.port), &deploy_ref(), T)
        .await
        .expect_err("too deep");
    assert_eq!(k8s_parts(&err).1, "invalid response");
}

#[tokio::test]
async fn view_object_masks_non_object_secret_data() {
    let mut doc = live_secret();
    doc["data"] = json!([B64_MARKER]);
    doc["stringData"] = json!(MARKER);
    let fake = fake_api(vec![(DEPLOY_PATH, json_reply("200 OK", &doc))]);
    let view = view_object(&conn_for(fake.port), &deploy_ref(), T)
        .await
        .expect("view");
    assert!(view.masked);
    assert!(!view.json.contains(MARKER) && !view.json.contains(B64_MARKER));
}

#[tokio::test]
async fn view_object_response_over_cap_is_response_too_large() {
    let mut big = live_deploy();
    big["status"]["blob"] = json!("z".repeat(MAX_MANIFEST_RESPONSE_BYTES));
    let fake = fake_api(vec![(DEPLOY_PATH, json_reply("200 OK", &big))]);
    let err = view_object(&conn_for(fake.port), &deploy_ref(), T)
        .await
        .expect_err("too large");
    assert_eq!(k8s_parts(&err).1, "response too large");
}

#[tokio::test]
async fn view_object_errors_are_static_and_never_echo_the_server_message() {
    for (status, code, reason, want) in [
        ("403 Forbidden", 403, "Forbidden", K8sErrorCode::Forbidden),
        ("404 Not Found", 404, "NotFound", K8sErrorCode::NotFound),
    ] {
        let fake = fake_api(vec![(DEPLOY_PATH, status_reply(status, code, reason, MARKER))]);
        let err = view_object(&conn_for(fake.port), &deploy_ref(), T)
            .await
            .expect_err("api error");
        let (got, r, hint) = k8s_parts(&err);
        assert_eq!(got, want);
        if want == K8sErrorCode::Forbidden {
            assert!(
                hint.contains("get") && hint.contains("deployments") && hint.contains("shop"),
                "{hint}"
            );
        }
        assert!(!r.contains(MARKER) && !hint.contains(MARKER) && !format!("{err:?}").contains(MARKER));
    }
    let fake = fake_api(vec![(
        DEPLOY_PATH,
        raw_reply("200 OK", format!("{{\"kind\": {MARKER}").into_bytes()),
    )]);
    let err = view_object(&conn_for(fake.port), &deploy_ref(), T)
        .await
        .expect_err("garbage");
    assert!(!format!("{err:?}").contains(MARKER));
    assert_eq!(k8s_parts(&err).1, "invalid response");

    let fake = fake_api(vec![(DEPLOY_PATH, Reply::Hang)]);
    let err = view_object(&conn_for(fake.port), &deploy_ref(), Duration::from_millis(300))
        .await
        .expect_err("hang");
    assert_eq!(k8s_parts(&err).1, "timeout");
}

#[tokio::test]
async fn view_object_hostile_refs_make_zero_requests() {
    let fake = fake_api(vec![]);
    let conn = conn_for(fake.port);
    for bad in [
        ResourceRef {
            name: "a/../../secrets/x".into(),
            ..deploy_ref()
        },
        ResourceRef {
            name: "a?watch=true".into(),
            ..deploy_ref()
        },
        ResourceRef {
            resource: "deployments/../secrets".into(),
            ..deploy_ref()
        },
        ResourceRef {
            group: "apps/../x".into(),
            ..deploy_ref()
        },
        ResourceRef {
            namespace: Some("shop/../kube-system".into()),
            ..deploy_ref()
        },
        ResourceRef {
            name: String::new(),
            ..deploy_ref()
        },
    ] {
        let err = view_object(&conn, &bad, T).await.expect_err("bad ref");
        assert!(is_invalid(&err), "{err:?}");
    }
    assert!(fake.seen().is_empty());
}

// ---------------------------------------------------------------------------
// object_events
// ---------------------------------------------------------------------------

#[tokio::test]
async fn events_namespaced_uses_namespace_path_and_exact_field_selector() {
    let items = vec![
        ev(
            "e1",
            "Deployment",
            "web",
            Some("shop"),
            "2026-11-13T11:00:00Z",
            json!({}),
        ),
        ev(
            "e2",
            "Deployment",
            "web",
            Some("shop"),
            "2026-11-13T11:30:00Z",
            json!({ "type": "Warning", "reason": "FailedCreate" }),
        ),
    ];
    let fake = fake_api(vec![(NS_EVENTS, json_reply("200 OK", &list(items)))]);
    let out = object_events(&conn_for(fake.port), &deploy_ref(), "Deployment", T)
        .await
        .expect("events");
    assert_eq!(out.events.len(), 2);
    assert_eq!(
        out.events[0].reason.as_deref(),
        Some("FailedCreate"),
        "newest first"
    );
    assert_eq!(out.events[0].type_, KubeEventType::Warning);
    assert!(!out.truncated);
    assert_eq!(
        query_param(&fake, "fieldSelector").as_deref(),
        Some("involvedObject.kind=Deployment,involvedObject.name=web")
    );
    assert_eq!(fake.seen()[0].method, "GET");
    assert_eq!(fake.seen()[0].path(), NS_EVENTS);
}

#[tokio::test]
async fn events_fetch_is_bounded_by_the_events_fetch_limit() {
    let fake = fake_api(vec![(NS_EVENTS, json_reply("200 OK", &list(vec![])))]);
    let out = object_events(&conn_for(fake.port), &deploy_ref(), "Deployment", T)
        .await
        .expect("events");
    assert!(out.events.is_empty() && !out.truncated);
    assert_eq!(query_param(&fake, "limit"), Some(MAX_EVENTS_FETCH.to_string()));
}

#[tokio::test]
async fn events_cluster_scoped_lists_all_namespaces_by_kind_and_name() {
    let items = vec![
        ev(
            "n1",
            "Node",
            "worker-1",
            None,
            "2026-11-13T11:00:00Z",
            json!({ "reason": "NodeReady" }),
        ),
        // Defence in depth: the server selector is not trusted.
        ev(
            "n2",
            "Node",
            "worker-2",
            None,
            "2026-11-13T11:10:00Z",
            json!({ "reason": "OtherNode" }),
        ),
        ev(
            "n3",
            "Pod",
            "worker-1",
            None,
            "2026-11-13T11:20:00Z",
            json!({ "reason": "OtherKind" }),
        ),
    ];
    let fake = fake_api(vec![(ALL_EVENTS, json_reply("200 OK", &list(items)))]);
    let out = object_events(&conn_for(fake.port), &node_ref(), "Node", T)
        .await
        .expect("events");
    assert_eq!(reasons(&out), vec!["NodeReady"]);
    assert_eq!(fake.seen()[0].path(), ALL_EVENTS);
    assert_eq!(
        query_param(&fake, "fieldSelector").as_deref(),
        Some("involvedObject.kind=Node,involvedObject.name=worker-1")
    );
}

#[tokio::test]
async fn events_namespaced_drops_foreign_namespace_and_mismatched_objects() {
    let items = vec![
        ev(
            "a",
            "Deployment",
            "web",
            Some("shop"),
            "2026-11-13T11:00:00Z",
            json!({ "reason": "Keep" }),
        ),
        ev(
            "b",
            "Deployment",
            "web",
            Some("other"),
            "2026-11-13T11:01:00Z",
            json!({ "reason": "ForeignNs" }),
        ),
        ev(
            "c",
            "Deployment",
            "api",
            Some("shop"),
            "2026-11-13T11:02:00Z",
            json!({ "reason": "OtherName" }),
        ),
        ev(
            "d",
            "StatefulSet",
            "web",
            Some("shop"),
            "2026-11-13T11:03:00Z",
            json!({ "reason": "OtherKind" }),
        ),
    ];
    let fake = fake_api(vec![(NS_EVENTS, json_reply("200 OK", &list(items)))]);
    let out = object_events(&conn_for(fake.port), &deploy_ref(), "Deployment", T)
        .await
        .expect("events");
    assert_eq!(reasons(&out), vec!["Keep"]);
}

#[tokio::test]
async fn events_over_the_cap_are_truncated_newest_first() {
    // 250 events: more than any plausible cap (<= 200 per feature.md).
    let items: Vec<Value> = (0..250)
        .map(|i| {
            ev(
                &format!("e{i}"),
                "Deployment",
                "web",
                Some("shop"),
                &format!("2026-11-13T{:02}:{:02}:00Z", i / 60, i % 60),
                json!({ "reason": format!("R{i}") }),
            )
        })
        .collect();
    let fake = fake_api(vec![(NS_EVENTS, json_reply("200 OK", &list(items)))]);
    let out = object_events(&conn_for(fake.port), &deploy_ref(), "Deployment", T)
        .await
        .expect("events");
    assert!(out.truncated);
    assert!(
        out.events.len() >= 100 && out.events.len() <= 200,
        "{}",
        out.events.len()
    );
    assert_eq!(out.events[0].reason.as_deref(), Some("R249"));
}

#[tokio::test]
async fn events_text_is_sanitized_and_secret_events_do_not_fetch_the_secret() {
    let items = vec![ev(
        "s1",
        "Secret",
        "db",
        Some("shop"),
        "2026-11-13T11:00:00Z",
        json!({ "message": "pull https://user:hunter2-CS21@registry.example/x \u{1b}[31mred\u{202e}\u{0}" }),
    )];
    let fake = fake_api(vec![(NS_EVENTS, json_reply("200 OK", &list(items)))]);
    let out = object_events(&conn_for(fake.port), &secret_ref(), "Secret", T)
        .await
        .expect("events");
    let msg = out.events[0].message.clone().unwrap_or_default();
    assert!(!msg.contains("hunter2-CS21"), "{msg}");
    assert!(
        !msg.contains('\u{1b}') && !msg.contains('\u{202e}') && !msg.contains('\0'),
        "{msg:?}"
    );
    assert!(!format!("{out:?}").contains("hunter2-CS21"));
    let seen = fake.seen();
    assert_eq!(
        seen.len(),
        1,
        "events only; the Secret object itself is never read"
    );
    assert_eq!(seen[0].path(), NS_EVENTS);
}

#[tokio::test]
async fn events_errors_are_static_and_never_echo_the_server_message() {
    for (status, code, reason, want) in [
        ("403 Forbidden", 403, "Forbidden", K8sErrorCode::Forbidden),
        ("404 Not Found", 404, "NotFound", K8sErrorCode::NotFound),
    ] {
        let fake = fake_api(vec![(NS_EVENTS, status_reply(status, code, reason, MARKER))]);
        let err = object_events(&conn_for(fake.port), &deploy_ref(), "Deployment", T)
            .await
            .expect_err("api error");
        let (got, r, hint) = k8s_parts(&err);
        assert_eq!(got, want);
        assert!(!r.contains(MARKER) && !hint.contains(MARKER));
        assert!(hint.contains("events"), "{hint}");
    }
    let fake = fake_api(vec![(NS_EVENTS, Reply::Hang)]);
    let err = object_events(
        &conn_for(fake.port),
        &deploy_ref(),
        "Deployment",
        Duration::from_millis(300),
    )
    .await
    .expect_err("hang");
    assert_eq!(k8s_parts(&err).1, "timeout");
}

#[tokio::test]
async fn events_hostile_inputs_make_zero_requests() {
    let fake = fake_api(vec![]);
    let conn = conn_for(fake.port);
    // kind is interpolated into a field selector: only a plain Kind identifier.
    let long_kind = "K".repeat(64);
    for kind in [
        "",
        "Deployment,involvedObject.name=x",
        "Deployment\\,x",
        "Deploy ment",
        "Deployment=",
        "a/b",
        "Dep%2Cx",
        "1Deployment",
        long_kind.as_str(),
    ] {
        let err = object_events(&conn, &deploy_ref(), kind, T)
            .await
            .expect_err("bad kind");
        assert!(is_invalid(&err), "kind {kind:?} -> {err:?}");
    }
    // name is interpolated too: `,` `=` `\` would inject extra requirements.
    for name in ["web,involvedObject.kind=Pod", "web=x", "web\\x"] {
        let bad = ResourceRef {
            name: name.to_owned(),
            ..deploy_ref()
        };
        let err = object_events(&conn, &bad, "Deployment", T)
            .await
            .expect_err("bad name");
        assert!(is_invalid(&err), "name {name:?} -> {err:?}");
    }
    // Plain ResourceRef validation applies as well.
    for bad in [
        ResourceRef {
            name: "a/../x".into(),
            ..deploy_ref()
        },
        ResourceRef {
            namespace: Some("shop/../kube-system".into()),
            ..deploy_ref()
        },
    ] {
        let err = object_events(&conn, &bad, "Deployment", T)
            .await
            .expect_err("bad ref");
        assert!(is_invalid(&err), "{err:?}");
    }
    assert!(fake.seen().is_empty());
}

#[tokio::test]
async fn both_entry_points_are_get_only_on_the_connections_own_server() {
    // No cluster/context parameter exists in either signature; every request
    // goes to the connection's server and none mutates.
    let fake = fake_api(vec![
        (DEPLOY_PATH, json_reply("200 OK", &live_deploy())),
        (NS_EVENTS, json_reply("200 OK", &list(vec![]))),
    ]);
    let conn = conn_for(fake.port);
    view_object(&conn, &deploy_ref(), T).await.expect("view");
    object_events(&conn, &deploy_ref(), "Deployment", T)
        .await
        .expect("events");
    let seen = fake.seen();
    assert_eq!(seen.len(), 2);
    assert!(seen.iter().all(|s| s.method == "GET"));
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1): `just kind-up`, then
// `just it "-E 'test(e2e_kind_object_view)'"`
// ---------------------------------------------------------------------------

#[tokio::test]
async fn e2e_kind_object_view_configmap_and_cluster_scoped_namespace() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it`)");
        return;
    }
    let conn = k8x_kube::client::ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let cm = ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "configmaps".to_owned(),
        namespace: Some("kube-system".to_owned()),
        name: "kube-root-ca.crt".to_owned(),
    };
    let view = view_object(&conn, &cm, T).await.expect("view");
    assert_eq!(view.kind, "ConfigMap");
    assert!(!view.masked);
    let ns = ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "namespaces".to_owned(),
        namespace: None,
        name: "kube-system".to_owned(),
    };
    let v = view_object(&conn, &ns, T).await.expect("namespace view");
    assert_eq!(v.kind, "Namespace");
    object_events(&conn, &ns, "Namespace", T)
        .await
        .expect("cluster-scoped events");
}
