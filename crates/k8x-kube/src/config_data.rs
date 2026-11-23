//! CS-24-1 — ConfigMap data, Secret key list and pod config refs (Zone B).
//! Contract: `openspec/changes/cs-24-config-secret-data/design.md` ("24-1")
//! and the frozen red tests `tests/config_data.rs`, `tests/config_data_pod_refs.rs`,
//! `crates/k8x-core/tests/wire_config_data.rs` (kickoff rulings OQ-24-12..18).
//!
//! Read-only: plain GETs through the connection's own client, one capped GET
//! per object (`fetch_capped`, [`CONFIG_DATA_RESPONSE_MAX_BYTES`]).
//!
//! Security contracts:
//! - A Secret value NEVER leaves this module: the wire decode keeps only
//!   `data` as `ByteString`s, each entry is reduced to (decoded length,
//!   UTF-8 validity) and dropped at once. The list/ref DTOs have no value
//!   field by construction. `stringData` is never decoded.
//! - ConfigMap values are sanitized for display (OQ-24-12: `\n` and `\t`
//!   survive, every other control/bidi/zero-width/tag char is neutralized)
//!   and capped per value; no key-name based redaction (OQ-24-2).
//! - Every name that reaches a URL path is validated first (`ResourceRef`);
//!   untrusted ref names from a pod document are validated before any GET
//!   and render as `NotFound` rows when invalid (OQ-24-14).
//! - Errors are static: API errors go through `map_kube_error` (the server
//!   `Status.message` is never kept). Nothing here logs.
//! - Pod refs: 403/404 of a referenced object are row variants, never `Err`
//!   (one bad ref never fails the panel); the pod itself failing IS an `Err`.
//!   Rows past the 16-distinct-object cap stay listed but unresolved
//!   (`NotFound` + `truncated`, OQ-24-15 — the frozen enums have no
//!   "skipped" variant; the UI must show the truncated notice).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::time::Duration;

use k8s_openapi::ByteString;
use k8x_core::redact::is_valid_secret_key;
use k8x_core::{K8sErrorCode, K8xError};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped, request_timeout, response_too_large};
use crate::error::map_kube_error;
use crate::manifest::ResourceRef;
use crate::sanitize::{CAP_MARKER, neutralize_char, sanitize_capped};

/// Body cap of every config-data GET (design.md "24-1": 4 MiB).
pub const CONFIG_DATA_RESPONSE_MAX_BYTES: usize = 4 * 1024 * 1024;
/// Per-value display cap, in chars (OQ-24-12: capped like `sanitize_capped`).
pub const CONFIG_VALUE_MAX_CHARS: usize = 64 * 1024;
/// Max `entries` / `binary` / `keys` / key-list rows kept (rest ⇒ `truncated`).
pub const CONFIG_ENTRIES_MAX: usize = 256;
/// Max distinct ConfigMap/Secret objects fetched by one pod-refs call.
pub const POD_REFS_OBJECTS_MAX: usize = 16;
/// Max env rows kept (across all containers).
pub const POD_REFS_ENV_MAX: usize = 128;
/// Max envFrom rows kept (across all containers).
pub const POD_REFS_ENV_FROM_MAX: usize = 64;
/// Max volume rows kept.
pub const POD_REFS_VOLUMES_MAX: usize = 64;
/// Bound for send + body read of one config-data GET.
pub const CONFIG_DATA_TIMEOUT: Duration = Duration::from_secs(10);
/// Total budget of one `get_pod_config_refs` call (OQ-24-13/16).
pub const POD_CONFIG_REFS_TIMEOUT: Duration = Duration::from_secs(15);
/// Longest displayed name/prefix/type text kept (chars).
const MAX_TEXT_CHARS: usize = 253;

// ---------------------------------------------------------------------------
// Wire DTOs (frozen by crates/k8x-core/tests/wire_config_data.rs)
// ---------------------------------------------------------------------------

