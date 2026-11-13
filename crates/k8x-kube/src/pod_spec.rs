//! Pod spec details for the Inspector (CS-08b-2, Zone B): volumes,
//! volumeMounts, probes, tolerations, nodeSelector and an affinity summary.
//!
//! Read-only `GET pod` through the existing [`ClusterConnection`] client (no
//! custom auth, DECISIONS #29), reduced to a **bounded, sanitized** wire DTO
//! ([`PodSpecDescribe`]) — separate from CS-08a's [`crate::describe::PodDescribe`]
//! (whose acceptance tests pin its exact shape). The pod object is
//! **untrusted cluster data**.
//!
//! Contract (openspec/changes/cs-08b-2-pod-spec/design.md §Rust — frozen;
//! acceptance tests `crates/k8x-kube/tests/pod_spec.rs`,
//! `crates/k8x-core/tests/wire_pod_spec.rs`):
//!
//! - [`pod_spec_of`] (pure): decodes ONE pod JSON document and reduces it.
//!   - **Decode is narrow and bounded** (CS-H1/H1c rules): `k8s_openapi::serde_json`
//!     into private `Raw*` structs that declare ONLY the fields the DTO reads;
//!     every other field is drained by serde (`IgnoredAny`) and never becomes
//!     a `String`/`Vec` — in particular env, `command`/`args` beyond `argv[0]`,
//!     probe header VALUES, `csi.volumeAttributes`, `flexVolume.options`,
//!     `serviceAccountToken.audience`/`path`, secret/configMap `items`,
//!     annotations and `managedFields` are never decoded. No
//!     `serde_json::Value`, no full `k8s_openapi::Pod`. Every array is capped
//!     DURING deserialization (elements past the cap are drained with
//!     `IgnoredAny` and set `truncated`); maps likewise (nodeSelector).
//!   - `kind` / `apiVersion`, when present, must be `Pod` / `v1`; any
//!     malformed JSON, wrong `kind`/`apiVersion` or a READ field with a wrong
//!     type → `K8s { Unknown, reason: "invalid pod response", hint }` (static,
//!     never server text). A missing `spec` → empty DTO.
//!   - Every string that leaves this module went through
//!     [`crate::describe::sanitize_text`] (shared character policy, byte cap
//!     and [`crate::describe::TRUNCATION_MARKER`]) with the cap listed below;
//!     probe `host` goes through [`crate::events::sanitize_event_text`]
//!     (URL userinfo masked). Empty strings → `None` for `Option` fields.
//!   - **volumes** (spec order, ≤ [`MAX_VOLUMES`]): `name` + ONE
//!     [`VolumeSourceInfo`], picked in this order: `secret` → `configMap` →
//!     `projected` → `persistentVolumeClaim` → `emptyDir` → `hostPath` →
//!     `downwardAPI` → `csi` → `ephemeral` → `nfs` → the first present key of
//!     [`OTHER_VOLUME_SOURCES`] (→ `Other { kind }`, `kind` = that static
//!     name, never the raw key) → `Unknown`. Secret / configMap / PVC / CSI
//!     node-publish secret → NAMES only; never a Secret object read.
//!     `projected.sources` ≤ [`MAX_PROJECTED_SOURCES`];
//!     `serviceAccountToken` → `expirationSeconds` only (`u32`, negative → 0,
//!     saturating); `clusterTrustBundle` / `podCertificate` → `Other { kind }`.
//!   - **containers** (main (spec order) → init → ephemeral; one shared cap
//!     [`crate::describe::MAX_DESCRIBE_CONTAINERS`]): `mounts` (spec order,
//!     ≤ [`MAX_MOUNTS_PER_CONTAINER`]; `subPath` else `subPathExpr`;
//!     `readOnly` absent → false); `liveness`/`readiness`/`startup` probes
//!     for main and init containers (ephemeral → always `None`).
//!   - **probes:** handler picked `exec` → `httpGet` → `tcpSocket` → `grpc`
//!     → `Unknown`. `exec.command` → ONLY the basename of `argv[0]` (after the
//!     last `/` or `\`), kept only when it matches `[A-Za-z0-9._+-]{1,64}`
//!     ([`MAX_EXEC_NAME_BYTES`]), else `None`; never any other argv.
//!     `httpGet`: `scheme` absent → `"HTTP"`; `path` cut at the first `?` or
//!     `#` on the RAW string (query/fragment never kept), absent → `"/"`,
//!     cap [`MAX_PATH_BYTES`]; `host` (absent/empty → `None`) through
//!     `sanitize_event_text`; `port` IntOrString → decimal / name string;
//!     `httpHeaders` → header NAMES only (≤ [`MAX_PROBE_HEADERS`]), values
//!     never decoded. `tcpSocket`: host + port. `grpc`: port + service.
//!     Timing: absent → Kubernetes defaults (`initialDelaySeconds` 0,
//!     `timeoutSeconds` 1, `periodSeconds` 10, `successThreshold` 1,
//!     `failureThreshold` 3); negative → 0.
//!   - **tolerations** (spec order, ≤ [`MAX_TOLERATIONS`]): key / operator /
//!     value / effect (empty → `None`), `tolerationSeconds` (`u32`, negative
//!     → 0, saturating). Taint values are not secrets (kubectl shows them).
//!   - **nodeSelector**: sorted by key, ≤ [`MAX_NODE_SELECTOR`]; values are
//!     NOT redacted (scheduling labels, kubectl shows them).
//!   - **affinity**: counts only ([`AffinitySummary`]); each count capped at
//!     [`MAX_AFFINITY_TERMS`] (over → the cap + `truncated`); `None` when
//!     `spec.affinity` is absent or every count is 0. Term contents are never
//!     decoded.
//!   - `truncated` = any list/map/count cap above dropped entries.
//! - [`describe_pod_spec`]: names validated BEFORE any request (namespace =
//!   DNS-1123 label, pod = DNS-1123 subdomain) →
//!   [`K8xError::IpcValidation`] whose message starts with the field name
//!   (`namespace` / `pod`); then ONE `GET /api/v1/namespaces/<ns>/pods/<pod>`
//!   sent through the k8x capped path (`discovery::fetch_capped`,
//!   `CappedGet::Get`): 2xx body ≤ [`MAX_POD_SPEC_BYTES`], 4xx/5xx body ≤
//!   64 KiB, classified by HTTP status — kube-client never sees or logs these
//!   bodies (NOT `Api::get`, NOT `Client::request`). One
//!   `tokio::time::timeout(timeout, …)` bounds send **and** body read.
//!   Errors (static): elapsed → `K8s { Unknown, "timeout" }`; body over cap →
//!   `K8s { Unknown, "response too large" }`; body read failure / request
//!   build failure / undecodable body → `K8s { Unknown, "invalid pod
//!   response" }`; API/transport → `map_kube_error(err, "get", "pods",
//!   Some(namespace))`.
//!
//! k8x never logs or writes here, and no Secret is ever read.

