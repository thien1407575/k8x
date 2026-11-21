//! CS-33 33-2b wire-contract tests — `helm_*` boundary validation + DTO
//! shapes (openspec/changes/cs-33-helm-topology/design.md §1.4). Lives in
//! `k8x-core` because `k8x-app` has no test targets (tauri#14580); mirrors
//! `wire_topology.rs`. Helm types are reached through `k8x_app_lib::helm`
//! re-exports (`k8x-helm` is not a dev-dependency of this crate).

use k8x_app_lib::helm::{
    HELM_BUSY_HINT, HelmAction, HelmExecuteResult, HelmHistoryResult, HelmManifestResult, HelmMutationAction,
    HelmMutationRequest, HelmPlanView, HelmPrepareResult, HelmReleasesResult, HelmRisk,
    HelmUnavailableReason, HelmValuesResult, ImpactSummary, MaskedManifest, ReleaseRef, ReleaseSummary,
    ValuesDetail, kubeconfig_is_absolute, masked_manifest, masked_values, validate_cluster_id,
    validate_execute_args, validate_list_args, validate_prepare_args, validate_release_args,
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

// --- G2-33-2b fix round (LOW-1, LOW-2, NIT-3, MED-1 wire token) -------------

fn values_reason(r: &HelmValuesResult) -> Option<HelmUnavailableReason> {
    match r {
        HelmValuesResult::Available { .. } => None,
        HelmValuesResult::Unavailable { reason, .. } => Some(*reason),
    }
}

fn manifest_reason(r: &HelmManifestResult) -> Option<HelmUnavailableReason> {
    match r {
        HelmManifestResult::Available { .. } => None,
        HelmManifestResult::Unavailable { reason, .. } => Some(*reason),
    }
}

#[test]
fn masked_values_are_compact_and_masked() {
    let out = masked_values(
        br#"{"image":{"tag":"v1","pullSecret":"hunter2"},"replicas":3,"on":true}"#,
        ValuesDetail::Structure,
    );
    let HelmValuesResult::Available { values, detail } = out else {
        panic!("expected available");
    };
    assert_eq!(detail, ValuesDetail::Structure);
    assert!(!values.contains('\n'), "compact JSON (the UI pretty-prints)");
    assert!(!values.contains("hunter2") && !values.contains("v1"));
    let v: serde_json::Value = serde_json::from_str(&values).expect("valid JSON");
    assert_eq!(v["on"], json!(true));
}

#[test]
fn masked_values_that_grow_past_the_output_cap_are_too_large() {
    // `1,` (2 bytes) masks to `"<masked>",` (11 bytes): ~1.6 MiB in, > 8 MiB out.
    let n = 800_000;
    let mut input = String::with_capacity(n * 2 + 2);
    input.push('[');
    for i in 0..n {
        if i > 0 {
            input.push(',');
        }
        input.push('1');
    }
    input.push(']');
    let out = masked_values(input.as_bytes(), ValuesDetail::Structure);
    assert_eq!(values_reason(&out), Some(HelmUnavailableReason::TooLarge));
}

#[test]
fn masked_values_reject_non_json() {
    let out = masked_values(b"not json", ValuesDetail::Structure);
    assert_eq!(values_reason(&out), Some(HelmUnavailableReason::InvalidOutput));
}

#[test]
fn manifest_split_failures_are_invalid_output_unless_over_a_cap() {
    let bad = b"apiVersion: v1\nkind: ConfigMap\n--- trailing\nkind: Secret\n";
    assert_eq!(
        manifest_reason(&masked_manifest(bad)),
        Some(HelmUnavailableReason::InvalidOutput),
        "content after a separator is not a size problem"
    );
    let many: String = (0..600)
        .map(|i| format!("kind: ConfigMap\nmetadata:\n  name: c{i}\n---\n"))
        .collect();
    assert_eq!(
        manifest_reason(&masked_manifest(many.as_bytes())),
        Some(HelmUnavailableReason::TooLarge),
        "over the document cap"
    );
    assert_eq!(manifest_reason(&masked_manifest(b"kind: ConfigMap\n")), None);
}

#[test]
fn kubeconfig_must_be_absolute_in_the_child_env() {
    use std::ffi::OsString;
    fn env(v: &str) -> Vec<(OsString, OsString)> {
        vec![
            (OsString::from("PATH"), OsString::from("")),
            (OsString::from("KUBECONFIG"), OsString::from(v)),
        ]
    }
    let sep = if cfg!(windows) { ";" } else { ":" };
    let abs = if cfg!(windows) {
        r"C:\k\config"
    } else {
        "/k/config"
    };
    let abs2 = if cfg!(windows) { r"D:\other" } else { "/other" };
    assert!(kubeconfig_is_absolute(&[]), "absent KUBECONFIG is fine");
    assert!(kubeconfig_is_absolute(&env("")), "empty value is fine");
    assert!(kubeconfig_is_absolute(&env(abs)));
    assert!(kubeconfig_is_absolute(&env(&format!("{abs}{sep}{abs2}"))));
    assert!(
        kubeconfig_is_absolute(&env(&format!("{abs}{sep}{sep}{abs2}"))),
        "empty entries skipped"
    );
    assert!(!kubeconfig_is_absolute(&env("config")), "relative is refused");
    assert!(
        !kubeconfig_is_absolute(&env(&format!("{abs}{sep}./rel"))),
        "any relative entry refuses"
    );
    assert!(
        !kubeconfig_is_absolute(&[(OsString::from("kubeconfig"), OsString::from("rel"))]),
        "key match is case-insensitive"
    );
}

#[test]
fn busy_reason_wire_token() {
    assert_eq!(
        serde_json::to_value(HelmUnavailableReason::Busy).expect("ser"),
        json!("busy")
    );
}
