//! CS-08b-2 acceptance tests — bounded, sanitized pod spec details
//! (volumes / mounts / probes / tolerations / nodeSelector / affinity) for
//! the Inspector (openspec/changes/cs-08b-2-pod-spec/design.md §Rust).
//!
//! No cluster needed: pure JSON fixtures + loopback fake API servers on
//! `std::net` (no new deps). The `e2e_*` test is gated by `K8X_E2E=1`
//! (`just it "-E 'binary(pod_spec)'"`).

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::describe::{KeyValue, MAX_DESCRIBE_CONTAINERS, TRUNCATION_MARKER};
use k8x_kube::log_stream::ContainerKind;
use k8x_kube::pod_spec::{
    AffinitySummary, MAX_AFFINITY_TERMS, MAX_EXEC_NAME_BYTES, MAX_MOUNTS_PER_CONTAINER, MAX_NODE_SELECTOR,
    MAX_PATH_BYTES, MAX_POD_SPEC_BYTES, MAX_PROBE_HEADERS, MAX_PROJECTED_SOURCES, MAX_TOKEN_BYTES,
    MAX_TOLERATIONS, MAX_VOLUMES, OTHER_VOLUME_SOURCES, POD_SPEC_TIMEOUT, PodSpecDescribe, ProbeHandler,
    ProbeInfo, ProjectedSourceInfo, TolerationInfo, VolumeInfo, VolumeMountInfo, VolumeSourceInfo,
    describe_pod_spec, pod_spec_of,
};
use serde_json::{Value, json};

const BOUND: Duration = Duration::from_secs(10);
const MARKER: &str = "SECRET-MARKER-CS08B2";
const NS: &str = "checkout";
const POD: &str = "checkout-api-6b8d7f5c9-q8f2j";

// --- fixtures ---------------------------------------------------------------

/// Shallow merge of `extra` into `base` (objects only).
fn with(mut base: Value, extra: Value) -> Value {
    if let (Some(b), Some(e)) = (base.as_object_mut(), extra.as_object()) {
        for (k, v) in e {
            b.insert(k.clone(), v.clone());
        }
    }
    base
}

fn pod_json(spec: Value) -> Value {
    json!({
        "apiVersion": "v1",
        "kind": "Pod",
        "metadata": { "name": POD, "namespace": NS, "uid": "u-1" },
        "spec": spec,
        "status": { "phase": "Running" }
    })
}

fn body(spec: Value) -> Vec<u8> {
    serde_json::to_vec(&pod_json(spec)).expect("json")
}

fn reduce(spec: Value) -> PodSpecDescribe {
    pod_spec_of(&body(spec)).expect("pod decodes")
}

/// A container named `name` (override fields with `extra`).
fn ctr(name: &str, extra: Value) -> Value {
    with(json!({ "name": name, "image": "ghcr.io/example/app:1.0" }), extra)
}

/// Spec with one main container `api` carrying `extra`.
fn one(extra: Value) -> Value {
    json!({ "containers": [ctr("api", extra)] })
}

fn vols(volumes: Vec<Value>) -> Vec<VolumeInfo> {
    reduce(json!({ "containers": [ctr("api", json!({}))], "volumes": volumes })).volumes
}

fn source_of(volume: Value) -> VolumeSourceInfo {
    let v = vols(vec![volume]);
    assert_eq!(v.len(), 1, "one volume expected");
    v[0].source.clone()
}

fn probe(extra: Value) -> Option<ProbeInfo> {
    let r = reduce(one(json!({ "livenessProbe": extra })));
    r.containers.first().and_then(|c| c.liveness.clone())
}

fn handler(extra: Value) -> ProbeHandler {
    probe(extra).expect("liveness probe present").handler
}

fn s(v: &str) -> String {
    v.to_owned()
}

fn wire(r: &PodSpecDescribe) -> String {
    serde_json::to_string(r).expect("ser")
}

fn defaults(handler: ProbeHandler) -> ProbeInfo {
    ProbeInfo {
        handler,
        initial_delay_secs: 0,
        timeout_secs: 1,
        period_secs: 10,
        success_threshold: 1,
        failure_threshold: 3,
    }
}

// --- empty / shape ------------------------------------------------------------

#[test]
fn empty_spec_is_empty_not_truncated() {
    // Guard (green with the stub): an empty spec must stay empty and complete.
    let r = reduce(json!({ "containers": [] }));
    assert!(r.volumes.is_empty() && r.containers.is_empty() && r.tolerations.is_empty());
    assert!(r.node_selector.is_empty());
    assert_eq!(r.affinity, None);
    assert!(!r.truncated);
}

#[test]
fn missing_spec_is_an_empty_payload() {
    let doc = json!({ "apiVersion": "v1", "kind": "Pod", "metadata": { "name": POD } });
    let r = pod_spec_of(&serde_json::to_vec(&doc).expect("json")).expect("decodes");
    assert!(r.volumes.is_empty() && r.containers.is_empty());
    assert!(!r.truncated);
}

// --- volumes ------------------------------------------------------------------

#[test]
fn secret_and_configmap_volumes_are_names_only() {
    let v = vols(vec![
        json!({ "name": "tls", "secret": {
            "secretName": "api-tls", "optional": true, "defaultMode": 420,
            "items": [{ "key": format!("{MARKER}-key"), "path": format!("{MARKER}-path") }]
        }}),
        json!({ "name": "cfg", "configMap": { "name": "app-config", "items": [{ "key": MARKER, "path": "p" }] } }),
        json!({ "name": "bare", "secret": {} }),
    ]);
    assert_eq!(
        v,
        vec![
            VolumeInfo {
                name: s("tls"),
                source: VolumeSourceInfo::Secret {
                    secret_name: Some(s("api-tls")),
                    optional: true
                }
            },
            VolumeInfo {
                name: s("cfg"),
                source: VolumeSourceInfo::ConfigMap {
                    name: Some(s("app-config")),
                    optional: false
                }
            },
            VolumeInfo {
                name: s("bare"),
                source: VolumeSourceInfo::Secret {
                    secret_name: None,
                    optional: false
                }
            },
        ]
    );
    assert!(
        !serde_json::to_string(&v).expect("ser").contains(MARKER),
        "items leaked"
    );
}

