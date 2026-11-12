//! CS-13a-1 acceptance tests — generic resource table via the server-side
//! Table API (openspec/changes/cs-13a-discovery-generic-table/design.md
//! §Frozen interfaces; module contract in `crates/k8x-kube/src/table.rs`).
//!
//! No cluster needed: pure validation/planning/parsing + the loopback fake API
//! server in `tests/support`. `e2e_*` tests are gated by `K8X_E2E=1`
//! (`just it "-E 'binary(resource_table)'"`).

mod support;

use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ApiResourceInfo, ClusterDiscovery, DISCOVERY_TIMEOUT, discover};
use k8x_kube::table::{
    ACCEPT_TABLE, CELL_TRUNCATION_MARKER, DEFAULT_PAGE_LIMIT, MAX_CELL_CHARS, MAX_COLUMN_DESCRIPTION_CHARS,
    MAX_COLUMN_NAME_CHARS, MAX_CONTINUE_LEN, MAX_PAGE_LIMIT, MAX_ROW_NAME_CHARS, MAX_TABLE_BYTES,
    MAX_TABLE_COLUMNS, ResourceTablePage, TABLE_TIMEOUT, TableColumn, TableListRequest, TablePlan, TableRow,
    cell_text, list_table, parse_table, plan_table_request, sanitize_text, validate_table_request,
};
use serde_json::{Value, json};
use support::{Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const BOUND: Duration = Duration::from_secs(10);
const MARKER: &str = "SECRET-BODY-MARKER-CS13A";
const CERTS_PATH: &str = "/apis/cert-manager.io/v1/namespaces/shop/certificates";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

fn info(
    group: &str,
    version: &str,
    resource: &str,
    kind: &str,
    namespaced: bool,
    verbs: &[&str],
) -> ApiResourceInfo {
    ApiResourceInfo {
        group: group.into(),
        version: version.into(),
        resource: resource.into(),
        kind: kind.into(),
        singular: kind.to_lowercase(),
        namespaced,
        verbs: verbs.iter().map(|v| (*v).to_owned()).collect(),
        short_names: vec![],
        categories: vec![],
        preferred: true,
    }
}

fn discovery() -> ClusterDiscovery {
    ClusterDiscovery {
        resources: vec![
            info("", "v1", "pods", "Pod", true, &["get", "list", "watch"]),
            info("", "v1", "nodes", "Node", false, &["get", "list", "watch"]),
            info("", "v1", "bindings", "Binding", true, &["create"]),
            info("", "v1", "secrets", "Secret", true, &["get", "list"]),
            info(
                "apps",
                "v1",
                "deployments",
                "Deployment",
                true,
                &["get", "list", "watch"],
            ),
            info(
                "cert-manager.io",
                "v1",
                "certificates",
                "Certificate",
                true,
                &["get", "list"],
            ),
        ],
        stale_group_versions: vec![],
        skipped: 0,
        truncated: false,
        fetched_at: "2026-11-12T10:00:00Z".into(),
    }
}

fn request(group: &str, version: &str, resource: &str) -> TableListRequest {
    TableListRequest {
        cluster_id: "kind-k8x-test".into(),
        group: group.into(),
        version: version.into(),
        resource: resource.into(),
        ..TableListRequest::default()
    }
}

fn certs_request() -> TableListRequest {
    TableListRequest {
        namespace: Some("shop".into()),
        ..request("cert-manager.io", "v1", "certificates")
    }
}

fn certs_plan() -> TablePlan {
    TablePlan {
        path: CERTS_PATH.into(),
        gvr: "cert-manager.io/v1/certificates".into(),
        namespaced: true,
        namespace: Some("shop".into()),
    }
}

fn col(name: &str, ty: &str, format: &str, priority: i64) -> Value {
    json!({ "name": name, "type": ty, "format": format, "description": format!("{name} column"), "priority": priority })
}

fn cert_columns() -> Vec<Value> {
    vec![
        col("Name", "string", "name", 0),
        col("Ready", "string", "", 0),
        col("Secret", "string", "", 0),
        col("Issuer", "string", "", 1),
        col("Status", "string", "", 1),
        col("Age", "date", "", 0),
    ]
}

fn row(name: &str, ns: &str, uid: &str, cells: Value) -> Value {
    json!({
        "cells": cells,
        "object": {
            "kind": "PartialObjectMetadata",
            "apiVersion": "meta.k8s.io/v1",
            "metadata": {
                "name": name,
                "namespace": ns,
                "uid": uid,
                "resourceVersion": "4711",
                "creationTimestamp": "2026-11-10T09:00:00Z"
            }
        }
    })
}

fn table(columns: Vec<Value>, rows: Vec<Value>, meta: Value) -> Value {
    json!({
        "kind": "Table",
        "apiVersion": "meta.k8s.io/v1",
        "metadata": meta,
        "columnDefinitions": columns,
        "rows": rows
    })
}

fn cert_table() -> Value {
    table(
        cert_columns(),
        vec![
            row(
                "web-tls",
                "shop",
                "uid-1",
                json!([
                    "web-tls",
                    "True",
                    "web-tls",
                    "letsencrypt",
                    "Certificate is up to date",
                    "5d"
                ]),
            ),
            row(
                "api-tls",
                "shop",
                "uid-2",
                json!(["api-tls", "False", "api-tls", "letsencrypt", null, "2h"]),
            ),
        ],
        json!({ "resourceVersion": "9000", "continue": "tok-2", "remainingItemCount": 7 }),
    )
}

fn bytes(v: &Value) -> Vec<u8> {
    v.to_string().into_bytes()
}

fn expected_cert_page() -> ResourceTablePage {
    let column = |name: &str, ty: &str, format: &str, priority: u32| TableColumn {
        name: name.into(),
        type_: ty.into(),
        format: format.into(),
        priority,
        description: format!("{name} column"),
    };
    let s = |v: &str| Some(v.to_owned());
    ResourceTablePage {
        cluster_id: "kind-k8x-test".into(),
        gvr: "cert-manager.io/v1/certificates".into(),
        namespaced: true,
        namespace: Some("shop".into()),
        columns: vec![
            column("Name", "string", "name", 0),
            column("Ready", "string", "", 0),
            column("Secret", "string", "", 0),
            column("Issuer", "string", "", 1),
            column("Status", "string", "", 1),
            column("Age", "date", "", 0),
        ],
        rows: vec![
            TableRow {
                uid: s("uid-1"),
                name: "web-tls".into(),
                namespace: s("shop"),
                resource_version: s("4711"),
                created_at: s("2026-11-10T09:00:00Z"),
                cells: vec![
                    s("web-tls"),
                    s("True"),
                    s("web-tls"),
                    s("letsencrypt"),
                    s("Certificate is up to date"),
                    s("5d"),
                ],
            },
            TableRow {
                uid: s("uid-2"),
                name: "api-tls".into(),
                namespace: s("shop"),
                resource_version: s("4711"),
                created_at: s("2026-11-10T09:00:00Z"),
                cells: vec![
                    s("api-tls"),
                    s("False"),
                    s("api-tls"),
                    s("letsencrypt"),
                    None,
                    s("2h"),
                ],
            },
        ],
        continue_token: s("tok-2"),
        resource_version: s("9000"),
        remaining_item_count: Some(7),
        truncated_rows: false,
        truncated_columns: false,
    }
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8s error, got {other:?}"),
    }
}

