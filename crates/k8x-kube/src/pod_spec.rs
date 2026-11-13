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

use std::collections::BTreeMap;
use std::marker::PhantomData;
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use serde::de::{self, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::describe::{KeyValue, MAX_DESCRIBE_CONTAINERS, MAX_NAME_BYTES, MAX_QUANTITY_BYTES, sanitize_text};
use crate::discovery::{CappedGet, FetchError, fetch_capped};
use crate::error::map_kube_error;
use crate::events::sanitize_event_text;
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
    let raw: RawPod = k8s_openapi::serde_json::from_slice(body).map_err(|_| invalid_pod_response())?;
    if raw.kind.as_deref().is_some_and(|k| k != "Pod")
        || raw.api_version.as_deref().is_some_and(|v| v != "v1")
    {
        return Err(invalid_pod_response());
    }
    let Some(spec) = raw.spec else {
        return Ok(PodSpecDescribe {
            volumes: Vec::new(),
            containers: Vec::new(),
            tolerations: Vec::new(),
            node_selector: Vec::new(),
            affinity: None,
            truncated: false,
        });
    };

    let mut truncated = false;

    truncated |= spec.volumes.overflow;
    let volumes = spec
        .volumes
        .items
        .into_iter()
        .map(|v| reduce_volume(v, &mut truncated))
        .collect();

    // One shared container cap across main → init → ephemeral (spec order).
    let mut containers: Vec<ContainerSpecInfo> = Vec::new();
    for (list, kind) in [
        (spec.containers, ContainerKind::Main),
        (spec.init_containers, ContainerKind::Init),
        (spec.ephemeral_containers, ContainerKind::Ephemeral),
    ] {
        truncated |= list.overflow;
        for c in list.items {
            if containers.len() >= MAX_DESCRIBE_CONTAINERS {
                truncated = true;
                break;
            }
            containers.push(reduce_container(c, kind, &mut truncated));
        }
    }

    truncated |= spec.tolerations.overflow;
    let tolerations = spec
        .tolerations
        .items
        .into_iter()
        .map(reduce_toleration)
        .collect();

    truncated |= spec.node_selector.overflow;
    let node_selector = spec
        .node_selector
        .entries
        .into_iter()
        .map(|(key, value)| KeyValue {
            key: sanitize_text(&key, MAX_NAME_BYTES),
            value: sanitize_text(&value, MAX_NAME_BYTES),
        })
        .collect();

    let affinity = reduce_affinity(spec.affinity, &mut truncated);

    Ok(PodSpecDescribe {
        volumes,
        containers,
        tolerations,
        node_selector,
        affinity,
        truncated,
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
    // ONE plain GET (no query, no subresource) through the k8x capped path;
    // kube-client never sees or logs the body. One timeout bounds send AND
    // body read AND decode.
    let path = format!("/api/v1/namespaces/{namespace}/pods");
    let run = async {
        let body = fetch_capped(
            conn.client(),
            &path,
            CappedGet::Get(pod),
            None,
            MAX_POD_SPEC_BYTES,
        )
        .await
        .map_err(|err| match err {
            FetchError::Kube(kube::Error::BuildRequest(_)) | FetchError::Read => invalid_pod_response(),
            FetchError::Kube(err) => map_kube_error(&err, "get", "pods", Some(namespace)),
            FetchError::TooLarge => pod_spec_too_large(),
        })?;
        pod_spec_of(&body)
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| pod_spec_timeout())?
}

// ---------------------------------------------------------------------------
// Narrow bounded decode (CS-H1/H1c rules). The `Raw*` structs declare ONLY
// the fields the DTO reads — every other field (env, command/args, probe
// header values, csi.volumeAttributes, flexVolume.options, token audience,
// secret/configMap items, annotations, managedFields, …) is drained by serde
// and never becomes a String/Vec. Arrays are capped DURING deserialization;
// the nodeSelector map keeps only the smallest MAX_NODE_SELECTOR keys;
// affinity terms are only counted; exec.command keeps only argv[0].
// ---------------------------------------------------------------------------

/// A `Vec` whose length is capped while deserializing: elements beyond `CAP`
/// are drained with `IgnoredAny` (no allocation, no decode — even a mistyped
/// element cannot fail the document) and flagged as `overflow`.
struct BoundedVec<T, const CAP: usize> {
    items: Vec<T>,
    overflow: bool,
}

impl<T, const CAP: usize> Default for BoundedVec<T, CAP> {
    fn default() -> Self {
        Self {
            items: Vec::new(),
            overflow: false,
        }
    }
}

impl<'de, T: Deserialize<'de>, const CAP: usize> Deserialize<'de> for BoundedVec<T, CAP> {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(BoundedVecVisitor::<T, CAP>(PhantomData))
    }
}

