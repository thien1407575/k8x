//! CS-34-4a [red] — `get_pod_environment` (design.md §34-4a) against the
//! loopback fake API.
//!
//! Security contracts pinned exactly: a Secret value (or its base64) never
//! appears in any rendering; Secret-backed rows are `Masked` (length + binary
//! flag); literal values of sensitive names and the last-applied annotation
//! are `Redacted`; untrusted ref names are validated before reaching a URL.

mod support;

use std::time::Duration;

use k8s_openapi::ByteString;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::pod_env::get_pod_environment;
use serde_json::{Value, json};
use support::{Reply, conn_for, fake_api, json_reply, status_reply};

const MARKER: &str = "K8X-LEAK-MARKER-cs34-secret";
const LIT_MARKER: &str = "K8X-LEAK-MARKER-cs34-literal";
const T: Duration = Duration::from_secs(5);
const POD_PATH: &str = "/api/v1/namespaces/shop/pods/api-1";
const CM_PATH: &str = "/api/v1/namespaces/shop/configmaps/cfg";
const SECRET_PATH: &str = "/api/v1/namespaces/shop/secrets/db";
const LAST_APPLIED: &str = "kubectl.kubernetes.io/last-applied-configuration";

fn b64(bytes: &[u8]) -> Value {
    serde_json::to_value(ByteString(bytes.to_vec())).expect("encode")
}

fn to_json<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).expect("serialize")
}

fn field(path: &str) -> Value {
    json!({ "fieldRef": { "fieldPath": path } })
}

fn full_pod() -> Value {
    json!({
        "apiVersion": "v1", "kind": "Pod",
        "metadata": {
            "name": "api-1", "namespace": "shop", "uid": "u-1",
            "labels": { "app": "shop-api" },
            "annotations": {
                LAST_APPLIED: format!("{{\"env\":[{{\"name\":\"DB_PASSWORD\",\"value\":\"{LIT_MARKER}\"}}]}}"),
                "team-token": LIT_MARKER,
                "owner": "team-a"
            }
        },
        "spec": {
            "nodeName": "node-1",
            "initContainers": [
                { "name": "migrate", "image": "x", "env": [{ "name": "MODE", "value": "up" }] },
                { "name": "proxy", "image": "x", "restartPolicy": "Always" }
            ],
            "containers": [{
                "name": "app", "image": "x",
                "envFrom": [
                    { "configMapRef": { "name": "cfg" }, "prefix": "CFG_" },
                    { "secretRef": { "name": "db" } }
                ],
                "env": [
                    { "name": "LOG_LEVEL", "value": "debug" },
                    { "name": "DB_PASSWORD", "value": LIT_MARKER },
                    { "name": "CFG_k1", "value": "override" },
                    { "name": "POD_NAME", "valueFrom": field("metadata.name") },
                    { "name": "POD_IP", "valueFrom": field("status.podIP") },
                    { "name": "APP", "valueFrom": field("metadata.labels['app']") },
                    { "name": "OWNER", "valueFrom": field("metadata.annotations['owner']") },
                    { "name": "LAST", "valueFrom": field(&format!("metadata.annotations['{LAST_APPLIED}']")) },
                    { "name": "TT", "valueFrom": field("metadata.annotations['team-token']") },
                    { "name": "WEIRD", "valueFrom": field("spec.unknownField") },
                    { "name": "CPU", "valueFrom": { "resourceFieldRef": { "resource": "limits.cpu" } } },
                    { "name": "A", "valueFrom": { "configMapKeyRef": { "name": "cfg", "key": "k1" } } },
                    { "name": "B", "valueFrom": { "secretKeyRef": { "name": "db", "key": "password" } } },
                    { "name": "GONE", "valueFrom": { "configMapKeyRef": { "name": "cfg", "key": "nope", "optional": true } } }
                ],
                "volumeMounts": [
                    { "name": "v-cfg", "mountPath": "/etc/cfg", "readOnly": true },
                    { "name": "v-sec", "mountPath": "/etc/sec/password", "subPath": "password" },
                    { "name": "proj", "mountPath": "/etc/proj" },
                    { "name": "scratch", "mountPath": "/tmp" }
                ]
            }],
            "ephemeralContainers": [
                { "name": "debug", "image": "x", "env": [{ "name": "X", "value": "y" }] }
            ],
            "volumes": [
                { "name": "v-cfg", "configMap": { "name": "cfg" } },
                { "name": "v-sec", "secret": { "secretName": "db" } },
                { "name": "proj", "projected": { "sources": [
                    { "configMap": { "name": "cfg" } },
                    { "secret": { "name": "db" } },
                    { "serviceAccountToken": { "path": "token" } }
                ] } },
                { "name": "scratch", "emptyDir": {} }
            ]
        },
        "status": { "podIP": "10.0.0.7", "hostIP": "192.168.1.5" }
    })
}

