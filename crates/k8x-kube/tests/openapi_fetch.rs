//! CS-13 slice 13-2 acceptance tests — `fetch_kind_schema` against a fake API
//! server (openspec/changes/cs-13-monaco-schema/design.md section 3, "fetch").
//! Planner-owned — READ-ONLY for implementers. No cluster: loopback fake only.
//!
//! Contract pinned here (design.md + tasks.md 13-2):
//! - `GET /openapi/v3` (index), then `GET` of the validated relative URL of
//!   `gv_index_key(group, version)`; nothing else is ever requested.
//! - Forbidden / NotFound / timeout fold into `Ok(Unavailable { reason })`.
//! - A body over its cap is `Ok(TooLarge)` or the static `response too large`
//!   error (the planner pins these two shapes only; see tasks.md open
//!   questions).
//! - Other transport/server failures stay `Err`; no server text is echoed.

#[allow(dead_code)] // shared fake API server; this suite uses a subset of its helpers
mod support;

use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::openapi::{
    KindSchema, MAX_OPENAPI_DOC_BYTES, MAX_OPENAPI_INDEX_BYTES, SCHEMA_TIMEOUT, SchemaReason, SchemaStatus,
    fetch_kind_schema,
};
use serde_json::{Value, json};
use support::{Reply, conn_for, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-MARKER-7f3a";
const BOUND: Duration = Duration::from_secs(20);
const DEP: &str = "io.k8s.api.apps.v1.Deployment";
const POD: &str = "io.k8s.api.core.v1.Pod";

async fn fetch(
    port: u16,
    group: &str,
    version: &str,
    kind: &str,
    timeout: Duration,
) -> Result<KindSchema, K8xError> {
    let conn = conn_for(port);
    tokio::time::timeout(BOUND, fetch_kind_schema(&conn, group, version, kind, timeout))
        .await
        .expect("bounded")
}

fn index(entries: &[(&str, &str)]) -> Value {
    let paths: serde_json::Map<String, Value> = entries
        .iter()
        .map(|(key, url)| ((*key).to_owned(), json!({ "serverRelativeURL": url })))
        .collect();
    json!({ "paths": paths })
}

fn kind_doc(name: &str, group: &str, version: &str, kind: &str) -> Value {
    json!({
        "openapi": "3.0.0",
        "components": { "schemas": {
            (name): {
                "type": "object",
                "description": "A kind.",
                "x-kubernetes-group-version-kind": [{ "group": group, "version": version, "kind": kind }],
                "properties": { "apiVersion": { "type": "string" } }
            }
        } }
    })
}

fn deployment_routes() -> Vec<(&'static str, Reply)> {
    vec![
        (
            "/openapi/v3",
            json_reply(
                "200 OK",
                &index(&[("apis/apps/v1", "/openapi/v3/apis/apps/v1?hash=ABC123")]),
            ),
        ),
        (
            "/openapi/v3/apis/apps/v1",
            json_reply("200 OK", &kind_doc(DEP, "apps", "v1", "Deployment")),
        ),
    ]
}

fn unavailable(res: &Result<KindSchema, K8xError>) -> (&KindSchema, Option<SchemaReason>) {
    let s = res.as_ref().expect("folded into Ok(Unavailable)");
    assert_eq!(s.status, SchemaStatus::Unavailable, "{s:?}");
    assert!(s.schema_json.is_none(), "{s:?}");
    (s, s.reason)
}

fn assert_too_large(res: &Result<KindSchema, K8xError>) {
    match res {
        Ok(s) => {
            assert_eq!(s.status, SchemaStatus::TooLarge, "{s:?}");
            assert!(s.schema_json.is_none(), "{s:?}");
        }
        Err(K8xError::K8s { reason, .. }) => assert_eq!(reason, "response too large"),
        Err(other) => panic!("expected TooLarge or `response too large`, got {other:?}"),
    }
}

#[tokio::test]
async fn happy_path_gets_index_then_the_validated_document() {
    let fake = fake_api(deployment_routes());
    let s = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT)
        .await
        .expect("schema");
    assert_eq!(s.status, SchemaStatus::Available, "{s:?}");
    assert_eq!(s.reason, None);
    assert!(!s.crd);
    assert_eq!(
        (s.group.as_str(), s.version.as_str(), s.kind.as_str()),
        ("apps", "v1", "Deployment")
    );
    let schema: Value = serde_json::from_str(s.schema_json.as_deref().expect("schema_json")).expect("json");
    assert_eq!(schema["$ref"], json!(format!("#/definitions/{DEP}")));
    assert!(schema["definitions"][DEP].is_object(), "{schema}");

    let seen = fake.seen();
    let paths: Vec<&str> = seen.iter().map(support::Seen::path).collect();
    assert_eq!(paths, vec!["/openapi/v3", "/openapi/v3/apis/apps/v1"], "{seen:?}");
    assert!(seen.iter().all(|r| r.method == "GET"), "{seen:?}");
    assert!(seen[1].query().contains("hash=ABC123"), "{seen:?}");
}

