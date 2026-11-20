//! CS-31 red pass 2 (security-design review MED-1 / MED-2, G1) — character-set
//! rules for the strings of an UNTRUSTED `layout.json`
//! (openspec/changes/cs-31-layout/security-design-review.md, tasks.md "Red pass 2").
//! Frozen, READ-ONLY for the implementer. These pin only what the review
//! REQUIRES; every positive example is a shape the UI really produces.
//!
//! Why: a restored tab is focused and its `namespace` / `target` end up in a
//! kube request path; a hand-edited file must not be able to smuggle `..`, `?`,
//! `#`, control or bidi characters into it, nor into the map key.

use k8x_core::layout::{
    ActivitySeed, ContextLayout, Kind, LoadStatus, MAX_LAYOUT_NAME_CHARS, TabLayout, Zone,
    is_valid_layout_key, parse_layout_file, sanitize_layout,
};

/// Bidi / format characters the review names (U+202A-202E, U+2066-2069,
/// U+200E/F, U+2028/2029, U+FEFF).
const BIDI_AND_FORMAT: [char; 14] = [
    '\u{202A}', '\u{202B}', '\u{202C}', '\u{202D}', '\u{202E}', '\u{2066}', '\u{2067}', '\u{2068}',
    '\u{2069}', '\u{200E}', '\u{200F}', '\u{2028}', '\u{2029}', '\u{FEFF}',
];

fn tab(namespace: &str, target: &str) -> TabLayout {
    TabLayout {
        kind: Kind::Yaml,
        namespace: namespace.to_owned(),
        target: target.to_owned(),
        zone: Zone::Main,
        group: 0,
    }
}

fn seed(namespace: &str, target: &str) -> ActivitySeed {
    ActivitySeed {
        kind: Kind::Yaml,
        namespace: namespace.to_owned(),
        target: target.to_owned(),
    }
}

/// Run one tab through the file loader (JSON-escaped so every character gets in).
fn survives_load(namespace: &str, target: &str) -> bool {
    let json = serde_json::json!({
        "version": 1,
        "layouts": { "ctx": { "tabs": [
            { "kind": "yaml", "namespace": namespace, "target": target, "zone": "main", "group": 0 }
        ]}}
    })
    .to_string();
    let load = parse_layout_file(json.as_bytes());
    assert_eq!(load.status, LoadStatus::Ok, "one bad tab never fails the file");
    let kept = load.doc.layouts.get("ctx").map_or(0, |l| l.tabs.len());
    assert_eq!(kept + load.dropped_entries, 1, "kept or counted as dropped");
    kept == 1
}

/// Same tab through the UI-produced path.
fn survives_sanitize(namespace: &str, target: &str) -> bool {
    let layout = ContextLayout {
        tabs: vec![tab(namespace, target)],
        ..ContextLayout::default()
    };
    let (clean, dropped) = sanitize_layout(layout);
    assert_eq!(clean.tabs.len() + dropped, 1);
    clean.tabs.len() == 1
}

const GOOD_NAMESPACES: [&str; 5] = ["*", "web", "kube-system", "a", "team-1-prod"];
const GOOD_TARGETS: [&str; 4] = [
    "v1/pods",
    "apps/v1/deployments/api",
    "networking.k8s.io/v1/ingresses/web-1",
    "v1/services/my_svc.v2",
];

const BAD_NAMESPACES: [&str; 12] = [
    "..",
    "a/b",
    "../kube-system",
    "a?b",
    "a#b",
    "a\rb",
    "a\u{7f}b",
    "a\u{202E}b",
    "a b",
    "Web",
    "-web",
    "web-",
];

const BAD_TARGETS: [&str; 12] = [
    "../v1/pods",
    "v1/../pods",
    "v1/pods?watch=true",
    "v1/pods#frag",
    "v1/pods\r\nHost: evil",
    "v1/pods\u{7f}",
    "v1/pods\u{202E}",
    "v1/ pods",
    " v1/pods",
    "v1/pods ",
    "v1/pods\t",
    "v1/pods\u{0}",
];

// ---- MED-1: namespace / target ------------------------------------------------

#[test]
fn legitimate_namespaces_and_targets_survive_load_and_sanitize() {
    for ns in GOOD_NAMESPACES {
        for target in GOOD_TARGETS {
            assert!(survives_load(ns, target), "{ns:?} {target:?} must load");
            assert!(survives_sanitize(ns, target), "{ns:?} {target:?} must sanitize");
        }
    }
}

#[test]
fn a_hostile_namespace_drops_only_that_tab_on_load() {
    for bad in BAD_NAMESPACES {
        assert!(
            !survives_load(bad, "v1/pods"),
            "namespace {bad:?} must be dropped"
        );
    }
}

#[test]
fn a_hostile_target_drops_only_that_tab_on_load() {
    for bad in BAD_TARGETS {
        assert!(!survives_load("web", bad), "target {bad:?} must be dropped");
    }
}

#[test]
fn bidi_and_format_characters_are_rejected_in_namespace_and_target() {
    for c in BIDI_AND_FORMAT {
        let ns = format!("web{c}");
        let target = format!("v1/pods{c}");
        assert!(
            !survives_load(&ns, "v1/pods"),
            "namespace with U+{:04X}",
            c as u32
        );
        assert!(!survives_load("web", &target), "target with U+{:04X}", c as u32);
    }
}

