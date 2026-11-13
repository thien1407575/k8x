//! CS-06b-2a acceptance tests — opt-in, sanitized, capped pod labels in the
//! live table envelope (openspec/changes/cs-06b-2a-ns-subset-labels/design.md
//! §Rust / §Label policy). Pure: no cluster needed.

use std::collections::BTreeMap;

use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use kube::runtime::watcher::Event;
use serde_json::json;

use k8x_core::redact::REDACTED;
use k8x_kube::pod_table::{
    HARD_MAX_ROWS, MAX_ROW_LABEL_KEY_CHARS, MAX_ROW_LABEL_VALUE_CHARS, MAX_ROW_LABELS, MAX_ROW_LABELS_BYTES,
    PodDelta, PodLabels, PodTableSync, PodUpsert, PodWatchUpdate, pod_labels,
};

fn now() -> Timestamp {
    "2026-11-10T12:00:00Z"
        .parse::<Timestamp>()
        .expect("test-only fixed timestamp")
}

fn pod_with_labels(labels: &BTreeMap<String, String>) -> Pod {
    serde_json::from_value(json!({
        "metadata": {
            "name": "api-0",
            "namespace": "checkout",
            "uid": "uid-api-0",
            "resourceVersion": "7",
            "creationTimestamp": "2026-11-10T11:00:00Z",
            "labels": labels,
            "annotations": { "note": "SECRET-ANNOTATION-MARKER" }
        },
        "spec": { "containers": [{ "name": "api", "image": "acme/api:1" }] },
        "status": { "phase": "Running" }
    }))
    .expect("valid Pod JSON fixture")
}

fn labels(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect()
}

fn pairs(l: &PodLabels) -> Vec<(String, String)> {
    l.items
        .iter()
        .map(|kv| (kv.key.clone(), kv.value.clone()))
        .collect()
}

fn upsert_of(updates: &[PodWatchUpdate]) -> &PodUpsert {
    match updates {
        [PodWatchUpdate::Delta(PodDelta::Upsert(u))] => u,
        other => panic!("expected exactly one Upsert, got {other:?}"),
    }
}

// ------------------------------------------------------------- pod_labels

#[test]
fn labels_are_sorted_by_key_and_sanitized() {
    let p = pod_with_labels(&labels(&[
        ("tier", "web"),
        ("app", "api\u{202E}gnp.exe"),
        ("team\nname", "core\u{1b}[31m"),
    ]));
    let l = pod_labels(&p);
    assert!(!l.truncated);
    assert_eq!(
        pairs(&l),
        vec![
            ("app".to_owned(), "api\u{FFFD}gnp.exe".to_owned()),
            ("team name".to_owned(), "core\u{FFFD}[31m".to_owned()),
            ("tier".to_owned(), "web".to_owned()),
        ]
    );
}

#[test]
fn no_labels_is_the_empty_default() {
    let p: Pod = serde_json::from_value(json!({
        "metadata": { "name": "bare", "namespace": "x", "uid": "u" }
    }))
    .expect("valid Pod JSON fixture");
    assert_eq!(pod_labels(&p), PodLabels::default());
}

#[test]
fn count_cap_keeps_the_first_keys_and_flags_truncation() {
    let many: BTreeMap<String, String> = (0..40).map(|i| (format!("k{i:02}"), "v".to_owned())).collect();
    let l = pod_labels(&pod_with_labels(&many));
    assert_eq!(MAX_ROW_LABELS, 32);
    assert_eq!(l.items.len(), MAX_ROW_LABELS);
    assert!(l.truncated);
    assert_eq!(l.items.first().map(|kv| kv.key.as_str()), Some("k00"));
    assert_eq!(l.items.last().map(|kv| kv.key.as_str()), Some("k31"));

    let exact: BTreeMap<String, String> = (0..32).map(|i| (format!("k{i:02}"), "v".to_owned())).collect();
    let l = pod_labels(&pod_with_labels(&exact));
    assert_eq!(l.items.len(), 32);
    assert!(!l.truncated, "exactly MAX_ROW_LABELS is not truncated");
}

#[test]
fn key_and_value_are_char_capped_with_marker() {
    assert_eq!(MAX_ROW_LABEL_KEY_CHARS, 317);
    assert_eq!(MAX_ROW_LABEL_VALUE_CHARS, 63);
    let long_key = "k".repeat(400);
    let long_value = "v".repeat(200);
    let l = pod_labels(&pod_with_labels(&labels(&[(
        long_key.as_str(),
        long_value.as_str(),
    )])));
    let kv = l.items.first().expect("one label");
    assert_eq!(kv.key.chars().count(), MAX_ROW_LABEL_KEY_CHARS);
    assert!(kv.key.ends_with('…'));
    assert_eq!(kv.value.chars().count(), MAX_ROW_LABEL_VALUE_CHARS);
    assert!(kv.value.ends_with('…'));
    assert!(!l.truncated, "a per-field cut is not a dropped label");
}