struct BoundedVecVisitor<T, const CAP: usize>(PhantomData<T>);

impl<'de, T: Deserialize<'de>, const CAP: usize> Visitor<'de> for BoundedVecVisitor<T, CAP> {
    type Value = BoundedVec<T, CAP>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an array of at most {CAP} elements")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut items = Vec::new();
        let mut overflow = false;
        loop {
            if items.len() >= CAP {
                // Overflow only when an element actually exists beyond the cap
                // (exactly CAP elements is a full, non-truncated collection).
                if seq.next_element::<IgnoredAny>()?.is_some() {
                    overflow = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                }
                break;
            }
            match seq.next_element::<T>()? {
                Some(item) => items.push(item),
                None => break,
            }
        }
        Ok(BoundedVec { items, overflow })
    }
}

/// nodeSelector: keeps the smallest [`MAX_NODE_SELECTOR`] keys in byte order,
/// whatever the document order. At most `MAX_NODE_SELECTOR + 1` entries are
/// live at any time (a larger key is dropped, the largest kept key is evicted
/// when a smaller one arrives); `overflow` when the document had more keys.
#[derive(Default)]
struct NodeSelectorMap {
    entries: BTreeMap<String, String>,
    overflow: bool,
}

impl<'de> Deserialize<'de> for NodeSelectorMap {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(NodeSelectorVisitor)
    }
}

struct NodeSelectorVisitor;

impl<'de> Visitor<'de> for NodeSelectorVisitor {
    type Value = NodeSelectorMap;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a nodeSelector map of at most {MAX_NODE_SELECTOR} keys")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut entries: BTreeMap<String, String> = BTreeMap::new();
        while let Some(key) = map.next_key::<String>()? {
            let value = map.next_value::<String>()?;
            if entries.len() < MAX_NODE_SELECTOR + 1 {
                entries.insert(key, value);
            } else if entries
                .last_key_value()
                .is_some_and(|(largest, _)| key < *largest)
            {
                entries.pop_last();
                entries.insert(key, value);
            }
            // Else: the key is larger than every kept key — dropped.
        }
        let overflow = entries.len() > MAX_NODE_SELECTOR;
        if overflow {
            entries.pop_last();
        }
        Ok(NodeSelectorMap { entries, overflow })
    }
}

/// Affinity term list: counted only (contents drained with `IgnoredAny`),
/// saturating at [`MAX_AFFINITY_TERMS`].
#[derive(Default)]
struct TermCount {
    count: u32,
    overflow: bool,
}

impl<'de> Deserialize<'de> for TermCount {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(TermCountVisitor)
    }
}

struct TermCountVisitor;

impl<'de> Visitor<'de> for TermCountVisitor {
    type Value = TermCount;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an array of affinity terms")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut count = 0u32;
        let mut overflow = false;
        while seq.next_element::<IgnoredAny>()?.is_some() {
            if count < MAX_AFFINITY_TERMS {
                count += 1;
            } else {
                overflow = true;
            }
        }
        Ok(TermCount { count, overflow })
    }
}

/// `exec.command`: ONLY the first element is decoded; the rest of argv is
/// drained with `IgnoredAny` (may carry tokens/passwords — never collected).
#[derive(Default)]
struct ExecArgv(Option<String>);

impl<'de> Deserialize<'de> for ExecArgv {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(ExecArgvVisitor)
    }
}

