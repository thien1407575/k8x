//! CS-33 slice 33-2b acceptance tests — typed decode of helm JSON and stderr
//! classification (design §1.2, §1.3; T8). Planner-owned — READ-ONLY for
//! implementers. Contracts only; error wording is not pinned.

use k8x_helm::{
    HelmUnavailableReason as R, MAX_HISTORY, MAX_RELEASES, MAX_STDERR_DRAIN_BYTES, classify_failure, hint,
    parse_history, parse_list,
};
use serde_json::json;

const ALL_REASONS: [R; 10] = [
    R::NotInstalled,
    R::UnsupportedVersion,
    R::ClusterUnreachable,
    R::Forbidden,
    R::ReleaseNotFound,
    R::Timeout,
    R::TooLarge,
    R::InvalidOutput,
    R::Cancelled,
    R::Failed,
];

// ---- parse_list --------------------------------------------------------------

const LIST_ONE: &str = r#"[{"name":"web","namespace":"shop","revision":"3",
"updated":"2024-01-02 10:00:00.123456789 +0000 UTC","status":"deployed",
"chart":"web-1.2.3","app_version":"1.0.0","unknown_future_key":{"a":1}}]"#;

#[test]
fn parse_list_decodes_the_real_helm_shape_with_a_string_revision() {
    let rows = parse_list(LIST_ONE.as_bytes()).expect("valid");
    assert_eq!(rows.len(), 1);
    let r = &rows[0];
    assert_eq!((r.name.as_str(), r.namespace.as_str()), ("web", "shop"));
    assert_eq!(r.revision, 3);
    assert_eq!(r.status, "deployed");
    assert_eq!(r.chart, "web-1.2.3");
    assert_eq!(r.app_version, "1.0.0");
    assert!(r.updated.starts_with("2024-01-02"));
}

#[test]
fn parse_list_empty_array_is_ok_and_garbage_is_invalid_output() {
    assert_eq!(parse_list(b"[]").expect("empty").len(), 0);
    for bad in [
        &b""[..],
        b"not json",
        b"{\"name\":\"web\"}",
        b"[1,2]",
        b"[{\"name\":\"web\"}]", // required keys missing
        b"[{\"name\":\"w\",\"namespace\":\"n\",\"revision\":\"x\",\"status\":\"s\",\"chart\":\"c\",\"updated\":\"u\",\"app_version\":\"a\"}]",
    ] {
        assert_eq!(
            parse_list(bad).unwrap_err(),
            R::InvalidOutput,
            "{:?}",
            String::from_utf8_lossy(bad)
        );
    }
}

fn many_list_rows(n: usize) -> String {
    let row = r#"{"name":"r","namespace":"n","revision":"1","updated":"u","status":"deployed","chart":"c-1","app_version":"1"}"#;
    format!("[{}]", vec![row; n].join(","))
}

#[test]
fn parse_list_caps_at_max_releases() {
    assert_eq!(
        parse_list(many_list_rows(MAX_RELEASES).as_bytes())
            .expect("at cap")
            .len(),
        MAX_RELEASES
    );
    assert_eq!(
        parse_list(many_list_rows(MAX_RELEASES + 1).as_bytes()).unwrap_err(),
        R::TooLarge
    );
}

#[test]
fn parse_list_neutralizes_control_chars_and_caps_length() {
    // Built with serde_json so the hostile characters are escaped on the wire.
    let body = json!([{
        "name": "w\u{1b}[31mx",
        "namespace": "n",
        "revision": "1",
        "updated": "u",
        "status": "deployed\nFAKE",
        "chart": "c".repeat(1000),
        "app_version": "1\u{202e}evil",
    }])
    .to_string();
    let rows = parse_list(body.as_bytes()).expect("valid JSON");
    let r = &rows[0];
    for field in [&r.name, &r.status, &r.app_version, &r.chart] {
        assert!(
            !field.contains('\u{1b}') && !field.contains('\n') && !field.contains('\u{202e}'),
            "{field:?}"
        );
    }
    assert!(
        r.chart.chars().count() <= 253,
        "chart not capped: {}",
        r.chart.chars().count()
    );
}

// ---- parse_history -----------------------------------------------------------