#[test]
fn projected_service_account_token_is_type_only() {
    let src = source_of(
        json!({ "name": "kube-api-access-7xk2p", "projected": { "defaultMode": 420, "sources": [
        { "serviceAccountToken": { "audience": MARKER, "expirationSeconds": 3607, "path": MARKER } },
        { "configMap": { "name": "kube-root-ca.crt", "items": [{ "key": "ca.crt", "path": MARKER }] } },
        { "downwardAPI": { "items": [{ "path": MARKER, "fieldRef": { "fieldPath": "metadata.namespace" } }] } },
        { "secret": { "name": "s1", "optional": true } },
        { "clusterTrustBundle": { "signerName": MARKER, "path": "b" } },
        { "podCertificate": { "signerName": MARKER } },
        {},
        { "serviceAccountToken": { "expirationSeconds": -5 } },
        { "serviceAccountToken": { "expirationSeconds": 99_999_999_999_i64 } },
        { "serviceAccountToken": {} }
    ] } }),
    );
    assert_eq!(
        src,
        VolumeSourceInfo::Projected {
            sources: vec![
                ProjectedSourceInfo::ServiceAccountToken {
                    expiration_seconds: Some(3607)
                },
                ProjectedSourceInfo::ConfigMap {
                    name: Some(s("kube-root-ca.crt")),
                    optional: false
                },
                ProjectedSourceInfo::DownwardApi,
                ProjectedSourceInfo::Secret {
                    name: Some(s("s1")),
                    optional: true
                },
                ProjectedSourceInfo::Other {
                    kind: s("clusterTrustBundle")
                },
                ProjectedSourceInfo::Other {
                    kind: s("podCertificate")
                },
                ProjectedSourceInfo::Unknown,
                ProjectedSourceInfo::ServiceAccountToken {
                    expiration_seconds: Some(0)
                },
                ProjectedSourceInfo::ServiceAccountToken {
                    expiration_seconds: Some(u32::MAX)
                },
                ProjectedSourceInfo::ServiceAccountToken {
                    expiration_seconds: None
                },
            ]
        }
    );
    assert!(!serde_json::to_string(&src).expect("ser").contains(MARKER));
}

#[test]
fn csi_volume_never_returns_volume_attributes() {
    let src = source_of(json!({ "name": "secrets-store", "csi": {
        "driver": "secrets-store.csi.k8s.io",
        "readOnly": true,
        "fsType": "ext4",
        "volumeAttributes": { "secretProviderClass": MARKER, "token": MARKER },
        "nodePublishSecretRef": { "name": "csi-creds" }
    }}));
    assert_eq!(
        src,
        VolumeSourceInfo::Csi {
            driver: s("secrets-store.csi.k8s.io"),
            read_only: true,
            node_publish_secret_name: Some(s("csi-creds")),
        }
    );
    assert!(!serde_json::to_string(&src).expect("ser").contains(MARKER));
}

#[test]
fn every_volume_source_variant() {
    let v = vols(vec![
        json!({ "name": "data", "persistentVolumeClaim": { "claimName": "checkout-data", "readOnly": true } }),
        json!({ "name": "scratch", "emptyDir": { "medium": "Memory", "sizeLimit": "256Mi" } }),
        json!({ "name": "tmp", "emptyDir": {} }),
        json!({ "name": "host-logs", "hostPath": { "path": "/var/log", "type": "DirectoryOrCreate" } }),
        json!({ "name": "podinfo", "downwardAPI": { "items": [{ "path": MARKER, "fieldRef": { "fieldPath": "metadata.labels" } }] } }),
        json!({ "name": "eph", "ephemeral": { "volumeClaimTemplate": { "spec": { "storageClassName": "fast", "accessModes": ["ReadWriteOnce"] } } } }),
        json!({ "name": "share", "nfs": { "server": "nfs.local", "path": "/exports" } }),
        json!({ "name": "flex", "flexVolume": { "driver": "x/y", "options": { "password": MARKER }, "secretRef": { "name": MARKER } } }),
        json!({ "name": "repo", "gitRepo": { "repository": format!("https://user:{MARKER}@git.example/x") } }),
        json!({ "name": "iscsi", "iscsi": { "targetPortal": "t", "iqn": "q", "lun": 0, "secretRef": { "name": MARKER } } }),
        json!({ "name": "weird", "someFutureSource": { "x": MARKER } }),
    ]);
    let sources: Vec<VolumeSourceInfo> = v.iter().map(|x| x.source.clone()).collect();
    assert_eq!(
        sources,
        vec![
            VolumeSourceInfo::PersistentVolumeClaim {
                claim_name: s("checkout-data"),
                read_only: true
            },
            VolumeSourceInfo::EmptyDir {
                medium: Some(s("Memory")),
                size_limit: Some(s("256Mi"))
            },
            VolumeSourceInfo::EmptyDir {
                medium: None,
                size_limit: None
            },
            VolumeSourceInfo::HostPath {
                path: s("/var/log"),
                host_path_type: Some(s("DirectoryOrCreate"))
            },
            VolumeSourceInfo::DownwardApi,
            VolumeSourceInfo::Ephemeral {
                storage_class: Some(s("fast"))
            },
            VolumeSourceInfo::Nfs {
                server: s("nfs.local"),
                path: s("/exports"),
                read_only: false
            },
            VolumeSourceInfo::Other {
                kind: s("flexVolume")
            },
            VolumeSourceInfo::Other { kind: s("gitRepo") },
            VolumeSourceInfo::Other { kind: s("iscsi") },
            VolumeSourceInfo::Unknown,
        ]
    );
    let names: Vec<&str> = v.iter().map(|x| x.name.as_str()).collect();
    assert_eq!(
        names,
        vec![
            "data",
            "scratch",
            "tmp",
            "host-logs",
            "podinfo",
            "eph",
            "share",
            "flex",
            "repo",
            "iscsi",
            "weird"
        ]
    );
    assert!(!serde_json::to_string(&v).expect("ser").contains(MARKER));
}

