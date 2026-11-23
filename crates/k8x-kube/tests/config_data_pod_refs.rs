//! CS-24-1 [red] — `get_pod_config_refs` (design.md "24-1": env / envFrom /
//! volume ConfigMap+Secret refs of one pod) against the loopback fake API.
//!
//! Security contracts pinned exactly: every `secretKeyRef` is `Masked`
//! (length + binary flag, never a value); no Secret value or base64 in any
//! rendering; ref names from the (untrusted) pod are validated before they
//! reach a URL path. Elsewhere behaviour is pinned through the wire shape.

mod support;

use std::time::Duration;

use k8s_openapi::ByteString;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::config_data::get_pod_config_refs;
use serde_json::{Value, json};
use support::{Reply, conn_for, fake_api, json_reply, status_reply};

const MARKER: &str = "K8X-LEAK-MARKER-cs24-pod";
const T: Duration = Duration::from_secs(5);
const POD_PATH: &str = "/api/v1/namespaces/shop/pods/api-1";
const CM_PATH: &str = "/api/v1/namespaces/shop/configmaps/cfg";
const SECRET_PATH: &str = "/api/v1/namespaces/shop/secrets/db";

fn b64(bytes: &[u8]) -> Value {
    serde_json::to_value(ByteString(bytes.to_vec())).expect("encode")
}

fn pod(spec: Value) -> Value {
    json!({ "apiVersion": "v1", "kind": "Pod",
        "metadata": { "name": "api-1", "namespace": "shop" }, "spec": spec })
}

fn cm(data: Value) -> Value {
    json!({ "apiVersion": "v1", "kind": "ConfigMap",
        "metadata": { "name": "cfg", "namespace": "shop" }, "data": data })
}

fn sec(data: Value) -> Value {
    json!({ "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
        "metadata": { "name": "db", "namespace": "shop" }, "data": data })
}

fn to_json<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).expect("serialize")
}

fn get_paths(fake: &support::Fake) -> Vec<String> {
    fake.seen().iter().map(|s| s.path().to_owned()).collect()
}

fn full_pod() -> Value {
    pod(json!({
        "containers": [{
            "name": "app", "image": "x",
            "env": [
                { "name": "A", "valueFrom": { "configMapKeyRef": { "name": "cfg", "key": "k1" } } },
                { "name": "B", "valueFrom": { "secretKeyRef": { "name": "db", "key": "password" } } },
                { "name": "C", "valueFrom": { "configMapKeyRef": { "name": "cfg", "key": "k2" } } },
                { "name": "PLAIN", "value": "not a ref" }
            ],
            "envFrom": [
                { "configMapRef": { "name": "cfg" }, "prefix": "P_" },
                { "secretRef": { "name": "db", "optional": true } }
            ]
        }],
        "volumes": [
            { "name": "v1", "configMap": { "name": "cfg", "optional": true } },
            { "name": "v2", "secret": { "secretName": "db" } },
            { "name": "scratch", "emptyDir": {} }
        ]
    }))
}

fn full_fake() -> support::Fake {
    fake_api(vec![
        (POD_PATH, json_reply("200 OK", &full_pod())),
        (
            CM_PATH,
            json_reply("200 OK", &cm(json!({ "k1": "v1", "k2": "x".repeat(70 * 1024) }))),
        ),
        (
            SECRET_PATH,
            json_reply(
                "200 OK",
                &sec(json!({ "password": b64(MARKER.as_bytes()), "blob": b64(&[0xff, 0xfe]) })),
            ),
        ),
    ])
}

#[tokio::test]
async fn refs_resolve_configmap_values_and_mask_every_secret_ref() {
    let fake = full_fake();
    let got = get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
        .await
        .expect("refs");
    let v = to_json(&got);
    assert_eq!(v["truncated"], json!(false));

    let env = v["env"].as_array().expect("env");
    assert_eq!(env.len(), 3, "only ref-backed env vars, plain `value` skipped");
    assert_eq!(env[0]["container"], json!("app"));
    assert_eq!(env[0]["name"], json!("A"));
    assert_eq!(env[0]["kind"], json!("configMap"));
    assert_eq!(env[0]["object"], json!("cfg"));
    assert_eq!(env[0]["key"], json!("k1"));
    assert_eq!(
        env[0]["value"],
        json!({ "type": "value", "value": "v1", "truncated": false })
    );

    // secretKeyRef: Masked, length only (the SECURITY CONTRACT).
    assert_eq!(env[1]["kind"], json!("secret"));
    assert_eq!(
        env[1]["value"],
        json!({ "type": "masked", "byteLen": MARKER.len(), "binary": false })
    );

    // configMapKeyRef over the 64 KiB cap: truncated flag on the row.
    assert_eq!(env[2]["value"]["type"], json!("value"));
    assert_eq!(env[2]["value"]["truncated"], json!(true));
    assert!(env[2]["value"]["value"].as_str().expect("s").chars().count() <= 64 * 1024);

    // No Secret value or base64 in ANY rendering.
    let b64_marker = b64(MARKER.as_bytes()).as_str().expect("str").to_owned();
    for rendering in [v.to_string(), format!("{got:?}")] {
        assert!(!rendering.contains(MARKER), "{rendering}");
        assert!(!rendering.contains(&b64_marker), "{rendering}");
    }
}

