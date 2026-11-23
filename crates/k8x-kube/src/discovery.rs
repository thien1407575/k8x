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
//! - **Capped reads.** Bodies are read through [`fetch_capped`]
//!   (`Client::send` with a k8x frame-level cap): 2xx bodies ≤ the call's cap
//!   and decoded with element caps; 4xx/5xx bodies ≤ 64 KiB
//!   (`MAX_ERROR_BODY_BYTES`), classified by the HTTP status; kube-client
//!   never sees/logs these bodies. Body > cap ⇒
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
use std::pin::Pin;
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use http_body::Body as _;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::{GetParams, ListParams};
use serde::Serialize;
use serde::de::{self, DeserializeSeed, IgnoredAny, MapAccess, SeqAccess, Visitor};

use crate::client::ClusterConnection;
use crate::error::{MAX_ERROR_BODY_BYTES, map_kube_error};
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
                CappedGet::List(&lp),
                Some(ACCEPT_AGGREGATED_DISCOVERY),
                MAX_DISCOVERY_BYTES
            ),
            fetch_capped(
                conn.client(),
                "/apis",
                CappedGet::List(&lp),
                Some(ACCEPT_AGGREGATED_DISCOVERY),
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
// `IgnoredAny` (no allocation, no counting). Entries decode into a narrow
// lenient struct (a mistyped field drops just that entry, never the document)
// — no untyped JSON value tree anywhere in the parse path (CS-H1 item 2). Rare
// field orders are handled without `Value` buffers: `items` before `kind` by
// a two-pass read (pass 1 reads only `kind`), `versions` before `metadata`
// and `resources` before `version` by narrow capped buffers (total ≤
// `MAX_DISCOVERY_RESOURCES + 1` buffered entries per document).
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
    /// Remaining slots of the per-document narrow-buffer budget (reset by
    /// [`parse_doc`]): out-of-order `versions`/`resources` may hold at most
    /// `MAX_DISCOVERY_RESOURCES + 1` entries in total; beyond it the rest is
    /// drained and flagged as truncation on replay.
    buffer_budget: usize,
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

/// Deserialize one document in two passes (CS-H1 item 2): pass 1 reads only
/// the top-level `kind` (everything else drained with `IgnoredAny`), so an
/// `items`-before-`kind` document never needs a buffer; pass 2 parses `items`
/// for real once the kind is known. Every serde failure maps to the static
/// invalid-response error (server text in serde messages is never propagated).
fn parse_doc(bytes: &[u8], state: &mut ParseState) -> Result<(), K8xError> {
    // Fresh narrow-buffer budget for this document (shared by both
    // out-of-order buffers below).
    state.buffer_budget = MAX_DISCOVERY_RESOURCES + 1;
    let kind = {
        let mut de = k8s_openapi::serde_json::Deserializer::from_slice(bytes);
        let kind = KindOnlySeed
            .deserialize(&mut de)
            .map_err(|_| invalid_discovery_response())?;
        de.end().map_err(|_| invalid_discovery_response())?;
        kind
    };
    match kind.as_deref() {
        Some("APIGroupDiscoveryList") => {}
        // Legacy kind: the shape of `items` is irrelevant — the document is
        // reported as unsupported, not invalid (pass 1 drained `items`).
        Some(_) => return Err(unsupported_aggregated()),
        None => return Err(invalid_discovery_response()),
    }
    let mut de = k8s_openapi::serde_json::Deserializer::from_slice(bytes);
    DocSeed { state }
        .deserialize(&mut de)
        .map_err(|_| invalid_discovery_response())?;
    de.end().map_err(|_| invalid_discovery_response())?;
    Ok(())
}

/// Pass 1: the top-level `kind` only (`None` when absent); every other key —
/// including `items` of any shape — is drained with `IgnoredAny`.
struct KindOnlySeed;

impl<'de> DeserializeSeed<'de> for KindOnlySeed {
    type Value = Option<String>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(KindOnlyVisitor)
    }
}

struct KindOnlyVisitor;

