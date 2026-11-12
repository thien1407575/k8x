//! API discovery for the generic resource table (CS-13a-1, Zone B).
//!
//! **Aggregated discovery only** (UXR-28 #2): two GETs — `/api` and `/apis` —
//! with `Accept: application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList…`
//! instead of one request per group/version. Legacy (per-group) discovery is
//! NOT implemented (design.md Q1): a server that answers with a plain
//! `APIVersions` / `APIGroupList` gets a typed, actionable error.
//!
//! Contract (openspec/changes/cs-13a-discovery-generic-table/design.md — frozen;
//! tests `crates/k8x-kube/tests/discovery.rs`):
//!
//! - **Bounded reads only.** Bodies are read through [`fetch_capped`]
//!   (`Client::request_stream` + `take(cap + 1)`), never `Client::request` /
//!   `request_text` / `list_api_groups_aggregated` — kube logs the whole body
//!   at `warn` on a decode error and reads it unbounded. Body > cap ⇒
//!   `K8s { Unknown, reason: "response too large", hint }`.
//! - **Untrusted input.** The documents are cluster data (aggregated API
//!   servers and CRDs are installed by anyone with cluster-admin-ish rights).
//!   Every name that can later reach a URL path is validated here
//!   ([`parse_aggregated`] rules below); nothing from the body is ever logged
//!   or echoed into an error (static reasons/hints only).
//! - [`parse_aggregated`] (pure):
//!   1. each document must be a JSON object whose `kind` is
//!      `"APIGroupDiscoveryList"`; any other `kind` (legacy `APIVersions` /
//!      `APIGroupList`) ⇒ `K8s { Unknown, reason: "aggregated discovery unsupported",
//!      hint }` (hint mentions "aggregated discovery"); not JSON / not an object /
//!      wrong shape ⇒ `K8s { Unknown, reason: "invalid discovery response", hint }`.
//!   2. Order: `/api` (core, group `""`) first, then `/apis`; document order
//!      for groups → versions → resources. `preferred` = the version is the
//!      **first** listed version of its group.
//!   3. Group: `""` (core) or DNS-1123 subdomain (≤ 253). Version: DNS-1035
//!      label (`[a-z]([-a-z0-9]*[a-z0-9])?`, ≤ 63). Resource: DNS-1123 label
//!      (≤ 63). Kind (`responseKind.kind`): `[A-Za-z][A-Za-z0-9]*`, ≤ 63.
//!      Scope: `"Namespaced"` ⇒ true, `"Cluster"` ⇒ false. A group/version
//!      that fails validation drops all its resources; every dropped resource
//!      entry (invalid group/version/resource/kind/scope, missing fields,
//!      duplicate `(group, version, resource)` — first wins) counts once in
//!      `skipped`.
//!   4. `singular`: valid DNS-1123 label, else `kind` lowercased. `shortNames`
//!      / `categories`: invalid entries dropped individually (not counted),
//!      deduped, first [`MAX_SHORT_NAMES`] / [`MAX_CATEGORIES`] kept.
//!      `verbs`: only [`KNOWN_VERBS`], in `KNOWN_VERBS` order, deduped.
//!      Subresources (`subresources[]`) never become entries.
//!   5. At most [`MAX_DISCOVERY_RESOURCES`] entries; the rest are dropped and
//!      `truncated = true` (not counted in `skipped`).
//!   6. A version with `freshness == "Stale"` keeps its resources and adds
//!      `"<group>/<version>"` (core: `"<version>"`) to `staleGroupVersions`
//!      (≤ [`MAX_STALE_GROUP_VERSIONS`], document order).
//!   7. `fetchedAt` = the injected timestamp, RFC 3339.
//! - [`discover`]: GET `/api` and `/apis` (concurrently) with
//!   [`ACCEPT_AGGREGATED_DISCOVERY`], each body ≤ [`MAX_DISCOVERY_BYTES`]; the
//!   whole operation is bounded by `timeout` ⇒ `K8s { Unknown, reason: "timeout",
//!   hint }`; API/transport errors ⇒ `error::map_kube_error(err, "get", "/api"
//!   | "/apis", None)`; then [`parse_aggregated`] with `Timestamp::now()`.
//!   GET only — never any other verb.
//! - [`DiscoveryCache`] (pure, generic over the connection type so tests can
//!   use `Arc<()>`): one entry per cluster id holding a `Weak` to the
//!   connection it was fetched with. `get` returns the value only when the
//!   entry is younger than the TTL **and** was fetched with the same live
//!   connection (`Weak` pointer equality — a reconnect replaces the `Arc`, so
//!   the old entry is a miss; the `Weak` keeps the allocation, so the address
//!   cannot be reused). `insert` first prunes dead/expired entries, then
//!   evicts the oldest entry when a new key would exceed `max_clusters`.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use futures::AsyncReadExt as _;
use k8s_openapi::jiff::Timestamp;
use k8s_openapi::serde_json::Value;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::ListParams;
use serde::Serialize;
use serde::de::{self, DeserializeSeed, IgnoredAny, MapAccess, SeqAccess, Visitor};

