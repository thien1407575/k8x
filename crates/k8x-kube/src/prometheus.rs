//! Prometheus history + CPU throttling through the API-server service proxy
//! (CS-32, Zone B). Third source of UXR-30: *history / throttling*.
//!
//! Contract: `openspec/changes/cs-32-metrics/design.md` §1–§6 (frozen); tests
//! `crates/k8x-kube/tests/prometheus.rs` (pure) and, written by the
//! implementer in slice 32-1, `crates/k8x-kube/tests/prometheus_net.rs`
//! (loopback fake API server).
//!
//! - Reach: ONLY `GET <proxy base>/api/v1/query_range` of a validated
//!   `namespace/service:port` through the authenticated `ClusterConnection`;
//!   never another path, never a body, never a user-typed URL.
//! - PromQL: fixed templates, values interpolated only after DNS-1123
//!   validation (exact `=` for one pod, escaped anchored alternation for a
//!   set); the webview supplies enums, Rust computes the range and step.
//! - Responses are untrusted: frame-capped read, typed decode (no
//!   `serde_json::Value`), series/point caps, only the `container` label is
//!   read (and revalidated), non-finite values become gaps (never `0`), error
//!   text is never read, hints are static.
//!
//! STUB (red): every body below is `// PLACEHOLDER (red)`; signatures, types
//! and constants are final. The implementer replaces the bodies only.

use std::time::Duration;

use k8s_openapi::jiff::Timestamp;
use k8x_core::K8xError;
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;

/// 2xx frame cap of a `query_range` response (error bodies keep the 64 KiB cap).
pub const MAX_PROM_BODY_BYTES: usize = 2 * 1024 * 1024;
/// Containers kept per chart; the rest is drained and flagged `truncated`.
pub const MAX_SERIES: usize = 8;
/// Points kept per series (decode-time cap AND the request-time step clamp).
pub const MAX_POINTS_PER_SERIES: usize = 1500;
/// Target number of points when clamping the step.
pub const TARGET_POINTS: u32 = 1400;
/// Smallest step ever requested.
pub const MIN_STEP_SECS: u32 = 15;
/// Fixed `rate[...]` window of the CPU templates.
pub const RATE_WINDOW: &str = "5m";
/// Pods of one namespace accepted in one selector (workload history).
pub const MAX_WORKLOAD_PODS: usize = 32;
/// Default bound (send + body read) of [`fetch_history`].
pub const HISTORY_TIMEOUT: Duration = Duration::from_secs(15);

/// Validated service target; build it with [`parse_target`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PromTarget {
    pub namespace: String,
    pub service: String,
    /// Decimal `1..=65535` or an IANA service name.
    pub port: String,
}

/// `"namespace/service:port"` → [`PromTarget`].
///
/// # Errors
/// `K8xError::IpcValidation` naming `target` — static text, never echoing the input.
pub fn parse_target(_spec: &str) -> Result<PromTarget, K8xError> {
    // PLACEHOLDER (red)
    Err(K8xError::IpcValidation("PLACEHOLDER (red)".to_owned()))
}

impl PromTarget {
    /// Inverse of [`parse_target`]: `namespace/service:port`.
    #[must_use]
    pub fn to_spec(&self) -> String {
        // PLACEHOLDER (red)
        String::new()
    }

    /// `/api/v1/namespaces/{ns}/services/{svc}:{port}/proxy`.
    #[must_use]
    pub fn proxy_base_path(&self) -> String {
        // PLACEHOLDER (red)
        String::new()
    }
}

/// Selectable history window (wire names `15m` / `1h` / `6h` / `24h`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum HistoryWindow {
    #[serde(rename = "15m")]
    M15,
    #[serde(rename = "1h")]
    H1,
    #[serde(rename = "6h")]
    H6,
    #[serde(rename = "24h")]
    H24,
}

impl HistoryWindow {
    /// 900 / 3600 / 21600 / 86400.
    #[must_use]
    pub fn secs(self) -> u32 {
        // PLACEHOLDER (red)
        0
    }
}

/// Which series to chart (UXR-30 #3/#4/#7).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HistoryMetric {
    CpuUsage,
    MemoryWorkingSet,
    CpuThrottling,
}

/// 1..=[`MAX_WORKLOAD_PODS`] pod names of ONE namespace (a pod = one name, a
/// workload = its current pods).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistorySelector {
    pub namespace: String,
    pub pods: Vec<String>,
}

/// One history query: what, which metric, which window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRequest {
    pub selector: HistorySelector,
    pub metric: HistoryMetric,
    pub window: HistoryWindow,
}

/// Fixed PromQL templates (design §3).
///
/// # Errors
/// `K8xError::IpcValidation` naming `namespace` / `pods` / `pod`.
pub fn build_promql(_selector: &HistorySelector, _metric: HistoryMetric) -> Result<String, K8xError> {
    // PLACEHOLDER (red)
    Ok(String::new())
}

/// `start`/`end`/`step` of one request (integer seconds).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RangeParams {
    pub start_secs: i64,
    pub end_secs: i64,
    pub step_secs: u32,
}

