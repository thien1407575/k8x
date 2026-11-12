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

use std::collections::HashMap;
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use futures::AsyncReadExt as _;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::ListParams;
use serde::Serialize;

use crate::client::ClusterConnection;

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
    // STUB (CS-13a-1 [red]) — implementer replaces the body.
    let _ = (core, apis, fetched_at);
    Err(invalid_discovery_response())
}

/// Run aggregated discovery against a connected cluster (module contract §discover).
///
/// # Errors
/// Timeout, mapped API/transport errors, `response too large`, parse errors.
pub async fn discover(conn: &ClusterConnection, timeout: Duration) -> Result<ClusterDiscovery, K8xError> {
    // STUB (CS-13a-1 [red]) — implementer replaces the body (use `fetch_capped`).
    let _ = (conn, timeout);
    Err(invalid_discovery_response())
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
        // STUB (CS-13a-1 [red]) — keep the signature; body may change.
        Self {
            ttl,
            max_clusters,
            entries: HashMap::new(),
        }
    }

    /// Fresh value fetched with this very connection, else `None`.
    #[must_use]
    pub fn get(&self, cluster_id: &str, conn: &Arc<C>, now: Instant) -> Option<Arc<ClusterDiscovery>> {
        // STUB (CS-13a-1 [red]).
        let _ = (cluster_id, conn, now, self.ttl, self.max_clusters);
        None
    }

    /// Store (replacing any entry for `cluster_id`); prunes and evicts first.
    pub fn insert(&mut self, cluster_id: &str, conn: &Arc<C>, now: Instant, value: Arc<ClusterDiscovery>) {
        // STUB (CS-13a-1 [red]).
        let _ = (cluster_id, conn, now, value);
    }

    /// Drop the entry of `cluster_id` (no-op when absent).
    pub fn invalidate(&mut self, cluster_id: &str) {
        // STUB (CS-13a-1 [red]).
        let _ = cluster_id;
    }

    /// Number of stored entries (including not-yet-pruned stale ones).
    #[must_use]
    pub fn len(&self) -> usize {
        // STUB (CS-13a-1 [red]).
        usize::MAX
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