use crate::client::ClusterConnection;
use crate::error::map_kube_error;
use crate::logs::{is_dns1123_label, is_dns1123_subdomain};

/// Bound for one discovery run (both documents, send + body).
pub const DISCOVERY_TIMEOUT: Duration = Duration::from_secs(15);
/// Cached discovery is reused for this long (manual refresh bypasses it).
pub const DISCOVERY_TTL: Duration = Duration::from_secs(300);
/// Cap per discovery document (`/api`, `/apis`). Clusters with hundreds of
/// CRDs serve a few MiB; partial JSON cannot be parsed, so over-cap fails.
pub const MAX_DISCOVERY_BYTES: usize = 16 * 1024 * 1024;
/// Cap on resource entries kept (all groups/versions); rest ⇒ `truncated`.
pub const MAX_DISCOVERY_RESOURCES: usize = 5000;
pub const MAX_SHORT_NAMES: usize = 16;
pub const MAX_CATEGORIES: usize = 16;
pub const MAX_STALE_GROUP_VERSIONS: usize = 64;
pub const MAX_KIND_LEN: usize = 63;
/// Max clusters held by one [`DiscoveryCache`].
pub const DISCOVERY_CACHE_CLUSTERS: usize = 32;
/// Minimum gap between two FORCED (cache-bypassing) discovery runs of one
/// cluster — `refresh = true` and the unknown-GVR retry (CS-H1, CS-13a L4).
pub const DISCOVERY_MIN_FORCED_REFRESH: Duration = Duration::from_secs(10);
/// Same negotiation as kube's `ACCEPT_AGGREGATED_DISCOVERY_V2` (v2, then
/// v2beta1, then plain JSON — the last one lets legacy servers answer so we
/// can report "unsupported" instead of a bare 406).
pub const ACCEPT_AGGREGATED_DISCOVERY: &str = "application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList,application/json;g=apidiscovery.k8s.io;v=v2beta1;as=APIGroupDiscoveryList,application/json";
/// Verbs that may appear in [`ApiResourceInfo::verbs`] (in this order).
pub const KNOWN_VERBS: [&str; 8] = [
    "get",
    "list",
    "watch",
    "create",
    "update",
    "patch",
    "delete",
    "deletecollection",
];

/// One listable-or-not API resource (one group/version/resource triple).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ApiResourceInfo {
    /// `""` = core group.
    pub group: String,
    pub version: String,
    /// Plural resource name (URL segment), e.g. `deployments`.
    pub resource: String,
    pub kind: String,
    pub singular: String,
    pub namespaced: bool,
    pub verbs: Vec<String>,
    pub short_names: Vec<String>,
    pub categories: Vec<String>,
    /// The group's preferred (first listed) version.
    pub preferred: bool,
}