fn validation_message(err: K8xError) -> String {
    match err {
        K8xError::IpcValidation(m) => m,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// Constants + wire shape
// ---------------------------------------------------------------------------

#[test]
fn frozen_constants() {
    assert_eq!(TABLE_TIMEOUT, Duration::from_secs(30));
    assert_eq!(MAX_TABLE_BYTES, 16 * 1024 * 1024);
    assert_eq!(DEFAULT_PAGE_LIMIT, 500);
    assert_eq!(MAX_PAGE_LIMIT, 500);
    assert_eq!(MAX_TABLE_COLUMNS, 32);
    assert_eq!(MAX_CELL_CHARS, 256);
    assert_eq!(MAX_COLUMN_NAME_CHARS, 64);
    assert_eq!(MAX_COLUMN_DESCRIPTION_CHARS, 256);
    assert_eq!(MAX_ROW_NAME_CHARS, 253);
    assert_eq!(MAX_CONTINUE_LEN, 8192);
    assert_eq!(CELL_TRUNCATION_MARKER, "…");
    assert_eq!(ACCEPT_TABLE, "application/json;as=Table;v=v1;g=meta.k8s.io");
}

#[test]
fn request_deserializes_from_camel_case() {
    let req: TableListRequest = serde_json::from_value(json!({
        "clusterId": "kind-k8x-test",
        "group": "apps",
        "version": "v1",
        "resource": "deployments",
        "namespace": null,
        "allNamespaces": true,
        "labelSelector": "app=web",
        "fieldSelector": null,
        "limit": 100,
        "continueToken": "tok"
    }))
    .expect("camelCase request");
    assert_eq!(
        req,
        TableListRequest {
            cluster_id: "kind-k8x-test".into(),
            group: "apps".into(),
            version: "v1".into(),
            resource: "deployments".into(),
            namespace: None,
            all_namespaces: true,
            label_selector: Some("app=web".into()),
            field_selector: None,
            limit: Some(100),
            continue_token: Some("tok".into()),
        }
    );
}

#[test]
fn page_wire_shape_is_camel_case_with_a_type_field() {
    let v = serde_json::to_value(expected_cert_page()).expect("serialize");
    let mut keys: Vec<&str> = v.as_object().expect("obj").keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        vec![
            "clusterId",
            "columns",
            "continueToken",
            "gvr",
            "namespace",
            "namespaced",
            "remainingItemCount",
            "resourceVersion",
            "rows",
            "truncatedColumns",
            "truncatedRows"
        ]
    );
    assert_eq!(
        v["columns"][5],
        json!({ "name": "Age", "type": "date", "format": "", "priority": 0, "description": "Age column" })
    );
    assert_eq!(
        v["rows"][1],
        json!({
            "uid": "uid-2", "name": "api-tls", "namespace": "shop", "resourceVersion": "4711",
            "createdAt": "2026-11-10T09:00:00Z",
            "cells": ["api-tls", "False", "api-tls", "letsencrypt", null, "2h"]
        })
    );
}

// ---------------------------------------------------------------------------
// validate_table_request
// ---------------------------------------------------------------------------

#[test]
fn valid_requests_pass() {
    let good = [
        TableListRequest {
            namespace: Some("team-a".into()),
            ..request("", "v1", "pods")
        },
        TableListRequest {
            all_namespaces: true,
            ..request("apps", "v1", "deployments")
        },
        TableListRequest {
            label_selector: Some("app=web,tier!=db".into()),
            field_selector: Some("metadata.name=web-tls".into()),
            limit: Some(MAX_PAGE_LIMIT),
            continue_token: Some("eyJ2IjoibWV0YS5rOHMuaW8vdjEiLCJydiI6MTIzfQ==".into()),
            ..certs_request()
        },
        TableListRequest {
            limit: Some(1),
            continue_token: Some("x".repeat(MAX_CONTINUE_LEN)),
            ..request("", "v1", "nodes")
        },
    ];
    for req in good {
        validate_table_request(&req).unwrap_or_else(|e| panic!("{req:?} rejected: {e}"));
    }
}

#[test]
fn each_bad_field_is_rejected_by_name() {
    let base = certs_request;
    let cases: Vec<(TableListRequest, &str)> = vec![
        (
            TableListRequest {
                cluster_id: String::new(),
                ..base()
            },
            "clusterId",
        ),
        (
            TableListRequest {
                cluster_id: "   ".into(),
                ..base()
            },
            "clusterId",
        ),
        (
            TableListRequest {
                cluster_id: "c".repeat(254),
                ..base()
            },
            "clusterId",
        ),
        (
            TableListRequest {
                group: "Apps".into(),
                ..base()
            },
            "group",
        ),
        (
            TableListRequest {
                group: "apps/../x".into(),
                ..base()
            },
            "group",
        ),
        (
            TableListRequest {
                version: String::new(),
                ..base()
            },
            "version",
        ),
        (
            TableListRequest {
                version: "V1".into(),
                ..base()
            },
            "version",
        ),
        (
            TableListRequest {
                version: "1v".into(),
                ..base()
            },
            "version",
        ),
        (
            TableListRequest {
                version: "v1/../x".into(),
                ..base()
            },
            "version",
        ),
        (
            TableListRequest {
                resource: String::new(),
                ..base()
            },
            "resource",
        ),
        (
            TableListRequest {
                resource: "Certificates".into(),
                ..base()
            },
            "resource",
        ),
        (
            TableListRequest {
                resource: "pods/log".into(),
                ..base()
            },
            "resource",
        ),
        (
            TableListRequest {
                resource: "pods?watch=1".into(),
                ..base()
            },
            "resource",
        ),
        (
            TableListRequest {
                all_namespaces: true,
                ..base()
            },
            "allNamespaces",
        ),
        (
            TableListRequest {
                namespace: Some(String::new()),
                ..base()
            },
            "namespace",
        ),
        (
            TableListRequest {
                namespace: Some("Shop".into()),
                ..base()
            },
            "namespace",
        ),
        (
            TableListRequest {
                namespace: Some("default/secrets?".into()),
                ..base()
            },
            "namespace",
        ),
        (
            TableListRequest {
                label_selector: Some(String::new()),
                ..base()
            },
            "labelSelector",
        ),
        (
            TableListRequest {
                label_selector: Some("a\u{0}b".into()),
                ..base()
            },
            "labelSelector",
        ),
        (
            TableListRequest {
                label_selector: Some("a".repeat(4097)),
                ..base()
            },
            "labelSelector",
        ),
        (
            TableListRequest {
                field_selector: Some(" ".into()),
                ..base()
            },
            "fieldSelector",
        ),
        (
            TableListRequest {
                limit: Some(0),
                ..base()
            },
            "limit",
        ),
        (
            TableListRequest {
                limit: Some(MAX_PAGE_LIMIT + 1),
                ..base()
            },
            "limit",
        ),
        (
            TableListRequest {
                continue_token: Some(String::new()),
                ..base()
            },
            "continueToken",
        ),
        (
            TableListRequest {
                continue_token: Some("a b".into()),
                ..base()
            },
            "continueToken",
        ),
        (
            TableListRequest {
                continue_token: Some("tok\u{7}".into()),
                ..base()
            },
            "continueToken",
        ),
        (
            TableListRequest {
                continue_token: Some("tök".into()),
                ..base()
            },
            "continueToken",
        ),
        (
            TableListRequest {
                continue_token: Some("x".repeat(MAX_CONTINUE_LEN + 1)),
                ..base()
            },
            "continueToken",
        ),
    ];
    for (req, field) in cases {
        let msg = validation_message(validate_table_request(&req).expect_err(field));
        assert!(msg.contains(field), "{field}: {msg}");
        assert!(
            !msg.chars().any(char::is_control),
            "raw control chars echoed: {msg:?}"
        );
    }
}

// ---------------------------------------------------------------------------
// plan_table_request
// ---------------------------------------------------------------------------

#[test]
fn plan_takes_scope_from_discovery_and_builds_the_path() {
    let d = discovery();
    let cases: Vec<(TableListRequest, TablePlan)> = vec![
        (
            TableListRequest {
                namespace: Some("shop".into()),
                ..request("", "v1", "pods")
            },
            TablePlan {
                path: "/api/v1/namespaces/shop/pods".into(),
                gvr: "v1/pods".into(),
                namespaced: true,
                namespace: Some("shop".into()),
            },
        ),
        (
            request("", "v1", "pods"),
            TablePlan {
                path: "/api/v1/namespaces/team-a/pods".into(),
                gvr: "v1/pods".into(),
                namespaced: true,
                namespace: Some("team-a".into()),
            },
        ),
        (
            TableListRequest {
                all_namespaces: true,
                ..request("apps", "v1", "deployments")
            },
            TablePlan {
                path: "/apis/apps/v1/deployments".into(),
                gvr: "apps/v1/deployments".into(),
                namespaced: true,
                namespace: None,
            },
        ),
        (
            TableListRequest {
                namespace: Some("shop".into()),
                ..request("", "v1", "nodes")
            },
            TablePlan {
                path: "/api/v1/nodes".into(),
                gvr: "v1/nodes".into(),
                namespaced: false,
                namespace: None,
            },
        ),
        (
            TableListRequest {
                all_namespaces: true,
                ..request("", "v1", "nodes")
            },
            TablePlan {
                path: "/api/v1/nodes".into(),
                gvr: "v1/nodes".into(),
                namespaced: false,
                namespace: None,
            },
        ),
        (certs_request(), certs_plan()),
    ];
    for (req, want) in cases {
        let got = plan_table_request(&d, &req, "team-a").unwrap_or_else(|e| panic!("{req:?}: {e}"));
        assert_eq!(got, want);
    }
}

#[test]
fn plan_rejects_unknown_types_and_unlistable_resources() {
    let d = discovery();
    for req in [
        request("example.io", "v1", "widgets"),
        request("apps", "v1beta1", "deployments"),
        request("", "v1", "deployments"),
    ] {
        let err = plan_table_request(&d, &req, "team-a").expect_err("unknown");
        let (code, reason, hint) = k8s_parts(&err);
        assert_eq!(code, K8sErrorCode::NotFound);
        assert_eq!(reason, "resource type not found");
        assert!(hint.contains("refresh"), "{hint}");
    }
    let msg = validation_message(
        plan_table_request(&d, &request("", "v1", "bindings"), "team-a").expect_err("no list verb"),
    );
    assert!(msg.contains("list"), "{msg}");
}

#[test]
fn plan_validates_the_default_namespace_only_when_used() {
    let d = discovery();
    let msg = validation_message(
        plan_table_request(&d, &request("", "v1", "pods"), "Bad/NS?").expect_err("bad default ns"),
    );
    assert!(msg.contains("namespace"), "{msg}");
    let all = TableListRequest {
        all_namespaces: true,
        ..request("", "v1", "pods")
    };
    assert!(plan_table_request(&d, &all, "Bad/NS?").is_ok());
    assert!(plan_table_request(&d, &request("", "v1", "nodes"), "Bad/NS?").is_ok());
}

// ---------------------------------------------------------------------------
// parse_table
// ---------------------------------------------------------------------------

#[test]
fn parse_keeps_printer_columns_cells_and_row_identity() {
    let page = parse_table(&bytes(&cert_table()), &certs_plan(), "kind-k8x-test", 500).expect("table");
    assert_eq!(page, expected_cert_page());
}

#[test]
fn row_metadata_beyond_identity_never_reaches_the_wire() {
    let secret_row = json!({
        "cells": ["db-creds", "Opaque", 1, "5d"],
        "object": {
            "kind": "PartialObjectMetadata",
            "apiVersion": "meta.k8s.io/v1",
            "metadata": {
                "name": "db-creds",
                "namespace": "shop",
                "uid": "uid-s",
                "resourceVersion": "1",
                "creationTimestamp": "2026-11-07T09:00:00Z",
                "labels": { "leak": MARKER },
                "annotations": {
                    "kubectl.kubernetes.io/last-applied-configuration":
                        format!("{{\"data\":{{\"password\":\"{MARKER}\"}}}}")
                },
                "managedFields": [{ "manager": MARKER, "fieldsV1": { "f:data": { "f:password": {} } } }],
                "ownerReferences": [{ "name": MARKER, "kind": "X", "apiVersion": "v1", "uid": "o" }]
            },
            "data": { "password": MARKER }
        }
    });
    let body = table(
        vec![
            col("Name", "string", "name", 0),
            col("Type", "string", "", 0),
            col("Data", "integer", "", 0),
            col("Age", "string", "", 0),
        ],
        vec![secret_row],
        json!({}),
    );
    let plan = TablePlan {
        path: "/api/v1/namespaces/shop/secrets".into(),
        gvr: "v1/secrets".into(),
        namespaced: true,
        namespace: Some("shop".into()),
    };
    let page = parse_table(&bytes(&body), &plan, "kind-k8x-test", 500).expect("table");
    assert_eq!(page.rows.len(), 1);
    assert_eq!(page.rows[0].name, "db-creds");
    assert_eq!(page.rows[0].cells[2].as_deref(), Some("1"), "numbers become text");
    let wire = serde_json::to_string(&page).expect("serialize");
    assert!(!wire.contains(MARKER), "metadata leaked onto the wire: {wire}");
}

#[test]
fn cells_are_padded_or_cut_and_columns_are_capped() {
    let body = table(
        vec![
            col("A", "string", "", 0),
            col("B", "string", "", 0),
            col("C", "string", "", 0),
        ],
        vec![
            row("short", "shop", "u1", json!(["a"])),
            row("long", "shop", "u2", json!(["a", "b", "c", "d", "e"])),
        ],
        json!({}),
    );
    let page = parse_table(&bytes(&body), &certs_plan(), "c", 500).expect("table");
    assert_eq!(page.rows[0].cells, vec![Some("a".to_owned()), None, None]);
    assert_eq!(page.rows[1].cells.len(), 3);
    assert!(!page.truncated_columns);

    let many: Vec<Value> = (0..40).map(|i| col(&format!("C{i}"), "string", "", 0)).collect();
    let cells: Vec<String> = (0..40).map(|i| format!("v{i}")).collect();
    let body = table(many, vec![row("wide", "shop", "u3", json!(cells))], json!({}));
    let page = parse_table(&bytes(&body), &certs_plan(), "c", 500).expect("table");
    assert_eq!(page.columns.len(), MAX_TABLE_COLUMNS);
    assert!(page.truncated_columns);
    assert_eq!(page.rows[0].cells.len(), MAX_TABLE_COLUMNS);
    assert_eq!(page.rows[0].cells[31].as_deref(), Some("v31"));
}

#[test]
fn rows_beyond_max_rows_are_dropped_and_flagged() {
    let rows: Vec<Value> = (0..3)
        .map(|i| {
            row(
                &format!("r{i}"),
                "shop",
                &format!("u{i}"),
                json!([format!("r{i}")]),
            )
        })
        .collect();
    let body = table(vec![col("Name", "string", "name", 0)], rows, json!({}));
    let page = parse_table(&bytes(&body), &certs_plan(), "c", 2).expect("table");
    assert_eq!(page.rows.len(), 2);
    assert!(page.truncated_rows);
    assert_eq!(page.rows[1].name, "r1");
}

#[test]
fn untrusted_strings_are_sanitized_and_capped() {
    let body = table(
        vec![
            json!({ "name": "Re\u{1b}[31mady", "type": "STRING!", "format": "date", "priority": -1,
                    "description": "d".repeat(300) }),
            json!({ "name": "N".repeat(100), "type": "integer", "format": "Bad Format", "priority": 2,
                    "description": "x" }),
        ],
        vec![json!({
            "cells": ["\u{202E}evil", "ok"],
            "object": { "metadata": {
                "name": "web\n1", "namespace": "Bad NS", "uid": "has space",
                "resourceVersion": "r".repeat(65), "creationTimestamp": "not-a-date"
            } }
        })],
        json!({}),
    );
    let page = parse_table(&bytes(&body), &certs_plan(), "c", 500).expect("table");
    let c0 = &page.columns[0];
    assert_eq!(c0.name, "Re\u{FFFD}[31mady");
    assert_eq!(c0.type_, "", "type must be a lowercase word");
    assert_eq!(c0.format, "date");
    assert_eq!(c0.priority, 0, "negative priority → 0");
    assert_eq!(c0.description.chars().count(), MAX_COLUMN_DESCRIPTION_CHARS);
    assert!(c0.description.ends_with(CELL_TRUNCATION_MARKER));
    let c1 = &page.columns[1];
    assert_eq!(c1.name.chars().count(), MAX_COLUMN_NAME_CHARS);
    assert_eq!(c1.type_, "integer");
    assert_eq!(c1.format, "");
    assert_eq!(c1.priority, 2);
    let r = &page.rows[0];
    assert_eq!(r.cells[0].as_deref(), Some("\u{FFFD}evil"));
    assert_eq!(r.name, "web 1");
    assert_eq!(r.namespace, None);
    assert_eq!(r.uid, None);
    assert_eq!(r.resource_version, None);
    assert_eq!(r.created_at, None);

    let long_name = table(
        vec![col("Name", "string", "name", 0)],
        vec![json!({ "cells": ["x"], "object": { "metadata": { "name": "n".repeat(400) } } })],
        json!({}),
    );
    let page = parse_table(&bytes(&long_name), &certs_plan(), "c", 500).expect("table");
    assert_eq!(page.rows[0].name.chars().count(), MAX_ROW_NAME_CHARS);
    let no_object = table(
        vec![col("Name", "string", "name", 0)],
        vec![json!({ "cells": ["x"] })],
        json!({}),
    );
    let page = parse_table(&bytes(&no_object), &certs_plan(), "c", 500).expect("table");
    assert_eq!(page.rows[0].name, "", "missing metadata → empty name, row kept");
    assert_eq!(page.rows[0].uid, None);
}

#[test]
fn list_metadata_is_bounded() {
    let meta_cases = [
        (json!({ "continue": "bad token with spaces" }), None, true, None),
        (
            json!({ "continue": "x".repeat(MAX_CONTINUE_LEN + 1) }),
            None,
            true,
            None,
        ),
        (json!({ "continue": "" }), None, false, None),
        (json!({ "remainingItemCount": -1 }), None, false, None),
        (
            json!({ "remainingItemCount": 5_000_000_000_i64 }),
            None,
            false,
            Some(u32::MAX),
        ),
        (
            json!({ "continue": "ok-tok", "remainingItemCount": 3 }),
            Some("ok-tok"),
            false,
            Some(3),
        ),
    ];
    for (meta, token, truncated, remaining) in meta_cases {
        let body = table(vec![col("Name", "string", "name", 0)], vec![], meta.clone());
        let page = parse_table(&bytes(&body), &certs_plan(), "c", 500).expect("table");
        assert_eq!(page.continue_token.as_deref(), token, "{meta}");
        assert_eq!(page.truncated_rows, truncated, "{meta}");
        assert_eq!(page.remaining_item_count, remaining, "{meta}");
    }
}

#[test]
fn non_tables_are_invalid_without_server_text() {
    for body in [
        format!("<html>{MARKER}</html>").into_bytes(),
        bytes(&json!({ "kind": "SecretList", "items": [{ "data": { "password": MARKER } }] })),
        bytes(&json!([MARKER])),
        bytes(&json!({ "kind": "Table", "columnDefinitions": MARKER, "rows": [] })),
    ] {
        let err = parse_table(&body, &certs_plan(), "c", 500).expect_err("not a table");
        assert_eq!(k8s_parts(&err).1, "invalid table response");
        assert!(!err.to_string().contains(MARKER), "{err}");
    }
}

// ---------------------------------------------------------------------------
// cell_text / sanitize_text
// ---------------------------------------------------------------------------

#[test]
fn cell_text_renders_every_json_type() {
    assert_eq!(cell_text(&Value::Null, MAX_CELL_CHARS), None);
    assert_eq!(
        cell_text(&json!("Running"), MAX_CELL_CHARS).as_deref(),
        Some("Running")
    );
    assert_eq!(cell_text(&json!(3), MAX_CELL_CHARS).as_deref(), Some("3"));
    assert_eq!(cell_text(&json!(-1), MAX_CELL_CHARS).as_deref(), Some("-1"));
    assert_eq!(cell_text(&json!(2.5), MAX_CELL_CHARS).as_deref(), Some("2.5"));
    assert_eq!(cell_text(&json!(true), MAX_CELL_CHARS).as_deref(), Some("true"));
    assert_eq!(
        cell_text(&json!(["a", "b"]), MAX_CELL_CHARS).as_deref(),
        Some("[\"a\",\"b\"]")
    );
    assert_eq!(
        cell_text(&json!({ "k": 1 }), MAX_CELL_CHARS).as_deref(),
        Some("{\"k\":1}")
    );
    assert_eq!(
        cell_text(&json!("Đang chạy ✓"), MAX_CELL_CHARS).as_deref(),
        Some("Đang chạy ✓")
    );
}

#[test]
fn cell_text_sanitizes_and_caps_by_chars() {
    assert_eq!(cell_text(&json!("a\tb\nc\rd"), 64).as_deref(), Some("a b c d"));
    assert_eq!(
        cell_text(&json!("x\u{0}\u{7f}\u{85}\u{2066}y"), 64).as_deref(),
        Some("x\u{FFFD}\u{FFFD}\u{FFFD}\u{FFFD}y")
    );
    let exact = "a".repeat(MAX_CELL_CHARS);
    assert_eq!(
        cell_text(&json!(exact), MAX_CELL_CHARS).as_deref(),
        Some(exact.as_str())
    );
    let long = "é".repeat(300);
    let capped = cell_text(&json!(long), MAX_CELL_CHARS).expect("text");
    assert_eq!(capped.chars().count(), MAX_CELL_CHARS);
    assert!(capped.ends_with(CELL_TRUNCATION_MARKER));
    assert!(capped.starts_with(&"é".repeat(MAX_CELL_CHARS - 1)));
}

#[test]
fn sanitize_text_neutralizes_controls_and_bidi_only() {
    assert_eq!(sanitize_text("plain text ✓ Đ"), "plain text ✓ Đ");
    assert_eq!(sanitize_text("a\tb\nc\rd"), "a b c d");
    for bad in [
        '\u{1}', '\u{1b}', '\u{7f}', '\u{80}', '\u{9f}', '\u{202A}', '\u{202E}', '\u{2066}', '\u{2069}',
    ] {
        assert_eq!(sanitize_text(&format!("x{bad}y")), "x\u{FFFD}y", "{:?}", bad);
    }
}

// ---------------------------------------------------------------------------
// list_table (fake API server)
// ---------------------------------------------------------------------------

async fn run_list(
    conn: &ClusterConnection,
    req: &TableListRequest,
    timeout: Duration,
) -> Result<ResourceTablePage, K8xError> {
    tokio::time::timeout(BOUND, list_table(conn, &discovery(), req, timeout))
        .await
        .expect("bounded")
}

#[tokio::test]
async fn list_gets_one_table_page_with_params_and_table_accept() {
    let fake = fake_api(vec![(CERTS_PATH, json_reply("200 OK", &cert_table()))]);
    let conn = conn_for(fake.port);
    let req = TableListRequest {
        label_selector: Some("app=web".into()),
        field_selector: Some("metadata.name=web-1".into()),
        limit: Some(2),
        continue_token: Some("tok-1".into()),
        ..certs_request()
    };
    let page = run_list(&conn, &req, TABLE_TIMEOUT).await.expect("page");
    assert_eq!(page, expected_cert_page());

    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "{seen:?}");
    let s = &seen[0];
    assert_eq!(s.method, "GET");
    assert_eq!(s.path(), CERTS_PATH);
    assert_eq!(s.accept, ACCEPT_TABLE, "no plain-JSON fallback");
    let query: Vec<&str> = s.query().split('&').collect();
    for want in [
        "limit=2",
        "labelSelector=app%3Dweb",
        "fieldSelector=metadata.name%3Dweb-1",
        "continue=tok-1",
    ] {
        assert!(query.contains(&want), "{want} missing in {query:?}");
    }
}

