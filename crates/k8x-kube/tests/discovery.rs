//! CS-13a-1 acceptance tests — aggregated discovery + per-cluster cache
//! (openspec/changes/cs-13a-discovery-generic-table/design.md §Frozen
//! interfaces; module contract in `crates/k8x-kube/src/discovery.rs`).
//!
//! No cluster needed: pure parsing/caching + the loopback fake API server in
//! `tests/support`. `e2e_*` tests are gated by `K8X_E2E=1`
//! (`just it "-E 'binary(discovery)'"`).

mod support;

use std::sync::Arc;
use std::time::{Duration, Instant};

use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{
    ACCEPT_AGGREGATED_DISCOVERY, ApiResourceInfo, ClusterDiscovery, DISCOVERY_CACHE_CLUSTERS,
    DISCOVERY_TIMEOUT, DISCOVERY_TTL, DiscoveryCache, KNOWN_VERBS, MAX_CATEGORIES, MAX_DISCOVERY_BYTES,
    MAX_DISCOVERY_RESOURCES, MAX_KIND_LEN, MAX_SHORT_NAMES, MAX_STALE_GROUP_VERSIONS, discover,
    parse_aggregated,
};
use serde_json::{Value, json};
use support::{Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const BOUND: Duration = Duration::from_secs(10);
const MARKER: &str = "SECRET-BODY-MARKER-CS13A";

fn fetched() -> Timestamp {
    "2026-11-12T10:00:00Z".parse().expect("valid ts")
}

fn bytes(v: &Value) -> Vec<u8> {
    v.to_string().into_bytes()
}

// ---------------------------------------------------------------------------
// Fixtures (aggregated discovery v2 documents)
// ---------------------------------------------------------------------------

fn res(resource: &str, kind: &str, scope: &str, verbs: &[&str]) -> Value {
    json!({
        "resource": resource,
        "responseKind": { "group": "", "version": "", "kind": kind },
        "scope": scope,
        "singularResource": kind.to_lowercase(),
        "verbs": verbs,
    })
}

fn doc(items: Vec<Value>) -> Value {
    json!({
        "kind": "APIGroupDiscoveryList",
        "apiVersion": "apidiscovery.k8s.io/v2",
        "metadata": {},
        "items": items
    })
}

fn group(name: Option<&str>, versions: Vec<Value>) -> Value {
    let meta = match name {
        Some(n) => json!({ "name": n }),
        None => json!({}),
    };
    json!({ "metadata": meta, "versions": versions })
}

fn version(v: &str, freshness: &str, resources: Vec<Value>) -> Value {
    json!({ "version": v, "freshness": freshness, "resources": resources })
}

const ALL_VERBS_SORTED: [&str; 8] = [
    "create",
    "delete",
    "deletecollection",
    "get",
    "list",
    "patch",
    "update",
    "watch",
];

fn core_doc() -> Value {
    let mut pods = res("pods", "Pod", "Namespaced", &ALL_VERBS_SORTED);
    pods["shortNames"] = json!(["po"]);
    pods["categories"] = json!(["all"]);
    pods["subresources"] = json!([
        { "subresource": "log", "responseKind": { "kind": "Pod" }, "verbs": ["get"] },
        { "subresource": "status", "responseKind": { "kind": "Pod" }, "verbs": ["get", "patch", "update"] }
    ]);
    let mut nodes = res(
        "nodes",
        "Node",
        "Cluster",
        &["get", "list", "watch", "proxy", "list"],
    );
    nodes["shortNames"] = json!(["no"]);
    let bindings = res("bindings", "Binding", "Namespaced", &["create"]);
    doc(vec![group(
        None,
        vec![version("v1", "Current", vec![pods, nodes, bindings])],
    )])
}

fn apis_doc() -> Value {
    let mut deploy = res("deployments", "Deployment", "Namespaced", &ALL_VERBS_SORTED);
    deploy["shortNames"] = json!(["deploy"]);
    deploy["categories"] = json!(["all"]);
    let mut certs = res(
        "certificates",
        "Certificate",
        "Namespaced",
        &["get", "list", "watch", "delete"],
    );
    certs["shortNames"] = json!(["cert", "certs", "Bad!", "cert"]);
    certs["categories"] = json!(["cert-manager"]);
    let mut widgets_v2 = res("widgets", "Widget", "Cluster", &["get", "list"]);
    widgets_v2
        .as_object_mut()
        .expect("obj")
        .remove("singularResource");
    let widgets_v1 = res("widgets", "Widget", "Cluster", &["get", "list"]);
    let ex_certs = res("certificates", "Certificate", "Namespaced", &["get", "list"]);
    let metrics_pods = res("pods", "PodMetrics", "Namespaced", &["get", "list"]);
    doc(vec![
        group(Some("apps"), vec![version("v1", "Current", vec![deploy])]),
        group(
            Some("cert-manager.io"),
            vec![version("v1", "Current", vec![certs])],
        ),
        group(
            Some("example.io"),
            vec![
                version("v2", "Current", vec![widgets_v2, ex_certs]),
                version("v1", "Current", vec![widgets_v1]),
            ],
        ),
        group(
            Some("metrics.k8s.io"),
            vec![version("v1beta1", "Stale", vec![metrics_pods])],
        ),
    ])
}

fn parsed() -> ClusterDiscovery {
    parse_aggregated(&bytes(&core_doc()), &bytes(&apis_doc()), fetched()).expect("valid documents")
}

fn find<'a>(d: &'a ClusterDiscovery, group: &str, version: &str, resource: &str) -> &'a ApiResourceInfo {
    d.resources
        .iter()
        .find(|r| r.group == group && r.version == version && r.resource == resource)
        .unwrap_or_else(|| panic!("missing {group}/{version}/{resource} in {:?}", d.resources))
}

