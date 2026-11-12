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
//! **Network** (read-only GETs; names validated before any request):
//! - [`fetch_pod_metrics`]: `GET {METRICS_API_PATH}/namespaces/<ns>/pods/<pod>`
//!   via `kube::core::Request` + `Client::request_stream`; body read with a
//!   hard cap (`take(cap + 1)`; over cap → `TooLarge`) and parsed with
//!   `k8s_openapi::serde_json` — **never** `Api::get`/`Client::request`
//!   (kube logs the raw body on a decode error). Bounded by `timeout`
//!   (send + body read) → `Timeout`. Decode error → `InvalidResponse`.
//!   It is `pub`, so it **re-validates** its own arguments (namespace =
//!   DNS-1123 label, pod = DNS-1123 subdomain) before any request: invalid →
//!   `Err(UnavailableReason::Error)` with 0 requests sent.
//! - [`pod_usage`]: validate namespace (DNS-1123 label) then pod (DNS-1123
//!   subdomain) → `K8xError::IpcValidation` naming the field, 0 requests;
//!   then `GET pod` and [`fetch_pod_metrics`] **concurrently**, each bounded by
//!   `timeout`. Pod GET elapsed → `K8s{Unknown, "timeout", hint}`; pod GET
//!   error → `map_kube_error(e, "get", "pods", Some(ns))`. A metrics failure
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
//! Never logs names, bodies or quantities.

use std::collections::BTreeMap;
use std::time::Duration;

use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;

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
    /// `cpu` / `memory` quantity strings (other keys ignored).
    #[serde(default)]
    pub usage: BTreeMap<String, String>,
}

/// `metrics.k8s.io/v1beta1` `PodMetrics` (untrusted).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct PodMetrics {
    #[serde(default)]
    pub metadata: MetricsMeta,
    /// RFC 3339 sample time.
    #[serde(default)]
    pub timestamp: Option<String>,
    /// Go duration string, e.g. `"15.003s"`.
    #[serde(default)]
    pub window: Option<String>,
    #[serde(default)]
    pub containers: Vec<ContainerMetrics>,
}

/// `metrics.k8s.io/v1beta1` `PodMetricsList` (untrusted).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct PodMetricsList {
    #[serde(default)]
    pub items: Vec<PodMetrics>,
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
// Pure functions — CS-17 STUBS (implementer fills the bodies; keep signatures)
// ---------------------------------------------------------------------------

/// CPU quantity → millicores, rounded up. See module contract.
#[must_use]
pub fn parse_cpu_millis(quantity: &str) -> Option<u64> {
    let _ = quantity;
    None
}

/// Memory quantity → bytes, rounded up. See module contract.
#[must_use]
pub fn parse_memory_bytes(quantity: &str) -> Option<u64> {
    let _ = quantity;
    None
}

/// `round_half_up(used * 100 / reference)`, saturating; `None` when not computable.
#[must_use]
pub fn percent_of(used: Option<u64>, reference: Option<u64>) -> Option<u32> {
    let _ = (used, reference);
    None
}

/// Go duration subset → whole seconds (half up). See module contract.
#[must_use]
pub fn parse_window_secs(window: &str) -> Option<u32> {
    let _ = window;
    None
}

/// Map a metrics request failure to a reason (raw HTTP status based).
#[must_use]
pub fn classify_metrics_error(err: &kube::Error) -> UnavailableReason {
    let _ = err;
    UnavailableReason::Error
}

/// Static, actionable hint for a reason (never server text).
#[must_use]
pub fn unavailable_hint(reason: UnavailableReason) -> &'static str {
    let _ = reason;
    ""
}

/// Join a pod spec with its metrics sample (or the reason it has none).
#[must_use]
pub fn pod_usage_of(pod: &Pod, sample: Result<&PodMetrics, UnavailableReason>, now: Timestamp) -> PodUsage {
    let _ = (sample, now);
    PodUsage {
        namespace: pod.metadata.namespace.clone().unwrap_or_default(),
        name: pod.metadata.name.clone().unwrap_or_default(),
        source: UsageSource::MetricsServer,
        sample: MetricsSample::Unavailable {
            reason: UnavailableReason::Error,
            hint: String::new(),
        },
        containers: Vec::new(),
        total: UsageFigures::default(),
        truncated: false,
    }
}

/// One list item → table row; `None` when its name/namespace is invalid.
#[must_use]
pub fn usage_summary_of(item: &PodMetrics, now: Timestamp) -> Option<PodUsageSummary> {
    let _ = (item, now);
    None
}

// ---------------------------------------------------------------------------
// Network — CS-17 STUBS
// ---------------------------------------------------------------------------

fn not_implemented() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "CS-17 stub".to_owned(),
    }
}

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
    let _ = (conn, namespace, pod, timeout);
    Err(UnavailableReason::Error)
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
    let _ = (conn, namespace, pod, timeout);
    Err(not_implemented())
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
    let _ = (conn, namespace, label_selector, timeout);
    Err(not_implemented())
}