impl<'de> Visitor<'de> for KindOnlyVisitor {
    type Value = Option<String>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("an aggregated discovery document")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut kind = None;
        while let Some(key) = map.next_key::<String>()? {
            if key == "kind" {
                kind = Some(map.next_value::<String>()?);
            } else {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(kind)
    }
}

/// Pass 2: the kind is already known to be `APIGroupDiscoveryList`.
struct DocSeed<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> DeserializeSeed<'de> for DocSeed<'a> {
    type Value = ();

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
    type Value = ();

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("an aggregated discovery document")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut items_parsed = false;
        while let Some(key) = map.next_key::<String>()? {
            if key == "items" {
                items_parsed = true;
                map.next_value_seed(ItemsSeed { state: self.state })?;
            } else {
                map.next_value::<IgnoredAny>()?;
            }
        }
        if !items_parsed {
            return Err(de::Error::custom("missing items"));
        }
        Ok(())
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
        let mut buffered: Option<(Vec<BufferedVersion>, bool)> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "metadata" => {
                    name = map.next_value_seed(MetaNameSeed)?;
                    name_seen = true;
                    if let Some((versions, overflow)) = buffered.take() {
                        replay_buffered_versions(state, name.as_deref().unwrap_or(""), versions, overflow);
                    }
                }
                "versions" => {
                    if name_seen {
                        map.next_value_seed(VersionsSeed {
                            state,
                            group: name.as_deref().unwrap_or(""),
                        })?;
                    } else {
                        // Rare order: versions before metadata — narrow capped
                        // buffer, replayed once the group name is known.
                        buffered = Some(map.next_value_seed(BufferedVersionsSeed { state })?);
                    }
                }
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        if let Some((versions, overflow)) = buffered {
            // No metadata at all — same as `{}`: the core group.
            replay_buffered_versions(state, "", versions, overflow);
        }
        Ok(())
    }
}

/// One version entry buffered before the group name was known (narrow: the
/// version/freshness fields stay strict, resources are lenient entries).
struct BufferedVersion {
    version: Option<String>,
    stale: bool,
    resources: Vec<RawResource>,
    overflow: bool,
}

/// Decode one buffered version object (same strictness as [`VersionVisitor`]:
/// a non-map entry or a mistyped `version`/`freshness` fails the document).
struct BufferedVersionSeed<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> DeserializeSeed<'de> for BufferedVersionSeed<'a> {
    type Value = BufferedVersion;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(BufferedVersionVisitor { state: self.state })
    }
}

struct BufferedVersionVisitor<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> Visitor<'de> for BufferedVersionVisitor<'a> {
    type Value = BufferedVersion;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a discovery version")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut version = None;
        let mut stale = false;
        let mut resources = Vec::new();
        let mut overflow = false;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "version" => version = Some(map.next_value::<String>()?),
                "freshness" => stale = map.next_value::<String>()? == "Stale",
                "resources" => {
                    let (entries, ov) = map.next_value_seed(CappedRawResourcesSeed { state: self.state })?;
                    resources = entries;
                    overflow = ov;
                }
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        Ok(BufferedVersion {
            version,
            stale,
            resources,
            overflow,
        })
    }
}

/// The `versions` array buffered before `metadata`: at most
/// `MAX_DISCOVERY_RESOURCES + 1` version objects (each already narrow), then
/// drain; overflow ⇒ truncation on replay.
struct BufferedVersionsSeed<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> DeserializeSeed<'de> for BufferedVersionsSeed<'a> {
    type Value = (Vec<BufferedVersion>, bool);

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(BufferedVersionsVisitor { state: self.state })
    }
}

struct BufferedVersionsVisitor<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> Visitor<'de> for BufferedVersionsVisitor<'a> {
    type Value = (Vec<BufferedVersion>, bool);

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("discovery versions")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut versions: Vec<BufferedVersion> = Vec::new();
        let mut overflow = false;
        loop {
            if versions.len() > MAX_DISCOVERY_RESOURCES {
                overflow = true;
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                break;
            }
            match seq.next_element_seed(BufferedVersionSeed { state: self.state })? {
                Some(version) => versions.push(version),
                None => break,
            }
        }
        Ok((versions, overflow))
    }
}

/// Replay version entries buffered before the group name was known (pure —
/// they are already decoded; document order and `preferred` = first listed).
fn replay_buffered_versions(
    state: &mut ParseState,
    group: &str,
    versions: Vec<BufferedVersion>,
    overflow: bool,
) {
    if overflow {
        state.truncated = true;
    }
    for (index, buffered) in versions.into_iter().enumerate() {
        if state.truncated {
            break;
        }
        let version = buffered.version.unwrap_or_default();
        buffered_resources(
            state,
            group,
            &version,
            index == 0,
            buffered.resources,
            buffered.overflow,
        );
        if buffered.stale && group_valid(group) && is_dns1035_label(&version) {
            state.add_stale(group, &version);
        }
    }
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
        let mut buffered: Option<(Vec<RawResource>, bool)> = None;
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
                        // Rare order: resources before version — narrow capped
                        // buffer (shared per-document entry budget).
                        buffered = Some(map.next_value_seed(CappedRawResourcesSeed { state })?);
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
            match seq.next_element_seed(RawResourceSeed)? {
                Some(raw) => match normalize_resource(self.group, self.version, self.preferred, raw) {
                    Some(info) => state.push(info),
                    None => state.skip(),
                },
                None => return Ok(()),
            }
        }
    }
}

