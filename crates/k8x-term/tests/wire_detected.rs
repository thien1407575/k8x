//! CS-30 slice 30-2 acceptance (RED) — wire shapes of the two new
//! `TerminalEvent` variants + `DetectedIntent` validation (design §3.3, D9,
//! G1 M7). Planner-owned — READ-ONLY for implementers.
//!
//! Label grammar pinned here (design says only "built from fields, ≤ 128"):
//! `<verb> <resource>[ <name>][ -n <ns> | -A][ -l <selector>][ -c <container>][ -f][ -w]`.

use k8x_intent::{NavIntent, NsScope, Verb};
use k8x_term::session::SessionEvent;
use k8x_term::wire::{DetectedIntent, DetectedNs, DetectedVerb, TerminalEvent, to_wire};
use serde_json::{Value, json};

fn j<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).expect("serializes")
}

fn intent(verb: Verb, resource: &str) -> NavIntent {
    NavIntent {
        verb,
        resource: resource.to_owned(),
        name: None,
        namespace: NsScope::Unspecified,
        selector: None,
        container: None,
        follow: false,
        watch: false,
        touches_secrets: false,
    }
}

fn wire(i: &NavIntent) -> DetectedIntent {
    DetectedIntent::try_from_intent(i).expect("valid intent converts")
}

#[test]
fn detected_event_shape_is_camel_case_and_tagged() {
    let mut i = intent(Verb::Get, "pods");
    i.namespace = NsScope::Named("checkout".into());
    let d = wire(&i);
    assert_eq!(
        j(&TerminalEvent::Detected {
            seq: 4,
            id: 1,
            intent: d
        }),
        json!({
            "type": "detected", "seq": 4, "id": 1,
            "intent": {
                "verb": "get", "resource": "pods", "name": null,
                "namespace": { "kind": "named", "name": "checkout" },
                "selector": null, "container": null,
                "follow": false, "watch": false, "touchesSecrets": false,
                "label": "get pods -n checkout"
            }
        })
    );
}

#[test]
fn command_finished_event_shape() {
    assert_eq!(
        j(&TerminalEvent::CommandFinished {
            seq: 9,
            id: 2,
            exit_code: Some(1)
        }),
        json!({ "type": "commandFinished", "seq": 9, "id": 2, "exitCode": 1 })
    );
    assert_eq!(
        j(&TerminalEvent::CommandFinished {
            seq: 10,
            id: 2,
            exit_code: None
        }),
        json!({ "type": "commandFinished", "seq": 10, "id": 2, "exitCode": null })
    );
}

#[test]
fn namespace_and_verb_wire_forms() {
    assert_eq!(j(&DetectedNs::Unspecified), json!({ "kind": "unspecified" }));
    assert_eq!(j(&DetectedNs::All), json!({ "kind": "all" }));
    assert_eq!(
        j(&DetectedNs::Named { name: "x".into() }),
        json!({ "kind": "named", "name": "x" })
    );
    for (verb, text) in [
        (DetectedVerb::Get, "get"),
        (DetectedVerb::Describe, "describe"),
        (DetectedVerb::Logs, "logs"),
        (DetectedVerb::Exec, "exec"),
    ] {
        assert_eq!(j(&verb), json!(text));
    }
}

#[test]
fn to_wire_maps_the_new_session_events_with_seq() {
    let d = wire(&intent(Verb::Describe, "deploy"));
    assert_eq!(
        to_wire(
            11,
            SessionEvent::Detected {
                id: 3,
                intent: d.clone()
            }
        ),
        TerminalEvent::Detected {
            seq: 11,
            id: 3,
            intent: d
        }
    );
    assert_eq!(
        to_wire(
            12,
            SessionEvent::CommandFinished {
                id: 3,
                exit_code: Some(0)
            }
        ),
        TerminalEvent::CommandFinished {
            seq: 12,
            id: 3,
            exit_code: Some(0)
        }
    );
}

#[test]
fn conversion_maps_every_intent_field() {
    let i = NavIntent {
        verb: Verb::Logs,
        resource: "pods".into(),
        name: Some("web-1".into()),
        namespace: NsScope::All,
        selector: Some("app=web".into()),
        container: Some("sidecar".into()),
        follow: true,
        watch: false,
        touches_secrets: false,
    };
    let d = wire(&i);
    assert_eq!(d.verb, DetectedVerb::Logs);
    assert_eq!(d.resource, "pods");
    assert_eq!(d.name.as_deref(), Some("web-1"));
    assert_eq!(d.namespace, DetectedNs::All);
    assert_eq!(d.selector.as_deref(), Some("app=web"));
    assert_eq!(d.container.as_deref(), Some("sidecar"));
    assert!(d.follow && !d.watch && !d.touches_secrets);
    let mut s = intent(Verb::Get, "secrets");
    s.touches_secrets = true;
    s.watch = true;
    let d = wire(&s);
    assert!(d.touches_secrets && d.watch);
}