fn cm_body() -> Value {
    json!({ "apiVersion": "v1", "kind": "ConfigMap",
        "metadata": { "name": "cfg", "namespace": "shop" },
        "data": { "k1": "v1", "k2": "x\u{1b}y" } })
}

fn secret_body() -> Value {
    json!({ "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
        "metadata": { "name": "db", "namespace": "shop" },
        "data": { "password": b64(MARKER.as_bytes()), "blob": b64(&[0xff, 0xfe]) } })
}

fn full_fake() -> support::Fake {
    fake_api(vec![
        (POD_PATH, json_reply("200 OK", &full_pod())),
        (CM_PATH, json_reply("200 OK", &cm_body())),
        (SECRET_PATH, json_reply("200 OK", &secret_body())),
    ])
}

fn row<'a>(vars: &'a [Value], name: &str) -> &'a Value {
    let hits: Vec<&Value> = vars.iter().filter(|r| r["name"] == json!(name)).collect();
    assert_eq!(hits.len(), 1, "exactly one row named {name}: {vars:?}");
    hits[0]
}

fn assert_no_leak(rendering: &str) {
    let b64_marker = b64(MARKER.as_bytes()).as_str().expect("str").to_owned();
    for needle in [MARKER, LIT_MARKER, b64_marker.as_str()] {
        assert!(!rendering.contains(needle), "leaked {needle}: {rendering}");
    }
}

#[tokio::test]
async fn containers_are_init_sidecar_then_main_without_ephemeral() {
    let fake = full_fake();
    let got = get_pod_environment(&conn_for(fake.port), "shop", "api-1", T)
        .await
        .expect("env");
    let v = to_json(&got);
    let cs = v["containers"].as_array().expect("containers");
    let names: Vec<(&str, &str)> = cs
        .iter()
        .map(|c| {
            (
                c["container"].as_str().expect("n"),
                c["kind"].as_str().expect("k"),
            )
        })
        .collect();
    assert_eq!(
        names,
        vec![("migrate", "init"), ("proxy", "sidecar"), ("app", "main")]
    );
    assert_eq!(
        cs[0]["vars"],
        json!([{ "name": "MODE", "source": { "type": "literal" },
                 "value": { "type": "value", "value": "up", "truncated": false } }])
    );
    assert_eq!(cs[1]["vars"], json!([]));
    assert_eq!(v["truncated"], json!(false));
}

