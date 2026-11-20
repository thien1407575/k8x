//! CS-31 slice 31-1 acceptance tests — layout document model + untrusted-load
//! validator (openspec/changes/cs-31-layout/design.md §2 — frozen, READ-ONLY
//! for the implementer). Contracts, not structure: invariants only.

use k8x_core::layout::{
    ContextLayout, FLEET_KEY, Kind, LAYOUT_VERSION, LayoutDoc, LoadFailure, LoadStatus,
    MAX_LAYOUT_FILE_BYTES, MAX_LAYOUT_KEYS, MAX_LAYOUT_NAME_CHARS, MAX_LAYOUT_TARGET_CHARS,
    MAX_TABS_PER_ZONE, Orientation, SPLIT_RATIO_MAX, SPLIT_RATIO_MIN, SplitLayout, TabLayout, Zone,
    is_valid_layout_key, parse_layout_file, persistable, sanitize_layout, serialize_layout_file,
    update_layout,
};

fn tab(kind: Kind, zone: Zone) -> TabLayout {
    TabLayout {
        kind,
        namespace: "*".to_owned(),
        target: "v1/pods".to_owned(),
        zone,
        group: 0,
    }
}

fn doc_with(key: &str, layout: ContextLayout) -> LayoutDoc {
    let mut doc = LayoutDoc::default();
    doc.layouts.insert(key.to_owned(), layout);
    doc
}

fn parse(json: &str) -> k8x_core::layout::LayoutLoad {
    parse_layout_file(json.as_bytes())
}

const GOOD: &str = r#"{"version":1,"layouts":{"prod-eu":{"bottomVisible":true,"rightVisible":false,
"split":{"orientation":"horizontal","ratio":500},
"tabs":[{"kind":"workloads","namespace":"*","target":"v1/pods","zone":"main","group":0},
{"kind":"yaml","namespace":"web","target":"apps/v1/deployments/api","zone":"main","group":1}]}}}"#;

// ---- names ----------------------------------------------------------------

#[test]
fn kind_and_zone_names_round_trip_and_unknown_is_rejected() {
    for name in [
        "overview",
        "workloads",
        "resources",
        "inspector",
        "yaml",
        "diff",
        "logs",
        "terminal",
        "sessions",
        "settings",
        "topology",
        "ai",
    ] {
        let kind = Kind::parse(name).unwrap_or_else(|| panic!("{name} must parse"));
        assert_eq!(kind.as_str(), name);
    }
    for bad in ["", "Logs", "pod", "../logs", "logs ", "left"] {
        assert!(Kind::parse(bad).is_none(), "{bad:?} must not parse as a kind");
    }
    for name in ["main", "bottom", "right"] {
        let zone = Zone::parse(name).unwrap_or_else(|| panic!("{name} must parse"));
        assert_eq!(zone.as_str(), name);
    }
    for bad in ["", "left", "Main", "main ", "floating"] {
        assert!(Zone::parse(bad).is_none(), "{bad:?} must not parse as a zone");
    }
}

#[test]
fn only_logs_and_terminal_are_session_kinds() {
    assert!(Kind::Logs.is_session());
    assert!(Kind::Terminal.is_session());
    for kind in [
        Kind::Workloads,
        Kind::Resources,
        Kind::Inspector,
        Kind::Yaml,
        Kind::Sessions,
        Kind::Overview,
    ] {
        assert!(!kind.is_session(), "{kind:?} is not a live session");
    }
}

#[test]
fn layout_keys_are_cluster_contexts_or_fleet_not_window_ids() {
    for ok in [
        "prod-eu",
        "arn:aws:eks:eu-west-1:123456789012:cluster/prod",
        "kind-kind",
        FLEET_KEY,
        "a",
    ] {
        assert!(is_valid_layout_key(ok), "{ok:?} must be a valid key");
    }
    let max = "a".repeat(MAX_LAYOUT_NAME_CHARS);
    assert!(is_valid_layout_key(&max));
    for bad in ["", " prod", "prod ", "a\nb", "a\u{0}b", "a\tb"] {
        assert!(!is_valid_layout_key(bad), "{bad:?} must be rejected");
    }
    assert!(!is_valid_layout_key(&"a".repeat(MAX_LAYOUT_NAME_CHARS + 1)));
}

// ---- persistence rule (DECISIONS #48) -------------------------------------

