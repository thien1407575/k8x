//! CS-35-7a acceptance tests: the four `table.*` list-UX settings (Zone A).
//!
//! Spec: `openspec/changes/cs-35-resource-list-ux/design.md` section 7a (frozen
//! wire values). Planner-owned, READ-ONLY for the implementer. Written against
//! the wire/JSON form so the file compiles before the new types exist (red at
//! runtime, never a compile error).
//!
//! `table.density` already exists and is NOT part of this change.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_config::load_jsonc;
use k8x_config::settings::{
    SETTINGS_FILE_NAME, SettingKey, Settings, SettingsPatch, SettingsStore, SettingsWarning, parse_settings,
};
use serde_json::{Value, json};

/// (setting key, patch/wire field, default, a non-default valid value)
fn table_settings() -> Vec<(&'static str, &'static str, Value, Value)> {
    vec![
        (
            "table.sortCycle",
            "tableSortCycle",
            json!("threeState"),
            json!("twoState"),
        ),
        (
            "table.confirmTypeThreshold",
            "tableConfirmTypeThreshold",
            json!(10),
            json!(25),
        ),
        (
            "table.hiddenRowsOnFilter",
            "tableHiddenRowsOnFilter",
            json!("unselect"),
            json!("keep"),
        ),
        (
            "table.rowMenuHover",
            "tableRowMenuHover",
            json!("hover"),
            json!("always"),
        ),
    ]
}

static NEXT: AtomicU32 = AtomicU32::new(0);

struct TempDir(PathBuf);
impl TempDir {
    fn new() -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs35-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).expect("test-only: mkdir");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&p, fs::Permissions::from_mode(0o700)).expect("test-only: chmod");
        }
        TempDir(p)
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn cs35_keys_parse_and_are_appended_after_the_existing_nine() {
    // Merge ruling R-M-35-1: CS-34-2 landed 7 inspector.* keys first, so the
    // table.* keys are now appended after 16 keys (20 total). Intent unchanged:
    // the four table.* keys are the tail, in this order.
    assert_eq!(SettingKey::ALL.len(), 20);
    let tail: Vec<&str> = SettingKey::ALL.iter().skip(16).map(|k| k.as_str()).collect();
    assert_eq!(
        tail,
        [
            "table.sortCycle",
            "table.confirmTypeThreshold",
            "table.hiddenRowsOnFilter",
            "table.rowMenuHover"
        ]
    );
    for (key, ..) in table_settings() {
        let parsed = SettingKey::parse(key).unwrap_or_else(|| panic!("{key} must parse"));
        assert_eq!(parsed.as_str(), key);
    }
    // Lookalikes stay unknown (exact match only).
    for bad in [
        "table.sortcycle",
        "table.sort",
        "table.rowMenu",
        "table.confirmTypeThreshold ",
    ] {
        assert_eq!(SettingKey::parse(bad), None, "{bad}");
    }
    // `table.density` is untouched.
    assert_eq!(SettingKey::ALL.get(1).map(|k| k.as_str()), Some("table.density"));
}

#[test]
fn cs35_defaults_are_the_recommendations() {
    let wire = serde_json::to_value(Settings::default()).expect("test-only");
    for (_, field, default, _) in table_settings() {
        assert_eq!(wire[field], default, "{field}");
    }
    assert_eq!(wire["tableDensity"], json!("compact"));
}

#[test]
fn cs35_patch_accepts_each_valid_value_and_reports_the_key() {
    for (key, field, default, other) in table_settings() {
        for v in [default, other] {
            let p: SettingsPatch = serde_json::from_value(json!({ field: v.clone() }))
                .unwrap_or_else(|e| panic!("{field}: {e}"));
            let keys: Vec<&str> = p.keys().iter().map(|k| k.as_str()).collect();
            assert_eq!(keys, [key], "{field}");
            assert_eq!(serde_json::to_value(p).expect("test-only")[field], v, "{field}");
        }
    }
}

#[test]
fn cs35_patch_rejects_wrong_types_unknown_enum_values_and_dotted_names() {
    let bad: [(&str, Value); 12] = [
        ("tableSortCycle", json!("three-state")),
        ("tableSortCycle", json!("TwoState")),
        ("tableSortCycle", json!(true)),
        ("tableHiddenRowsOnFilter", json!("hide")),
        ("tableHiddenRowsOnFilter", json!(1)),
        ("tableRowMenuHover", json!("click")),
        ("tableRowMenuHover", json!(false)),
        ("tableConfirmTypeThreshold", json!("10")),
        ("tableConfirmTypeThreshold", json!(10.5)),
        ("tableConfirmTypeThreshold", json!(-1)),
        ("tableConfirmTypeThreshold", json!([10])),
        ("tableConfirmTypeThreshold", json!({ "n": 10 })),
    ];
    for (field, v) in bad {
        let patch = json!({ field: v });
        assert!(
            serde_json::from_value::<SettingsPatch>(patch.clone()).is_err(),
            "{patch}"
        );
    }
    // Dotted setting names are not patch fields.
    for (key, ..) in table_settings() {
        assert!(
            serde_json::from_value::<SettingsPatch>(json!({ key: 1 })).is_err(),
            "{key}"
        );
    }
}

