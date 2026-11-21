//! CS-32 acceptance tests (slice 32-1) — Prometheus history through the
//! API-server service proxy (openspec/changes/cs-32-metrics/design.md §1–§6;
//! module contract in `crates/k8x-kube/src/prometheus.rs`).
//!
//! Pure functions only. The loopback fake-server tests (`fetch_history`: caps,
//! 403/404/503/garbage/over-cap/timeout → unavailable, exactly one request to
//! `…/proxy/api/v1/query_range`, hostile marker absent from every output) are
//! written by the implementer in `tests/prometheus_net.rs` (new file) per
//! tasks.md 32-1. Contracts are pinned, not structure: no exact PromQL
//! whitespace, no template string equality.

use k8s_openapi::jiff::Timestamp;
use k8x_core::K8xError;
use k8x_kube::prometheus::{
    DecodedRange, HistoryMetric, HistoryPoint, HistoryRequest, HistorySelector, HistorySeries, HistorySource,
    HistoryState, HistoryWindow, MAX_POINTS_PER_SERIES, MAX_SERIES, MAX_WORKLOAD_PODS, MIN_STEP_SECS,
    PromHistory, PromTarget, PromUnavailableReason, RangeParams, build_promql, classify_prom_error,
    encode_query_component, history_from, parse_query_range, parse_target, prom_hint, query_range_path,
    range_for,
};
use serde_json::{Value, json};

const MARKER: &str = "EVIL-MARKER-CS32";
const ALL_WINDOWS: [HistoryWindow; 4] = [
    HistoryWindow::M15,
    HistoryWindow::H1,
    HistoryWindow::H6,
    HistoryWindow::H24,
];
const ALL_REASONS: [PromUnavailableReason; 9] = [
    PromUnavailableReason::Forbidden,
    PromUnavailableReason::ServiceNotFound,
    PromUnavailableReason::NoEndpoints,
    PromUnavailableReason::QueryRejected,
    PromUnavailableReason::NoData,
    PromUnavailableReason::Timeout,
    PromUnavailableReason::TooLarge,
    PromUnavailableReason::InvalidResponse,
    PromUnavailableReason::Error,
];

fn target() -> PromTarget {
    parse_target("monitoring/prometheus-operated:9090").expect("valid target")
}

fn selector(ns: &str, pods: &[&str]) -> HistorySelector {
    HistorySelector {
        namespace: ns.to_owned(),
        pods: pods.iter().map(|p| (*p).to_owned()).collect(),
    }
}

fn ts(s: &str) -> Timestamp {
    s.parse().expect("valid ts")
}

