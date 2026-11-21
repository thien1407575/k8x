//! CS-33 slice 33-2b acceptance tests — `HelmSession` tickets + `HelmSlots`
//! (design §1.3; design-review A3, A4, A8). Planner-owned — READ-ONLY for
//! implementers. Pure: no process, no cluster — the session only plans,
//! gates and hands back the validated command for the glue to run.

use std::sync::Arc;
use std::time::Duration;

use k8x_core::K8xError;
use k8x_core::risk::Risk;
use k8x_helm::{
    HelmAction, HelmCommand, HelmGateError, HelmLimits, HelmOp, HelmOwner, HelmSession, HelmSlots,
    MAX_CONCURRENT, ReleaseRef, RevisionRow, TICKET_TTL, TICKETS_CAP, TICKETS_PER_WINDOW_CAP,
};

const CTX: &str = "prod-eks";

fn owner(window: &str) -> HelmOwner {
    HelmOwner {
        window_label: window.to_owned(),
        cluster_id: CTX.to_owned(),
    }
}

fn rel(name: &str) -> ReleaseRef {
    ReleaseRef {
        namespace: "shop".to_owned(),
        name: name.to_owned(),
    }
}

fn row(revision: u32, status: &str, chart: &str) -> RevisionRow {
    RevisionRow {
        revision,
        status: status.to_owned(),
        chart: chart.to_owned(),
        app_version: "1.0".to_owned(),
        updated: "2024-01-01".to_owned(),
        description: "d".to_owned(),
    }
}

fn history() -> Vec<RevisionRow> {
    vec![
        row(1, "superseded", "web-1.0.0"),
        row(2, "superseded", "web-1.1.0"),
        row(3, "deployed", "web-1.2.0"),
    ]
}

const MANIFEST: &str = "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: ClusterRole\nmetadata:\n  name: cr\n";

fn rollback(s: &HelmSession, w: &str, conn: u64, name: &str, rev: u32) -> String {
    s.prepare_rollback(&owner(w), conn, &rel(name), rev, &history(), MANIFEST)
        .expect("rollback to a revision in history must plan")
        .confirm_id
}

fn uninstall(s: &HelmSession, w: &str, conn: u64, name: &str) -> String {
    s.prepare_uninstall(&owner(w), conn, &rel(name), MANIFEST)
        .expect("uninstall must plan")
        .confirm_id
}

// ---- plans -----------------------------------------------------------------------

#[test]
fn rollback_plan_shows_the_target_and_is_destructive() {
    let s = HelmSession::new();
    let plan = s
        .prepare_rollback(&owner("w1"), 7, &rel("web"), 2, &history(), MANIFEST)
        .expect("plan");
    assert_eq!(plan.action, HelmAction::Rollback);
    assert_eq!(plan.release, rel("web"));
    assert_eq!(
        plan.context, CTX,
        "the pinned context is shown in every dialog (R1)"
    );
    assert_eq!(
        plan.risk,
        Risk::Destructive,
        "design-review A8: rollback is Destructive"
    );
    assert_eq!(plan.to_revision, Some(2));
    assert_eq!(plan.to_chart.as_deref(), Some("web-1.1.0"));
    assert_eq!(plan.to_status.as_deref(), Some("superseded"));
    assert!(
        plan.confirm_id.starts_with("h-") && plan.confirm_id.len() <= 64,
        "{}",
        plan.confirm_id
    );
    // A3: the static impact summary of the TARGET manifest.
    assert_eq!(plan.summary.total, 2);
    assert_eq!(plan.summary.cluster_scoped, 1);
    assert!(plan.summary.rbac);
    assert_eq!(s.len(), 1);
}

#[test]
fn uninstall_plan_requires_the_typed_name_and_is_destructive() {
    let s = HelmSession::new();
    let plan = s
        .prepare_uninstall(&owner("w1"), 7, &rel("web"), MANIFEST)
        .expect("plan");
    assert_eq!(plan.action, HelmAction::Uninstall);
    assert_eq!(plan.risk, Risk::Destructive);
    assert!(plan.typed_name_required);
    assert_eq!(
        (
            plan.to_revision,
            plan.to_chart.as_deref(),
            plan.to_status.as_deref()
        ),
        (None, None, None)
    );
    assert_eq!(plan.summary.total, 2, "A3: the CURRENT manifest is summarized");
    assert_eq!(plan.context, CTX);
}