/// Sanitized result of one discovery run (wire, camelCase).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ClusterDiscovery {
    pub resources: Vec<ApiResourceInfo>,
    /// `"<group>/<version>"` (core: `"<version>"`) served by an unavailable
    /// aggregated API (`freshness: Stale`).
    pub stale_group_versions: Vec<String>,
    /// Resource entries dropped by validation (never echoed).
    pub skipped: u32,
    /// More than [`MAX_DISCOVERY_RESOURCES`] entries were served.
    pub truncated: bool,
    /// RFC 3339 time the documents were fetched.
    pub fetched_at: String,
}

/// Parse the two aggregated discovery documents (module contract §parse).
///
/// # Errors
/// `K8s { Unknown, "aggregated discovery unsupported" | "invalid discovery response" }`.
pub fn parse_aggregated(
    core: &[u8],
    apis: &[u8],
    fetched_at: Timestamp,
) -> Result<ClusterDiscovery, K8xError> {
    let mut state = ParseState::default();
    parse_doc(core, &mut state)?;
    parse_doc(apis, &mut state)?;
    Ok(ClusterDiscovery {
        resources: state.resources,
        stale_group_versions: state.stale,
        skipped: state.skipped,
        truncated: state.truncated,
        fetched_at: fetched_at.to_string(),
    })
}

/// Run aggregated discovery against a connected cluster (module contract §discover).
///
/// # Errors
/// Timeout, mapped API/transport errors, `response too large`, parse errors.
pub async fn discover(conn: &ClusterConnection, timeout: Duration) -> Result<ClusterDiscovery, K8xError> {
    let lp = ListParams::default();
    let run = async {
        let (core, apis) = tokio::join!(
            fetch_capped(
                conn.client(),
                "/api",
                ACCEPT_AGGREGATED_DISCOVERY,
                &lp,
                MAX_DISCOVERY_BYTES
            ),
            fetch_capped(
                conn.client(),
                "/apis",
                ACCEPT_AGGREGATED_DISCOVERY,
                &lp,
                MAX_DISCOVERY_BYTES
            ),
        );
        let core = core.map_err(|e| fetch_error(e, "/api"))?;
        let apis = apis.map_err(|e| fetch_error(e, "/apis"))?;
        parse_aggregated(&core, &apis, Timestamp::now())
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
}

/// Static error for a discovery run that outlived its budget.
pub(crate) fn request_timeout() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "timeout".to_owned(),
        hint: "the API server did not respond in time — check the cluster connection and retry".to_owned(),
    }
}

/// Map a [`fetch_capped`] failure of a discovery GET (static reasons only).
fn fetch_error(err: FetchError, path: &str) -> K8xError {
    match err {
        FetchError::Kube(e) => map_kube_error(&e, "get", path, None),
        FetchError::TooLarge => response_too_large("discovery document", MAX_DISCOVERY_BYTES),
        FetchError::Read => invalid_discovery_response(),
    }
}

/// Static error for a server without aggregated discovery (never server text).
fn unsupported_aggregated() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "aggregated discovery unsupported".to_owned(),
        hint: "the API server answered with legacy discovery — aggregated discovery \
               (Kubernetes 1.30+) is required; upgrade the cluster and retry"
            .to_owned(),
    }
}

/// Static error for an unusable discovery payload (never carries server text).
pub(crate) fn invalid_discovery_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid discovery response".to_owned(),
        hint: "the API server returned an unusable discovery document — retry; if it persists, \
               check the cluster's aggregated API services (`kubectl get apiservices`)"
            .to_owned(),
    }
}

// ---------------------------------------------------------------------------
// Streaming parse — bounded: one transient resource entry at a time; once the
// entry budget is exhausted the rest of the documents is drained with
// `IgnoredAny` (no allocation, no counting). Rare field orders (versions
// before metadata, resources before version) are handled with capped buffers.
// ---------------------------------------------------------------------------

/// DNS-1035 label: ≤63 bytes, `[a-z]([-a-z0-9]*[a-z0-9])?` (version names).
pub(crate) fn is_dns1035_label(s: &str) -> bool {
    let alnum = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 63
        && b[0].is_ascii_lowercase()
        && alnum(&b[b.len() - 1])
        && b.iter().all(|c| alnum(c) || *c == b'-')
}

