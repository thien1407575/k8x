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
//! Implemented in CS-32 slice 32-1 (bodies only; signatures, types and
//! constants are the frozen contract of design.md §2). No `tracing` on this
//! path: no URL, PromQL, namespace/pod name, body or value is ever logged.

use std::time::Duration;

use k8s_openapi::jiff::Timestamp;
use k8x_core::K8xError;
use serde::de::{self, DeserializeSeed, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped, is_dns1035_label};
use crate::logs::{is_dns1123_label, is_dns1123_subdomain};

/// Static validation message of [`parse_target`] (names the field, never
/// echoes the input).
const TARGET_MSG: &str = "target: expected \"namespace/service:port\" — DNS-1123 namespace, \
                          DNS-1035 service name, port 1-65535 (canonical decimal, no leading \
                          zero) or an IANA service name";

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
pub fn parse_target(spec: &str) -> Result<PromTarget, K8xError> {
    let Some((ns, rest)) = spec.split_once('/') else {
        return Err(K8xError::IpcValidation(TARGET_MSG.to_owned()));
    };
    let Some((svc, port)) = rest.split_once(':') else {
        return Err(K8xError::IpcValidation(TARGET_MSG.to_owned()));
    };
    if !is_dns1123_label(ns) || !is_dns1035_label(svc) || !is_valid_port(port) {
        return Err(K8xError::IpcValidation(TARGET_MSG.to_owned()));
    }
    Ok(PromTarget {
        namespace: ns.to_owned(),
        service: svc.to_owned(),
        port: port.to_owned(),
    })
}

/// Port grammar (design §1): canonical decimal `1..=65535` (no leading zero —
/// design-review C6) or an IANA service name.
fn is_valid_port(port: &str) -> bool {
    let b = port.as_bytes();
    if b.is_empty() {
        return false;
    }
    if b.iter().all(u8::is_ascii_digit) {
        // Canonical form only: `09090` is rejected, not silently normalised.
        if b.len() > 1 && b[0] == b'0' {
            return false;
        }
        return port.parse::<u32>().is_ok_and(|n| (1..=65535).contains(&n));
    }
    is_iana_port_name(port)
}

/// IANA service name: ≤15 chars of `[a-z0-9-]`, at least one letter, no
/// leading/trailing/double `-`.
fn is_iana_port_name(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 15
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
        && b.iter().any(u8::is_ascii_lowercase)
        && b[0] != b'-'
        && b[b.len() - 1] != b'-'
        && !s.contains("--")
}

impl PromTarget {
    /// Inverse of [`parse_target`]: `namespace/service:port`.
    #[must_use]
    pub fn to_spec(&self) -> String {
        format!("{}/{}:{}", self.namespace, self.service, self.port)
    }