#[tokio::test]
async fn env_from_and_volumes_list_keys_only() {
    let fake = full_fake();
    let v = to_json(
        &get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("refs"),
    );
    let ef = v["envFrom"].as_array().expect("envFrom");
    assert_eq!(ef.len(), 2);
    assert_eq!(
        ef[0],
        json!({ "container": "app", "kind": "configMap", "object": "cfg", "prefix": "P_",
                "optional": false,
                "keys": { "type": "keys", "keys": ["k1", "k2"], "truncated": false } })
    );
    assert_eq!(
        ef[1],
        json!({ "container": "app", "kind": "secret", "object": "db", "prefix": "",
                "optional": true,
                "keys": { "type": "keys", "keys": ["blob", "password"], "truncated": false } })
    );
    let vols = v["volumes"].as_array().expect("volumes");
    assert_eq!(vols.len(), 2, "emptyDir is not a config volume");
    assert_eq!(
        vols[0],
        json!({ "volume": "v1", "kind": "configMap", "object": "cfg", "optional": true,
                "keys": { "type": "keys", "keys": ["k1", "k2"], "truncated": false } })
    );
    assert_eq!(vols[1]["kind"], json!("secret"));
    assert_eq!(vols[1]["object"], json!("db"));
    assert_eq!(vols[1]["optional"], json!(false));
    assert_eq!(vols[1]["keys"]["keys"], json!(["blob", "password"]));
    assert!(!v.to_string().contains(MARKER));
}

#[tokio::test]
async fn each_distinct_object_is_fetched_once_with_plain_gets_in_the_pod_namespace() {
    let fake = full_fake();
    get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
        .await
        .expect("refs");
    let seen = fake.seen();
    assert!(
        seen.iter().all(|s| s.method == "GET" && s.query().is_empty()),
        "{seen:?}"
    );
    let mut paths = get_paths(&fake);
    paths.sort();
    assert_eq!(
        paths,
        vec![CM_PATH.to_owned(), POD_PATH.to_owned(), SECRET_PATH.to_owned()],
        "one GET for the pod, one per distinct object (cfg x5 refs, db x4 refs)"
    );
}

#[tokio::test]
async fn forbidden_and_missing_objects_are_row_variants_not_errors() {
    for (status, code, reason, variant) in [
        ("403 Forbidden", 403, "Forbidden", "forbidden"),
        ("404 Not Found", 404, "NotFound", "notFound"),
    ] {
        let fake = fake_api(vec![
            (POD_PATH, json_reply("200 OK", &full_pod())),
            (CM_PATH, status_reply(status, code, reason, MARKER)),
            (
                SECRET_PATH,
                json_reply("200 OK", &sec(json!({ "password": b64(b"p") }))),
            ),
        ]);
        let got = get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("one bad ref never fails the panel");
        let v = to_json(&got);
        let env = v["env"].as_array().expect("env");
        assert_eq!(env[0]["value"], json!({ "type": variant }), "{variant}");
        assert_eq!(env[2]["value"], json!({ "type": variant }), "{variant}");
        // The healthy Secret rows still resolve (masked).
        assert_eq!(env[1]["value"]["type"], json!("masked"));
        assert_eq!(v["envFrom"][0]["keys"], json!({ "type": variant }));
        assert_eq!(v["volumes"][0]["keys"], json!({ "type": variant }));
        // The server message is never echoed.
        assert!(!v.to_string().contains(MARKER) && !format!("{got:?}").contains(MARKER));
    }
}

