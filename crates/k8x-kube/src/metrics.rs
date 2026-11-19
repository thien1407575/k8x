//! Pod resource usage via metrics-server (CS-17, Zone B).
//!
//! UXR-30 / DECISIONS #30: current usage comes from `metrics.k8s.io`
//! (metrics-server) only; requests/limits come from the pod spec (kube API).
//! The two sources are never mixed in one number — `%req` / `%lim` are the
//! only derived figures and are labelled as such by the UI. Prometheus
//! history/throttling is P2 (out of scope).
//!
//! Contract (openspec/changes/cs-17-pod-metrics/design.md — frozen; tests
//! `crates/k8x-kube/tests/pod_metrics.rs`, `crates/k8x-core/tests/wire_metrics.rs`):
//!
//! **Quantities** (untrusted strings, integer arithmetic only — no `f64`):
//! - [`parse_cpu_millis`] / [`parse_memory_bytes`]: Kubernetes quantity
//!   grammar `<digits>[.<digits>][suffix]`, suffix ∈ `n u m "" k M G T P E`
//!   (decimal SI), `Ki Mi Gi Ti Pi Ei` (binary) or `e<int>` / `E<int>`
//!   (decimal exponent, optional `+`/`-` sign). Optional leading `+`.
//!   Result rounded **up** (`1500000n` CPU → `2` millicores; `0.5` memory →
//!   `1` byte) so a non-zero usage is never shown as `0`. `None` for: empty,
//!   longer than [`MAX_QUANTITY_LEN`] bytes, a leading `-`, whitespace,
//!   unknown/doubled suffix, missing digits, or a result above `u64::MAX`.
//!   Never panics, never allocates proportionally to the exponent.
//! - [`percent_of`]: `round_half_up(used * 100 / reference)` computed in
//!   `u128`, saturating at `u32::MAX`; `None` when either side is `None` or
//!   `reference == 0` (UI: "no request" / "no limit" — never a computed `%`).
//! - [`parse_window_secs`]: Go duration subset (`h`, `m`, `s`, `ms`, decimal
//!   fraction allowed, components in any order once each is not required) →
//!   whole seconds, rounded half up; `None` for empty/negative/unknown unit
//!   /overflow.
//!
//! **Errors → reasons** ([`classify_metrics_error`], pure, on the raw HTTP
//! status — not on `K8sErrorCode`): 401/403 → `Forbidden`; 404 whose
//! `Status.details.group == "metrics.k8s.io"` (metrics-server's
//! `podmetrics.metrics.k8s.io "<name>" not found`) → `NoSample`; any other
//! 404 (API group not served — JSON or plain-text body) and 503 (APIService
//! not available) → `MetricsApiUnavailable`; every other `kube::Error` →
//! `Error`. Hints ([`unavailable_hint`]) are static, actionable, non-empty and
//! never contain server text.
//!
//! **Join** ([`pod_usage_of`], pure): rows = main containers (spec order) then
//! native sidecars (`initContainers` with `restartPolicy: Always`, spec
//! order); plain init and ephemeral containers are excluded (they are not part
//! of current usage). Names that are not DNS-1123 labels are dropped; at most
//! [`MAX_USAGE_CONTAINERS`] rows (`truncated = true` beyond). Per row:
//! `requests`/`limits` = parsed `resources.requests|limits["cpu"|"memory"]`;
//! `usage` = the sample container with the same name (sample containers not
//! in the spec are ignored). Totals: usage = Σ of rows present in the sample
//! (`None` when no row is present); requests = Σ of rows that have one
//! (`None` when none has — scheduler semantics: missing request counts 0);
//! limits = Σ only when **every** row has one (a missing limit = unbounded
//! pod), else `None`. Sums are checked (`None` on overflow). `%` per row and
//! for the total via [`percent_of`].
//! Sample handling: `Err(NoSample)` is refined from the pod — phase ≠
//! `Running` → `PodNotRunning`; `status.startTime` (fallback
//! `metadata.creationTimestamp`) less than [`NEW_POD_GRACE_SECS`] before `now`
//! → `PodTooNew`; else `NoSample`. `Ok(sample)`: `metadata.name`/`namespace`
//! must equal the pod's, `timestamp` must parse as RFC 3339, else
//! `InvalidResponse`; `age = now − timestamp` (negative → 0); age >
//! [`STALE_AFTER_SECS`] → `Stale`. Whenever the sample is unavailable every
//! `usage` and every `%` is `None` (never `0` — UXR-30 #5) while spec
//! requests/limits stay.
//!
//! **Network** (read-only GETs; names validated before any request). Two
//! body-read paths with different guarantees (ipc-contract §20.3):
//! - Metrics bodies ([`fetch_pod_metrics`], [`pod_usage_list`]) are read
//!   through `Client::send` with a k8x frame-level cap: 2xx ≤ the call's cap
//!   (decoded with element caps), 4xx/5xx ≤ 64 KiB (`MAX_ERROR_BODY_BYTES`),
//!   classified by the HTTP status; kube-client never sees/logs these bodies.
//! - The pod spec GET in [`pod_usage`] goes through `Api::get`: no k8x byte
//!   cap — bounded by the call timeout only; kube logs the whole body at
//!   `warn` on a decode error (CS-08a M2).
//!
//! - [`fetch_pod_metrics`]: `GET {METRICS_API_PATH}/namespaces/<ns>/pods/<pod>`
//!   via `kube::core::Request` + `Client::send`; body read with a
//!   frame-level cap (over cap → `TooLarge`) and parsed with
//!   `k8s_openapi::serde_json`. Bounded by `timeout`
//!   (send + body read) → `Timeout`. Decode error → `InvalidResponse`.
//!   It is `pub`, so it **re-validates** its own arguments (namespace =
//!   DNS-1123 label, pod = DNS-1123 subdomain) before any request: invalid →
//!   `Err(UnavailableReason::Error)` with 0 requests sent.
//! - [`pod_usage`]: validate namespace (DNS-1123 label) then pod (DNS-1123
//!   subdomain) → `K8xError::IpcValidation` naming the field, 0 requests;
//!   then `GET pod` (via `Api::get`) and [`fetch_pod_metrics`]
//!   **concurrently**, each bounded by `timeout`. Pod GET elapsed →
//!   `K8s{Unknown, "timeout", hint}`; pod GET error →
//!   `map_kube_error(e, "get", "pods", Some(ns))`. A metrics failure
//!   is never an `Err` — it is `MetricsSample::Unavailable`.
//! - [`pod_usage_list`]: namespace `None` = all namespaces
//!   (`{METRICS_API_PATH}/pods`); label selector passed through
//!   (`validate_selector` rules, field `labelSelector`); body cap
//!   [`MAX_POD_METRICS_LIST_BYTES`]; at most [`MAX_POD_METRICS_ITEMS`] items
//!   (`truncated`); items with an invalid name/namespace are dropped. Any
//!   metrics failure → `Ok` with `state: unavailable` and no items (a 404 on a
//!   list always means `MetricsApiUnavailable`). Only argument validation
//!   returns `Err`.
//!
//! k8x never logs names, bodies or quantities; the pod spec path (kube-client)
//! may log bodies (see the two paths above).