    /// `/api/v1/namespaces/{ns}/services/{svc}:{port}/proxy`.
    #[must_use]
    pub fn proxy_base_path(&self) -> String {
        format!(
            "/api/v1/namespaces/{}/services/{}:{}/proxy",
            self.namespace, self.service, self.port
        )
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
        match self {
            HistoryWindow::M15 => 900,
            HistoryWindow::H1 => 3600,
            HistoryWindow::H6 => 21_600,
            HistoryWindow::H24 => 86_400,
        }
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
pub fn build_promql(selector: &HistorySelector, metric: HistoryMetric) -> Result<String, K8xError> {
    // Values are interpolated only after validation (design §3): the DNS
    // charset contains no quote/backslash/brace/pipe/newline, so a validated
    // value can never close the string/selector or start a comment.
    if !is_dns1123_label(&selector.namespace) {
        return Err(K8xError::IpcValidation(
            "namespace: must be a DNS-1123 label — lowercase letters/digits or '-', \
             alphanumeric ends, max 63 chars"
                .to_owned(),
        ));
    }
    if selector.pods.is_empty() || selector.pods.len() > MAX_WORKLOAD_PODS {
        return Err(K8xError::IpcValidation(format!(
            "pods: select 1 to {MAX_WORKLOAD_PODS} pods of one namespace"
        )));
    }
    for pod in &selector.pods {
        if !is_dns1123_subdomain(pod) {
            return Err(K8xError::IpcValidation(
                "pod: must be a DNS-1123 subdomain — dot-separated labels of lowercase \
                 letters/digits or '-', alphanumeric ends, max 253 chars"
                    .to_owned(),
            ));
        }
    }
    let pod_matcher = match selector.pods.as_slice() {
        // Exact `=` for a single pod — no regex at all.
        [pod] => format!("pod=\"{pod}\""),
        pods => {
            // Anchored alternation of the validated names; every `.` is a
            // regex metacharacter and is escaped as `\\.` (the PromQL-string
            // escape of `\.`). Prometheus anchors regexes fully: no ^/$/.*.
            let alternation: Vec<String> = pods.iter().map(|p| p.replace('.', "\\\\.")).collect();
            format!("pod=~\"{}\"", alternation.join("|"))
        }
    };
    // UXR-30 #3: exclude pod-level cgroup series (`container=""`) and pause.
    let sel = format!(
        "namespace=\"{}\",{pod_matcher},container!=\"\",container!=\"POD\"",
        selector.namespace
    );
    Ok(match metric {
        HistoryMetric::CpuUsage => {
            format!("sum by (container) (rate(container_cpu_usage_seconds_total{{{sel}}}[{RATE_WINDOW}]))")
        }
        HistoryMetric::MemoryWorkingSet => {
            format!("sum by (container) (container_memory_working_set_bytes{{{sel}}})")
        }
        HistoryMetric::CpuThrottling => format!(
            "sum by (container) (rate(container_cpu_cfs_throttled_periods_total{{{sel}}}[{RATE_WINDOW}])) \
             / sum by (container) (rate(container_cpu_cfs_periods_total{{{sel}}}[{RATE_WINDOW}]))"
        ),
    })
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
pub fn range_for(window: HistoryWindow, now: Timestamp) -> RangeParams {
    // step = max(MIN_STEP_SECS, ceil(window / TARGET_POINTS)) keeps the point
    // count under MAX_POINTS_PER_SERIES (24 h at 15 s would be 5761 points).
    let step_secs = MIN_STEP_SECS.max(window.secs().div_ceil(TARGET_POINTS));
    let now_secs = now.as_second();
    // Floor to a step boundary, never into the future (rem_euclid keeps the
    // floor tight even for a hypothetical pre-epoch timestamp).
    let end_secs = now_secs - now_secs.rem_euclid(i64::from(step_secs));
    RangeParams {
        start_secs: end_secs - i64::from(window.secs()),
        end_secs,
        step_secs,
    }
}

/// RFC 3986 percent-encoding: bytes in `A-Za-z0-9-_.~` pass, every other byte → `%XX` (uppercase).
#[must_use]
pub fn encode_query_component(s: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(s.len());
    for &byte in s.as_bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            out.push(char::from(byte));
        } else {
            out.push('%');
            out.push(char::from(HEX[usize::from(byte >> 4)]));
            out.push(char::from(HEX[usize::from(byte & 0x0f)]));
        }
    }
    out
}

/// `<proxy base>/api/v1/query_range?query=<enc>&start=<s>&end=<e>&step=<n>` —
/// exactly these four parameters, in this order. The only path k8x requests.
#[must_use]
pub fn query_range_path(target: &PromTarget, promql: &str, range: &RangeParams) -> String {
    format!(
        "{}/api/v1/query_range?query={}&start={}&end={}&step={}",
        target.proxy_base_path(),
        encode_query_component(promql),
        range.start_secs,
        range.end_secs,
        range.step_secs
    )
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
pub fn parse_query_range(body: &[u8], range: &RangeParams) -> Result<DecodedRange, PromUnavailableReason> {
    // Hand-written visitors (design §4): only `status`, `data.resultType`,
    // `data.result[].metric.container` and `values` are read; everything else
    // (`error`, `errorType`, `warnings`, `infos`, every other label/key) is
    // drained with `IgnoredAny` and never retained. serde_json's recursion
    // limit bounds hostile nesting under drained keys (error, never panic).
    let mut de = k8s_openapi::serde_json::Deserializer::from_slice(body);
    let decoded = RangeDocSeed { range }
        .deserialize(&mut de)
        .map_err(|_| PromUnavailableReason::InvalidResponse)?;
    // Trailing bytes after the document are a decode failure too.
    de.end().map_err(|_| PromUnavailableReason::InvalidResponse)?;
    Ok(decoded)
}

/// Seed carrying the requested window into the point decoder.
struct RangeDocSeed<'a> {
    range: &'a RangeParams,
}

impl<'de> DeserializeSeed<'de> for RangeDocSeed<'_> {
    type Value = DecodedRange;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_map(RangeDocVisitor { range: self.range })
    }
}