#[test]
fn the_ui_path_applies_the_same_rules_as_the_file_path() {
    for bad in BAD_NAMESPACES {
        assert!(!survives_sanitize(bad, "v1/pods"), "sanitize namespace {bad:?}");
    }
    for bad in BAD_TARGETS {
        assert!(!survives_sanitize("web", bad), "sanitize target {bad:?}");
    }
}

#[test]
fn a_bad_tab_does_not_take_its_good_neighbours_with_it() {
    let json = serde_json::json!({
        "version": 1,
        "layouts": { "ctx": { "tabs": [
            { "kind": "workloads", "namespace": "*", "target": "v1/pods", "zone": "main", "group": 0 },
            { "kind": "yaml", "namespace": "..", "target": "v1/pods", "zone": "main", "group": 0 },
            { "kind": "yaml", "namespace": "web", "target": "v1/pods?x=1", "zone": "main", "group": 0 },
            { "kind": "resources", "namespace": "web", "target": "v1/services", "zone": "bottom", "group": 0 }
        ]}}
    })
    .to_string();
    let load = parse_layout_file(json.as_bytes());
    assert_eq!(load.status, LoadStatus::Ok);
    let kinds: Vec<Kind> = load.doc.layouts["ctx"].tabs.iter().map(|t| t.kind).collect();
    assert_eq!(kinds, [Kind::Workloads, Kind::Resources]);
    assert_eq!(load.dropped_entries, 2);
}

#[test]
fn activity_seed_validation_uses_the_same_grammar() {
    for ns in GOOD_NAMESPACES {
        for target in GOOD_TARGETS {
            assert!(
                ActivitySeed::validated(seed(ns, target)).is_ok(),
                "{ns:?} {target:?}"
            );
        }
    }
    for bad in BAD_NAMESPACES {
        assert!(
            ActivitySeed::validated(seed(bad, "v1/pods")).is_err(),
            "seed ns {bad:?}"
        );
    }
    for bad in BAD_TARGETS {
        assert!(
            ActivitySeed::validated(seed("web", bad)).is_err(),
            "seed target {bad:?}"
        );
    }
    for c in BIDI_AND_FORMAT {
        assert!(ActivitySeed::validated(seed(&format!("web{c}"), "v1/pods")).is_err());
        assert!(ActivitySeed::validated(seed("web", &format!("v1/pods{c}"))).is_err());
    }
}

// ---- MED-2: layout key ----------------------------------------------------------

#[test]
fn key_rejects_every_control_character_and_surrounding_whitespace() {
    for bad in [
        "a\rb",
        "a\u{7f}b",
        "a\u{85}b",
        "a\u{9f}b",
        "\u{0}",
        "a\u{1b}[31mb",
        " a",
        "a ",
        "\u{2003}a",
        "a\u{2003}",
        "a\u{3000}",
        "\u{a0}a",
    ] {
        assert!(!is_valid_layout_key(bad), "{bad:?} must be rejected");
    }
}

#[test]
fn key_rejects_bidi_and_format_characters_anywhere() {
    for c in BIDI_AND_FORMAT {
        for key in [format!("{c}prod"), format!("pr{c}od"), format!("prod{c}")] {
            assert!(!is_valid_layout_key(&key), "U+{:04X} in {key:?}", c as u32);
        }
    }
}

#[test]
fn key_keeps_slash_and_colon_for_eks_arns_and_gke_names() {
    for ok in [
        "arn:aws:eks:eu-west-1:123456789012:cluster/prod",
        "gke_my-project_europe-west1_prod",
        "user@example.com/cluster:443",
        "ctx.with.dots",
        "ünïcode-ctx",
    ] {
        assert!(is_valid_layout_key(ok), "{ok:?} must stay valid");
    }
}

#[test]
fn key_cap_is_in_bytes_not_chars() {
    let max_ascii = "a".repeat(MAX_LAYOUT_NAME_CHARS);
    assert!(is_valid_layout_key(&max_ascii));
    // 126 two-byte chars + 1 ASCII = 253 bytes: valid. One more char: 255 bytes.
    let at_cap = format!("{}a", "é".repeat((MAX_LAYOUT_NAME_CHARS - 1) / 2));
    assert_eq!(at_cap.len(), MAX_LAYOUT_NAME_CHARS);
    assert!(is_valid_layout_key(&at_cap));
    let over = "é".repeat(MAX_LAYOUT_NAME_CHARS / 2 + 1);
    assert!(over.chars().count() <= MAX_LAYOUT_NAME_CHARS && over.len() > MAX_LAYOUT_NAME_CHARS);
    assert!(
        !is_valid_layout_key(&over),
        "254 bytes, 127 chars: over the byte cap"
    );
}

#[test]
fn a_hostile_key_in_a_file_is_dropped_with_its_layout_but_not_the_file() {
    let mut layouts = serde_json::Map::new();
    layouts.insert(
        "prod".to_owned(),
        serde_json::json!({ "tabs": [
            { "kind": "workloads", "namespace": "*", "target": "v1/pods", "zone": "main", "group": 0 }
        ]}),
    );
    for hostile in ["ev\u{202E}il", "a\rb", "del\u{7f}", "bom\u{FEFF}", " lead"] {
        layouts.insert(hostile.to_owned(), serde_json::json!({}));
    }
    let json = serde_json::json!({ "version": 1, "layouts": layouts }).to_string();
    let load = parse_layout_file(json.as_bytes());
    assert_eq!(load.status, LoadStatus::Ok);
    let keys: Vec<&str> = load.doc.layouts.keys().map(String::as_str).collect();
    assert_eq!(keys, ["prod"]);
    assert_eq!(load.dropped_entries, 5);
}