use std::collections::BTreeMap;
use std::marker::PhantomData;
use std::time::Duration;

use k8s_openapi::api::core::v1::{Container, Pod};
use k8s_openapi::apimachinery::pkg::api::resource::Quantity;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::{Api, ListParams};
use serde::de::{self, DeserializeOwned, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped};
use crate::error::map_kube_error;
use crate::logs::{is_dns1123_label, is_dns1123_subdomain};
use crate::pod_table::validate_selector;

/// Aggregated API root of metrics-server.
pub const METRICS_API_PATH: &str = "/apis/metrics.k8s.io/v1beta1";
/// API group used to recognise metrics-server's own NotFound.
pub const METRICS_GROUP: &str = "metrics.k8s.io";
/// Default bound for each request of [`pod_usage`] / [`pod_usage_list`].
pub const USAGE_TIMEOUT: Duration = Duration::from_secs(10);
/// Body cap of one `PodMetrics` object.
pub const MAX_POD_METRICS_BYTES: usize = 256 * 1024;
/// Body cap of a `PodMetricsList`.
pub const MAX_POD_METRICS_LIST_BYTES: usize = 8 * 1024 * 1024;
/// Item cap of a list (UXR-10 large-list threshold, same as the pods watch).
pub const MAX_POD_METRICS_ITEMS: usize = 2000;
/// Row cap of one pod.
pub const MAX_USAGE_CONTAINERS: usize = 64;
/// Cap on `containers` of one decoded sample (CS-H1 item 2): elements beyond
/// it are drained with `IgnoredAny` during decode and flagged
/// [`PodMetrics::containers_truncated`] (such a sample is `InvalidResponse`).
pub const MAX_SAMPLE_CONTAINERS: usize = 256;
/// Containers decoded across ALL items of one `PodMetricsList` (CS-H1c L6 —
/// openspec/changes/cs-h1c-error-body-cap/design.md §5, frozen). Enforced
/// during decode: the item whose containers would exceed the remaining
/// budget is discarded and every later item is drained with `IgnoredAny`
/// (`items_truncated = true`).
pub const MAX_LIST_SAMPLE_CONTAINERS: usize = 16 * 1024;
/// Longest quantity string accepted.
pub const MAX_QUANTITY_LEN: usize = 64;
/// A sample older than this is shown as unavailable (`Stale`).
pub const STALE_AFTER_SECS: u32 = 300;
/// A pod younger than this without a sample is `PodTooNew` (first scrape).
pub const NEW_POD_GRACE_SECS: u32 = 90;

// ---------------------------------------------------------------------------
// Raw metrics.k8s.io objects (Deserialize only — never cross IPC)
// ---------------------------------------------------------------------------

/// Subset of `ObjectMeta` read from metrics objects.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct MetricsMeta {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub namespace: Option<String>,
}

/// `metrics.k8s.io/v1beta1` `ContainerMetrics` (untrusted).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct ContainerMetrics {
    #[serde(default)]
    pub name: String,
    /// Only `cpu` / `memory` are read; every other key (any JSON type) is
    /// drained with `IgnoredAny` (CS-H1 item 2).
    #[serde(default)]
    pub usage: SampleUsage,
}

/// The `cpu` / `memory` figures of one sample container (CS-H1 item 2).
/// `Some(s)` = a quantity string; `None` = key absent or `null`;
/// `Some("")` = present but a non-string JSON type (unparseable, L1).
/// Never an untyped JSON value — decoded by an explicit map visitor.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SampleUsage {
    pub cpu: Option<String>,
    pub memory: Option<String>,
}

impl<'de> Deserialize<'de> for SampleUsage {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(SampleUsageVisitor)
    }
}

struct SampleUsageVisitor;

impl<'de> Visitor<'de> for SampleUsageVisitor {
    type Value = SampleUsage;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a container usage object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut cpu = None;
        let mut memory = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "cpu" => cpu = map.next_value::<UsageValue>()?.0,
                "memory" => memory = map.next_value::<UsageValue>()?.0,
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        Ok(SampleUsage { cpu, memory })
    }
}

/// One `cpu`/`memory` value of any JSON shape → `Option<String>` (see
/// [`SampleUsage`]). Non-string scalars and nested arrays/objects are
/// "present but unparseable" (`Some("")`), never a decode failure.
struct UsageValue(Option<String>);

impl<'de> Deserialize<'de> for UsageValue {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(UsageValueVisitor)
    }
}

struct UsageValueVisitor;

impl UsageValueVisitor {
    fn unparseable<E>(self) -> Result<UsageValue, E> {
        Ok(UsageValue(Some(String::new())))
    }
}

impl<'de> Visitor<'de> for UsageValueVisitor {
    type Value = UsageValue;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a quantity value of any JSON type")
    }

    fn visit_str<E>(self, s: &str) -> Result<Self::Value, E> {
        Ok(UsageValue(Some(s.to_owned())))
    }

    fn visit_string<E>(self, s: String) -> Result<Self::Value, E> {
        Ok(UsageValue(Some(s)))
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        Ok(UsageValue(None))
    }

    fn visit_none<E>(self) -> Result<Self::Value, E> {
        Ok(UsageValue(None))
    }

    fn visit_some<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_any(self)
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
        self.unparseable()
    }

    fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
        self.unparseable()
    }

    fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
        self.unparseable()
    }

    fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
        self.unparseable()
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        self.unparseable()
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        self.unparseable()
    }
}

/// `metrics.k8s.io/v1beta1` `PodMetrics` (untrusted).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(from = "RawPodMetrics")]
pub struct PodMetrics {
    pub metadata: MetricsMeta,
    /// RFC 3339 sample time.
    pub timestamp: Option<String>,
    /// Go duration string, e.g. `"15.003s"`.
    pub window: Option<String>,
    /// At most [`MAX_SAMPLE_CONTAINERS`] (capped DURING decode — CS-H1).
    pub containers: Vec<ContainerMetrics>,
    /// More than [`MAX_SAMPLE_CONTAINERS`] containers were served (CS-H1):
    /// elements beyond the cap are drained with `IgnoredAny` during decode.
    /// Such a sample is `InvalidResponse` — never a partial sum.
    pub containers_truncated: bool,
}