struct ExecArgvVisitor;

impl<'de> Visitor<'de> for ExecArgvVisitor {
    type Value = ExecArgv;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an exec command array")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let first = seq.next_element::<String>()?;
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        Ok(ExecArgv(first))
    }
}

/// Probe port (k8s IntOrString): decimal number or name string.
#[derive(Default)]
struct Port(String);

impl<'de> Deserialize<'de> for Port {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(PortVisitor)
    }
}

struct PortVisitor;

impl<'de> Visitor<'de> for PortVisitor {
    type Value = Port;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a port number or name")
    }

    fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E> {
        Ok(Port(v.to_string()))
    }

    fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E> {
        Ok(Port(v.to_string()))
    }

    fn visit_str<E>(self, v: &str) -> Result<Self::Value, E> {
        Ok(Port(v.to_owned()))
    }
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawPod {
    kind: Option<String>,
    api_version: Option<String>,
    spec: Option<RawSpec>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawSpec {
    volumes: BoundedVec<RawVolume, MAX_VOLUMES>,
    containers: BoundedVec<RawContainer, MAX_DESCRIBE_CONTAINERS>,
    init_containers: BoundedVec<RawContainer, MAX_DESCRIBE_CONTAINERS>,
    ephemeral_containers: BoundedVec<RawContainer, MAX_DESCRIBE_CONTAINERS>,
    tolerations: BoundedVec<RawToleration, MAX_TOLERATIONS>,
    node_selector: NodeSelectorMap,
    affinity: Option<RawAffinity>,
}

/// One volume. Manual map visitor: the recognised sources decode into narrow
/// structs; [`OTHER_VOLUME_SOURCES`] keys are presence-only (their values —
/// `flexVolume.options`, `gitRepo.repository`, `azureFile.secretName`, … —
/// are drained, never decoded); every other key is drained.
#[derive(Default)]
struct RawVolume {
    name: String,
    secret: Option<RawSecretVolume>,
    config_map: Option<RawConfigMapVolume>,
    projected: Option<RawProjected>,
    persistent_volume_claim: Option<RawPvc>,
    empty_dir: Option<RawEmptyDir>,
    host_path: Option<RawHostPath>,
    downward_api: bool,
    csi: Option<RawCsi>,
    ephemeral: Option<RawEphemeral>,
    nfs: Option<RawNfs>,
    /// Smallest index into [`OTHER_VOLUME_SOURCES`] seen (constant order).
    other: Option<usize>,
}

impl<'de> Deserialize<'de> for RawVolume {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(RawVolumeVisitor)
    }
}

struct RawVolumeVisitor;

impl<'de> Visitor<'de> for RawVolumeVisitor {
    type Value = RawVolume;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a pod volume object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut out = RawVolume::default();
        while let Some(key) = map.next_key::<&str>()? {
            match key {
                "name" => out.name = map.next_value()?,
                "secret" => out.secret = map.next_value()?,
                "configMap" => out.config_map = map.next_value()?,
                "projected" => out.projected = map.next_value()?,
                "persistentVolumeClaim" => out.persistent_volume_claim = map.next_value()?,
                "emptyDir" => out.empty_dir = map.next_value()?,
                "hostPath" => out.host_path = map.next_value()?,
                "downwardAPI" => out.downward_api = map.next_value::<Option<IgnoredAny>>()?.is_some(),
                "csi" => out.csi = map.next_value()?,
                "ephemeral" => out.ephemeral = map.next_value()?,
                "nfs" => out.nfs = map.next_value()?,
                _ => {
                    if let Some(idx) = OTHER_VOLUME_SOURCES.iter().position(|k| *k == key) {
                        if map.next_value::<Option<IgnoredAny>>()?.is_some() {
                            out.other = Some(out.other.map_or(idx, |prev| prev.min(idx)));
                        }
                    } else {
                        map.next_value::<IgnoredAny>()?;
                    }
                }
            }
        }
        Ok(out)
    }
}

/// `secret` volume source — NAME only (`items`/`defaultMode` never declared).
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawSecretVolume {
    secret_name: Option<String>,
    optional: bool,
}