struct RangeDocVisitor<'a> {
    range: &'a RangeParams,
}

impl<'de> Visitor<'de> for RangeDocVisitor<'_> {
    type Value = DecodedRange;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a Prometheus query_range success document")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut success = false;
        let mut data: Option<DecodedRange> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "status" => success = map.next_value::<String>()? == "success",
                "data" => data = Some(map.next_value_seed(RangeDataSeed { range: self.range })?),
                // `error`, `errorType`, `warnings`, `infos`, anything else:
                // drained, never read (static errors only).
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        match data {
            Some(decoded) if success => Ok(decoded),
            _ => Err(de::Error::custom("not a Prometheus success matrix document")),
        }
    }
}

struct RangeDataSeed<'a> {
    range: &'a RangeParams,
}

impl<'de> DeserializeSeed<'de> for RangeDataSeed<'_> {
    type Value = DecodedRange;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_map(RangeDataVisitor { range: self.range })
    }
}

struct RangeDataVisitor<'a> {
    range: &'a RangeParams,
}

impl<'de> Visitor<'de> for RangeDataVisitor<'_> {
    type Value = DecodedRange;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a Prometheus matrix data object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut matrix = false;
        let mut result: Option<(Vec<HistorySeries>, bool)> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "resultType" => matrix = map.next_value::<String>()? == "matrix",
                "result" => result = Some(map.next_value_seed(RangeResultSeed { range: self.range })?),
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        match result {
            Some((series, truncated)) if matrix => Ok(DecodedRange { series, truncated }),
            _ => Err(de::Error::custom("not a Prometheus matrix result")),
        }
    }
}

/// `result[]`: at most [`MAX_SERIES`] kept; elements beyond the cap are
/// drained with `IgnoredAny` and flag `truncated`. A series without a valid
/// DNS-1123 `container` label is dropped (never reaches the UI).
struct RangeResultSeed<'a> {
    range: &'a RangeParams,
}

impl<'de> DeserializeSeed<'de> for RangeResultSeed<'_> {
    type Value = (Vec<HistorySeries>, bool);

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_seq(RangeResultVisitor { range: self.range })
    }
}

struct RangeResultVisitor<'a> {
    range: &'a RangeParams,
}

impl<'de> Visitor<'de> for RangeResultVisitor<'_> {
    type Value = (Vec<HistorySeries>, bool);

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an array of at most {MAX_SERIES} matrix series")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut series: Vec<HistorySeries> = Vec::new();
        let mut truncated = false;
        loop {
            if series.len() >= MAX_SERIES {
                // Truncated only when an element actually exists beyond the
                // cap (exactly MAX_SERIES kept is a full, untruncated result).
                if seq.next_element::<IgnoredAny>()?.is_some() {
                    truncated = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                }
                break;
            }
            match seq.next_element_seed(RangeSeriesSeed { range: self.range })? {
                Some(Some((s, points_truncated))) => {
                    truncated |= points_truncated;
                    series.push(s);
                }
                Some(None) => {} // invalid container label: series dropped
                None => break,
            }
        }
        Ok((series, truncated))
    }
}

/// One series: only `metric.container` and `values` are read; every other
/// `metric` key (`pod`, `instance`, …) and series key is drained.
struct RangeSeriesSeed<'a> {
    range: &'a RangeParams,
}

impl<'de> DeserializeSeed<'de> for RangeSeriesSeed<'_> {
    type Value = Option<(HistorySeries, bool)>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_map(RangeSeriesVisitor { range: self.range })
    }
}