/// Wire shape of [`PodMetrics`]: `containers` is bounded during decode.
#[derive(Deserialize)]
struct RawPodMetrics {
    #[serde(default)]
    metadata: MetricsMeta,
    #[serde(default)]
    timestamp: Option<String>,
    #[serde(default)]
    window: Option<String>,
    #[serde(default)]
    containers: BoundedVec<ContainerMetrics, MAX_SAMPLE_CONTAINERS>,
}

impl From<RawPodMetrics> for PodMetrics {
    fn from(raw: RawPodMetrics) -> Self {
        PodMetrics {
            metadata: raw.metadata,
            timestamp: raw.timestamp,
            window: raw.window,
            containers: raw.containers.items,
            containers_truncated: raw.containers.overflow,
        }
    }
}

/// `metrics.k8s.io/v1beta1` `PodMetricsList` (untrusted).
///
/// Decoded by hand (CS-H1c L6): `items` is bounded by
/// [`MAX_POD_METRICS_ITEMS`] **and** all items share one container budget of
/// [`MAX_LIST_SAMPLE_CONTAINERS`]; both are enforced DURING decode.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PodMetricsList {
    /// At most [`MAX_POD_METRICS_ITEMS`] (capped DURING decode — CS-H1).
    pub items: Vec<PodMetrics>,
    /// More than [`MAX_POD_METRICS_ITEMS`] items were served, or the shared
    /// container budget ran out: the remaining elements are drained with
    /// `IgnoredAny`, never decoded (CS-H1 / CS-H1c).
    pub items_truncated: bool,
}

impl<'de> Deserialize<'de> for PodMetricsList {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(PodMetricsListVisitor)
    }
}

struct PodMetricsListVisitor;

impl<'de> Visitor<'de> for PodMetricsListVisitor {
    type Value = PodMetricsList;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a PodMetricsList object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut list = PodMetricsList::default();
        while let Some(key) = map.next_key::<String>()? {
            if key == "items" {
                list = map.next_value_seed(ItemsSeed)?;
            } else {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(list)
    }
}

/// Decodes the `items` array under the item cap and the shared container budget.
struct ItemsSeed;

impl<'de> de::DeserializeSeed<'de> for ItemsSeed {
    type Value = PodMetricsList;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(self)
    }
}

impl<'de> Visitor<'de> for ItemsSeed {
    type Value = PodMetricsList;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an array of pod metrics")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut items: Vec<PodMetrics> = Vec::new();
        let mut truncated = false;
        let mut remaining = MAX_LIST_SAMPLE_CONTAINERS;
        loop {
            if items.len() >= MAX_POD_METRICS_ITEMS {
                // Truncated only when an element actually exists beyond the cap.
                if seq.next_element::<IgnoredAny>()?.is_some() {
                    truncated = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                }
                break;
            }
            let limit = remaining.min(MAX_SAMPLE_CONTAINERS);
            let Some(pod) = seq.next_element_seed(PodMetricsSeed { limit })? else {
                break;
            };
            if pod.containers_truncated {
                if limit == MAX_SAMPLE_CONTAINERS {
                    // Per-item cap with budget to spare: keep the item flagged
                    // (⇒ `InvalidResponse` for that pod), spend a full item.
                    remaining -= MAX_SAMPLE_CONTAINERS;
                    items.push(pod);
                } else {
                    // The shared budget ran out: drop this item, drain the rest.
                    truncated = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                    break;
                }
            } else {
                remaining -= pod.containers.len();
                items.push(pod);
            }
        }
        Ok(PodMetricsList {
            items,
            items_truncated: truncated,
        })
    }
}

/// Decodes one [`PodMetrics`] whose `containers` are capped at `limit`
/// (a runtime bound, unlike the const-generic [`BoundedVec`]).
struct PodMetricsSeed {
    limit: usize,
}

impl<'de> de::DeserializeSeed<'de> for PodMetricsSeed {
    type Value = PodMetrics;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for PodMetricsSeed {
    type Value = PodMetrics;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a PodMetrics object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut pod = PodMetrics::default();
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "metadata" => pod.metadata = map.next_value()?,
                "timestamp" => pod.timestamp = map.next_value()?,
                "window" => pod.window = map.next_value()?,
                "containers" => {
                    let (containers, overflow) = map.next_value_seed(ContainersSeed { limit: self.limit })?;
                    pod.containers = containers;
                    pod.containers_truncated = overflow;
                }
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        Ok(pod)
    }
}

/// `containers` array capped at a runtime `limit`: elements beyond it are
/// drained with `IgnoredAny` and reported as overflow.
struct ContainersSeed {
    limit: usize,
}

impl<'de> de::DeserializeSeed<'de> for ContainersSeed {
    type Value = (Vec<ContainerMetrics>, bool);

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: de::Deserializer<'de>,
    {
        deserializer.deserialize_seq(self)
    }
}

impl<'de> Visitor<'de> for ContainersSeed {
    type Value = (Vec<ContainerMetrics>, bool);

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an array of at most {} containers", self.limit)
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut items = Vec::new();
        let mut overflow = false;
        loop {
            if items.len() >= self.limit {
                if seq.next_element::<IgnoredAny>()?.is_some() {
                    overflow = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                }
                break;
            }
            match seq.next_element::<ContainerMetrics>()? {
                Some(item) => items.push(item),
                None => break,
            }
        }
        Ok((items, overflow))
    }
}

/// A `Vec` whose length is capped while deserializing: elements beyond `CAP`
/// are drained with `IgnoredAny` (no allocation, no decode — even a mistyped
/// element cannot fail the document) and flagged as `overflow`.
#[derive(Debug)]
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

// ---------------------------------------------------------------------------
// Wire DTOs (Serialize + specta, camelCase)
// ---------------------------------------------------------------------------

/// Where usage numbers come from (UXR-30 #1: every number has a source).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum UsageSource {
    MetricsServer,
}

/// CPU in millicores + memory (working set) in bytes. `None` = unknown /
/// unset — the UI shows `—` (or "no request"/"no limit"), never `0`.
///
/// specta: JSON numbers (`number | null` in TS). Values stay exact up to
/// 2^53 (8 PiB), far above any pod.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResourceAmounts {
    #[specta(type = Option<f64>)]
    pub cpu_millis: Option<u64>,
    #[specta(type = Option<f64>)]
    pub memory_bytes: Option<u64>,
}