use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use serde::Serialize;

use crate::client::ClusterConnection;
use crate::describe::KeyValue;
use crate::log_stream::ContainerKind;
use crate::logs::{is_dns1123_label, is_dns1123_subdomain};

/// Bound for send + body read of [`describe_pod_spec`].
pub const POD_SPEC_TIMEOUT: Duration = Duration::from_secs(10);
/// Hard cap on the pod body (bytes). etcd stores ≤ ~1.5 MiB per object in
/// protobuf; its JSON rendering can be larger — 4 MiB leaves headroom.
pub const MAX_POD_SPEC_BYTES: usize = 4 * 1024 * 1024;

/// List caps (each sets [`PodSpecDescribe::truncated`] when hit).
pub const MAX_VOLUMES: usize = 128;
pub const MAX_MOUNTS_PER_CONTAINER: usize = 64;
pub const MAX_PROJECTED_SOURCES: usize = 16;
pub const MAX_PROBE_HEADERS: usize = 16;
pub const MAX_TOLERATIONS: usize = 64;
pub const MAX_NODE_SELECTOR: usize = 32;
/// Cap of each affinity term count.
pub const MAX_AFFINITY_TERMS: u32 = 64;

/// Byte caps (before the truncation marker).
pub const MAX_PATH_BYTES: usize = 512;
/// `exec` basename: longer (or any char outside `[A-Za-z0-9._+-]`) → `None`.
pub const MAX_EXEC_NAME_BYTES: usize = 64;
/// Short tokens: port names, scheme, operator, effect, medium, quantities.
pub const MAX_TOKEN_BYTES: usize = 64;