/// `configMap` volume source — NAME only (`items` never declared).
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawConfigMapVolume {
    name: Option<String>,
    optional: bool,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawProjected {
    sources: BoundedVec<RawProjectedSource, MAX_PROJECTED_SOURCES>,
}

/// One projected source — type + reference name only. `serviceAccountToken`
/// reads `expirationSeconds` ONLY (audience/path never declared).
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawProjectedSource {
    service_account_token: Option<RawSaToken>,
    secret: Option<RawNameOptional>,
    config_map: Option<RawNameOptional>,
    #[serde(rename = "downwardAPI")]
    downward_api: Option<IgnoredAny>,
    cluster_trust_bundle: Option<IgnoredAny>,
    pod_certificate: Option<IgnoredAny>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawSaToken {
    expiration_seconds: Option<i64>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawNameOptional {
    name: Option<String>,
    optional: bool,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawPvc {
    claim_name: String,
    read_only: bool,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawEmptyDir {
    medium: Option<String>,
    size_limit: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawHostPath {
    path: String,
    #[serde(rename = "type")]
    type_: Option<String>,
}

/// `csi` source — `volumeAttributes` (may carry secrets) never declared.
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawCsi {
    driver: String,
    read_only: bool,
    node_publish_secret_ref: Option<RawNameRef>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawNameRef {
    name: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawEphemeral {
    volume_claim_template: Option<RawClaimTemplate>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawClaimTemplate {
    spec: Option<RawClaimSpec>,
}

/// PVC template spec — ONLY `storageClassName` is read.
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawClaimSpec {
    storage_class_name: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawNfs {
    server: String,
    path: String,
    read_only: bool,
}

/// One container — mounts + probes only. `image`, `command`, `args`, `env`,
/// `envFrom`, `lifecycle`, `resources`, `ports`, … are never declared.
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawContainer {
    name: String,
    volume_mounts: BoundedVec<RawMount, MAX_MOUNTS_PER_CONTAINER>,
    liveness_probe: Option<RawProbe>,
    readiness_probe: Option<RawProbe>,
    startup_probe: Option<RawProbe>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawMount {
    name: String,
    mount_path: String,
    sub_path: Option<String>,
    sub_path_expr: Option<String>,
    read_only: bool,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawProbe {
    exec: Option<RawExec>,
    http_get: Option<RawHttpGet>,
    tcp_socket: Option<RawTcpSocket>,
    grpc: Option<RawGrpc>,
    initial_delay_seconds: Option<i64>,
    timeout_seconds: Option<i64>,
    period_seconds: Option<i64>,
    success_threshold: Option<i64>,
    failure_threshold: Option<i64>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawExec {
    command: Option<ExecArgv>,
}

/// `httpGet` — header VALUES never declared (names only).
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawHttpGet {
    scheme: Option<String>,
    host: Option<String>,
    port: Port,
    path: Option<String>,
    http_headers: BoundedVec<RawHeader, MAX_PROBE_HEADERS>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawHeader {
    name: String,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawTcpSocket {
    host: Option<String>,
    port: Port,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawGrpc {
    port: i32,
    service: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawToleration {
    key: Option<String>,
    operator: Option<String>,
    value: Option<String>,
    effect: Option<String>,
    toleration_seconds: Option<i64>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawAffinity {
    node_affinity: Option<RawNodeAffinity>,
    pod_affinity: Option<RawPodAffinity>,
    pod_anti_affinity: Option<RawPodAffinity>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawNodeAffinity {
    #[serde(rename = "requiredDuringSchedulingIgnoredDuringExecution")]
    required: Option<RawNodeRequired>,
    #[serde(rename = "preferredDuringSchedulingIgnoredDuringExecution")]
    preferred: Option<TermCount>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawNodeRequired {
    node_selector_terms: TermCount,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RawPodAffinity {
    #[serde(rename = "requiredDuringSchedulingIgnoredDuringExecution")]
    required: TermCount,
    #[serde(rename = "preferredDuringSchedulingIgnoredDuringExecution")]
    preferred: TermCount,
}

// ---------------------------------------------------------------------------
// Reduction (sanitize + byte caps + Kubernetes defaults)
// ---------------------------------------------------------------------------

/// Sanitized `Option` string; empty → `None`.
fn opt_text(s: Option<String>, max_bytes: usize) -> Option<String> {
    s.map(|v| sanitize_text(&v, max_bytes)).filter(|v| !v.is_empty())
}

/// Probe host: URL userinfo masked, then the shared character policy.
fn opt_host(s: Option<String>) -> Option<String> {
    s.map(|v| sanitize_event_text(&v, MAX_NAME_BYTES))
        .filter(|v| !v.is_empty())
}

/// Negative → 0; above `u32::MAX` → saturate.
fn clamp_u32(v: i64) -> u32 {
    u32::try_from(v.max(0)).unwrap_or(u32::MAX)
}

/// Basename of `argv[0]` (after the last `/` or `\`), kept only when it
/// matches `[A-Za-z0-9._+-]{1,64}` — anything else (tokens, `user@host:…`,
/// spaces, over-long) is `None`. Never any other argv.
fn exec_name(argv0: &str) -> Option<String> {
    let base = argv0.rsplit(['/', '\\']).next().unwrap_or("");
    if base.is_empty() || base.len() > MAX_EXEC_NAME_BYTES {
        return None;
    }
    if base
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-'))
    {
        Some(base.to_owned())
    } else {
        None
    }
}

/// httpGet path: cut at the first `?` or `#` on the RAW string (query and
/// fragment never kept), absent/empty → `/`, then sanitize + byte cap.
fn probe_path(raw: Option<String>) -> String {
    let path = raw.unwrap_or_default();
    let cut = path.find(['?', '#']).unwrap_or(path.len());
    let path = &path[..cut];
    if path.is_empty() {
        "/".to_owned()
    } else {
        sanitize_text(path, MAX_PATH_BYTES)
    }
}

fn reduce_projected(src: RawProjectedSource) -> ProjectedSourceInfo {
    if let Some(token) = src.service_account_token {
        ProjectedSourceInfo::ServiceAccountToken {
            expiration_seconds: token.expiration_seconds.map(clamp_u32),
        }
    } else if let Some(secret) = src.secret {
        ProjectedSourceInfo::Secret {
            name: opt_text(secret.name, MAX_NAME_BYTES),
            optional: secret.optional,
        }
    } else if let Some(cm) = src.config_map {
        ProjectedSourceInfo::ConfigMap {
            name: opt_text(cm.name, MAX_NAME_BYTES),
            optional: cm.optional,
        }
    } else if src.downward_api.is_some() {
        ProjectedSourceInfo::DownwardApi
    } else if src.cluster_trust_bundle.is_some() {
        ProjectedSourceInfo::Other {
            kind: "clusterTrustBundle".to_owned(),
        }
    } else if src.pod_certificate.is_some() {
        ProjectedSourceInfo::Other {
            kind: "podCertificate".to_owned(),
        }
    } else {
        ProjectedSourceInfo::Unknown
    }
}

fn reduce_volume(v: RawVolume, truncated: &mut bool) -> VolumeInfo {
    let source = if let Some(secret) = v.secret {
        VolumeSourceInfo::Secret {
            secret_name: opt_text(secret.secret_name, MAX_NAME_BYTES),
            optional: secret.optional,
        }
    } else if let Some(cm) = v.config_map {
        VolumeSourceInfo::ConfigMap {
            name: opt_text(cm.name, MAX_NAME_BYTES),
            optional: cm.optional,
        }
    } else if let Some(projected) = v.projected {
        *truncated |= projected.sources.overflow;
        VolumeSourceInfo::Projected {
            sources: projected
                .sources
                .items
                .into_iter()
                .map(reduce_projected)
                .collect(),
        }
    } else if let Some(pvc) = v.persistent_volume_claim {
        VolumeSourceInfo::PersistentVolumeClaim {
            claim_name: sanitize_text(&pvc.claim_name, MAX_NAME_BYTES),
            read_only: pvc.read_only,
        }
    } else if let Some(empty_dir) = v.empty_dir {
        VolumeSourceInfo::EmptyDir {
            medium: opt_text(empty_dir.medium, MAX_TOKEN_BYTES),
            size_limit: opt_text(empty_dir.size_limit, MAX_QUANTITY_BYTES),
        }
    } else if let Some(host_path) = v.host_path {
        VolumeSourceInfo::HostPath {
            path: sanitize_text(&host_path.path, MAX_PATH_BYTES),
            host_path_type: opt_text(host_path.type_, MAX_TOKEN_BYTES),
        }
    } else if v.downward_api {
        VolumeSourceInfo::DownwardApi
    } else if let Some(csi) = v.csi {
        VolumeSourceInfo::Csi {
            driver: sanitize_text(&csi.driver, MAX_NAME_BYTES),
            read_only: csi.read_only,
            node_publish_secret_name: csi
                .node_publish_secret_ref
                .and_then(|r| opt_text(r.name, MAX_NAME_BYTES)),
        }
    } else if let Some(ephemeral) = v.ephemeral {
        VolumeSourceInfo::Ephemeral {
            storage_class: ephemeral
                .volume_claim_template
                .and_then(|t| t.spec)
                .and_then(|s| opt_text(s.storage_class_name, MAX_NAME_BYTES)),
        }
    } else if let Some(nfs) = v.nfs {
        VolumeSourceInfo::Nfs {
            server: sanitize_text(&nfs.server, MAX_NAME_BYTES),
            path: sanitize_text(&nfs.path, MAX_PATH_BYTES),
            read_only: nfs.read_only,
        }
    } else if let Some(idx) = v.other {
        VolumeSourceInfo::Other {
            kind: OTHER_VOLUME_SOURCES[idx].to_owned(),
        }
    } else {
        VolumeSourceInfo::Unknown
    };
    VolumeInfo {
        name: sanitize_text(&v.name, MAX_NAME_BYTES),
        source,
    }
}

fn reduce_mount(m: RawMount) -> VolumeMountInfo {
    VolumeMountInfo {
        name: sanitize_text(&m.name, MAX_NAME_BYTES),
        mount_path: sanitize_text(&m.mount_path, MAX_PATH_BYTES),
        sub_path: opt_text(m.sub_path.or(m.sub_path_expr), MAX_PATH_BYTES),
        read_only: m.read_only,
    }
}

fn reduce_probe(raw: RawProbe, truncated: &mut bool) -> ProbeInfo {
    let handler = if let Some(exec) = raw.exec {
        ProbeHandler::Exec {
            command: exec
                .command
                .and_then(|argv| argv.0)
                .as_deref()
                .and_then(exec_name),
        }
    } else if let Some(http) = raw.http_get {
        *truncated |= http.http_headers.overflow;
        ProbeHandler::HttpGet {
            scheme: opt_text(http.scheme, MAX_TOKEN_BYTES).unwrap_or_else(|| "HTTP".to_owned()),
            host: opt_host(http.host),
            port: sanitize_text(&http.port.0, MAX_TOKEN_BYTES),
            path: probe_path(http.path),
            headers: http
                .http_headers
                .items
                .iter()
                .map(|h| sanitize_text(&h.name, MAX_NAME_BYTES))
                .collect(),
        }
    } else if let Some(tcp) = raw.tcp_socket {
        ProbeHandler::TcpSocket {
            host: opt_host(tcp.host),
            port: sanitize_text(&tcp.port.0, MAX_TOKEN_BYTES),
        }
    } else if let Some(grpc) = raw.grpc {
        ProbeHandler::Grpc {
            port: grpc.port,
            service: opt_text(grpc.service, MAX_NAME_BYTES),
        }
    } else {
        ProbeHandler::Unknown
    };
    ProbeInfo {
        handler,
        initial_delay_secs: clamp_u32(raw.initial_delay_seconds.unwrap_or(0)),
        timeout_secs: clamp_u32(raw.timeout_seconds.unwrap_or(1)),
        period_secs: clamp_u32(raw.period_seconds.unwrap_or(10)),
        success_threshold: clamp_u32(raw.success_threshold.unwrap_or(1)),
        failure_threshold: clamp_u32(raw.failure_threshold.unwrap_or(3)),
    }
}

fn reduce_container(c: RawContainer, kind: ContainerKind, truncated: &mut bool) -> ContainerSpecInfo {
    *truncated |= c.volume_mounts.overflow;
    // Ephemeral containers never report probes (the API forbids them).
    let probes = kind != ContainerKind::Ephemeral;
    ContainerSpecInfo {
        name: sanitize_text(&c.name, MAX_NAME_BYTES),
        kind,
        mounts: c.volume_mounts.items.into_iter().map(reduce_mount).collect(),
        liveness: if probes {
            c.liveness_probe.map(|p| reduce_probe(p, truncated))
        } else {
            None
        },
        readiness: if probes {
            c.readiness_probe.map(|p| reduce_probe(p, truncated))
        } else {
            None
        },
        startup: if probes {
            c.startup_probe.map(|p| reduce_probe(p, truncated))
        } else {
            None
        },
    }
}

fn reduce_toleration(t: RawToleration) -> TolerationInfo {
    TolerationInfo {
        key: opt_text(t.key, MAX_NAME_BYTES),
        operator: opt_text(t.operator, MAX_TOKEN_BYTES),
        value: opt_text(t.value, MAX_NAME_BYTES),
        effect: opt_text(t.effect, MAX_TOKEN_BYTES),
        toleration_seconds: t.toleration_seconds.map(clamp_u32),
    }
}

fn reduce_affinity(raw: Option<RawAffinity>, truncated: &mut bool) -> Option<AffinitySummary> {
    let a = raw?;
    let node = a.node_affinity.unwrap_or_default();
    let pod = a.pod_affinity.unwrap_or_default();
    let anti = a.pod_anti_affinity.unwrap_or_default();
    let node_required = node.required.unwrap_or_default().node_selector_terms;
    let node_preferred = node.preferred.unwrap_or_default();
    *truncated |= node_required.overflow
        || node_preferred.overflow
        || pod.required.overflow
        || pod.preferred.overflow
        || anti.required.overflow
        || anti.preferred.overflow;
    let summary = AffinitySummary {
        node_required_terms: node_required.count,
        node_preferred_terms: node_preferred.count,
        pod_affinity_required: pod.required.count,
        pod_affinity_preferred: pod.preferred.count,
        pod_anti_affinity_required: anti.required.count,
        pod_anti_affinity_preferred: anti.preferred.count,
    };
    let all_zero = summary.node_required_terms == 0
        && summary.node_preferred_terms == 0
        && summary.pod_affinity_required == 0
        && summary.pod_affinity_preferred == 0
        && summary.pod_anti_affinity_required == 0
        && summary.pod_anti_affinity_preferred == 0;
    if all_zero { None } else { Some(summary) }
}

// ---------------------------------------------------------------------------
// Static errors (never carry server text)
// ---------------------------------------------------------------------------

fn invalid_pod_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid pod response".to_owned(),
        hint: "the API server returned an unreadable pod — retry; if it persists, compare with \
               `kubectl get pod -o json` and check the server version"
            .to_owned(),
    }
}

fn pod_spec_too_large() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "response too large".to_owned(),
        hint: "the pod object is larger than 4 MiB — k8x caps inspector reads to protect memory; \
               inspect it with `kubectl get pod -o json`"
            .to_owned(),
    }
}

fn pod_spec_timeout() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "timeout".to_owned(),
        hint: "the API server did not respond in time — check the cluster connection and retry".to_owned(),
    }
}

/// Validation error naming the field first; echoes only an escaped, capped
/// preview of the caller's own input (never cluster data).
fn invalid_name(field: &str, value: &str, rule: &str) -> K8xError {
    let preview: String = value.chars().take(64).flat_map(char::escape_default).collect();
    K8xError::IpcValidation(format!("{field} \"{preview}\" is invalid: must be {rule}"))
}
