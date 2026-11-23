//! CS-33 slice 33-2a acceptance tests — the batch gate and batch tickets
//! (design.md §3; design-review A8). Planner-owned — READ-ONLY for
//! implementers. Pure: no cluster, no network. (`MultiDocSession::dry_run`
//! itself needs a fake API server: the implementer's `multidoc_net.rs` must
//! prove it WITHHOLDS the confirm id whenever `batch_gate` is false.)

use std::time::Duration;

use k8x_core::K8xError;
use k8x_kube::multidoc::{
    BATCH_TICKET_ID_PREFIX, BATCH_TICKET_TTL, BATCH_TICKETS_CAP, BATCH_TICKETS_PER_WINDOW_CAP, BatchLimits,
    BatchTickets, DocDryRun, DocInvalidReason, MAX_BATCH_BODY_BYTES, MAX_DOCS, batch_gate,
};
use serde_json::{Value, json};

const READY: DocDryRun = DocDryRun::Ready {
    changed: true,
    created: false,
};

fn body(n: usize) -> Value {
    json!({"apiVersion": "v1", "kind": "ConfigMap", "metadata": {"name": format!("c{n}")}})
}

fn bodies(n: usize) -> Vec<Value> {
    (0..n).map(body).collect()
}

fn ready(n: usize) -> Vec<DocDryRun> {
    vec![READY; n]
}

fn issue(t: &BatchTickets, w: &str, n: usize) -> String {
    t.issue(w, "c1", 1, bodies(n), false, &ready(n))
        .expect("an all-Ready batch must get a ticket")
}

