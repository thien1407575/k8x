//! Pod describe for the Inspector activity (CS-08a, Zone B).
//!
//! `GET pod` through the existing [`ClusterConnection`] client (read-only,
//! no custom auth, DECISIONS #29) reduced to a **bounded, sanitized** wire
//! DTO ([`PodDescribe`]). The pod object is **untrusted cluster data**.
//!
//! Contract (openspec/changes/cs-08a-row-keys-describe/design.md §Rust —
//! frozen; acceptance tests `crates/k8x-kube/tests/describe.rs`):
//!
//! - [`sanitize_text`]: `\n`/`\r`/`\t` → space; every other control char
//!   (`char::is_control`: C0, DEL, C1) and the bidi/format marks U+061C,
//!   U+200E, U+200F, U+202A–U+202E, U+2066–U+2069 → U+FFFD; then, when the
//!   result is longer than `max_bytes` UTF-8 bytes, keep the longest prefix
//!   (whole chars) of at most `max_bytes` bytes and append
//!   [`TRUNCATION_MARKER`]. Linear time.
//! - [`describe_of`] (pure): every string that leaves this module went
//!   through [`sanitize_text`] with the cap listed on its field. Lists are
//!   capped (constants below); hitting any list cap sets
//!   [`PodDescribe::truncated`].
//!   - **Secrets (hard rule):** `env[].valueFrom.secretKeyRef` and
//!     `envFrom[].secretRef` carry the Secret *reference* only (name + key /
//!     name) — never a value; no Secret object is ever read. A literal env
//!     `value` whose NAME is sensitive (`k8x_core::redact::is_sensitive_key`)
//!     is replaced by `k8x_core::redact::REDACTED` with `redacted: true`.
//!     Annotation / label values whose KEY is sensitive are replaced the same
//!     way. The annotation [`LAST_APPLIED_ANNOTATION`] is never returned (it
//!     embeds the whole manifest, inline env values included) — only its
//!     size in [`PodDescribe::last_applied_bytes`]. Container `command` /
//!     `args` are not part of the DTO (they routinely carry credentials).
//!   - `status` = the kubectl STATUS column ([`crate::resources::pod_row`]),
//!     so the inspector header matches the pods table.
//!   - `qos_class` from `status.qosClass` (unknown string → `None`).
//!   - `oom_killed` = `state` or `last_state` is `terminated` with reason
//!     `OOMKilled`.
//!   - timestamps = RFC 3339 strings as rendered by `jiff` (`…Z`).
//! - [`describe_pod`]: names validated BEFORE any request (namespace =
//!   DNS-1123 label, pod = DNS-1123 subdomain) → [`K8xError::IpcValidation`]
//!   whose message starts with the field name (`namespace` / `pod`); `GET`
//!   bounded by `timeout` → elapsed = `K8s { Unknown, reason: "timeout" }`;
//!   undecodable 200 body → `K8s { Unknown, reason: "invalid pod response" }`
//!   (never quotes server bytes — CS-18a L1); API errors via
//!   `map_kube_error(err, "get", "pods", Some(namespace))` (never a body).
//!
//! Nothing here logs; nothing here writes.

use std::time::Duration;

use k8s_openapi::api::core::v1::Pod;
use k8x_core::{K8sErrorCode, K8xError};
use serde::Serialize;

use crate::client::ClusterConnection;
use crate::log_stream::ContainerKind;

/// Bound for the `GET pod` of [`describe_pod`].
pub const DESCRIBE_TIMEOUT: Duration = Duration::from_secs(10);
/// Appended to every string cut by [`sanitize_text`].
pub const TRUNCATION_MARKER: &str = " …[truncated]";
/// Never returned; only its size is reported.
pub const LAST_APPLIED_ANNOTATION: &str = "kubectl.kubernetes.io/last-applied-configuration";

