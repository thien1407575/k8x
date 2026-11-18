//! CS-24-1 [red] — `get_configmap_data` / `get_secret_keys` against the
//! loopback fake API server (openspec/changes/cs-24-config-secret-data/
//! {design.md "24-1", tasks.md "24-1 kickoff"}). No cluster needed.
//!
//! Security contracts pinned exactly: no Secret value ever leaves
//! `get_secret_keys` (marker absent from the serialized DTO, `Debug` and every
//! error); k8s 403/404 map to `K8xError::K8s{Forbidden|NotFound}` with static
//! text (the server message is never echoed). Everything else pins behaviour
//! through the wire (`serde_json`) shape, not internal structure.

mod support;

use std::time::Duration;

use k8s_openapi::ByteString;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::config_data::{get_configmap_data, get_secret_keys};
use serde_json::{Value, json};
use support::{Reply, conn_for, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "K8X-LEAK-MARKER-cs24-1";
const T: Duration = Duration::from_secs(5);
const CM_PATH: &str = "/api/v1/namespaces/shop/configmaps/app-config";
const SECRET_PATH: &str = "/api/v1/namespaces/shop/secrets/db";

fn b64(bytes: &[u8]) -> Value {
    serde_json::to_value(ByteString(bytes.to_vec())).expect("encode")
}

fn configmap(data: Value, binary: Value) -> Value {
    json!({
        "apiVersion": "v1", "kind": "ConfigMap",
        "metadata": { "name": "app-config", "namespace": "shop" },
        "data": data, "binaryData": binary
    })
}

fn secret(data: Value, ty: &str) -> Value {
    json!({
        "apiVersion": "v1", "kind": "Secret", "type": ty,
        "metadata": { "name": "db", "namespace": "shop" },
        "data": data
    })
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8xError::K8s, got {other:?}"),
    }
}

fn to_json<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).expect("serialize")
}

// ---- ConfigMap ------------------------------------------------------------

#[tokio::test]
async fn configmap_values_binary_entries_and_plain_get() {
    let doc = configmap(
        json!({ "b.txt": "second", "a.txt": "first", "password": "hunter2" }),
        json!({ "logo.png": b64(&[0x89, 0x50, 0x4e, 0x47, 0, 1, 2]) }),
    );
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &doc))]);
    let got = get_configmap_data(&conn_for(fake.port), "shop", "app-config", T)
        .await
        .expect("get");
    let v = to_json(&got);
    // Sorted by key ascending; wire is camelCase.
    assert_eq!(
        v["entries"],
        json!([
            { "key": "a.txt", "value": "first", "truncated": false },
            { "key": "b.txt", "value": "second", "truncated": false },
            // OQ-24-2: a ConfigMap is not a Secret — no key-name redaction.
            { "key": "password", "value": "hunter2", "truncated": false },
        ])
    );
    // binaryData: key + decoded byte size ONLY, never in `entries`, no bytes.
    assert_eq!(v["binary"], json!([{ "key": "logo.png", "byteLen": 7 }]));
    assert_eq!(v["truncated"], json!(false));
    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "exactly one GET");
    assert_eq!(seen[0].method, "GET");
    assert_eq!(seen[0].path(), CM_PATH);
    assert_eq!(seen[0].query(), "");
}

#[tokio::test]
async fn configmap_without_data_is_empty_not_an_error() {
    let doc = json!({ "apiVersion": "v1", "kind": "ConfigMap",
        "metadata": { "name": "app-config", "namespace": "shop" } });
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &doc))]);
    let v = to_json(
        &get_configmap_data(&conn_for(fake.port), "shop", "app-config", T)
            .await
            .expect("get"),
    );
    assert_eq!(v, json!({ "entries": [], "binary": [], "truncated": false }));
}