#[test]
fn only_pinned_tabs_outside_the_right_zone_persist() {
    assert!(persistable(Zone::Main, true), "main pins persist (#48)");
    assert!(persistable(Zone::Bottom, true));
    assert!(!persistable(Zone::Main, false), "unpinned tabs never persist");
    assert!(!persistable(Zone::Bottom, false));
    assert!(
        !persistable(Zone::Right, true),
        "Inspector (right-zone) pins are not saved (#48, CS-26 R-26-6)"
    );
    assert!(!persistable(Zone::Right, false));
}

#[test]
fn missing_or_invalid_fields_default_like_the_ts_side() {
    // Missing visibility / tabs => visible, no tabs, no split (TS `readVisible` = true).
    let load = parse(r#"{"version":1,"layouts":{"ctx":{}}}"#);
    let layout = &load.doc.layouts["ctx"];
    assert!(layout.bottom_visible && layout.right_visible);
    assert!(layout.split.is_none() && layout.tabs.is_empty());
    assert_eq!(load.dropped_entries, 0);
    // Non-boolean visibility => true; non-array tabs => empty, not counted.
    let odd = parse(r#"{"version":1,"layouts":{"ctx":{"bottomVisible":"no","rightVisible":0,"tabs":{}}}}"#);
    let layout = &odd.doc.layouts["ctx"];
    assert!(layout.bottom_visible && layout.right_visible && layout.tabs.is_empty());
    assert_eq!(odd.dropped_entries, 0);
    // A layout value that is not an object drops the key and counts it.
    let bad = parse(r#"{"version":1,"layouts":{"a":5,"b":[],"c":{"tabs":[]}}}"#);
    assert_eq!(bad.doc.layouts.keys().collect::<Vec<_>>(), ["c"]);
    assert_eq!(bad.dropped_entries, 2);
    // The programmatic default agrees.
    let d = ContextLayout::default();
    assert!(d.bottom_visible && d.right_visible && d.split.is_none() && d.tabs.is_empty());
}

// ---- load: the good path ---------------------------------------------------

#[test]
fn well_formed_file_loads_every_field() {
    let load = parse(GOOD);
    assert_eq!(load.status, LoadStatus::Ok);
    assert_eq!(load.dropped_entries, 0);
    assert_eq!(load.doc.version, LAYOUT_VERSION);
    let layout = load.doc.layouts.get("prod-eu").expect("context key is kept");
    assert!(layout.bottom_visible);
    assert!(!layout.right_visible);
    assert_eq!(
        layout.split,
        Some(SplitLayout {
            orientation: Orientation::Horizontal,
            ratio: 500
        })
    );
    assert_eq!(layout.tabs.len(), 2);
    assert_eq!(layout.tabs[1].kind, Kind::Yaml);
    assert_eq!(layout.tabs[1].group, 1);
    assert_eq!(layout.tabs[1].namespace, "web");
}

#[test]
fn serialize_then_parse_is_lossless() {
    let layout = ContextLayout {
        bottom_visible: false,
        right_visible: true,
        split: Some(SplitLayout {
            orientation: Orientation::Vertical,
            ratio: 350,
        }),
        tabs: vec![
            tab(Kind::Workloads, Zone::Main),
            TabLayout {
                group: 1,
                ..tab(Kind::Yaml, Zone::Main)
            },
        ],
    };
    let doc = doc_with("ctx-a", layout);
    let bytes = serialize_layout_file(&doc).expect("small doc serializes");
    assert!(!bytes.is_empty());
    assert!(bytes.len() <= MAX_LAYOUT_FILE_BYTES);
    let back = parse_layout_file(&bytes);
    assert_eq!(back.status, LoadStatus::Ok);
    assert_eq!(back.doc, doc);
}

#[test]
fn serialized_file_holds_only_whitelisted_fields() {
    let doc = doc_with(
        "ctx-a",
        ContextLayout {
            tabs: vec![tab(Kind::Workloads, Zone::Main)],
            ..ContextLayout::default()
        },
    );
    let text = String::from_utf8(serialize_layout_file(&doc).expect("serializes")).expect("utf-8");
    let value: serde_json::Value = serde_json::from_str(&text).expect("valid json");
    let obj = value.as_object().expect("object");
    let mut top: Vec<&str> = obj.keys().map(String::as_str).collect();
    top.sort_unstable();
    assert_eq!(top, ["layouts", "version"]);
    let entry = &obj["layouts"]["ctx-a"];
    for key in entry.as_object().expect("entry object").keys() {
        assert!(
            ["bottomVisible", "rightVisible", "split", "tabs"].contains(&key.as_str()),
            "unexpected persisted field {key}"
        );
    }
    for key in entry["tabs"][0].as_object().expect("tab object").keys() {
        assert!(
            ["kind", "namespace", "target", "zone", "group"].contains(&key.as_str()),
            "unexpected persisted tab field {key} (no route/filter/session/clusterId)"
        );
    }
}

// ---- load: untrusted input -------------------------------------------------

#[test]
fn oversize_file_falls_back_to_default() {
    let mut text = String::from(r#"{"version":1,"layouts":{},"pad":""#);
    text.push_str(&"x".repeat(MAX_LAYOUT_FILE_BYTES));
    text.push_str("\"}");
    let load = parse(&text);
    assert_eq!(load.status, LoadStatus::Defaulted(LoadFailure::TooLarge));
    assert_eq!(load.doc, LayoutDoc::default());
}

#[test]
fn garbage_and_wrong_shapes_fall_back_to_default_never_panic() {
    let cases: [(&[u8], LoadFailure); 8] = [
        (b"", LoadFailure::NotJson),
        (b"not json", LoadFailure::NotJson),
        (b"\xff\xfe\x00", LoadFailure::NotJson),
        (b"[]", LoadFailure::BadShape),
        (b"null", LoadFailure::BadShape),
        (br#"{"version":1}"#, LoadFailure::BadShape),
        (br#"{"version":1,"layouts":[]}"#, LoadFailure::BadShape),
        (br#"{"version":"1","layouts":{}}"#, LoadFailure::BadShape),
    ];
    for (bytes, failure) in cases {
        let load = parse_layout_file(bytes);
        assert_eq!(
            load.status,
            LoadStatus::Defaulted(failure),
            "input {:?}",
            String::from_utf8_lossy(bytes)
        );
        assert_eq!(load.doc, LayoutDoc::default());
    }
}

#[test]
fn deeply_nested_input_does_not_crash() {
    let text = format!("{}{}", "[".repeat(5000), "]".repeat(5000));
    let load = parse(&text);
    assert!(matches!(load.status, LoadStatus::Defaulted(_)));
    assert_eq!(load.doc, LayoutDoc::default());
}

#[test]
fn newer_version_is_default_and_flagged_read_only() {
    let load = parse(r#"{"version":2,"layouts":{"a":{"tabs":[]}}}"#);
    assert_eq!(load.status, LoadStatus::NewerVersion);
    assert_eq!(load.doc, LayoutDoc::default());
}

#[test]
fn unknown_kind_zone_and_overlong_strings_are_dropped_one_by_one() {
    let long_target = "t".repeat(MAX_LAYOUT_TARGET_CHARS + 1);
    let long_ns = "n".repeat(MAX_LAYOUT_NAME_CHARS + 1);
    let json = format!(
        r#"{{"version":1,"layouts":{{"ctx":{{"tabs":[
{{"kind":"workloads","namespace":"*","target":"v1/pods","zone":"main","group":0}},
{{"kind":"rootkit","namespace":"*","target":"v1/pods","zone":"main","group":0}},
{{"kind":"yaml","namespace":"*","target":"v1/pods","zone":"floating","group":0}},
{{"kind":"yaml","namespace":"*","target":"{long_target}","zone":"main","group":0}},
{{"kind":"yaml","namespace":"{long_ns}","target":"v1/pods","zone":"main","group":0}},
{{"kind":"yaml","namespace":"","target":"v1/pods","zone":"main","group":0}},
{{"kind":7,"namespace":"*","target":"v1/pods","zone":"main","group":0}},
"junk",
{{"kind":"resources","namespace":"web","target":"v1/services","zone":"bottom","group":0}}]}}}}}}"#
    );
    let load = parse(&json);
    assert_eq!(load.status, LoadStatus::Ok);
    let layout = &load.doc.layouts["ctx"];
    let kinds: Vec<Kind> = layout.tabs.iter().map(|t| t.kind).collect();
    assert_eq!(kinds, [Kind::Workloads, Kind::Resources]);
    assert_eq!(load.dropped_entries, 7);
}

#[test]
fn right_zone_tabs_in_a_hand_edited_file_are_dropped() {
    let json = r#"{"version":1,"layouts":{"ctx":{"tabs":[
{"kind":"inspector","namespace":"web","target":"v1/pods/p","zone":"right","group":0},
{"kind":"yaml","namespace":"web","target":"v1/pods/q","zone":"right","group":0},
{"kind":"inspector","namespace":"web","target":"v1/pods/r","zone":"main","group":0}]}}}"#;
    let load = parse(json);
    let tabs = &load.doc.layouts["ctx"].tabs;
    // Rule is zone-based (#48 / CS-26 R-26-6): both right-zone tabs go, whatever the kind.
    assert_eq!(tabs.len(), 1);
    assert_eq!(tabs[0].zone, Zone::Main);
    assert_eq!(load.dropped_entries, 2);
}