/// `end` = `now` floored to a multiple of the step (never in the future),
/// `start = end - window`, `step = max(MIN_STEP_SECS, ceil(window / TARGET_POINTS))`.
#[must_use]
pub fn range_for(_window: HistoryWindow, _now: Timestamp) -> RangeParams {
    // PLACEHOLDER (red)
    RangeParams {
        start_secs: 0,
        end_secs: 0,
        step_secs: 0,
    }
}

/// RFC 3986 percent-encoding: bytes in `A-Za-z0-9-_.~` pass, every other byte → `%XX` (uppercase).
#[must_use]
pub fn encode_query_component(_s: &str) -> String {
    // PLACEHOLDER (red)
    String::new()
}

/// `<proxy base>/api/v1/query_range?query=<enc>&start=<s>&end=<e>&step=<n>` —
/// exactly these four parameters, in this order. The only path k8x requests.
#[must_use]
pub fn query_range_path(_target: &PromTarget, _promql: &str, _range: &RangeParams) -> String {
    // PLACEHOLDER (red)
    String::new()
}

/// One chart point; `v: None` is a gap (never drawn as `0`).
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct HistoryPoint {
    /// Unix seconds.
    #[specta(type = f64)]
    pub t: i64,
    pub v: Option<f64>,
}

/// One container's series (`container` is a validated DNS-1123 label).
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct HistorySeries {
    pub container: String,
    pub points: Vec<HistoryPoint>,
}

/// Decoded, validated `query_range` result.
#[derive(Debug, Clone, PartialEq)]
pub struct DecodedRange {
    pub series: Vec<HistorySeries>,
    pub truncated: bool,
}

/// Why history is not shown (static hints, never server text).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PromUnavailableReason {
    Forbidden,
    ServiceNotFound,
    NoEndpoints,
    QueryRejected,
    NoData,
    Timeout,
    TooLarge,
    InvalidResponse,
    Error,
}

/// Typed capped decode of a `query_range` body (design §4).
///
/// # Errors
/// [`PromUnavailableReason::InvalidResponse`] for an undecodable / non-success /
/// non-matrix document.
pub fn parse_query_range(_body: &[u8], _range: &RangeParams) -> Result<DecodedRange, PromUnavailableReason> {
    // PLACEHOLDER (red)
    Err(PromUnavailableReason::InvalidResponse)
}

/// Raw HTTP status → reason (design §5).
#[must_use]
pub fn classify_prom_error(_err: &kube::Error) -> PromUnavailableReason {
    // PLACEHOLDER (red)
    PromUnavailableReason::Error
}

/// Static, actionable hint for a reason (never server text).
#[must_use]
pub fn prom_hint(_reason: PromUnavailableReason) -> &'static str {
    // PLACEHOLDER (red)
    ""
}

/// Where history numbers come from (UXR-30 #1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HistorySource {
    Prometheus,
}

/// `available` or `unavailable { reason, hint }`.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum HistoryState {
    Available,
    #[serde(rename_all = "camelCase")]
    Unavailable {
        reason: PromUnavailableReason,
        hint: String,
    },
}

/// Payload of `resource_pod_history` (slice 32-2).
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PromHistory {
    pub source: HistorySource,
    pub state: HistoryState,
    pub metric: HistoryMetric,
    pub window: HistoryWindow,
    #[specta(type = f64)]
    pub start: i64,
    #[specta(type = f64)]
    pub end: i64,
    pub step_secs: u32,
    /// `Some("5m")` for rate-based metrics, `None` for `memoryWorkingSet`.
    pub rate_window: Option<String>,
    /// The query actually sent (copyable in the UI).
    pub promql: String,
    /// Empty unless `state == available`.
    pub series: Vec<HistorySeries>,
    pub truncated: bool,
}

/// Pure join. `Ok(decoded)` with no series, or whose every point is a gap →
/// `Unavailable { NoData }`; `Err(reason)` → `Unavailable { reason }`.
#[must_use]
pub fn history_from(
    req: &HistoryRequest,
    promql: String,
    range: &RangeParams,
    _decoded: Result<DecodedRange, PromUnavailableReason>,
) -> PromHistory {
    // PLACEHOLDER (red)
    PromHistory {
        source: HistorySource::Prometheus,
        state: HistoryState::Unavailable {
            reason: PromUnavailableReason::Error,
            hint: String::new(),
        },
        metric: req.metric,
        window: req.window,
        start: range.start_secs,
        end: range.end_secs,
        step_secs: range.step_secs,
        rate_window: None,
        promql,
        series: Vec::new(),
        truncated: false,
    }
}

/// Validate → [`build_promql`] → [`range_for`] → one capped GET → decode →
/// [`history_from`]. A proxy/Prometheus failure is never an `Err`.
///
/// # Errors
/// Only invalid arguments → `K8xError::IpcValidation` (0 requests sent).
pub async fn fetch_history(
    _conn: &ClusterConnection,
    _target: &PromTarget,
    _req: &HistoryRequest,
    _timeout: Duration,
) -> Result<PromHistory, K8xError> {
    // PLACEHOLDER (red)
    Err(K8xError::IpcValidation("PLACEHOLDER (red)".to_owned()))
}
