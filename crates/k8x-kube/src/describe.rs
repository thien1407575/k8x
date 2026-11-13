//! Pod describe for the Inspector activity (CS-08a, Zone B).
//!
//! `GET pod` through the existing [`ClusterConnection`] client (read-only,
//! no custom auth, DECISIONS #29) reduced to a **bounded, sanitized** wire
//! DTO ([`PodDescribe`]). The pod object is **untrusted cluster data**.
//!
//! Contract (openspec/changes/cs-08a-row-keys-describe/design.md §Rust —
//! frozen; acceptance tests `crates/k8x-kube/tests/describe.rs`):
//!
//! - [`sanitize_text`]: the shared display policy
//!   ([`crate::sanitize::neutralize_char`]: line breaks/tab → space; control,
//!   bidi, invisible/format, variation-selector and tag chars → U+FFFD); then,
//!   when the result is longer than `max_bytes` UTF-8 bytes, keep the longest
//!   prefix (whole chars) of at most `max_bytes` bytes and append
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
//!   via `Api::get` — no k8x byte cap, bounded by the call timeout only; kube
//!   logs the whole body at `warn` on a decode error (CS-08a M2). Elapsed =
//!   `K8s { Unknown, reason: "timeout" }`;
//!   undecodable 200 body → `K8s { Unknown, reason: "invalid pod response" }`
//!   (k8x never quotes server bytes — CS-18a L1); API errors via
//!   `map_kube_error(err, "get", "pods", Some(namespace))` (no body in k8x
//!   errors).
//!
//! k8x never logs or writes here; kube-client may log the pod body (see
//! above).

use std::collections::BTreeMap;
use std::time::Duration;

use k8s_openapi::api::core::v1::{
    Container, ContainerPort, ContainerState, ContainerStatus, EnvFromSource, EnvVar, EphemeralContainer,
    Pod, ResourceRequirements,
};
use k8s_openapi::apimachinery::pkg::api::resource::Quantity;
use k8s_openapi::jiff::Timestamp;
use k8x_core::redact::{REDACTED, is_sensitive_key};
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::Api;
use serde::Serialize;

use crate::client::ClusterConnection;
use crate::error::map_kube_error;
use crate::log_stream::ContainerKind;
use crate::logs::{is_dns1123_label, is_dns1123_subdomain};
use crate::resources::pod_row;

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
    let mut out = String::with_capacity(s.len().min(max_bytes));
    let mut byte_len = 0usize;
    for ch in s.chars() {
        let repl = crate::sanitize::neutralize_char(ch);
        let width = repl.len_utf8();
        if byte_len + width > max_bytes {
            out.push_str(TRUNCATION_MARKER);
            return out;
        }
        out.push(repl);
        byte_len += width;
    }
    out
}

/// Secret-ish NAME fragments checked on top of
/// `k8x_core::redact::is_sensitive_key` (security review M1), case-insensitive.
const EXTRA_SENSITIVE_FRAGMENTS: &[&str] = &["pass", "pwd", "jwt", "dsn", "_key", "-key", ".key", "auth"];

