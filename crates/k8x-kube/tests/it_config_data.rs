//! CS-24-3 — Kiri e2e evidence for the config-data read path (evidence only).
//! Gate: `K8X_E2E=1` (set by `just it`). Run on the test cluster:
//! `just kubeconfig=<test-cluster> it config_data` (tasks.md "24-3",
//! design.md EVD-cs-24-3). Never run against a production cluster.
//!
//! Covers, through the real `k8x-kube` API (no fakes):
//! - ConfigMap `data` values shown (sanitized, multi-line kept) + `binaryData`
//!   key/size only;
//! - Secret key list masked with decoded sizes (no value in JSON/`Debug`),
//!   one audited-path key reveal returns the fixture marker, missing key ->
//!   `Ok(None)`;
//! - pod config refs: configMapKeyRef resolved, secretKeyRef `Masked`,
//!   envFrom/volume key lists;
//! - 404 -> static `K8sErrorCode::NotFound` (server message never echoed);
//! - restricted-RBAC ServiceAccount (no bindings) -> 403 `Forbidden` with the
//!   static RBAC hint on all four reads.
//!
//! Fixtures are marker-only objects in throwaway `k8x-e2e-cs24-*` namespaces,
//! provisioned with kubectl (same pattern as tests/manifest.rs) and deleted
//! afterwards. The kubeconfig is used only through `ClusterConnection` /
//! kubectl — its content is never read into this file, logged or printed.
//! The SA token is held in memory only and never printed.
//!
//! Audit-record writing lives in the `k8x-app` command layer (Zone A sink);
//! it cannot run from this crate (no k8x-app dependency, tauri test-exe issue
//! on Windows). It is pinned by `k8x-core/tests/secret_reveal_leak.rs` and
//! `k8x-config/tests/audit_file.rs` (run by `just check`); this file pins the
//! kube read path the command calls.

use std::time::Duration;

use k8s_openapi::ByteString;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::config_data::{
    ConfigKind, KeyList, RefValue, get_configmap_data, get_pod_config_refs, get_secret_keys,
};
use k8x_kube::manifest::ResourceRef;
use k8x_kube::object_view::view_object;
use k8x_kube::secret_reveal::read_secret_key;
use serde_json::{Value, json};

/// Fixture-only marker (never real cluster data).
const MARKER: &str = "K8X-E2E-MARKER-cs24-3";
const T: Duration = Duration::from_secs(10);
const POD_T: Duration = Duration::from_secs(15);
const SA: &str = "k8x-e2e-nobody";

fn e2e() -> bool {
    std::env::var("K8X_E2E").is_ok()
}

fn b64(bytes: &[u8]) -> String {
    serde_json::to_value(ByteString(bytes.to_vec()))
        .expect("encode")
        .as_str()
        .expect("base64 string")
        .to_owned()
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8xError::K8s, got {other:?}"),
    }
}

async fn connect() -> ClusterConnection {
    ClusterConnection::connect(None)
        .await
        .expect("test cluster reachable via KUBECONFIG set by `just it`")
}

// ---------------------------------------------------------------------------
// Fixture documents (pure JSON, applied by `fixture`)
// ---------------------------------------------------------------------------

fn cm_doc(ns: &str) -> Value {
    json!({
        "apiVersion": "v1", "kind": "ConfigMap",
        "metadata": { "name": "app-config", "namespace": ns },
        "data": { "mode": "blue", "nginx.conf": "server {\n  listen 80;\n}\n" },
        "binaryData": { "logo.png": b64(&[0x89, 0x50, 0x4e, 0x47]) }
    })
}

fn secret_doc(ns: &str) -> Value {
    json!({
        "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
        "metadata": { "name": "db", "namespace": ns },
        "data": {
            "password": b64(MARKER.as_bytes()),
            "cert.der": b64(&[0xff, 0xfe, 0x00, 0x01])
        }
    })
}