/// Max labels / annotations returned (each list).
pub const MAX_LABELS: usize = 64;
pub const MAX_ANNOTATIONS: usize = 64;
/// Max conditions returned.
pub const MAX_CONDITIONS: usize = 16;
/// Max containers (main + init + ephemeral) — same cap as the logs picker.
pub const MAX_DESCRIBE_CONTAINERS: usize = 64;
/// Max env entries / envFrom entries / ports / resource entries per container.
pub const MAX_ENV_PER_CONTAINER: usize = 128;
pub const MAX_ENV_FROM_PER_CONTAINER: usize = 32;
pub const MAX_PORTS_PER_CONTAINER: usize = 32;
pub const MAX_RESOURCE_ENTRIES: usize = 16;

/// Byte caps applied by [`sanitize_text`] (before the marker).
pub const MAX_NAME_BYTES: usize = 253;
pub const MAX_IMAGE_BYTES: usize = 512;
pub const MAX_VALUE_BYTES: usize = 1024;
pub const MAX_ENV_VALUE_BYTES: usize = 256;
pub const MAX_MESSAGE_BYTES: usize = 1024;
pub const MAX_QUANTITY_BYTES: usize = 64;

/// One label / annotation (sanitized; sensitive keys → value redacted).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KeyValue {
    pub key: String,
    pub value: String,
}

/// Pod QoS class. Wire: `"Guaranteed" | "Burstable" | "BestEffort"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
pub enum QosClass {
    Guaranteed,
    Burstable,
    BestEffort,
}

/// Controlling owner reference (`controller: true`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OwnerInfo {
    pub kind: String,
    pub name: String,
}

/// One pod condition. Wire field `type` (not `type_`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConditionInfo {
    #[serde(rename = "type")]
    pub type_: String,
    pub status: String,
    pub reason: Option<String>,
    /// Untrusted; [`MAX_MESSAGE_BYTES`].
    pub message: Option<String>,
    pub last_transition: Option<String>,
}

/// Container state discriminant. Wire: `"waiting" | "running" | "terminated" | "unknown"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ContainerPhase {
    Waiting,
    Running,
    Terminated,
    Unknown,
}

/// Flattened container state (current or last).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContainerStateInfo {
    pub state: ContainerPhase,
    /// waiting/terminated reason (e.g. `CrashLoopBackOff`, `OOMKilled`).
    pub reason: Option<String>,
    /// waiting/terminated message — untrusted, [`MAX_MESSAGE_BYTES`].
    pub message: Option<String>,
    /// terminated only.
    pub exit_code: Option<i32>,
    /// running/terminated.
    pub started_at: Option<String>,
    /// terminated only.
    pub finished_at: Option<String>,
}

/// One `requests`/`limits` entry: raw Quantity string (e.g. `250m`, `512Mi`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResourceQuantity {
    pub resource: String,
    pub value: String,
}

/// Container requests/limits from the pod spec (source: kube API, not metrics).
/// Sorted by resource name; absent = empty list (UI shows "—", never `0`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContainerResources {
    pub requests: Vec<ResourceQuantity>,
    pub limits: Vec<ResourceQuantity>,
}

/// One container port.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub name: Option<String>,
    pub container_port: i32,
    pub protocol: Option<String>,
}

/// Where an env var's value comes from. Wire: internally tagged `source`.
/// **Secret references never carry a value** (design.md threat model).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "source", rename_all = "camelCase")]
pub enum EnvSource {
    /// Literal `value` ([`MAX_ENV_VALUE_BYTES`]); `redacted` when the env
    /// NAME is sensitive (value = `REDACTED`).
    Value {
        value: String,
        redacted: bool,
    },
    SecretKeyRef {
        name: String,
        key: String,
    },
    ConfigMapKeyRef {
        name: String,
        key: String,
    },
    FieldRef {
        path: String,
    },
    ResourceFieldRef {
        resource: String,
    },
    /// `valueFrom` with no recognised source.
    Unknown,
}