#[test]
fn parse_history_decodes_a_numeric_revision_and_caps_description() {
    let body = json!([
        {"revision": 1, "updated": "2024-01-01", "status": "superseded", "chart": "web-1.0.0",
         "app_version": "1.0", "description": "Install complete"},
        {"revision": 2, "updated": "2024-01-02", "status": "deployed", "chart": "web-1.1.0",
         "app_version": "1.1", "description": "d".repeat(400)},
    ])
    .to_string();
    let rows = parse_history(body.as_bytes()).expect("valid");
    assert_eq!(rows.iter().map(|r| r.revision).collect::<Vec<_>>(), vec![1, 2]);
    assert_eq!(rows[0].description, "Install complete");
    assert_eq!(rows[1].status, "deployed");
    assert!(
        rows[1].description.chars().count() <= 256,
        "description not capped"
    );
}

#[test]
fn parse_history_rejects_garbage_and_over_cap() {
    for bad in [&b""[..], b"nope", b"{}", b"[{\"revision\":\"1\"}]"] {
        assert_eq!(
            parse_history(bad).unwrap_err(),
            R::InvalidOutput,
            "{:?}",
            String::from_utf8_lossy(bad)
        );
    }
    let row = r#"{"revision":1,"updated":"u","status":"s","chart":"c","app_version":"a","description":"d"}"#;
    let at_cap = format!("[{}]", vec![row; MAX_HISTORY].join(","));
    assert_eq!(
        parse_history(at_cap.as_bytes()).expect("at cap").len(),
        MAX_HISTORY
    );
    let over = format!("[{}]", vec![row; MAX_HISTORY + 1].join(","));
    assert_eq!(parse_history(over.as_bytes()).unwrap_err(), R::TooLarge);
}

// ---- classify_failure / hint -------------------------------------------------

#[test]
fn classify_failure_probes() {
    for (stderr, want) in [
        ("Error: Unauthorized", R::Forbidden),
        ("Error: pods is FORBIDDEN: User cannot list", R::Forbidden),
        (
            "Error: Kubernetes cluster unreachable: dial tcp 10.0.0.1:443: i/o timeout",
            R::ClusterUnreachable,
        ),
        (
            "Error: dial tcp 127.0.0.1:6443: connect: connection refused",
            R::ClusterUnreachable,
        ),
        (
            "Error: dial tcp: lookup api.example: no such host",
            R::ClusterUnreachable,
        ),
        ("Error: release: not found", R::ReleaseNotFound),
        ("Error: something unforeseen", R::Failed),
        ("", R::Failed),
    ] {
        assert_eq!(classify_failure(false, stderr.as_bytes()), want, "{stderr:?}");
    }
}

#[test]
fn classify_failure_never_looks_past_the_drain_cap_and_handles_binary() {
    let mut late = vec![b'e'; MAX_STDERR_DRAIN_BYTES + 10];
    late.extend_from_slice(b"unauthorized");
    assert_eq!(
        classify_failure(false, &late),
        R::Failed,
        "probe beyond the cap must not count"
    );
    let binary: Vec<u8> = (0..=255u8).collect();
    assert_eq!(classify_failure(false, &binary), R::Failed);
}

#[test]
fn every_reason_has_a_static_single_line_hint() {
    for r in ALL_REASONS {
        let h = hint(r);
        assert!(!h.trim().is_empty(), "{r:?} has no hint");
        assert!(!h.contains('\n'), "{r:?} hint must be a single line");
        assert!(h.len() <= 200, "{r:?} hint too long");
    }
    let mut hints: Vec<&str> = ALL_REASONS.iter().map(|r| hint(*r)).collect();
    hints.sort_unstable();
    hints.dedup();
    assert!(
        hints.len() >= 8,
        "hints must be actionable per reason, not one generic text"
    );
}

#[test]
fn reason_wire_tokens_are_camel_case_strings() {
    for (r, want) in [
        (R::NotInstalled, "notInstalled"),
        (R::UnsupportedVersion, "unsupportedVersion"),
        (R::ClusterUnreachable, "clusterUnreachable"),
        (R::Forbidden, "forbidden"),
        (R::ReleaseNotFound, "releaseNotFound"),
        (R::Timeout, "timeout"),
        (R::TooLarge, "tooLarge"),
        (R::InvalidOutput, "invalidOutput"),
        (R::Cancelled, "cancelled"),
        (R::Failed, "failed"),
    ] {
        assert_eq!(serde_json::to_value(r).expect("ser"), json!(want));
    }
}

#[test]
fn row_wire_shapes_are_camel_case() {
    let rows = parse_list(LIST_ONE.as_bytes()).expect("valid");
    let v = serde_json::to_value(&rows[0]).expect("ser");
    for key in [
        "name",
        "namespace",
        "revision",
        "status",
        "chart",
        "appVersion",
        "updated",
    ] {
        assert!(v.get(key).is_some(), "missing {key} in {v}");
    }
    assert!(v.get("app_version").is_none());
}