#[test]
fn cs35_threshold_is_zero_for_off_or_5_to_50_and_nothing_else() {
    for ok in [0, 5, 6, 10, 49, 50] {
        let p: Result<SettingsPatch, _> = serde_json::from_value(json!({ "tableConfirmTypeThreshold": ok }));
        assert!(p.is_ok(), "{ok} must be accepted");
    }
    for bad in [1, 4, 51, 100, 255, 256, 1000] {
        // Out of range values are rejected at the patch boundary (fail closed).
        let p = serde_json::from_value::<SettingsPatch>(json!({ "tableConfirmTypeThreshold": bad }));
        assert!(p.is_err(), "{bad} must be rejected");
    }
}

#[test]
fn cs35_file_values_parse_and_report_modified_in_canonical_order() {
    let snap = parse_settings(
        r#"{
  // list UX
  "table.rowMenuHover": "always",
  "table.sortCycle": "twoState",
  "table.confirmTypeThreshold": 0,
  "table.hiddenRowsOnFilter": "keep"
}"#,
    );
    assert!(snap.warnings.is_empty(), "{:?}", snap.warnings);
    let wire = serde_json::to_value(&snap).expect("test-only");
    assert_eq!(wire["values"]["tableSortCycle"], json!("twoState"));
    assert_eq!(wire["values"]["tableConfirmTypeThreshold"], json!(0));
    assert_eq!(wire["values"]["tableHiddenRowsOnFilter"], json!("keep"));
    assert_eq!(wire["values"]["tableRowMenuHover"], json!("always"));
    assert_eq!(
        wire["modified"],
        json!([
            "table.sortCycle",
            "table.confirmTypeThreshold",
            "table.hiddenRowsOnFilter",
            "table.rowMenuHover"
        ])
    );
}

#[test]
fn cs35_invalid_file_values_fall_back_to_the_default_with_a_warning_and_never_echo() {
    for (key, field, default, _) in table_settings() {
        for bad in [
            r#""MARKER-x""#,
            "true",
            "null",
            r#"["MARKER"]"#,
            r#"{ "MARKER": 1 }"#,
            "51",
            "-3",
            "2.5",
        ] {
            let snap = parse_settings(&format!(r#"{{ "confirm.typedDelete": false, "{key}": {bad} }}"#));
            let wire = serde_json::to_value(&snap).expect("test-only");
            assert_eq!(wire["values"][field], default, "{key} = {bad}: default");
            assert_eq!(
                wire["warnings"],
                json!([{ "kind": "invalidValue", "key": key }]),
                "{key} = {bad}"
            );
            assert_eq!(wire["modified"], json!(["confirm.typedDelete"]), "{key} = {bad}");
            assert!(!wire.to_string().contains("MARKER"), "{key} = {bad}: echoed");
        }
    }
}

#[test]
fn cs35_duplicate_keys_are_corrupt() {
    for (key, ..) in table_settings() {
        let snap = parse_settings(&format!(r#"{{ "{key}": 5, "{key}": 6 }}"#));
        assert_eq!(snap.warnings, vec![SettingsWarning::Corrupt], "{key}");
        assert_eq!(snap.values, Settings::default(), "{key}");
    }
}

#[test]
fn cs35_write_and_reset_through_the_store_keep_comments_and_other_keys() {
    let t = TempDir::new();
    let dir = t.0.clone();
    let store = SettingsStore::new(dir.clone());
    let file = dir.join(SETTINGS_FILE_NAME);
    fs::write(
        &file,
        "{\n  // keep\n  \"settingsVersion\": 1,\n  \"table.density\": \"comfortable\",\n  \"x.unknown\": 1\n}\n",
    )
    .expect("test-only: write");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).expect("test-only: chmod");
    }
    let patch: SettingsPatch = serde_json::from_value(json!({
        "tableSortCycle": "twoState",
        "tableConfirmTypeThreshold": 30
    }))
    .expect("valid patch");
    let snap = store.apply(&patch).expect("apply");
    let wire = serde_json::to_value(&snap).expect("test-only");
    assert_eq!(wire["values"]["tableSortCycle"], json!("twoState"));
    assert_eq!(wire["values"]["tableConfirmTypeThreshold"], json!(30));
    assert_eq!(wire["values"]["tableRowMenuHover"], json!("hover"));
    assert_eq!(
        wire["modified"],
        json!(["table.density", "table.sortCycle", "table.confirmTypeThreshold"])
    );
    let raw = fs::read_to_string(store.path()).expect("read");
    assert!(raw.contains("// keep"), "{raw}");
    let v = load_jsonc(&raw).expect("valid");
    assert_eq!(v["table.sortCycle"], json!("twoState"));
    assert_eq!(v["table.confirmTypeThreshold"], json!(30));
    assert!(v.get("table.rowMenuHover").is_none(), "untouched key not written");
    assert_eq!(v["x.unknown"], json!(1));

    let key = SettingKey::parse("table.confirmTypeThreshold").expect("test-only: CS-35 key");
    let reset = store.reset(&[key]).expect("reset");
    let rwire = serde_json::to_value(&reset).expect("test-only");
    assert_eq!(rwire["values"]["tableConfirmTypeThreshold"], json!(10));
    assert_eq!(
        rwire["values"]["tableSortCycle"],
        json!("twoState"),
        "other key kept"
    );
    let v2 = load_jsonc(&fs::read_to_string(store.path()).expect("read")).expect("valid");
    assert!(v2.get("table.confirmTypeThreshold").is_none(), "{v2}");
}
