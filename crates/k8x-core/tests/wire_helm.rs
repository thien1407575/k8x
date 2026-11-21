//! CS-33 33-2b wire-contract tests — `helm_*` boundary validation + DTO
//! shapes (openspec/changes/cs-33-helm-topology/design.md §1.4). Lives in
//! `k8x-core` because `k8x-app` has no test targets (tauri#14580); mirrors
//! `wire_topology.rs`. Helm types are reached through `k8x_app_lib::helm`
//! re-exports (`k8x-helm` is not a dev-dependency of this crate).

use k8x_app_lib::helm::{
    HELM_BUSY_HINT, HelmAction, HelmExecuteResult, HelmHistoryResult, HelmManifestResult, HelmMutationAction,
    HelmMutationRequest, HelmPlanView, HelmPrepareResult, HelmReleasesResult, HelmRisk,
    HelmUnavailableReason, HelmValuesResult, ImpactSummary, MaskedManifest, ReleaseRef, ReleaseSummary,
    ValuesDetail, validate_cluster_id, validate_execute_args, validate_list_args, validate_prepare_args,
    validate_release_args,
};
use k8x_app_lib::ipc_error::IpcError;
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

fn invalid_message(r: Result<(), IpcError>) -> String {
    match r {
        Err(IpcError::Invalid { message }) => message,
        other => panic!("expected IpcError::Invalid, got {other:?}"),
    }
}

fn rel(namespace: &str, name: &str) -> ReleaseRef {
    ReleaseRef {
        namespace: namespace.to_owned(),
        name: name.to_owned(),
    }
}

#[test]
fn types_are_specta_types() {
    assert_specta_type::<HelmReleasesResult>();
    assert_specta_type::<HelmHistoryResult>();
    assert_specta_type::<HelmValuesResult>();
    assert_specta_type::<HelmManifestResult>();
    assert_specta_type::<HelmMutationRequest>();
    assert_specta_type::<HelmPrepareResult>();
    assert_specta_type::<HelmExecuteResult>();
    assert_specta_type::<HelmPlanView>();
    assert_specta_type::<HelmRisk>();
}

// --- clusterId ---------------------------------------------------------------

#[test]
fn cluster_id_bounds() {
    assert!(validate_cluster_id("kind-k8x-test").is_ok());
    assert!(validate_cluster_id("arn:aws:eks:us-east-1:1:cluster/x").is_ok());
    assert!(validate_cluster_id(&"c".repeat(253)).is_ok());
    for id in ["", "   "] {
        assert!(invalid_message(validate_cluster_id(id)).contains("clusterId"));
    }
    assert!(invalid_message(validate_cluster_id(&"c".repeat(254))).contains("clusterId"));
}

#[test]
fn cluster_id_is_checked_first() {
    let m = invalid_message(validate_list_args("", Some("BAD NS")));
    assert!(m.contains("clusterId"), "{m}");
    let m = invalid_message(validate_release_args(" ", &rel("BAD", "-x"), Some(0)));
    assert!(m.contains("clusterId"), "{m}");
    let m = invalid_message(validate_execute_args("", "", None));
    assert!(m.contains("clusterId"), "{m}");
}

// --- reads ---------------------------------------------------------------------

#[test]
fn list_namespace_is_optional_and_validated_without_echo() {
    assert!(validate_list_args("c", None).is_ok());
    assert!(validate_list_args("c", Some("shop")).is_ok());
    let m = invalid_message(validate_list_args("c", Some("Bad_NS_secret")));
    assert!(m.contains("namespace"), "{m}");
    assert!(!m.contains("Bad_NS_secret"), "value echoed: {m}");
}

#[test]
fn release_args_validate_name_namespace_revision_without_echo() {
    assert!(validate_release_args("c", &rel("shop", "web"), None).is_ok());
    assert!(validate_release_args("c", &rel("shop", "web"), Some(1)).is_ok());
    assert!(validate_release_args("c", &rel("shop", "web"), Some(u32::MAX)).is_ok());

    let m = invalid_message(validate_release_args("c", &rel("shop", "web"), Some(0)));
    assert!(m.contains("revision"), "{m}");

    let m = invalid_message(validate_release_args("c", &rel("shop", "--set=evil"), None));
    assert!(m.contains("release"), "{m}");
    assert!(!m.contains("evil"), "value echoed: {m}");

    let m = invalid_message(validate_release_args("c", &rel("NS!x", "web"), None));
    assert!(m.contains("namespace"), "{m}");
    assert!(!m.contains("NS!x"), "value echoed: {m}");

    let m = invalid_message(validate_release_args("c", &rel("shop", &"a".repeat(54)), None));
    assert!(m.contains("release"), "{m}");
}

