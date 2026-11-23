//! CS-24-0 — `read_secret_key` against the loopback fake API server
//! (rulings R-24-0-a/b, openspec/changes/cs-24-config-secret-data/tasks.md).
//! No cluster needed except `e2e_kind_secret_reveal_*` (`K8X_E2E=1`, `just it`).

mod support;

use std::time::Duration;

use k8s_openapi::ByteString;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::secret_reveal::{SECRET_REVEAL_RESPONSE_MAX_BYTES, read_secret_key};
use serde_json::{Value, json};
use support::{Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "K8X-LEAK-MARKER-cs24-kube";
const T: Duration = Duration::from_secs(5);
const SECRET_PATH: &str = "/api/v1/namespaces/shop/secrets/db";

fn b64(bytes: &[u8]) -> Value {
    serde_json::to_value(ByteString(bytes.to_vec())).expect("encode")
}

fn secret_with(data: Value) -> Value {
    json!({
        "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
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

#[tokio::test]
async fn text_value_is_decoded_and_debug_redacts_it() {
    let doc = secret_with(json!({ "password": b64(MARKER.as_bytes()), "other": b64(b"unrelated") }));
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &doc))]);
    let got = read_secret_key(&conn_for(fake.port), "shop", "db", "password", T)
        .await
        .expect("read")
        .expect("present");
    assert_eq!(got.len(), MARKER.len());
    let dbg = format!("{got:?}");
    assert!(!dbg.contains(MARKER), "{dbg}");
    assert_eq!(got.into_bytes(), MARKER.as_bytes());
    let seen = fake.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].method, "GET");
    assert_eq!(seen[0].path(), SECRET_PATH);
    assert_eq!(seen[0].query(), "", "plain GET, no params");
}

#[tokio::test]
async fn binary_value_is_returned_as_bytes() {
    let raw = [0xff_u8, 0xfe, 0x00, 0x80];
    let fake = fake_api(vec![(
        SECRET_PATH,
        json_reply("200 OK", &secret_with(json!({ "bin": b64(&raw) }))),
    )]);
    let got = read_secret_key(&conn_for(fake.port), "shop", "db", "bin", T)
        .await
        .expect("read")
        .expect("present");
    assert_eq!(got.into_bytes(), raw);
}

#[tokio::test]
async fn value_over_the_text_cap_is_still_read_whole_for_classification() {
    let big = vec![b'x'; 70 * 1024];
    let fake = fake_api(vec![(
        SECRET_PATH,
        json_reply("200 OK", &secret_with(json!({ "big": b64(&big) }))),
    )]);
    let got = read_secret_key(&conn_for(fake.port), "shop", "db", "big", T)
        .await
        .expect("read")
        .expect("present");
    assert_eq!(got.len(), 70 * 1024);
}

#[tokio::test]
async fn missing_key_and_missing_data_are_none() {
    let fake = fake_api(vec![(
        SECRET_PATH,
        json_reply("200 OK", &secret_with(json!({ "a": b64(b"1") }))),
    )]);
    let got = read_secret_key(&conn_for(fake.port), "shop", "db", "b", T)
        .await
        .expect("read");
    assert!(got.is_none());

    let mut doc = secret_with(json!({}));
    doc.as_object_mut().expect("object").remove("data");
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &doc))]);
    let got = read_secret_key(&conn_for(fake.port), "shop", "db", "a", T)
        .await
        .expect("read");
    assert!(got.is_none());
}