/// One env var of a container.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EnvVarInfo {
    pub name: String,
    pub from: EnvSource,
}

/// `envFrom` source kind. Wire: `"secret" | "configMap"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum EnvFromKind {
    Secret,
    ConfigMap,
}

/// One `envFrom` entry — reference only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EnvFromInfo {
    pub kind: EnvFromKind,
    pub name: String,
    pub prefix: Option<String>,
}

/// One container (main, init or ephemeral).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContainerDescribe {
    pub name: String,
    pub kind: ContainerKind,
    /// [`MAX_IMAGE_BYTES`].
    pub image: String,
    pub ready: bool,
    pub restart_count: u32,
    /// From the matching container status; no status → `unknown`.
    pub state: ContainerStateInfo,
    pub last_state: Option<ContainerStateInfo>,
    /// `state` or `last_state` terminated with reason `OOMKilled`.
    pub oom_killed: bool,
    pub resources: ContainerResources,
    pub ports: Vec<PortInfo>,
    pub env: Vec<EnvVarInfo>,
    pub env_from: Vec<EnvFromInfo>,
}

/// Inspector payload for one pod. Wire type (`resource_describe_pod`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodDescribe {
    pub name: String,
    pub namespace: String,
    /// kubectl STATUS column (same as the pods table).
    pub status: String,
    pub phase: Option<String>,
    pub node: Option<String>,
    pub pod_ip: Option<String>,
    pub host_ip: Option<String>,
    pub qos_class: Option<QosClass>,
    pub service_account: Option<String>,
    pub priority_class: Option<String>,
    pub controlled_by: Option<OwnerInfo>,
    pub created_at: Option<String>,
    /// Sorted by key, ≤ [`MAX_LABELS`].
    pub labels: Vec<KeyValue>,
    /// Sorted by key, ≤ [`MAX_ANNOTATIONS`], never [`LAST_APPLIED_ANNOTATION`].
    pub annotations: Vec<KeyValue>,
    /// Byte length of [`LAST_APPLIED_ANNOTATION`] when present.
    pub last_applied_bytes: Option<u32>,
    pub conditions: Vec<ConditionInfo>,
    /// Order: main (spec order) → init → ephemeral.
    pub containers: Vec<ContainerDescribe>,
    /// True when any list cap above dropped entries.
    pub truncated: bool,
}

/// Sanitize one untrusted string for display (module contract).
#[must_use]
pub fn sanitize_text(s: &str, max_bytes: usize) -> String {
    // STUB (CS-08a [red]) — implementer: see module contract.
    let _ = (s, max_bytes);
    String::new()
}

/// Pure reduction of a pod object to [`PodDescribe`] (module contract).
#[must_use]
pub fn describe_of(pod: &Pod) -> PodDescribe {
    // STUB (CS-08a [red]) — implementer: see module contract.
    let _ = pod;
    PodDescribe {
        name: String::new(),
        namespace: String::new(),
        status: String::new(),
        phase: None,
        node: None,
        pod_ip: None,
        host_ip: None,
        qos_class: None,
        service_account: None,
        priority_class: None,
        controlled_by: None,
        created_at: None,
        labels: Vec::new(),
        annotations: Vec::new(),
        last_applied_bytes: None,
        conditions: Vec::new(),
        containers: Vec::new(),
        truncated: false,
    }
}

/// `GET` the pod and describe it, bounded by `timeout` (module contract).
///
/// # Errors
/// [`K8xError::IpcValidation`] for invalid names (before any request);
/// `K8s { Unknown, "timeout" }`; `K8s { Unknown, "invalid pod response" }`;
/// mapped API/transport errors (no body).
pub async fn describe_pod(
    conn: &ClusterConnection,
    namespace: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodDescribe, K8xError> {
    // STUB (CS-08a [red]) — implementer: see module contract.
    let _ = (conn, namespace, pod, timeout);
    Err(K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "CS-08a stub".to_owned(),
    })
}