#[test]
fn per_zone_tab_cap_is_enforced_and_overflow_counts_as_dropped() {
    let tabs: Vec<String> = (0..MAX_TABS_PER_ZONE + 5)
        .map(|i| {
            format!(r#"{{"kind":"yaml","namespace":"*","target":"v1/pods/p{i}","zone":"bottom","group":0}}"#)
        })
        .collect();
    let json = format!(
        r#"{{"version":1,"layouts":{{"ctx":{{"tabs":[{}]}}}}}}"#,
        tabs.join(",")
    );
    let load = parse(&json);
    assert_eq!(load.doc.layouts["ctx"].tabs.len(), MAX_TABS_PER_ZONE);
    assert_eq!(load.dropped_entries, 5);
}

#[test]
fn layout_key_cap_and_invalid_keys_are_dropped() {
    let mut entries: Vec<String> = (0..MAX_LAYOUT_KEYS + 3)
        .map(|i| format!(r#""ctx-{i:03}":{{"tabs":[]}}"#))
        .collect();
    entries.push(r#"" bad":{"tabs":[]}"#.to_owned());
    let json = format!(r#"{{"version":1,"layouts":{{{}}}}}"#, entries.join(","));
    let load = parse(&json);
    assert_eq!(load.status, LoadStatus::Ok);
    assert!(load.doc.layouts.len() <= MAX_LAYOUT_KEYS);
    assert!(!load.doc.layouts.contains_key(" bad"));
    assert!(load.dropped_entries >= 4);
}

#[test]
fn split_ratio_is_clamped_and_group_is_normalised() {
    let json = r#"{"version":1,"layouts":{"ctx":{
"split":{"orientation":"vertical","ratio":5},
"tabs":[
{"kind":"workloads","namespace":"*","target":"v1/pods","zone":"main","group":1},
{"kind":"yaml","namespace":"*","target":"v1/pods/p","zone":"bottom","group":1},
{"kind":"yaml","namespace":"*","target":"v1/pods/q","zone":"main","group":9}]}}}"#;
    let layout = parse(json).doc.layouts.remove("ctx").expect("kept");
    assert_eq!(layout.split.expect("split kept").ratio, SPLIT_RATIO_MIN);
    assert_eq!(layout.tabs[0].group, 1, "valid secondary group survives in main");
    assert_eq!(layout.tabs[1].group, 0, "group is 0 outside main");
    assert!(layout.tabs.iter().all(|t| t.group <= 1), "group is always 0 or 1");

    let high = parse(
        r#"{"version":1,"layouts":{"c":{"split":{"orientation":"horizontal","ratio":60000},"tabs":[]}}}"#,
    );
    assert_eq!(high.doc.layouts["c"].split.expect("split").ratio, SPLIT_RATIO_MAX);
}

#[test]
fn groups_without_a_split_collapse_to_the_primary_group() {
    let json = r#"{"version":1,"layouts":{"ctx":{"tabs":[
{"kind":"workloads","namespace":"*","target":"v1/pods","zone":"main","group":1}]}}}"#;
    let layout = &parse(json).doc.layouts["ctx"];
    assert!(layout.split.is_none());
    assert_eq!(layout.tabs[0].group, 0);
}