/// Volume source keys reported as `Other { kind }` (static names — the raw
/// key is never echoed), checked in this order.
pub const OTHER_VOLUME_SOURCES: &[&str] = &[
    "awsElasticBlockStore",
    "azureDisk",
    "azureFile",
    "cephfs",
    "cinder",
    "fc",
    "flexVolume",
    "flocker",
    "gcePersistentDisk",
    "gitRepo",
    "glusterfs",
    "image",
    "iscsi",
    "photonPersistentDisk",
    "portworxVolume",
    "quobyte",
    "rbd",
    "scaleIO",
    "storageos",
    "vsphereVolume",
];

/// Inspector pod-spec payload. Wire type (`resource_describe_pod_spec`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodSpecDescribe {
    /// Spec order, ≤ [`MAX_VOLUMES`].
    pub volumes: Vec<VolumeInfo>,
    /// main → init → ephemeral, ≤ `MAX_DESCRIBE_CONTAINERS` (shared).
    pub containers: Vec<ContainerSpecInfo>,
    /// Spec order, ≤ [`MAX_TOLERATIONS`].
    pub tolerations: Vec<TolerationInfo>,
    /// Sorted by key, ≤ [`MAX_NODE_SELECTOR`].
    pub node_selector: Vec<KeyValue>,
    /// `None` when absent or every count is 0.
    pub affinity: Option<AffinitySummary>,
    /// Any cap dropped entries.
    pub truncated: bool,
}

/// One pod volume.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VolumeInfo {
    pub name: String,
    pub source: VolumeSourceInfo,
}

/// Volume source — references/names only, never data. Wire: tagged `type`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum VolumeSourceInfo {
    Secret {
        #[serde(rename = "secretName")]
        secret_name: Option<String>,
        optional: bool,
    },
    ConfigMap {
        name: Option<String>,
        optional: bool,
    },
    Projected {
        /// ≤ [`MAX_PROJECTED_SOURCES`].
        sources: Vec<ProjectedSourceInfo>,
    },
    PersistentVolumeClaim {
        #[serde(rename = "claimName")]
        claim_name: String,
        #[serde(rename = "readOnly")]
        read_only: bool,
    },
    EmptyDir {
        medium: Option<String>,
        #[serde(rename = "sizeLimit")]
        size_limit: Option<String>,
    },
    /// Security-relevant: the UI flags it (text + icon).
    HostPath {
        path: String,
        #[serde(rename = "hostPathType")]
        host_path_type: Option<String>,
    },
    DownwardApi,
    /// `volumeAttributes` are never returned (may carry secrets).
    Csi {
        driver: String,
        #[serde(rename = "readOnly")]
        read_only: bool,
        #[serde(rename = "nodePublishSecretName")]
        node_publish_secret_name: Option<String>,
    },
    Ephemeral {
        #[serde(rename = "storageClass")]
        storage_class: Option<String>,
    },
    Nfs {
        server: String,
        path: String,
        #[serde(rename = "readOnly")]
        read_only: bool,
    },
    /// One of [`OTHER_VOLUME_SOURCES`] (static name).
    Other {
        kind: String,
    },
    /// No recognised source.
    Unknown,
}

/// One `projected` source — type + reference name only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ProjectedSourceInfo {
    /// Audience / path never returned.
    ServiceAccountToken {
        #[serde(rename = "expirationSeconds")]
        expiration_seconds: Option<u32>,
    },
    Secret {
        name: Option<String>,
        optional: bool,
    },
    ConfigMap {
        name: Option<String>,
        optional: bool,
    },
    DownwardApi,
    /// `clusterTrustBundle` / `podCertificate` (static name).
    Other {
        kind: String,
    },
    Unknown,
}

/// Mounts + probes of one container.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContainerSpecInfo {
    pub name: String,
    pub kind: ContainerKind,
    /// Spec order, ≤ [`MAX_MOUNTS_PER_CONTAINER`].
    pub mounts: Vec<VolumeMountInfo>,
    pub liveness: Option<ProbeInfo>,
    pub readiness: Option<ProbeInfo>,
    pub startup: Option<ProbeInfo>,
}