fn group_valid(group: &str) -> bool {
    group.is_empty() || is_dns1123_subdomain(group)
}

#[derive(Default)]
struct ParseState {
    resources: Vec<ApiResourceInfo>,
    stale: Vec<String>,
    skipped: u32,
    truncated: bool,
    seen: HashSet<(String, String, String)>,
}

impl ParseState {
    /// Count one dropped entry (never counted once truncation started).
    fn skip(&mut self) {
        if !self.truncated {
            self.skipped = self.skipped.saturating_add(1);
        }
    }

    /// Keep an entry unless it is a duplicate or the budget is exhausted.
    fn push(&mut self, info: ApiResourceInfo) {
        if self.resources.len() >= MAX_DISCOVERY_RESOURCES {
            self.truncated = true;
            return;
        }
        let key = (info.group.clone(), info.version.clone(), info.resource.clone());
        if self.seen.insert(key) {
            self.resources.push(info);
        } else {
            self.skip();
        }
    }

    fn add_stale(&mut self, group: &str, version: &str) {
        if self.stale.len() >= MAX_STALE_GROUP_VERSIONS {
            return;
        }
        let key = if group.is_empty() {
            version.to_owned()
        } else {
            format!("{group}/{version}")
        };
        if !self.stale.contains(&key) {
            self.stale.push(key);
        }
    }
}

/// Deserialize one document; the returned `kind` decides supported/unsupported.
/// Every serde failure maps to the static invalid-response error (server text
/// in serde messages is never propagated).
fn parse_doc(bytes: &[u8], state: &mut ParseState) -> Result<(), K8xError> {
    let mut de = k8s_openapi::serde_json::Deserializer::from_slice(bytes);
    let kind = DocSeed { state }
        .deserialize(&mut de)
        .map_err(|_| invalid_discovery_response())?;
    de.end().map_err(|_| invalid_discovery_response())?;
    if kind == "APIGroupDiscoveryList" {
        Ok(())
    } else {
        Err(unsupported_aggregated())
    }
}

struct DocSeed<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> DeserializeSeed<'de> for DocSeed<'a> {
    type Value = String;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(DocVisitor { state: self.state })
    }
}

struct DocVisitor<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> Visitor<'de> for DocVisitor<'a> {
    type Value = String;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("an aggregated discovery document")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut kind: Option<String> = None;
        let mut items_parsed = false;
        let mut buffered_items: Option<Value> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "kind" => kind = Some(map.next_value()?),
                "items" => match kind.as_deref() {
                    Some("APIGroupDiscoveryList") => {
                        items_parsed = true;
                        map.next_value_seed(ItemsSeed { state: self.state })?;
                    }
                    // Legacy kind: the shape of `items` is irrelevant — the
                    // document is reported as unsupported, not invalid.
                    Some(_) => {
                        map.next_value::<IgnoredAny>()?;
                    }
                    // Rare order: items before kind — buffer (the body cap
                    // bounds this) and replay once the kind is known.
                    None => buffered_items = Some(map.next_value()?),
                },
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        match kind {
            Some(k) if k == "APIGroupDiscoveryList" => {
                if !items_parsed {
                    match buffered_items {
                        Some(value) => ItemsSeed { state: self.state }
                            .deserialize(value)
                            .map_err(de::Error::custom)?,
                        None => return Err(de::Error::custom("missing items")),
                    }
                }
                Ok(k)
            }
            Some(k) => Ok(k),
            None => Err(de::Error::custom("missing kind")),
        }
    }
}

struct ItemsSeed<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> DeserializeSeed<'de> for ItemsSeed<'a> {
    type Value = ();

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(ItemsVisitor { state: self.state })
    }
}