/// Whole percentages (may exceed 100). `None` = not computable.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Percentages {
    pub cpu: Option<u32>,
    pub memory: Option<u32>,
}

/// usage (metrics-server) · requests/limits (spec) · `%` of each.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UsageFigures {
    pub usage: ResourceAmounts,
    pub requests: ResourceAmounts,
    pub limits: ResourceAmounts,
    pub pct_of_request: Percentages,
    pub pct_of_limit: Percentages,
}

/// Row kind: regular container or native sidecar (labelled, UXR-30 #3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ContainerRole {
    Main,
    Sidecar,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContainerUsage {
    pub name: String,
    pub role: ContainerRole,
    pub figures: UsageFigures,
}

/// Why usage is not shown (D7: rendered as `—` + reason + fix).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum UnavailableReason {
    /// `metrics.k8s.io` not served (metrics-server missing or not ready).
    MetricsApiUnavailable,
    /// 401/403 on `metrics.k8s.io`.
    Forbidden,
    /// No sample yet; pod started less than [`NEW_POD_GRACE_SECS`] ago.
    PodTooNew,
    /// No sample; pod phase is not `Running`.
    PodNotRunning,
    /// No sample for a running pod.
    NoSample,
    /// Sample older than [`STALE_AFTER_SECS`].
    Stale,
    Timeout,
    /// Body above the cap.
    TooLarge,
    /// Undecodable body, bad timestamp or a sample for another pod.
    InvalidResponse,
    /// Anything else (transport, 5xx other than 503, 429…).
    Error,
}

/// One pod's sample state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum MetricsSample {
    #[serde(rename_all = "camelCase")]
    Available {
        /// RFC 3339, as sent by metrics-server (validated).
        timestamp: String,
        window_secs: Option<u32>,
        /// `now − timestamp` at fetch time (≥ 0).
        age_secs: u32,
    },
    #[serde(rename_all = "camelCase")]
    Unavailable { reason: UnavailableReason, hint: String },
}

/// Inspector payload of `resource_pod_usage`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodUsage {
    pub namespace: String,
    pub name: String,
    pub source: UsageSource,
    pub sample: MetricsSample,
    pub containers: Vec<ContainerUsage>,
    pub total: UsageFigures,
    pub truncated: bool,
}

/// One table row of `resource_pod_usage_list` (usage only — no spec).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodUsageSummary {
    pub namespace: String,
    pub name: String,
    /// Σ of every container in the sample; `None` while `sample` is unavailable.
    pub usage: ResourceAmounts,
    /// `available` or `unavailable {stale | invalidResponse}`.
    pub sample: MetricsSample,
}

/// List-level state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum MetricsListState {
    Available,
    #[serde(rename_all = "camelCase")]
    Unavailable {
        reason: UnavailableReason,
        hint: String,
    },
}

/// Table payload of `resource_pod_usage_list`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodUsageList {
    pub source: UsageSource,
    pub state: MetricsListState,
    pub items: Vec<PodUsageSummary>,
    pub truncated: bool,
}

// ---------------------------------------------------------------------------
// Pure functions
// ---------------------------------------------------------------------------

/// CPU quantity → millicores, rounded up. See module contract.
#[must_use]
pub fn parse_cpu_millis(quantity: &str) -> Option<u64> {
    parse_quantity(quantity, 3)
}

/// Memory quantity → bytes, rounded up. See module contract.
#[must_use]
pub fn parse_memory_bytes(quantity: &str) -> Option<u64> {
    parse_quantity(quantity, 0)
}

/// `round_half_up(used * 100 / reference)`, saturating; `None` when not computable.
#[must_use]
pub fn percent_of(used: Option<u64>, reference: Option<u64>) -> Option<u32> {
    let used = u128::from(used?);
    let reference = u128::from(reference?);
    if reference == 0 {
        return None;
    }
    // used * 100 ≤ u64::MAX * 100 < u128::MAX; adding reference / 2 keeps the
    // half-up rounding exact for odd and even divisors alike.
    let pct = (used * 100 + reference / 2) / reference;
    Some(u32::try_from(pct).unwrap_or(u32::MAX))
}

/// Go duration subset → whole seconds (half up). See module contract.
#[must_use]
pub fn parse_window_secs(window: &str) -> Option<u32> {
    let bytes = window.as_bytes();
    if bytes.is_empty() {
        return None;
    }
    // Exact accumulation: `total` is in units of 10^-`scale` nanoseconds; the
    // common scale grows with the longest fraction seen (checked rescale).
    let mut total: u128 = 0;
    let mut scale: u32 = 0;
    let mut i = 0;
    let mut components = 0;
    while i < bytes.len() {
        let start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        let int_end = i;
        let mut frac_digits: u32 = 0;
        if i < bytes.len() && bytes[i] == b'.' {
            i += 1;
            let frac_start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            frac_digits = u32::try_from(i - frac_start).ok()?;
        }
        if int_end == start && frac_digits == 0 {
            return None; // no digits before the unit
        }
        // Mantissa = every digit of the component (the dot contributes nothing).
        let mut mantissa: u128 = 0;
        for &b in &bytes[start..i] {
            if b == b'.' {
                continue;
            }
            mantissa = mantissa.checked_mul(10)?.checked_add(u128::from(b - b'0'))?;
        }
        // Unit: `ms` before `m` (longest match); anything else is unknown.
        let (unit_nanos, unit_len): (u128, usize) = match bytes.get(i..) {
            Some([b'm', b's', ..]) => (1_000_000, 2),
            Some([b'm', ..]) => (60_000_000_000, 1),
            Some([b's', ..]) => (1_000_000_000, 1),
            Some([b'h', ..]) => (3_600_000_000_000, 1),
            _ => return None,
        };
        i += unit_len;
        let new_scale = scale.max(frac_digits);
        total = total.checked_mul(pow10(new_scale - scale)?)?;
        scale = new_scale;
        let add = mantissa
            .checked_mul(unit_nanos)?
            .checked_mul(pow10(scale - frac_digits)?)?;
        total = total.checked_add(add)?;
        components += 1;
    }
    if components == 0 {
        return None;
    }
    // Sub-nanosecond truncation cannot cross the half-second rounding boundary.
    let nanos = total / pow10(scale)?;
    // Checked: `nanos` derives from an untrusted body and can sit within
    // 5e8 of u128::MAX (security review M1) — overflow must be None, not panic.
    let secs = nanos.checked_add(500_000_000)? / 1_000_000_000;
    u32::try_from(secs).ok()
}