/// Resource entries buffered before the version name was known: narrow
/// lenient entries drawn from the shared per-document budget (at most
/// `MAX_DISCOVERY_RESOURCES + 1` buffered entries in total across both
/// out-of-order buffers); once it is exhausted the rest is drained with
/// `IgnoredAny` and flagged as truncation on replay.
struct CappedRawResourcesSeed<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> DeserializeSeed<'de> for CappedRawResourcesSeed<'a> {
    type Value = (Vec<RawResource>, bool);

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(CappedRawResourcesVisitor { state: self.state })
    }
}

struct CappedRawResourcesVisitor<'a> {
    state: &'a mut ParseState,
}

impl<'a, 'de> Visitor<'de> for CappedRawResourcesVisitor<'a> {
    type Value = (Vec<RawResource>, bool);

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("discovery resources")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut entries: Vec<RawResource> = Vec::new();
        let mut overflow = false;
        loop {
            if self.state.buffer_budget == 0 {
                // Overflow only when an element actually exists beyond the
                // budget (a exactly-full budget is not truncated).
                if seq.next_element::<IgnoredAny>()?.is_some() {
                    overflow = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                }
                break;
            }
            match seq.next_element_seed(RawResourceSeed)? {
                Some(raw) => {
                    self.state.buffer_budget -= 1;
                    entries.push(raw);
                }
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
    entries: Vec<RawResource>,
    overflow: bool,
) {
    if overflow {
        state.truncated = true;
    }
    let valid = group_valid(group) && is_dns1035_label(version);
    for raw in entries {
        if !valid {
            state.skip();
            continue;
        }
        match normalize_resource(group, version, preferred, raw) {
            Some(info) => state.push(info),
            None => state.skip(),
        }
    }
}

/// Validate + normalize one resource entry; `None` ⇒ dropped (counted once).
/// Lenient shape: anything missing/mistyped drops just this entry.
fn normalize_resource(
    group: &str,
    version: &str,
    preferred: bool,
    raw: RawResource,
) -> Option<ApiResourceInfo> {
    let resource = raw.resource.as_deref()?;
    if !is_dns1123_label(resource) {
        return None;
    }
    let kind = raw.kind.as_deref()?;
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
    let namespaced = match raw.scope.as_deref()? {
        "Namespaced" => true,
        "Cluster" => false,
        _ => return None,
    };
    let singular = raw
        .singular
        .as_deref()
        .filter(|s| is_dns1123_label(s))
        .map(str::to_owned)
        .unwrap_or_else(|| kind.to_lowercase());
    let verbs = KNOWN_VERBS
        .iter()
        .zip(raw.verbs.iter())
        .filter(|(_, seen)| **seen)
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
        short_names: raw.short_names,
        categories: raw.categories,
        preferred,
    })
}

/// One resource entry, decoded leniently field by field (CS-H1 item 2): a
/// mistyped or missing field stays `None`/empty and drops just this entry at
/// normalization — never the document. Every collection is capped during
/// decode; unknown keys (any JSON type, any size) are drained with
/// `IgnoredAny`.
#[derive(Default)]
struct RawResource {
    resource: Option<String>,
    /// `responseKind.kind`.
    kind: Option<String>,
    scope: Option<String>,
    /// `singularResource`.
    singular: Option<String>,
    /// Presence of each [`KNOWN_VERBS`] entry (in that order).
    verbs: [bool; KNOWN_VERBS.len()],
    short_names: Vec<String>,
    categories: Vec<String>,
}

struct RawResourceSeed;

impl<'de> DeserializeSeed<'de> for RawResourceSeed {
    type Value = RawResource;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(RawResourceVisitor)
    }
}

struct RawResourceVisitor;

impl RawResourceVisitor {
    /// A non-object entry normalizes to `None` (dropped, counted) — the value
    /// is consumed, never a decode failure.
    fn not_an_object<E>(self) -> Result<RawResource, E> {
        Ok(RawResource::default())
    }
}