#[tokio::test]
async fn configmap_values_are_sanitized_for_display() {
    // ESC, NUL, bidi override, zero-width space, tag char, C1: all neutralized.
    let hostile = "a\u{1b}[31mb\u{0}c\u{202e}d\u{200b}e\u{e0041}f\u{85}g";
    let doc = configmap(json!({ "k": hostile }), json!({}));
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &doc))]);
    let v = to_json(
        &get_configmap_data(&conn_for(fake.port), "shop", "app-config", T)
            .await
            .expect("get"),
    );
    let entries = v["entries"].as_array().expect("entries");
    assert_eq!(entries.len(), 1);
    let s = entries[0]["value"].as_str().expect("string");
    // Line breaks / tabs may be kept or flattened (OQ-24-12); every other
    // control, bidi, zero-width or tag char must be gone.
    assert!(
        !s.chars().any(|c| (c.is_control() && c != '\n' && c != '\t')
            || matches!(
                c,
                '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{200b}'..='\u{200f}' | '\u{e0000}'..='\u{e007f}'
            )),
        "raw control/bidi char survived: {s:?}"
    );
    assert!(s.starts_with("a\u{fffd}[31mb"), "ESC maps to U+FFFD: {s:?}");
    assert!(s.contains("c\u{fffd}d"), "bidi override maps to U+FFFD: {s:?}");
}

#[tokio::test]
async fn configmap_value_cap_is_64_kib_with_a_per_value_flag() {
    let at_cap = "x".repeat(64 * 1024);
    let over = "y".repeat(64 * 1024 + 1);
    let huge = "z".repeat(900 * 1024); // near the 1 MiB k8s object limit
    let doc = configmap(
        json!({ "at": at_cap, "over": over, "huge": huge, "small": "s" }),
        json!({}),
    );
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &doc))]);
    let v = to_json(
        &get_configmap_data(&conn_for(fake.port), "shop", "app-config", T)
            .await
            .expect("get"),
    );
    let by_key = |k: &str| {
        v["entries"]
            .as_array()
            .expect("entries")
            .iter()
            .find(|e| e["key"] == k)
            .unwrap_or_else(|| panic!("entry {k}"))
            .clone()
    };
    let at = by_key("at");
    assert_eq!(at["truncated"], json!(false), "exactly 64 KiB is not cut");
    assert_eq!(at["value"].as_str().expect("s").len(), 64 * 1024);
    for k in ["over", "huge"] {
        let e = by_key(k);
        assert_eq!(e["truncated"], json!(true), "{k}");
        let len = e["value"].as_str().expect("s").chars().count();
        assert!(len <= 64 * 1024, "{k}: {len} chars must stay within the cap");
        assert!(len > 60 * 1024, "{k}: a cut value keeps its prefix, got {len}");
    }
    assert_eq!(by_key("small")["truncated"], json!(false));
    // Per-value flag only: the object-level flag is for the entry cap.
    assert_eq!(v["truncated"], json!(false));
}

#[tokio::test]
async fn configmap_entry_cap_is_256_with_the_object_flag() {
    let mut data = serde_json::Map::new();
    for i in 0..300 {
        data.insert(format!("k{i:03}"), json!("v"));
    }
    let doc = configmap(Value::Object(data), json!({}));
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &doc))]);
    let v = to_json(
        &get_configmap_data(&conn_for(fake.port), "shop", "app-config", T)
            .await
            .expect("get"),
    );
    let entries = v["entries"].as_array().expect("entries");
    assert_eq!(entries.len(), 256);
    assert_eq!(entries[0]["key"], json!("k000"));
    assert_eq!(entries[255]["key"], json!("k255"));
    assert_eq!(v["truncated"], json!(true));
}

#[tokio::test]
async fn configmap_body_over_4_mib_is_refused_statically() {
    let mut body = format!("{{\"data\":{{\"k\":\"{MARKER}");
    body.push_str(&"A".repeat(4 * 1024 * 1024 + 16));
    body.push_str("\"}}");
    let fake = fake_api(vec![(CM_PATH, raw_reply("200 OK", body.into_bytes()))]);
    let err = get_configmap_data(&conn_for(fake.port), "shop", "app-config", T)
        .await
        .expect_err("over the 4 MiB cap");
    let (_, reason, hint) = k8s_parts(&err);
    assert_eq!(reason, "response too large");
    assert!(hint.contains("4 MiB"), "{hint}");
    assert!(!format!("{err:?}").contains(MARKER));
}