#[tokio::test]
async fn forbidden_and_not_found_map_statically_without_the_server_message() {
    for (status, code, reason, want) in [
        ("403 Forbidden", 403, "Forbidden", K8sErrorCode::Forbidden),
        ("404 Not Found", 404, "NotFound", K8sErrorCode::NotFound),
    ] {
        let fake = fake_api(vec![(SECRET_PATH, status_reply(status, code, reason, MARKER))]);
        let err = read_secret_key(&conn_for(fake.port), "shop", "db", "password", T)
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
async fn unreadable_body_is_static_and_never_echoed() {
    let fake = fake_api(vec![(
        SECRET_PATH,
        raw_reply(
            "200 OK",
            format!("{{\"data\": {{\"password\": \"{MARKER}").into_bytes(),
        ),
    )]);
    let err = read_secret_key(&conn_for(fake.port), "shop", "db", "password", T)
        .await
        .expect_err("garbage");
    assert_eq!(k8s_parts(&err).1, "invalid response");
    assert!(!format!("{err:?}").contains(MARKER));

    // Valid JSON, but the value is not base64 ⇒ invalid response, no echo.
    let doc = secret_with(json!({ "password": format!("!!{MARKER}!!") }));
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &doc))]);
    let err = read_secret_key(&conn_for(fake.port), "shop", "db", "password", T)
        .await
        .expect_err("bad base64");
    assert_eq!(k8s_parts(&err).1, "invalid response");
    assert!(!format!("{err:?}").contains(MARKER));
}

#[tokio::test]
async fn body_cap_is_two_mib() {
    assert_eq!(SECRET_REVEAL_RESPONSE_MAX_BYTES, 2 * 1024 * 1024);
    // ~1 MiB of data (the Kubernetes Secret limit) fits under the cap.
    let one_mib = vec![b'a'; 1024 * 1024 - 4096];
    let fake = fake_api(vec![(
        SECRET_PATH,
        json_reply("200 OK", &secret_with(json!({ "k": b64(&one_mib) }))),
    )]);
    let got = read_secret_key(&conn_for(fake.port), "shop", "db", "k", T)
        .await
        .expect("read")
        .expect("present");
    assert_eq!(got.len(), one_mib.len());

    // Over the cap ⇒ static "response too large", nothing echoed.
    let mut body = format!("{{\"data\":{{\"k\":\"{MARKER}");
    body.push_str(&"A".repeat(SECRET_REVEAL_RESPONSE_MAX_BYTES + 16));
    body.push_str("\"}}");
    let fake = fake_api(vec![(SECRET_PATH, raw_reply("200 OK", body.into_bytes()))]);
    let err = read_secret_key(&conn_for(fake.port), "shop", "db", "k", T)
        .await
        .expect_err("too large");
    let (_, reason, hint) = k8s_parts(&err);
    assert_eq!(reason, "response too large");
    assert!(hint.contains("2 MiB"), "{hint}");
    assert!(!format!("{err:?}").contains(MARKER));
}

#[tokio::test]
async fn invalid_names_or_key_send_no_request_and_do_not_echo() {
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &secret_with(json!({}))))]);
    let conn = conn_for(fake.port);
    for (ns, name, key) in [
        ("Shop", "db", "password"),
        ("shop", "db/../x", "password"),
        ("shop", "db", ""),
        ("shop", "db", ".."),
        ("shop", "db", "a/b"),
        ("shop", "db", "K8X-LEAK-MARKER-cs24-kube\n"),
    ] {
        let err = read_secret_key(&conn, ns, name, key, T)
            .await
            .expect_err("invalid");
        assert!(matches!(err, K8xError::IpcValidation(_)), "{err:?}");
        assert!(!format!("{err:?}").contains(MARKER));
    }
    assert!(fake.seen().is_empty(), "validation must send zero requests");
}

#[tokio::test]
async fn a_hanging_server_times_out() {
    let fake = fake_api(vec![(SECRET_PATH, Reply::Hang)]);
    let err = read_secret_key(
        &conn_for(fake.port),
        "shop",
        "db",
        "password",
        Duration::from_millis(300),
    )
    .await
    .expect_err("hang");
    assert_eq!(k8s_parts(&err).1, "timeout");
}

// e2e on the test cluster (K8X_E2E=1): `just it "-E 'binary(secret_reveal)'"`.
// Reads only a Secret name that does not exist, so no value is ever fetched.
#[tokio::test]
async fn e2e_kind_secret_reveal_missing_secret_is_not_found() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'binary(secret_reveal)'\"`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("test cluster reachable via KUBECONFIG set by `just it`");
    let err = read_secret_key(&conn, "default", "k8x-cs24-no-such-secret", "password", T)
        .await
        .expect_err("missing Secret");
    assert_eq!(k8s_parts(&err).0, K8sErrorCode::NotFound);
}