#[test]
fn unknown_split_orientation_drops_the_split_not_the_layout() {
    let json = r#"{"version":1,"layouts":{"ctx":{"split":{"orientation":"diagonal","ratio":500},"tabs":[
{"kind":"workloads","namespace":"*","target":"v1/pods","zone":"main","group":0}]}}}"#;
    let layout = &parse(json).doc.layouts["ctx"];
    assert!(layout.split.is_none());
    assert_eq!(layout.tabs.len(), 1);
}

// ---- save path ---------------------------------------------------------------

#[test]
fn update_layout_replaces_only_the_named_key() {
    let mut doc = LayoutDoc::default();
    update_layout(
        &mut doc,
        "ctx-a",
        ContextLayout {
            tabs: vec![tab(Kind::Workloads, Zone::Main)],
            ..Default::default()
        },
    )
    .expect("valid key");
    update_layout(&mut doc, "ctx-b", ContextLayout::default()).expect("valid key");
    update_layout(
        &mut doc,
        "ctx-a",
        ContextLayout {
            right_visible: true,
            ..Default::default()
        },
    )
    .expect("valid key");
    assert_eq!(doc.layouts.len(), 2);
    assert!(doc.layouts["ctx-a"].right_visible);
    assert!(
        doc.layouts["ctx-a"].tabs.is_empty(),
        "the entry is replaced, not merged"
    );
    assert!(doc.layouts.contains_key("ctx-b"));
}

