//! cs-p1-hardening B4 (cs-09b security review I4) — a decimal integer that
//! does not fit i64/u64 must be REJECTED with the static "number out of
//! range" message instead of silently becoming a lossy finite f64. Planner-owned
//! — READ-ONLY for implementers (design D-B4).
//!
//! Integers that DO fit (i64::MIN ..= u64::MAX) are preserved exactly, and
//! ordinary floats / small exponent floats still parse (positive controls, so
//! the rejection tests cannot pass vacuously).

use k8x_core::K8xError;
use k8x_kube::manifest::parse_manifest_text;
use serde_json::Value;

fn doc(value: &str) -> String {
    format!(
        "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: app-config\ndata: {{}}\nspec:\n  n: {value}\n"
    )
}

fn nested(value: &str) -> String {
    format!(
        "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: app-config\ndata: {{}}\nspec:\n  list:\n    - a: 1\n    - deep:\n        n: {value}\n"
    )
}

fn invalid_msg(err: K8xError) -> String {
    match err {
        K8xError::IpcValidation(msg) => msg,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

#[test]
fn integers_beyond_i64_u64_are_rejected_with_a_static_message() {
    for bad in [
        "100000000000000000000",
        "18446744073709551616",
        "-9223372036854775809",
        "123456789012345678901234567890",
    ] {
        for text in [doc(bad), nested(bad)] {
            let msg = invalid_msg(parse_manifest_text(&text).expect_err(bad));
            assert!(
                msg.contains("number out of range"),
                "static message for {bad}: {msg}"
            );
            assert!(!msg.contains(bad), "input must not be echoed for {bad}: {msg}");
            assert!(!msg.contains("null"), "{msg}");
        }
    }
}

type FitCase = (&'static str, fn(&Value) -> bool);

#[test]
fn integers_that_fit_are_preserved_exactly() {
    let cases: [FitCase; 4] = [
        ("18446744073709551615", |v| v.as_u64() == Some(u64::MAX)),
        ("9223372036854775807", |v| v.as_i64() == Some(i64::MAX)),
        ("-9223372036854775808", |v| v.as_i64() == Some(i64::MIN)),
        ("0", |v| v.as_i64() == Some(0)),
    ];
    for (text, check) in cases {
        let value = parse_manifest_text(&doc(text)).expect(text);
        assert!(check(&value["spec"]["n"]), "{text}: {value}");
    }
}

#[test]
fn ordinary_floats_still_parse() {
    for ok in ["1.5", "-0.25", "1e3", "2.5e10"] {
        let value = parse_manifest_text(&doc(ok)).expect(ok);
        assert!(value["spec"]["n"].is_number(), "{ok}: {value}");
    }
}