#[tokio::test]
async fn core_group_uses_the_api_v1_index_key() {
    let fake = fake_api(vec![
        (
            "/openapi/v3",
            json_reply("200 OK", &index(&[("api/v1", "/openapi/v3/api/v1?hash=CORE9")])),
        ),
        (
            "/openapi/v3/api/v1",
            json_reply("200 OK", &kind_doc(POD, "", "v1", "Pod")),
        ),
    ]);
    let s = fetch(fake.port, "", "v1", "Pod", SCHEMA_TIMEOUT)
        .await
        .expect("schema");
    assert_eq!(s.status, SchemaStatus::Available, "{s:?}");
    assert_eq!(s.kind, "Pod");
    let paths: Vec<String> = fake.seen().iter().map(|r| r.path().to_owned()).collect();
    assert_eq!(paths, vec!["/openapi/v3", "/openapi/v3/api/v1"]);
}

#[tokio::test]
async fn absolute_or_foreign_index_urls_are_never_followed() {
    let other = fake_api(vec![]);
    let evil = format!(
        "http://127.0.0.1:{}/openapi/v3/apis/apps/v1?hash=ABC123",
        other.port
    );
    let fake = fake_api(vec![(
        "/openapi/v3",
        json_reply("200 OK", &index(&[("apis/apps/v1", evil.as_str())])),
    )]);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    assert_eq!(unavailable(&res).1, Some(SchemaReason::NoOpenapi), "{res:?}");

    // The index WAS requested (positive control) and nothing else was.
    let paths: Vec<String> = fake.seen().iter().map(|r| r.path().to_owned()).collect();
    assert_eq!(paths, vec!["/openapi/v3"]);
    assert!(
        other.seen().is_empty(),
        "absolute URL followed: {:?}",
        other.seen()
    );

    // Server-relative but outside /openapi/v3/ is also ignored.
    let fake = fake_api(vec![(
        "/openapi/v3",
        json_reply(
            "200 OK",
            &index(&[("apis/apps/v1", "/api/v1/secrets?hash=ABC123")]),
        ),
    )]);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    assert_eq!(unavailable(&res).1, Some(SchemaReason::NoOpenapi), "{res:?}");
    let paths: Vec<String> = fake.seen().iter().map(|r| r.path().to_owned()).collect();
    assert_eq!(paths, vec!["/openapi/v3"]);
}

#[tokio::test]
async fn a_group_version_missing_from_the_index_is_no_openapi() {
    let fake = fake_api(vec![(
        "/openapi/v3",
        json_reply(
            "200 OK",
            &index(&[("apis/batch/v1", "/openapi/v3/apis/batch/v1?hash=B1")]),
        ),
    )]);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    let (s, reason) = unavailable(&res);
    assert_eq!(reason, Some(SchemaReason::NoOpenapi));
    assert_eq!(
        (s.group.as_str(), s.version.as_str(), s.kind.as_str()),
        ("apps", "v1", "Deployment")
    );
    assert_eq!(fake.seen().len(), 1, "only the index is requested");
}

#[tokio::test]
async fn forbidden_folds_into_unavailable_without_echoing_the_body() {
    let fake = fake_api(vec![(
        "/openapi/v3",
        status_reply("403 Forbidden", 403, "Forbidden", MARKER),
    )]);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    assert_eq!(unavailable(&res).1, Some(SchemaReason::Forbidden), "{res:?}");
    assert!(!format!("{res:?}").contains(MARKER));

    let mut routes = deployment_routes();
    routes[1] = (
        "/openapi/v3/apis/apps/v1",
        status_reply("403 Forbidden", 403, "Forbidden", MARKER),
    );
    let fake = fake_api(routes);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    assert_eq!(unavailable(&res).1, Some(SchemaReason::Forbidden), "{res:?}");
    assert!(!format!("{res:?}").contains(MARKER));
}

