//! CS-31 slice 31-2 acceptance tests (IA-31-2-a, Opus ruling 2026-11-20;
//! design.md §4 wire types + LOW-2 settings-dir pin). Planner-owned:
//! READ-ONLY for the implementer.
//!
//! `k8x-core` has `k8x-app` as a dev-dependency, so the wire types and the
//! conversion helpers of `crates/k8x-app/src/layout.rs` are exercised here
//! (`k8x-app` itself has no test targets, tauri#14580). RED against the
//! stubs: the conversion helpers return wrong values and the commands /
//! disk glue are not written yet. The serde-shape tests pin the frozen wire
//! format and pass as soon as the (final) wire types compile.

use std::fs;
use std::path::{Path, PathBuf};

use k8x_app_lib::layout::{
    LayoutRole, LayoutStatus, LayoutView, SaveOutcome, WireLayout, WireSeed, WireSplit, WireTab,
    layout_from_wire, layout_status, save_refusal, seed_from_wire, wire_from_layout, wire_from_seed,
};
use k8x_core::layout::{
    ActivitySeed, ContextLayout, Kind, LoadFailure, LoadStatus, Orientation, SaveDecision, SplitLayout,
    TabLayout, Zone,
};
use serde_json::json;

fn app_src() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("k8x-app")
        .join("src")
}