impl<'de> Visitor<'de> for RawResourceVisitor {
    type Value = RawResource;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a discovery resource entry")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut raw = RawResource::default();
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "resource" => raw.resource = map.next_value_seed(LenientString)?,
                "responseKind" => raw.kind = map.next_value_seed(ResponseKindSeed)?,
                "scope" => raw.scope = map.next_value_seed(LenientString)?,
                "singularResource" => raw.singular = map.next_value_seed(LenientString)?,
                "verbs" => raw.verbs = map.next_value_seed(VerbsSeed)?,
                "shortNames" => {
                    raw.short_names = map.next_value_seed(CappedNamesSeed { cap: MAX_SHORT_NAMES })?
                }
                "categories" => {
                    raw.categories = map.next_value_seed(CappedNamesSeed { cap: MAX_CATEGORIES })?
                }
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        Ok(raw)
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        self.not_an_object()
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        self.not_an_object()
    }

    fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
        self.not_an_object()
    }

    fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
        self.not_an_object()
    }

    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        self.not_an_object()
    }

    fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
        self.not_an_object()
    }

    fn visit_string<E>(self, _: String) -> Result<Self::Value, E> {
        self.not_an_object()
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        self.not_an_object()
    }
}

/// A string field read leniently: a JSON string ⇒ `Some(s)`; any other type
/// (including `null`, arrays, objects — drained) ⇒ `None`, never an error.
struct LenientString;

impl<'de> DeserializeSeed<'de> for LenientString {
    type Value = Option<String>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(LenientStringVisitor)
    }
}

struct LenientStringVisitor;

impl<'de> Visitor<'de> for LenientStringVisitor {
    type Value = Option<String>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a string (other JSON types are ignored)")
    }

    fn visit_str<E>(self, s: &str) -> Result<Self::Value, E> {
        Ok(Some(s.to_owned()))
    }

    fn visit_string<E>(self, s: String) -> Result<Self::Value, E> {
        Ok(Some(s))
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        Ok(None)
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        Ok(None)
    }
}

/// `responseKind.kind` read leniently: a non-object `responseKind` or a
/// missing/mistyped `kind` ⇒ `None` (drops just the entry).
struct ResponseKindSeed;

impl<'de> DeserializeSeed<'de> for ResponseKindSeed {
    type Value = Option<String>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(ResponseKindVisitor)
    }
}

struct ResponseKindVisitor;

impl ResponseKindVisitor {
    fn no_kind<E>(self) -> Result<Option<String>, E> {
        Ok(None)
    }
}

impl<'de> Visitor<'de> for ResponseKindVisitor {
    type Value = Option<String>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a responseKind object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut kind = None;
        while let Some(key) = map.next_key::<String>()? {
            if key == "kind" {
                kind = map.next_value_seed(LenientString)?;
            } else {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(kind)
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        self.no_kind()
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        self.no_kind()
    }

    fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
        self.no_kind()
    }

    fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
        self.no_kind()
    }

    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        self.no_kind()
    }

    fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
        self.no_kind()
    }

    fn visit_string<E>(self, _: String) -> Result<Self::Value, E> {
        self.no_kind()
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        self.no_kind()
    }
}

/// `verbs`: only [`KNOWN_VERBS`], deduped, in `KNOWN_VERBS` order; non-string
/// elements are ignored (drained). A non-array value yields no verbs (the
/// entry is kept, exactly like a missing `verbs`).
struct VerbsSeed;

impl<'de> DeserializeSeed<'de> for VerbsSeed {
    type Value = [bool; KNOWN_VERBS.len()];

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(VerbsVisitor)
    }
}

struct VerbsVisitor;

impl VerbsVisitor {
    fn no_verbs<E>(self) -> Result<[bool; KNOWN_VERBS.len()], E> {
        Ok([false; KNOWN_VERBS.len()])
    }
}

impl<'de> Visitor<'de> for VerbsVisitor {
    type Value = [bool; KNOWN_VERBS.len()];

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a verbs array")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut present = [false; KNOWN_VERBS.len()];
        while let Some(verb) = seq.next_element_seed(LenientString)? {
            if let Some(verb) = verb
                && let Some(i) = KNOWN_VERBS.iter().position(|k| *k == verb.as_str())
            {
                present[i] = true;
            }
        }
        Ok(present)
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        self.no_verbs()
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        self.no_verbs()
    }

    fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
        self.no_verbs()
    }

    fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
        self.no_verbs()
    }

    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        self.no_verbs()
    }

    fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
        self.no_verbs()
    }

    fn visit_string<E>(self, _: String) -> Result<Self::Value, E> {
        self.no_verbs()
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        self.no_verbs()
    }
}