#[test]
fn rollback_to_a_revision_not_in_history_is_refused_and_stores_nothing() {
    let s = HelmSession::new();
    for rev in [0, 4, 99, u32::MAX] {
        match s.prepare_rollback(&owner("w1"), 7, &rel("web"), rev, &history(), MANIFEST) {
            Err(K8xError::IpcValidation(m)) => assert!(m.contains("revision"), "{m}"),
            other => panic!("rev {rev}: expected IpcValidation, got {other:?}"),
        }
    }
    match s.prepare_rollback(&owner("w1"), 7, &rel("web"), 1, &[], MANIFEST) {
        Err(K8xError::IpcValidation(_)) => {}
        other => panic!("empty history must refuse: {other:?}"),
    }
    assert!(s.is_empty());
}

#[test]
fn invalid_release_refs_are_refused_without_echo() {
    let s = HelmSession::new();
    let bad = ReleaseRef {
        namespace: "shop".to_owned(),
        name: "--post-renderer=evil".to_owned(),
    };
    match s.prepare_uninstall(&owner("w1"), 7, &bad, MANIFEST) {
        Err(K8xError::IpcValidation(m)) => assert!(m.contains("release") && !m.contains("evil"), "{m}"),
        other => panic!("{other:?}"),
    }
    match s.prepare_rollback(&owner("w1"), 7, &bad, 1, &history(), MANIFEST) {
        Err(K8xError::IpcValidation(m)) => assert!(m.contains("release") && !m.contains("evil"), "{m}"),
        other => panic!("{other:?}"),
    }
    assert!(s.is_empty());
}

#[test]
fn confirm_ids_are_unique() {
    let s = HelmSession::new();
    let a = uninstall(&s, "w1", 1, "a");
    let b = uninstall(&s, "w1", 1, "b");
    assert_ne!(a, b);
}

#[test]
fn plan_wire_shape_is_camel_case() {
    let s = HelmSession::new();
    let plan = s
        .prepare_uninstall(&owner("w1"), 1, &rel("web"), MANIFEST)
        .expect("plan");
    let v = serde_json::to_value(&plan).expect("ser");
    for key in [
        "confirmId",
        "action",
        "release",
        "context",
        "risk",
        "toRevision",
        "toChart",
        "toStatus",
        "typedNameRequired",
        "summary",
    ] {
        assert!(v.get(key).is_some(), "missing `{key}` in {v}");
    }
    assert_eq!(v["action"], "uninstall");
    assert_eq!(v["risk"], "destructive");
    assert_eq!(v["summary"]["outsideNamespace"], 0);
    assert!(v["summary"].get("clusterScoped").is_some() && v["summary"].get("byKind").is_some());
}

// ---- consume: single use, binding, typed name --------------------------------------

#[test]
fn consume_returns_the_validated_command_once() {
    let s = HelmSession::new();
    let slots = Arc::new(HelmSlots::new());
    let id = rollback(&s, "w1", 7, "web", 2);
    let (cmd, guard) = s
        .consume(&owner("w1"), 7, &id, Some("web"), &slots)
        .expect("first consume");
    assert_eq!(
        cmd,
        HelmCommand {
            op: HelmOp::Rollback {
                release: rel("web"),
                revision: 2
            },
            context: CTX.to_owned(),
        }
    );
    assert!(s.is_empty(), "a consumed ticket is gone");
    drop(guard);
    assert_eq!(
        s.consume(&owner("w1"), 7, &id, Some("web"), &slots).unwrap_err(),
        HelmGateError::UnknownTicket,
        "single use"
    );
}

