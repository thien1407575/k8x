//! CS-08b-2 wire-contract test — `resource_describe_pod_spec` payload shape
//! (openspec/changes/cs-08b-2-pod-spec/design.md §Frozen interfaces).
//!
//! Lives in `k8x-core` because `k8x-app` has no test targets (tauri#14580).
//! The command reuses `validate_describe_args` (CS-08a, tested in
//! `wire_describe.rs`) — no new boundary validator.

use k8x_kube::describe::KeyValue;
use k8x_kube::log_stream::ContainerKind;
use k8x_kube::pod_spec::{
    AffinitySummary, ContainerSpecInfo, PodSpecDescribe, ProbeHandler, ProbeInfo, ProjectedSourceInfo,
    TolerationInfo, VolumeInfo, VolumeMountInfo, VolumeSourceInfo,
};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

fn s(v: &str) -> String {
    v.to_owned()
}

fn vol(name: &str, source: VolumeSourceInfo) -> VolumeInfo {
    VolumeInfo {
        name: s(name),
        source,
    }
}

fn probe(handler: ProbeHandler) -> ProbeInfo {
    ProbeInfo {
        handler,
        initial_delay_secs: 5,
        timeout_secs: 1,
        period_secs: 10,
        success_threshold: 1,
        failure_threshold: 3,
    }
}

