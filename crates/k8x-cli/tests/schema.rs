//! CS-13 slice 13-2c acceptance tests — `k8x schema <resource>` argument
//! parsing and output (openspec/changes/cs-13-monaco-schema/tasks.md 13-2c).
//! Planner-owned — READ-ONLY for implementers.
//!
//! `k8x-cli` is a binary-only crate, so the command module is compiled into
//! this test via `#[path]` (no new dependency). The two seams are the pure,
//! frozen functions `parse_schema_args` and `render_schema`; the network leg
//! (`fetch_kind_schema`) is covered by `k8x-kube/tests/openapi_fetch.rs`.

#[path = "../src/commands.rs"]
#[allow(dead_code, unused_imports)]
mod commands;

use commands::{SchemaArgs, SchemaOutput, parse_schema_args, render_schema};
use k8x_kube::openapi::{KindSchema, SchemaReason, SchemaStatus};

const MARKER: &str = "HOSTILE-MARKER-91c2";

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| (*x).to_owned()).collect()
}

fn schema(status: SchemaStatus, reason: Option<SchemaReason>, json: Option<&str>) -> KindSchema {
    KindSchema {
        status,
        reason,
        schema_json: json.map(str::to_owned),
        crd: false,
        group: "apps".to_owned(),
        version: "v1".to_owned(),
        kind: "Deployment".to_owned(),
    }
}

#[test]
fn args_parse_resource_and_flags() {
    assert_eq!(
        parse_schema_args(&s(&["deployments"])),
        Ok(SchemaArgs {
            resource: "deployments".to_owned(),
            context: None,
            namespace: None,
        })
    );
    assert_eq!(
        parse_schema_args(&s(&[
            "deployments.apps",
            "--context",
            "prod",
            "--namespace",
            "shop"
        ])),
        Ok(SchemaArgs {
            resource: "deployments.apps".to_owned(),
            context: Some("prod".to_owned()),
            namespace: Some("shop".to_owned()),
        })
    );
    // Flags may precede the resource; `-n` is the short form of --namespace.
    let a = parse_schema_args(&s(&["--context", "c1", "-n", "ns1", "po"])).expect("valid");
    assert_eq!(a.resource, "po");
    assert_eq!(a.context.as_deref(), Some("c1"));
    assert_eq!(a.namespace.as_deref(), Some("ns1"));
}

#[test]
fn args_reject_bad_input_with_a_usage_line() {
    for bad in [
        s(&[]),                           // missing resource
        s(&["a", "b"]),                   // extra positional
        s(&["deployments", "--bogus"]),   // unknown flag
        s(&["deployments", "--context"]), // missing value
        s(&["deployments", "-n"]),        // missing value
        s(&["../secrets"]),               // path-like resource
        s(&["apps/v1/deployments"]),      // slashes are not a resource name
        s(&["deploy ments"]),             // whitespace
    ] {
        let err = parse_schema_args(&bad).expect_err(&format!("{bad:?} must be rejected"));
        assert!(
            err.contains("k8x schema"),
            "usage text missing for {bad:?}: {err}"
        );
        assert!(!err.contains("cs-13 stub"), "{err}");
        assert!(!err.contains('\n'), "usage error is one line: {err}");
    }
}

#[test]
fn available_schema_prints_only_the_json() {
    let json = r##"{"$ref":"#/definitions/X","definitions":{"X":{"type":"object"}}}"##;
    let out = render_schema(&schema(SchemaStatus::Available, None, Some(json)));
    assert_eq!(out.exit, 0, "{out:?}");
    assert_eq!(out.stdout.trim_end(), json, "{out:?}");
    assert!(out.stderr.is_empty(), "{out:?}");
}

#[test]
fn unavailable_and_too_large_exit_1_with_one_static_token() {
    let cases = [
        (
            SchemaStatus::Unavailable,
            Some(SchemaReason::NoOpenapi),
            "noOpenapi",
        ),
        (
            SchemaStatus::Unavailable,
            Some(SchemaReason::KindNotFound),
            "kindNotFound",
        ),
        (
            SchemaStatus::Unavailable,
            Some(SchemaReason::Forbidden),
            "forbidden",
        ),
        (SchemaStatus::Unavailable, Some(SchemaReason::Timeout), "timeout"),
        (SchemaStatus::Unavailable, Some(SchemaReason::Invalid), "invalid"),
        (SchemaStatus::TooLarge, None, "tooLarge"),
    ];
    for (status, reason, token) in cases {
        let out: SchemaOutput = render_schema(&schema(status, reason, None));
        assert_eq!(out.exit, 1, "{token}: {out:?}");
        assert!(out.stdout.is_empty(), "{token}: {out:?}");
        assert!(out.stderr.contains(token), "{token}: {out:?}");
        assert_eq!(
            out.stderr.trim_end().lines().count(),
            1,
            "{token}: one line: {out:?}"
        );
        assert!(!out.stderr.contains("cs-13 stub"), "{out:?}");
    }
}

#[test]
fn output_never_echoes_cluster_supplied_names() {
    let mut hostile = schema(SchemaStatus::Unavailable, Some(SchemaReason::KindNotFound), None);
    hostile.kind = format!("{MARKER}\u{1b}[31m");
    hostile.group = MARKER.to_owned();
    let out = render_schema(&hostile);
    assert_eq!(out.exit, 1, "{out:?}");
    assert!(!out.stderr.contains(MARKER), "{out:?}");
    assert!(!out.stderr.contains('\u{1b}'), "{out:?}");
    assert!(!out.stdout.contains(MARKER), "{out:?}");
}
