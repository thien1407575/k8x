//! CS-34-4a — effective environment of one pod, with resolved values.
//!
//! STUB (planner, `[red]`): the DTOs and the signature are frozen by
//! `openspec/changes/cs-34-inspector-ux/design.md` §34-4a; the body is the
//! implementer's. Security contract: a Secret value never enters any DTO
//! (`EnvValue::Masked` carries length + UTF-8 flag only), sensitive literal
//! names and the last-applied annotation are `Redacted`, nothing is logged.

use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

use k8s_openapi::ByteString;
use k8x_core::redact::{is_sensitive_key, is_valid_secret_key};
use k8x_core::{K8sErrorCode, K8xError};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::config_data::{
    CONFIG_DATA_RESPONSE_MAX_BYTES, CONFIG_DATA_TIMEOUT, CONFIG_ENTRIES_MAX, CONFIG_VALUE_MAX_CHARS,
    ConfigKind, POD_REFS_OBJECTS_MAX,
};
use crate::discovery::{CappedGet, FetchError, fetch_capped, request_timeout, response_too_large};
use crate::error::map_kube_error;
use crate::manifest::ResourceRef;
use crate::sanitize::{CAP_MARKER, neutralize_char, sanitize_capped};

/// Longest displayed name/path text kept (chars).
const MAX_TEXT_CHARS: usize = 253;
/// The annotation that carries the pod's own literal env (always redacted).
const LAST_APPLIED: &str = "kubectl.kubernetes.io/last-applied-configuration";

/// Default timeout for the whole resolution (pod GET + object GETs).
pub const POD_ENV_TIMEOUT: Duration = Duration::from_secs(15);
/// Env rows kept across all containers (rest ⇒ `truncated`).
pub const POD_ENV_ROWS_MAX: usize = 512;
/// Mount rows kept (rest ⇒ `truncated`).
pub const POD_ENV_MOUNTS_MAX: usize = 128;

/// Effective environment of one pod.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodEnvironment {
    pub containers: Vec<ContainerEnv>,
    pub mounts: Vec<ConfigMount>,
    pub truncated: bool,
}

/// One container's effective variables (kubelet precedence, one row per name).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContainerEnv {
    pub container: String,
    pub kind: EnvContainerKind,
    pub vars: Vec<EnvVarRow>,
    pub env_from_issues: Vec<EnvFromIssue>,
}

/// `init` (initContainers without restartPolicy Always), `sidecar`
/// (initContainers with restartPolicy Always), `main`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum EnvContainerKind {
    Init,
    Sidecar,
    Main,
}

/// One effective variable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EnvVarRow {
    pub name: String,
    pub source: EnvVarSource,
    pub value: EnvValue,
}

/// Where a variable comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EnvVarSource {
    Literal,
    ConfigMapKey {
        object: String,
        key: String,
        optional: bool,
    },
    SecretKey {
        object: String,
        key: String,
        optional: bool,
    },
    Field {
        path: String,
    },
    ResourceField {
        resource: String,
        container: String,
    },
    EnvFrom {
        kind: ConfigKind,
        object: String,
        key: String,
        prefix: String,
        optional: bool,
    },
}

/// Resolved value. A Secret-backed row is ALWAYS `Masked`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EnvValue {
    Value { value: String, truncated: bool },
    Redacted,
    Masked { byte_len: u32, binary: bool },
    Missing,
    Forbidden,
    Unresolved,
}

/// An envFrom source whose object could not be read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EnvFromIssue {
    pub kind: ConfigKind,
    pub object: String,
    pub prefix: String,
    pub optional: bool,
    pub reason: EnvFromIssueReason,
}

/// Why an envFrom source has no rows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum EnvFromIssueReason {
    Missing,
    Forbidden,
}

/// A ConfigMap/Secret volume mounted into a container.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConfigMount {
    pub container: String,
    pub mount_path: String,
    pub sub_path: Option<String>,
    pub volume: String,
    pub kind: ConfigKind,
    pub object: String,
    pub read_only: bool,
}