#[tokio::test]
async fn configmap_403_and_404_map_statically_without_the_server_message() {
    for (status, code, reason, want) in [
        ("403 Forbidden", 403, "Forbidden", K8sErrorCode::Forbidden),
        ("404 Not Found", 404, "NotFound", K8sErrorCode::NotFound),
    ] {
        let fake = fake_api(vec![(CM_PATH, status_reply(status, code, reason, MARKER))]);
        let err = get_configmap_data(&conn_for(fake.port), "shop", "app-config", T)
            .await
            .expect_err("api error");
        let (got, r, hint) = k8s_parts(&err);
        assert_eq!(got, want);
        assert!(!r.contains(MARKER) && !hint.contains(MARKER), "{r} {hint}");
        assert!(!format!("{err:?}").contains(MARKER));
        assert!(!err.to_string().contains(MARKER));
    }
}

#[tokio::test]
async fn configmap_invalid_names_send_no_request_and_do_not_echo() {
    let fake = fake_api(vec![(
        CM_PATH,
        json_reply("200 OK", &configmap(json!({}), json!({}))),
    )]);
    let conn = conn_for(fake.port);
    for (ns, name) in [
        ("Shop", "app-config"),
        ("", "app-config"),
        ("shop", ""),
        ("shop", "a/../b"),
        ("shop", "a?x=1"),
        ("shop", ".."),
        ("shop", "K8X-LEAK-MARKER-cs24-1\n"),
    ] {
        let err = get_configmap_data(&conn, ns, name, T).await.expect_err("invalid");
        assert!(matches!(err, K8xError::IpcValidation(_)), "{err:?}");
        assert!(!format!("{err:?}").contains(MARKER));
    }
    assert!(fake.seen().is_empty(), "validation must send zero requests");
}

#[tokio::test]
async fn configmap_hanging_server_times_out() {
    let fake = fake_api(vec![(CM_PATH, Reply::Hang)]);
    let err = get_configmap_data(
        &conn_for(fake.port),
        "shop",
        "app-config",
        Duration::from_millis(300),
    )
    .await
    .expect_err("timeout");
    assert!(matches!(err, K8xError::K8s { .. }), "{err:?}");
}

// ---- Secret keys (NEVER values) --------------------------------------------

#[tokio::test]
async fn secret_keys_report_names_and_decoded_sizes_only() {
    let doc = secret(
        json!({
            "password": b64(MARKER.as_bytes()),
            "blob": b64(&[0xff, 0xfe, 0x00, 0x80]),
            "empty": "",
            "big": b64(&vec![b'q'; 70 * 1024]),
        }),
        "kubernetes.io/basic-auth",
    );
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &doc))]);
    let got = get_secret_keys(&conn_for(fake.port), "shop", "db", T)
        .await
        .expect("get");
    let v = to_json(&got);
    assert_eq!(v["secretType"], json!("kubernetes.io/basic-auth"));
    assert_eq!(v["truncated"], json!(false));
    assert_eq!(
        v["keys"],
        json!([
            { "key": "big", "byteLen": 70 * 1024, "binary": false },
            { "key": "blob", "byteLen": 4, "binary": true },
            { "key": "empty", "byteLen": 0, "binary": false },
            { "key": "password", "byteLen": MARKER.len(), "binary": false },
        ])
    );
    // SECURITY CONTRACT: no value (decoded or base64) in ANY rendering.
    let b64_marker = b64(MARKER.as_bytes()).as_str().expect("str").to_owned();
    for rendering in [v.to_string(), format!("{got:?}")] {
        assert!(!rendering.contains(MARKER), "{rendering}");
        assert!(!rendering.contains(&b64_marker), "{rendering}");
    }
    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "exactly one GET");
    assert_eq!(seen[0].method, "GET");
    assert_eq!(seen[0].path(), SECRET_PATH);
    assert_eq!(seen[0].query(), "");
}

#[tokio::test]
async fn secret_string_data_and_missing_data_never_surface_values() {
    // `stringData` is write-only on the API, but a hostile/buggy server could
    // send it: it must never be read into the DTO.
    let mut doc = secret(json!({ "k": b64(b"1") }), "Opaque");
    doc["stringData"] = json!({ "leak": MARKER });
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &doc))]);
    let got = get_secret_keys(&conn_for(fake.port), "shop", "db", T)
        .await
        .expect("get");
    let v = to_json(&got);
    assert_eq!(v["keys"], json!([{ "key": "k", "byteLen": 1, "binary": false }]));
    assert!(!v.to_string().contains(MARKER) && !format!("{got:?}").contains(MARKER));

    let mut doc = secret(json!({}), "Opaque");
    doc.as_object_mut().expect("object").remove("data");
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &doc))]);
    let v = to_json(
        &get_secret_keys(&conn_for(fake.port), "shop", "db", T)
            .await
            .expect("get"),
    );
    assert_eq!(
        v,
        json!({ "keys": [], "secretType": "Opaque", "truncated": false })
    );
}