/// ConfigMap `data` (sanitized, capped) + `binaryData` (key + size only).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConfigMapData {
    /// Sorted by key ascending; at most [`CONFIG_ENTRIES_MAX`].
    pub entries: Vec<ConfigEntry>,
    /// Sorted by key ascending; at most [`CONFIG_ENTRIES_MAX`]; never bytes.
    pub binary: Vec<BinaryEntry>,
    /// More entries or binary keys than the cap were served.
    pub truncated: bool,
}

/// One sanitized ConfigMap `data` value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConfigEntry {
    pub key: String,
    /// Sanitized for display; at most [`CONFIG_VALUE_MAX_CHARS`] chars.
    pub value: String,
    /// The value exceeded the per-value cap and was cut.
    pub truncated: bool,
}

/// One ConfigMap `binaryData` key: decoded size only, never bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BinaryEntry {
    pub key: String,
    pub byte_len: u32,
}

/// Secret key list: names + decoded sizes. NO value field, by construction.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SecretKeys {
    /// Sorted by key ascending; at most [`CONFIG_ENTRIES_MAX`].
    pub keys: Vec<SecretKeyInfo>,
    /// The Secret `type` field, sanitized (≤ 253 chars); `Opaque` if absent.
    pub secret_type: String,
    /// More keys than the cap were served.
    pub truncated: bool,
}

/// One Secret data key: decoded length + UTF-8 validity. NO value field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SecretKeyInfo {
    pub key: String,
    pub byte_len: u32,
    /// The decoded bytes are not valid UTF-8 (not revealable as text).
    pub binary: bool,
}

/// Which config object a ref points at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ConfigKind {
    ConfigMap,
    Secret,
}

/// Resolved value of one env `valueFrom` ref. A Secret ref is ALWAYS `Masked`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RefValue {
    /// A ConfigMap value (sanitized, capped).
    Value { value: String, truncated: bool },
    /// A Secret key: decoded length + UTF-8 validity only, never a value.
    Masked { byte_len: u32, binary: bool },
    /// Object or key missing, ref name invalid, or past the object cap.
    NotFound,
    /// The object GET was refused (403/401).
    Forbidden,
}

/// Key list of one envFrom/volume ref.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum KeyList {
    /// Sorted by key ascending; at most [`CONFIG_ENTRIES_MAX`].
    Keys {
        keys: Vec<String>,
        truncated: bool,
    },
    NotFound,
    Forbidden,
}

/// One env `configMapKeyRef` / `secretKeyRef` row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EnvRef {
    pub container: String,
    pub name: String,
    pub kind: ConfigKind,
    pub object: String,
    pub key: String,
    pub value: RefValue,
}

/// One env `envFrom` row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EnvFromRef {
    pub container: String,
    pub kind: ConfigKind,
    pub object: String,
    pub prefix: String,
    pub optional: bool,
    pub keys: KeyList,
}

/// One ConfigMap/Secret volume row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VolumeRef {
    pub volume: String,
    pub kind: ConfigKind,
    pub object: String,
    pub optional: bool,
    pub keys: KeyList,
}

/// All config refs of one pod, resolved lazily by `resource_pod_config_refs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodConfigRefs {
    pub env: Vec<EnvRef>,
    pub env_from: Vec<EnvFromRef>,
    pub volumes: Vec<VolumeRef>,
    /// A row cap or the 16-distinct-object cap was hit; rows past the object
    /// cap are listed as `NotFound` (OQ-24-15 — show the truncated notice).
    pub truncated: bool,
}

// ---------------------------------------------------------------------------
// Narrow wire decode (no typed ConfigMap/Secret/Pod: their derived `Debug`
// would print values). Only the fields read below exist; everything else
// (incl. Secret `stringData`) is skipped by serde. Deliberately no `Debug`.
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct WireConfigMap {
    #[serde(default)]
    data: Option<BTreeMap<String, String>>,
    #[serde(default, rename = "binaryData")]
    binary_data: Option<BTreeMap<String, ByteString>>,
}

