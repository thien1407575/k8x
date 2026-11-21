//! CS-33 33-2a wire-contract tests — `manifest_docs_dry_run` /
//! `manifest_docs_apply` boundary + DTO shapes (openspec/changes/
//! cs-33-helm-topology/design.md §3). Lives in `k8x-core` because `k8x-app`
//! has no test targets (tauri#14580); mirrors `wire_prometheus.rs`.

use k8x_kube::multidoc::{
    BatchApply, BatchDryRun, DocApplyItem, DocApplyOutcome, DocDryRun, DocDryRunItem, DocFailReason,
    DocInvalidReason, MAX_BATCH_TEXT_BYTES, MultiDocApplyRequest, MultiDocDryRunRequest,
};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

fn dry(value: serde_json::Value) -> Result<MultiDocDryRunRequest, serde_json::Error> {
    serde_json::from_value(value)
}

fn ok_dry() -> MultiDocDryRunRequest {
    dry(json!({
        "clusterId": "kind-k8x-test",
        "text": "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n",
        "defaultNamespace": "shop",
        "force": false
    }))
    .expect("request json")
}

fn message(err: k8x_core::K8xError) -> String {
    match err {
        k8x_core::K8xError::IpcValidation(m) => m,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

#[test]
fn types_are_specta_types() {
    assert_specta_type::<MultiDocDryRunRequest>();
    assert_specta_type::<MultiDocApplyRequest>();
    assert_specta_type::<BatchDryRun>();
    assert_specta_type::<BatchApply>();
    assert_specta_type::<DocDryRun>();
    assert_specta_type::<DocApplyOutcome>();
}

#[test]
fn accepts_a_valid_dry_run_request() {
    assert!(ok_dry().validate().is_ok());
}

#[test]
fn dry_run_request_rejects_unknown_and_missing_fields() {
    assert!(
        dry(json!({ "clusterId": "c", "text": "a", "defaultNamespace": "x", "force": false, "extra": 1 }))
            .is_err()
    );
    assert!(dry(json!({ "clusterId": "c", "text": "a", "defaultNamespace": "x" })).is_err());
    assert!(
        dry(json!({ "cluster_id": "c", "text": "a", "default_namespace": "x", "force": false })).is_err()
    );
}

#[test]
fn cluster_id_is_checked_first_and_named() {
    for id in ["", "   "] {
        let mut r = ok_dry();
        r.cluster_id = id.to_owned();
        r.default_namespace = "BAD NS".to_owned();
        let m = message(r.validate().expect_err("blank cluster id"));
        assert!(m.contains("clusterId"), "{id:?}: {m}");
    }
    let mut r = ok_dry();
    r.cluster_id = "c".repeat(254);
    assert!(message(r.validate().expect_err("too long")).contains("clusterId"));
}

#[test]
fn text_over_the_cap_is_rejected_naming_text_and_the_namespace_after_it() {
    let mut r = ok_dry();
    r.text = "x".repeat(MAX_BATCH_TEXT_BYTES + 1);
    assert!(message(r.validate().expect_err("oversize")).contains("text"));
    let mut r = ok_dry();
    r.text = "x".repeat(MAX_BATCH_TEXT_BYTES);
    assert!(r.validate().is_ok(), "exactly the cap is fine");
    let mut r = ok_dry();
    r.default_namespace = "Not_A_Namespace".to_owned();
    assert!(r.validate().is_err());
}

#[test]
fn debug_of_the_request_never_prints_the_text() {
    let mut r = ok_dry();
    r.text = "TOPSECRET-MARKER-9c1".to_owned();
    assert!(!format!("{r:?}").contains("TOPSECRET"));
}

#[test]
fn apply_request_validates_cluster_and_confirm_id() {
    let ok: MultiDocApplyRequest =
        serde_json::from_value(json!({ "clusterId": "c1", "confirmId": "b-1" })).expect("json");
    assert!(ok.validate().is_ok());
    for bad in ["", "   ", &"b".repeat(65)] {
        let r = MultiDocApplyRequest {
            cluster_id: "c1".to_owned(),
            confirm_id: bad.to_owned(),
        };
        assert!(
            message(r.validate().expect_err("bad id")).contains("confirmId"),
            "{bad:?}"
        );
    }
    assert!(
        serde_json::from_value::<MultiDocApplyRequest>(
            json!({ "clusterId": "c", "confirmId": "b-1", "x": 1 })
        )
        .is_err()
    );
}

#[test]
fn dry_run_result_wire_shape_is_camel_case_with_a_null_confirm_id() {
    let out = BatchDryRun {
        documents: vec![DocDryRunItem {
            index: 1,
            start_line: 1,
            kind: Some("ConfigMap".to_owned()),
            name: Some("a".to_owned()),
            namespace: None,
            outcome: DocDryRun::Conflict { conflicts: 2 },
        }],
        can_apply: false,
        confirm_id: None,
        force: false,
    };
    assert_eq!(
        serde_json::to_value(&out).expect("ser"),
        json!({
            "documents": [{
                "index": 1, "startLine": 1, "kind": "ConfigMap", "name": "a", "namespace": null,
                "outcome": { "state": "conflict", "conflicts": 2 }
            }],
            "canApply": false,
            "confirmId": null,
            "force": false
        })
    );
}

#[test]
fn apply_result_wire_shape_and_failure_tokens() {
    let out = BatchApply {
        documents: vec![
            DocApplyItem {
                index: 1,
                kind: Some("ConfigMap".to_owned()),
                name: Some("a".to_owned()),
                namespace: Some("shop".to_owned()),
                outcome: DocApplyOutcome::Applied,
            },
            DocApplyItem {
                index: 2,
                kind: None,
                name: None,
                namespace: None,
                outcome: DocApplyOutcome::Failed {
                    reason: DocFailReason::TooLarge,
                },
            },
        ],
        applied: 1,
        failed: 1,
    };
    let v = serde_json::to_value(&out).expect("ser");
    assert_eq!(v["applied"], json!(1));
    assert_eq!(v["documents"][0]["outcome"], json!({ "state": "applied" }));
    assert_eq!(
        v["documents"][1]["outcome"],
        json!({ "state": "failed", "reason": "tooLarge" })
    );
    for (reason, token) in [
        (DocFailReason::Unresolved, "unresolved"),
        (DocFailReason::Forbidden, "forbidden"),
        (DocFailReason::NotFound, "notFound"),
        (DocFailReason::Timeout, "timeout"),
        (DocFailReason::Server, "server"),
        (DocFailReason::Unknown, "unknown"),
    ] {
        assert_eq!(serde_json::to_value(reason).expect("ser"), json!(token));
    }
    assert_eq!(
        serde_json::to_value(DocApplyOutcome::Invalid {
            reason: DocInvalidReason::Parse
        })
        .expect("ser"),
        json!({ "state": "invalid", "reason": "parse" })
    );
}