#[tokio::test]
async fn default_page_limit_is_pushed_to_the_server() {
    let fake = fake_api(vec![(
        "/api/v1/namespaces/team-a/pods",
        json_reply(
            "200 OK",
            &table(vec![col("Name", "string", "name", 0)], vec![], json!({})),
        ),
    )]);
    let conn = conn_for(fake.port);
    let page = run_list(&conn, &request("", "v1", "pods"), TABLE_TIMEOUT)
        .await
        .expect("page");
    assert_eq!(
        page.namespace.as_deref(),
        Some("team-a"),
        "connection default namespace"
    );
    assert!(page.rows.is_empty());
    let seen = fake.seen();
    assert_eq!(seen.len(), 1);
    assert!(
        seen[0].query().split('&').any(|p| p == "limit=500"),
        "{:?}",
        seen[0]
    );
}

#[tokio::test]
async fn bad_arguments_and_unknown_types_send_no_request() {
    let fake = fake_api(vec![]);
    let conn = conn_for(fake.port);
    for req in [
        TableListRequest {
            namespace: Some("default/secrets?".into()),
            ..certs_request()
        },
        TableListRequest {
            resource: "pods/../secrets".into(),
            ..certs_request()
        },
        request("example.io", "v1", "widgets"),
        request("", "v1", "bindings"),
    ] {
        assert!(run_list(&conn, &req, TABLE_TIMEOUT).await.is_err(), "{req:?}");
    }
    assert!(fake.seen().is_empty(), "{:?}", fake.seen());
}