struct RangeSeriesVisitor<'a> {
    range: &'a RangeParams,
}

impl<'de> Visitor<'de> for RangeSeriesVisitor<'_> {
    type Value = Option<(HistorySeries, bool)>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a matrix series object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut container: Option<String> = None;
        let mut points: Option<(Vec<HistoryPoint>, bool)> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "metric" => container = map.next_value_seed(MetricSeed)?,
                "values" => points = Some(map.next_value_seed(RangePointsSeed { range: self.range })?),
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        // The container label is revalidated before it can reach the UI; a
        // missing/mistyped/invalid label drops the whole series.
        let Some(container) = container.filter(|c| is_dns1123_label(c)) else {
            return Ok(None);
        };
        let (points, truncated) = points.unwrap_or_default();
        Ok(Some((HistorySeries { container, points }, truncated)))
    }
}

/// The `metric` label object: only its `container` key is read (any JSON
/// type — a string is kept for validation, anything else drains to `None`);
/// every other label (`pod`, `instance`, …) is drained, never retained. A
/// non-object `metric` drains to `None` (the series is dropped).
struct MetricSeed;

impl<'de> DeserializeSeed<'de> for MetricSeed {
    type Value = Option<String>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_any(MetricVisitor)
    }
}

struct MetricVisitor;

impl<'de> Visitor<'de> for MetricVisitor {
    type Value = Option<String>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a series metric label object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut container: Option<String> = None;
        while let Some(key) = map.next_key::<String>()? {
            if key == "container" {
                container = map.next_value_seed(ContainerSeed)?;
            } else {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(container)
    }

    fn visit_str<E>(self, _v: &str) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_i64<E>(self, _v: i64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_u64<E>(self, _v: u64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_f64<E>(self, _v: f64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_bool<E>(self, _v: bool) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        Ok(None)
    }
}

/// The `container` label value of any JSON type: a string is kept for
/// validation, anything else (number, bool, null, array, object) drains to
/// `None`.
struct ContainerSeed;

impl<'de> DeserializeSeed<'de> for ContainerSeed {
    type Value = Option<String>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_any(ContainerVisitor)
    }
}

struct ContainerVisitor;

impl<'de> Visitor<'de> for ContainerVisitor {
    type Value = Option<String>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a container label string")
    }

    fn visit_str<E>(self, v: &str) -> Result<Self::Value, E> {
        Ok(Some(v.to_owned()))
    }

    fn visit_string<E>(self, v: String) -> Result<Self::Value, E> {
        Ok(Some(v))
    }

    fn visit_i64<E>(self, _v: i64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_u64<E>(self, _v: u64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_f64<E>(self, _v: f64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_bool<E>(self, _v: bool) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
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

/// `values[]`: at most [`MAX_POINTS_PER_SERIES`] kept (rest drained,
/// `truncated`); kept points are strictly increasing in time (design-review
/// C3: duplicates and out-of-order points are dropped).
struct RangePointsSeed<'a> {
    range: &'a RangeParams,
}

impl<'de> DeserializeSeed<'de> for RangePointsSeed<'_> {
    type Value = (Vec<HistoryPoint>, bool);

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_seq(RangePointsVisitor { range: self.range })
    }
}

struct RangePointsVisitor<'a> {
    range: &'a RangeParams,
}

impl<'de> Visitor<'de> for RangePointsVisitor<'_> {
    type Value = (Vec<HistoryPoint>, bool);

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an array of at most {MAX_POINTS_PER_SERIES} sample points")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let mut points: Vec<HistoryPoint> = Vec::new();
        let mut truncated = false;
        let mut last_kept: Option<i64> = None;
        loop {
            if points.len() >= MAX_POINTS_PER_SERIES {
                if seq.next_element::<IgnoredAny>()?.is_some() {
                    truncated = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                }
                break;
            }
            match seq.next_element_seed(RangePointSeed { range: self.range })? {
                Some(Some(point)) => {
                    // C3: keep only strictly increasing timestamps; a
                    // duplicate or out-of-order point is dropped.
                    if last_kept.is_none_or(|t| point.t > t) {
                        last_kept = Some(point.t);
                        points.push(point);
                    }
                }
                Some(None) => {} // bad/out-of-window timestamp: point dropped
                None => break,
            }
        }
        Ok((points, truncated))
    }
}