#[tokio::test]
async fn a_missing_key_in_an_existing_configmap_is_not_found() {
    let fake = fake_api(vec![
        (POD_PATH, json_reply("200 OK", &full_pod())),
        (CM_PATH, json_reply("200 OK", &cm(json!({ "k2": "only" })))),
        (
            SECRET_PATH,
            json_reply("200 OK", &sec(json!({ "password": b64(b"p") }))),
        ),
    ]);
    let v = to_json(
        &get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("refs"),
    );
    assert_eq!(
        v["env"][0]["value"],
        json!({ "type": "notFound" }),
        "k1 is absent"
    );
    assert_eq!(v["env"][2]["value"]["type"], json!("value"), "k2 is present");
    // A missing Secret key is likewise a masked-row `notFound`, never a value.
    let fake = fake_api(vec![
        (POD_PATH, json_reply("200 OK", &full_pod())),
        (
            CM_PATH,
            json_reply("200 OK", &cm(json!({ "k1": "a", "k2": "b" }))),
        ),
        (
            SECRET_PATH,
            json_reply("200 OK", &sec(json!({ "other": b64(b"p") }))),
        ),
    ]);
    let v = to_json(
        &get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("refs"),
    );
    assert_eq!(v["env"][1]["value"], json!({ "type": "notFound" }));
}

#[tokio::test]
async fn at_most_16_distinct_objects_are_fetched_then_truncated() {
    let mut env_from = Vec::new();
    let mut routes: Vec<(&'static str, Reply)> = vec![];
    for i in 0..20 {
        env_from.push(json!({ "configMapRef": { "name": format!("cm-{i:02}") } }));
        let path: &'static str =
            Box::leak(format!("/api/v1/namespaces/shop/configmaps/cm-{i:02}").into_boxed_str());
        routes.push((path, json_reply("200 OK", &cm(json!({ "k": "v" })))));
    }
    let doc = pod(json!({ "containers": [{ "name": "app", "image": "x", "envFrom": env_from }] }));
    routes.push((POD_PATH, json_reply("200 OK", &doc)));
    let fake = fake_api(routes);
    let v = to_json(
        &get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("refs"),
    );
    assert_eq!(v["truncated"], json!(true));
    let gets = get_paths(&fake);
    assert_eq!(gets.len(), 1 + 16, "pod + at most 16 distinct objects: {gets:?}");
    // Rows past the cap are not fabricated as resolved key lists.
    let resolved = v["envFrom"]
        .as_array()
        .expect("envFrom")
        .iter()
        .filter(|r| r["keys"]["type"] == "keys")
        .count();
    assert_eq!(resolved, 16);
}

#[tokio::test]
async fn ref_names_from_the_pod_are_validated_before_they_reach_a_path() {
    let doc = pod(json!({ "containers": [{
        "name": "app", "image": "x",
        "env": [
            { "name": "BAD", "valueFrom": { "configMapKeyRef": { "name": "a/../b", "key": "k" } } },
            { "name": "BAD2", "valueFrom": { "secretKeyRef": { "name": "db?x=1", "key": "k" } } },
            { "name": "OK", "valueFrom": { "configMapKeyRef": { "name": "cfg", "key": "k1" } } }
        ]
    }] }));
    let fake = fake_api(vec![
        (POD_PATH, json_reply("200 OK", &doc)),
        (CM_PATH, json_reply("200 OK", &cm(json!({ "k1": "v1" })))),
    ]);
    let v = to_json(
        &get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("hostile ref names are data, not a failure"),
    );
    let mut paths = get_paths(&fake);
    paths.sort();
    assert_eq!(
        paths,
        vec![CM_PATH.to_owned(), POD_PATH.to_owned()],
        "no request for the bad names"
    );
    assert_eq!(v["env"][0]["value"], json!({ "type": "notFound" }));
    assert_eq!(v["env"][1]["value"], json!({ "type": "notFound" }));
    assert_eq!(v["env"][2]["value"]["type"], json!("value"));
}

#[tokio::test]
async fn env_caps_are_128_env_64_env_from_64_volumes() {
    let env: Vec<Value> = (0..200)
        .map(|i| json!({ "name": format!("E{i}"), "valueFrom": { "configMapKeyRef": { "name": "cfg", "key": "k1" } } }))
        .collect();
    let env_from: Vec<Value> = (0..100)
        .map(|_| json!({ "configMapRef": { "name": "cfg" } }))
        .collect();
    let volumes: Vec<Value> = (0..100)
        .map(|i| json!({ "name": format!("v{i}"), "configMap": { "name": "cfg" } }))
        .collect();
    let doc = pod(json!({
        "containers": [{ "name": "app", "image": "x", "env": env, "envFrom": env_from }],
        "volumes": volumes
    }));
    let fake = fake_api(vec![
        (POD_PATH, json_reply("200 OK", &doc)),
        (CM_PATH, json_reply("200 OK", &cm(json!({ "k1": "v1" })))),
    ]);
    let v = to_json(
        &get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("refs"),
    );
    assert_eq!(v["env"].as_array().expect("env").len(), 128);
    assert_eq!(v["envFrom"].as_array().expect("envFrom").len(), 64);
    assert_eq!(v["volumes"].as_array().expect("volumes").len(), 64);
    assert_eq!(v["truncated"], json!(true));
}

#[tokio::test]
async fn pod_403_and_404_are_errors_with_static_text() {
    for (status, code, reason, want) in [
        ("403 Forbidden", 403, "Forbidden", K8sErrorCode::Forbidden),
        ("404 Not Found", 404, "NotFound", K8sErrorCode::NotFound),
    ] {
        let fake = fake_api(vec![(POD_PATH, status_reply(status, code, reason, MARKER))]);
        let err = get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect_err("the pod itself is unreadable");
        match &err {
            K8xError::K8s { code: c, .. } => assert_eq!(c.as_u16(), want.as_u16()),
            other => panic!("expected K8s, got {other:?}"),
        }
        assert!(!format!("{err:?}").contains(MARKER));
        assert!(!err.to_string().contains(MARKER));
    }
}

#[tokio::test]
async fn invalid_namespace_or_pod_send_no_request() {
    let fake = fake_api(vec![(POD_PATH, json_reply("200 OK", &full_pod()))]);
    let conn = conn_for(fake.port);
    for (ns, pod_name) in [
        ("Shop", "api-1"),
        ("shop", ""),
        ("shop", "a/../b"),
        ("shop", "p?x=1"),
    ] {
        let err = get_pod_config_refs(&conn, ns, pod_name, T)
            .await
            .expect_err("invalid");
        assert!(matches!(err, K8xError::IpcValidation(_)), "{err:?}");
    }
    assert!(fake.seen().is_empty(), "validation must send zero requests");
}

#[tokio::test]
async fn total_budget_bounds_a_hanging_object_get() {
    let fake = fake_api(vec![
        (POD_PATH, json_reply("200 OK", &full_pod())),
        (CM_PATH, Reply::Hang),
        (SECRET_PATH, Reply::Hang),
    ]);
    let started = std::time::Instant::now();
    let res = get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", Duration::from_millis(400)).await;
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "must not outlive its budget"
    );
    // Either a static timeout error or rows degraded to a non-value variant;
    // never a hang and never a value.
    if let Ok(refs) = res {
        assert!(!to_json(&refs).to_string().contains(MARKER));
    }
}