fn ipc_message(r: Result<impl std::fmt::Debug, K8xError>) -> String {
    match r {
        Err(K8xError::IpcValidation(m)) => m,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// Target (design §1)
// ---------------------------------------------------------------------------

#[test]
fn parse_target_accepts_namespace_service_port() {
    let t = parse_target("monitoring/prometheus-operated:9090").expect("ok");
    assert_eq!(
        t,
        PromTarget {
            namespace: "monitoring".into(),
            service: "prometheus-operated".into(),
            port: "9090".into()
        }
    );
    assert_eq!(t.to_spec(), "monitoring/prometheus-operated:9090");
}

#[test]
fn parse_target_accepts_iana_port_name_and_numeric_edges() {
    for spec in [
        "m/prom:web",
        "m/prom:http-web",
        "m/prom:9090a", // has a letter: a valid IANA name, not a number
        "m/prom:1",
        "m/prom:65535",
    ] {
        let t = parse_target(spec).unwrap_or_else(|e| panic!("{spec}: {e:?}"));
        assert_eq!(t.to_spec(), spec);
    }
}

#[test]
fn parse_target_rejects_everything_outside_the_grammar() {
    let long_label = "a".repeat(64);
    let long_iana = "a".repeat(16);
    let bad: Vec<String> = vec![
        String::new(),
        "ns".into(),
        "ns/svc".into(),
        "ns/svc:".into(),
        "/svc:9090".into(),
        "ns/:9090".into(),
        "ns/svc:0".into(),
        "ns/svc:65536".into(),
        "ns/svc:-1".into(),
        "ns/svc:+80".into(),
        "ns/svc:80.5".into(),
        "ns/svc:12345678901234567890".into(),
        "ns/svc:a--b".into(),
        "ns/svc:-web".into(),
        "ns/svc:web-".into(),
        "ns/svc:WEB".into(),
        format!("ns/svc:{long_iana}"),
        "NS/svc:9090".into(),
        "ns/Svc:9090".into(),
        "ns/1svc:9090".into(), // DNS-1035: must start with a letter
        "ns/svc_x:9090".into(),
        format!("{long_label}/svc:9090"),
        format!("ns/{long_label}:9090"),
        "ns/svc:9090/proxy".into(),
        "ns/svc:9090?x=1".into(),
        "ns/svc:9090#f".into(),
        "ns/../svc:9090".into(),
        "a/b/svc:9090".into(),
        "ns/svc:90:90".into(),
        "ns/user@svc:9090".into(),
        "http://host:9090".into(),
        "https:ns/svc:9090".into(),
        "ns/svc:90 90".into(),
        " ns/svc:9090".into(),
        "ns/svc:9090 ".into(),
        "ns/svc:9090\n".into(),
        "ns/svc:9090\0".into(),
        "ns/svc:90\u{202e}90".into(),
        "ns/s\u{fb01}:9090".into(),
    ];
    for spec in &bad {
        assert!(parse_target(spec).is_err(), "must reject {spec:?}");
    }
}

#[test]
fn parse_target_errors_name_the_field_and_never_echo_the_input() {
    let msg = ipc_message(parse_target(&format!("ns/{MARKER}:9090")));
    assert!(msg.contains("target"), "message must name the field: {msg}");
    assert!(!msg.contains(MARKER), "input must not be echoed: {msg}");
}

#[test]
fn proxy_base_path_has_the_fixed_shape() {
    assert_eq!(
        target().proxy_base_path(),
        "/api/v1/namespaces/monitoring/services/prometheus-operated:9090/proxy"
    );
    let named = parse_target("obs/prom:web").expect("ok");
    assert_eq!(
        named.proxy_base_path(),
        "/api/v1/namespaces/obs/services/prom:web/proxy"
    );
}

// ---------------------------------------------------------------------------
// Window, step clamp, range (design §3)
// ---------------------------------------------------------------------------

#[test]
fn window_secs_and_wire_names() {
    let expected = [
        (HistoryWindow::M15, 900, "15m"),
        (HistoryWindow::H1, 3600, "1h"),
        (HistoryWindow::H6, 21_600, "6h"),
        (HistoryWindow::H24, 86_400, "24h"),
    ];
    for (w, secs, name) in expected {
        assert_eq!(w.secs(), secs);
        assert_eq!(serde_json::to_value(w).expect("json"), json!(name));
        assert_eq!(
            serde_json::from_value::<HistoryWindow>(json!(name)).expect("de"),
            w
        );
    }
    assert!(serde_json::from_value::<HistoryWindow>(json!("7d")).is_err());
}

#[test]
fn range_for_respects_the_point_cap_for_every_window() {
    for now in [
        "2026-11-21T10:00:00Z",
        "2026-11-21T10:00:07.9Z",
        "2026-02-28T23:59:59Z",
    ] {
        for w in ALL_WINDOWS {
            let r = range_for(w, ts(now));
            assert!(
                r.step_secs >= MIN_STEP_SECS,
                "{w:?}: step {} below floor",
                r.step_secs
            );
            assert_eq!(r.end_secs - r.start_secs, i64::from(w.secs()), "{w:?}: span");
            let points = (r.end_secs - r.start_secs) / i64::from(r.step_secs) + 1;
            assert!(
                points <= i64::try_from(MAX_POINTS_PER_SERIES).expect("fits"),
                "{w:?}: {points} points exceed the cap"
            );
        }
    }
}

#[test]
fn range_for_keeps_the_15s_step_up_to_one_hour() {
    let now = ts("2026-11-21T10:00:00Z");
    assert_eq!(range_for(HistoryWindow::M15, now).step_secs, 15);
    assert_eq!(range_for(HistoryWindow::H1, now).step_secs, 15);
    // 24 h at 15 s would be 5761 points; the clamp must coarsen it.
    assert!(range_for(HistoryWindow::H24, now).step_secs > 15);
}

#[test]
fn range_for_floors_end_to_the_step_and_never_looks_ahead() {
    for w in ALL_WINDOWS {
        for now in [
            "2026-11-21T10:00:00Z",
            "2026-11-21T10:00:14Z",
            "2026-11-21T10:00:59.999Z",
        ] {
            let t = ts(now);
            let r = range_for(w, t);
            assert!(r.end_secs <= t.as_second(), "{w:?}: end in the future");
            assert!(
                t.as_second() - r.end_secs < i64::from(r.step_secs),
                "{w:?}: end not floored tightly"
            );
            assert_eq!(
                r.end_secs % i64::from(r.step_secs),
                0,
                "{w:?}: end not on a step boundary"
            );
            assert!(r.start_secs < r.end_secs);
        }
    }
}

// ---------------------------------------------------------------------------
// Query encoding and path (design §1, the only upstream path)
// ---------------------------------------------------------------------------

#[test]
fn encode_query_component_passes_unreserved_and_escapes_every_other_byte() {
    assert_eq!(encode_query_component(""), "");
    assert_eq!(encode_query_component("AZaz09-_.~"), "AZaz09-_.~");
    for (raw, enc) in [
        (" ", "%20"),
        ("\"", "%22"),
        ("{", "%7B"),
        ("}", "%7D"),
        ("&", "%26"),
        ("=", "%3D"),
        ("+", "%2B"),
        ("%", "%25"),
        ("#", "%23"),
        ("?", "%3F"),
        ("/", "%2F"),
        ("\\", "%5C"),
        ("|", "%7C"),
        ("\n", "%0A"),
        ("é", "%C3%A9"),
    ] {
        assert_eq!(encode_query_component(raw), enc, "{raw:?}");
    }
    let all: String = (0u8..=127).map(char::from).collect();
    let out = encode_query_component(&all);
    assert!(
        out.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.~%".contains(c)),
        "output may only contain unreserved characters and %XX: {out}"
    );
}

/// Decode `%XX` (test-local, strict) to check the round trip.
fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(&b[i + 1..i + 3]).expect("hex");
            out.push(u8::from_str_radix(hex, 16).expect("hex digits"));
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).expect("utf8")
}