/// Source with whole-line and trailing `//` comments removed.
fn code_of(path: &Path) -> String {
    fs::read_to_string(path)
        .unwrap_or_else(|_| panic!("{} must exist (CS-31 31-2)", path.display()))
        .replace("\r\n", "\n")
        .lines()
        .map(|l| match l.find("//") {
            Some(i) if !l[..i].contains('"') => &l[..i],
            _ => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn app_layout() -> String {
    code_of(&app_src().join("layout.rs"))
}

/// Header of `fn <name>(` up to the opening `{`.
fn sig_of(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code
        .find(&needle)
        .unwrap_or_else(|| panic!("`{needle}` not found"));
    let rest = &code[start..];
    rest[..rest.find('{').unwrap_or(rest.len())].to_owned()
}

fn tab(kind: Kind, zone: Zone, group: u8, target: &str) -> TabLayout {
    TabLayout {
        kind,
        namespace: "*".to_owned(),
        target: target.to_owned(),
        zone,
        group,
    }
}

fn sample() -> ContextLayout {
    ContextLayout {
        bottom_visible: false,
        right_visible: true,
        split: Some(SplitLayout {
            orientation: Orientation::Vertical,
            ratio: 300,
        }),
        tabs: vec![
            tab(Kind::Workloads, Zone::Main, 0, "v1/pods"),
            tab(Kind::Yaml, Zone::Main, 1, "apps/v1/deployments"),
            tab(Kind::Overview, Zone::Bottom, 0, "cluster"),
        ],
    }
}

// ---- conversions ------------------------------------------------------------------------

#[test]
fn wire_types_round_trip_core_types() {
    let core = sample();
    let wire = wire_from_layout(&core);
    assert!(!wire.bottom_visible && wire.right_visible);
    assert_eq!(wire.tabs.len(), 3);
    let first = &wire.tabs[0];
    assert_eq!(
        (first.kind.as_str(), first.zone.as_str(), first.group),
        ("workloads", "main", 0)
    );
    assert_eq!(wire.tabs[2].zone, "bottom");
    let split = wire.split.as_ref().expect("split on the wire");
    assert_eq!((split.orientation.as_str(), split.ratio), ("vertical", 300));

    let (back, dropped) = layout_from_wire(wire);
    assert_eq!(dropped, 0);
    assert_eq!(back, core, "core -> wire -> core is lossless for a valid layout");

    let seed = ActivitySeed {
        kind: Kind::Inspector,
        namespace: "kube-system".to_owned(),
        target: "v1/configmaps".to_owned(),
    };
    let wire_seed = wire_from_seed(&seed);
    assert_eq!(wire_seed.kind, "inspector");
    assert_eq!(seed_from_wire(wire_seed), Ok(seed));
}

#[test]
fn untrusted_wire_layouts_are_filtered_and_counted() {
    let good = WireTab {
        kind: "workloads".to_owned(),
        namespace: "*".to_owned(),
        target: "v1/pods".to_owned(),
        zone: "main".to_owned(),
        group: 0,
    };
    let unknown_kind = WireTab {
        kind: "pods".to_owned(),
        ..good.clone()
    };
    let unknown_zone = WireTab {
        zone: "left".to_owned(),
        ..good.clone()
    };
    let right_zone = WireTab {
        zone: "right".to_owned(),
        ..good.clone()
    };
    let bad_target = WireTab {
        target: "../etc".to_owned(),
        ..good.clone()
    };
    let wire = WireLayout {
        bottom_visible: true,
        right_visible: true,
        split: Some(WireSplit {
            orientation: "diagonal".to_owned(),
            ratio: 500,
        }),
        tabs: vec![good, unknown_kind, unknown_zone, right_zone, bad_target],
    };
    let (layout, dropped) = layout_from_wire(wire);
    assert_eq!(layout.tabs.len(), 1, "only the valid main tab survives");
    assert_eq!(layout.tabs[0].kind, Kind::Workloads);
    assert_eq!(layout.split, None, "unknown orientation drops the split");
    assert_eq!(dropped, 4, "dropped = rejected tabs (the split is not a tab)");

    let clamped = WireLayout {
        bottom_visible: true,
        right_visible: true,
        split: Some(WireSplit {
            orientation: "horizontal".to_owned(),
            ratio: 999,
        }),
        tabs: Vec::new(),
    };
    let (layout, dropped) = layout_from_wire(clamped);
    assert_eq!(dropped, 0);
    assert_eq!(
        layout.split.map(|s| (s.orientation, s.ratio)),
        Some((Orientation::Horizontal, 800)),
        "sanitize_layout clamps the ratio"
    );
}

#[test]
fn load_status_and_save_refusals_map_to_the_frozen_wire_values() {
    assert!(layout_status(LoadStatus::Ok) == LayoutStatus::Ok);
    assert!(layout_status(LoadStatus::Defaulted(LoadFailure::NotJson)) == LayoutStatus::Defaulted);
    assert!(layout_status(LoadStatus::NewerVersion) == LayoutStatus::ReadOnly);

    assert!(save_refusal(SaveDecision::Allowed).is_none());
    for (decision, reason) in [
        (SaveDecision::Unbound, "unbound"),
        (SaveDecision::ReadOnly, "readOnly"),
        (SaveDecision::NotOwner, "notOwner"),
    ] {
        let outcome = save_refusal(decision).expect("a refusal is a no-op outcome");
        assert!(!outcome.saved, "{reason}");
        assert_eq!(outcome.reason.as_deref(), Some(reason));
    }
}

// ---- serde shape (frozen wire format; green once the types compile) ---------------------

#[test]
fn wire_json_shape_is_camel_case_with_string_enums() {
    let view = LayoutView {
        role: LayoutRole::Popout,
        status: LayoutStatus::ReadOnly,
        layout: Some(WireLayout {
            bottom_visible: true,
            right_visible: false,
            split: None,
            tabs: Vec::new(),
        }),
        dropped: 2,
        generation: 7,
    };
    let value = serde_json::to_value(&view).expect("serialize view");
    assert_eq!(
        value,
        json!({
            "role": "popout",
            "status": "readOnly",
            "layout": { "bottomVisible": true, "rightVisible": false, "split": null, "tabs": [] },
            "dropped": 2,
            "generation": 7
        })
    );
    let primary = serde_json::to_value(LayoutRole::Primary).expect("role");
    assert_eq!(primary, json!("primary"));
    let outcome = SaveOutcome {
        saved: false,
        reason: Some("notOwner".to_owned()),
    };
    assert_eq!(
        serde_json::to_value(&outcome).expect("outcome"),
        json!({ "saved": false, "reason": "notOwner" })
    );
}

#[test]
fn pop_out_response_carries_no_label() {
    // The seed is the only pop-out / re-dock payload: exactly 3 keys, none of
    // them a window label or a cluster.
    let seed = WireSeed {
        kind: "workloads".to_owned(),
        namespace: "*".to_owned(),
        target: "v1/pods".to_owned(),
    };
    let value = serde_json::to_value(&seed).expect("seed");
    let keys: Vec<&str> = value
        .as_object()
        .expect("object")
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(keys, vec!["kind", "namespace", "target"]);

    // Neither the command nor the window.rs builder hands a label back.
    let code = app_layout();
    for name in ["layout_pop_out", "layout_redock"] {
        let sig = sig_of(&code, name);
        assert!(
            sig.trim_end().ends_with("-> Result<(), IpcError>"),
            "{name} returns nothing to the webview: {sig}"
        );
    }
    let window = code_of(&app_src().join("window.rs"));
    let build = sig_of(&window, "build_popout_window");
    assert!(
        build.trim_end().ends_with("-> Result<(), IpcError>"),
        "build_popout_window keeps the label in Rust: {build}"
    );
}

// ---- LOW-2: the layout directory comes only from settings_dir() --------------------------

#[test]
fn layout_dir_comes_only_from_settings_dir() {
    let code = app_layout();
    assert!(
        code.contains("settings_dir(&SettingsDirEnv::from_process())"),
        "layout.rs resolves its directory with settings_dir(&SettingsDirEnv::from_process())"
    );
    for banned in [
        "env::var",
        "var_os",
        "home_dir",
        "current_dir",
        "temp_dir",
        "PathBuf::from",
        "SettingsDirEnv {",
        "data_dir",
        "config_dir",
        "path()",
    ] {
        assert!(
            !code.contains(banned),
            "layout.rs: `{banned}` - the layout dir comes only from settings_dir()"
        );
    }
    for call in ["read_layout_bytes(", "write_layout_bytes("] {
        let mut seen = 0;
        let mut rest = code.as_str();
        while let Some(at) = rest.find(call) {
            let after = &rest[at + call.len()..];
            let end = after.find([',', ')']).unwrap_or(after.len());
            let dir_arg = after[..end].to_lowercase();
            for banned in [
                "seed", "key", "label", "window", "cluster", "wire", "join", "format!",
            ] {
                assert!(
                    !dir_arg.contains(banned),
                    "{call}: dir argument `{dir_arg}` must be the settings_dir() result"
                );
            }
            seen += 1;
            rest = after;
        }
        assert!(seen >= 1, "layout.rs calls {call}");
    }
    for entry in fs::read_dir(app_src()).expect("k8x-app/src") {
        let path = entry.expect("dir entry").path();
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned());
        if path.extension().is_some_and(|e| e == "rs") && name.as_deref() != Some("layout.rs") {
            let other = code_of(&path);
            for call in ["read_layout_bytes(", "write_layout_bytes("] {
                assert!(
                    !other.contains(call),
                    "{}: `{call}` only in layout.rs",
                    path.display()
                );
            }
        }
    }
}