#[test]
fn uninstall_requires_the_exact_typed_name_and_a_wrong_one_does_not_burn_the_ticket() {
    let s = HelmSession::new();
    let slots = Arc::new(HelmSlots::new());
    let id = uninstall(&s, "w1", 7, "web");
    for wrong in [
        None,
        Some(""),
        Some("WEB"),
        Some("web "),
        Some(" web"),
        Some("we"),
        Some("web-1"),
        Some("web\n"),
    ] {
        assert_eq!(
            s.consume(&owner("w1"), 7, &id, wrong, &slots)
                .map(|_| ())
                .unwrap_err(),
            HelmGateError::TypedName,
            "{wrong:?}"
        );
        assert_eq!(s.len(), 1, "the ticket survives a wrong attempt");
    }
    // the slot was released by the failed attempts:
    let (cmd, _guard) = s
        .consume(&owner("w1"), 7, &id, Some("web"), &slots)
        .expect("the exact name works");
    assert_eq!(cmd.op, HelmOp::Uninstall(rel("web")));
    assert_eq!(cmd.context, CTX);
}

#[test]
fn a_ticket_is_bound_to_window_connection_and_cluster_and_foreign_attempts_do_not_burn_it() {
    let s = HelmSession::new();
    let slots = Arc::new(HelmSlots::new());
    let id = rollback(&s, "w1", 7, "web", 2);
    let other_cluster = HelmOwner {
        window_label: "w1".to_owned(),
        cluster_id: "other".to_owned(),
    };
    assert_eq!(
        s.consume(&owner("w2"), 7, &id, Some("web"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::UnknownTicket,
        "another window"
    );
    assert_eq!(
        s.consume(&owner("w1"), 8, &id, Some("web"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::UnknownTicket,
        "another connection (reconnected / replaced)"
    );
    assert_eq!(
        s.consume(&other_cluster, 7, &id, Some("web"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::UnknownTicket,
        "another cluster"
    );
    assert_eq!(
        s.consume(&owner("w1"), 7, "h-unknown", Some("web"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::UnknownTicket
    );
    assert_eq!(s.len(), 1, "foreign attempts must not consume the ticket");
    assert!(s.consume(&owner("w1"), 7, &id, Some("web"), &slots).is_ok());
}

#[test]
fn an_expired_ticket_is_unknown() {
    let s = HelmSession::with_limits(HelmLimits {
        ttl: Duration::ZERO,
        per_window: 4,
        total: 16,
    });
    let slots = Arc::new(HelmSlots::new());
    let id = uninstall(&s, "w1", 1, "web");
    std::thread::sleep(Duration::from_millis(10));
    assert_eq!(
        s.consume(&owner("w1"), 1, &id, Some("web"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::UnknownTicket
    );
}

// ---- A4: the slot gate rejects BEFORE the ticket is consumed -----------------------

#[test]
fn slots_allow_one_per_window_and_max_concurrent_overall() {
    assert_eq!(MAX_CONCURRENT, 2);
    let slots = Arc::new(HelmSlots::new());
    let g1 = slots.try_acquire("w1").expect("first window");
    assert!(slots.try_acquire("w1").is_none(), "≤ 1 per window");
    let g2 = slots.try_acquire("w2").expect("second window");
    assert!(slots.try_acquire("w3").is_none(), "≤ MAX_CONCURRENT overall");
    drop(g1);
    let g3 = slots.try_acquire("w3").expect("a freed slot is reusable");
    drop(g2);
    drop(g3);
    assert!(slots.try_acquire("w1").is_some(), "everything released on drop");
}

#[test]
fn a_busy_slot_rejects_execute_before_the_ticket_is_consumed() {
    let s = HelmSession::new();
    let slots = Arc::new(HelmSlots::new());
    let id = uninstall(&s, "w1", 1, "web");

    // This window already runs a helm process.
    let busy = slots.try_acquire("w1").expect("slot");
    assert_eq!(
        s.consume(&owner("w1"), 1, &id, Some("web"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::Busy
    );
    assert_eq!(
        s.len(),
        1,
        "A4: a busy slot must not consume the ticket (no queueing)"
    );
    drop(busy);

    // Same confirm id, slot free: it works.
    let (cmd, _g) = s
        .consume(&owner("w1"), 1, &id, Some("web"), &slots)
        .expect("the same ticket after the slot freed up");
    assert_eq!(cmd.op, HelmOp::Uninstall(rel("web")));
}

#[test]
fn global_exhaustion_by_other_windows_is_also_busy_and_keeps_the_ticket() {
    let s = HelmSession::new();
    let slots = Arc::new(HelmSlots::new());
    let id = rollback(&s, "w1", 1, "web", 3);
    let _a = slots.try_acquire("w2").expect("slot");
    let _b = slots.try_acquire("w3").expect("slot");
    assert_eq!(
        s.consume(&owner("w1"), 1, &id, Some("web"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::Busy
    );
    assert_eq!(s.len(), 1);
}

#[test]
fn a_successful_consume_holds_the_slot_until_the_guard_drops() {
    let s = HelmSession::new();
    let slots = Arc::new(HelmSlots::new());
    let id = uninstall(&s, "w1", 1, "web");
    let (_cmd, guard) = s
        .consume(&owner("w1"), 1, &id, Some("web"), &slots)
        .expect("consume");
    assert!(
        slots.try_acquire("w1").is_none(),
        "the running mutation owns this window's slot"
    );
    drop(guard);
    assert!(slots.try_acquire("w1").is_some());
}

// ---- caps and revocation ------------------------------------------------------------

#[test]
fn default_limits_are_the_documented_constants() {
    assert_eq!(
        HelmLimits::default(),
        HelmLimits {
            ttl: TICKET_TTL,
            per_window: TICKETS_PER_WINDOW_CAP,
            total: TICKETS_CAP
        }
    );
    assert_eq!(
        (TICKETS_PER_WINDOW_CAP, TICKETS_CAP, TICKET_TTL),
        (4, 16, Duration::from_secs(120))
    );
}

#[test]
fn the_per_window_cap_evicts_the_oldest_ticket() {
    let s = HelmSession::with_limits(HelmLimits {
        ttl: TICKET_TTL,
        per_window: 2,
        total: 16,
    });
    let slots = Arc::new(HelmSlots::new());
    let a = uninstall(&s, "w1", 1, "a");
    let b = uninstall(&s, "w1", 1, "b");
    let c = uninstall(&s, "w1", 1, "c");
    assert_eq!(s.len(), 2);
    assert_eq!(
        s.consume(&owner("w1"), 1, &a, Some("a"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::UnknownTicket,
        "oldest evicted"
    );
    assert!(s.consume(&owner("w1"), 1, &b, Some("b"), &slots).is_ok());
    // slot of `b` is released when its guard dropped at the end of the statement above
    assert!(s.consume(&owner("w1"), 1, &c, Some("c"), &slots).is_ok());
}

#[test]
fn the_total_cap_evicts_the_oldest_ticket_across_windows() {
    let s = HelmSession::with_limits(HelmLimits {
        ttl: TICKET_TTL,
        per_window: 4,
        total: 3,
    });
    let slots = Arc::new(HelmSlots::new());
    let ids: Vec<String> = (1..=4)
        .map(|i| uninstall(&s, &format!("w{i}"), 1, "web"))
        .collect();
    assert_eq!(s.len(), 3);
    assert_eq!(
        s.consume(&owner("w1"), 1, &ids[0], Some("web"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::UnknownTicket
    );
    assert!(s.consume(&owner("w4"), 1, &ids[3], Some("web"), &slots).is_ok());
}

#[test]
fn close_window_and_close_cluster_revoke_tickets() {
    let s = HelmSession::new();
    let slots = Arc::new(HelmSlots::new());
    let w1a = uninstall(&s, "w1", 1, "a");
    let _w1b = uninstall(&s, "w1", 1, "b");
    let w2 = uninstall(&s, "w2", 1, "c");
    assert_eq!(s.close_window("w1"), 2);
    assert_eq!(s.len(), 1);
    assert_eq!(
        s.consume(&owner("w1"), 1, &w1a, Some("a"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::UnknownTicket
    );
    assert_eq!(s.close_cluster("not-this-one"), 0);
    assert_eq!(s.close_cluster(CTX), 1);
    assert!(s.is_empty());
    assert_eq!(
        s.consume(&owner("w2"), 1, &w2, Some("c"), &slots)
            .map(|_| ())
            .unwrap_err(),
        HelmGateError::UnknownTicket
    );
}

#[test]
fn debug_of_the_session_never_prints_release_names() {
    let s = HelmSession::new();
    let _ = uninstall(&s, "w1", 1, "marker-release-name");
    assert!(!format!("{s:?}").contains("marker-release-name"));
}