fn pod_doc(ns: &str) -> Value {
    json!({
        "apiVersion": "v1", "kind": "Pod",
        "metadata": { "name": "app-pod", "namespace": ns },
        "spec": {
            "containers": [{
                "name": "app",
                "image": "registry.k8s.io/pause:3.9",
                "env": [
                    { "name": "MODE", "valueFrom": { "configMapKeyRef":
                        { "name": "app-config", "key": "mode" } } },
                    { "name": "DB_PASSWORD", "valueFrom": { "secretKeyRef":
                        { "name": "db", "key": "password" } } },
                    { "name": "MISSING_KEY", "valueFrom": { "configMapKeyRef":
                        { "name": "app-config", "key": "no-such-key" } } }
                ],
                "envFrom": [
                    { "prefix": "CM_", "configMapRef": { "name": "app-config" } },
                    { "prefix": "SEC_", "secretRef": { "name": "db" } }
                ]
            }],
            "volumes": [
                { "name": "config-vol", "configMap": { "name": "app-config" } },
                { "name": "secret-vol", "secret": { "secretName": "db" } }
            ]
        }
    })
}

fn sa_doc(ns: &str) -> Value {
    json!({
        "apiVersion": "v1", "kind": "ServiceAccount",
        "metadata": { "name": SA, "namespace": ns }
    })
}

