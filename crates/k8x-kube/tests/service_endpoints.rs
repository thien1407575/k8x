//! CS-34-5a [red] — `get_service_endpoints` (design.md §34-5a) against the
//! loopback fake API: one capped EndpointSlice LIST, merge + dedupe + sort,
//! 401/403 ⇒ `Forbidden` (never an empty list), names validated first.

mod support;

use std::time::Duration;

use k8x_core::K8xError;
use k8x_kube::service_endpoints::get_service_endpoints;
use serde_json::{Value, json};
use support::{Reply, conn_for, fake_api, json_reply, status_reply};

const MARKER: &str = "K8X-LEAK-MARKER-cs34-eps";
const T: Duration = Duration::from_secs(5);
const LIST_PATH: &str = "/apis/discovery.k8s.io/v1/namespaces/shop/endpointslices";

fn to_json<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).expect("serialize")
}

fn slice(name: &str, endpoints: Value) -> Value {
    json!({ "apiVersion": "discovery.k8s.io/v1", "kind": "EndpointSlice",
        "metadata": { "name": name, "namespace": "shop",
                      "labels": { "kubernetes.io/service-name": "web" } },
        "addressType": "IPv4", "endpoints": endpoints })
}

fn list(items: Vec<Value>) -> Value {
    json!({ "apiVersion": "discovery.k8s.io/v1", "kind": "EndpointSliceList",
        "metadata": {}, "items": items })
}

fn ep(addr: &str, ready: Option<bool>, pod: Option<(&str, &str)>, node: Option<&str>) -> Value {
    let mut e = json!({ "addresses": [addr], "conditions": {} });
    if let Some(r) = ready {
        e["conditions"]["ready"] = json!(r);
    }
    if let Some((kind, name)) = pod {
        e["targetRef"] = json!({ "kind": kind, "name": name, "namespace": "shop" });
    }
    if let Some(n) = node {
        e["nodeName"] = json!(n);
    }
    e
}

#[tokio::test]
async fn slices_are_merged_deduped_and_sorted_by_address() {
    let body = list(vec![
        slice(
            "web-a",
            json!([
                ep("10.0.0.9", Some(true), Some(("Pod", "p-9")), Some("n1")),
                ep("10.0.0.10", Some(false), Some(("Pod", "p-10")), Some("n2")),
            ]),
        ),
        slice(
            "web-b",
            json!([
                ep("10.0.0.2", None, Some(("Node", "not-a-pod")), None),
                ep("10.0.0.10", Some(true), Some(("Pod", "p-10")), Some("n2")),
            ]),
        ),
    ]);
    let fake = fake_api(vec![(LIST_PATH, json_reply("200 OK", &body))]);
    let got = get_service_endpoints(&conn_for(fake.port), "shop", "web", T)
        .await
        .expect("endpoints");
    assert_eq!(
        to_json(&got),
        json!({ "type": "listed", "truncated": false, "endpoints": [
            { "address": "10.0.0.10", "ready": true, "pod": "p-10", "node": "n2" },
            { "address": "10.0.0.2", "ready": true, "pod": null, "node": null },
            { "address": "10.0.0.9", "ready": true, "pod": "p-9", "node": "n1" }
        ] }),
        "string order by address; ready if any duplicate is ready; absent ready = ready; \
         pod only for targetRef kind Pod"
    );
}

#[tokio::test]
async fn one_list_by_service_name_label_with_a_limit() {
    let fake = fake_api(vec![(LIST_PATH, json_reply("200 OK", &list(vec![])))]);
    let got = get_service_endpoints(&conn_for(fake.port), "shop", "web", T)
        .await
        .expect("endpoints");
    assert_eq!(
        to_json(&got),
        json!({ "type": "listed", "endpoints": [], "truncated": false })
    );
    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "{seen:?}");
    assert_eq!(seen[0].method, "GET");
    assert_eq!(seen[0].path(), LIST_PATH);
    let q = seen[0]
        .query()
        .replace("%2F", "/")
        .replace("%2f", "/")
        .replace("%3D", "=")
        .replace("%3d", "=");
    assert!(q.contains("labelSelector=kubernetes.io/service-name=web"), "{q}");
    assert!(q.contains("limit=500"), "{q}");
}

#[tokio::test]
async fn refused_list_is_forbidden_not_empty() {
    for (status, code, reason) in [
        ("403 Forbidden", 403, "Forbidden"),
        ("401 Unauthorized", 401, "Unauthorized"),
    ] {
        let fake = fake_api(vec![(LIST_PATH, status_reply(status, code, reason, MARKER))]);
        let got = get_service_endpoints(&conn_for(fake.port), "shop", "web", T)
            .await
            .expect("refusal is a variant");
        assert_eq!(to_json(&got), json!({ "type": "forbidden" }), "{status}");
    }
}

#[tokio::test]
async fn other_api_errors_are_err_without_server_text() {
    let fake = fake_api(vec![(
        LIST_PATH,
        status_reply("500 Internal Server Error", 500, "InternalError", MARKER),
    )]);
    let err = get_service_endpoints(&conn_for(fake.port), "shop", "web", T)
        .await
        .expect_err("500 is an error");
    assert!(matches!(err, K8xError::K8s { .. }), "{err:?}");
    assert!(!format!("{err:?}").contains(MARKER));
}

#[tokio::test]
async fn invalid_names_make_no_request() {
    let fake = fake_api(vec![(LIST_PATH, json_reply("200 OK", &list(vec![])))]);
    for (ns, svc) in [
        ("Bad_NS", "web"),
        ("shop", "a/b"),
        ("shop", "web,x"),
        ("shop", ""),
    ] {
        let err = get_service_endpoints(&conn_for(fake.port), ns, svc, T)
            .await
            .expect_err("invalid");
        assert!(matches!(err, K8xError::IpcValidation(_)), "{ns}/{svc}: {err:?}");
    }
    assert!(fake.seen().is_empty(), "{:?}", fake.seen());
}

#[tokio::test]
async fn rows_are_capped_at_256() {
    let eps: Vec<Value> = (0..300)
        .map(|i| ep(&format!("10.1.{}.{}", i / 250, i % 250), Some(true), None, None))
        .collect();
    let fake = fake_api(vec![(
        LIST_PATH,
        json_reply("200 OK", &list(vec![slice("web-a", Value::Array(eps))])),
    )]);
    let v = to_json(
        &get_service_endpoints(&conn_for(fake.port), "shop", "web", T)
            .await
            .expect("endpoints"),
    );
    assert_eq!(v["type"], json!("listed"));
    assert_eq!(v["truncated"], json!(true));
    assert_eq!(v["endpoints"].as_array().expect("rows").len(), 256);
}

#[tokio::test]
async fn hanging_server_times_out_with_the_shared_timeout_error() {
    let fake = fake_api(vec![(LIST_PATH, Reply::Hang)]);
    let err = get_service_endpoints(&conn_for(fake.port), "shop", "web", Duration::from_millis(300))
        .await
        .expect_err("timeout");
    assert!(
        matches!(&err, K8xError::K8s { reason, .. } if reason == "timeout"),
        "{err:?}"
    );
}