struct ItemsVisitor<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> Visitor<'de> for ItemsVisitor<'a> {
    type Value = ();

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("discovery groups")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let state = self.state;
        loop {
            if state.truncated {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                return Ok(());
            }
            if seq.next_element_seed(GroupSeed { state })?.is_none() {
                return Ok(());
            }
        }
    }
}

struct GroupSeed<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> DeserializeSeed<'de> for GroupSeed<'a> {
    type Value = ();

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(GroupVisitor { state: self.state })
    }
}

struct GroupVisitor<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> Visitor<'de> for GroupVisitor<'a> {
    type Value = ();

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a discovery group")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let state = self.state;
        let mut name: Option<String> = None;
        let mut name_seen = false;
        let mut buffered: Option<Vec<Value>> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "metadata" => {
                    name = map.next_value_seed(MetaNameSeed)?;
                    name_seen = true;
                    if let Some(versions) = buffered.take() {
                        buffered_versions(state, name.as_deref().unwrap_or(""), versions)?;
                    }
                }
                "versions" => {
                    if name_seen {
                        map.next_value_seed(VersionsSeed {
                            state,
                            group: name.as_deref().unwrap_or(""),
                        })?;
                    } else {
                        // Rare order: versions before metadata — buffer (the
                        // body cap bounds this) and replay once the name is known.
                        buffered = Some(map.next_value()?);
                    }
                }
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        if let Some(versions) = buffered {
            // No metadata at all — same as `{}`: the core group.
            buffered_versions(state, "", versions)?;
        }
        Ok(())
    }
}

/// Replay version entries buffered before the group name was known.
fn buffered_versions<E>(state: &mut ParseState, group: &str, versions: Vec<Value>) -> Result<(), E>
where
    E: de::Error,
{
    for (index, value) in versions.into_iter().enumerate() {
        if state.truncated {
            break;
        }
        VersionSeed {
            state,
            group,
            preferred: index == 0,
        }
        .deserialize(value)
        .map_err(de::Error::custom)?;
    }
    Ok(())
}

/// `metadata.name` (lenient: absent/null ⇒ core group `""`).
struct MetaNameSeed;

impl<'de> DeserializeSeed<'de> for MetaNameSeed {
    type Value = Option<String>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(MetaNameVisitor)
    }
}

struct MetaNameVisitor;

impl<'de> Visitor<'de> for MetaNameVisitor {
    type Value = Option<String>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("discovery group metadata")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut name = None;
        while let Some(key) = map.next_key::<String>()? {
            if key == "name" {
                name = map.next_value::<Option<String>>()?;
            } else {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(name)
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E>
    where
        E: de::Error,
    {
        Ok(None)
    }
}

struct VersionsSeed<'a> {
    state: &'a mut ParseState,
    group: &'a str,
}

impl<'a, 'de> DeserializeSeed<'de> for VersionsSeed<'a> {
    type Value = ();

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(VersionsVisitor {
            state: self.state,
            group: self.group,
        })
    }
}

struct VersionsVisitor<'a> {
    state: &'a mut ParseState,
    group: &'a str,
}

impl<'a, 'de> Visitor<'de> for VersionsVisitor<'a> {
    type Value = ();

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("discovery versions")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let state = self.state;
        let mut index = 0usize;
        loop {
            if state.truncated {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                return Ok(());
            }
            let seed = VersionSeed {
                state,
                group: self.group,
                preferred: index == 0,
            };
            if seq.next_element_seed(seed)?.is_none() {
                return Ok(());
            }
            index += 1;
        }
    }
}

struct VersionSeed<'a> {
    state: &'a mut ParseState,
    group: &'a str,
    preferred: bool,
}

impl<'a, 'de> DeserializeSeed<'de> for VersionSeed<'a> {
    type Value = ();

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(VersionVisitor {
            state: self.state,
            group: self.group,
            preferred: self.preferred,
        })
    }
}

struct VersionVisitor<'a> {
    state: &'a mut ParseState,
    group: &'a str,
    preferred: bool,
}