/// True when an env/label/annotation NAME suggests a secret value.
/// `pub(crate)`: reused by [`crate::pod_table::pod_labels`] (CS-06b-2a).
pub(crate) fn is_sensitive_name(name: &str) -> bool {
    if is_sensitive_key(name) {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    EXTRA_SENSITIVE_FRAGMENTS.iter().any(|f| lower.contains(f))
}

/// Replace the userinfo of every `scheme://user:pass@host` in `s` with `***`
/// (`postgres://***@db:5432/app`); the rest of the value is kept (review M1).
/// `pub(crate)`: reused by [`crate::events`] (CS-08b-1) for event messages.
pub(crate) fn mask_url_userinfo(s: &str) -> std::borrow::Cow<'_, str> {
    if !s.contains("://") {
        return std::borrow::Cow::Borrowed(s);
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("://") {
        let (head, tail) = rest.split_at(i + 3);
        out.push_str(head);
        // A credential may itself contain '/', '?' or '#' (base64 registry
        // tokens), so the userinfo ends at the LAST '@' before the first
        // whitespace or quote — over-masking a path that contains '@' is the
        // safe failure (security review CS-08b-1 M1).
        let end = tail
            .find(|c: char| c.is_whitespace() || c == '"' || c == '\'')
            .unwrap_or(tail.len());
        let (authority, after) = tail.split_at(end);
        match authority.rfind('@') {
            Some(at) => {
                out.push_str("***");
                out.push_str(authority.split_at(at).1);
            }
            None => out.push_str(authority),
        }
        rest = after;
    }
    out.push_str(rest);
    std::borrow::Cow::Owned(out)
}

/// Like [`mask_url_userinfo`] for a text that was CUT mid-way (a bounded scan
/// window, CS-H1c §4): an authority still open at the end of `s` (a `://`
/// seen, no whitespace/quote after it) may hide its closing `@` beyond the
/// cut, so the WHOLE open authority is masked as `***` (over-masking is the
/// safe failure, CS-08b-1 M1). Closed authorities behave exactly as in
/// [`mask_url_userinfo`].
pub(crate) fn mask_url_userinfo_open_end(s: &str) -> std::borrow::Cow<'_, str> {
    if !s.contains("://") {
        return std::borrow::Cow::Borrowed(s);
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("://") {
        let (head, tail) = rest.split_at(i + 3);
        out.push_str(head);
        let Some(end) = tail.find(|c: char| c.is_whitespace() || c == '"' || c == '\'') else {
            // Open at the cut: the credential may continue past it.
            out.push_str("***");
            return std::borrow::Cow::Owned(out);
        };
        let (authority, after) = tail.split_at(end);
        match authority.rfind('@') {
            Some(at) => {
                out.push_str("***");
                out.push_str(authority.split_at(at).1);
            }
            None => out.push_str(authority),
        }
        rest = after;
    }
    out.push_str(rest);
    std::borrow::Cow::Owned(out)
}

/// Pure reduction of a pod object to [`PodDescribe`] (module contract).
#[must_use]
pub fn describe_of(pod: &Pod) -> PodDescribe {
    let meta = &pod.metadata;
    let spec = pod.spec.as_ref();
    let status = pod.status.as_ref();
    let mut truncated = false;

    let name = sanitize_text(meta.name.as_deref().unwrap_or(""), MAX_NAME_BYTES);
    let namespace = sanitize_text(meta.namespace.as_deref().unwrap_or(""), MAX_NAME_BYTES);
    // Same STATUS column as the pods table (design: header matches the table).
    let status_text = sanitize_text(&pod_row(pod, Timestamp::now()).status, MAX_NAME_BYTES);

    let labels = key_values(meta.labels.as_ref(), MAX_LABELS, &mut truncated);
    // last-applied embeds the whole manifest (inline env values included):
    // never returned — only its byte size (module contract, hard rule).
    let last_applied_bytes = meta
        .annotations
        .as_ref()
        .and_then(|m| m.get(LAST_APPLIED_ANNOTATION))
        .and_then(|v| u32::try_from(v.len()).ok());
    let annotations = key_values_filtered(
        meta.annotations.as_ref(),
        LAST_APPLIED_ANNOTATION,
        MAX_ANNOTATIONS,
        &mut truncated,
    );

    let conditions = capped(
        status
            .and_then(|s| s.conditions.as_deref())
            .unwrap_or(&[])
            .iter()
            .map(|c| ConditionInfo {
                type_: sanitize_text(&c.type_, MAX_NAME_BYTES),
                status: sanitize_text(&c.status, MAX_NAME_BYTES),
                reason: c.reason.as_deref().map(|r| sanitize_text(r, MAX_NAME_BYTES)),
                message: c.message.as_deref().map(|m| sanitize_text(m, MAX_MESSAGE_BYTES)),
                last_transition: c
                    .last_transition_time
                    .as_ref()
                    .map(|t| sanitize_text(&t.0.to_string(), MAX_NAME_BYTES)),
            }),
        MAX_CONDITIONS,
        &mut truncated,
    );

    let mut containers: Vec<ContainerDescribe> = Vec::new();
    if let Some(spec) = spec {
        let main_statuses = status
            .and_then(|s| s.container_statuses.as_deref())
            .unwrap_or(&[]);
        let init_statuses = status
            .and_then(|s| s.init_container_statuses.as_deref())
            .unwrap_or(&[]);
        let ephemeral_statuses = status
            .and_then(|s| s.ephemeral_container_statuses.as_deref())
            .unwrap_or(&[]);
        // Order: main (spec order) → init → ephemeral; one shared total cap.
        for c in &spec.containers {
            let st = main_statuses.iter().find(|s| s.name == c.name);
            push_container(&mut containers, &mut truncated, c.into(), ContainerKind::Main, st);
        }
        for c in spec.init_containers.iter().flatten() {
            let st = init_statuses.iter().find(|s| s.name == c.name);
            push_container(&mut containers, &mut truncated, c.into(), ContainerKind::Init, st);
        }
        for c in spec.ephemeral_containers.iter().flatten() {
            let st = ephemeral_statuses.iter().find(|s| s.name == c.name);
            push_container(
                &mut containers,
                &mut truncated,
                c.into(),
                ContainerKind::Ephemeral,
                st,
            );
        }
    }

    PodDescribe {
        name,
        namespace,
        status: status_text,
        phase: status
            .and_then(|s| s.phase.as_deref())
            .map(|p| sanitize_text(p, MAX_NAME_BYTES)),
        node: spec
            .and_then(|s| s.node_name.as_deref())
            .map(|n| sanitize_text(n, MAX_NAME_BYTES)),
        pod_ip: status
            .and_then(|s| s.pod_ip.as_deref())
            .map(|ip| sanitize_text(ip, MAX_NAME_BYTES)),
        host_ip: status
            .and_then(|s| s.host_ip.as_deref())
            .map(|ip| sanitize_text(ip, MAX_NAME_BYTES)),
        qos_class: status.and_then(|s| s.qos_class.as_deref()).and_then(qos_of),
        service_account: spec
            .and_then(|s| s.service_account_name.as_deref())
            .map(|n| sanitize_text(n, MAX_NAME_BYTES)),
        priority_class: spec
            .and_then(|s| s.priority_class_name.as_deref())
            .map(|n| sanitize_text(n, MAX_NAME_BYTES)),
        controlled_by: meta.owner_references.as_ref().and_then(|owners| {
            owners
                .iter()
                .find(|o| o.controller == Some(true))
                .map(|o| OwnerInfo {
                    kind: sanitize_text(&o.kind, MAX_NAME_BYTES),
                    name: sanitize_text(&o.name, MAX_NAME_BYTES),
                })
        }),
        created_at: meta
            .creation_timestamp
            .as_ref()
            .map(|t| sanitize_text(&t.0.to_string(), MAX_NAME_BYTES)),
        labels,
        annotations,
        last_applied_bytes,
        conditions,
        containers,
        truncated,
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
    // Names go into the URL path (kube-core does NOT percent-encode):
    // validate BEFORE any request so a crafted name cannot inject path
    // segments or query parameters (same rule as logs, security review M1).
    if !is_dns1123_label(namespace) {
        return Err(invalid_name(
            "namespace",
            namespace,
            "a lowercase DNS-1123 label (a-z, 0-9, '-', start/end alphanumeric, max 63 chars)",
        ));
    }
    if !is_dns1123_subdomain(pod) {
        return Err(invalid_name(
            "pod",
            pod,
            "a DNS-1123 subdomain (lowercase letters/digits, '-' or '.', labels start/end alphanumeric, max 253 chars)",
        ));
    }

    let pods: Api<Pod> = Api::namespaced(conn.client().clone(), namespace);
    match tokio::time::timeout(timeout, pods.get(pod)).await {
        Err(_elapsed) => Err(K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "timeout".to_owned(),
            hint: format!(
                "reading pod \"{pod}\" in ns \"{namespace}\" timed out — check cluster connectivity and retry"
            ),
        }),
        // A 200 body that is not a `Pod`: serde's message quotes the offending
        // server bytes — never let them cross IPC (CS-18a L1). Static error.
        Ok(Err(kube::Error::SerdeError(_))) => Err(invalid_pod_response()),
        Ok(Err(e)) => Err(map_kube_error(&e, "get", "pods", Some(namespace))),
        Ok(Ok(pod)) => Ok(describe_of(&pod)),
    }
}

/// Validation error naming the field first; echoes only an escaped, capped
/// preview of the caller's own input (never cluster data).
fn invalid_name(field: &str, value: &str, rule: &str) -> K8xError {
    let preview: String = value.chars().take(64).flat_map(char::escape_default).collect();
    K8xError::IpcValidation(format!("{field} \"{preview}\" is invalid: must be {rule}"))
}

/// Static error for an undecodable pod payload (never carries server text).
fn invalid_pod_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid pod response".to_owned(),
        hint: "the API server returned a response that could not be decoded as a pod — retry; if it persists, check the server URL".to_owned(),
    }
}