#[test]
fn pod_spec_describe_wire_shape() {
    assert_specta_type::<PodSpecDescribe>();
    let sample = PodSpecDescribe {
        volumes: vec![
            vol(
                "tls",
                VolumeSourceInfo::Secret {
                    secret_name: Some(s("api-tls")),
                    optional: false,
                },
            ),
            vol(
                "cfg",
                VolumeSourceInfo::ConfigMap {
                    name: Some(s("app-config")),
                    optional: true,
                },
            ),
            vol(
                "token",
                VolumeSourceInfo::Projected {
                    sources: vec![
                        ProjectedSourceInfo::ServiceAccountToken {
                            expiration_seconds: Some(3607),
                        },
                        ProjectedSourceInfo::Secret {
                            name: Some(s("s1")),
                            optional: false,
                        },
                        ProjectedSourceInfo::ConfigMap {
                            name: None,
                            optional: false,
                        },
                        ProjectedSourceInfo::DownwardApi,
                        ProjectedSourceInfo::Other {
                            kind: s("clusterTrustBundle"),
                        },
                        ProjectedSourceInfo::Unknown,
                    ],
                },
            ),
            vol(
                "data",
                VolumeSourceInfo::PersistentVolumeClaim {
                    claim_name: s("checkout-data"),
                    read_only: true,
                },
            ),
            vol(
                "scratch",
                VolumeSourceInfo::EmptyDir {
                    medium: Some(s("Memory")),
                    size_limit: Some(s("256Mi")),
                },
            ),
            vol(
                "host",
                VolumeSourceInfo::HostPath {
                    path: s("/var/log"),
                    host_path_type: None,
                },
            ),
            vol("podinfo", VolumeSourceInfo::DownwardApi),
            vol(
                "csi",
                VolumeSourceInfo::Csi {
                    driver: s("secrets-store.csi.k8s.io"),
                    read_only: true,
                    node_publish_secret_name: Some(s("csi-creds")),
                },
            ),
            vol(
                "eph",
                VolumeSourceInfo::Ephemeral {
                    storage_class: Some(s("fast")),
                },
            ),
            vol(
                "share",
                VolumeSourceInfo::Nfs {
                    server: s("nfs.local"),
                    path: s("/exports"),
                    read_only: false,
                },
            ),
            vol(
                "flex",
                VolumeSourceInfo::Other {
                    kind: s("flexVolume"),
                },
            ),
            vol("weird", VolumeSourceInfo::Unknown),
        ],
        containers: vec![
            ContainerSpecInfo {
                name: s("api"),
                kind: ContainerKind::Main,
                mounts: vec![VolumeMountInfo {
                    name: s("cfg"),
                    mount_path: s("/etc/app"),
                    sub_path: Some(s("app.yaml")),
                    read_only: true,
                }],
                liveness: Some(probe(ProbeHandler::HttpGet {
                    scheme: s("HTTP"),
                    host: None,
                    port: s("8080"),
                    path: s("/healthz"),
                    headers: vec![s("Authorization")],
                })),
                readiness: Some(probe(ProbeHandler::TcpSocket {
                    host: Some(s("localhost")),
                    port: s("http"),
                })),
                startup: Some(probe(ProbeHandler::Exec {
                    command: Some(s("sh")),
                })),
            },
            ContainerSpecInfo {
                name: s("migrate"),
                kind: ContainerKind::Init,
                mounts: vec![],
                liveness: Some(probe(ProbeHandler::Grpc {
                    port: 9090,
                    service: None,
                })),
                readiness: Some(probe(ProbeHandler::Unknown)),
                startup: None,
            },
        ],
        tolerations: vec![TolerationInfo {
            key: Some(s("node.kubernetes.io/not-ready")),
            operator: Some(s("Exists")),
            value: None,
            effect: Some(s("NoExecute")),
            toleration_seconds: Some(300),
        }],
        node_selector: vec![KeyValue {
            key: s("kubernetes.io/os"),
            value: s("linux"),
        }],
        affinity: Some(AffinitySummary {
            node_required_terms: 1,
            node_preferred_terms: 0,
            pod_affinity_required: 0,
            pod_affinity_preferred: 0,
            pod_anti_affinity_required: 0,
            pod_anti_affinity_preferred: 2,
        }),
        truncated: true,
    };
    let timing = |handler: serde_json::Value| {
        json!({
            "handler": handler,
            "initialDelaySecs": 5, "timeoutSecs": 1, "periodSecs": 10,
            "successThreshold": 1, "failureThreshold": 3
        })
    };
    assert_eq!(
        serde_json::to_value(sample).expect("ser"),
        json!({
            "volumes": [
                { "name": "tls", "source": { "type": "secret", "secretName": "api-tls", "optional": false } },
                { "name": "cfg", "source": { "type": "configMap", "name": "app-config", "optional": true } },
                { "name": "token", "source": { "type": "projected", "sources": [
                    { "type": "serviceAccountToken", "expirationSeconds": 3607 },
                    { "type": "secret", "name": "s1", "optional": false },
                    { "type": "configMap", "name": null, "optional": false },
                    { "type": "downwardApi" },
                    { "type": "other", "kind": "clusterTrustBundle" },
                    { "type": "unknown" }
                ] } },
                { "name": "data", "source": { "type": "persistentVolumeClaim", "claimName": "checkout-data", "readOnly": true } },
                { "name": "scratch", "source": { "type": "emptyDir", "medium": "Memory", "sizeLimit": "256Mi" } },
                { "name": "host", "source": { "type": "hostPath", "path": "/var/log", "hostPathType": null } },
                { "name": "podinfo", "source": { "type": "downwardApi" } },
                { "name": "csi", "source": { "type": "csi", "driver": "secrets-store.csi.k8s.io", "readOnly": true, "nodePublishSecretName": "csi-creds" } },
                { "name": "eph", "source": { "type": "ephemeral", "storageClass": "fast" } },
                { "name": "share", "source": { "type": "nfs", "server": "nfs.local", "path": "/exports", "readOnly": false } },
                { "name": "flex", "source": { "type": "other", "kind": "flexVolume" } },
                { "name": "weird", "source": { "type": "unknown" } }
            ],
            "containers": [
                {
                    "name": "api",
                    "kind": "main",
                    "mounts": [{ "name": "cfg", "mountPath": "/etc/app", "subPath": "app.yaml", "readOnly": true }],
                    "liveness": timing(json!({ "type": "httpGet", "scheme": "HTTP", "host": null, "port": "8080", "path": "/healthz", "headers": ["Authorization"] })),
                    "readiness": timing(json!({ "type": "tcpSocket", "host": "localhost", "port": "http" })),
                    "startup": timing(json!({ "type": "exec", "command": "sh" }))
                },
                {
                    "name": "migrate",
                    "kind": "init",
                    "mounts": [],
                    "liveness": timing(json!({ "type": "grpc", "port": 9090, "service": null })),
                    "readiness": timing(json!({ "type": "unknown" })),
                    "startup": null
                }
            ],
            "tolerations": [{ "key": "node.kubernetes.io/not-ready", "operator": "Exists", "value": null, "effect": "NoExecute", "tolerationSeconds": 300 }],
            "nodeSelector": [{ "key": "kubernetes.io/os", "value": "linux" }],
            "affinity": {
                "nodeRequiredTerms": 1, "nodePreferredTerms": 0,
                "podAffinityRequired": 0, "podAffinityPreferred": 0,
                "podAntiAffinityRequired": 0, "podAntiAffinityPreferred": 2
            },
            "truncated": true
        })
    );
}