#[test]
fn volume_source_precedence_is_fixed() {
    // Invalid but possible in a hostile body: several sources on one volume.
    let src = source_of(json!({ "name": "multi",
        "hostPath": { "path": "/" }, "configMap": { "name": "c" }, "secret": { "secretName": "s" } }));
    assert_eq!(
        src,
        VolumeSourceInfo::Secret {
            secret_name: Some(s("s")),
            optional: false
        }
    );
    let src = source_of(json!({ "name": "multi2", "rbd": {}, "cephfs": {} }));
    assert_eq!(
        src,
        VolumeSourceInfo::Other { kind: s("cephfs") },
        "OTHER_VOLUME_SOURCES order"
    );
}

// --- containers / mounts ------------------------------------------------------

#[test]
fn mounts_per_container_main_init_ephemeral() {
    let r = reduce(json!({
        "containers": [ctr("api", json!({ "volumeMounts": [
            { "name": "cfg", "mountPath": "/etc/app", "readOnly": true },
            { "name": "data", "mountPath": "/data", "subPath": "sub" },
            { "name": "logs", "mountPath": "/logs", "subPathExpr": "$(POD_NAME)" }
        ] }))],
        "initContainers": [ctr("migrate", json!({ "volumeMounts": [{ "name": "cfg", "mountPath": "/etc/app" }] }))],
        "ephemeralContainers": [ctr("debugger", json!({
            "volumeMounts": [{ "name": "data", "mountPath": "/data", "readOnly": true }],
            "livenessProbe": { "exec": { "command": ["true"] } }
        }))]
    }));
    let ids: Vec<(&str, ContainerKind)> = r.containers.iter().map(|c| (c.name.as_str(), c.kind)).collect();
    assert_eq!(
        ids,
        vec![
            ("api", ContainerKind::Main),
            ("migrate", ContainerKind::Init),
            ("debugger", ContainerKind::Ephemeral)
        ]
    );
    assert_eq!(
        r.containers[0].mounts,
        vec![
            VolumeMountInfo {
                name: s("cfg"),
                mount_path: s("/etc/app"),
                sub_path: None,
                read_only: true
            },
            VolumeMountInfo {
                name: s("data"),
                mount_path: s("/data"),
                sub_path: Some(s("sub")),
                read_only: false
            },
            VolumeMountInfo {
                name: s("logs"),
                mount_path: s("/logs"),
                sub_path: Some(s("$(POD_NAME)")),
                read_only: false
            },
        ]
    );
    assert_eq!(r.containers[1].mounts.len(), 1);
    assert!(r.containers[2].mounts[0].read_only);
    assert_eq!(
        r.containers[2].liveness, None,
        "ephemeral containers never report probes"
    );
    assert!(!r.truncated);
}

// --- probes -------------------------------------------------------------------

#[test]
fn http_get_probe_drops_query_fragment_and_header_values() {
    let r = reduce(one(json!({
        "livenessProbe": {
            "httpGet": {
                "path": format!("/healthz?token={MARKER}#{MARKER}"),
                "port": 8080,
                "httpHeaders": [
                    { "name": "Authorization", "value": format!("Bearer {MARKER}") },
                    { "name": "X-Custom", "value": MARKER }
                ]
            },
            "initialDelaySeconds": 5,
            "periodSeconds": 20
        },
        "readinessProbe": {
            "httpGet": { "scheme": "HTTPS", "host": format!("https://u:{MARKER}@h.example"), "port": "https", "path": format!("/ready#{MARKER}") }
        },
        "startupProbe": { "httpGet": { "port": 80 } }
    })));
    let c = &r.containers[0];
    assert_eq!(
        c.liveness,
        Some(ProbeInfo {
            handler: ProbeHandler::HttpGet {
                scheme: s("HTTP"),
                host: None,
                port: s("8080"),
                path: s("/healthz"),
                headers: vec![s("Authorization"), s("X-Custom")],
            },
            initial_delay_secs: 5,
            timeout_secs: 1,
            period_secs: 20,
            success_threshold: 1,
            failure_threshold: 3,
        })
    );
    match c.readiness.as_ref().map(|p| &p.handler) {
        Some(ProbeHandler::HttpGet {
            scheme,
            host,
            port,
            path,
            headers,
        }) => {
            assert_eq!(
                (scheme.as_str(), port.as_str(), path.as_str()),
                ("HTTPS", "https", "/ready")
            );
            assert!(headers.is_empty());
            let host = host.as_deref().unwrap_or("");
            assert!(
                host.contains("***") && host.contains("h.example"),
                "userinfo masked: {host}"
            );
        }
        other => panic!("readiness httpGet expected, got {other:?}"),
    }
    match c.startup.as_ref().map(|p| &p.handler) {
        Some(ProbeHandler::HttpGet { path, port, .. }) => {
            assert_eq!((path.as_str(), port.as_str()), ("/", "80"), "absent path → /");
        }
        other => panic!("startup httpGet expected, got {other:?}"),
    }
    assert!(
        !wire(&r).contains(MARKER),
        "query/fragment/header value/userinfo leaked"
    );
}