/// Unknown QoS strings (untrusted) map to `None`, never to a guess.
fn qos_of(raw: &str) -> Option<QosClass> {
    match raw {
        "Guaranteed" => Some(QosClass::Guaranteed),
        "Burstable" => Some(QosClass::Burstable),
        "BestEffort" => Some(QosClass::BestEffort),
        _ => None,
    }
}

/// Collect at most `cap` items; dropping any item sets `truncated`.
fn capped<T>(iter: impl Iterator<Item = T>, cap: usize, truncated: &mut bool) -> Vec<T> {
    let mut out = Vec::new();
    for item in iter {
        if out.len() >= cap {
            *truncated = true;
            break;
        }
        out.push(item);
    }
    out
}

/// Sorted (BTreeMap order) label/annotation list; sensitive KEYS get their
/// value replaced by [`REDACTED`] (the key itself is kept, kubectl parity).
fn key_values(map: Option<&BTreeMap<String, String>>, cap: usize, truncated: &mut bool) -> Vec<KeyValue> {
    key_values_filtered(map, "", cap, truncated)
}

/// Like [`key_values`] but skips one exact key entirely (last-applied).
fn key_values_filtered(
    map: Option<&BTreeMap<String, String>>,
    skip_key: &str,
    cap: usize,
    truncated: &mut bool,
) -> Vec<KeyValue> {
    let Some(map) = map else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (k, v) in map {
        if k == skip_key {
            continue;
        }
        if out.len() >= cap {
            *truncated = true;
            break;
        }
        let value = if is_sensitive_name(k) {
            REDACTED.to_owned()
        } else {
            sanitize_text(&mask_url_userinfo(v), MAX_VALUE_BYTES)
        };
        out.push(KeyValue {
            key: sanitize_text(k, MAX_NAME_BYTES),
            value,
        });
    }
    out
}