fn some_range() -> RangeParams {
    RangeParams {
        start_secs: 1_763_546_400,
        end_secs: 1_763_550_000,
        step_secs: 15,
    }
}

#[test]
fn query_range_path_has_exactly_four_encoded_params_after_the_fixed_endpoint() {
    let promql = r#"sum by (container) (rate(x{a="b",c=~"d|e"}[5m]))"#;
    let path = query_range_path(&target(), promql, &some_range());
    let base = target().proxy_base_path();
    let rest = path
        .strip_prefix(&format!("{base}/api/v1/query_range?"))
        .unwrap_or_else(|| panic!("unexpected path: {path}"));
    let params: Vec<(&str, &str)> = rest
        .split('&')
        .map(|kv| kv.split_once('=').expect("key=value"))
        .collect();
    assert_eq!(
        params.iter().map(|(k, _)| *k).collect::<Vec<_>>(),
        ["query", "start", "end", "step"]
    );
    assert_eq!(pct_decode(params[0].1), promql, "query must round-trip");
    assert_eq!(params[1].1, "1763546400");
    assert_eq!(params[2].1, "1763550000");
    assert_eq!(params[3].1, "15");
    assert!(
        rest.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.~%=&".contains(c)),
        "query string must be fully encoded: {rest}"
    );
}

#[test]
fn query_range_path_cannot_leave_the_query_range_endpoint() {
    // Even a hostile PromQL string cannot add parameters, path segments or a fragment.
    for promql in [
        "x&step=1",
        "x#frag",
        "x/../admin/tsdb",
        "x?y=z",
        "../../-/quit",
        "x\r\nHost: evil",
    ] {
        let path = query_range_path(&target(), promql, &some_range());
        let (before_query, query) = path.split_once('?').expect("has a query");
        assert!(before_query.ends_with("/proxy/api/v1/query_range"), "{path}");
        assert!(!before_query.contains("admin"), "{path}");
        assert_eq!(query.matches('&').count(), 3, "exactly 4 params: {path}");
        assert!(
            !query.contains('#') && !query.contains('?') && !query.contains(' '),
            "{path}"
        );
    }
}

// ---------------------------------------------------------------------------
// PromQL templates (design §3)
// ---------------------------------------------------------------------------

fn balanced(q: &str) -> bool {
    let (mut paren, mut brace, mut bracket, mut quotes) = (0i32, 0i32, 0i32, 0usize);
    let mut prev_backslash = false;
    for c in q.chars() {
        match c {
            '(' => paren += 1,
            ')' => paren -= 1,
            '{' => brace += 1,
            '}' => brace -= 1,
            '[' => bracket += 1,
            ']' => bracket -= 1,
            '"' if !prev_backslash => quotes += 1,
            _ => {}
        }
        prev_backslash = c == '\\' && !prev_backslash;
        if paren < 0 || brace < 0 || bracket < 0 {
            return false;
        }
    }
    paren == 0 && brace == 0 && bracket == 0 && quotes % 2 == 0
}