#[tokio::test]
async fn not_found_folds_into_no_openapi() {
    // No routes at all: the fake answers 404 (pre-1.24 server, no /openapi/v3).
    let fake = fake_api(vec![]);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    assert_eq!(unavailable(&res).1, Some(SchemaReason::NoOpenapi), "{res:?}");

    // Index fine, the group-version document is gone.
    let mut routes = deployment_routes();
    routes.truncate(1);
    let fake = fake_api(routes);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    assert_eq!(unavailable(&res).1, Some(SchemaReason::NoOpenapi), "{res:?}");
    assert_eq!(fake.seen().len(), 2);
}

#[tokio::test]
async fn a_kind_absent_from_the_document_is_kind_not_found() {
    let fake = fake_api(deployment_routes());
    let res = fetch(fake.port, "apps", "v1", "Widget", SCHEMA_TIMEOUT).await;
    assert_eq!(unavailable(&res).1, Some(SchemaReason::KindNotFound), "{res:?}");
}

#[tokio::test]
async fn bodies_over_their_cap_are_too_large() {
    let mut huge_index = b"{\"paths\":{},\"pad\":\"".to_vec();
    huge_index.resize(MAX_OPENAPI_INDEX_BYTES + 1, b'a');
    let fake = fake_api(vec![("/openapi/v3", raw_reply("200 OK", huge_index))]);
    assert_too_large(&fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await);

    let mut huge_doc = b"{\"components\":{\"schemas\":{}},\"pad\":\"".to_vec();
    huge_doc.resize(MAX_OPENAPI_DOC_BYTES + 1, b'a');
    let mut routes = deployment_routes();
    routes[1] = ("/openapi/v3/apis/apps/v1", raw_reply("200 OK", huge_doc));
    let fake = fake_api(routes);
    assert_too_large(&fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await);
}

#[tokio::test]
async fn a_hung_server_times_out_as_unavailable() {
    let fake = fake_api(vec![("/openapi/v3", Reply::Hang)]);
    let started = Instant::now();
    let res = fetch(fake.port, "apps", "v1", "Deployment", Duration::from_millis(300)).await;
    assert_eq!(unavailable(&res).1, Some(SchemaReason::Timeout), "{res:?}");
    assert!(started.elapsed() < Duration::from_secs(5));

    // The whole call (index + document) shares the one timeout.
    let mut routes = deployment_routes();
    routes[1] = ("/openapi/v3/apis/apps/v1", Reply::Hang);
    let fake = fake_api(routes);
    let started = Instant::now();
    let res = fetch(fake.port, "apps", "v1", "Deployment", Duration::from_millis(300)).await;
    assert_eq!(unavailable(&res).1, Some(SchemaReason::Timeout), "{res:?}");
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[tokio::test]
async fn server_errors_and_garbage_stay_errors_without_server_text() {
    let fake = fake_api(vec![(
        "/openapi/v3",
        status_reply("500 Internal Server Error", 500, "InternalError", MARKER),
    )]);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    match &res {
        Err(K8xError::K8s { code, .. }) => assert_eq!(*code, K8sErrorCode::ServerError),
        other => panic!("expected a mapped 500, got {other:?}"),
    }
    assert!(!format!("{res:?}").contains(MARKER));

    let mut routes = deployment_routes();
    routes[1] = (
        "/openapi/v3/apis/apps/v1",
        raw_reply("200 OK", format!("<html>{MARKER}</html>").into_bytes()),
    );
    let fake = fake_api(routes);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    match &res {
        Err(K8xError::K8s { reason, .. }) => assert_eq!(reason, "invalid openapi response"),
        other => panic!("expected invalid openapi response, got {other:?}"),
    }
    assert!(!format!("{res:?}").contains(MARKER));

    let fake = fake_api(vec![(
        "/openapi/v3",
        raw_reply("200 OK", format!("<html>{MARKER}</html>").into_bytes()),
    )]);
    let res = fetch(fake.port, "apps", "v1", "Deployment", SCHEMA_TIMEOUT).await;
    match &res {
        Err(K8xError::K8s { reason, .. }) => assert_eq!(reason, "invalid openapi response"),
        other => panic!("expected invalid openapi response, got {other:?}"),
    }
    assert!(!format!("{res:?}").contains(MARKER));
}