fn triples(d: &ClusterDiscovery) -> Vec<String> {
    d.resources
        .iter()
        .map(|r| format!("{}/{}/{}", r.group, r.version, r.resource))
        .collect()
}

fn k8s_reason(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8s error, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

#[test]
fn frozen_constants() {
    assert_eq!(DISCOVERY_TIMEOUT, Duration::from_secs(15));
    assert_eq!(DISCOVERY_TTL, Duration::from_secs(300));
    assert_eq!(MAX_DISCOVERY_BYTES, 16 * 1024 * 1024);
    assert_eq!(MAX_DISCOVERY_RESOURCES, 5000);
    assert_eq!(MAX_SHORT_NAMES, 16);
    assert_eq!(MAX_CATEGORIES, 16);
    assert_eq!(MAX_STALE_GROUP_VERSIONS, 64);
    assert_eq!(MAX_KIND_LEN, 63);
    assert_eq!(DISCOVERY_CACHE_CLUSTERS, 32);
    assert!(
        ACCEPT_AGGREGATED_DISCOVERY
            .starts_with("application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList")
    );
    assert_eq!(
        KNOWN_VERBS,
        [
            "get",
            "list",
            "watch",
            "create",
            "update",
            "patch",
            "delete",
            "deletecollection"
        ]
    );
}

// ---------------------------------------------------------------------------
// parse_aggregated
// ---------------------------------------------------------------------------

#[test]
fn core_first_then_groups_in_document_order_with_preferred_versions() {
    let d = parsed();
    assert_eq!(
        triples(&d),
        vec![
            "/v1/pods",
            "/v1/nodes",
            "/v1/bindings",
            "apps/v1/deployments",
            "cert-manager.io/v1/certificates",
            "example.io/v2/widgets",
            "example.io/v2/certificates",
            "example.io/v1/widgets",
            "metrics.k8s.io/v1beta1/pods",
        ]
    );
    assert!(find(&d, "", "v1", "pods").preferred);
    assert!(find(&d, "example.io", "v2", "widgets").preferred);
    assert!(
        !find(&d, "example.io", "v1", "widgets").preferred,
        "only the first listed version of a group is preferred"
    );
    assert_eq!(d.skipped, 0);
    assert!(!d.truncated);
    assert_eq!(d.fetched_at, "2026-11-12T10:00:00Z");
}

#[test]
fn entries_are_normalized() {
    let d = parsed();
    let pods = find(&d, "", "v1", "pods");
    assert_eq!(
        pods,
        &ApiResourceInfo {
            group: String::new(),
            version: "v1".into(),
            resource: "pods".into(),
            kind: "Pod".into(),
            singular: "pod".into(),
            namespaced: true,
            verbs: KNOWN_VERBS.iter().map(|v| (*v).to_owned()).collect(),
            short_names: vec!["po".into()],
            categories: vec!["all".into()],
            preferred: true,
        }
    );
    let nodes = find(&d, "", "v1", "nodes");
    assert!(!nodes.namespaced, "scope Cluster");
    assert_eq!(
        nodes.verbs,
        vec!["get", "list", "watch"],
        "unknown verbs dropped, deduped, KNOWN_VERBS order"
    );
    let certs = find(&d, "cert-manager.io", "v1", "certificates");
    assert_eq!(
        certs.short_names,
        vec!["cert", "certs"],
        "invalid dropped, deduped"
    );
    assert_eq!(certs.categories, vec!["cert-manager"]);
    assert_eq!(certs.verbs, vec!["get", "list", "watch", "delete"]);
    let widgets = find(&d, "example.io", "v2", "widgets");
    assert_eq!(widgets.singular, "widget", "missing singular → lowercased kind");
}

#[test]
fn subresources_never_become_entries() {
    let d = parsed();
    assert!(
        d.resources
            .iter()
            .all(|r| !r.resource.contains('/') && r.resource != "log" && r.resource != "status"),
        "{:?}",
        triples(&d)
    );
    assert_eq!(d.resources.iter().filter(|r| r.kind == "Pod").count(), 1);
}

#[test]
fn stale_aggregated_apis_are_listed_but_kept() {
    let d = parsed();
    assert_eq!(d.stale_group_versions, vec!["metrics.k8s.io/v1beta1"]);
    assert!(
        find(&d, "metrics.k8s.io", "v1beta1", "pods")
            .verbs
            .contains(&"list".to_owned())
    );
}

#[test]
fn invalid_entries_are_skipped_and_counted_never_echoed() {
    let mut no_kind = res("gadgets", "Gadget", "Namespaced", &["list"]);
    no_kind.as_object_mut().expect("obj").remove("responseKind");
    let apis = doc(vec![
        group(
            Some("ok.example.com"),
            vec![version(
                "v1",
                "Current",
                vec![
                    res("things", "Thing", "Namespaced", &["list"]),
                    res("pods/../secrets", "Evil", "Namespaced", &["list"]),
                    res("Things2", "Thing2", "Namespaced", &["list"]),
                    res("spaced", "Bad Kind", "Namespaced", &["list"]),
                    res("weird", "Weird", "Sideways", &["list"]),
                    no_kind,
                    res("things", "Thing", "Namespaced", &["get"]),
                    res(
                        &format!("x{MARKER}").to_lowercase(),
                        "Ok",
                        "Namespaced",
                        &["list"],
                    ),
                ],
            )],
        ),
        group(
            Some("Bad_Group/../x"),
            vec![version(
                "v1",
                "Current",
                vec![
                    res("a", "A", "Namespaced", &["list"]),
                    res("b", "B", "Namespaced", &["list"]),
                ],
            )],
        ),
        group(
            Some("good.io"),
            vec![version(
                "V1?x=1",
                "Current",
                vec![res("c", "C", "Namespaced", &["list"])],
            )],
        ),
    ]);
    let d = parse_aggregated(&bytes(&doc(vec![])), &bytes(&apis), fetched()).expect("parse");
    let marker_resource = format!("x{MARKER}").to_lowercase();
    assert_eq!(
        triples(&d),
        vec![
            "ok.example.com/v1/things".to_owned(),
            format!("ok.example.com/v1/{marker_resource}"),
        ],
        "valid DNS-1123 label names (even odd-looking ones) are kept"
    );
    // pods/../secrets, Things2, Bad Kind, Sideways, no responseKind, duplicate,
    // 2 under the invalid group, 1 under the invalid version.
    assert_eq!(d.skipped, 9);
    let kind_too_long = "K".repeat(MAX_KIND_LEN + 1);
    let apis = doc(vec![group(
        Some("long.io"),
        vec![version(
            "v1",
            "Current",
            vec![res("longs", &kind_too_long, "Namespaced", &["list"])],
        )],
    )]);
    let d = parse_aggregated(&bytes(&doc(vec![])), &bytes(&apis), fetched()).expect("parse");
    assert!(d.resources.is_empty());
    assert_eq!(d.skipped, 1);
}

#[test]
fn resource_count_is_capped() {
    let many: Vec<Value> = (0..MAX_DISCOVERY_RESOURCES + 10)
        .map(|i| res(&format!("r{i}"), &format!("R{i}"), "Namespaced", &["list"]))
        .collect();
    let apis = doc(vec![group(Some("big.io"), vec![version("v1", "Current", many)])]);
    let d = parse_aggregated(&bytes(&doc(vec![])), &bytes(&apis), fetched()).expect("parse");
    assert_eq!(d.resources.len(), MAX_DISCOVERY_RESOURCES);
    assert!(d.truncated);
    assert_eq!(d.skipped, 0, "truncation is not skipping");
    assert_eq!(d.resources[0].resource, "r0", "document order kept");
}

#[test]
fn short_names_and_categories_are_capped() {
    let mut r = res("caps", "Cap", "Namespaced", &["list"]);
    r["shortNames"] = json!((0..40).map(|i| format!("s{i}")).collect::<Vec<_>>());
    r["categories"] = json!((0..40).map(|i| format!("c{i}")).collect::<Vec<_>>());
    let apis = doc(vec![group(
        Some("caps.io"),
        vec![version("v1", "Current", vec![r])],
    )]);
    let d = parse_aggregated(&bytes(&doc(vec![])), &bytes(&apis), fetched()).expect("parse");
    assert_eq!(d.resources[0].short_names.len(), MAX_SHORT_NAMES);
    assert_eq!(d.resources[0].categories.len(), MAX_CATEGORIES);
    assert_eq!(d.resources[0].short_names[0], "s0");
}

#[test]
fn legacy_discovery_documents_are_reported_as_unsupported() {
    let legacy_core = json!({ "kind": "APIVersions", "versions": ["v1"], "serverAddressByClientCIDRs": [] });
    let legacy_apis = json!({ "kind": "APIGroupList", "apiVersion": "v1", "groups": [] });
    for (core, apis) in [
        (legacy_core.clone(), apis_doc()),
        (core_doc(), legacy_apis.clone()),
        (legacy_core, legacy_apis),
    ] {
        let err = parse_aggregated(&bytes(&core), &bytes(&apis), fetched()).expect_err("legacy");
        let (code, reason, hint) = k8s_reason(&err);
        assert_eq!(code, K8sErrorCode::Unknown);
        assert_eq!(reason, "aggregated discovery unsupported");
        assert!(hint.contains("aggregated discovery"), "{hint}");
    }
}

#[test]
fn garbage_is_an_invalid_response_without_server_text() {
    for body in [
        format!("not json {MARKER}").into_bytes(),
        bytes(&json!([MARKER])),
        bytes(&json!({ "kind": "APIGroupDiscoveryList", "items": MARKER })),
    ] {
        let err = parse_aggregated(&body, &bytes(&apis_doc()), fetched()).expect_err("garbage");
        let (_, reason, _) = k8s_reason(&err);
        assert_eq!(reason, "invalid discovery response");
        assert!(!err.to_string().contains(MARKER), "{err}");
    }
}

#[test]
fn wire_shape_is_camel_case() {
    let d = parsed();
    let v = serde_json::to_value(&d).expect("serialize");
    let keys: Vec<&str> = v.as_object().expect("obj").keys().map(String::as_str).collect();
    let mut keys = keys;
    keys.sort_unstable();
    assert_eq!(
        keys,
        vec![
            "fetchedAt",
            "resources",
            "skipped",
            "staleGroupVersions",
            "truncated"
        ]
    );
    let r = &v["resources"][0];
    let mut rkeys: Vec<&str> = r.as_object().expect("obj").keys().map(String::as_str).collect();
    rkeys.sort_unstable();
    assert_eq!(
        rkeys,
        vec![
            "categories",
            "group",
            "kind",
            "namespaced",
            "preferred",
            "resource",
            "shortNames",
            "singular",
            "verbs",
            "version"
        ]
    );
}

// ---------------------------------------------------------------------------
// DiscoveryCache
// ---------------------------------------------------------------------------

fn sample(tag: &str) -> Arc<ClusterDiscovery> {
    Arc::new(ClusterDiscovery {
        resources: vec![],
        stale_group_versions: vec![],
        skipped: 0,
        truncated: false,
        fetched_at: tag.to_owned(),
    })
}

#[test]
fn cache_hits_within_ttl_for_the_same_connection() {
    let mut cache: DiscoveryCache<u8> = DiscoveryCache::new(Duration::from_secs(300), 4);
    assert!(cache.is_empty());
    let conn = Arc::new(1u8);
    let t0 = Instant::now();
    assert!(cache.get("kind-a", &conn, t0).is_none());
    cache.insert("kind-a", &conn, t0, sample("first"));
    assert_eq!(cache.len(), 1);
    let hit = cache
        .get("kind-a", &conn, t0 + Duration::from_secs(299))
        .expect("fresh");
    assert_eq!(hit.fetched_at, "first");
    assert!(cache.get("kind-b", &conn, t0).is_none(), "other cluster id");
    assert!(
        cache
            .get("kind-a", &conn, t0 + Duration::from_secs(300))
            .is_none(),
        "expired at ttl"
    );
}

#[test]
fn cache_misses_after_a_reconnect_or_disconnect() {
    let mut cache: DiscoveryCache<u8> = DiscoveryCache::new(Duration::from_secs(300), 4);
    let t0 = Instant::now();
    let old = Arc::new(1u8);
    cache.insert("kind-a", &old, t0, sample("old"));
    let replaced = Arc::new(1u8);
    assert!(
        cache.get("kind-a", &replaced, t0).is_none(),
        "a new connection (reconnect) never sees the old discovery"
    );
    drop(old);
    let again = Arc::new(1u8);
    assert!(cache.get("kind-a", &again, t0).is_none());
    cache.insert("kind-a", &again, t0, sample("new"));
    assert_eq!(
        cache.get("kind-a", &again, t0).expect("hit").fetched_at,
        "new",
        "insert replaces"
    );
    cache.invalidate("kind-a");
    assert!(cache.get("kind-a", &again, t0).is_none());
    cache.invalidate("never-there");
}

#[test]
fn cache_prunes_dead_entries_and_evicts_the_oldest() {
    let mut cache: DiscoveryCache<u8> = DiscoveryCache::new(Duration::from_secs(300), 2);
    let t0 = Instant::now();
    let a = Arc::new(1u8);
    let b = Arc::new(2u8);
    let c = Arc::new(3u8);
    cache.insert("a", &a, t0, sample("a"));
    cache.insert("b", &b, t0 + Duration::from_secs(1), sample("b"));
    cache.insert("c", &c, t0 + Duration::from_secs(2), sample("c"));
    assert_eq!(cache.len(), 2, "cap");
    assert!(
        cache.get("a", &a, t0 + Duration::from_secs(2)).is_none(),
        "oldest evicted"
    );
    assert!(cache.get("b", &b, t0 + Duration::from_secs(2)).is_some());
    assert!(cache.get("c", &c, t0 + Duration::from_secs(2)).is_some());

    drop(c);
    let d = Arc::new(4u8);
    cache.insert("d", &d, t0 + Duration::from_secs(3), sample("d"));
    assert_eq!(cache.len(), 2);
    assert!(
        cache.get("b", &b, t0 + Duration::from_secs(3)).is_some(),
        "the dead entry was pruned instead of evicting a live one"
    );

    let mut zero: DiscoveryCache<u8> = DiscoveryCache::new(Duration::from_secs(300), 0);
    zero.insert("a", &a, t0, sample("a"));
    assert_eq!(zero.len(), 1, "max 0 behaves as 1");
}

// ---------------------------------------------------------------------------
// discover (fake API server)
// ---------------------------------------------------------------------------

async fn run_discover(conn: &ClusterConnection, timeout: Duration) -> Result<ClusterDiscovery, K8xError> {
    tokio::time::timeout(BOUND, discover(conn, timeout))
        .await
        .expect("bounded")
}

#[tokio::test]
async fn discover_issues_two_aggregated_gets() {
    let fake = fake_api(vec![
        ("/api", json_reply("200 OK", &core_doc())),
        ("/apis", json_reply("200 OK", &apis_doc())),
    ]);
    let conn = conn_for(fake.port);
    let d = run_discover(&conn, DISCOVERY_TIMEOUT).await.expect("discovery");
    assert_eq!(d.resources.len(), 9);
    assert!(d.fetched_at.parse::<Timestamp>().is_ok(), "{}", d.fetched_at);

    let mut seen = fake.seen();
    seen.sort_by(|a, b| a.target.cmp(&b.target));
    assert_eq!(seen.len(), 2, "{seen:?}");
    let paths: Vec<&str> = seen.iter().map(support::Seen::path).collect();
    assert_eq!(paths, vec!["/api", "/apis"]);
    for s in &seen {
        assert_eq!(s.method, "GET");
        assert_eq!(s.query(), "", "no list params on discovery");
        assert_eq!(s.accept, ACCEPT_AGGREGATED_DISCOVERY);
    }
}

#[tokio::test]
async fn discover_maps_api_errors_without_the_body() {
    let fake = fake_api(vec![
        ("/api", status_reply("403 Forbidden", 403, "Forbidden", MARKER)),
        ("/apis", status_reply("403 Forbidden", 403, "Forbidden", MARKER)),
    ]);
    let conn = conn_for(fake.port);
    let err = run_discover(&conn, DISCOVERY_TIMEOUT).await.expect_err("403");
    let (code, _, hint) = k8s_reason(&err);
    assert_eq!(code, K8sErrorCode::Forbidden);
    assert!(hint.contains("RBAC"), "{hint}");
    assert!(!err.to_string().contains(MARKER), "{err}");
}

#[tokio::test]
async fn oversized_discovery_is_too_large_and_garbage_is_invalid() {
    let mut huge = b"{\"kind\":\"APIGroupDiscoveryList\",\"items\":[],\"pad\":\"".to_vec();
    huge.resize(MAX_DISCOVERY_BYTES + 1, b'a');
    let fake = fake_api(vec![
        ("/api", json_reply("200 OK", &core_doc())),
        ("/apis", raw_reply("200 OK", huge)),
    ]);
    let conn = conn_for(fake.port);
    let err = run_discover(&conn, DISCOVERY_TIMEOUT)
        .await
        .expect_err("too large");
    let (_, reason, hint) = k8s_reason(&err);
    assert_eq!(reason, "response too large");
    assert!(hint.contains("MiB"), "{hint}");

    let fake = fake_api(vec![
        ("/api", json_reply("200 OK", &core_doc())),
        (
            "/apis",
            raw_reply("200 OK", format!("<html>{MARKER}</html>").into_bytes()),
        ),
    ]);
    let conn = conn_for(fake.port);
    let err = run_discover(&conn, DISCOVERY_TIMEOUT).await.expect_err("garbage");
    assert_eq!(k8s_reason(&err).1, "invalid discovery response");
    assert!(!err.to_string().contains(MARKER), "{err}");
}

#[tokio::test]
async fn legacy_servers_are_unsupported() {
    let fake = fake_api(vec![
        (
            "/api",
            json_reply("200 OK", &json!({ "kind": "APIVersions", "versions": ["v1"] })),
        ),
        (
            "/apis",
            json_reply("200 OK", &json!({ "kind": "APIGroupList", "groups": [] })),
        ),
    ]);
    let conn = conn_for(fake.port);
    let err = run_discover(&conn, DISCOVERY_TIMEOUT).await.expect_err("legacy");
    assert_eq!(k8s_reason(&err).1, "aggregated discovery unsupported");
}

#[tokio::test]
async fn hung_discovery_times_out() {
    let fake = fake_api(vec![
        ("/api", json_reply("200 OK", &core_doc())),
        ("/apis", Reply::Hang),
    ]);
    let conn = conn_for(fake.port);
    let started = Instant::now();
    let err = run_discover(&conn, Duration::from_millis(300))
        .await
        .expect_err("timeout");
    assert_eq!(k8s_reason(&err).1, "timeout");
    assert!(started.elapsed() < Duration::from_secs(5));
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn e2e_kind_serves_aggregated_discovery_with_core_and_apps() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'binary(discovery)'\"`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let d = discover(&conn, DISCOVERY_TIMEOUT).await.expect("discovery");
    let pods = find(&d, "", "v1", "pods");
    assert!(pods.namespaced && pods.preferred);
    assert!(pods.short_names.contains(&"po".to_owned()));
    let deploy = find(&d, "apps", "v1", "deployments");
    assert!(deploy.verbs.contains(&"list".to_owned()));
    assert!(
        d.resources
            .iter()
            .any(|r| r.group == "apiextensions.k8s.io" && r.resource == "customresourcedefinitions")
    );
    assert!(!d.truncated);
}
