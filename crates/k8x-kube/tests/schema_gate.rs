//! CS-13 slice 13-3 — the pure Secrets/GVR boundary decision (`schema_gate`)
//! and the GVR -> kind lookup (`kind_for_gvr`) of the `resource_schema` IPC
//! (openspec/changes/cs-13-monaco-schema/design.md §4, Opus ruling 6:
//! `k8x-app` has no test targets, so the decision lives in `k8x-kube` with
//! its own tests). Implementer-owned test file (tasks.md 13-3 Allowed).
//!
//! Contract: validation uses the exact `ResourceRef::validate` rules (field
//! named, no control-character echo); core `v1/secrets` is refused with a
//! static `Unavailable{KindNotFound}` wire and NO schema; a non-core group
//! named `secrets` is an ordinary CR GVR.

use k8x_core::K8xError;
use k8x_kube::discovery::{ApiResourceInfo, ClusterDiscovery};
use k8x_kube::openapi::{SchemaGate, SchemaReason, SchemaStatus, kind_for_gvr, schema_gate};

fn resource(group: &str, version: &str, resource: &str, kind: &str) -> ApiResourceInfo {
    ApiResourceInfo {
        group: group.to_owned(),
        version: version.to_owned(),
        resource: resource.to_owned(),
        kind: kind.to_owned(),
        singular: kind.to_lowercase(),
        namespaced: true,
        verbs: vec!["get".to_owned(), "list".to_owned()],
        short_names: Vec::new(),
        categories: Vec::new(),
        preferred: true,
    }
}

fn discovery() -> ClusterDiscovery {
    ClusterDiscovery {
        resources: vec![
            resource("", "v1", "configmaps", "ConfigMap"),
            resource("", "v1", "secrets", "Secret"),
            resource("apps", "v1", "deployments", "Deployment"),
            resource("apps", "v1beta1", "deployments", "Deployment"),
            resource("example.io", "v1", "widgets", "Widget"),
            resource("example.io", "v1", "secrets", "Vault"),
        ],
        stale_group_versions: Vec::new(),
        skipped: 0,
        truncated: false,
        fetched_at: "2026-01-01T00:00:00Z".to_owned(),
    }
}

fn validation_message(err: K8xError) -> String {
    match err {
        K8xError::IpcValidation(msg) => msg,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

#[test]
fn valid_gvrs_are_fetch() {
    for (g, v, r) in [
        ("", "v1", "configmaps"),
        ("apps", "v1", "deployments"),
        ("example.io", "v1", "widgets"),
    ] {
        assert!(
            matches!(schema_gate(g, v, r), Ok(SchemaGate::Fetch)),
            "{g}/{v}/{r}"
        );
    }
}

#[test]
fn core_secrets_are_refused_with_a_static_wire_and_no_schema() {
    let Ok(SchemaGate::Refuse(wire)) = schema_gate("", "v1", "secrets") else {
        panic!("core secrets must be refused");
    };
    assert_eq!(wire.status, SchemaStatus::Unavailable);
    assert_eq!(wire.reason, Some(SchemaReason::KindNotFound));
    assert_eq!(wire.schema_json, None);
    assert!(!wire.crd);
    assert_eq!(wire.group, "");
    assert_eq!(wire.version, "v1");
    // No kind is resolved for a refusal: no discovery run happens at all.
    assert_eq!(wire.kind, "");
}

#[test]
fn a_non_core_group_named_secrets_is_an_ordinary_cr_gvr() {
    assert!(matches!(
        schema_gate("example.io", "v1", "secrets"),
        Ok(SchemaGate::Fetch)
    ));
}

#[test]
fn invalid_group_names_the_group_field() {
    for bad in ["UPPER", "..", "a b", "-x", "x-", "a/b", &"a".repeat(254)] {
        let msg = validation_message(schema_gate(bad, "v1", "pods").expect_err("must reject"));
        assert!(msg.contains("group"), "{bad:?}: {msg}");
    }
    // The empty group IS the core group and stays valid.
    assert!(matches!(schema_gate("", "v1", "pods"), Ok(SchemaGate::Fetch)));
}

#[test]
fn invalid_version_names_the_version_field() {
    for bad in ["", "V1", "v1/x", "a b", "-v1"] {
        let msg = validation_message(schema_gate("apps", bad, "deployments").expect_err("must reject"));
        assert!(msg.contains("version"), "{bad:?}: {msg}");
    }
}

#[test]
fn invalid_resource_names_the_resource_field() {
    for bad in ["", "Pods", "a/b", "deploy ments", "../secrets", "a\\b"] {
        let msg = validation_message(schema_gate("apps", "v1", bad).expect_err("must reject"));
        assert!(msg.contains("resource"), "{bad:?}: {msg}");
    }
}

#[test]
fn validation_errors_never_echo_control_characters() {
    let msg = validation_message(schema_gate("evil\u{1b}[31m", "v1", "pods").expect_err("must reject"));
    assert!(!msg.contains('\u{1b}'), "{msg:?}");
    assert!(!msg.contains('\n'), "{msg:?}");
}

#[test]
fn kind_for_gvr_matches_the_exact_triple_only() {
    let disc = discovery();
    assert_eq!(kind_for_gvr(&disc, "", "v1", "configmaps"), Some("ConfigMap"));
    assert_eq!(
        kind_for_gvr(&disc, "apps", "v1", "deployments"),
        Some("Deployment")
    );
    assert_eq!(kind_for_gvr(&disc, "example.io", "v1", "widgets"), Some("Widget"));
    // Same resource name in another group/version is a different kind.
    assert_eq!(kind_for_gvr(&disc, "example.io", "v1", "secrets"), Some("Vault"));
    assert_eq!(
        kind_for_gvr(&disc, "apps", "v1beta1", "deployments"),
        Some("Deployment")
    );
    // Wrong group, version or resource never matches.
    assert_eq!(kind_for_gvr(&disc, "apps", "v2", "deployments"), None);
    assert_eq!(kind_for_gvr(&disc, "", "v1", "deployments"), None);
    assert_eq!(kind_for_gvr(&disc, "apps", "v1", "deployment"), None);
    assert_eq!(kind_for_gvr(&disc, "apps", "v1", "frobnicates"), None);
}
