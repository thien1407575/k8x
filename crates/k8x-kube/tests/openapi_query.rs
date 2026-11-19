//! CS-13 G2 fix round (#46, finding M1): the group-version document GET must
//! carry EXACTLY the validated `?hash=<alnum>` query of the index entry —
//! kube-core `Request::list` formats `"{path}?"` unconditionally, so sending
//! the already-queried URL through `CappedGet::List` corrupts the hash
//! (`?hash=X` -> `?hash=X?`). Implementer-added pins; the planner-owned
//! `openapi_fetch.rs` suite stays READ-ONLY.
//!
//! No cluster needed except `e2e_kind_openapi_*` (`K8X_E2E=1`, `just it`).

mod support;

use std::time::{Duration, Instant};

use k8x_kube::client::ClusterConnection;
use k8x_kube::openapi::{SCHEMA_TIMEOUT, SchemaReason, SchemaStatus, fetch_kind_schema};
use serde_json::{Value, json};
use support::{Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const BOUND: Duration = Duration::from_secs(30);
const DEP: &str = "io.k8s.api.apps.v1.Deployment";
const DOC_URL: &str = "/openapi/v3/apis/apps/v1?hash=ABC123";

fn kind_doc() -> Value {
    json!({
        "openapi": "3.0.0",
        "components": { "schemas": {
            (DEP): {
                "type": "object",
                "description": "A Deployment.",
                "x-kubernetes-group-version-kind": [{ "group": "apps", "version": "v1", "kind": "Deployment" }],
                "properties": { "apiVersion": { "type": "string" } }
            }
        } }
    })
}

fn index_reply() -> Reply {
    json_reply(
        "200 OK",
        &json!({ "paths": { "apis/apps/v1": { "serverRelativeURL": DOC_URL } } }),
    )
}

#[tokio::test]
async fn document_get_query_is_exactly_the_validated_hash() {
    // The exact-target route answers ONLY when the request target is
    // byte-identical to the validated index URL; any other query on that
    // path (e.g. `hash=ABC123?` from appended list params) falls through to
    // the 403 route — a corrupted query fails the fetch itself, not just
    // the string assertion below.
    let routes: Vec<(&'static str, Reply)> = vec![
        ("/openapi/v3", index_reply()),
        (
            "GET /openapi/v3/apis/apps/v1?hash=ABC123",
            raw_reply("200 OK", kind_doc().to_string().into_bytes()),
        ),
        (
            "/openapi/v3/apis/apps/v1",
            status_reply("403 Forbidden", 403, "Forbidden", "QUERY-MARKER-9c1b"),
        ),
    ];
    let fake = fake_api(routes);
    let conn = conn_for(fake.port);
    let s = tokio::time::timeout(
        BOUND,
        fetch_kind_schema(&conn, "apps", "v1", "Deployment", SCHEMA_TIMEOUT),
    )
    .await
    .expect("bounded")
    .expect("schema");
    assert_eq!(s.status, SchemaStatus::Available, "{s:?}");
    assert_eq!(s.reason, None);

    let seen = fake.seen();
    let paths: Vec<&str> = seen.iter().map(support::Seen::path).collect();
    assert_eq!(paths, vec!["/openapi/v3", "/openapi/v3/apis/apps/v1"], "{seen:?}");
    assert!(seen.iter().all(|r| r.method == "GET"), "{seen:?}");
    // M1 pin: the document query is EXACTLY the validated hash — no extra
    // `?`, no list params, nothing else.
    assert_eq!(seen[1].query(), "hash=ABC123", "{seen:?}");
    assert_eq!(seen[1].target, DOC_URL, "{seen:?}");
}

#[tokio::test]
async fn hung_document_get_still_times_out_as_unavailable() {
    // Regression pin for the M1 rewrite: the plain document GET keeps the
    // one shared timeout (index + document) and the Timeout folding.
    let routes: Vec<(&'static str, Reply)> = vec![
        ("/openapi/v3", index_reply()),
        ("GET /openapi/v3/apis/apps/v1?hash=ABC123", Reply::Hang),
    ];
    let fake = fake_api(routes);
    let conn = conn_for(fake.port);
    let started = Instant::now();
    let s = tokio::time::timeout(
        BOUND,
        fetch_kind_schema(&conn, "apps", "v1", "Deployment", Duration::from_millis(300)),
    )
    .await
    .expect("bounded")
    .expect("folded into Ok(Unavailable)");
    assert_eq!(s.status, SchemaStatus::Unavailable, "{s:?}");
    assert_eq!(s.reason, Some(SchemaReason::Timeout), "{s:?}");
    assert!(s.schema_json.is_none(), "{s:?}");
    assert!(started.elapsed() < Duration::from_secs(5));
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1): `just kind-up`, then
// `just it "-E 'test(e2e_kind_openapi)'"`. Read-only: fetches the apps/v1
// Deployment schema end-to-end (index -> validated hash URL -> conversion).
// ---------------------------------------------------------------------------

#[tokio::test]
async fn e2e_kind_openapi_deployment_schema() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_openapi)'\"`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let s = fetch_kind_schema(&conn, "apps", "v1", "Deployment", SCHEMA_TIMEOUT)
        .await
        .expect("apps/v1 Deployment schema");
    assert_eq!(s.status, SchemaStatus::Available, "{s:?}");
    assert_eq!(s.reason, None);
    assert!(!s.crd);
    assert_eq!(
        (s.group.as_str(), s.version.as_str(), s.kind.as_str()),
        ("apps", "v1", "Deployment")
    );
    let schema: Value = serde_json::from_str(s.schema_json.as_deref().expect("schema_json")).expect("json");
    assert_eq!(schema["$ref"], json!(format!("#/definitions/{DEP}")));
    let def = &schema["definitions"][DEP];
    assert!(def.is_object(), "{schema}");
    // Real kube-openapi v3 documents wrap a `$ref` that has siblings
    // (description) in `allOf` — `spec` is `{"description":..., "allOf":
    // [{"$ref":...}]}`, not a bare `$ref` (that is the v2 shape). Accept
    // both; the contract is that the ref is rewritten to #/definitions/
    // and the target definition is reachable (design §3: allOf allowlisted,
    // refs rewritten, never inlined).
    let spec = &def["properties"]["spec"];
    let spec_ref = spec.get("$ref").or_else(|| {
        spec.get("allOf")
            .and_then(Value::as_array)
            .and_then(|a| a.first())
            .and_then(|s| s.get("$ref"))
    });
    assert_eq!(
        spec_ref,
        Some(&json!("#/definitions/io.k8s.api.apps.v1.DeploymentSpec")),
        "spec node: {spec}"
    );
    assert!(
        schema["definitions"]["io.k8s.api.apps.v1.DeploymentSpec"].is_object(),
        "DeploymentSpec definition must be reachable through the spec ref"
    );
}