#[tokio::test]
async fn server_limit_is_enforced_client_side() {
    let rows: Vec<Value> = (0..3)
        .map(|i| {
            row(
                &format!("r{i}"),
                "shop",
                &format!("u{i}"),
                json!([format!("r{i}")]),
            )
        })
        .collect();
    let fake = fake_api(vec![(
        CERTS_PATH,
        json_reply(
            "200 OK",
            &table(vec![col("Name", "string", "name", 0)], rows, json!({})),
        ),
    )]);
    let conn = conn_for(fake.port);
    let req = TableListRequest {
        limit: Some(2),
        ..certs_request()
    };
    let page = run_list(&conn, &req, TABLE_TIMEOUT).await.expect("page");
    assert_eq!(page.rows.len(), 2);
    assert!(page.truncated_rows);
}

#[tokio::test]
async fn api_errors_are_mapped_without_the_body() {
    let cases: Vec<(Reply, K8sErrorCode, &str, &str)> = vec![
        (
            status_reply("406 Not Acceptable", 406, "NotAcceptable", MARKER),
            K8sErrorCode::Unknown,
            "table not supported",
            "kubectl",
        ),
        (
            status_reply("410 Gone", 410, "Expired", MARKER),
            K8sErrorCode::Gone,
            "Expired",
            "reload",
        ),
        (
            status_reply("403 Forbidden", 403, "Forbidden", MARKER),
            K8sErrorCode::Forbidden,
            "Forbidden",
            "certificates",
        ),
        (
            status_reply("400 Bad Request", 400, "BadRequest", MARKER),
            K8sErrorCode::Unknown,
            "BadRequest",
            "selector",
        ),
    ];
    for (reply, code, reason, hint_word) in cases {
        let fake = fake_api(vec![(CERTS_PATH, reply)]);
        let conn = conn_for(fake.port);
        let err = run_list(&conn, &certs_request(), TABLE_TIMEOUT)
            .await
            .expect_err(reason);
        let (got_code, got_reason, hint) = k8s_parts(&err);
        assert_eq!((got_code, got_reason.as_str()), (code, reason), "{err}");
        assert!(hint.contains(hint_word), "{reason}: {hint}");
        assert!(!err.to_string().contains(MARKER), "{err}");
    }
}