#[test]
fn exec_probe_shows_only_the_argv0_basename() {
    let long_ok = "a".repeat(MAX_EXEC_NAME_BYTES);
    let too_long = "a".repeat(MAX_EXEC_NAME_BYTES + 1);
    let cases: Vec<(Value, Option<&str>)> = vec![
        (
            json!([
                "/bin/sh",
                "-c",
                format!("curl -H 'Authorization: Bearer {MARKER}' localhost")
            ]),
            Some("sh"),
        ),
        (json!(["cat", format!("/tmp/{MARKER}")]), Some("cat")),
        (json!(["C:\\tools\\probe.exe", MARKER]), Some("probe.exe")),
        (
            json!(["grpc_health_probe", format!("-addr=:{MARKER}")]),
            Some("grpc_health_probe"),
        ),
        (json!([long_ok.clone()]), Some(long_ok.as_str())),
        (json!([too_long]), None),
        (json!([format!("TOKEN={MARKER}")]), None),
        (json!([format!("sh -c {MARKER}")]), None),
        (json!([format!("user@host:{MARKER}")]), None),
        (json!(["/usr/bin/"]), None),
        (json!([""]), None),
        (json!([]), None),
    ];
    for (command, expected) in cases {
        let h = handler(json!({ "exec": { "command": command.clone() } }));
        assert_eq!(
            h,
            ProbeHandler::Exec {
                command: expected.map(str::to_owned)
            },
            "command {command}"
        );
        assert!(
            !serde_json::to_string(&h).expect("ser").contains(MARKER),
            "argv leaked for {command}"
        );
    }
    assert_eq!(
        handler(json!({ "exec": {} })),
        ProbeHandler::Exec { command: None }
    );
}

#[test]
fn tcp_grpc_unknown_handlers_and_timing() {
    assert_eq!(
        probe(json!({ "tcpSocket": { "port": 5432, "host": "db" } })),
        Some(defaults(ProbeHandler::TcpSocket {
            host: Some(s("db")),
            port: s("5432")
        }))
    );
    assert_eq!(
        handler(json!({ "tcpSocket": { "port": "pg", "host": "" } })),
        ProbeHandler::TcpSocket {
            host: None,
            port: s("pg")
        }
    );
    assert_eq!(
        handler(json!({ "grpc": { "port": 9090, "service": "health" } })),
        ProbeHandler::Grpc {
            port: 9090,
            service: Some(s("health"))
        }
    );
    assert_eq!(handler(json!({ "periodSeconds": 3 })), ProbeHandler::Unknown);
    // exec wins over the others when several are set (hostile body).
    assert_eq!(
        handler(json!({ "tcpSocket": { "port": 1 }, "exec": { "command": ["sh"] } })),
        ProbeHandler::Exec {
            command: Some(s("sh"))
        }
    );
    assert_eq!(
        probe(
            json!({ "tcpSocket": { "port": 1 }, "initialDelaySeconds": -1, "timeoutSeconds": -2,
            "periodSeconds": -3, "successThreshold": -4, "failureThreshold": -5 })
        ),
        Some(ProbeInfo {
            handler: ProbeHandler::TcpSocket {
                host: None,
                port: s("1")
            },
            initial_delay_secs: 0,
            timeout_secs: 0,
            period_secs: 0,
            success_threshold: 0,
            failure_threshold: 0,
        })
    );
    assert_eq!(
        probe(
            json!({ "grpc": { "port": 1 }, "initialDelaySeconds": 7, "timeoutSeconds": 2,
            "periodSeconds": 5, "successThreshold": 1, "failureThreshold": 30 })
        )
        .map(|p| (
            p.initial_delay_secs,
            p.timeout_secs,
            p.period_secs,
            p.success_threshold,
            p.failure_threshold
        )),
        Some((7, 2, 5, 1, 30))
    );
}

#[test]
fn init_containers_report_probes() {
    let r = reduce(json!({
        "containers": [ctr("api", json!({}))],
        "initContainers": [ctr("sidecar", json!({ "restartPolicy": "Always", "readinessProbe": { "tcpSocket": { "port": 15021 } } }))]
    }));
    assert_eq!(r.containers[1].name, "sidecar");
    assert_eq!(
        r.containers[1].readiness.as_ref().map(|p| p.handler.clone()),
        Some(ProbeHandler::TcpSocket {
            host: None,
            port: s("15021")
        })
    );
    assert_eq!(r.containers[0].liveness, None);
}

// --- scheduling -----------------------------------------------------------------

#[test]
fn tolerations_in_spec_order() {
    let r = reduce(json!({ "containers": [], "tolerations": [
        { "key": "node.kubernetes.io/not-ready", "operator": "Exists", "effect": "NoExecute", "tolerationSeconds": 300 },
        { "key": "dedicated", "operator": "Equal", "value": "checkout", "effect": "NoSchedule" },
        { "operator": "Exists" },
        { "key": "", "value": "", "effect": "", "tolerationSeconds": -5 },
        { "key": "k2", "tolerationSeconds": 99_999_999_999_i64 }
    ] }));
    assert_eq!(
        r.tolerations,
        vec![
            TolerationInfo {
                key: Some(s("node.kubernetes.io/not-ready")),
                operator: Some(s("Exists")),
                value: None,
                effect: Some(s("NoExecute")),
                toleration_seconds: Some(300)
            },
            TolerationInfo {
                key: Some(s("dedicated")),
                operator: Some(s("Equal")),
                value: Some(s("checkout")),
                effect: Some(s("NoSchedule")),
                toleration_seconds: None
            },
            TolerationInfo {
                key: None,
                operator: Some(s("Exists")),
                value: None,
                effect: None,
                toleration_seconds: None
            },
            TolerationInfo {
                key: None,
                operator: None,
                value: None,
                effect: None,
                toleration_seconds: Some(0)
            },
            TolerationInfo {
                key: Some(s("k2")),
                operator: None,
                value: None,
                effect: None,
                toleration_seconds: Some(u32::MAX)
            },
        ]
    );
}

#[test]
fn node_selector_sorted_by_key() {
    let r =
        reduce(json!({ "containers": [], "nodeSelector": { "zone": "eu-1b", "kubernetes.io/os": "linux" } }));
    assert_eq!(
        r.node_selector,
        vec![
            KeyValue {
                key: s("kubernetes.io/os"),
                value: s("linux")
            },
            KeyValue {
                key: s("zone"),
                value: s("eu-1b")
            },
        ]
    );
}