/// One wire point `[<number ts>, "<string value>"]`. A non-finite or
/// out-of-window timestamp drops the point; a non-string / non-finite /
/// unparseable value keeps the slot as a gap (`v: None`, never `0`).
struct RangePointSeed<'a> {
    range: &'a RangeParams,
}

impl<'de> DeserializeSeed<'de> for RangePointSeed<'_> {
    type Value = Option<HistoryPoint>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_seq(RangePointVisitor { range: self.range })
    }
}

struct RangePointVisitor<'a> {
    range: &'a RangeParams,
}

impl<'de> Visitor<'de> for RangePointVisitor<'_> {
    type Value = Option<HistoryPoint>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a [timestamp, value] sample pair")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let Some(ts) = seq.next_element_seed(PointTimestampSeed)? else {
            return Ok(None);
        };
        let Some(value) = seq.next_element_seed(PointValueSeed)? else {
            return Ok(None);
        };
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        let Some(t) = floored_timestamp_in_window(ts, self.range) else {
            return Ok(None);
        };
        Ok(Some(HistoryPoint { t, v: value }))
    }
}

/// The timestamp element: any JSON number; anything else drains to `None`.
struct PointTimestampSeed;

impl<'de> DeserializeSeed<'de> for PointTimestampSeed {
    type Value = Option<f64>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_any(PointTimestampVisitor)
    }
}

struct PointTimestampVisitor;

impl<'de> Visitor<'de> for PointTimestampVisitor {
    type Value = Option<f64>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a numeric unix timestamp")
    }

    fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E> {
        Ok(Some(v as f64))
    }

    fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E> {
        Ok(Some(v as f64))
    }

    fn visit_f64<E>(self, v: f64) -> Result<Self::Value, E> {
        Ok(Some(v))
    }

    fn visit_str<E>(self, _v: &str) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_bool<E>(self, _v: bool) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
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

/// The value element: a decimal string parsed with a checked `f64::from_str`;
/// `NaN`/`±Inf`/unparseable/non-string → `None` (a gap, never `0`).
struct PointValueSeed;

impl<'de> DeserializeSeed<'de> for PointValueSeed {
    type Value = Option<f64>;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_any(PointValueVisitor)
    }
}

struct PointValueVisitor;