fn is_validation(r: Result<impl std::fmt::Debug, K8xError>) -> String {
    match r {
        Err(K8xError::IpcValidation(m)) => m,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

// ---- the gate (A8) ----------------------------------------------------------------

#[test]
fn gate_allows_only_ready_and_deferred() {
    assert!(batch_gate(&[READY]));
    assert!(batch_gate(&[DocDryRun::Deferred]));
    assert!(batch_gate(&[
        READY,
        DocDryRun::Deferred,
        DocDryRun::Ready {
            changed: false,
            created: true
        }
    ]));
}

#[test]
fn gate_refuses_an_empty_batch() {
    assert!(!batch_gate(&[]));
}

#[test]
fn gate_refuses_when_any_document_is_not_ready_or_deferred() {
    for bad in [
        DocDryRun::Invalid {
            reason: DocInvalidReason::Parse,
        },
        DocDryRun::Conflict { conflicts: 2 },
        DocDryRun::Refused {
            reason: DocInvalidReason::Secret,
        },
    ] {
        assert!(!batch_gate(std::slice::from_ref(&bad)), "{bad:?} alone");
        assert!(!batch_gate(&[READY, bad.clone(), READY]), "{bad:?} in the middle");
        assert!(
            !batch_gate(&[DocDryRun::Deferred, bad.clone()]),
            "{bad:?} after Deferred"
        );
    }
}

#[test]
fn gate_scales_to_the_document_cap() {
    assert!(batch_gate(&ready(MAX_DOCS)));
    let mut v = ready(MAX_DOCS);
    v[MAX_DOCS - 1] = DocDryRun::Conflict { conflicts: 1 };
    assert!(!batch_gate(&v));
}

// ---- issue refuses what the gate refuses ------------------------------------------------

#[test]
fn no_ticket_unless_every_document_is_ready_or_deferred() {
    let t = BatchTickets::new();
    for bad in [
        DocDryRun::Invalid {
            reason: DocInvalidReason::UnknownKind,
        },
        DocDryRun::Conflict { conflicts: 1 },
        DocDryRun::Refused {
            reason: DocInvalidReason::Secret,
        },
    ] {
        let outcomes = vec![READY, bad.clone(), DocDryRun::Deferred];
        let _ = is_validation(t.issue("w1", "c1", 1, bodies(3), false, &outcomes));
        assert!(t.is_empty(), "nothing stored for {bad:?}");
    }
}

#[test]
fn an_empty_batch_gets_no_ticket() {
    let t = BatchTickets::new();
    let _ = is_validation(t.issue("w1", "c1", 1, Vec::new(), false, &[]));
    assert!(t.is_empty());
}

#[test]
fn bodies_and_outcomes_must_match_one_to_one() {
    let t = BatchTickets::new();
    let _ = is_validation(t.issue("w1", "c1", 1, bodies(2), false, &ready(3)));
    let _ = is_validation(t.issue("w1", "c1", 1, bodies(3), false, &ready(2)));
    assert!(t.is_empty());
}

#[test]
fn caps_documents_and_retained_bytes() {
    let t = BatchTickets::new();
    assert!(
        t.issue("w1", "c1", 1, bodies(MAX_DOCS), false, &ready(MAX_DOCS))
            .is_ok(),
        "exactly MAX_DOCS"
    );
    let m = is_validation(t.issue("w2", "c1", 1, bodies(MAX_DOCS + 1), false, &ready(MAX_DOCS + 1)));
    assert!(m.contains("documents"), "{m}");
    // three ~800 KiB bodies = 2.4 MiB > MAX_BATCH_BODY_BYTES
    let fat = |n: usize| json!({"kind": "ConfigMap", "metadata": {"name": format!("f{n}")}, "data": {"blob": "x".repeat(800 * 1024)}});
    const { assert!(MAX_BATCH_BODY_BYTES < 3 * 800 * 1024) };
    let m = is_validation(t.issue("w3", "c1", 1, vec![fat(0), fat(1), fat(2)], false, &ready(3)));
    assert!(m.contains("text"), "{m}");
    assert_eq!(t.len(), 1, "only the first (valid) ticket is stored");
}

// ---- take: single use, binding ------------------------------------------------------------

#[test]
fn a_ticket_returns_the_exact_ordered_bodies_and_force_flag_once() {
    let t = BatchTickets::new();
    let outcomes = vec![READY, DocDryRun::Deferred, READY];
    let id = t
        .issue("w1", "c1", 9, bodies(3), true, &outcomes)
        .expect("Ready/Deferred mix is allowed");
    assert!(id.starts_with(BATCH_TICKET_ID_PREFIX) && id.len() <= 64, "{id}");
    assert_eq!(BATCH_TICKET_ID_PREFIX, "b-");
    assert_eq!(t.len(), 1);
    let ticket = t.take("w1", "c1", 9, &id).expect("first take");
    assert_eq!(ticket.bodies, bodies(3), "same bodies, same order");
    assert!(ticket.force);
    assert_eq!(ticket.cluster_id, "c1");
    assert!(t.is_empty());
    let m = is_validation(t.take("w1", "c1", 9, &id));
    assert!(!m.contains(&id), "never echoes the id: {m}");
}

#[test]
fn ids_are_unique() {
    let t = BatchTickets::new();
    assert_ne!(issue(&t, "w1", 1), issue(&t, "w1", 1));
}

#[test]
fn a_ticket_is_bound_to_window_cluster_and_connection_and_foreign_attempts_do_not_burn_it() {
    let t = BatchTickets::new();
    let id = issue(&t, "w1", 2);
    let _ = is_validation(t.take("w2", "c1", 1, &id));
    let _ = is_validation(t.take("w1", "other", 1, &id));
    let _ = is_validation(t.take("w1", "c1", 2, &id));
    let _ = is_validation(t.take("w1", "c1", 1, "b-999999"));
    assert_eq!(t.len(), 1, "foreign attempts must not consume the ticket");
    assert!(t.take("w1", "c1", 1, &id).is_ok());
}

#[test]
fn an_expired_ticket_is_refused() {
    let t = BatchTickets::with_limits(BatchLimits {
        ttl: Duration::ZERO,
        per_window: 2,
        total: 8,
    });
    let id = issue(&t, "w1", 1);
    std::thread::sleep(Duration::from_millis(10));
    let _ = is_validation(t.take("w1", "c1", 1, &id));
}

// ---- caps, revocation ---------------------------------------------------------------------

#[test]
fn constants_and_defaults_are_the_documented_values() {
    assert_eq!(BATCH_TICKET_TTL, Duration::from_secs(600));
    assert_eq!((BATCH_TICKETS_PER_WINDOW_CAP, BATCH_TICKETS_CAP), (2, 8));
    assert_eq!(MAX_BATCH_BODY_BYTES, 2 * 1024 * 1024);
    assert_eq!(
        BatchLimits::default(),
        BatchLimits {
            ttl: BATCH_TICKET_TTL,
            per_window: 2,
            total: 8
        }
    );
}

#[test]
fn the_per_window_cap_of_two_evicts_the_oldest() {
    let t = BatchTickets::new();
    let a = issue(&t, "w1", 1);
    let b = issue(&t, "w1", 1);
    let c = issue(&t, "w1", 1);
    assert_eq!(t.len(), 2);
    let _ = is_validation(t.take("w1", "c1", 1, &a));
    assert!(t.take("w1", "c1", 1, &b).is_ok());
    assert!(t.take("w1", "c1", 1, &c).is_ok());
}

#[test]
fn the_global_cap_of_eight_evicts_the_oldest_across_windows() {
    let t = BatchTickets::new();
    let ids: Vec<String> = (1..=9).map(|i| issue(&t, &format!("w{i}"), 1)).collect();
    assert_eq!(t.len(), 8);
    let _ = is_validation(t.take("w1", "c1", 1, &ids[0]));
    assert!(t.take("w9", "c1", 1, &ids[8]).is_ok());
}

#[test]
fn close_window_and_close_cluster_revoke() {
    let t = BatchTickets::new();
    let a = issue(&t, "w1", 1);
    let _b = issue(&t, "w1", 1);
    let c = issue(&t, "w2", 1);
    assert_eq!(t.close_window("w1"), 2);
    let _ = is_validation(t.take("w1", "c1", 1, &a));
    assert_eq!(t.close_cluster("nope"), 0);
    assert_eq!(t.close_cluster("c1"), 1);
    assert!(t.is_empty());
    let _ = is_validation(t.take("w2", "c1", 1, &c));
}

#[test]
fn debug_of_a_ticket_and_the_store_never_prints_bodies() {
    let t = BatchTickets::new();
    let marker =
        json!({"kind": "ConfigMap", "metadata": {"name": "m"}, "data": {"k": "TOPSECRET-MARKER-9c1"}});
    let id = t
        .issue("w1", "c1", 1, vec![marker], false, &ready(1))
        .expect("ticket");
    assert!(!format!("{t:?}").contains("TOPSECRET"));
    let ticket = t.take("w1", "c1", 1, &id).expect("take");
    assert!(!format!("{ticket:?}").contains("TOPSECRET"));
}

// ---- wire shape (guards that pass on the stub by design) ---------------------------------

#[test]
fn doc_dry_run_wire_shape_is_internally_tagged_camel_case() {
    let j = |d: &DocDryRun| serde_json::to_value(d).expect("ser");
    assert_eq!(
        j(&READY),
        json!({"state": "ready", "changed": true, "created": false})
    );
    assert_eq!(j(&DocDryRun::Deferred), json!({"state": "deferred"}));
    assert_eq!(
        j(&DocDryRun::Invalid {
            reason: DocInvalidReason::Parse
        }),
        json!({"state": "invalid", "reason": "parse"})
    );
    assert_eq!(
        j(&DocDryRun::Conflict { conflicts: 2 }),
        json!({"state": "conflict", "conflicts": 2})
    );
    assert_eq!(
        j(&DocDryRun::Refused {
            reason: DocInvalidReason::Secret
        }),
        json!({"state": "refused", "reason": "secret"})
    );
}