/// kubectl against the KUBECONFIG set by `just it` (never printed).
fn kubectl(args: &[&str]) -> String {
    let out = std::process::Command::new("kubectl")
        .args(args)
        .output()
        .expect("kubectl must be on PATH for `just it` (K8X_E2E=1)");
    assert!(
        out.status.success(),
        "kubectl {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

/// Like [`kubectl`], but the output is a credential (SA token): neither
/// stdout nor stderr is ever echoed into a message.
fn kubectl_secret_output(args: &[&str]) -> String {
    let out = std::process::Command::new("kubectl")
        .args(args)
        .output()
        .expect("kubectl must be on PATH for `just it` (K8X_E2E=1)");
    assert!(
        out.status.success(),
        "kubectl {args:?} failed (exit {:?}); output withheld (credential)",
        out.status.code()
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

/// Fresh namespace + the given fixture documents (kubectl against the
/// KUBECONFIG set by `just it`; marker-only fixtures, deleted by `cleanup`).
fn fixture(ns: &str, docs: &[(&str, Value)]) {
    let _ = std::process::Command::new("kubectl")
        .args(["delete", "namespace", ns, "--wait=true", "--ignore-not-found"])
        .output();
    kubectl(&["create", "namespace", ns]);
    for (name, doc) in docs {
        let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{ns}-{name}.json"));
        std::fs::write(&path, doc.to_string()).expect("write fixture manifest");
        kubectl(&["apply", "-f", path.to_str().expect("utf8 path")]);
    }
}

fn cleanup(ns: &str) {
    let _ = std::process::Command::new("kubectl")
        .args(["delete", "namespace", ns, "--wait=false", "--ignore-not-found"])
        .output();
}

// ---------------------------------------------------------------------------
// Restricted-RBAC connection (SA token + cluster CA + API endpoint, all
// obtained through the admin connection / kubectl — never from kubeconfig
// content).
// ---------------------------------------------------------------------------

/// API server host/port from the `kubernetes` endpoints object (the kubeconfig
/// itself is never read here).
async fn apiserver_endpoint(conn: &ClusterConnection) -> (String, u64) {
    let target = ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "endpoints".to_owned(),
        namespace: Some("default".to_owned()),
        name: "kubernetes".to_owned(),
    };
    let view = view_object(conn, &target, T).await.expect("kubernetes endpoints");
    let v: Value = serde_json::from_str(&view.json).expect("endpoints json");
    let sub = &v["subsets"][0];
    let ip = sub["addresses"][0]["ip"]
        .as_str()
        .expect("endpoint ip")
        .to_owned();
    let ports = sub["ports"].as_array().expect("endpoint ports");
    let port = ports
        .iter()
        .find(|p| p["name"].as_str() == Some("https"))
        .or_else(|| ports.first())
        .expect("endpoint port")["port"]
        .as_u64()
        .expect("port number");
    (ip, port)
}

/// Cluster CA from the `kube-root-ca.crt` ConfigMap the controller publishes
/// into every namespace (poll: it appears shortly after namespace creation).
async fn cluster_ca(conn: &ClusterConnection, ns: &str) -> String {
    for _ in 0..20 {
        if let Ok(data) = get_configmap_data(conn, ns, "kube-root-ca.crt", T).await
            && let Some(entry) = data.entries.iter().find(|e| e.key == "ca.crt")
            && entry.value.starts_with("-----BEGIN CERTIFICATE-----")
        {
            return entry.value.clone();
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    panic!("kube-root-ca.crt not published in {ns} within 10 s");
}

/// PEM -> DER via the base64 decoder already used for Secret data
/// (`k8s_openapi::ByteString`): kube 5's `Config::root_cert` feeds rustls
/// `CertificateDer` directly (PEM armor is rejected with `BadEncoding`).
fn pem_to_der(pem: &str) -> Vec<u8> {
    let body: String = pem
        .lines()
        .filter(|l| !l.starts_with("-----"))
        .collect::<Vec<_>>()
        .join("");
    let quoted = format!("\"{body}\"");
    let bs: ByteString = serde_json::from_str(&quoted).expect("base64 CA body");
    bs.0
}

/// A connection authenticated as the fixture SA (no RBAC bindings). The token
/// is never printed; `Debug` of the connection hides config details.
///
/// The kubeconfig is never read here, so the server URL is probed from
/// cluster-derived candidates (the `kubernetes` endpoint address, then
/// loopback with the same / the default k3s port — a local forward may sit in
/// front of the node). The first candidate whose probe read is REFUSED (403)
/// proves both reachability and the RBAC denial; timeouts / transport errors
/// move on to the next candidate.
async fn restricted_conn(token: &str, candidates: &[(String, u64)], ca: &str, ns: &str) -> ClusterConnection {
    let der = pem_to_der(ca);
    let mut last = String::from("no candidate");
    for (host, port) in candidates {
        let uri = format!("https://{host}:{port}").parse().expect("valid uri");
        let mut cfg = kube::Config::new(uri);
        cfg.default_namespace = ns.to_owned();
        cfg.root_cert = Some(vec![der.clone()]);
        cfg.auth_info.token = Some(token.to_owned().into());
        cfg.default_retry = false;
        let client = match kube::Client::try_from(cfg) {
            Ok(c) => c,
            Err(_) => {
                last = "client build failed".to_owned();
                continue;
            }
        };
        let conn = ClusterConnection::from_client(client, "kiri-restricted");
        match get_configmap_data(&conn, ns, "app-config", Duration::from_secs(4)).await {
            Err(e) if k8s_parts(&e).0 == K8sErrorCode::Forbidden => return conn,
            Err(e) => last = k8s_parts(&e).1,
            Ok(_) => panic!("fixture SA must not be able to read configmaps"),
        }
    }
    panic!("no reachable API endpoint for the restricted client (last: {last})");
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[tokio::test]
async fn e2e_kiri_config_data_configmap_values() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it config_data`)");
        return;
    }
    let ns = "k8x-e2e-cs24-cm";
    let conn = connect().await;
    fixture(ns, &[("cm", cm_doc(ns))]);
    let got = get_configmap_data(&conn, ns, "app-config", T)
        .await
        .expect("configmap data");
    // Values shown, sorted by key; multi-line value keeps its newlines.
    assert_eq!(got.entries.len(), 2);
    assert_eq!(got.entries[0].key, "mode");
    assert_eq!(got.entries[0].value, "blue");
    assert!(!got.entries[0].truncated);
    assert_eq!(got.entries[1].key, "nginx.conf");
    assert_eq!(got.entries[1].value, "server {\n  listen 80;\n}\n");
    assert!(!got.entries[1].truncated);
    // binaryData: key + decoded size only.
    assert_eq!(got.binary.len(), 1);
    assert_eq!(got.binary[0].key, "logo.png");
    assert_eq!(got.binary[0].byte_len, 4);
    assert!(!got.truncated);
    cleanup(ns);
}

#[tokio::test]
async fn e2e_kiri_config_data_secret_masked_and_reveal() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it config_data`)");
        return;
    }
    let ns = "k8x-e2e-cs24-sec";
    let conn = connect().await;
    fixture(ns, &[("secret", secret_doc(ns))]);
    let keys = get_secret_keys(&conn, ns, "db", T).await.expect("secret keys");
    let v = serde_json::to_value(&keys).expect("serialize");
    assert_eq!(
        v["keys"],
        json!([
            { "key": "cert.der", "byteLen": 4, "binary": true },
            { "key": "password", "byteLen": MARKER.len(), "binary": false }
        ])
    );
    assert_eq!(v["secretType"], "Opaque");
    assert_eq!(v["truncated"], false);
    // No value (raw or base64) in any serialized output or Debug.
    let text = serde_json::to_string(&keys).expect("serialize");
    assert!(!text.contains(MARKER));
    assert!(!text.contains(&b64(MARKER.as_bytes())));
    assert!(!format!("{keys:?}").contains(MARKER));
    // Reveal of ONE fixture key returns exactly the fixture marker.
    let sb = read_secret_key(&conn, ns, "db", "password", T)
        .await
        .expect("reveal")
        .expect("key exists");
    assert!(!format!("{sb:?}").contains(MARKER));
    assert_eq!(sb.len(), MARKER.len());
    assert_eq!(sb.into_bytes(), MARKER.as_bytes());
    // A missing key of an existing Secret is Ok(None) (mapped to not-found
    // by the command layer).
    let missing = read_secret_key(&conn, ns, "db", "no-such-key", T)
        .await
        .expect("missing key read");
    assert!(missing.is_none());
    cleanup(ns);
}

#[tokio::test]
async fn e2e_kiri_config_data_pod_refs_resolve() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it config_data`)");
        return;
    }
    let ns = "k8x-e2e-cs24-pod";
    let conn = connect().await;
    fixture(
        ns,
        &[
            ("cm", cm_doc(ns)),
            ("secret", secret_doc(ns)),
            ("pod", pod_doc(ns)),
        ],
    );
    let refs = get_pod_config_refs(&conn, ns, "app-pod", POD_T)
        .await
        .expect("pod refs");
    let env = |name: &str| refs.env.iter().find(|e| e.name == name).expect("env row").clone();
    // configMapKeyRef resolved.
    let mode = env("MODE");
    assert_eq!(mode.container, "app");
    assert_eq!(mode.kind, ConfigKind::ConfigMap);
    assert_eq!(mode.object, "app-config");
    assert_eq!(
        mode.value,
        RefValue::Value {
            value: "blue".to_owned(),
            truncated: false
        }
    );
    // secretKeyRef masked with the decoded size, never a value.
    let pw = env("DB_PASSWORD");
    assert_eq!(pw.kind, ConfigKind::Secret);
    assert_eq!(pw.object, "db");
    assert_eq!(
        pw.value,
        RefValue::Masked {
            byte_len: MARKER.len() as u32,
            binary: false
        }
    );
    // Missing key behind a ref -> NotFound row (OQ-24-14).
    assert_eq!(env("MISSING_KEY").value, RefValue::NotFound);
    // envFrom key lists (sorted; ConfigMap list includes binaryData keys).
    let cm_from = refs
        .env_from
        .iter()
        .find(|r| r.prefix == "CM_")
        .expect("cm envFrom");
    assert_eq!(cm_from.kind, ConfigKind::ConfigMap);
    assert_eq!(
        cm_from.keys,
        KeyList::Keys {
            keys: vec!["logo.png".to_owned(), "mode".to_owned(), "nginx.conf".to_owned()],
            truncated: false
        }
    );
    let sec_from = refs
        .env_from
        .iter()
        .find(|r| r.prefix == "SEC_")
        .expect("secret envFrom");
    assert_eq!(sec_from.kind, ConfigKind::Secret);
    assert_eq!(
        sec_from.keys,
        KeyList::Keys {
            keys: vec!["cert.der".to_owned(), "password".to_owned()],
            truncated: false
        }
    );
    // Volume key lists.
    let cv = refs
        .volumes
        .iter()
        .find(|v| v.volume == "config-vol")
        .expect("cm volume");
    assert_eq!(cv.kind, ConfigKind::ConfigMap);
    assert!(matches!(cv.keys, KeyList::Keys { .. }));
    let sv = refs
        .volumes
        .iter()
        .find(|v| v.volume == "secret-vol")
        .expect("secret volume");
    assert_eq!(sv.kind, ConfigKind::Secret);
    assert_eq!(
        sv.keys,
        KeyList::Keys {
            keys: vec!["cert.der".to_owned(), "password".to_owned()],
            truncated: false
        }
    );
    assert!(!refs.truncated);
    // The marker never crosses the pod-refs DTO.
    let text = serde_json::to_string(&refs).expect("serialize");
    assert!(!text.contains(MARKER));
    assert!(!format!("{refs:?}").contains(MARKER));
    cleanup(ns);
}

#[tokio::test]
async fn e2e_kiri_config_data_not_found_static() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it config_data`)");
        return;
    }
    let conn = connect().await;
    // No fixture: names that cannot exist. No writes at all.
    let cm = get_configmap_data(&conn, "default", "k8x-cs24-no-such-cm", T)
        .await
        .expect_err("missing configmap");
    let sec = get_secret_keys(&conn, "default", "k8x-cs24-no-such-secret", T)
        .await
        .expect_err("missing secret");
    let rev = read_secret_key(&conn, "default", "k8x-cs24-no-such-secret", "password", T)
        .await
        .expect_err("missing secret reveal");
    let pod = get_pod_config_refs(&conn, "default", "k8x-cs24-no-such-pod", POD_T)
        .await
        .expect_err("missing pod");
    for (err, name) in [
        (&cm, "k8x-cs24-no-such-cm"),
        (&sec, "k8x-cs24-no-such-secret"),
        (&rev, "k8x-cs24-no-such-secret"),
        (&pod, "k8x-cs24-no-such-pod"),
    ] {
        let (code, reason, _hint) = k8s_parts(err);
        assert_eq!(code, K8sErrorCode::NotFound);
        assert_eq!(reason, "NotFound");
        // Static: the server message (which quotes the object name) is never
        // echoed into reason/hint/Debug/Display.
        let text = format!("{err:?} {err}");
        assert!(!text.contains(name), "server message echoed: {text}");
    }
}