/// One `volumeMount`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VolumeMountInfo {
    pub name: String,
    /// [`MAX_PATH_BYTES`].
    pub mount_path: String,
    /// `subPath`, else `subPathExpr`.
    pub sub_path: Option<String>,
    pub read_only: bool,
}

/// One probe: handler + timing (Kubernetes defaults applied).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProbeInfo {
    pub handler: ProbeHandler,
    pub initial_delay_secs: u32,
    pub timeout_secs: u32,
    pub period_secs: u32,
    pub success_threshold: u32,
    pub failure_threshold: u32,
}

/// Probe handler. Wire: tagged `type`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ProbeHandler {
    /// Basename of `argv[0]` only (allow-listed chars), never other argv.
    Exec {
        command: Option<String>,
    },
    /// Path without query/fragment; header NAMES only.
    HttpGet {
        scheme: String,
        host: Option<String>,
        port: String,
        path: String,
        headers: Vec<String>,
    },
    TcpSocket {
        host: Option<String>,
        port: String,
    },
    Grpc {
        port: i32,
        service: Option<String>,
    },
    Unknown,
}

/// One toleration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TolerationInfo {
    pub key: Option<String>,
    pub operator: Option<String>,
    pub value: Option<String>,
    pub effect: Option<String>,
    pub toleration_seconds: Option<u32>,
}

/// Affinity term counts (contents never decoded), each ≤ [`MAX_AFFINITY_TERMS`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AffinitySummary {
    /// `nodeAffinity.requiredDuringScheduling….nodeSelectorTerms`.
    pub node_required_terms: u32,
    pub node_preferred_terms: u32,
    pub pod_affinity_required: u32,
    pub pod_affinity_preferred: u32,
    pub pod_anti_affinity_required: u32,
    pub pod_anti_affinity_preferred: u32,
}

/// Decode + reduce one pod JSON document (module contract).
///
/// # Errors
/// `K8s { Unknown, "invalid pod response" }` (static) when the body is not a
/// decodable `v1` `Pod`.
pub fn pod_spec_of(body: &[u8]) -> Result<PodSpecDescribe, K8xError> {
    // CS-08b-2 [red] stub — implementer replaces the body (bounded narrow
    // decode + reduction per the module contract).
    let _ = body;
    Ok(PodSpecDescribe {
        volumes: Vec::new(),
        containers: Vec::new(),
        tolerations: Vec::new(),
        node_selector: Vec::new(),
        affinity: None,
        truncated: false,
    })
}

/// `GET` the pod (capped) and reduce its spec, bounded by `timeout`.
///
/// # Errors
/// [`K8xError::IpcValidation`] for invalid names (before any request);
/// `K8s { Unknown, "timeout" | "response too large" | "invalid pod response" }`;
/// mapped API/transport errors (no body).
pub async fn describe_pod_spec(
    conn: &ClusterConnection,
    namespace: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodSpecDescribe, K8xError> {
    if !is_dns1123_label(namespace) {
        return Err(invalid_name(
            "namespace",
            namespace,
            "a DNS-1123 label (lowercase letters/digits or '-', start/end alphanumeric, max 63 chars)",
        ));
    }
    if !is_dns1123_subdomain(pod) {
        return Err(invalid_name(
            "pod",
            pod,
            "a DNS-1123 subdomain (lowercase letters/digits, '-' or '.', labels start/end alphanumeric, max 253 chars)",
        ));
    }
    // CS-08b-2 [red] stub — implementer: ONE capped GET through
    // `crate::discovery::fetch_capped(.., CappedGet::Get(pod), None,
    // MAX_POD_SPEC_BYTES)` inside one `tokio::time::timeout`, then
    // `pod_spec_of`. No request is sent by the stub.
    let _ = (conn, timeout);
    Err(K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "CS-08b-2 stub".to_owned(),
    })
}

/// Validation error naming the field first; echoes only an escaped, capped
/// preview of the caller's own input (never cluster data).
fn invalid_name(field: &str, value: &str, rule: &str) -> K8xError {
    let preview: String = value.chars().take(64).flat_map(char::escape_default).collect();
    K8xError::IpcValidation(format!("{field} \"{preview}\" is invalid: must be {rule}"))
}