#[test]
fn total_byte_cap_drops_the_rest() {
    assert_eq!(MAX_ROW_LABELS_BYTES, 4096);
    // 20 labels of 250-byte key + 63-byte value = 313 bytes each:
    // 13 × 313 = 4069 ≤ 4096 < 14 × 313.
    let big: BTreeMap<String, String> = (0..20)
        .map(|i| (format!("k{i:03}{}", "a".repeat(246)), "v".repeat(63)))
        .collect();
    let l = pod_labels(&pod_with_labels(&big));
    assert_eq!(l.items.len(), 13);
    assert!(l.truncated);
    let total: usize = l.items.iter().map(|kv| kv.key.len() + kv.value.len()).sum();
    assert!(total <= MAX_ROW_LABELS_BYTES);
}

#[test]
fn secret_looking_keys_have_their_value_redacted() {
    let l = pod_labels(&pod_with_labels(&labels(&[
        ("app", "web"),
        ("vault-token", "SECRET-VALUE-1"),
        ("db-password", "SECRET-VALUE-2"),
        ("example.com/api-key", "SECRET-VALUE-3"),
    ])));
    let got = pairs(&l);
    assert_eq!(got.len(), 4, "the key stays visible (kubectl parity for keys)");
    for (k, v) in &got {
        if k == "app" {
            assert_eq!(v, "web");
        } else {
            assert_eq!(v, REDACTED, "value of `{k}` must be redacted");
        }
    }
    let wire = serde_json::to_string(&l).expect("serializable");
    assert!(!wire.contains("SECRET-VALUE"), "{wire}");
}

// ------------------------------------------------------ PodTableSync opt-in

#[test]
fn default_sync_never_carries_labels_and_omits_the_field() {
    let p = pod_with_labels(&labels(&[("app", "SECRET-LABEL-MARKER")]));
    let mut sync = PodTableSync::new(HARD_MAX_ROWS);
    let _ = sync.on_event(&Event::Init, now());
    let out = sync.on_event(&Event::InitApply(p), now());
    let up = upsert_of(&out);
    assert_eq!(up.labels, None);
    let wire = serde_json::to_value(up).expect("serializable");
    assert!(wire.get("labels").is_none(), "absent, not null: {wire}");
    assert!(!wire.to_string().contains("SECRET-LABEL-MARKER"));
}

#[test]
fn with_labels_sync_attaches_labels_to_every_upsert() {
    let p = pod_with_labels(&labels(&[("app", "web"), ("tier", "fe")]));
    let mut sync = PodTableSync::with_labels(HARD_MAX_ROWS);
    let _ = sync.on_event(&Event::Init, now());
    let init = sync.on_event(&Event::InitApply(p.clone()), now());
    let expected = PodLabels {
        items: pod_labels(&p).items,
        truncated: false,
    };
    assert_eq!(expected.items.len(), 2);
    assert_eq!(upsert_of(&init).labels.as_ref(), Some(&expected));
    let _ = sync.on_event(&Event::InitDone, now());
    let apply = sync.on_event(&Event::Apply(p), now());
    assert_eq!(upsert_of(&apply).labels.as_ref(), Some(&expected));

    // A pod without labels still carries `Some(empty)` (the UI can tell
    // "no labels" from "not requested").
    let bare: Pod = serde_json::from_value(json!({
        "metadata": { "name": "bare", "namespace": "checkout", "uid": "uid-bare" }
    }))
    .expect("valid Pod JSON fixture");
    let out = sync.on_event(&Event::Apply(bare), now());
    assert_eq!(upsert_of(&out).labels, Some(PodLabels::default()));
}

#[test]
fn labels_wire_shape_is_camel_case_items_and_truncated() {
    let p = pod_with_labels(&labels(&[("app", "web")]));
    let mut sync = PodTableSync::with_labels(HARD_MAX_ROWS);
    let _ = sync.on_event(&Event::Init, now());
    let out = sync.on_event(&Event::InitApply(p), now());
    let wire = serde_json::to_value(upsert_of(&out)).expect("serializable");
    assert_eq!(
        wire.get("labels"),
        Some(&json!({ "items": [{ "key": "app", "value": "web" }], "truncated": false }))
    );
    assert!(!wire.to_string().contains("SECRET-ANNOTATION-MARKER"));
}