#[test]
fn affinity_is_counts_only() {
    let term = json!({ "labelSelector": { "matchLabels": { "app": MARKER } }, "topologyKey": "kubernetes.io/hostname" });
    let r = reduce(json!({ "containers": [], "affinity": {
        "nodeAffinity": {
            "requiredDuringSchedulingIgnoredDuringExecution": { "nodeSelectorTerms": [
                { "matchExpressions": [{ "key": "zone", "operator": "In", "values": [MARKER] }] }, {}
            ] },
            "preferredDuringSchedulingIgnoredDuringExecution": [{ "weight": 1, "preference": {} }]
        },
        "podAntiAffinity": {
            "requiredDuringSchedulingIgnoredDuringExecution": [term.clone(), term.clone(), term.clone()],
            "preferredDuringSchedulingIgnoredDuringExecution": [{ "weight": 100, "podAffinityTerm": term.clone() }]
        },
        "podAffinity": {}
    } }));
    assert_eq!(
        r.affinity,
        Some(AffinitySummary {
            node_required_terms: 2,
            node_preferred_terms: 1,
            pod_affinity_required: 0,
            pod_affinity_preferred: 0,
            pod_anti_affinity_required: 3,
            pod_anti_affinity_preferred: 1,
        })
    );
    assert!(!wire(&r).contains(MARKER), "affinity term contents leaked");
    assert_eq!(reduce(json!({ "containers": [], "affinity": {} })).affinity, None);
    assert_eq!(
        reduce(json!({ "containers": [], "affinity": { "podAffinity": { "requiredDuringSchedulingIgnoredDuringExecution": [] } } }))
            .affinity,
        None,
        "all-zero counts → None"
    );
}

// --- caps -----------------------------------------------------------------------

fn n_items(n: usize, f: impl Fn(usize) -> Value) -> Vec<Value> {
    (0..n).map(f).collect()
}

#[test]
fn list_caps_keep_the_head_and_set_truncated() {
    let vol = |i: usize| json!({ "name": format!("v{i}"), "emptyDir": {} });
    let r = reduce(json!({ "containers": [], "volumes": n_items(MAX_VOLUMES, vol) }));
    assert_eq!(
        (r.volumes.len(), r.truncated),
        (MAX_VOLUMES, false),
        "exactly at the cap"
    );
    let r = reduce(json!({ "containers": [], "volumes": n_items(MAX_VOLUMES + 1, vol) }));
    assert_eq!((r.volumes.len(), r.truncated), (MAX_VOLUMES, true));
    assert_eq!(r.volumes[0].name, "v0");

    let mount = |i: usize| json!({ "name": "v", "mountPath": format!("/m{i}") });
    let r = reduce(one(
        json!({ "volumeMounts": n_items(MAX_MOUNTS_PER_CONTAINER + 1, mount) }),
    ));
    assert_eq!(
        (r.containers[0].mounts.len(), r.truncated),
        (MAX_MOUNTS_PER_CONTAINER, true)
    );

    let tol = |i: usize| json!({ "key": format!("k{i}"), "operator": "Exists" });
    let r = reduce(json!({ "containers": [], "tolerations": n_items(MAX_TOLERATIONS + 1, tol) }));
    assert_eq!((r.tolerations.len(), r.truncated), (MAX_TOLERATIONS, true));

    let mut sel = serde_json::Map::new();
    for i in 0..=MAX_NODE_SELECTOR {
        sel.insert(format!("k{i:03}"), json!("v"));
    }
    let r = reduce(json!({ "containers": [], "nodeSelector": sel }));
    assert_eq!((r.node_selector.len(), r.truncated), (MAX_NODE_SELECTOR, true));
    assert_eq!(r.node_selector[0].key, "k000", "sorted head kept");

    let hdr = |i: usize| json!({ "name": format!("H{i}"), "value": MARKER });
    let r = reduce(one(
        json!({ "livenessProbe": { "httpGet": { "port": 1, "httpHeaders": n_items(MAX_PROBE_HEADERS + 1, hdr) } } }),
    ));
    match r.containers[0].liveness.as_ref().map(|p| &p.handler) {
        Some(ProbeHandler::HttpGet { headers, .. }) => assert_eq!(headers.len(), MAX_PROBE_HEADERS),
        other => panic!("httpGet expected, got {other:?}"),
    }
    assert!(r.truncated);

    let src = |_: usize| json!({ "downwardAPI": {} });
    let r = reduce(
        json!({ "containers": [], "volumes": [{ "name": "p", "projected": { "sources": n_items(MAX_PROJECTED_SOURCES + 1, src) } }] }),
    );
    match &r.volumes[0].source {
        VolumeSourceInfo::Projected { sources } => assert_eq!(sources.len(), MAX_PROJECTED_SOURCES),
        other => panic!("projected expected, got {other:?}"),
    }
    assert!(r.truncated);

    let half = MAX_DESCRIBE_CONTAINERS / 2 + 1;
    let r = reduce(json!({
        "containers": n_items(half, |i| ctr(&format!("m{i}"), json!({}))),
        "initContainers": n_items(half, |i| ctr(&format!("i{i}"), json!({})))
    }));
    assert_eq!(
        (r.containers.len(), r.truncated),
        (MAX_DESCRIBE_CONTAINERS, true),
        "one shared container cap"
    );
    assert_eq!(r.containers[0].name, "m0");

    let terms = n_items(MAX_AFFINITY_TERMS as usize + 1, |_| json!({}));
    let r = reduce(json!({ "containers": [], "affinity": { "nodeAffinity": {
        "requiredDuringSchedulingIgnoredDuringExecution": { "nodeSelectorTerms": terms }
    } } }));
    assert_eq!(
        r.affinity.map(|a| a.node_required_terms),
        Some(MAX_AFFINITY_TERMS)
    );
    assert!(r.truncated);
}