/// `shortNames` / `categories`: valid DNS-1123 labels only, deduped, first
/// `cap` kept; invalid entries are dropped individually (never counted) and
/// everything beyond the cap is drained. A non-array value yields an empty
/// list (the entry is kept).
struct CappedNamesSeed {
    cap: usize,
}

impl<'de> DeserializeSeed<'de> for CappedNamesSeed {
    type Value = Vec<String>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(CappedNamesVisitor { cap: self.cap })
    }
}

struct CappedNamesVisitor {
    cap: usize,
}

impl CappedNamesVisitor {
    fn no_names<E>(self) -> Result<Vec<String>, E> {
        Ok(Vec::new())
    }
}

impl<'de> Visitor<'de> for CappedNamesVisitor {
    type Value = Vec<String>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("an array of names")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut out: Vec<String> = Vec::new();
        loop {
            if out.len() >= self.cap {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                break;
            }
            match seq.next_element_seed(LenientString)? {
                Some(Some(name)) => {
                    if is_dns1123_label(&name) && !out.contains(&name) {
                        out.push(name);
                    }
                }
                Some(None) => {}
                None => break,
            }
        }
        Ok(out)
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        self.no_names()
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        self.no_names()
    }

    fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
        self.no_names()
    }

    fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
        self.no_names()
    }

    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        self.no_names()
    }

    fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
        self.no_names()
    }

    fn visit_string<E>(self, _: String) -> Result<Self::Value, E> {
        self.no_names()
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        self.no_names()
    }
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