/// Resolve the effective environment of `pod` in `ns`.
///
/// # Errors
/// Validation (zero requests); the pod GET's API errors; response too large;
/// invalid response; timeout. A referenced object's 401/403/404 is a row
/// variant or an [`EnvFromIssue`], never `Err`.
pub async fn get_pod_environment(
    conn: &ClusterConnection,
    ns: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodEnvironment, K8xError> {
    let target = core_ref("pods", ns, pod);
    validate_static(&target)?;
    let per_get = CONFIG_DATA_TIMEOUT.min(timeout);
    let run = async {
        let body = fetch_object(conn, &target, per_get).await?;
        let wire: WirePod = serde_json::from_slice(&body).map_err(|_| invalid_response())?;
        drop(body);
        resolve(conn, ns, wire, per_get).await
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
}

// ---------------------------------------------------------------------------
// Narrow wire decode (no typed Pod/ConfigMap/Secret: their derived `Debug`
// would print values). Deliberately no `Debug` on any of these types.
// ---------------------------------------------------------------------------

#[derive(Default, Deserialize)]
#[serde(default)]
struct WirePod {
    metadata: WireMeta,
    spec: WireSpec,
    status: WireStatus,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct WireMeta {
    name: Option<String>,
    namespace: Option<String>,
    uid: Option<String>,
    labels: BTreeMap<String, String>,
    annotations: BTreeMap<String, String>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireSpec {
    node_name: Option<String>,
    service_account_name: Option<String>,
    init_containers: Vec<WireContainer>,
    containers: Vec<WireContainer>,
    volumes: Vec<WireVolume>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireStatus {
    #[serde(rename = "hostIP")]
    host_ip: Option<String>,
    #[serde(rename = "hostIPs")]
    host_ips: Vec<WireIp>,
    #[serde(rename = "podIP")]
    pod_ip: Option<String>,
    #[serde(rename = "podIPs")]
    pod_ips: Vec<WireIp>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct WireIp {
    ip: String,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireContainer {
    name: String,
    restart_policy: Option<String>,
    env: Vec<WireEnv>,
    env_from: Vec<WireEnvFrom>,
    volume_mounts: Vec<WireMount>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireEnv {
    name: String,
    value: Option<String>,
    value_from: Option<WireValueFrom>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireValueFrom {
    field_ref: Option<WireFieldRef>,
    resource_field_ref: Option<WireResourceFieldRef>,
    config_map_key_ref: Option<WireKeyRef>,
    secret_key_ref: Option<WireKeyRef>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireFieldRef {
    field_path: String,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireResourceFieldRef {
    resource: String,
    container_name: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireKeyRef {
    name: String,
    key: String,
    optional: Option<bool>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireEnvFrom {
    prefix: Option<String>,
    config_map_ref: Option<WireObjectRef>,
    secret_ref: Option<WireObjectRef>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireObjectRef {
    name: String,
    optional: Option<bool>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireMount {
    name: String,
    mount_path: String,
    sub_path: Option<String>,
    read_only: Option<bool>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireVolume {
    name: String,
    config_map: Option<WireObjectRef>,
    secret: Option<WireSecretVolume>,
    projected: Option<WireProjected>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireSecretVolume {
    secret_name: String,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct WireProjected {
    sources: Vec<WireProjectedSource>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireProjectedSource {
    config_map: Option<WireObjectRef>,
    secret: Option<WireObjectRef>,
}

#[derive(Deserialize)]
struct WireConfigMap {
    #[serde(default)]
    data: Option<BTreeMap<String, String>>,
}

#[derive(Deserialize)]
struct WireSecret {
    #[serde(default)]
    data: Option<BTreeMap<String, ByteString>>,
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

/// Resolved state of one fetched object. Secret state carries sizes only.
enum ObjectState {
    ConfigMap(BTreeMap<String, String>),
    Secret(BTreeMap<String, (u32, bool)>),
    Forbidden,
    Missing,
}

type ObjectKey = (ConfigKind, String);

/// A container in effective order with the kind it renders as.
struct Ctr<'a> {
    wire: &'a WireContainer,
    kind: EnvContainerKind,
}

fn ordered_containers(spec: &WireSpec) -> Vec<Ctr<'_>> {
    let init = spec.init_containers.iter().map(|wire| Ctr {
        wire,
        kind: if wire.restart_policy.as_deref() == Some("Always") {
            EnvContainerKind::Sidecar
        } else {
            EnvContainerKind::Init
        },
    });
    let main = spec.containers.iter().map(|wire| Ctr {
        wire,
        kind: EnvContainerKind::Main,
    });
    init.chain(main).collect()
}

async fn resolve(
    conn: &ClusterConnection,
    ns: &str,
    wire: WirePod,
    per_get: Duration,
) -> Result<PodEnvironment, K8xError> {
    let mut truncated = false;
    let ctrs = ordered_containers(&wire.spec);

    // Register distinct objects in effective order (envFrom, then env, per
    // container). Only validated names ever reach a path; invalid names stay
    // unregistered and render as Missing without a request (rule 6).
    let mut order: Vec<ObjectKey> = Vec::new();
    let mut index: HashMap<ObjectKey, usize> = HashMap::new();
    let mut register = |kind: ConfigKind, object: &str, truncated: &mut bool| {
        let key = (kind, object.to_owned());
        if index.contains_key(&key) {
            return;
        }
        if core_ref(kind_resource(kind), ns, object).validate().is_err() {
            return;
        }
        if order.len() >= POD_REFS_OBJECTS_MAX {
            *truncated = true;
            return;
        }
        index.insert(key, order.len());
        order.push((kind, object.to_owned()));
    };
    for c in &ctrs {
        for from in &c.wire.env_from {
            if let Some((kind, r)) = env_from_target(from) {
                register(kind, &r.name, &mut truncated);
            }
        }
        for env in &c.wire.env {
            if let Some(from) = &env.value_from
                && let Some((kind, r)) = key_ref_target(from)
            {
                register(kind, &r.name, &mut truncated);
            }
        }
    }

    // One GET per registered object; 401/403 -> Forbidden, every other
    // failure -> Missing (one bad ref never fails the panel).
    let mut states: Vec<ObjectState> = Vec::with_capacity(order.len());
    for (kind, name) in &order {
        let target = core_ref(kind_resource(*kind), ns, name);
        let state = match fetch_object(conn, &target, per_get).await {
            Ok(body) => match kind {
                ConfigKind::ConfigMap => match serde_json::from_slice::<WireConfigMap>(&body) {
                    Ok(w) => ObjectState::ConfigMap(w.data.unwrap_or_default()),
                    Err(_) => ObjectState::Missing,
                },
                ConfigKind::Secret => match serde_json::from_slice::<WireSecret>(&body) {
                    Ok(w) => secret_state(w),
                    Err(_) => ObjectState::Missing,
                },
            },
            Err(K8xError::K8s { code, .. }) if code.is_permission() => ObjectState::Forbidden,
            Err(_) => ObjectState::Missing,
        };
        states.push(state);
    }
    let lookup = |kind: ConfigKind, object: &str| -> Option<&ObjectState> {
        index.get(&(kind, object.to_owned())).map(|&i| &states[i])
    };

    let mut rows_left = POD_ENV_ROWS_MAX;
    let mut containers = Vec::with_capacity(ctrs.len());
    for c in &ctrs {
        let cname = sanitize_capped(&c.wire.name, MAX_TEXT_CHARS);
        let (mut vars, env_from_issues) = build_vars(c.wire, &cname, &wire, &lookup);
        if vars.len() > rows_left {
            vars.truncate(rows_left);
            truncated = true;
        }
        rows_left -= vars.len();
        containers.push(ContainerEnv {
            container: cname,
            kind: c.kind,
            vars,
            env_from_issues,
        });
    }

    let mounts = build_mounts(&ctrs, &wire.spec.volumes, &mut truncated);
    Ok(PodEnvironment {
        containers,
        mounts,
        truncated,
    })
}

fn env_from_target(from: &WireEnvFrom) -> Option<(ConfigKind, &WireObjectRef)> {
    match (&from.config_map_ref, &from.secret_ref) {
        (Some(r), _) => Some((ConfigKind::ConfigMap, r)),
        (None, Some(r)) => Some((ConfigKind::Secret, r)),
        (None, None) => None,
    }
}

fn key_ref_target(from: &WireValueFrom) -> Option<(ConfigKind, &WireKeyRef)> {
    match (&from.config_map_key_ref, &from.secret_key_ref) {
        (Some(r), _) => Some((ConfigKind::ConfigMap, r)),
        (None, Some(r)) => Some((ConfigKind::Secret, r)),
        (None, None) => None,
    }
}

fn secret_state(wire: WireSecret) -> ObjectState {
    // Sizes + UTF-8 validity only; the decoded bytes are dropped at once.
    let meta: BTreeMap<String, (u32, bool)> = wire
        .data
        .unwrap_or_default()
        .into_iter()
        .map(|(key, ByteString(bytes))| {
            let pair = (len_u32(bytes.len()), std::str::from_utf8(&bytes).is_err());
            drop(bytes);
            (key, pair)
        })
        .collect();
    ObjectState::Secret(meta)
}

/// Kubelet precedence: envFrom sources in order, then env in spec order; a
/// later definition of a name replaces the earlier row and sits at the
/// position of its last definition.
fn build_vars<'a>(
    c: &WireContainer,
    cname: &str,
    pod: &WirePod,
    lookup: &impl Fn(ConfigKind, &str) -> Option<&'a ObjectState>,
) -> (Vec<EnvVarRow>, Vec<EnvFromIssue>) {
    let mut slots: Vec<Option<EnvVarRow>> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    let mut put = |row: EnvVarRow| {
        if let Some(old) = at.insert(row.name.clone(), slots.len()) {
            slots[old] = None;
        }
        slots.push(Some(row));
    };
    let mut issues = Vec::new();

    for from in &c.env_from {
        let Some((kind, r)) = env_from_target(from) else {
            continue;
        };
        let prefix = from.prefix.clone().unwrap_or_default();
        let optional = r.optional.unwrap_or(false);
        let object = sanitize_capped(&r.name, MAX_TEXT_CHARS);
        let reason = match lookup(kind, &r.name) {
            Some(ObjectState::ConfigMap(data)) => {
                for (key, value) in data.iter().take(CONFIG_ENTRIES_MAX) {
                    let name = format!("{prefix}{key}");
                    if !is_env_name(&name) {
                        continue;
                    }
                    let (value, cut) = sanitize_value_capped(value, CONFIG_VALUE_MAX_CHARS);
                    put(EnvVarRow {
                        name,
                        source: env_from_source(kind, &object, key, &prefix, optional),
                        value: EnvValue::Value {
                            value,
                            truncated: cut,
                        },
                    });
                }
                continue;
            }
            Some(ObjectState::Secret(meta)) => {
                for (key, &(byte_len, binary)) in meta.iter().take(CONFIG_ENTRIES_MAX) {
                    let name = format!("{prefix}{key}");
                    if !is_env_name(&name) {
                        continue;
                    }
                    put(EnvVarRow {
                        name,
                        source: env_from_source(kind, &object, key, &prefix, optional),
                        value: EnvValue::Masked { byte_len, binary },
                    });
                }
                continue;
            }
            Some(ObjectState::Forbidden) => EnvFromIssueReason::Forbidden,
            Some(ObjectState::Missing) | None => EnvFromIssueReason::Missing,
        };
        issues.push(EnvFromIssue {
            kind,
            object,
            prefix: sanitize_capped(&prefix, MAX_TEXT_CHARS),
            optional,
            reason,
        });
    }

    for env in &c.env {
        let name = sanitize_capped(&env.name, MAX_TEXT_CHARS);
        let (source, value) = match &env.value_from {
            None => (
                EnvVarSource::Literal,
                literal_value(&env.name, env.value.as_deref()),
            ),
            Some(from) => resolve_value_from(from, cname, pod, lookup),
        };
        put(EnvVarRow { name, source, value });
    }

    (slots.into_iter().flatten().collect(), issues)
}

fn env_from_source(kind: ConfigKind, object: &str, key: &str, prefix: &str, optional: bool) -> EnvVarSource {
    EnvVarSource::EnvFrom {
        kind,
        object: object.to_owned(),
        key: sanitize_capped(key, MAX_TEXT_CHARS),
        prefix: sanitize_capped(prefix, MAX_TEXT_CHARS),
        optional,
    }
}

/// Literal `value`: a sensitive NAME is `Redacted` (rule 2).
fn literal_value(name: &str, value: Option<&str>) -> EnvValue {
    if is_sensitive_key(name) {
        return EnvValue::Redacted;
    }
    text_value(value.unwrap_or_default())
}

fn text_value(s: &str) -> EnvValue {
    let (value, truncated) = sanitize_value_capped(s, CONFIG_VALUE_MAX_CHARS);
    EnvValue::Value { value, truncated }
}

fn resolve_value_from<'a>(
    from: &WireValueFrom,
    cname: &str,
    pod: &WirePod,
    lookup: &impl Fn(ConfigKind, &str) -> Option<&'a ObjectState>,
) -> (EnvVarSource, EnvValue) {
    if let Some((kind, r)) = key_ref_target(from) {
        let object = sanitize_capped(&r.name, MAX_TEXT_CHARS);
        let key = sanitize_capped(&r.key, MAX_TEXT_CHARS);
        let optional = r.optional.unwrap_or(false);
        let value = if is_valid_secret_key(&r.key) {
            match lookup(kind, &r.name) {
                Some(ObjectState::ConfigMap(data)) => {
                    data.get(&r.key).map_or(EnvValue::Missing, |v| text_value(v))
                }
                Some(ObjectState::Secret(meta)) => {
                    meta.get(&r.key)
                        .map_or(EnvValue::Missing, |&(byte_len, binary)| EnvValue::Masked {
                            byte_len,
                            binary,
                        })
                }
                Some(ObjectState::Forbidden) => EnvValue::Forbidden,
                Some(ObjectState::Missing) | None => EnvValue::Missing,
            }
        } else {
            EnvValue::Missing
        };
        let source = match kind {
            ConfigKind::ConfigMap => EnvVarSource::ConfigMapKey {
                object,
                key,
                optional,
            },
            ConfigKind::Secret => EnvVarSource::SecretKey {
                object,
                key,
                optional,
            },
        };
        return (source, value);
    }
    if let Some(f) = &from.field_ref {
        return (
            EnvVarSource::Field {
                path: sanitize_capped(&f.field_path, MAX_TEXT_CHARS),
            },
            resolve_field(&f.field_path, pod),
        );
    }
    if let Some(r) = &from.resource_field_ref {
        let container = r
            .container_name
            .as_deref()
            .filter(|n| !n.is_empty())
            .map_or_else(|| cname.to_owned(), |n| sanitize_capped(n, MAX_TEXT_CHARS));
        // Rule 4: never resolved here; the UI shows the source line only.
        return (
            EnvVarSource::ResourceField {
                resource: sanitize_capped(&r.resource, MAX_TEXT_CHARS),
                container,
            },
            EnvValue::Unresolved,
        );
    }
    (EnvVarSource::Literal, EnvValue::Unresolved)
}

/// Rule 3: downward-API fieldRef resolved from the fetched Pod.
fn resolve_field(path: &str, pod: &WirePod) -> EnvValue {
    let non_empty = |s: Option<&str>| match s {
        Some(v) if !v.is_empty() => text_value(v),
        _ => EnvValue::Unresolved,
    };
    let joined = |ips: &[WireIp], single: Option<&str>| {
        let list: Vec<&str> = ips
            .iter()
            .map(|i| i.ip.as_str())
            .filter(|i| !i.is_empty())
            .collect();
        if list.is_empty() {
            non_empty(single)
        } else {
            text_value(&list.join(","))
        }
    };
    match path {
        "metadata.name" => non_empty(pod.metadata.name.as_deref()),
        "metadata.namespace" => non_empty(pod.metadata.namespace.as_deref()),
        "metadata.uid" => non_empty(pod.metadata.uid.as_deref()),
        "spec.nodeName" => non_empty(pod.spec.node_name.as_deref()),
        "spec.serviceAccountName" => non_empty(pod.spec.service_account_name.as_deref()),
        "status.hostIP" => non_empty(pod.status.host_ip.as_deref()),
        "status.podIP" => non_empty(pod.status.pod_ip.as_deref()),
        "status.hostIPs" => joined(&pod.status.host_ips, None),
        "status.podIPs" => joined(&pod.status.pod_ips, None),
        _ => {
            if let Some(key) = subscript(path, "metadata.labels") {
                non_empty(pod.metadata.labels.get(key).map(String::as_str))
            } else if let Some(key) = subscript(path, "metadata.annotations") {
                if key == LAST_APPLIED || is_sensitive_key(key) {
                    EnvValue::Redacted
                } else {
                    non_empty(pod.metadata.annotations.get(key).map(String::as_str))
                }
            } else {
                EnvValue::Unresolved
            }
        }
    }
}

/// `prefix['key']` -> `key`.
fn subscript<'p>(path: &'p str, prefix: &str) -> Option<&'p str> {
    path.strip_prefix(prefix)?.strip_prefix("['")?.strip_suffix("']")
}

/// Kubelet env-name rule: `[-._a-zA-Z][-._a-zA-Z0-9]*`.
fn is_env_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    let first = bytes.next();
    first.is_some_and(|b| b.is_ascii_alphabetic() || matches!(b, b'-' | b'.' | b'_'))
        && bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_'))
}

fn build_mounts(ctrs: &[Ctr<'_>], volumes: &[WireVolume], truncated: &mut bool) -> Vec<ConfigMount> {
    let mut out: Vec<ConfigMount> = Vec::new();
    for c in ctrs {
        let cname = sanitize_capped(&c.wire.name, MAX_TEXT_CHARS);
        for m in &c.wire.volume_mounts {
            let Some(volume) = volumes.iter().find(|v| v.name == m.name) else {
                continue;
            };
            let mut sources: Vec<(ConfigKind, &str)> = Vec::new();
            if let Some(r) = &volume.config_map {
                sources.push((ConfigKind::ConfigMap, &r.name));
            }
            if let Some(r) = &volume.secret {
                sources.push((ConfigKind::Secret, &r.secret_name));
            }
            if let Some(p) = &volume.projected {
                for s in &p.sources {
                    if let Some(r) = &s.config_map {
                        sources.push((ConfigKind::ConfigMap, &r.name));
                    }
                    if let Some(r) = &s.secret {
                        sources.push((ConfigKind::Secret, &r.name));
                    }
                }
            }
            for (kind, object) in sources {
                if out.len() >= POD_ENV_MOUNTS_MAX {
                    *truncated = true;
                    return out;
                }
                out.push(ConfigMount {
                    container: cname.clone(),
                    mount_path: sanitize_capped(&m.mount_path, MAX_TEXT_CHARS),
                    sub_path: m
                        .sub_path
                        .as_deref()
                        .filter(|s| !s.is_empty())
                        .map(|s| sanitize_capped(s, MAX_TEXT_CHARS)),
                    volume: sanitize_capped(&volume.name, MAX_TEXT_CHARS),
                    kind,
                    object: sanitize_capped(object, MAX_TEXT_CHARS),
                    read_only: m.read_only.unwrap_or(false),
                });
            }
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Shared helpers (same contracts as `config_data`; private there)
// ---------------------------------------------------------------------------

fn core_ref(resource: &str, ns: &str, name: &str) -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: resource.to_owned(),
        namespace: Some(ns.to_owned()),
        name: name.to_owned(),
    }
}

/// `ResourceRef::validate` with a STATIC error message (the shared validator
/// echoes a preview of the offending value). Zero requests either way.
fn validate_static(target: &ResourceRef) -> Result<(), K8xError> {
    target.validate().map_err(|_| {
        K8xError::IpcValidation(
            "invalid namespace or name: the namespace must be a lowercase DNS-1123 label and \
             the name 1-253 ASCII graphic characters without '/', '%', '?', '#' or '\\\\' \
             (and not '.' or '..')"
                .to_owned(),
        )
    })
}

fn kind_resource(kind: ConfigKind) -> &'static str {
    match kind {
        ConfigKind::ConfigMap => "configmaps",
        ConfigKind::Secret => "secrets",
    }
}

/// One capped, timed GET; errors are static (server message never kept).
async fn fetch_object(
    conn: &ClusterConnection,
    target: &ResourceRef,
    timeout: Duration,
) -> Result<Vec<u8>, K8xError> {
    let path = target.collection_path();
    let run = fetch_capped(
        conn.client(),
        &path,
        CappedGet::Get(&target.name),
        None,
        CONFIG_DATA_RESPONSE_MAX_BYTES,
    );
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
        .map_err(|e| match e {
            FetchError::Kube(e) => map_kube_error(&e, "get", &target.resource, target.namespace.as_deref()),
            FetchError::TooLarge => response_too_large(&target.resource, CONFIG_DATA_RESPONSE_MAX_BYTES),
            FetchError::Read => invalid_response(),
        })
}

fn invalid_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid response".to_owned(),
        hint: "the API server returned an unreadable response — retry; if it persists, \
               compare with `kubectl get` and check the server version"
            .to_owned(),
    }
}

fn len_u32(len: usize) -> u32 {
    u32::try_from(len).unwrap_or(u32::MAX)
}

/// Like `neutralize_char`, but `\n` and `\t` survive (multi-line values).
fn value_char(c: char) -> char {
    match c {
        '\n' | '\t' => c,
        other => neutralize_char(other),
    }
}

/// Sanitize AND cap in one bounded pass; returns the text and whether it was cut.
fn sanitize_value_capped(s: &str, max_chars: usize) -> (String, bool) {
    if max_chars == 0 {
        return (String::new(), !s.is_empty());
    }
    let mut out = String::new();
    let mut keep_len = 0usize;
    let mut count = 0usize;
    let mut chars = s.chars();
    for c in chars.by_ref() {
        out.push(value_char(c));
        count += 1;
        if count == max_chars - 1 {
            keep_len = out.len();
        }
        if count == max_chars {
            break;
        }
    }
    if count == max_chars && chars.next().is_some() {
        out.truncate(keep_len);
        out.push(CAP_MARKER);
        (out, true)
    } else {
        (out, false)
    }
}