impl<'de> Visitor<'de> for PointValueVisitor {
    type Value = Option<f64>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "a decimal sample value string")
    }

    fn visit_str<E>(self, v: &str) -> Result<Self::Value, E> {
        Ok(v.parse::<f64>().ok().filter(|v| v.is_finite()))
    }

    fn visit_string<E>(self, v: String) -> Result<Self::Value, E> {
        Ok(v.parse::<f64>().ok().filter(|v| v.is_finite()))
    }

    fn visit_i64<E>(self, _v: i64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_u64<E>(self, _v: u64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_f64<E>(self, _v: f64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_bool<E>(self, _v: bool) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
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

/// Floor a wire timestamp to whole seconds and clamp it to the requested
/// window: non-finite or outside `[start, end]` → `None` (a hostile server
/// cannot draw outside the window). The integer re-check guards against f64
/// rounding at extreme bounds; the cast itself is saturating, never a panic.
fn floored_timestamp_in_window(ts: Option<f64>, range: &RangeParams) -> Option<i64> {
    let ts = ts?;
    if !ts.is_finite() {
        return None;
    }
    let floored = ts.floor();
    if floored < range.start_secs as f64 || floored > range.end_secs as f64 {
        return None;
    }
    let t = floored as i64;
    if t < range.start_secs || t > range.end_secs {
        return None;
    }
    Some(t)
}

/// Raw HTTP status → reason (design §5).
#[must_use]
pub fn classify_prom_error(err: &kube::Error) -> PromUnavailableReason {
    // Raw HTTP status ONLY (design §5, design-review C2): never the server
    // `reason`/`message`/`details`, never `map_kube_error`.
    match err {
        kube::Error::Api(status) => match status.code {
            401 | 403 => PromUnavailableReason::Forbidden,
            404 => PromUnavailableReason::ServiceNotFound,
            503 => PromUnavailableReason::NoEndpoints,
            400 | 422 => PromUnavailableReason::QueryRejected,
            _ => PromUnavailableReason::Error,
        },
        _ => PromUnavailableReason::Error,
    }
}

/// Static, actionable hint for a reason (never server text).
#[must_use]
pub fn prom_hint(reason: PromUnavailableReason) -> &'static str {
    match reason {
        PromUnavailableReason::Forbidden => {
            "access denied — your user needs RBAC `get` on `services/proxy` in the target \
             namespace (`kubectl auth can-i get services/proxy -n <ns>`); credentials may also \
             have expired — reconnect to the cluster and retry"
        }
        PromUnavailableReason::ServiceNotFound => {
            "the Service or port does not exist — re-run discovery or fix the \
             namespace/service:port target"
        }
        PromUnavailableReason::NoEndpoints => {
            "the Service has no ready endpoints — check that the Prometheus pod is running \
             and ready"
        }
        PromUnavailableReason::QueryRejected => {
            "Prometheus rejected the query — the templates are fixed, so this is a \
             k8x/Prometheus version issue; check the Prometheus version"
        }
        PromUnavailableReason::NoData => {
            "no series for these pods in the window — the pod may be too new, metrics not \
             scraped, or cAdvisor not collected; retry later"
        }
        PromUnavailableReason::Timeout => {
            "no response in time — check the cluster connection and the Prometheus pod, \
             then retry"
        }
        PromUnavailableReason::TooLarge => {
            "the response exceeded the size cap — narrow the window or the pod set and retry"
        }
        PromUnavailableReason::InvalidResponse => {
            "the endpoint is not a Prometheus query API — check the port (it must serve \
             /api/v1/query_range)"
        }
        PromUnavailableReason::Error => {
            "the request failed (transport or server error) — check the cluster connection \
             and retry"
        }
    }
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
    decoded: Result<DecodedRange, PromUnavailableReason>,
) -> PromHistory {
    let rate_window = match req.metric {
        HistoryMetric::CpuUsage | HistoryMetric::CpuThrottling => Some(RATE_WINDOW.to_owned()),
        HistoryMetric::MemoryWorkingSet => None,
    };
    // Nothing to draw (no series, or every point a gap) is `NoData` — never
    // an "available" chart of zeros; an error is `Unavailable` with the
    // static hint and no series.
    let (state, series, truncated) = match decoded {
        Ok(d) if d.series.iter().any(|s| s.points.iter().any(|p| p.v.is_some())) => {
            (HistoryState::Available, d.series, d.truncated)
        }
        Ok(_) => (
            unavailable_state(PromUnavailableReason::NoData),
            Vec::new(),
            false,
        ),
        Err(reason) => (unavailable_state(reason), Vec::new(), false),
    };
    PromHistory {
        source: HistorySource::Prometheus,
        state,
        metric: req.metric,
        window: req.window,
        start: range.start_secs,
        end: range.end_secs,
        step_secs: range.step_secs,
        rate_window,
        promql,
        series,
        truncated,
    }
}

/// An unavailable state with its static hint (never server text).
fn unavailable_state(reason: PromUnavailableReason) -> HistoryState {
    HistoryState::Unavailable {
        reason,
        hint: prom_hint(reason).to_owned(),
    }
}

/// Validate → [`build_promql`] → [`range_for`] → one capped GET → decode →
/// [`history_from`]. A proxy/Prometheus failure is never an `Err`.
///
/// # Errors
/// Only invalid arguments → `K8xError::IpcValidation` (0 requests sent).
pub async fn fetch_history(
    conn: &ClusterConnection,
    target: &PromTarget,
    req: &HistoryRequest,
    timeout: Duration,
) -> Result<PromHistory, K8xError> {
    // C1: re-validate the target STRUCT at every call, before any path is
    // built — hostile fields (`/`, `..`, extra `:`, leading-zero port) are
    // `Err(IpcValidation)` with 0 requests sent.
    if parse_target(&target.to_spec())? != *target {
        return Err(K8xError::IpcValidation(TARGET_MSG.to_owned()));
    }
    // Re-validates namespace/pods (0 requests on invalid input).
    let promql = build_promql(&req.selector, req.metric)?;
    let range = range_for(req.window, Timestamp::now());
    let path = query_range_path(target, &promql, &range);
    // One capped GET (send + body read bounded by `timeout`); a Prometheus
    // or proxy failure is never an `Err` — it is `state: unavailable`.
    let work = async {
        match fetch_capped(conn.client(), &path, CappedGet::Plain, None, MAX_PROM_BODY_BYTES).await {
            Ok(body) => parse_query_range(&body, &range),
            Err(FetchError::Kube(e)) => Err(classify_prom_error(&e)),
            Err(FetchError::TooLarge) => Err(PromUnavailableReason::TooLarge),
            Err(FetchError::Read) => Err(PromUnavailableReason::Error),
        }
    };
    let decoded = match tokio::time::timeout(timeout, work).await {
        Ok(result) => result,
        Err(_elapsed) => Err(PromUnavailableReason::Timeout),
    };
    Ok(history_from(req, promql, &range, decoded))
}

// ---------------------------------------------------------------------------
// Slice 32-2 — discovery of Prometheus Services (design §2 "Slice 32-2 adds").
// ---------------------------------------------------------------------------

/// A Service that may serve the Prometheus query API (the user picks one).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PromCandidate {
    pub target: PromTarget,
}

/// `available` or `unavailable { reason, hint }` (static hint, never server text).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum PromDiscoveryState {
    Available,
    #[serde(rename_all = "camelCase")]
    Unavailable {
        reason: PromUnavailableReason,
        hint: String,
    },
}

