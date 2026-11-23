//! CS-07 wire-contract test — `config-changed` event payload
//! (openspec/changes/cs-07-settings/design.md §3.2).
//!
//! Lives in `k8x-core` because `k8x-app` cannot have test targets on Windows
//! (tauri-apps/tauri#14580). Store logic is pinned by
//! `crates/k8x-config/tests/settings.rs`.

use k8x_app_lib::settings::ConfigChanged;
use k8x_config::settings::{SettingKey, SettingsSnapshot};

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
