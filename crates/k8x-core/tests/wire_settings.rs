//! CS-07 wire-contract test — `config-changed` event payload
//! (openspec/changes/cs-07-settings/design.md §3.2).
//!
//! Lives in `k8x-core` because `k8x-app` cannot have test targets on Windows
//! (tauri-apps/tauri#14580). Store logic is pinned by
//! `crates/k8x-config/tests/settings.rs`.

use k8x_app_lib::settings::ConfigChanged;
use k8x_config::settings::{SettingKey, SettingsPatch, SettingsSnapshot, parse_settings};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

#[test]
fn config_changed_carries_touched_keys_and_the_full_snapshot() {
    assert_specta_type::<ConfigChanged>();
    let value = serde_json::to_value(ConfigChanged {
        keys: vec![SettingKey::TableDensity],
        snapshot: SettingsSnapshot::defaults(),
    })
    .expect("test-only");
    assert_eq!(
        value,
        serde_json::json!({
            "keys": ["table.density"],
            "snapshot": {
                "values": {
                    "workbenchTheme": "auto",
                    "tableDensity": "compact",
                    "confirmTypedDelete": true,
                    "windowOnClusterSwitch": "newWindow",
                    "workbenchGroupColors": {},
                    "workbenchSideBarPinned": true,
                    "workbenchPanelPinned": true,
                    "workbenchAuxBarPinned": true,
                    "terminalWindowsShell": "powershell",
                    "inspectorPodLayout": "sections",
                    "inspectorRememberCollapsed": true,
                    "inspectorWidth": 400,
                    "inspectorServiceEndpoints": true,
                    "inspectorSectionShortcuts": false,
                    "inspectorPodRawJson": false,
                    "inspectorKeepDeletedSnapshot": true,
                    "tableSortCycle": "threeState",
                    "tableConfirmTypeThreshold": 10,
                    "tableHiddenRowsOnFilter": "unselect",
                    "tableRowMenuHover": "hover"
                },
                "modified": [],
                "warnings": [],
                "writable": true
            }
        })
    );
}

// CS-34-2 [red] — `inspector.*` keys (openspec/changes/cs-34-inspector-ux/design.md §34-2).
// Pinned through the wire shape only, so these compile before the keys exist.

#[test]
fn inspector_keys_in_the_settings_file_are_applied_and_marked_modified() {
    let snap = parse_settings(
        r#"{ "inspector.podLayout": "tabs", "inspector.width": 512,
             "inspector.serviceEndpoints": false, "inspector.keepDeletedSnapshot": false }"#,
    );
    let v = serde_json::to_value(&snap).expect("test-only");
    assert_eq!(v["values"]["inspectorPodLayout"], json!("tabs"));
    assert_eq!(v["values"]["inspectorWidth"], json!(512));
    assert_eq!(v["values"]["inspectorServiceEndpoints"], json!(false));
    assert_eq!(v["values"]["inspectorKeepDeletedSnapshot"], json!(false));
    assert_eq!(
        v["modified"],
        json!([
            "inspector.podLayout",
            "inspector.width",
            "inspector.serviceEndpoints",
            "inspector.keepDeletedSnapshot"
        ]),
        "SettingKey::ALL order"
    );
    assert_eq!(v["warnings"], json!([]));
}

#[test]
fn inspector_width_outside_the_range_in_the_file_falls_back_with_a_warning() {
    for bad in ["900", "319", "641", "400.5", "\"wide\"", "-1"] {
        let snap = parse_settings(&format!(r#"{{ "inspector.width": {bad} }}"#));
        let v = serde_json::to_value(&snap).expect("test-only");
        assert_eq!(v["values"]["inspectorWidth"], json!(400), "{bad}");
        assert_eq!(v["modified"], json!([]), "{bad}");
        assert_eq!(
            v["warnings"],
            json!([{ "kind": "invalidValue", "key": "inspector.width" }]),
            "{bad}"
        );
    }
    for edge in [320, 640] {
        let snap = parse_settings(&format!(r#"{{ "inspector.width": {edge} }}"#));
        let v = serde_json::to_value(&snap).expect("test-only");
        assert_eq!(v["values"]["inspectorWidth"], json!(edge));
    }
}

#[test]
fn inspector_patch_accepts_valid_values_only() {
    let ok: SettingsPatch = serde_json::from_value(json!({
        "inspectorPodLayout": "tabs",
        "inspectorRememberCollapsed": false,
        "inspectorWidth": 512,
        "inspectorServiceEndpoints": false,
        "inspectorSectionShortcuts": true,
        "inspectorPodRawJson": true,
        "inspectorKeepDeletedSnapshot": false
    }))
    .expect("valid inspector patch");
    let keys: Vec<&str> = ok.keys().iter().map(|k| k.as_str()).collect();
    assert_eq!(
        keys,
        vec![
            "inspector.podLayout",
            "inspector.rememberCollapsed",
            "inspector.width",
            "inspector.serviceEndpoints",
            "inspector.sectionShortcuts",
            "inspector.podRawJson",
            "inspector.keepDeletedSnapshot"
        ]
    );
    let v = serde_json::to_value(ok).expect("test-only");
    assert_eq!(v["inspectorWidth"], json!(512));
    assert_eq!(v["inspectorPodLayout"], json!("tabs"));

    for bad in [
        json!({ "inspectorWidth": 100 }),
        json!({ "inspectorWidth": 641 }),
        json!({ "inspectorWidth": 400.5 }),
        json!({ "inspectorWidth": "400" }),
        json!({ "inspectorPodLayout": "grid" }),
        json!({ "inspectorRememberCollapsed": "true" }),
        json!({ "inspectorSectionShortcuts": 1 }),
    ] {
        assert!(
            serde_json::from_value::<SettingsPatch>(bad.clone()).is_err(),
            "must reject {bad}"
        );
    }
}