#[test]
fn update_layout_rejects_bad_keys_and_the_key_cap_without_touching_the_doc() {
    let mut doc = LayoutDoc::default();
    assert!(update_layout(&mut doc, "", ContextLayout::default()).is_err());
    assert!(update_layout(&mut doc, "a\nb", ContextLayout::default()).is_err());
    assert!(doc.layouts.is_empty());
    for i in 0..MAX_LAYOUT_KEYS {
        update_layout(&mut doc, &format!("ctx-{i}"), ContextLayout::default()).expect("below the cap");
    }
    assert!(update_layout(&mut doc, "one-too-many", ContextLayout::default()).is_err());
    assert_eq!(doc.layouts.len(), MAX_LAYOUT_KEYS);
    // Updating an existing key at the cap is still fine.
    update_layout(
        &mut doc,
        "ctx-0",
        ContextLayout {
            right_visible: true,
            ..Default::default()
        },
    )
    .expect("existing key");
}

#[test]
fn sanitize_drops_unpersistable_and_invalid_tabs_and_counts_them() {
    let layout = ContextLayout {
        tabs: vec![
            tab(Kind::Workloads, Zone::Main),
            tab(Kind::Inspector, Zone::Right),
            TabLayout {
                namespace: String::new(),
                ..tab(Kind::Yaml, Zone::Main)
            },
            TabLayout {
                target: "t".repeat(MAX_LAYOUT_TARGET_CHARS + 1),
                ..tab(Kind::Yaml, Zone::Main)
            },
            TabLayout {
                group: 1,
                ..tab(Kind::Yaml, Zone::Bottom)
            },
        ],
        split: Some(SplitLayout {
            orientation: Orientation::Horizontal,
            ratio: 9999,
        }),
        ..Default::default()
    };
    let (clean, dropped) = sanitize_layout(layout);
    assert_eq!(dropped, 3);
    assert_eq!(clean.tabs.len(), 2);
    assert_eq!(clean.tabs[0].kind, Kind::Workloads);
    assert_eq!(clean.tabs[1].group, 0, "group forced to 0 outside main");
    assert_eq!(clean.split.expect("split kept").ratio, SPLIT_RATIO_MAX);
}

#[test]
fn serialize_refuses_a_document_over_the_byte_cap() {
    let mut doc = LayoutDoc::default();
    for i in 0..MAX_LAYOUT_KEYS {
        let tabs = (0..MAX_TABS_PER_ZONE)
            .map(|n| TabLayout {
                target: format!("{}-{i}-{n}", "t".repeat(MAX_LAYOUT_TARGET_CHARS - 10)),
                ..tab(Kind::Yaml, Zone::Main)
            })
            .collect();
        // Bypass update_layout on purpose: a hand-built oversize doc.
        doc.layouts.insert(
            format!("ctx-{i}"),
            ContextLayout {
                tabs,
                ..Default::default()
            },
        );
    }
    assert!(
        serialize_layout_file(&doc).is_err(),
        "output must never exceed MAX_LAYOUT_FILE_BYTES"
    );
}

#[test]
fn errors_are_static_and_never_echo_the_input() {
    let mut doc = LayoutDoc::default();
    let secret_key = "tok-SECRET-key\n";
    let err = update_layout(&mut doc, secret_key, ContextLayout::default()).expect_err("bad key");
    let text = format!("{err} {err:?}");
    assert!(!text.contains("SECRET"), "error leaked the key: {text}");
}