#[tokio::test]
async fn secret_key_cap_is_256_with_the_flag() {
    let mut data = serde_json::Map::new();
    for i in 0..300 {
        data.insert(format!("k{i:03}"), b64(MARKER.as_bytes()));
    }
    let fake = fake_api(vec![(
        SECRET_PATH,
        json_reply("200 OK", &secret(Value::Object(data), "Opaque")),
    )]);
    let v = to_json(
        &get_secret_keys(&conn_for(fake.port), "shop", "db", T)
            .await
            .expect("get"),
    );
    assert_eq!(v["keys"].as_array().expect("keys").len(), 256);
    assert_eq!(v["truncated"], json!(true));
    assert!(!v.to_string().contains(MARKER));
}

#[tokio::test]
async fn secret_body_over_4_mib_is_refused_statically() {
    let mut body = format!("{{\"data\":{{\"k\":\"{MARKER}");
    body.push_str(&"A".repeat(4 * 1024 * 1024 + 16));
    body.push_str("\"}}");
    let fake = fake_api(vec![(SECRET_PATH, raw_reply("200 OK", body.into_bytes()))]);
    let err = get_secret_keys(&conn_for(fake.port), "shop", "db", T)
        .await
        .expect_err("over the 4 MiB cap");
    let (_, reason, _) = k8s_parts(&err);
    assert_eq!(reason, "response too large");
    assert!(!format!("{err:?}").contains(MARKER));
}

#[tokio::test]
async fn secret_unreadable_body_or_bad_base64_is_static_and_never_echoed() {
    let fake = fake_api(vec![(
        SECRET_PATH,
        raw_reply(
            "200 OK",
            format!("{{\"data\": {{\"password\": \"{MARKER}").into_bytes(),
        ),
    )]);
    let err = get_secret_keys(&conn_for(fake.port), "shop", "db", T)
        .await
        .expect_err("garbage");
    assert!(!format!("{err:?}").contains(MARKER));
    assert!(!err.to_string().contains(MARKER));

    let doc = secret(json!({ "password": format!("!!{MARKER}!!") }), "Opaque");
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &doc))]);
    let err = get_secret_keys(&conn_for(fake.port), "shop", "db", T)
        .await
        .expect_err("bad base64");
    assert!(!format!("{err:?}").contains(MARKER));
    assert!(!err.to_string().contains(MARKER));
}

#[tokio::test]
async fn secret_403_and_404_map_statically_without_the_server_message() {
    for (status, code, reason, want) in [
        ("403 Forbidden", 403, "Forbidden", K8sErrorCode::Forbidden),
        ("404 Not Found", 404, "NotFound", K8sErrorCode::NotFound),
    ] {
        let fake = fake_api(vec![(SECRET_PATH, status_reply(status, code, reason, MARKER))]);
        let err = get_secret_keys(&conn_for(fake.port), "shop", "db", T)
            .await
            .expect_err("api error");
        let (got, r, hint) = k8s_parts(&err);
        assert_eq!(got, want);
        assert!(!r.contains(MARKER) && !hint.contains(MARKER), "{r} {hint}");
        assert!(!format!("{err:?}").contains(MARKER));
        assert!(!err.to_string().contains(MARKER));
    }
}

#[tokio::test]
async fn secret_invalid_names_send_no_request_and_do_not_echo() {
    let fake = fake_api(vec![(
        SECRET_PATH,
        json_reply("200 OK", &secret(json!({}), "Opaque")),
    )]);
    let conn = conn_for(fake.port);
    for (ns, name) in [
        ("Shop", "db"),
        ("shop", ""),
        ("shop", "db/../x"),
        ("shop", "db%2f"),
        ("shop", "K8X-LEAK-MARKER-cs24-1\n"),
    ] {
        let err = get_secret_keys(&conn, ns, name, T).await.expect_err("invalid");
        assert!(matches!(err, K8xError::IpcValidation(_)), "{err:?}");
        assert!(!format!("{err:?}").contains(MARKER));
    }
    assert!(fake.seen().is_empty(), "validation must send zero requests");
}