/// Which GET [`fetch_capped`] sends.
pub(crate) enum CappedGet<'a> {
    /// `GET <path>?<list params>`
    List(&'a ListParams),
    /// `GET <path>/<name>` (default [`GetParams`])
    Get(&'a str),
    /// `GET <path>` byte-exact: the path already carries the full validated
    /// query (CS-13 G2 M1: `/openapi/v3/<gv>?hash=...`); nothing is appended.
    Plain,
}

/// Narrow wire shape of an error `Status` body (≤ [`MAX_ERROR_BODY_BYTES`]).
/// Unknown keys are ignored; a wrong type anywhere ⇒ undecodable ⇒ unused.
#[derive(serde::Deserialize)]
struct WireStatus {
    #[serde(default)]
    code: Option<u16>,
    #[serde(default)]
    reason: Option<String>,
    #[serde(default)]
    details: Option<WireStatusDetails>,
}

#[derive(serde::Deserialize)]
struct WireStatusDetails {
    #[serde(default)]
    group: Option<String>,
    #[serde(default)]
    kind: Option<String>,
}

/// Longest `details.group` / `details.kind` kept (DNS-subdomain bound).
const MAX_STATUS_DETAIL_LEN: usize = 253;

/// Rebuild an error `Status` from the HTTP status and the (already capped)
/// body. `message` is always empty and `code` is always the HTTP status; the
/// body only contributes `reason`/`details.group`/`details.kind`, and only
/// when it fits the cap, decodes, and does not contradict the HTTP status.
fn status_from_capped_body(http: u16, body: &[u8], over_cap: bool) -> kube::core::Status {
    let wire = if over_cap {
        None
    } else {
        k8s_openapi::serde_json::from_slice::<WireStatus>(body)
            .ok()
            .filter(|w| matches!(w.code, None | Some(0)) || w.code == Some(http))
    };
    let (reason, details) = match wire {
        Some(w) => {
            let keep = |s: Option<String>| s.filter(|s| s.len() <= MAX_STATUS_DETAIL_LEN).unwrap_or_default();
            let details = w.details.map(|d| kube::core::response::StatusDetails {
                group: keep(d.group),
                kind: keep(d.kind),
                name: String::new(),
                uid: String::new(),
                causes: Vec::new(),
                retry_after_seconds: 0,
            });
            (w.reason.unwrap_or_default(), details)
        }
        None => (String::new(), None),
    };
    kube::core::Status {
        status: Some(kube::core::response::StatusSummary::Failure),
        code: http,
        message: String::new(),
        metadata: None,
        reason,
        details,
    }
}

/// One GET sent through `Client::send` with a k8x frame-level cap on the
/// body: 2xx (anything that is not 4xx/5xx) ≤ `cap` bytes, else
/// [`FetchError::TooLarge`]; 4xx/5xx bodies are read only up to
/// [`MAX_ERROR_BODY_BYTES`] + 1 bytes (then the body is dropped, never
/// drained) and the error is classified by the HTTP status alone — see
/// [`status_from_capped_body`]. kube-client never sees (or logs) these
/// bodies. The buffer grows only with bytes actually received. Callers bound
/// send + read with their own timeout.
pub(crate) async fn fetch_capped(
    client: &kube::Client,
    path: &str,
    op: CappedGet<'_>,
    accept: Option<&'static str>,
    cap: usize,
) -> Result<Vec<u8>, FetchError> {
    let request = kube::core::Request::new(path);
    let mut req = match op {
        CappedGet::List(lp) => request.list(lp),
        CappedGet::Get(name) => request.get(name, &GetParams::default()),
        CappedGet::Plain => request.list(&ListParams::default()).and_then(|mut req| {
            // kube-core 5.0.0 `Request::list` formats `"{path}?"`
            // unconditionally, which corrupts a query already present in
            // `path` (`?hash=X` -> `?hash=X?`, CS-13 G2 M1). Restore the
            // exact validated target (same `uri_mut` pattern as CS-09/CS-12;
            // the `http` crate is not a direct dependency, so the request is
            // built through kube and only its URI is replaced).
            match path.parse() {
                Ok(uri) => *req.uri_mut() = uri,
                Err(e) => return Err(kube::core::request::Error::BuildRequest(e.into())),
            }
            Ok(req)
        }),
    }
    .map_err(|e| FetchError::Kube(kube::Error::BuildRequest(e)))?;
    if let Some(accept) = accept {
        req.headers_mut()
            .insert("accept", accept.parse().map_err(|_| FetchError::Read)?);
    }
    let res = client
        .send(req.map(kube::client::Body::from))
        .await
        .map_err(FetchError::Kube)?;
    let http = res.status();
    let is_error = http.is_client_error() || http.is_server_error();
    let http = http.as_u16();
    let mut body = res.into_body();
    // Error bodies: stop at MAX_ERROR_BODY_BYTES + 1; others: cap + 1.
    let limit = if is_error { MAX_ERROR_BODY_BYTES } else { cap }.saturating_add(1);
    let mut buf: Vec<u8> = Vec::new();
    let mut failed = false;
    while buf.len() < limit {
        let Some(frame) = std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx)).await else {
            break;
        };
        match frame {
            Ok(frame) => {
                if let Ok(data) = frame.into_data() {
                    let take = data.len().min(limit - buf.len());
                    buf.extend_from_slice(&data[..take]);
                }
            }
            Err(_) => {
                failed = true;
                break;
            }
        }
    }
    drop(body);
    if is_error {
        // A mid-body failure counts as "over the cap": nothing is used.
        let over = failed || buf.len() > MAX_ERROR_BODY_BYTES;
        let status = status_from_capped_body(http, &buf, over);
        return Err(FetchError::Kube(kube::Error::Api(Box::new(status))));
    }
    if failed {
        return Err(FetchError::Read);
    }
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
    /// Last FORCED-refresh grant per cluster id ([`Self::try_force_refresh`]).
    force_grants: HashMap<String, Instant>,
}

impl<C> DiscoveryCache<C> {
    /// `max_clusters` 0 is treated as 1.
    #[must_use]
    pub fn new(ttl: Duration, max_clusters: usize) -> Self {
        Self {
            ttl,
            max_clusters: max_clusters.max(1),
            entries: HashMap::new(),
            force_grants: HashMap::new(),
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
    pub fn try_force_refresh(&mut self, cluster_id: &str, now: Instant) -> bool {
        // Prune expired grants first so a busy caller cannot grow the map.
        self.force_grants
            .retain(|_, at| now.duration_since(*at) < DISCOVERY_MIN_FORCED_REFRESH);
        if self.force_grants.contains_key(cluster_id) {
            // The window is still open; a denied attempt does not reset it.
            return false;
        }
        if self.force_grants.len() >= self.max_clusters {
            let oldest = self
                .force_grants
                .iter()
                .min_by_key(|(_, at)| **at)
                .map(|(k, _)| k.clone());
            if let Some(key) = oldest {
                self.force_grants.remove(&key);
            }
        }
        self.force_grants.insert(cluster_id.to_owned(), now);
        true
    }
}
