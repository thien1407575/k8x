//! CS-10a wire shapes of the terminal IPC (design.md §3.2/§3.3). These are
//! the shapes `bindings.ts` and `ui/src/lib/terminal/*` rely on.

use k8x_term::pin::{NotAppliedReason, PinLossReason, PinStatus};
use k8x_term::session::SessionEvent;
use k8x_term::wire::{TerminalEvent, TerminalHandle, TerminalOpenRequest, to_wire};
use serde_json::{Value, json};

fn j<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).expect("serializes")
}

#[test]
fn pin_status_shapes() {
    assert_eq!(j(&PinStatus::Applied), json!({ "state": "applied" }));
    assert_eq!(
        j(&PinStatus::Lost {
            reason: PinLossReason::OverlayRemoved
        }),
        json!({ "state": "lost", "reason": { "kind": "overlayRemoved" } })
    );
    assert_eq!(
        j(&PinStatus::Lost {
            reason: PinLossReason::OverlayUnreadable
        }),
        json!({ "state": "lost", "reason": { "kind": "overlayUnreadable" } })
    );
    assert_eq!(
        j(&PinStatus::Lost {
            reason: PinLossReason::CurrentContextEmpty
        }),
        json!({ "state": "lost", "reason": { "kind": "currentContextEmpty" } })
    );
    assert_eq!(
        j(&PinStatus::Lost {
            reason: PinLossReason::Switched {
                context: "c".into(),
                namespace: None
            }
        }),
        json!({ "state": "lost", "reason": { "kind": "switched", "context": "c", "namespace": null } })
    );
    assert_eq!(
        j(&PinStatus::NotApplied {
            reason: NotAppliedReason::WslShell
        }),
        json!({ "state": "notApplied", "reason": { "kind": "wslShell" } })
    );
}

#[test]
fn event_and_handle_shapes() {
    assert_eq!(
        j(&TerminalEvent::Output {
            seq: 1,
            data: "hi".into(),
            bytes: 2
        }),
        json!({ "type": "output", "seq": 1, "data": "hi", "bytes": 2 })
    );
    assert_eq!(
        j(&TerminalEvent::Pin {
            seq: 2,
            status: PinStatus::Applied
        }),
        json!({ "type": "pin", "seq": 2, "status": { "state": "applied" } })
    );
    assert_eq!(
        j(&TerminalEvent::Exit {
            seq: 3,
            code: Some(0)
        }),
        json!({ "type": "exit", "seq": 3, "code": 0 })
    );
    assert_eq!(
        j(&TerminalHandle {
            session_id: "t-1".into(),
            pin: PinStatus::Applied
        }),
        json!({ "sessionId": "t-1", "pin": { "state": "applied" } })
    );
}

#[test]
fn open_request_accepts_only_context_namespace_and_size() {
    let ok: TerminalOpenRequest =
        serde_json::from_value(json!({ "contextName": "c", "namespace": null, "cols": 80, "rows": 24 }))
            .expect("valid request");
    assert_eq!(ok.context_name, "c");
    assert_eq!(ok.namespace, None);
    assert_eq!((ok.cols, ok.rows), (80, 24));
    for extra in [
        "program",
        "args",
        "env",
        "cwd",
        "cluster",
        "user",
        "kubeconfig",
        "shell",
    ] {
        let mut v = json!({ "contextName": "c", "namespace": "ns", "cols": 80, "rows": 24 });
        v[extra] = json!("x");
        assert!(
            serde_json::from_value::<TerminalOpenRequest>(v).is_err(),
            "`{extra}` must be refused (MUST 2: IPC carries context + namespace only)"
        );
    }
}

#[test]
fn to_wire_maps_events_with_seq_and_utf8_bytes() {
    assert_eq!(
        to_wire(5, SessionEvent::Output("héllo".into())),
        TerminalEvent::Output {
            seq: 5,
            data: "héllo".into(),
            bytes: 6
        }
    );
    assert_eq!(
        to_wire(6, SessionEvent::Pin(PinStatus::Applied)),
        TerminalEvent::Pin {
            seq: 6,
            status: PinStatus::Applied
        }
    );
    assert_eq!(
        to_wire(7, SessionEvent::Exit { code: Some(130) }),
        TerminalEvent::Exit {
            seq: 7,
            code: Some(130)
        }
    );
}