#[tokio::test]
async fn oversized_or_garbage_pages_are_rejected() {
    let mut huge = b"{\"kind\":\"Table\",\"pad\":\"".to_vec();
    huge.resize(MAX_TABLE_BYTES + 1, b'a');
    let fake = fake_api(vec![(CERTS_PATH, raw_reply("200 OK", huge))]);
    let conn = conn_for(fake.port);
    let err = run_list(&conn, &certs_request(), TABLE_TIMEOUT)
        .await
        .expect_err("too large");
    assert_eq!(k8s_parts(&err).1, "response too large");

    let fake = fake_api(vec![(
        CERTS_PATH,
        raw_reply("200 OK", format!("{{\"kind\":\"Table\",{MARKER}").into_bytes()),
    )]);
    let conn = conn_for(fake.port);
    let err = run_list(&conn, &certs_request(), TABLE_TIMEOUT)
        .await
        .expect_err("garbage");
    assert_eq!(k8s_parts(&err).1, "invalid table response");
    assert!(!err.to_string().contains(MARKER), "{err}");
}

#[tokio::test]
async fn hung_pages_time_out() {
    let fake = fake_api(vec![(CERTS_PATH, Reply::Hang)]);
    let conn = conn_for(fake.port);
    let started = Instant::now();
    let err = run_list(&conn, &certs_request(), Duration::from_millis(300))
        .await
        .expect_err("timeout");
    assert_eq!(k8s_parts(&err).1, "timeout");
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[tokio::test]
async fn a_full_500_row_page_is_parsed_quickly() {
    let columns: Vec<Value> = (0..8).map(|i| col(&format!("C{i}"), "string", "", 0)).collect();
    let rows: Vec<Value> = (0..500)
        .map(|i| {
            let cells: Vec<String> = (0..8).map(|c| format!("row-{i}-col-{c}")).collect();
            row(&format!("obj-{i}"), "shop", &format!("uid-{i}"), json!(cells))
        })
        .collect();
    let fake = fake_api(vec![(
        CERTS_PATH,
        json_reply("200 OK", &table(columns, rows, json!({}))),
    )]);
    let conn = conn_for(fake.port);
    let started = Instant::now();
    let page = run_list(&conn, &certs_request(), TABLE_TIMEOUT)
        .await
        .expect("page");
    let elapsed = started.elapsed();
    assert_eq!(page.rows.len(), 500);
    assert!(!page.truncated_rows);
    assert_eq!(page.rows[499].cells[7].as_deref(), Some("row-499-col-7"));
    // UXR-28 #5 budget is "first row < 1 s with 500 objects" end to end; the
    // Rust share (loopback fetch + parse, debug build) must stay well inside it.
    assert!(elapsed < Duration::from_secs(2), "500-row page took {elapsed:?}");
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn e2e_kind_lists_built_in_tables_with_server_columns() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'binary(resource_table)'\"`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let d = discover(&conn, DISCOVERY_TIMEOUT).await.expect("discovery");

    let deploy = TableListRequest {
        cluster_id: "e2e".into(),
        group: "apps".into(),
        version: "v1".into(),
        resource: "deployments".into(),
        namespace: Some("kube-system".into()),
        ..TableListRequest::default()
    };
    let page = list_table(&conn, &d, &deploy, TABLE_TIMEOUT)
        .await
        .expect("deployments");
    let names: Vec<&str> = page.columns.iter().map(|c| c.name.as_str()).collect();
    assert!(names.contains(&"Name") && names.contains(&"Ready"), "{names:?}");
    assert!(page.rows.iter().any(|r| r.name == "coredns"), "{:?}", page.rows);
    assert!(
        page.rows
            .iter()
            .all(|r| r.uid.is_some() && r.created_at.is_some())
    );

    let nodes = TableListRequest {
        cluster_id: "e2e".into(),
        version: "v1".into(),
        resource: "nodes".into(),
        namespace: Some("kube-system".into()),
        ..TableListRequest::default()
    };
    let page = list_table(&conn, &d, &nodes, TABLE_TIMEOUT).await.expect("nodes");
    assert!(!page.namespaced);
    assert!(!page.rows.is_empty());
    assert!(page.rows.iter().all(|r| r.namespace.is_none()));
}