#[test]
fn untrusted_strings_are_sanitized_and_capped() {
    let r = reduce(json!({
        "containers": [ctr("api", json!({ "volumeMounts": [
            { "name": "a\u{202E}b\u{200B}c\u{1b}[31m", "mountPath": "/x".repeat(MAX_PATH_BYTES) }
        ] }))],
        "volumes": [{ "name": "v", "hostPath": { "path": "/p\u{2066}\u{FEFF}q" } }],
        "tolerations": [{ "key": "k", "effect": "x".repeat(MAX_TOKEN_BYTES + 10) }]
    }));
    let m = &r.containers[0].mounts[0];
    assert!(!m.name.contains('\u{202E}') && !m.name.contains('\u{200B}') && !m.name.contains('\u{1b}'));
    assert!(
        m.name.contains('\u{FFFD}'),
        "neutralized, not dropped: {:?}",
        m.name
    );
    assert!(m.mount_path.ends_with(TRUNCATION_MARKER), "path capped");
    assert!(m.mount_path.len() <= MAX_PATH_BYTES + TRUNCATION_MARKER.len());
    match &r.volumes[0].source {
        VolumeSourceInfo::HostPath { path, .. } => {
            assert!(
                !path.contains('\u{2066}') && !path.contains('\u{FEFF}'),
                "{path:?}"
            );
        }
        other => panic!("hostPath expected, got {other:?}"),
    }
    let effect = r.tolerations[0].effect.as_deref().unwrap_or("");
    assert!(effect.ends_with(TRUNCATION_MARKER) && effect.len() <= MAX_TOKEN_BYTES + TRUNCATION_MARKER.len());
}

// --- secret safety ----------------------------------------------------------------

#[test]
fn poison_pod_never_leaks_secret_material() {
    let doc = json!({
        "apiVersion": "v1",
        "kind": "Pod",
        "metadata": {
            "name": POD, "namespace": NS,
            "annotations": { "kubectl.kubernetes.io/last-applied-configuration": MARKER, "token": MARKER },
            "labels": { "secret": MARKER },
            "managedFields": [{ "manager": MARKER, "fieldsV1": { "f:spec": { "f:x": MARKER } } }]
        },
        "spec": {
            "containers": [{
                "name": "api",
                "image": "app:1",
                "command": ["/bin/app", MARKER],
                "args": [format!("--password={MARKER}")],
                "env": [
                    { "name": "DB_PASSWORD", "value": MARKER },
                    { "name": "URL", "value": format!("postgres://u:{MARKER}@db/x") },
                    { "name": "S", "valueFrom": { "secretKeyRef": { "name": "s", "key": "k" } } }
                ],
                "envFrom": [{ "secretRef": { "name": "all-secrets" } }],
                "lifecycle": { "preStop": { "exec": { "command": ["sh", "-c", MARKER] } } },
                "volumeMounts": [{ "name": "creds", "mountPath": "/creds", "readOnly": true }],
                "livenessProbe": { "exec": { "command": ["sh", "-c", format!("check --token {MARKER}")] } },
                "readinessProbe": { "httpGet": {
                    "path": format!("/ready?key={MARKER}"), "port": 8080,
                    "httpHeaders": [{ "name": "Authorization", "value": format!("Bearer {MARKER}") }]
                } }
            }],
            "volumes": [
                { "name": "creds", "secret": { "secretName": "creds", "items": [{ "key": MARKER, "path": MARKER }] } },
                { "name": "csi", "csi": { "driver": "d", "volumeAttributes": { "k": MARKER } } },
                { "name": "flex", "flexVolume": { "driver": "f", "options": { "k": MARKER } } },
                { "name": "token", "projected": { "sources": [{ "serviceAccountToken": { "audience": MARKER, "path": "t" } }] } },
                { "name": "repo", "gitRepo": { "repository": format!("https://u:{MARKER}@git/x") } },
                { "name": "azure", "azureFile": { "secretName": MARKER, "shareName": "s" } }
            ],
            "imagePullSecrets": [{ "name": MARKER }],
            "affinity": { "nodeAffinity": { "preferredDuringSchedulingIgnoredDuringExecution": [
                { "weight": 1, "preference": { "matchExpressions": [{ "key": MARKER, "operator": "Exists" }] } }
            ] } }
        }
    });
    let r = pod_spec_of(&serde_json::to_vec(&doc).expect("json")).expect("decodes");
    assert_eq!(r.volumes.len(), 6, "volumes are reported (by name/type)");
    assert_eq!(r.containers.len(), 1);
    let out = wire(&r);
    assert!(!out.contains(MARKER), "secret material leaked: {out}");
}

#[test]
fn huge_unread_fields_are_skipped() {
    // Fields the DTO never reads (env, args, annotations) may be huge; they
    // must not fail or slow the decode, and nothing of them is returned.
    let env: Vec<Value> = (0..20_000)
        .map(|i| json!({ "name": format!("E{i}"), "value": MARKER }))
        .collect();
    let doc = with(
        pod_json(one(
            json!({ "env": env, "args": vec![MARKER; 5_000], "volumeMounts": [{ "name": "v", "mountPath": "/v" }] }),
        )),
        json!({ "metadata": { "name": POD, "annotations": { "big": MARKER.repeat(10_000) } } }),
    );
    let bytes = serde_json::to_vec(&doc).expect("json");
    assert!(bytes.len() < MAX_POD_SPEC_BYTES);
    let r = pod_spec_of(&bytes).expect("decodes");
    assert_eq!(r.containers[0].mounts.len(), 1);
    assert!(!wire(&r).contains(MARKER));
}