#[tokio::test]
async fn effective_order_is_env_from_then_env_with_last_definition_winning() {
    let fake = full_fake();
    let v = to_json(
        &get_pod_environment(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("env"),
    );
    let app = &v["containers"][2];
    let names: Vec<&str> = app["vars"]
        .as_array()
        .expect("vars")
        .iter()
        .map(|r| r["name"].as_str().expect("name"))
        .collect();
    assert_eq!(
        names,
        vec![
            "CFG_k2",
            "blob",
            "password", // envFrom (keys sorted per source); CFG_k1 moved
            "LOG_LEVEL",
            "DB_PASSWORD",
            "CFG_k1",
            "POD_NAME",
            "POD_IP",
            "APP",
            "OWNER",
            "LAST",
            "TT",
            "WEIRD",
            "CPU",
            "A",
            "B",
            "GONE",
        ]
    );
    let vars = app["vars"].as_array().expect("vars");
    assert_eq!(row(vars, "CFG_k1")["source"], json!({ "type": "literal" }));
    assert_eq!(row(vars, "CFG_k1")["value"]["value"], json!("override"));
    assert_eq!(
        row(vars, "CFG_k2")["source"],
        json!({ "type": "envFrom", "kind": "configMap", "object": "cfg", "key": "k2",
                "prefix": "CFG_", "optional": false })
    );
    assert_eq!(app["envFromIssues"], json!([]));
}

#[tokio::test]
async fn values_resolve_and_secrets_stay_masked() {
    let fake = full_fake();
    let got = get_pod_environment(&conn_for(fake.port), "shop", "api-1", T)
        .await
        .expect("env");
    let v = to_json(&got);
    let vars = v["containers"][2]["vars"].as_array().expect("vars").clone();
    let val = |s: &str| json!({ "type": "value", "value": s, "truncated": false });

    assert_eq!(row(&vars, "LOG_LEVEL")["value"], val("debug"));
    assert_eq!(row(&vars, "DB_PASSWORD")["value"], json!({ "type": "redacted" }));
    assert_eq!(row(&vars, "POD_NAME")["value"], val("api-1"));
    assert_eq!(
        row(&vars, "POD_NAME")["source"],
        json!({ "type": "field", "path": "metadata.name" })
    );
    assert_eq!(row(&vars, "POD_IP")["value"], val("10.0.0.7"));
    assert_eq!(row(&vars, "APP")["value"], val("shop-api"));
    assert_eq!(row(&vars, "OWNER")["value"], val("team-a"));
    assert_eq!(row(&vars, "LAST")["value"], json!({ "type": "redacted" }));
    assert_eq!(row(&vars, "TT")["value"], json!({ "type": "redacted" }));
    assert_eq!(row(&vars, "WEIRD")["value"], json!({ "type": "unresolved" }));
    assert_eq!(row(&vars, "CPU")["value"], json!({ "type": "unresolved" }));
    assert_eq!(
        row(&vars, "CPU")["source"],
        json!({ "type": "resourceField", "resource": "limits.cpu", "container": "app" })
    );
    assert_eq!(row(&vars, "A")["value"], val("v1"));
    assert_eq!(
        row(&vars, "A")["source"],
        json!({ "type": "configMapKey", "object": "cfg", "key": "k1", "optional": false })
    );
    assert_eq!(
        row(&vars, "B")["value"],
        json!({ "type": "masked", "byteLen": MARKER.len(), "binary": false })
    );
    assert_eq!(
        row(&vars, "B")["source"],
        json!({ "type": "secretKey", "object": "db", "key": "password", "optional": false })
    );
    assert_eq!(row(&vars, "GONE")["value"], json!({ "type": "missing" }));
    assert_eq!(
        row(&vars, "password")["value"],
        json!({ "type": "masked", "byteLen": MARKER.len(), "binary": false })
    );
    assert_eq!(
        row(&vars, "blob")["value"],
        json!({ "type": "masked", "byteLen": 2, "binary": true })
    );
    // ConfigMap values are sanitized (no raw control characters).
    let k2 = row(&vars, "CFG_k2")["value"]["value"]
        .as_str()
        .expect("k2")
        .to_owned();
    assert!(!k2.contains('\u{1b}'), "{k2:?}");

    assert_no_leak(&v.to_string());
    assert_no_leak(&format!("{got:?}"));
}

#[tokio::test]
async fn config_and_secret_mounts_are_listed_per_source() {
    let fake = full_fake();
    let v = to_json(
        &get_pod_environment(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("env"),
    );
    assert_eq!(
        v["mounts"],
        json!([
            { "container": "app", "mountPath": "/etc/cfg", "subPath": null, "volume": "v-cfg",
              "kind": "configMap", "object": "cfg", "readOnly": true },
            { "container": "app", "mountPath": "/etc/sec/password", "subPath": "password",
              "volume": "v-sec", "kind": "secret", "object": "db", "readOnly": false },
            { "container": "app", "mountPath": "/etc/proj", "subPath": null, "volume": "proj",
              "kind": "configMap", "object": "cfg", "readOnly": false },
            { "container": "app", "mountPath": "/etc/proj", "subPath": null, "volume": "proj",
              "kind": "secret", "object": "db", "readOnly": false }
        ])
    );
}

#[tokio::test]
async fn each_object_is_fetched_once_with_plain_gets() {
    let fake = full_fake();
    get_pod_environment(&conn_for(fake.port), "shop", "api-1", T)
        .await
        .expect("env");
    let seen = fake.seen();
    assert!(
        seen.iter().all(|s| s.method == "GET" && s.query().is_empty()),
        "{seen:?}"
    );
    let mut paths: Vec<String> = seen.iter().map(|s| s.path().to_owned()).collect();
    paths.sort();
    assert_eq!(
        paths,
        vec![CM_PATH.to_owned(), POD_PATH.to_owned(), SECRET_PATH.to_owned()]
    );
}

#[tokio::test]
async fn forbidden_and_missing_objects_are_row_variants_and_env_from_issues() {
    let fake = fake_api(vec![
        (POD_PATH, json_reply("200 OK", &full_pod())),
        (CM_PATH, status_reply("403 Forbidden", 403, "Forbidden", MARKER)),
        (
            SECRET_PATH,
            status_reply("404 Not Found", 404, "NotFound", MARKER),
        ),
    ]);
    let got = get_pod_environment(&conn_for(fake.port), "shop", "api-1", T)
        .await
        .expect("object errors are not fatal");
    let v = to_json(&got);
    let app = &v["containers"][2];
    let vars = app["vars"].as_array().expect("vars");
    assert_eq!(row(vars, "A")["value"], json!({ "type": "forbidden" }));
    assert_eq!(row(vars, "GONE")["value"], json!({ "type": "forbidden" }));
    assert_eq!(row(vars, "B")["value"], json!({ "type": "missing" }));
    assert!(
        vars.iter().all(|r| r["source"]["type"] != json!("envFrom")),
        "unreadable envFrom sources produce no key rows: {vars:?}"
    );
    assert_eq!(
        app["envFromIssues"],
        json!([
            { "kind": "configMap", "object": "cfg", "prefix": "CFG_", "optional": false,
              "reason": "forbidden" },
            { "kind": "secret", "object": "db", "prefix": "", "optional": false,
              "reason": "missing" }
        ])
    );
    assert_eq!(v["mounts"].as_array().expect("mounts").len(), 4);
    assert_no_leak(&v.to_string());
    assert_no_leak(&format!("{got:?}"));
}

#[tokio::test]
async fn pod_errors_are_err() {
    let fake = fake_api(vec![(
        POD_PATH,
        status_reply("404 Not Found", 404, "NotFound", MARKER),
    )]);
    let err = get_pod_environment(&conn_for(fake.port), "shop", "api-1", T)
        .await
        .expect_err("pod 404 is fatal");
    assert!(
        matches!(
            err,
            K8xError::K8s {
                code: K8sErrorCode::NotFound,
                ..
            }
        ),
        "{err:?}"
    );
    assert!(!format!("{err:?}").contains(MARKER));
}

#[tokio::test]
async fn invalid_target_is_rejected_without_requests() {
    let fake = full_fake();
    for (ns, pod) in [("Bad_NS", "api-1"), ("shop", "a/b"), ("shop", "..")] {
        let err = get_pod_environment(&conn_for(fake.port), ns, pod, T)
            .await
            .expect_err("invalid");
        assert!(matches!(err, K8xError::IpcValidation(_)), "{err:?}");
    }
    assert!(fake.seen().is_empty(), "{:?}", fake.seen());
}

#[tokio::test]
async fn invalid_ref_names_are_missing_and_never_requested() {
    let pod = json!({
        "apiVersion": "v1", "kind": "Pod",
        "metadata": { "name": "api-1", "namespace": "shop" },
        "spec": { "containers": [{
            "name": "app", "image": "x",
            "env": [
                { "name": "S", "valueFrom": { "secretKeyRef": { "name": "../x", "key": "k" } } },
                { "name": "C", "valueFrom": { "configMapKeyRef": { "name": "a/b", "key": "k" } } }
            ],
            "envFrom": [{ "secretRef": { "name": "x?y" } }]
        }] }
    });
    let fake = fake_api(vec![(POD_PATH, json_reply("200 OK", &pod))]);
    let v = to_json(
        &get_pod_environment(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("env"),
    );
    let vars = v["containers"][0]["vars"].as_array().expect("vars");
    assert_eq!(row(vars, "S")["value"], json!({ "type": "missing" }));
    assert_eq!(row(vars, "C")["value"], json!({ "type": "missing" }));
    assert_eq!(v["containers"][0]["envFromIssues"][0]["reason"], json!("missing"));
    let paths: Vec<String> = fake.seen().iter().map(|s| s.path().to_owned()).collect();
    assert_eq!(paths, vec![POD_PATH.to_owned()]);
}

#[tokio::test]
async fn at_most_sixteen_objects_are_fetched() {
    let env: Vec<Value> = (0..17)
        .map(|i| {
            json!({ "name": format!("V{i}"),
            "valueFrom": { "configMapKeyRef": { "name": format!("cm{i}"), "key": "k" } } })
        })
        .collect();
    let pod = json!({
        "apiVersion": "v1", "kind": "Pod",
        "metadata": { "name": "api-1", "namespace": "shop" },
        "spec": { "containers": [{ "name": "app", "image": "x", "env": env }] }
    });
    let mut routes = vec![(POD_PATH, json_reply("200 OK", &pod))];
    for i in 0..17 {
        let path: &'static str =
            Box::leak(format!("/api/v1/namespaces/shop/configmaps/cm{i}").into_boxed_str());
        routes.push((
            path,
            json_reply(
                "200 OK",
                &json!({ "apiVersion": "v1", "kind": "ConfigMap",
                "metadata": { "name": format!("cm{i}"), "namespace": "shop" },
                "data": { "k": "v" } }),
            ),
        ));
    }
    let fake = fake_api(routes);
    let v = to_json(
        &get_pod_environment(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("env"),
    );
    assert_eq!(v["truncated"], json!(true));
    let vars = v["containers"][0]["vars"].as_array().expect("vars");
    assert_eq!(row(vars, "V0")["value"]["value"], json!("v"));
    assert_eq!(row(vars, "V15")["value"]["value"], json!("v"));
    assert_eq!(row(vars, "V16")["value"], json!({ "type": "missing" }));
    assert_eq!(fake.seen().len(), 17, "pod + 16 objects");
}

#[tokio::test]
async fn hanging_server_times_out_with_the_shared_timeout_error() {
    let fake = fake_api(vec![(POD_PATH, Reply::Hang)]);
    let err = get_pod_environment(&conn_for(fake.port), "shop", "api-1", Duration::from_millis(300))
        .await
        .expect_err("timeout");
    assert!(
        matches!(&err, K8xError::K8s { reason, .. } if reason == "timeout"),
        "{err:?}"
    );
}