#[test]
fn promql_cpu_usage_template_invariants() {
    let q = build_promql(&selector("shop", &["web-0"]), HistoryMetric::CpuUsage).expect("ok");
    assert!(q.contains("container_cpu_usage_seconds_total"), "{q}");
    assert!(q.contains("rate("), "{q}");
    assert!(q.contains("[5m]"), "{q}");
    assert!(q.contains(r#"namespace="shop""#), "{q}");
    assert!(q.contains(r#"pod="web-0""#), "{q}");
    // UXR-30 #3: no pod-level cgroup series, no pause container.
    assert!(q.contains(r#"container!="""#), "{q}");
    assert!(q.contains(r#"container!="POD""#), "{q}");
    assert!(q.contains("by (container)"), "{q}");
    assert!(balanced(&q), "{q}");
    assert!(!q.contains('\n'));
}

#[test]
fn promql_memory_is_working_set_not_a_rate() {
    let q = build_promql(&selector("shop", &["web-0"]), HistoryMetric::MemoryWorkingSet).expect("ok");
    assert!(q.contains("container_memory_working_set_bytes"), "{q}");
    assert!(!q.contains("rate("), "{q}");
    assert!(
        !q.contains("container_memory_rss") && !q.contains("container_memory_cache"),
        "{q}"
    );
    assert!(
        q.contains(r#"container!="POD""#) && q.contains(r#"container!="""#),
        "{q}"
    );
    assert!(balanced(&q), "{q}");
}

#[test]
fn promql_throttling_is_a_ratio_of_cfs_counters() {
    let q = build_promql(&selector("shop", &["web-0"]), HistoryMetric::CpuThrottling).expect("ok");
    assert!(q.contains("container_cpu_cfs_throttled_periods_total"), "{q}");
    assert!(q.contains("container_cpu_cfs_periods_total"), "{q}");
    assert!(q.contains('/'), "ratio needs a division: {q}");
    assert_eq!(q.matches("[5m]").count(), 2, "both counters use rate[5m]: {q}");
    assert!(q.matches(r#"container!="POD""#).count() >= 2, "{q}");
    assert!(balanced(&q), "{q}");
}

#[test]
fn promql_single_pod_uses_exact_matchers_only() {
    for m in [
        HistoryMetric::CpuUsage,
        HistoryMetric::MemoryWorkingSet,
        HistoryMetric::CpuThrottling,
    ] {
        let q = build_promql(&selector("shop", &["web-0.v2"]), m).expect("ok");
        assert!(!q.contains("=~"), "no regex for a single pod ({m:?}): {q}");
        assert!(q.contains(r#"pod="web-0.v2""#), "{q}");
    }
}

#[test]
fn promql_workload_uses_an_escaped_alternation_of_the_validated_names() {
    let q = build_promql(
        &selector("shop", &["web-0", "web-1", "api.v2-x"]),
        HistoryMetric::CpuUsage,
    )
    .expect("ok");
    assert!(q.contains(r#"pod=~""#), "{q}");
    for name in ["web-0", "web-1", "api"] {
        assert!(q.contains(name), "{name} missing: {q}");
    }
    // A `.` is legal in a subdomain and a regex metacharacter: it must be escaped
    // (`\\.` inside the PromQL string literal = regex `\.`).
    assert!(q.contains(r"api\\.v2-x"), "dot must be escaped: {q}");
    assert!(!q.contains("api.v2-x"), "unescaped dot leaked: {q}");
    assert!(!q.contains(".*") && !q.contains(".+"), "no open-ended regex: {q}");
    assert!(
        !q.contains('^') && !q.contains('$'),
        "Prometheus anchors regexes itself: {q}"
    );
    assert_eq!(q.matches('|').count(), 2, "n-1 alternations: {q}");
    assert!(balanced(&q), "{q}");
}

#[test]
fn promql_rejects_hostile_namespace_values() {
    for ns in [
        "",
        "Shop",
        "a\"b",
        "ns{}",
        "ns\"} or vector(1) #",
        "a.b", // a namespace is a label: no dots
        "a|b",
        "a\\b",
        "ns\n",
        "-a",
        &"n".repeat(64),
    ] {
        let msg = ipc_message(build_promql(&selector(ns, &["web-0"]), HistoryMetric::CpuUsage));
        assert!(msg.contains("namespace"), "{ns:?}: {msg}");
    }
}

#[test]
fn promql_rejects_hostile_or_malformed_pod_sets() {
    let too_many: Vec<String> = (0..=MAX_WORKLOAD_PODS).map(|i| format!("p{i}")).collect();
    let too_many_refs: Vec<&str> = too_many.iter().map(String::as_str).collect();
    assert!(
        build_promql(&selector("ns", &[]), HistoryMetric::CpuUsage).is_err(),
        "empty set"
    );
    assert!(
        build_promql(&selector("ns", &too_many_refs), HistoryMetric::CpuUsage).is_err(),
        "over cap"
    );
    for pod in [
        "",
        "Web-0",
        "p\"} or vector(1) #",
        "p\"",
        "p\\",
        "p|q",
        ".*",
        "p{a=\"b\"}",
        "p\nq",
        "p q",
        "-p",
        "p-",
        "p..q",
        &"p".repeat(254),
    ] {
        for pods in [vec![pod], vec!["ok-0", pod]] {
            let msg = ipc_message(build_promql(&selector("ns", &pods), HistoryMetric::CpuUsage));
            assert!(msg.contains("pod"), "{pod:?}: {msg}");
        }
    }
    // A full-size valid set is accepted.
    let max: Vec<String> = (0..MAX_WORKLOAD_PODS).map(|i| format!("p{i}")).collect();
    let max_refs: Vec<&str> = max.iter().map(String::as_str).collect();
    assert!(build_promql(&selector("ns", &max_refs), HistoryMetric::CpuUsage).is_ok());
}

#[test]
fn promql_validation_errors_never_echo_the_input() {
    let msg = ipc_message(build_promql(
        &selector("ns", &[&format!("{MARKER}\"")]),
        HistoryMetric::CpuUsage,
    ));
    assert!(!msg.contains(MARKER), "{msg}");
}

// ---------------------------------------------------------------------------
// Decode (design §4)
// ---------------------------------------------------------------------------

/// A Prometheus matrix document. `series`: (metric labels, [(ts, value-json)]).
fn matrix(series: &[(Value, Vec<(Value, Value)>)]) -> Vec<u8> {
    let result: Vec<Value> = series
        .iter()
        .map(|(metric, values)| {
            json!({
                "metric": metric,
                "values": values.iter().map(|(t, v)| json!([t, v])).collect::<Vec<_>>(),
            })
        })
        .collect();
    serde_json::to_vec(&json!({
        "status": "success",
        "data": { "resultType": "matrix", "result": result }
    }))
    .expect("json")
}

fn pts(range: &RangeParams, vals: &[&str]) -> Vec<(Value, Value)> {
    vals.iter()
        .enumerate()
        .map(|(i, v)| {
            let t = range.start_secs + i64::try_from(i).expect("small") * i64::from(range.step_secs);
            (json!(t), json!(v))
        })
        .collect()
}

#[test]
fn parse_range_happy_path() {
    let r = some_range();
    let body = matrix(&[
        (json!({ "container": "app" }), pts(&r, &["0.25", "0.5", "1"])),
        (
            json!({ "container": "sidecar" }),
            pts(&r, &["0.01", "0.02", "0.03"]),
        ),
    ]);
    let d = parse_query_range(&body, &r).expect("ok");
    assert!(!d.truncated);
    assert_eq!(d.series.len(), 2);
    assert_eq!(d.series[0].container, "app");
    assert_eq!(
        d.series[0].points,
        vec![
            HistoryPoint {
                t: r.start_secs,
                v: Some(0.25)
            },
            HistoryPoint {
                t: r.start_secs + 15,
                v: Some(0.5)
            },
            HistoryPoint {
                t: r.start_secs + 30,
                v: Some(1.0)
            },
        ]
    );
    assert_eq!(d.series[1].container, "sidecar");
}

#[test]
fn parse_range_fractional_timestamps_are_floored() {
    let r = some_range();
    let body = matrix(&[(
        json!({ "container": "app" }),
        vec![(json!(1_763_546_400.987_f64), json!("1"))],
    )]);
    let d = parse_query_range(&body, &r).expect("ok");
    assert_eq!(d.series[0].points[0].t, r.start_secs);
}

#[test]
fn parse_range_non_finite_values_become_gaps_never_zero() {
    let r = some_range();
    let t = |i: i64| json!(r.start_secs + i * 15);
    let body = matrix(&[(
        json!({ "container": "app" }),
        vec![
            (t(0), json!("NaN")),
            (t(1), json!("+Inf")),
            (t(2), json!("-Inf")),
            (t(3), json!("abc")),
            (t(4), json!("")),
            (t(5), json!(0.5)), // not a string: the wire says strings
            (t(6), json!(null)),
            (t(7), json!("0.75")),
        ],
    )]);
    let d = parse_query_range(&body, &r).expect("ok");
    let v: Vec<Option<f64>> = d.series[0].points.iter().map(|p| p.v).collect();
    assert_eq!(
        v,
        vec![None, None, None, None, None, None, None, Some(0.75)],
        "non-finite / unparseable values are gaps, never 0"
    );
    assert_eq!(d.series[0].points.len(), 8, "gaps keep their slot");
}

#[test]
fn parse_range_drops_points_outside_the_requested_window() {
    let r = some_range();
    let body = matrix(&[(
        json!({ "container": "app" }),
        vec![
            (json!(r.start_secs - 1), json!("9")),
            (json!(r.start_secs), json!("1")),
            (json!(r.end_secs), json!("2")),
            (json!(r.end_secs + 1), json!("9")),
            (json!(-5), json!("9")),
            (json!(1e300), json!("9")),
        ],
    )]);
    let d = parse_query_range(&body, &r).expect("ok");
    let kept: Vec<i64> = d.series[0].points.iter().map(|p| p.t).collect();
    assert_eq!(kept, vec![r.start_secs, r.end_secs]);
}

#[test]
fn parse_range_caps_points_and_flags_truncated() {
    let r = RangeParams {
        start_secs: 0,
        end_secs: 100_000,
        step_secs: 1,
    };
    let n = MAX_POINTS_PER_SERIES + 5;
    let values: Vec<(Value, Value)> = (0..n).map(|i| (json!(i), json!("1"))).collect();
    let body = matrix(&[(json!({ "container": "app" }), values)]);
    let d = parse_query_range(&body, &r).expect("ok");
    assert_eq!(d.series[0].points.len(), MAX_POINTS_PER_SERIES);
    assert!(d.truncated, "elements beyond the cap must flag truncated");

    // Exactly at the cap is NOT truncated.
    let exact: Vec<(Value, Value)> = (0..MAX_POINTS_PER_SERIES)
        .map(|i| (json!(i), json!("1")))
        .collect();
    let d = parse_query_range(&matrix(&[(json!({ "container": "app" }), exact)]), &r).expect("ok");
    assert!(!d.truncated);
}

#[test]
fn parse_range_caps_series_and_flags_truncated() {
    let r = some_range();
    let series: Vec<(Value, Vec<(Value, Value)>)> = (0..MAX_SERIES + 3)
        .map(|i| (json!({ "container": format!("c{i}") }), pts(&r, &["1"])))
        .collect();
    let d = parse_query_range(&matrix(&series), &r).expect("ok");
    assert_eq!(d.series.len(), MAX_SERIES);
    assert_eq!(d.series[0].container, "c0", "first series kept in order");
    assert!(d.truncated);
}

#[test]
fn parse_range_drops_series_without_a_valid_container_label() {
    let r = some_range();
    let body = matrix(&[
        (json!({}), pts(&r, &["1"])),
        (json!({ "pod": "p" }), pts(&r, &["1"])),
        (json!({ "container": "" }), pts(&r, &["1"])),
        (json!({ "container": "POD" }), pts(&r, &["1"])), // not a DNS-1123 label
        (json!({ "container": "evil<script>" }), pts(&r, &["1"])),
        (json!({ "container": "a".repeat(64) }), pts(&r, &["1"])),
        (json!({ "container": 7 }), pts(&r, &["1"])),
        (json!({ "container": "good" }), pts(&r, &["1"])),
    ]);
    let d = parse_query_range(&body, &r).expect("ok");
    assert_eq!(
        d.series.iter().map(|s| s.container.as_str()).collect::<Vec<_>>(),
        ["good"]
    );
}

#[test]
fn parse_range_rejects_non_success_and_non_matrix_documents() {
    let r = some_range();
    let docs = [
        json!({ "status": "error", "errorType": "bad_data", "error": MARKER }),
        json!({ "status": "success", "data": { "resultType": "vector", "result": [] } }),
        json!({ "status": "success", "data": { "resultType": "scalar", "result": [1, "1"] } }),
        json!({ "status": "success" }),
        json!({ "status": "success", "data": [] }),
        json!({ "status": 1, "data": { "resultType": "matrix", "result": [] } }),
        json!({ "data": { "resultType": "matrix", "result": [] } }),
        json!([]),
        json!("x"),
        json!(null),
    ];
    for doc in docs {
        let body = serde_json::to_vec(&doc).expect("json");
        assert_eq!(
            parse_query_range(&body, &r),
            Err(PromUnavailableReason::InvalidResponse),
            "{doc}"
        );
    }
    let garbage: [&[u8]; 5] = [
        b"",
        b"not json",
        b"{",
        b"\xff\xfe",
        b"{\"status\":\"success\",\"data\":{\"resultType\":\"matrix\",\"result\":[{",
    ];
    for g in garbage {
        assert_eq!(
            parse_query_range(g, &r),
            Err(PromUnavailableReason::InvalidResponse)
        );
    }
}

#[test]
fn parse_range_accepts_an_empty_matrix() {
    let d = parse_query_range(&matrix(&[]), &some_range()).expect("ok");
    assert!(d.series.is_empty() && !d.truncated);
}

#[test]
fn parse_range_never_surfaces_server_text() {
    let r = some_range();
    let body = serde_json::to_vec(&json!({
        "status": "success",
        "warnings": [MARKER],
        "infos": [MARKER],
        "data": {
            "resultType": "matrix",
            MARKER: MARKER,
            "result": [{
                "metric": { "container": "app", "pod": MARKER, "instance": MARKER, MARKER: MARKER },
                "values": [[r.start_secs, "1"]],
                MARKER: { "nested": [MARKER] }
            }]
        }
    }))
    .expect("json");
    let d = parse_query_range(&body, &r).expect("ok");
    let dump = format!("{d:?}");
    assert!(
        !dump.contains(MARKER),
        "no server label or text may be retained: {dump}"
    );
    assert_eq!(d.series.len(), 1);
}

#[test]
fn parse_range_survives_hostile_nesting_without_panicking() {
    let r = some_range();
    let deep = format!("{}{}", "[".repeat(5000), "]".repeat(5000));
    let body =
        format!(r#"{{"status":"success","warnings":{deep},"data":{{"resultType":"matrix","result":[]}}}}"#);
    // Either outcome is acceptable; a panic or stack overflow is not.
    match parse_query_range(body.as_bytes(), &r) {
        Ok(_) | Err(PromUnavailableReason::InvalidResponse) => {}
        other => panic!("unexpected {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// Errors and hints (design §5)
// ---------------------------------------------------------------------------

fn api_error(code: u16) -> kube::Error {
    kube::Error::Api(Box::new(
        serde_json::from_value(
            json!({ "kind": "Status", "code": code, "reason": "X", "message": MARKER, "status": "Failure" }),
        )
        .expect("status fixture"),
    ))
}

#[test]
fn classify_prom_error_uses_the_http_status_only() {
    for (code, want) in [
        (401, PromUnavailableReason::Forbidden),
        (403, PromUnavailableReason::Forbidden),
        (404, PromUnavailableReason::ServiceNotFound),
        (503, PromUnavailableReason::NoEndpoints),
        (400, PromUnavailableReason::QueryRejected),
        (422, PromUnavailableReason::QueryRejected),
        (500, PromUnavailableReason::Error),
        (502, PromUnavailableReason::Error),
        (429, PromUnavailableReason::Error),
    ] {
        assert_eq!(classify_prom_error(&api_error(code)), want, "HTTP {code}");
    }
}

#[test]
fn prom_hints_are_static_distinct_and_actionable() {
    let mut seen = std::collections::BTreeSet::new();
    for reason in ALL_REASONS {
        let hint = prom_hint(reason);
        assert!(hint.len() >= 20, "{reason:?}: hint too short: {hint:?}");
        assert!(!hint.contains(MARKER));
        assert!(seen.insert(hint), "{reason:?}: duplicate hint");
    }
    assert!(prom_hint(PromUnavailableReason::Forbidden).contains("services/proxy"));
}

// ---------------------------------------------------------------------------
// Join + wire shape (design §2)
// ---------------------------------------------------------------------------

fn request(metric: HistoryMetric) -> HistoryRequest {
    HistoryRequest {
        selector: selector("shop", &["web-0"]),
        metric,
        window: HistoryWindow::H1,
    }
}

fn decoded(points: &[Option<f64>]) -> DecodedRange {
    DecodedRange {
        series: vec![HistorySeries {
            container: "app".into(),
            points: points
                .iter()
                .enumerate()
                .map(|(i, v)| HistoryPoint {
                    t: some_range().start_secs + i64::try_from(i).expect("small") * 15,
                    v: *v,
                })
                .collect(),
        }],
        truncated: false,
    }
}

#[test]
fn history_from_available_carries_the_query_range_and_rate_window() {
    let r = some_range();
    let h = history_from(
        &request(HistoryMetric::CpuUsage),
        "q".into(),
        &r,
        Ok(decoded(&[Some(0.1), None])),
    );
    assert_eq!(h.source, HistorySource::Prometheus);
    assert_eq!(h.state, HistoryState::Available);
    assert_eq!(
        (h.start, h.end, h.step_secs),
        (r.start_secs, r.end_secs, r.step_secs)
    );
    assert_eq!(h.promql, "q");
    assert_eq!(h.rate_window.as_deref(), Some("5m"));
    assert_eq!(h.series.len(), 1);

    let throttle = history_from(
        &request(HistoryMetric::CpuThrottling),
        "q".into(),
        &r,
        Ok(decoded(&[Some(0.1)])),
    );
    assert_eq!(throttle.rate_window.as_deref(), Some("5m"));
    let mem = history_from(
        &request(HistoryMetric::MemoryWorkingSet),
        "q".into(),
        &r,
        Ok(decoded(&[Some(1e6)])),
    );
    assert_eq!(mem.rate_window, None, "memory working set is not a rate");
}

#[test]
fn history_from_nothing_to_draw_is_no_data_never_a_chart_of_zeros() {
    let r = some_range();
    for d in [
        DecodedRange {
            series: vec![],
            truncated: false,
        },
        decoded(&[None, None]),
        decoded(&[]),
    ] {
        let h = history_from(&request(HistoryMetric::CpuUsage), "q".into(), &r, Ok(d));
        match h.state {
            HistoryState::Unavailable { reason, ref hint } => {
                assert_eq!(reason, PromUnavailableReason::NoData);
                assert_eq!(hint, prom_hint(PromUnavailableReason::NoData));
            }
            HistoryState::Available => panic!("must be unavailable/noData"),
        }
        assert!(h.series.is_empty(), "no series may be exposed while unavailable");
    }
}

#[test]
fn history_from_error_is_unavailable_with_the_static_hint_and_no_series() {
    let r = some_range();
    for reason in ALL_REASONS {
        let h = history_from(&request(HistoryMetric::CpuUsage), "q".into(), &r, Err(reason));
        assert_eq!(
            h.state,
            HistoryState::Unavailable {
                reason,
                hint: prom_hint(reason).to_owned()
            }
        );
        assert!(h.series.is_empty());
    }
}

#[test]
fn history_wire_shape() {
    fn assert_specta_type<T: specta::Type>() {}
    assert_specta_type::<PromHistory>();
    assert_specta_type::<PromTarget>();
    assert_specta_type::<HistoryRequest>();

    let r = some_range();
    let h = history_from(
        &request(HistoryMetric::CpuUsage),
        "q".into(),
        &r,
        Ok(decoded(&[Some(0.5), None])),
    );
    let v = serde_json::to_value(&h).expect("json");
    assert_eq!(
        v,
        json!({
            "source": "prometheus",
            "state": { "state": "available" },
            "metric": "cpuUsage",
            "window": "1h",
            "start": 1_763_546_400_i64,
            "end": 1_763_550_000_i64,
            "stepSecs": 15,
            "rateWindow": "5m",
            "promql": "q",
            "series": [{
                "container": "app",
                "points": [
                    { "t": 1_763_546_400_i64, "v": 0.5 },
                    { "t": 1_763_546_415_i64, "v": null }
                ]
            }],
            "truncated": false
        })
    );

    let un = history_from(
        &request(HistoryMetric::MemoryWorkingSet),
        "q".into(),
        &r,
        Err(PromUnavailableReason::Forbidden),
    );
    let v = serde_json::to_value(&un).expect("json");
    assert_eq!(v["state"]["state"], "unavailable");
    assert_eq!(v["state"]["reason"], "forbidden");
    assert!(v["state"]["hint"].as_str().is_some_and(|h| !h.is_empty()));
    assert_eq!(v["metric"], "memoryWorkingSet");
    assert_eq!(v["rateWindow"], Value::Null);
}