#[test]
fn undecodable_bodies_are_static_errors() {
    let bodies: Vec<Vec<u8>> = vec![
        format!("not json {MARKER}").into_bytes(),
        serde_json::to_vec(&json!({ "apiVersion": "v1", "kind": "Secret", "data": { "k": MARKER } }))
            .expect("json"),
        serde_json::to_vec(&json!({ "apiVersion": "v2", "kind": "Pod", "x": MARKER })).expect("json"),
        body(json!({ "containers": [], "volumes": MARKER })),
        body(json!({ "containers": [], "tolerations": [{ "key": "k", "tolerationSeconds": MARKER }] })),
        body(
            json!({ "containers": [ctr("api", json!({ "volumeMounts": [{ "name": "v", "mountPath": 7 }] }))] }),
        ),
    ];
    for b in bodies {
        match pod_spec_of(&b) {
            Err(K8xError::K8s { code, reason, hint }) => {
                assert_eq!(code, K8sErrorCode::Unknown);
                assert_eq!(reason, "invalid pod response");
                assert!(
                    !hint.is_empty() && !hint.contains(MARKER),
                    "server bytes leaked: {hint}"
                );
            }
            other => panic!("expected static decode error, got {other:?}"),
        }
    }
}

// --- describe_pod_spec: fake API server ----------------------------------------------

struct Fake {
    port: u16,
    requests: Arc<Mutex<Vec<String>>>,
}

fn fake_server(status_line: &'static str, body: Vec<u8>) -> Fake {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&requests);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 8192];
            let n = stream.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]);
            if let Some(first) = head.lines().next()
                && let Ok(mut v) = seen.lock()
            {
                v.push(first.to_owned());
            }
            let mut response = format!(
                "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .into_bytes();
            response.extend_from_slice(&body);
            let _ = stream.write_all(&response);
            let _ = stream.flush();
        }
    });
    Fake { port, requests }
}

/// Accepts, never answers (send/headers stall).
fn hung_server() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for stream in listener.incoming().flatten() {
            held.push(stream);
        }
    });
    port
}

/// Sends 200 headers + a partial body, then stalls (body read must be bounded).
fn stalled_body_server() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 8192];
            let _ = stream.read(&mut buf);
            let _ = stream.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 100000\r\n\r\n{\"kind\":\"Pod\",\"spec\":{",
            );
            let _ = stream.flush();
            held.push(stream);
        }
    });
    port
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let client = kube::Client::try_from(kube::Config::new(uri)).expect("client");
    ClusterConnection::from_client(client, "pod-spec-test")
}

async fn run(
    conn: &ClusterConnection,
    ns: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodSpecDescribe, K8xError> {
    tokio::time::timeout(BOUND, describe_pod_spec(conn, ns, pod, timeout))
        .await
        .unwrap_or_else(|_| Err(K8xError::IpcValidation("test bound elapsed".to_owned())))
}

fn status_body(code: u16, reason: &str) -> Vec<u8> {
    serde_json::to_vec(&json!({
        "kind": "Status", "apiVersion": "v1", "status": "Failure",
        "message": format!("pods is forbidden: {MARKER}"),
        "reason": reason, "code": code
    }))
    .expect("json")
}

#[tokio::test]
async fn invalid_names_make_zero_requests() {
    let fake = fake_server("200 OK", b"{}".to_vec());
    let conn = conn_for(fake.port);
    for (ns, pod, field) in [
        ("default/secrets?", "p", "namespace"),
        ("*", "p", "namespace"),
        ("", "p", "namespace"),
        ("Default", "p", "namespace"),
        ("default", "../secrets", "pod"),
        ("default", "", "pod"),
        ("default", "p?watch=true", "pod"),
        ("default", "p/exec", "pod"),
        ("default", &"a".repeat(254), "pod"),
    ] {
        match run(&conn, ns, pod, POD_SPEC_TIMEOUT).await {
            Err(K8xError::IpcValidation(msg)) => {
                assert!(msg.starts_with(field), "message must start with `{field}`: {msg}");
            }
            other => panic!("({ns:?}, {pod:?}) expected IpcValidation, got {other:?}"),
        }
    }
    assert!(
        fake.requests.lock().expect("lock").is_empty(),
        "no request may be sent"
    );
}

#[tokio::test]
async fn gets_the_pod_once_and_reduces_it() {
    let fake = fake_server(
        "200 OK",
        body(json!({
            "containers": [ctr("api", json!({ "readinessProbe": { "tcpSocket": { "port": 8080 } } }))],
            "volumes": [{ "name": "cfg", "configMap": { "name": "app-config" } }]
        })),
    );
    let conn = conn_for(fake.port);
    let r = run(&conn, NS, POD, POD_SPEC_TIMEOUT).await.expect("pod spec ok");
    assert_eq!(r.volumes.len(), 1);
    assert_eq!(r.containers[0].name, "api");
    let reqs = fake.requests.lock().expect("lock").clone();
    assert_eq!(reqs.len(), 1, "exactly one request: {reqs:?}");
    let target = reqs[0].split(' ').nth(1).unwrap_or("");
    assert!(reqs[0].starts_with("GET "), "read-only GET: {}", reqs[0]);
    assert_eq!(
        target,
        format!("/api/v1/namespaces/{NS}/pods/{POD}"),
        "plain GET, no query"
    );
}

#[tokio::test]
async fn forbidden_maps_to_rbac_hint_without_body() {
    let fake = fake_server("403 Forbidden", status_body(403, "Forbidden"));
    let conn = conn_for(fake.port);
    match run(&conn, NS, POD, POD_SPEC_TIMEOUT).await {
        Err(e @ K8xError::K8s { .. }) => {
            let msg = e.to_string();
            assert!(!msg.contains(MARKER), "body leaked: {msg}");
            assert!(
                msg.contains("get") && msg.contains("pods") && msg.contains(NS),
                "{msg}"
            );
            match e {
                K8xError::K8s { code, .. } => assert_eq!(code, K8sErrorCode::Forbidden),
                _ => unreachable!(),
            }
        }
        other => panic!("expected K8s 403, got {other:?}"),
    }
}

#[tokio::test]
async fn not_found_maps_without_body() {
    let fake = fake_server("404 Not Found", status_body(404, "NotFound"));
    let conn = conn_for(fake.port);
    match run(&conn, NS, POD, POD_SPEC_TIMEOUT).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::NotFound);
            assert!(!reason.contains(MARKER) && !hint.contains(MARKER));
        }
        other => panic!("expected K8s 404, got {other:?}"),
    }
}