#[tokio::test]
async fn e2e_kiri_config_data_forbidden_restricted_rbac() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it config_data`)");
        return;
    }
    let ns = "k8x-e2e-cs24-403";
    let conn = connect().await;
    fixture(
        ns,
        &[
            ("cm", cm_doc(ns)),
            ("secret", secret_doc(ns)),
            ("pod", pod_doc(ns)),
            ("sa", sa_doc(ns)),
        ],
    );
    // Token of a ServiceAccount with NO role bindings: authenticated, but
    // every namespaced read is refused. Held in memory only, never printed.
    let token = kubectl_secret_output(&["create", "token", SA, "-n", ns, "--duration=10m"]);
    let (ip, port) = apiserver_endpoint(&conn).await;
    let ca = cluster_ca(&conn, ns).await;
    let candidates = vec![
        (ip, port),
        ("127.0.0.1".to_owned(), port),
        ("127.0.0.1".to_owned(), 6443),
    ];
    let restricted = restricted_conn(&token, &candidates, &ca, ns).await;
    drop(token);
    let cm = get_configmap_data(&restricted, ns, "app-config", T)
        .await
        .expect_err("restricted configmap");
    let sec = get_secret_keys(&restricted, ns, "db", T)
        .await
        .expect_err("restricted secret");
    let rev = read_secret_key(&restricted, ns, "db", "password", T)
        .await
        .expect_err("restricted reveal");
    let pod = get_pod_config_refs(&restricted, ns, "app-pod", POD_T)
        .await
        .expect_err("restricted pod");
    for (what, err) in [
        ("configmap", &cm),
        ("secret", &sec),
        ("reveal", &rev),
        ("pod", &pod),
    ] {
        let (code, reason, hint) = k8s_parts(err);
        assert_eq!(
            code,
            K8sErrorCode::Forbidden,
            "{what}: reason={reason} hint={hint}"
        );
        assert_eq!(reason, "Forbidden");
        // The static 403 text: actionable RBAC hint, never the server message.
        assert!(hint.contains("RBAC"), "hint must mention RBAC: {hint}");
        assert!(!format!("{err:?} {err}").contains(MARKER));
    }
    cleanup(ns);
}