/// The container fields shared by `Container` and `EphemeralContainer`
/// (command/args deliberately NOT included — they routinely carry credentials).
struct ContainerSpec<'a> {
    name: &'a str,
    image: Option<&'a str>,
    resources: Option<&'a ResourceRequirements>,
    ports: Option<&'a [ContainerPort]>,
    env: Option<&'a [EnvVar]>,
    env_from: Option<&'a [EnvFromSource]>,
}

impl<'a> From<&'a Container> for ContainerSpec<'a> {
    fn from(c: &'a Container) -> Self {
        ContainerSpec {
            name: &c.name,
            image: c.image.as_deref(),
            resources: c.resources.as_ref(),
            ports: c.ports.as_deref(),
            env: c.env.as_deref(),
            env_from: c.env_from.as_deref(),
        }
    }
}

impl<'a> From<&'a EphemeralContainer> for ContainerSpec<'a> {
    fn from(c: &'a EphemeralContainer) -> Self {
        ContainerSpec {
            name: &c.name,
            image: c.image.as_deref(),
            resources: c.resources.as_ref(),
            ports: c.ports.as_deref(),
            env: c.env.as_deref(),
            env_from: c.env_from.as_deref(),
        }
    }
}

/// Append one container unless the shared total cap is reached.
fn push_container(
    out: &mut Vec<ContainerDescribe>,
    truncated: &mut bool,
    cs: ContainerSpec<'_>,
    kind: ContainerKind,
    status: Option<&ContainerStatus>,
) {
    if out.len() >= MAX_DESCRIBE_CONTAINERS {
        *truncated = true;
        return;
    }
    out.push(describe_container(cs, kind, status, truncated));
}