#[tokio::test]
async fn undecodable_body_is_a_static_error() {
    let fake = fake_server(
        "200 OK",
        format!("{{\"kind\":\"Pod\",\"spec\":\"{MARKER}\"}}").into_bytes(),
    );
    let conn = conn_for(fake.port);
    match run(&conn, NS, POD, POD_SPEC_TIMEOUT).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "invalid pod response");
            assert!(!hint.is_empty() && !hint.contains(MARKER), "{hint}");
        }
        other => panic!("expected static decode error, got {other:?}"),
    }
}

#[tokio::test]
async fn oversized_body_is_rejected_without_echo() {
    let mut b =
        format!("{{\"apiVersion\":\"v1\",\"kind\":\"Pod\",\"spec\":{{}},\"pad\":\"{MARKER}").into_bytes();
    b.resize(MAX_POD_SPEC_BYTES + 16, b'x');
    b.extend_from_slice(b"\"}");
    let fake = fake_server("200 OK", b);
    let conn = conn_for(fake.port);
    match run(&conn, NS, POD, POD_SPEC_TIMEOUT).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "response too large");
            assert!(!hint.is_empty() && !hint.contains(MARKER), "{hint}");
        }
        other => panic!("expected size error, got {other:?}"),
    }
}

#[tokio::test]
async fn body_exactly_at_cap_is_accepted() {
    let mut b = body(json!({ "containers": [ctr("api", json!({}))] }));
    b.resize(MAX_POD_SPEC_BYTES, b' ');
    let fake = fake_server("200 OK", b);
    let conn = conn_for(fake.port);
    let r = run(&conn, NS, POD, POD_SPEC_TIMEOUT)
        .await
        .expect("at-cap body is fine");
    assert_eq!(r.containers.len(), 1);
}

#[tokio::test]
async fn hung_server_times_out() {
    let conn = conn_for(hung_server());
    let started = Instant::now();
    match run(&conn, NS, POD, Duration::from_millis(300)).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "timeout");
            assert!(!hint.is_empty());
        }
        other => panic!("expected timeout, got {other:?}"),
    }
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "timeout must bound the call"
    );
}

#[tokio::test]
async fn stalled_body_times_out() {
    let conn = conn_for(stalled_body_server());
    let started = Instant::now();
    match run(&conn, NS, POD, Duration::from_millis(300)).await {
        Err(K8xError::K8s { code, reason, .. }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "timeout", "the body read must be inside the timeout");
        }
        other => panic!("expected timeout, got {other:?}"),
    }
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "timeout must bound the body read"
    );
}

#[test]
fn frozen_constants() {
    assert_eq!(POD_SPEC_TIMEOUT, Duration::from_secs(10));
    assert_eq!(MAX_POD_SPEC_BYTES, 4 * 1024 * 1024);
    assert_eq!(
        (
            MAX_VOLUMES,
            MAX_MOUNTS_PER_CONTAINER,
            MAX_PROJECTED_SOURCES,
            MAX_PROBE_HEADERS,
            MAX_TOLERATIONS,
            MAX_NODE_SELECTOR
        ),
        (128, 64, 16, 16, 64, 32)
    );
    assert_eq!(MAX_AFFINITY_TERMS, 64);
    assert_eq!(
        (MAX_PATH_BYTES, MAX_EXEC_NAME_BYTES, MAX_TOKEN_BYTES),
        (512, 64, 64)
    );
    assert_eq!(OTHER_VOLUME_SOURCES.len(), 20);
    assert!(OTHER_VOLUME_SOURCES.contains(&"flexVolume") && OTHER_VOLUME_SOURCES.contains(&"gitRepo"));
}

/// Real apiserver (kind): CoreDNS has a configMap volume, a projected token
/// and httpGet liveness/readiness probes. `just it "-E 'binary(pod_spec)'"`.
#[tokio::test]
async fn e2e_pod_spec_of_coredns() {
    if std::env::var("K8X_E2E").as_deref() != Ok("1") {
        return;
    }
    let conn = ClusterConnection::connect(None).await.expect("connect to kind");
    let pods: kube::Api<k8s_openapi::api::core::v1::Pod> =
        kube::Api::namespaced(conn.client().clone(), "kube-system");
    let list = pods
        .list(
            &kube::api::ListParams::default()
                .labels("k8s-app=kube-dns")
                .limit(1),
        )
        .await
        .expect("list");
    let name = list.items[0].metadata.name.clone().expect("name");
    let r = describe_pod_spec(&conn, "kube-system", &name, POD_SPEC_TIMEOUT)
        .await
        .expect("pod spec");
    assert!(
        r.volumes
            .iter()
            .any(|v| matches!(v.source, VolumeSourceInfo::ConfigMap { .. }))
    );
    assert!(r.volumes.iter().any(|v| matches!(
        &v.source,
        VolumeSourceInfo::Projected { sources }
            if sources.iter().any(|s| matches!(s, ProjectedSourceInfo::ServiceAccountToken { .. }))
    )));
    let c = &r.containers[0];
    assert!(matches!(
        c.liveness.as_ref().map(|p| &p.handler),
        Some(ProbeHandler::HttpGet { .. })
    ));
    assert!(matches!(
        c.readiness.as_ref().map(|p| &p.handler),
        Some(ProbeHandler::HttpGet { .. })
    ));
    assert!(!c.mounts.is_empty());
    assert!(!r.tolerations.is_empty());
}