#[test]
fn release_ref_rejects_unknown_and_missing_fields() {
    let ok: ReleaseRef = serde_json::from_value(json!({"namespace": "shop", "name": "web"})).unwrap();
    assert_eq!(ok, rel("shop", "web"));
    assert!(serde_json::from_value::<ReleaseRef>(json!({"namespace": "shop"})).is_err());
    assert!(
        serde_json::from_value::<ReleaseRef>(json!({"namespace": "shop", "name": "web", "x": 1})).is_err()
    );
}

#[test]
fn values_detail_has_only_structure() {
    assert_eq!(
        serde_json::from_value::<ValuesDetail>(json!("structure")).unwrap(),
        ValuesDetail::Structure
    );
    for raw in ["raw", "redacted", "full", "Structure"] {
        assert!(
            serde_json::from_value::<ValuesDetail>(json!(raw)).is_err(),
            "{raw}"
        );
    }
}

// --- mutation prepare ----------------------------------------------------------

fn request(v: serde_json::Value) -> HelmMutationRequest {
    serde_json::from_value(v).expect("request decodes")
}

#[test]
fn mutation_request_shape() {
    let r = request(json!({
        "action": "rollback",
        "release": {"namespace": "shop", "name": "web"},
        "revision": 3
    }));
    assert_eq!(r.action, HelmMutationAction::Rollback);
    assert_eq!(r.revision, Some(3));
    let r = request(json!({"action": "uninstall", "release": {"namespace": "shop", "name": "web"}}));
    assert_eq!(r.action, HelmMutationAction::Uninstall);
    assert_eq!(r.revision, None);

    assert!(
        serde_json::from_value::<HelmMutationRequest>(json!({
            "action": "upgrade",
            "release": {"namespace": "shop", "name": "web"}
        }))
        .is_err()
    );
    assert!(
        serde_json::from_value::<HelmMutationRequest>(json!({
            "action": "uninstall",
            "release": {"namespace": "shop", "name": "web"},
            "force": true
        }))
        .is_err()
    );
    assert!(serde_json::from_value::<HelmMutationRequest>(json!({"action": "uninstall"})).is_err());
}

#[test]
fn rollback_needs_a_revision_of_at_least_one() {
    let base = |rev: serde_json::Value| {
        request(json!({
            "action": "rollback",
            "release": {"namespace": "shop", "name": "web"},
            "revision": rev
        }))
    };
    assert!(validate_prepare_args("c", &base(json!(1))).is_ok());
    for rev in [json!(0), json!(null)] {
        let m = invalid_message(validate_prepare_args("c", &base(rev.clone())));
        assert!(m.contains("revision"), "{rev}: {m}");
    }
}

#[test]
fn uninstall_takes_no_revision() {
    let ok = request(json!({"action": "uninstall", "release": {"namespace": "shop", "name": "web"}}));
    assert!(validate_prepare_args("c", &ok).is_ok());
    let bad = request(json!({
        "action": "uninstall",
        "release": {"namespace": "shop", "name": "web"},
        "revision": 2
    }));
    assert!(invalid_message(validate_prepare_args("c", &bad)).contains("revision"));
}

#[test]
fn prepare_validates_the_release_without_echo() {
    let bad = request(json!({"action": "uninstall", "release": {"namespace": "shop", "name": "-rf"}}));
    let m = invalid_message(validate_prepare_args("c", &bad));
    assert!(m.contains("release"), "{m}");
    assert!(!m.contains("-rf"), "value echoed: {m}");
}

// --- mutation execute ----------------------------------------------------------