/// Result of [`discover_prometheus`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PromDiscovery {
    pub state: PromDiscoveryState,
    pub candidates: Vec<PromCandidate>,
    pub truncated: bool,
}

/// Typed decode of one `Service` list page (pure).
///
/// # Errors
/// [`PromUnavailableReason::InvalidResponse`] for an undecodable document.
pub fn parse_service_candidates(body: &[u8]) -> Result<(Vec<PromCandidate>, bool), PromUnavailableReason> {
    // A struct also deserialises from a JSON array; insist on an object.
    if body.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
        return Err(PromUnavailableReason::InvalidResponse);
    }
    let list: WireServiceList =
        k8s_openapi::serde_json::from_slice(body).map_err(|_| PromUnavailableReason::InvalidResponse)?;
    let truncated = list
        .metadata
        .and_then(|m| m.continue_token)
        .is_some_and(|t| !t.is_empty());
    let candidates = list.items.into_iter().filter_map(candidate_from).collect();
    Ok((candidates, truncated))
}

/// Frame cap of one Service-list page.
const MAX_DISCOVERY_BODY_BYTES: usize = 512 * 1024;
/// `limit` of each selector GET.
const DISCOVERY_PAGE_LIMIT: u32 = 50;
/// Candidates returned at most (the rest sets `truncated`).
const MAX_CANDIDATES: usize = 20;
/// Ports read per Service.
const MAX_PORTS_PER_SERVICE: usize = 8;
/// Label selectors tried in order (design §2; one GET each).
const DISCOVERY_SELECTORS: [&str; 3] = [
    "app.kubernetes.io/name=prometheus",
    "operated-prometheus=true",
    "app=prometheus",
];

/// Narrow wire shape of a `ServiceList`; unknown keys are ignored.
#[derive(Deserialize)]
struct WireServiceList {
    #[serde(default)]
    metadata: Option<WireListMeta>,
    #[serde(default)]
    items: Vec<WireService>,
}

#[derive(Deserialize)]
struct WireListMeta {
    #[serde(default, rename = "continue")]
    continue_token: Option<String>,
}

#[derive(Deserialize)]
struct WireService {
    #[serde(default)]
    metadata: Option<WireServiceMeta>,
    #[serde(default)]
    spec: Option<WireServiceSpec>,
}