#[derive(Deserialize)]
struct WireSecret {
    #[serde(default)]
    data: Option<BTreeMap<String, ByteString>>,
    #[serde(default, rename = "type")]
    type_: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WirePod {
    spec: WirePodSpec,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WirePodSpec {
    containers: Vec<WireContainer>,
    volumes: Vec<WireVolume>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireContainer {
    name: String,
    env: Vec<WireEnv>,
    env_from: Vec<WireEnvFrom>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireEnv {
    name: String,
    value_from: Option<WireValueFrom>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireValueFrom {
    config_map_key_ref: Option<WireKeyRef>,
    secret_key_ref: Option<WireKeyRef>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireKeyRef {
    name: String,
    key: String,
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
struct WireVolume {
    name: String,
    config_map: Option<WireObjectRef>,
    secret: Option<WireSecretVolume>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireSecretVolume {
    secret_name: String,
    optional: Option<bool>,
}

// ---------------------------------------------------------------------------
// ConfigMap data
// ---------------------------------------------------------------------------

/// GET one ConfigMap and return its sanitized `data` values plus
/// `binaryData` keys with decoded sizes (never bytes).
///
/// # Errors
/// Validation (zero requests, `IpcValidation`); `map_kube_error(.., "get",
/// "configmaps", ns)` for API errors (static hint, no server message);
/// `response too large`; `invalid response`; `timeout`.
pub async fn get_configmap_data(
    conn: &ClusterConnection,
    ns: &str,
    name: &str,
    timeout: Duration,
) -> Result<ConfigMapData, K8xError> {
    let target = core_ref("configmaps", ns, name);
    validate_static(&target)?;
    let body = fetch_object(conn, &target, timeout).await?;
    let wire: WireConfigMap = serde_json::from_slice(&body).map_err(|_| invalid_response())?;
    drop(body);
    Ok(build_configmap_data(wire))
}

fn build_configmap_data(wire: WireConfigMap) -> ConfigMapData {
    let data = wire.data.unwrap_or_default();
    let binary = wire.binary_data.unwrap_or_default();
    let truncated = data.len() > CONFIG_ENTRIES_MAX || binary.len() > CONFIG_ENTRIES_MAX;
    // BTreeMap iteration is key-ascending (OQ-24-15).
    let entries = data
        .into_iter()
        .take(CONFIG_ENTRIES_MAX)
        .map(|(key, value)| {
            let (value, cut) = sanitize_value_capped(&value, CONFIG_VALUE_MAX_CHARS);
            ConfigEntry {
                key,
                value,
                truncated: cut,
            }
        })
        .collect();
    let binary = binary
        .into_iter()
        .take(CONFIG_ENTRIES_MAX)
        .map(|(key, ByteString(bytes))| BinaryEntry {
            key,
            byte_len: len_u32(bytes.len()),
        })
        .collect();
    ConfigMapData {
        entries,
        binary,
        truncated,
    }
}

// ---------------------------------------------------------------------------
// Secret keys (NEVER values)
// ---------------------------------------------------------------------------

/// GET one Secret and return its key names with decoded sizes and UTF-8
/// validity. No value (decoded or base64) is retained in the result.
///
/// # Errors
/// As [`get_configmap_data`] with `"secrets"`; invalid base64 in `data` is
/// `invalid response` (static, never echoed — OQ-24-18).
pub async fn get_secret_keys(
    conn: &ClusterConnection,
    ns: &str,
    name: &str,
    timeout: Duration,
) -> Result<SecretKeys, K8xError> {
    let target = core_ref("secrets", ns, name);
    validate_static(&target)?;
    let body = fetch_object(conn, &target, timeout).await?;
    let wire: WireSecret = serde_json::from_slice(&body).map_err(|_| invalid_response())?;
    drop(body);
    Ok(build_secret_keys(wire))
}

fn build_secret_keys(wire: WireSecret) -> SecretKeys {
    let data = wire.data.unwrap_or_default();
    let truncated = data.len() > CONFIG_ENTRIES_MAX;
    // Reduce each entry to (length, UTF-8 validity) and drop the bytes at
    // once; entries past the cap are dropped without ever being inspected.
    let keys = data
        .into_iter()
        .take(CONFIG_ENTRIES_MAX)
        .map(|(key, ByteString(bytes))| {
            let info = SecretKeyInfo {
                key,
                byte_len: len_u32(bytes.len()),
                binary: std::str::from_utf8(&bytes).is_err(),
            };
            drop(bytes);
            info
        })
        .collect();
    let secret_type = wire
        .type_
        .map(|t| sanitize_capped(&t, MAX_TEXT_CHARS))
        .unwrap_or_else(|| "Opaque".to_owned());
    SecretKeys {
        keys,
        secret_type,
        truncated,
    }
}

// ---------------------------------------------------------------------------
// Pod config refs
// ---------------------------------------------------------------------------

/// GET one pod, then resolve its env / envFrom / volume ConfigMap+Secret
/// refs in the pod's namespace: ConfigMap env values are resolved, every
/// Secret env ref is `Masked`, envFrom/volumes list keys only.
///
/// `timeout` is the TOTAL budget (OQ-24-16): on expiry a static `timeout`
/// error. Each distinct object is fetched at most once, at most
/// [`POD_REFS_OBJECTS_MAX`] objects; rows past that cap stay listed as
/// `NotFound` with `truncated = true` (OQ-24-15).
///
/// # Errors
/// Validation (zero requests); the pod GET's API errors (403/404 included)
/// are `Err`; `response too large`; `invalid response`; `timeout`. A
/// referenced object's 403/404 is a row variant, never `Err`.
pub async fn get_pod_config_refs(
    conn: &ClusterConnection,
    ns: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodConfigRefs, K8xError> {
    let target = core_ref("pods", ns, pod);
    validate_static(&target)?;
    let per_get = CONFIG_DATA_TIMEOUT.min(timeout);
    let run = async {
        let body = fetch_object(conn, &target, per_get).await?;
        let wire: WirePod = serde_json::from_slice(&body).map_err(|_| invalid_response())?;
        drop(body);
        resolve_pod_refs(conn, ns, wire, per_get).await
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
}

/// One collected row before resolution (object name still unvalidated).
struct EnvRow {
    container: String,
    name: String,
    kind: ConfigKind,
    object: String,
    key: String,
}

struct EnvFromRow {
    container: String,
    kind: ConfigKind,
    object: String,
    prefix: String,
    optional: bool,
}

struct VolumeRow {
    volume: String,
    kind: ConfigKind,
    object: String,
    optional: bool,
}

/// Resolved state of one fetched object. Secret state carries sizes only.
enum ObjectState {
    ConfigMap {
        data: BTreeMap<String, String>,
        keys: Vec<String>,
        keys_truncated: bool,
    },
    Secret {
        meta: BTreeMap<String, (u32, bool)>,
        keys: Vec<String>,
        keys_truncated: bool,
    },
    Forbidden,
    NotFound,
}

async fn resolve_pod_refs(
    conn: &ClusterConnection,
    ns: &str,
    wire: WirePod,
    per_get: Duration,
) -> Result<PodConfigRefs, K8xError> {
    let mut truncated = false;

    // Collect rows in pod order, capped (env 128 / envFrom 64 / volumes 64).
    let mut env_rows: Vec<EnvRow> = Vec::new();
    let mut env_from_rows: Vec<EnvFromRow> = Vec::new();
    let mut env_count = 0usize;
    let mut env_from_count = 0usize;
    for container in wire.spec.containers {
        let cname = sanitize_capped(&container.name, MAX_TEXT_CHARS);
        for env in container.env {
            let Some(from) = env.value_from else { continue };
            let (kind, r) = match (from.config_map_key_ref, from.secret_key_ref) {
                (Some(r), _) => (ConfigKind::ConfigMap, r),
                (None, Some(r)) => (ConfigKind::Secret, r),
                (None, None) => continue,
            };
            env_count += 1;
            if env_rows.len() < POD_REFS_ENV_MAX {
                env_rows.push(EnvRow {
                    container: cname.clone(),
                    name: sanitize_capped(&env.name, MAX_TEXT_CHARS),
                    kind,
                    object: r.name,
                    key: r.key,
                });
            }
        }
        for from in container.env_from {
            let (kind, r) = match (from.config_map_ref, from.secret_ref) {
                (Some(r), _) => (ConfigKind::ConfigMap, r),
                (None, Some(r)) => (ConfigKind::Secret, r),
                (None, None) => continue,
            };
            env_from_count += 1;
            if env_from_rows.len() < POD_REFS_ENV_FROM_MAX {
                env_from_rows.push(EnvFromRow {
                    container: cname.clone(),
                    kind,
                    object: r.name,
                    prefix: sanitize_capped(from.prefix.as_deref().unwrap_or_default(), MAX_TEXT_CHARS),
                    optional: r.optional.unwrap_or(false),
                });
            }
        }
    }
    let mut volume_rows: Vec<VolumeRow> = Vec::new();
    let mut volume_count = 0usize;
    for volume in wire.spec.volumes {
        let (kind, object, optional) = match (volume.config_map, volume.secret) {
            (Some(r), _) => (ConfigKind::ConfigMap, r.name, r.optional.unwrap_or(false)),
            (None, Some(r)) => (ConfigKind::Secret, r.secret_name, r.optional.unwrap_or(false)),
            (None, None) => continue,
        };
        volume_count += 1;
        if volume_rows.len() < POD_REFS_VOLUMES_MAX {
            volume_rows.push(VolumeRow {
                volume: sanitize_capped(&volume.name, MAX_TEXT_CHARS),
                kind,
                object,
                optional,
            });
        }
    }
    truncated |= env_count > POD_REFS_ENV_MAX
        || env_from_count > POD_REFS_ENV_FROM_MAX
        || volume_count > POD_REFS_VOLUMES_MAX;

    // Register distinct objects in row order (env, envFrom, volumes); only
    // validated names ever reach a path. Invalid names render as NotFound
    // rows and consume no object slot (OQ-24-14).
    let mut order: Vec<(ConfigKind, String)> = Vec::new();
    let mut index: HashMap<(ConfigKind, String), usize> = HashMap::new();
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
    for row in &env_rows {
        register(row.kind, &row.object, &mut truncated);
    }
    for row in &env_from_rows {
        register(row.kind, &row.object, &mut truncated);
    }
    for row in &volume_rows {
        register(row.kind, &row.object, &mut truncated);
    }

    // One GET per registered object; 403/401 -> Forbidden, every other
    // failure -> NotFound (the frozen enums have no transport variant;
    // OQ-24-15 precedent — the panel never fails on one bad ref).
    let mut states: Vec<ObjectState> = Vec::with_capacity(order.len());
    for (kind, name) in &order {
        let target = core_ref(kind_resource(*kind), ns, name);
        let state = match fetch_object(conn, &target, per_get).await {
            Ok(body) => match kind {
                ConfigKind::ConfigMap => match serde_json::from_slice::<WireConfigMap>(&body) {
                    Ok(wire) => configmap_state(wire),
                    Err(_) => ObjectState::NotFound,
                },
                ConfigKind::Secret => match serde_json::from_slice::<WireSecret>(&body) {
                    Ok(wire) => secret_state(wire),
                    Err(_) => ObjectState::NotFound,
                },
            },
            Err(K8xError::K8s { code, .. }) if code.is_permission() => ObjectState::Forbidden,
            Err(_) => ObjectState::NotFound,
        };
        states.push(state);
    }
    let lookup = |kind: ConfigKind, object: &str| -> Option<&ObjectState> {
        index.get(&(kind, object.to_owned())).map(|&i| &states[i])
    };

    // Render rows.
    let env = env_rows
        .into_iter()
        .map(|row| {
            let value = if !is_valid_secret_key(&row.key) {
                RefValue::NotFound
            } else {
                match lookup(row.kind, &row.object) {
                    Some(ObjectState::ConfigMap { data, .. }) => match data.get(&row.key) {
                        Some(v) => {
                            let (value, cut) = sanitize_value_capped(v, CONFIG_VALUE_MAX_CHARS);
                            RefValue::Value {
                                value,
                                truncated: cut,
                            }
                        }
                        None => RefValue::NotFound,
                    },
                    Some(ObjectState::Secret { meta, .. }) => match meta.get(&row.key) {
                        Some(&(byte_len, binary)) => RefValue::Masked { byte_len, binary },
                        None => RefValue::NotFound,
                    },
                    Some(ObjectState::Forbidden) => RefValue::Forbidden,
                    _ => RefValue::NotFound,
                }
            };
            EnvRef {
                container: row.container,
                name: row.name,
                kind: row.kind,
                // Raw ref names/keys are only used for lookup; what crosses
                // IPC is sanitized and capped like every other cluster text.
                object: sanitize_capped(&row.object, MAX_TEXT_CHARS),
                key: sanitize_capped(&row.key, MAX_TEXT_CHARS),
                value,
            }
        })
        .collect();
    let env_from = env_from_rows
        .into_iter()
        .map(|row| EnvFromRef {
            container: row.container,
            kind: row.kind,
            object: sanitize_capped(&row.object, MAX_TEXT_CHARS),
            prefix: row.prefix,
            optional: row.optional,
            keys: key_list(lookup(row.kind, &row.object)),
        })
        .collect();
    let volumes = volume_rows
        .into_iter()
        .map(|row| VolumeRef {
            volume: row.volume,
            kind: row.kind,
            object: sanitize_capped(&row.object, MAX_TEXT_CHARS),
            optional: row.optional,
            keys: key_list(lookup(row.kind, &row.object)),
        })
        .collect();
    Ok(PodConfigRefs {
        env,
        env_from,
        volumes,
        truncated,
    })
}

fn configmap_state(wire: WireConfigMap) -> ObjectState {
    let data = wire.data.unwrap_or_default();
    let binary = wire.binary_data.unwrap_or_default();
    let mut all: BTreeSet<String> = data.keys().cloned().collect();
    all.extend(binary.keys().cloned());
    let keys_truncated = all.len() > CONFIG_ENTRIES_MAX;
    let keys = all.into_iter().take(CONFIG_ENTRIES_MAX).collect();
    ObjectState::ConfigMap {
        data,
        keys,
        keys_truncated,
    }
}

fn secret_state(wire: WireSecret) -> ObjectState {
    let data = wire.data.unwrap_or_default();
    let keys_truncated = data.len() > CONFIG_ENTRIES_MAX;
    // Sizes + UTF-8 validity only; the decoded bytes are dropped at once.
    let meta: BTreeMap<String, (u32, bool)> = data
        .into_iter()
        .take(CONFIG_ENTRIES_MAX)
        .map(|(key, ByteString(bytes))| {
            let pair = (len_u32(bytes.len()), std::str::from_utf8(&bytes).is_err());
            drop(bytes);
            (key, pair)
        })
        .collect();
    let keys = meta.keys().cloned().collect();
    ObjectState::Secret {
        meta,
        keys,
        keys_truncated,
    }
}

fn key_list(state: Option<&ObjectState>) -> KeyList {
    match state {
        Some(ObjectState::ConfigMap {
            keys, keys_truncated, ..
        })
        | Some(ObjectState::Secret {
            keys, keys_truncated, ..
        }) => KeyList::Keys {
            keys: keys.clone(),
            truncated: *keys_truncated,
        },
        Some(ObjectState::Forbidden) => KeyList::Forbidden,
        _ => KeyList::NotFound,
    }
}

// ---------------------------------------------------------------------------
// Shared helpers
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

/// `ResourceRef::validate` with a STATIC error message: the shared validator
/// echoes an escaped preview of the offending value, and these tests pin that
/// a marker embedded in an invalid name never appears in the error (same
/// ruling as the 24-0 NIT on `validate_reveal_target`). Zero requests either
/// way.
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

/// OQ-24-12: like `neutralize_char`, but `\n` and `\t` survive so multi-line
/// values (nginx.conf, YAML) render in a wrapped `<pre>`. Every other
/// control/bidi/zero-width/tag char is still neutralized.
fn value_char(c: char) -> char {
    match c {
        '\n' | '\t' => c,
        other => neutralize_char(other),
    }
}

/// Sanitize AND cap in one bounded pass (same shape as `sanitize_capped`,
/// with [`value_char`]); returns the text and whether it was cut. Reads at
/// most `max_chars + 1` chars, allocates `O(max_chars)`.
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