/// Map a metrics request failure to a reason (raw HTTP status based).
#[must_use]
pub fn classify_metrics_error(err: &kube::Error) -> UnavailableReason {
    match err {
        kube::Error::Api(status) => match status.code {
            401 | 403 => UnavailableReason::Forbidden,
            404 => {
                // metrics-server's own NotFound carries the API group in
                // details; a bare 404 means the group is not served at all.
                if status.details.as_ref().is_some_and(|d| d.group == METRICS_GROUP) {
                    UnavailableReason::NoSample
                } else {
                    UnavailableReason::MetricsApiUnavailable
                }
            }
            503 => UnavailableReason::MetricsApiUnavailable,
            _ => UnavailableReason::Error,
        },
        _ => UnavailableReason::Error,
    }
}

/// Static, actionable hint for a reason (never server text).
#[must_use]
pub fn unavailable_hint(reason: UnavailableReason) -> &'static str {
    match reason {
        UnavailableReason::MetricsApiUnavailable => {
            "metrics.k8s.io is not served — install metrics-server (kind: add --kubelet-insecure-tls) and retry"
        }
        UnavailableReason::Forbidden => {
            "check RBAC: your user needs `get`/`list` on `metrics.k8s.io` — verify with \
             `kubectl auth can-i get podmetrics.metrics.k8s.io` or ask the cluster admin"
        }
        UnavailableReason::PodTooNew => {
            "the pod just started — metrics-server has not scraped it yet; retry in about a minute"
        }
        UnavailableReason::PodNotRunning => {
            "the pod is not running — usage is only sampled for running pods; check the pod status first"
        }
        UnavailableReason::NoSample => {
            "metrics-server has no sample for this pod yet — containers may be restarting; retry in about a minute"
        }
        UnavailableReason::Stale => {
            "the last sample is more than 5 minutes old — check metrics-server health and its scrape interval, then refresh"
        }
        UnavailableReason::Timeout => {
            "no response from metrics-server within the timeout — check cluster health and metrics-server, then retry"
        }
        UnavailableReason::TooLarge => {
            "the metrics response exceeded the size cap — check metrics-server health and the pod's container count"
        }
        UnavailableReason::InvalidResponse => {
            "metrics-server returned an unusable sample — check the metrics-server version and health, then retry"
        }
        UnavailableReason::Error => {
            "the metrics request failed — check cluster connectivity and metrics-server health, then retry"
        }
    }
}

// ---------------------------------------------------------------------------
// Quantity parsing internals (integer-only, overflow-safe, O(len))
// ---------------------------------------------------------------------------

/// 10^e as `u128`; `None` when it does not fit (e is small — bounded by the
/// grammar checks, never by an untrusted exponent value).
fn pow10(e: u32) -> Option<u128> {
    let mut v: u128 = 1;
    for _ in 0..e {
        v = v.checked_mul(10)?;
    }
    Some(v)
}

/// Parse a Kubernetes quantity into `mantissa × 2^binary × 10^net_exp`,
/// rounded **up**, where `unit_shift` converts to the target unit (CPU: +3
/// for millicores, memory: 0). Never panics; huge exponents resolve in O(len).
fn parse_quantity(quantity: &str, unit_shift: i32) -> Option<u64> {
    let bytes = quantity.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_QUANTITY_LEN || bytes[0] == b'-' {
        return None;
    }
    let mut i = usize::from(bytes[0] == b'+');
    // Numeric part: digits with at most one dot; at least one digit total.
    let mut digits = 0;
    let mut frac_digits: i32 = 0;
    let mut seen_dot = false;
    let mut mantissa: u128 = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_digit() {
            // A mantissa beyond u128 can never come back under u64::MAX with
            // the smallest possible scaling (10^-9), so rejecting here is exact.
            mantissa = mantissa.checked_mul(10)?.checked_add(u128::from(b - b'0'))?;
            digits += 1;
            if seen_dot {
                frac_digits += 1;
            }
            i += 1;
        } else if b == b'.' && !seen_dot {
            seen_dot = true;
            i += 1;
        } else {
            break;
        }
    }
    if digits == 0 {
        return None;
    }
    // Suffix: decimal SI, binary SI, or a decimal exponent `e<int>`/`E<int>`.
    let suffix = &bytes[i..];
    let (decimal_exp, binary_bits): (i32, u32) = match suffix {
        b"" => (0, 0),
        b"n" => (-9, 0),
        b"u" => (-6, 0),
        b"m" => (-3, 0),
        b"k" => (3, 0),
        b"M" => (6, 0),
        b"G" => (9, 0),
        b"T" => (12, 0),
        b"P" => (15, 0),
        b"E" => (18, 0),
        b"Ki" => (0, 10),
        b"Mi" => (0, 20),
        b"Gi" => (0, 30),
        b"Ti" => (0, 40),
        b"Pi" => (0, 50),
        b"Ei" => (0, 60),
        [b'e' | b'E', rest @ ..] => {
            // Exponent: optional sign, then at least one digit, nothing else.
            let (sign, rest) = match rest {
                [b'+', r @ ..] => (1i64, r),
                [b'-', r @ ..] => (-1i64, r),
                r => (1i64, r),
            };
            if rest.is_empty() || !rest.iter().all(u8::is_ascii_digit) {
                return None;
            }
            // Saturate instead of looping: any |exp| ≥ 1e9 is far beyond the
            // branches below (≥ 20 → None, ≤ -57 → 1), so this stays O(len).
            let mut exp: i64 = 0;
            for &b in rest {
                exp = (exp * 10 + i64::from(b - b'0')).min(1_000_000_000);
            }
            (i32::try_from(sign * exp).ok()?, 0)
        }
        _ => return None,
    };
    let net_exp = decimal_exp + unit_shift - frac_digits;
    scale_quantity(mantissa, binary_bits, net_exp)
}

/// `ceil(mantissa × 2^binary_bits × 10^net_exp)` as `u64`; `None` on overflow.
fn scale_quantity(mantissa: u128, binary_bits: u32, net_exp: i32) -> Option<u64> {
    if mantissa == 0 {
        return Some(0);
    }
    if net_exp >= 20 {
        return None; // ≥ 10^20 > u64::MAX for any mantissa ≥ 1
    }
    if net_exp <= -57 {
        // mantissa × 2^60 < 2^188 < 10^57 → the quotient is in (0, 1).
        return Some(1);
    }
    if net_exp >= 0 {
        // Exact integer path: every intermediate is ≤ the final value, so a
        // u128 overflow proves the result is above u64::MAX.
        let mut v = mantissa;
        for _ in 0..net_exp {
            v = v.checked_mul(10)?;
        }
        v = v.checked_mul(1u128 << binary_bits)?;
        return u64::try_from(v).ok();
    }
    // Division path: N = mantissa × 2^bits < 2^188 may exceed u128, so keep N
    // in a 192-bit fixed big integer and divide by 10 repeatedly (≤ 56 steps).
    // ceil(N / 10^k) = floor(N / 10^k) + (any remainder non-zero).
    let mut n = U192::from_u128(mantissa);
    n.mul_small(1u64 << binary_bits);
    let mut any_remainder = false;
    for _ in 0..(-net_exp) {
        any_remainder |= n.div_small_10() != 0;
    }
    if any_remainder {
        n.add_one();
    }
    n.to_u64()
}