#[derive(Deserialize)]
struct WireServiceMeta {
    #[serde(default)]
    namespace: Option<String>,
    #[serde(default)]
    name: Option<String>,
}

#[derive(Deserialize)]
struct WireServiceSpec {
    #[serde(default, rename = "type")]
    service_type: Option<String>,
    #[serde(default)]
    ports: Option<Vec<WireServicePort>>,
}

#[derive(Deserialize)]
struct WireServicePort {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    port: Option<i64>,
}

/// One validated candidate of a wire `Service`, or `None` (dropped).
fn candidate_from(svc: WireService) -> Option<PromCandidate> {
    let meta = svc.metadata?;
    let (namespace, service) = (meta.namespace?, meta.name?);
    let spec = svc.spec?;
    // An ExternalName Service would make the API server proxy to an
    // arbitrary host: never offered (a manual target is the user's call).
    if spec.service_type.as_deref() == Some("ExternalName") {
        return None;
    }
    let ports: Vec<(Option<String>, u16)> = spec
        .ports
        .unwrap_or_default()
        .into_iter()
        .take(MAX_PORTS_PER_SERVICE)
        .filter_map(|p| {
            let number = u16::try_from(p.port?).ok().filter(|n| *n >= 1)?;
            Some((p.name, number))
        })
        .collect();
    let preferred = ["web", "http-web", "http"]
        .iter()
        .find_map(|want| ports.iter().find(|(name, _)| name.as_deref() == Some(want)))
        .or_else(|| ports.iter().find(|(_, n)| *n == 9090))
        .or_else(|| ports.first())?;
    let target = PromTarget {
        namespace,
        service,
        port: preferred.1.to_string(),
    };
    // Revalidate through the one grammar: anything it rejects is dropped.
    parse_target(&target.to_spec())
        .ok()
        .filter(|t| *t == target)
        .map(|target| PromCandidate { target })
}

/// Discover Prometheus Services by label (≤ 3 GETs of `limit=50`, 512 KiB
/// frame cap each, one `timeout` for all of them).
///
/// # Errors
/// Never for a server failure: a failing Service list is
/// `Ok(PromDiscovery { state: Unavailable { .. }, .. })`.
pub async fn discover_prometheus(
    conn: &ClusterConnection,
    timeout: Duration,
) -> Result<PromDiscovery, K8xError> {
    let work = async {
        let mut candidates: Vec<PromCandidate> = Vec::new();
        let mut truncated = false;
        for selector in DISCOVERY_SELECTORS {
            let path = format!(
                "/api/v1/services?labelSelector={}&limit={DISCOVERY_PAGE_LIMIT}",
                encode_query_component(selector)
            );
            let body = match fetch_capped(
                conn.client(),
                &path,
                CappedGet::Plain,
                None,
                MAX_DISCOVERY_BODY_BYTES,
            )
            .await
            {
                Ok(body) => body,
                Err(FetchError::Kube(e)) => return Err(classify_prom_error(&e)),
                Err(FetchError::TooLarge) => return Err(PromUnavailableReason::TooLarge),
                Err(FetchError::Read) => return Err(PromUnavailableReason::Error),
            };
            let (found, more) = parse_service_candidates(&body)?;
            truncated |= more;
            for candidate in found {
                if candidates.contains(&candidate) {
                    continue;
                }
                if candidates.len() >= MAX_CANDIDATES {
                    truncated = true;
                } else {
                    candidates.push(candidate);
                }
            }
        }
        Ok((candidates, truncated))
    };
    let result = match tokio::time::timeout(timeout, work).await {
        Ok(result) => result,
        Err(_elapsed) => Err(PromUnavailableReason::Timeout),
    };
    Ok(match result {
        Ok((candidates, truncated)) => PromDiscovery {
            state: PromDiscoveryState::Available,
            candidates,
            truncated,
        },
        Err(reason) => PromDiscovery {
            state: PromDiscoveryState::Unavailable {
                reason,
                hint: prom_hint(reason).to_owned(),
            },
            candidates: Vec::new(),
            truncated: false,
        },
    })
}