impl<'a, 'de> Visitor<'de> for VersionVisitor<'a> {
    type Value = ();

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a discovery version")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let state = self.state;
        let group = self.group;
        let mut version: Option<String> = None;
        let mut version_seen = false;
        let mut stale = false;
        let mut buffered: Option<(Vec<Value>, bool)> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "version" => {
                    version = Some(map.next_value()?);
                    version_seen = true;
                    if let Some((entries, overflow)) = buffered.take() {
                        buffered_resources(
                            state,
                            group,
                            version.as_deref().unwrap_or(""),
                            self.preferred,
                            entries,
                            overflow,
                        );
                    }
                }
                "freshness" => stale = map.next_value::<String>()? == "Stale",
                "resources" => {
                    if version_seen {
                        map.next_value_seed(ResourcesSeed {
                            state,
                            group,
                            version: version.as_deref().unwrap_or(""),
                            preferred: self.preferred,
                        })?;
                    } else {
                        // Rare order: resources before version — buffer capped.
                        buffered = Some(map.next_value_seed(BufferedResourcesSeed)?);
                    }
                }
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        let v = version.unwrap_or_default();
        if stale && group_valid(group) && is_dns1035_label(&v) {
            state.add_stale(group, &v);
        }
        Ok(())
    }
}

struct ResourcesSeed<'a> {
    state: &'a mut ParseState,
    group: &'a str,
    version: &'a str,
    preferred: bool,
}

impl<'a, 'de> DeserializeSeed<'de> for ResourcesSeed<'a> {
    type Value = ();

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(ResourcesVisitor {
            state: self.state,
            group: self.group,
            version: self.version,
            preferred: self.preferred,
        })
    }
}

struct ResourcesVisitor<'a> {
    state: &'a mut ParseState,
    group: &'a str,
    version: &'a str,
    preferred: bool,
}

impl<'a, 'de> Visitor<'de> for ResourcesVisitor<'a> {
    type Value = ();

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("discovery resources")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let state = self.state;
        if !group_valid(self.group) || !is_dns1035_label(self.version) {
            // Invalid group/version: every entry is dropped and counted.
            while seq.next_element::<IgnoredAny>()?.is_some() {
                state.skip();
            }
            return Ok(());
        }
        loop {
            if state.truncated {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                return Ok(());
            }
            match seq.next_element::<Value>()? {
                Some(value) => match normalize_resource(self.group, self.version, self.preferred, &value) {
                    Some(info) => state.push(info),
                    None => state.skip(),
                },
                None => return Ok(()),
            }
        }
    }
}

/// Resource entries buffered before the version name was known: at most
/// `MAX_DISCOVERY_RESOURCES + 1` values, then drain; overflow ⇒ truncation.
struct BufferedResourcesSeed;

impl<'de> DeserializeSeed<'de> for BufferedResourcesSeed {
    type Value = (Vec<Value>, bool);

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(BufferedResourcesVisitor)
    }
}

struct BufferedResourcesVisitor;

impl<'de> Visitor<'de> for BufferedResourcesVisitor {
    type Value = (Vec<Value>, bool);

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("discovery resources")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut entries: Vec<Value> = Vec::new();
        let mut overflow = false;
        loop {
            if entries.len() > MAX_DISCOVERY_RESOURCES {
                overflow = true;
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                break;
            }
            match seq.next_element::<Value>()? {
                Some(value) => entries.push(value),
                None => break,
            }
        }
        Ok((entries, overflow))
    }
}

/// Apply buffered resource entries once the version name is known.
fn buffered_resources(
    state: &mut ParseState,
    group: &str,
    version: &str,
    preferred: bool,
    entries: Vec<Value>,
    overflow: bool,
) {
    if overflow {
        state.truncated = true;
    }
    let valid = group_valid(group) && is_dns1035_label(version);
    for value in entries {
        if !valid {
            state.skip();
            continue;
        }
        match normalize_resource(group, version, preferred, &value) {
            Some(info) => state.push(info),
            None => state.skip(),
        }
    }
}