// Security review 24-1 MEDIUM-1 (additive): untrusted ref object names/keys
// that fail validation still render as rows, but neutralized and capped.
#[tokio::test]
async fn hostile_ref_names_and_keys_are_neutralized_and_capped_in_rows() {
    let hostile = format!("evil\u{1b}[31m\u{202e}{}", "x".repeat(5000));
    let doc = pod(json!({
        "containers": [{
            "name": "app", "image": "x",
            "env": [{ "name": "BAD", "valueFrom": { "secretKeyRef": { "name": hostile, "key": hostile } } }],
            "envFrom": [{ "configMapRef": { "name": hostile } }]
        }],
        "volumes": [{ "name": "v", "secret": { "secretName": hostile } }]
    }));
    let fake = fake_api(vec![(POD_PATH, json_reply("200 OK", &doc))]);
    let v = to_json(
        &get_pod_config_refs(&conn_for(fake.port), "shop", "api-1", T)
            .await
            .expect("hostile ref names are data, not a failure"),
    );
    assert_eq!(get_paths(&fake), vec![POD_PATH.to_owned()]);
    assert_eq!(v["env"][0]["value"], json!({ "type": "notFound" }));
    for s in [
        &v["env"][0]["object"],
        &v["env"][0]["key"],
        &v["envFrom"][0]["object"],
        &v["volumes"][0]["object"],
    ] {
        let s = s.as_str().expect("string field");
        assert!(s.chars().count() <= 253, "capped: {}", s.chars().count());
        assert!(!s.contains('\u{1b}') && !s.contains('\u{202e}'), "neutralized");
    }
}