/// Minimal 192-bit unsigned integer — just enough for `mantissa × 2^60`
/// (< 2^188). Only the operations the quantity scaler needs; no panics.
struct U192([u64; 3]);

impl U192 {
    fn from_u128(v: u128) -> Self {
        Self([v as u64, (v >> 64) as u64, 0])
    }

    /// Multiply by a small factor (≤ 2^60). The product is < 2^188 by the
    /// caller's bound, so the carry out of the top limb is always zero.
    fn mul_small(&mut self, factor: u64) {
        let mut carry: u128 = 0;
        for limb in &mut self.0 {
            let prod = u128::from(*limb) * u128::from(factor) + carry;
            *limb = prod as u64;
            carry = prod >> 64;
        }
    }

    /// Divide by 10 in place; returns the remainder (0..=9).
    fn div_small_10(&mut self) -> u64 {
        let mut rem: u128 = 0;
        for limb in self.0.iter_mut().rev() {
            let cur = (rem << 64) | u128::from(*limb);
            *limb = (cur / 10) as u64;
            rem = cur % 10;
        }
        rem as u64
    }

    fn add_one(&mut self) {
        for limb in &mut self.0 {
            let (next, overflow) = limb.overflowing_add(1);
            *limb = next;
            if !overflow {
                break;
            }
        }
    }

    fn to_u64(&self) -> Option<u64> {
        if self.0[1] != 0 || self.0[2] != 0 {
            return None;
        }
        Some(self.0[0])
    }
}

/// Join a pod spec with its metrics sample (or the reason it has none).
#[must_use]
pub fn pod_usage_of(pod: &Pod, sample: Result<&PodMetrics, UnavailableReason>, now: Timestamp) -> PodUsage {
    let namespace = pod.metadata.namespace.clone().unwrap_or_default();
    let name = pod.metadata.name.clone().unwrap_or_default();

    let state = match sample {
        Err(UnavailableReason::NoSample) => unavailable_sample(refine_no_sample(pod, now)),
        Err(reason) => unavailable_sample(reason),
        Ok(m) => {
            // A sample for another pod is never shown (module contract); a
            // truncated container list is never summed partially (CS-H1).
            let same_pod = m.metadata.name.as_deref() == Some(name.as_str())
                && m.metadata.namespace.as_deref() == Some(namespace.as_str());
            if !same_pod || m.containers_truncated {
                unavailable_sample(UnavailableReason::InvalidResponse)
            } else {
                sample_state(m.timestamp.as_deref(), m.window.as_deref(), now)
            }
        }
    };
    // Rows carry usage only while the sample is available — missing data is
    // `None`, never `0` (UXR-30 #5).
    let sample_containers = match (&state, sample) {
        (MetricsSample::Available { .. }, Ok(m)) => Some(m.containers.as_slice()),
        _ => None,
    };

    // Rows: main containers (spec order) then native sidecars; plain init and
    // ephemeral containers are not part of current usage. Invalid names drop.
    // `present_usage` collects the figures of the rows that ARE in the sample
    // (L1: the total sums only those, and is unknown if any of them lacks a
    // figure — absent rows contribute nothing).
    let mut containers: Vec<ContainerUsage> = Vec::new();
    let mut present_usage: Vec<ResourceAmounts> = Vec::new();
    let mut truncated = false;
    if let Some(spec) = &pod.spec {
        let main = spec.containers.iter().map(|c| (c, ContainerRole::Main));
        let sidecars = spec
            .init_containers
            .iter()
            .flatten()
            .filter(|c| c.restart_policy.as_deref() == Some("Always"))
            .map(|c| (c, ContainerRole::Sidecar));
        for (c, role) in main.chain(sidecars) {
            if !is_dns1123_label(&c.name) {
                continue;
            }
            if containers.len() >= MAX_USAGE_CONTAINERS {
                truncated = true;
                break;
            }
            let sample_cm = sample_containers.and_then(|cs| cs.iter().find(|cm| cm.name == c.name));
            if let Some(cm) = sample_cm {
                present_usage.push(sample_amounts(&cm.usage));
            }
            containers.push(usage_row(c, role, sample_cm));
        }
    }

    // Totals: usage = Σ of the rows present in the sample, unknown when any of
    // them lacks the figure (L1 — a partial sum would under-report); requests
    // = Σ of the declared ones; limits = Σ only when every row has one (a
    // missing limit = unbounded pod). All sums are checked.
    let usage = ResourceAmounts {
        cpu_millis: sum_if_all(&present_usage, |a| a.cpu_millis),
        memory_bytes: sum_if_all(&present_usage, |a| a.memory_bytes),
    };
    let requests = ResourceAmounts {
        cpu_millis: checked_sum(containers.iter().map(|r| r.figures.requests.cpu_millis)),
        memory_bytes: checked_sum(containers.iter().map(|r| r.figures.requests.memory_bytes)),
    };
    let limits = ResourceAmounts {
        cpu_millis: sum_if_all(&containers, |r| r.figures.limits.cpu_millis),
        memory_bytes: sum_if_all(&containers, |r| r.figures.limits.memory_bytes),
    };
    let total = UsageFigures {
        pct_of_request: Percentages {
            cpu: percent_of(usage.cpu_millis, requests.cpu_millis),
            memory: percent_of(usage.memory_bytes, requests.memory_bytes),
        },
        pct_of_limit: Percentages {
            cpu: percent_of(usage.cpu_millis, limits.cpu_millis),
            memory: percent_of(usage.memory_bytes, limits.memory_bytes),
        },
        usage,
        requests,
        limits,
    };

    PodUsage {
        namespace,
        name,
        source: UsageSource::MetricsServer,
        sample: state,
        containers,
        total,
        truncated,
    }
}