#[test]
fn execute_args_bounds() {
    assert!(validate_execute_args("c", "h-1", None).is_ok());
    assert!(validate_execute_args("c", "h-1", Some("web")).is_ok());
    for id in ["", "  "] {
        assert!(invalid_message(validate_execute_args("c", id, None)).contains("confirmId"));
    }
    let long = "h".repeat(65);
    let m = invalid_message(validate_execute_args("c", &long, None));
    assert!(m.contains("confirmId"), "{m}");
    assert!(!m.contains(&long));
    let m = invalid_message(validate_execute_args("c", "h-1", Some(&"x".repeat(254))));
    assert!(m.contains("typedName"), "{m}");
}

// --- result shapes -------------------------------------------------------------

#[test]
fn read_results_are_state_tagged() {
    let row = ReleaseSummary {
        name: "web".into(),
        namespace: "shop".into(),
        revision: 2,
        status: "deployed".into(),
        chart: "web-1.0.0".into(),
        app_version: "1.0".into(),
        updated: "2026-11-21".into(),
    };
    let v = serde_json::to_value(HelmReleasesResult::Available { releases: vec![row] }).unwrap();
    assert_eq!(v["state"], "available");
    assert_eq!(v["releases"][0]["appVersion"], "1.0");

    let v = serde_json::to_value(HelmReleasesResult::unavailable(
        HelmUnavailableReason::NotInstalled,
    ))
    .unwrap();
    assert_eq!(v["state"], "unavailable");
    assert_eq!(v["reason"], "notInstalled");
    assert!(!v["hint"].as_str().unwrap().is_empty());

    let v = serde_json::to_value(HelmValuesResult::Available {
        detail: ValuesDetail::Structure,
        values: "{}".into(),
    })
    .unwrap();
    assert_eq!(
        v,
        json!({"state": "available", "detail": "structure", "values": "{}"})
    );

    let v = serde_json::to_value(HelmManifestResult::Available {
        manifest: MaskedManifest {
            text: "a: b\n".into(),
            docs: 1,
            masked_docs: 0,
            unparsed_docs: 0,
        },
    })
    .unwrap();
    assert_eq!(v["state"], "available");
    assert_eq!(v["manifest"]["maskedDocs"], 0);

    let v = serde_json::to_value(HelmHistoryResult::unavailable(HelmUnavailableReason::Forbidden)).unwrap();
    assert_eq!(v["reason"], "forbidden");
}

#[test]
fn values_result_debug_never_prints_values() {
    let r = HelmValuesResult::Available {
        detail: ValuesDetail::Structure,
        values: "{\"password\": \"<masked>\"}".into(),
    };
    let dbg = format!("{r:?}");
    assert!(!dbg.contains("password"), "{dbg}");
}

#[test]
fn plan_view_shape() {
    let plan = HelmPlanView {
        confirm_id: "h-1".into(),
        action: HelmAction::Uninstall,
        release: rel("shop", "web"),
        context: "kind-k8x-test".into(),
        risk: HelmRisk::Destructive,
        to_revision: None,
        to_chart: None,
        to_status: None,
        typed_name_required: true,
        summary: ImpactSummary::default(),
    };
    let v = serde_json::to_value(HelmPrepareResult::Ready { plan }).unwrap();
    assert_eq!(v["state"], "ready");
    assert_eq!(v["plan"]["confirmId"], "h-1");
    assert_eq!(v["plan"]["action"], "uninstall");
    assert_eq!(v["plan"]["risk"], "destructive");
    assert_eq!(v["plan"]["typedNameRequired"], true);
    assert_eq!(v["plan"]["toRevision"], serde_json::Value::Null);
    assert_eq!(v["plan"]["summary"]["uninspected"], 0);
}

#[test]
fn execute_results_shape() {
    assert_eq!(
        serde_json::to_value(HelmExecuteResult::Succeeded).unwrap(),
        json!({"state": "succeeded"})
    );
    let v = serde_json::to_value(HelmExecuteResult::Busy {
        hint: HELM_BUSY_HINT.into(),
    })
    .unwrap();
    assert_eq!(v["state"], "busy");
    let v = serde_json::to_value(HelmExecuteResult::Failed {
        reason: HelmUnavailableReason::Timeout,
        hint: "h".into(),
    })
    .unwrap();
    assert_eq!(v, json!({"state": "failed", "reason": "timeout", "hint": "h"}));
}