/// Reduce one container (spec + optional matching status) to the wire DTO.
fn describe_container(
    cs: ContainerSpec<'_>,
    kind: ContainerKind,
    status: Option<&ContainerStatus>,
    truncated: &mut bool,
) -> ContainerDescribe {
    let state = state_info(status.and_then(|s| s.state.as_ref()));
    let last_state = status
        .and_then(|s| s.last_state.as_ref())
        .map(|s| state_info(Some(s)));
    let oom_killed = is_oom(&state) || last_state.as_ref().is_some_and(is_oom);

    let resources = ContainerResources {
        requests: quantities(cs.resources.and_then(|r| r.requests.as_ref()), truncated),
        limits: quantities(cs.resources.and_then(|r| r.limits.as_ref()), truncated),
    };
    let ports = capped(
        cs.ports.unwrap_or(&[]).iter().map(|p| PortInfo {
            name: p.name.as_deref().map(|n| sanitize_text(n, MAX_NAME_BYTES)),
            container_port: p.container_port,
            protocol: p.protocol.as_deref().map(|p| sanitize_text(p, MAX_NAME_BYTES)),
        }),
        MAX_PORTS_PER_CONTAINER,
        truncated,
    );
    let env = capped(
        cs.env.unwrap_or(&[]).iter().map(|e| EnvVarInfo {
            name: sanitize_text(&e.name, MAX_NAME_BYTES),
            from: env_source(&e.name, e),
        }),
        MAX_ENV_PER_CONTAINER,
        truncated,
    );
    let env_from = capped(
        cs.env_from.unwrap_or(&[]).iter().filter_map(|e| {
            let (kind, name) = if let Some(r) = e.secret_ref.as_ref() {
                (EnvFromKind::Secret, r.name.as_str())
            } else {
                let r = e.config_map_ref.as_ref()?;
                (EnvFromKind::ConfigMap, r.name.as_str())
            };
            Some(EnvFromInfo {
                kind,
                name: sanitize_text(name, MAX_NAME_BYTES),
                prefix: e.prefix.as_deref().map(|p| sanitize_text(p, MAX_NAME_BYTES)),
            })
        }),
        MAX_ENV_FROM_PER_CONTAINER,
        truncated,
    );

    ContainerDescribe {
        name: sanitize_text(cs.name, MAX_NAME_BYTES),
        kind,
        image: sanitize_text(cs.image.unwrap_or(""), MAX_IMAGE_BYTES),
        ready: status.is_some_and(|s| s.ready),
        restart_count: status.map_or(0, |s| u32::try_from(s.restart_count).unwrap_or(0)),
        state,
        last_state,
        oom_killed,
        resources,
        ports,
        env,
        env_from,
    }
}