/// One list item → table row; `None` when its name/namespace is invalid.
#[must_use]
pub fn usage_summary_of(item: &PodMetrics, now: Timestamp) -> Option<PodUsageSummary> {
    let namespace = item
        .metadata
        .namespace
        .as_deref()
        .filter(|ns| is_dns1123_label(ns))?;
    let name = item
        .metadata
        .name
        .as_deref()
        .filter(|n| is_dns1123_subdomain(n))?;
    let state = if item.containers_truncated {
        // A truncated container list is never summed partially (CS-H1).
        unavailable_sample(UnavailableReason::InvalidResponse)
    } else {
        sample_state(item.timestamp.as_deref(), item.window.as_deref(), now)
    };
    // Usage = Σ of EVERY container in the sample (no spec to join against);
    // unknown when any container lacks the figure (L1). Stale/invalid items
    // are kept, with unknown usage.
    let usage = if matches!(state, MetricsSample::Available { .. }) {
        let amounts: Vec<ResourceAmounts> =
            item.containers.iter().map(|c| sample_amounts(&c.usage)).collect();
        ResourceAmounts {
            cpu_millis: sum_if_all(&amounts, |a| a.cpu_millis),
            memory_bytes: sum_if_all(&amounts, |a| a.memory_bytes),
        }
    } else {
        ResourceAmounts::default()
    };
    Some(PodUsageSummary {
        namespace: namespace.to_owned(),
        name: name.to_owned(),
        usage,
        sample: state,
    })
}

/// One spec container → row: requests/limits from the spec, usage from the
/// sample container of the same name (when the sample is available).
fn usage_row(c: &Container, role: ContainerRole, sample: Option<&ContainerMetrics>) -> ContainerUsage {
    let requests = spec_amounts(c.resources.as_ref().and_then(|r| r.requests.as_ref()));
    let limits = spec_amounts(c.resources.as_ref().and_then(|r| r.limits.as_ref()));
    let usage = match sample {
        Some(cm) => sample_amounts(&cm.usage),
        None => ResourceAmounts::default(),
    };
    ContainerUsage {
        name: c.name.clone(),
        role,
        figures: UsageFigures {
            pct_of_request: Percentages {
                cpu: percent_of(usage.cpu_millis, requests.cpu_millis),
                memory: percent_of(usage.memory_bytes, requests.memory_bytes),
            },
            pct_of_limit: Percentages {
                cpu: percent_of(usage.cpu_millis, limits.cpu_millis),
                memory: percent_of(usage.memory_bytes, limits.memory_bytes),
            },
            usage,
            requests,
            limits,
        },
    }
}

/// `resources.requests|limits` → amounts (missing key or bad quantity → `None`).
fn spec_amounts(map: Option<&BTreeMap<String, Quantity>>) -> ResourceAmounts {
    ResourceAmounts {
        cpu_millis: map
            .and_then(|m| m.get("cpu"))
            .and_then(|q| parse_cpu_millis(&q.0)),
        memory_bytes: map
            .and_then(|m| m.get("memory"))
            .and_then(|q| parse_memory_bytes(&q.0)),
    }
}

/// A sample container's `usage` → amounts (absent/unparseable → that figure `None`).
fn sample_amounts(usage: &SampleUsage) -> ResourceAmounts {
    ResourceAmounts {
        cpu_millis: usage.cpu.as_deref().and_then(parse_cpu_millis),
        memory_bytes: usage.memory.as_deref().and_then(parse_memory_bytes),
    }
}

/// Σ of the `Some` values (checked); `None` when there is none or on overflow.
fn checked_sum(values: impl Iterator<Item = Option<u64>>) -> Option<u64> {
    let mut total: Option<u64> = None;
    for v in values.flatten() {
        total = Some(match total {
            Some(t) => t.checked_add(v)?,
            None => v,
        });
    }
    total
}

/// Σ only when **every** element has the figure; `None` for no elements or on
/// overflow. Used for limits (every row) and for usage (every row present in
/// the sample — L1: one missing/unparseable figure makes the total unknown).
fn sum_if_all<T>(rows: &[T], figure: impl Fn(&T) -> Option<u64>) -> Option<u64> {
    if rows.is_empty() {
        return None;
    }
    let mut total: u64 = 0;
    for row in rows {
        total = total.checked_add(figure(row)?)?;
    }
    Some(total)
}

/// Refine `NoSample` from the pod: phase ≠ `Running` → `PodNotRunning`;
/// started less than [`NEW_POD_GRACE_SECS`] ago (`status.startTime`, fallback
/// `metadata.creationTimestamp`) → `PodTooNew`; else `NoSample`.
fn refine_no_sample(pod: &Pod, now: Timestamp) -> UnavailableReason {
    let status = pod.status.as_ref();
    if status.and_then(|s| s.phase.as_deref()) != Some("Running") {
        return UnavailableReason::PodNotRunning;
    }
    let started = status
        .and_then(|s| s.start_time.as_ref())
        .or(pod.metadata.creation_timestamp.as_ref());
    if let Some(t) = started
        && now.as_second().saturating_sub(t.0.as_second()) < i64::from(NEW_POD_GRACE_SECS)
    {
        return UnavailableReason::PodTooNew;
    }
    UnavailableReason::NoSample
}

/// Sample timestamp/age → wire state: missing/unparsable timestamp →
/// `InvalidResponse`; more than [`STALE_AFTER_SECS`] in the future →
/// `InvalidResponse` (L3 — broken clock or forged sample); older than
/// [`STALE_AFTER_SECS`] → `Stale`; else `Available` with the timestamp
/// normalized to canonical RFC 3339 (L2) and a small future skew clamped to
/// age 0.
pub(crate) fn sample_state(timestamp: Option<&str>, window: Option<&str>, now: Timestamp) -> MetricsSample {
    let Some(raw) = timestamp else {
        return unavailable_sample(UnavailableReason::InvalidResponse);
    };
    let Ok(ts) = raw.parse::<Timestamp>() else {
        return unavailable_sample(UnavailableReason::InvalidResponse);
    };
    // Positive = the sample is in the past; negative = in the future.
    let diff = now.as_second().saturating_sub(ts.as_second());
    if diff < -i64::from(STALE_AFTER_SECS) {
        return unavailable_sample(UnavailableReason::InvalidResponse);
    }
    let age = u32::try_from(diff.max(0)).unwrap_or(u32::MAX);
    if age > STALE_AFTER_SECS {
        return unavailable_sample(UnavailableReason::Stale);
    }
    MetricsSample::Available {
        timestamp: ts.to_string(),
        window_secs: window.and_then(parse_window_secs),
        age_secs: age,
    }
}

/// An unavailable sample with its static hint (never server text).
fn unavailable_sample(reason: UnavailableReason) -> MetricsSample {
    MetricsSample::Unavailable {
        reason,
        hint: unavailable_hint(reason).to_owned(),
    }
}

// ---------------------------------------------------------------------------
// Network — read-only GETs, capped bodies, no body logging
// ---------------------------------------------------------------------------