#[test]
fn label_is_built_from_fields_with_the_pinned_grammar() {
    let mut i = intent(Verb::Get, "pods");
    i.namespace = NsScope::Named("checkout".into());
    assert_eq!(wire(&i).label, "get pods -n checkout"); // design §3.3 example

    assert_eq!(wire(&intent(Verb::Get, "nodes")).label, "get nodes");

    let mut i = intent(Verb::Describe, "po");
    i.name = Some("web-1".into());
    i.namespace = NsScope::Named("x".into());
    assert_eq!(wire(&i).label, "describe po web-1 -n x");

    let mut i = intent(Verb::Get, "po");
    i.namespace = NsScope::All;
    i.watch = true;
    assert_eq!(wire(&i).label, "get po -A -w");

    let mut i = intent(Verb::Logs, "pods");
    i.name = Some("web-1".into());
    i.container = Some("app".into());
    i.follow = true;
    assert_eq!(wire(&i).label, "logs pods web-1 -c app -f");

    let mut i = intent(Verb::Logs, "pods");
    i.selector = Some("app=web".into());
    i.namespace = NsScope::Named("x".into());
    assert_eq!(wire(&i).label, "logs pods -n x -l app=web");
}

#[test]
fn label_is_bounded_ascii_printable() {
    let mut i = intent(Verb::Get, "pods");
    i.name = Some("n".repeat(253));
    i.selector = Some("a=b,".repeat(60).trim_end_matches(',').to_owned()); // 239 bytes
    i.namespace = NsScope::Named("n".repeat(63));
    let d = wire(&i);
    assert!(d.label.chars().count() <= 128, "len {}", d.label.chars().count());
    assert!(d.label.starts_with("get pods"), "{}", d.label);
    assert!(
        d.label.bytes().all(|b| (0x20..0x7f).contains(&b)),
        "{:?}",
        d.label
    );
}

#[test]
fn wire_json_carries_only_intent_fields_never_raw_argv() {
    let v = j(&wire(&intent(Verb::Get, "pods")));
    let mut keys: Vec<&str> = v
        .as_object()
        .expect("object")
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "container",
            "follow",
            "label",
            "name",
            "namespace",
            "resource",
            "selector",
            "touchesSecrets",
            "verb",
            "watch"
        ]
    );
}

#[test]
fn selector_and_container_are_restricted_to_the_k8s_charset() {
    // G1 M7: ASCII k8s selector / name charset only — no bidi, homoglyph, control.
    let good_sel = [
        "app=web",
        "app=web,tier!=db",
        "env in (prod,stage)",
        "a.b/c-d_e=f.g",
        "!canary",
    ];
    for s in good_sel {
        let mut i = intent(Verb::Get, "pods");
        i.selector = Some(s.to_owned());
        assert!(DetectedIntent::try_from_intent(&i).is_some(), "rejected {s:?}");
    }
    let bad_sel = [
        "app=w\u{435}b",   // Cyrillic е
        "app=web\u{202e}", // RLO
        "app=web\u{200b}", // zero-width space
        "app=web\u{2066}", // LRI
        "app=web\nx",      // newline
        "app=\u{0}",       // NUL
        "app=web;rm",      // shell metachar
        "app=$(x)",        // substitution
        "app=`x`",         // backtick
        "app='x'",         // quote
        "\u{ff41}pp=web",  // fullwidth a
    ];
    for s in bad_sel {
        let mut i = intent(Verb::Get, "pods");
        i.selector = Some(s.to_owned());
        assert!(
            DetectedIntent::try_from_intent(&i).is_none(),
            "accepted selector {s:?}"
        );
    }
    let mut long = intent(Verb::Get, "pods");
    long.selector = Some("a".repeat(257));
    assert!(
        DetectedIntent::try_from_intent(&long).is_none(),
        "selector > 256 accepted"
    );

    for c in ["app", "side-car", "c1", &"a".repeat(63)] {
        let mut i = intent(Verb::Logs, "pods");
        i.name = Some("p".into());
        i.container = Some(c.to_owned());
        assert!(
            DetectedIntent::try_from_intent(&i).is_some(),
            "rejected container {c:?}"
        );
    }
    for c in [
        "\u{3b1}pp",   // Greek alpha
        "app\u{202e}", // RLO
        "app\u{200d}", // ZWJ
        "App",         // upper case is not a container name
        "a b",
        "a_b",
        "",
        &"a".repeat(64),
    ] {
        let mut i = intent(Verb::Logs, "pods");
        i.name = Some("p".into());
        i.container = Some(c.to_owned());
        assert!(
            DetectedIntent::try_from_intent(&i).is_none(),
            "accepted container {c:?}"
        );
    }
}

#[test]
fn name_namespace_and_resource_are_revalidated_at_the_wire() {
    let mut i = intent(Verb::Describe, "pods");
    i.name = Some("w\u{435}b".into());
    assert!(DetectedIntent::try_from_intent(&i).is_none(), "homoglyph name");
    i.name = Some("web\u{202e}".into());
    assert!(DetectedIntent::try_from_intent(&i).is_none(), "bidi name");
    i.name = Some("ok-name.1:x".into());
    assert!(DetectedIntent::try_from_intent(&i).is_some());

    let mut i = intent(Verb::Get, "pods");
    i.namespace = NsScope::Named("Team-A".into());
    assert!(
        DetectedIntent::try_from_intent(&i).is_none(),
        "namespace must be a DNS label"
    );
    i.namespace = NsScope::Named("t\u{435}am".into());
    assert!(DetectedIntent::try_from_intent(&i).is_none());

    for r in ["p\u{43e}ds", "Pods", "pods;x", ""] {
        assert!(
            DetectedIntent::try_from_intent(&intent(Verb::Get, r)).is_none(),
            "resource {r:?}"
        );
    }
}