/// Flatten a container state; absent/empty state → `unknown`.
fn state_info(state: Option<&ContainerState>) -> ContainerStateInfo {
    let Some(state) = state else {
        return unknown_state();
    };
    if let Some(w) = state.waiting.as_ref() {
        ContainerStateInfo {
            state: ContainerPhase::Waiting,
            reason: w.reason.as_deref().map(|r| sanitize_text(r, MAX_NAME_BYTES)),
            message: w.message.as_deref().map(|m| sanitize_text(m, MAX_MESSAGE_BYTES)),
            exit_code: None,
            started_at: None,
            finished_at: None,
        }
    } else if let Some(r) = state.running.as_ref() {
        ContainerStateInfo {
            state: ContainerPhase::Running,
            reason: None,
            message: None,
            exit_code: None,
            started_at: r
                .started_at
                .as_ref()
                .map(|t| sanitize_text(&t.0.to_string(), MAX_NAME_BYTES)),
            finished_at: None,
        }
    } else if let Some(t) = state.terminated.as_ref() {
        ContainerStateInfo {
            state: ContainerPhase::Terminated,
            reason: t.reason.as_deref().map(|r| sanitize_text(r, MAX_NAME_BYTES)),
            message: t.message.as_deref().map(|m| sanitize_text(m, MAX_MESSAGE_BYTES)),
            exit_code: Some(t.exit_code),
            started_at: t
                .started_at
                .as_ref()
                .map(|t| sanitize_text(&t.0.to_string(), MAX_NAME_BYTES)),
            finished_at: t
                .finished_at
                .as_ref()
                .map(|t| sanitize_text(&t.0.to_string(), MAX_NAME_BYTES)),
        }
    } else {
        unknown_state()
    }
}

fn unknown_state() -> ContainerStateInfo {
    ContainerStateInfo {
        state: ContainerPhase::Unknown,
        reason: None,
        message: None,
        exit_code: None,
        started_at: None,
        finished_at: None,
    }
}

/// OOMKilled = terminated with that exact reason (current or last state).
fn is_oom(s: &ContainerStateInfo) -> bool {
    s.state == ContainerPhase::Terminated && s.reason.as_deref() == Some("OOMKilled")
}

/// Sorted (BTreeMap order) raw Quantity entries; absent map → empty list.
fn quantities(map: Option<&BTreeMap<String, Quantity>>, truncated: &mut bool) -> Vec<ResourceQuantity> {
    let Some(map) = map else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (k, q) in map {
        if out.len() >= MAX_RESOURCE_ENTRIES {
            *truncated = true;
            break;
        }
        out.push(ResourceQuantity {
            resource: sanitize_text(k, MAX_NAME_BYTES),
            value: sanitize_text(&q.0, MAX_QUANTITY_BYTES),
        });
    }
    out
}

/// Env source: references only for Secret/ConfigMap (never a value); a literal
/// value is redacted when the env NAME is sensitive (design hard rule).
fn env_source(raw_name: &str, e: &EnvVar) -> EnvSource {
    if let Some(vf) = e.value_from.as_ref() {
        if let Some(r) = vf.secret_key_ref.as_ref() {
            return EnvSource::SecretKeyRef {
                name: sanitize_text(&r.name, MAX_NAME_BYTES),
                key: sanitize_text(&r.key, MAX_NAME_BYTES),
            };
        }
        if let Some(r) = vf.config_map_key_ref.as_ref() {
            return EnvSource::ConfigMapKeyRef {
                name: sanitize_text(&r.name, MAX_NAME_BYTES),
                key: sanitize_text(&r.key, MAX_NAME_BYTES),
            };
        }
        if let Some(r) = vf.field_ref.as_ref() {
            return EnvSource::FieldRef {
                path: sanitize_text(&r.field_path, MAX_NAME_BYTES),
            };
        }
        if let Some(r) = vf.resource_field_ref.as_ref() {
            return EnvSource::ResourceFieldRef {
                resource: sanitize_text(&r.resource, MAX_NAME_BYTES),
            };
        }
        return EnvSource::Unknown;
    }
    let value = e.value.as_deref().unwrap_or("");
    if is_sensitive_name(raw_name) {
        EnvSource::Value {
            value: REDACTED.to_owned(),
            redacted: true,
        }
    } else {
        EnvSource::Value {
            value: sanitize_text(&mask_url_userinfo(value), MAX_ENV_VALUE_BYTES),
            redacted: false,
        }
    }
}