/// `GET` one `PodMetrics` (bounded body, no body logging).
///
/// # Errors
/// The [`UnavailableReason`] of the failure (see module contract).
pub async fn fetch_pod_metrics(
    conn: &ClusterConnection,
    namespace: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodMetrics, UnavailableReason> {
    // `pub`: re-validate before any request (module contract) — names go into
    // the URL path and kube-core does not percent-encode them.
    if !is_dns1123_label(namespace) || !is_dns1123_subdomain(pod) {
        return Err(UnavailableReason::Error);
    }
    let path = format!("{METRICS_API_PATH}/namespaces/{namespace}/pods");
    decode_capped(conn, &path, CappedGet::Get(pod), MAX_POD_METRICS_BYTES, timeout).await
}

/// Inspector usage of one pod (pod spec + metrics sample).
///
/// # Errors
/// Invalid names → [`K8xError::IpcValidation`]; pod GET failure/timeout →
/// mapped [`K8xError::K8s`]. Metrics failures are NOT errors.
pub async fn pod_usage(
    conn: &ClusterConnection,
    namespace: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodUsage, K8xError> {
    if !is_dns1123_label(namespace) {
        return Err(K8xError::IpcValidation(
            "`namespace`: invalid namespace — must be a DNS-1123 label: lowercase letters/digits or '-', \
             first/last char alphanumeric, max 63 chars"
                .to_owned(),
        ));
    }
    if !is_dns1123_subdomain(pod) {
        return Err(K8xError::IpcValidation(
            "`pod`: invalid pod name — must be a DNS-1123 subdomain: lowercase letters/digits, '-' or '.', \
             first/last char alphanumeric, max 253 chars"
                .to_owned(),
        ));
    }
    let pods: Api<Pod> = Api::namespaced(conn.client().clone(), namespace);
    // The pod spec and the metrics sample are independent — fetch them
    // concurrently, each bounded by the same timeout (send + body read).
    let (pod_res, metrics) = tokio::join!(
        tokio::time::timeout(timeout, pods.get(pod)),
        fetch_pod_metrics(conn, namespace, pod, timeout),
    );
    let pod = match pod_res {
        Err(_elapsed) => {
            return Err(K8xError::K8s {
                code: K8sErrorCode::Unknown,
                reason: "timeout".to_owned(),
                hint: format!(
                    "no response from the API server within {}s — check VPN/proxy and cluster health, then retry",
                    timeout.as_secs()
                ),
            });
        }
        Ok(Err(e)) => return Err(map_kube_error(&e, "get", "pods", Some(namespace))),
        Ok(Ok(pod)) => pod,
    };
    Ok(pod_usage_of(
        &pod,
        metrics.as_ref().map_err(|r| *r),
        Timestamp::now(),
    ))
}

/// Usage totals for a namespace (`None` = all namespaces) — table columns.
///
/// # Errors
/// Only invalid arguments → [`K8xError::IpcValidation`].
pub async fn pod_usage_list(
    conn: &ClusterConnection,
    namespace: Option<&str>,
    label_selector: Option<&str>,
    timeout: Duration,
) -> Result<PodUsageList, K8xError> {
    if let Some(ns) = namespace
        && !is_dns1123_label(ns)
    {
        return Err(K8xError::IpcValidation(
            "`namespace`: invalid namespace — must be a DNS-1123 label: lowercase letters/digits or '-', \
             first/last char alphanumeric, max 63 chars"
                .to_owned(),
        ));
    }
    if let Some(sel) = label_selector {
        validate_selector("labelSelector", sel)?;
    }
    let path = match namespace {
        Some(ns) => format!("{METRICS_API_PATH}/namespaces/{ns}/pods"),
        None => format!("{METRICS_API_PATH}/pods"),
    };
    let mut params = ListParams::default();
    if let Some(sel) = label_selector {
        params = params.labels(sel);
    }
    // A request-construction failure after validation is a metrics failure
    // (`Error`), never an IPC error — `decode_capped` maps it that way.
    let fetched: Result<PodMetricsList, UnavailableReason> = decode_capped(
        conn,
        &path,
        CappedGet::List(&params),
        MAX_POD_METRICS_LIST_BYTES,
        timeout,
    )
    .await;
    let now = Timestamp::now();
    Ok(match fetched {
        Err(reason) => {
            // A 404 on a list always means the API group is not served
            // (`NoSample` is a per-pod refinement only).
            let reason = match reason {
                UnavailableReason::NoSample => UnavailableReason::MetricsApiUnavailable,
                other => other,
            };
            unavailable_list(reason)
        }
        Ok(list) => {
            // `items` is already capped during decode; elements beyond the cap
            // were drained with `IgnoredAny` (CS-H1), never decoded.
            let truncated = list.items_truncated;
            let items = list
                .items
                .iter()
                .filter_map(|item| usage_summary_of(item, now))
                .collect();
            PodUsageList {
                source: UsageSource::MetricsServer,
                state: MetricsListState::Available,
                items,
                truncated,
            }
        }
    })
}

/// An unavailable list state with its static hint and no items.
fn unavailable_list(reason: UnavailableReason) -> PodUsageList {
    PodUsageList {
        source: UsageSource::MetricsServer,
        state: MetricsListState::Unavailable {
            reason,
            hint: unavailable_hint(reason).to_owned(),
        },
        items: Vec::new(),
        truncated: false,
    }
}

/// Send a metrics GET and decode its body under a hard byte cap. The timeout
/// covers send AND body read.
///
/// Bodies go through `Client::send` with a k8x frame-level cap (2xx ≤ `cap`,
/// 4xx/5xx ≤ 64 KiB, classified by the HTTP status) + `k8s_openapi::serde_json`
/// with element caps; kube-client never sees/logs these bodies.
pub(crate) async fn decode_capped<T>(
    conn: &ClusterConnection,
    path: &str,
    op: CappedGet<'_>,
    cap: usize,
    timeout: Duration,
) -> Result<T, UnavailableReason>
where
    T: DeserializeOwned,
{
    let work = async {
        let body = fetch_capped(conn.client(), path, op, None, cap)
            .await
            .map_err(|e| match e {
                FetchError::Kube(e) => classify_metrics_error(&e),
                FetchError::TooLarge => UnavailableReason::TooLarge,
                FetchError::Read => UnavailableReason::Error,
            })?;
        k8s_openapi::serde_json::from_slice(&body).map_err(|_| UnavailableReason::InvalidResponse)
    };
    tokio::time::timeout(timeout, work)
        .await
        .map_err(|_| UnavailableReason::Timeout)?
}