/// Validate + normalize one resource entry; `None` ⇒ dropped (counted once).
/// Lenient shape: anything missing/mistyped drops just this entry.
fn normalize_resource(group: &str, version: &str, preferred: bool, value: &Value) -> Option<ApiResourceInfo> {
    let obj = value.as_object()?;
    let resource = obj.get("resource")?.as_str()?;
    if !is_dns1123_label(resource) {
        return None;
    }
    let kind = obj.get("responseKind")?.as_object()?.get("kind")?.as_str()?;
    if kind.is_empty() || kind.len() > MAX_KIND_LEN {
        return None;
    }
    let mut kind_bytes = kind.bytes();
    if !kind_bytes.next().is_some_and(|b| b.is_ascii_alphabetic()) {
        return None;
    }
    if !kind_bytes.all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let namespaced = match obj.get("scope")?.as_str()? {
        "Namespaced" => true,
        "Cluster" => false,
        _ => return None,
    };
    let singular = obj
        .get("singularResource")
        .and_then(Value::as_str)
        .filter(|s| is_dns1123_label(s))
        .map(str::to_owned)
        .unwrap_or_else(|| kind.to_lowercase());
    let mut present = [false; KNOWN_VERBS.len()];
    if let Some(verbs) = obj.get("verbs").and_then(Value::as_array) {
        for verb in verbs.iter().filter_map(Value::as_str) {
            if let Some(i) = KNOWN_VERBS.iter().position(|k| *k == verb) {
                present[i] = true;
            }
        }
    }
    let verbs = KNOWN_VERBS
        .iter()
        .zip(present)
        .filter(|(_, seen)| *seen)
        .map(|(v, _)| (*v).to_owned())
        .collect();
    Some(ApiResourceInfo {
        group: group.to_owned(),
        version: version.to_owned(),
        resource: resource.to_owned(),
        kind: kind.to_owned(),
        singular,
        namespaced,
        verbs,
        short_names: capped_names(obj.get("shortNames"), MAX_SHORT_NAMES),
        categories: capped_names(obj.get("categories"), MAX_CATEGORIES),
        preferred,
    })
}

/// Valid DNS-1123 labels only, deduped, first `cap` kept (invalid entries are
/// dropped individually and never counted).
fn capped_names(value: Option<&Value>, cap: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let Some(arr) = value.and_then(Value::as_array) else {
        return out;
    };
    for name in arr.iter().filter_map(Value::as_str) {
        if out.len() >= cap {
            break;
        }
        if is_dns1123_label(name) && !out.iter().any(|e| e == name) {
            out.push(name.to_owned());
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Bounded GET (shared with `table.rs`) — provided by the planner as the
// compile proof that the Accept header can be set without the `http` crate.
// ---------------------------------------------------------------------------

/// Failure of [`fetch_capped`]. `Kube` carries API/transport errors for
/// `error::map_kube_error` (kube already parsed the error `Status`; its
/// `message` is never used).
#[derive(Debug)]
pub(crate) enum FetchError {
    Kube(kube::Error),
    /// Body exceeded the cap.
    TooLarge,
    /// Body read failed mid-way (connection reset, …) or the header was invalid.
    Read,
}

/// `GET <path>?<list params>` with an explicit `Accept`, body read through
/// `request_stream` and capped at `cap` bytes (`cap + 1` read ⇒ `TooLarge`).
pub(crate) async fn fetch_capped(
    client: &kube::Client,
    path: &str,
    accept: &'static str,
    lp: &ListParams,
    cap: usize,
) -> Result<Vec<u8>, FetchError> {
    let mut req = kube::core::Request::new(path)
        .list(lp)
        .map_err(|e| FetchError::Kube(kube::Error::BuildRequest(e)))?;
    req.headers_mut()
        .insert("accept", accept.parse().map_err(|_| FetchError::Read)?);
    let body = client.request_stream(req).await.map_err(FetchError::Kube)?;
    let limit = u64::try_from(cap).unwrap_or(u64::MAX).saturating_add(1);
    let mut limited = Box::pin(body).take(limit);
    let mut buf = Vec::new();
    limited
        .read_to_end(&mut buf)
        .await
        .map_err(|_| FetchError::Read)?;
    if buf.len() > cap {
        return Err(FetchError::TooLarge);
    }
    Ok(buf)
}

/// Static error for an over-cap body (`what` = "discovery document" / "table page").
pub(crate) fn response_too_large(what: &str, cap: usize) -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "response too large".to_owned(),
        hint: format!(
            "the {what} is larger than {} MiB — narrow the request (namespace, label selector) and retry",
            cap / (1024 * 1024)
        ),
    }
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

struct CacheEntry<C> {
    conn: Weak<C>,
    at: Instant,
    value: Arc<ClusterDiscovery>,
}

/// Per-cluster discovery cache keyed by cluster id + connection identity
/// (module contract §cache). Pure — the caller injects `now`.
pub struct DiscoveryCache<C> {
    ttl: Duration,
    max_clusters: usize,
    entries: HashMap<String, CacheEntry<C>>,
}

impl<C> DiscoveryCache<C> {
    /// `max_clusters` 0 is treated as 1.
    #[must_use]
    pub fn new(ttl: Duration, max_clusters: usize) -> Self {
        Self {
            ttl,
            max_clusters: max_clusters.max(1),
            entries: HashMap::new(),
        }
    }

    /// Fresh value fetched with this very connection, else `None`.
    #[must_use]
    pub fn get(&self, cluster_id: &str, conn: &Arc<C>, now: Instant) -> Option<Arc<ClusterDiscovery>> {
        let entry = self.entries.get(cluster_id)?;
        if now.duration_since(entry.at) >= self.ttl {
            return None;
        }
        // Pointer identity, not value equality: a reconnect replaces the Arc.
        // The Weak keeps the allocation alive, so the address cannot be reused.
        if !std::ptr::eq(entry.conn.as_ptr(), Arc::as_ptr(conn)) {
            return None;
        }
        Some(entry.value.clone())
    }

    /// Store (replacing any entry for `cluster_id`); prunes and evicts first.
    pub fn insert(&mut self, cluster_id: &str, conn: &Arc<C>, now: Instant, value: Arc<ClusterDiscovery>) {
        // Prune dead connections and expired entries before evicting a live one.
        self.entries
            .retain(|_, e| e.conn.strong_count() > 0 && now.duration_since(e.at) < self.ttl);
        if !self.entries.contains_key(cluster_id) && self.entries.len() >= self.max_clusters {
            let oldest = self
                .entries
                .iter()
                .min_by_key(|(_, e)| e.at)
                .map(|(k, _)| k.clone());
            if let Some(key) = oldest {
                self.entries.remove(&key);
            }
        }
        self.entries.insert(
            cluster_id.to_owned(),
            CacheEntry {
                conn: Arc::downgrade(conn),
                at: now,
                value,
            },
        );
    }

    /// Drop the entry of `cluster_id` (no-op when absent).
    pub fn invalidate(&mut self, cluster_id: &str) {
        self.entries.remove(cluster_id);
    }

    /// Number of stored entries (including not-yet-pruned stale ones).
    #[must_use]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Per-cluster throttle of FORCED discovery runs (CS-H1 item 5, CS-13a
    /// L4; design.md §Discovery throttle — frozen): `true` = a cache-bypassing
    /// run may start now for `cluster_id` and `now` is recorded; `false` when
    /// the previous grant for the same id is younger than
    /// [`DISCOVERY_MIN_FORCED_REFRESH`]. Keyed by cluster id only (a reconnect
    /// does not reset it — a reconnect is a plain cache miss, never throttled).
    /// Tracks at most `max_clusters` ids (expired grants pruned first, then the
    /// oldest evicted). Pure — the caller injects `now`.
    pub fn try_force_refresh(&mut self, _cluster_id: &str, _now: Instant) -> bool {
        // STUB (cs-h1 [red]): never throttles (today's behaviour).
        true
    }
}
