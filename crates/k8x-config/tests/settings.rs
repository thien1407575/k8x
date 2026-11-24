//! CS-07-0 acceptance tests — typed settings store (Zone A).
//! CS-26-0 (`workbench.groupColors`) tests are at the end (prefix `cs26_`);
//! CS-26-0b (three panel-pin booleans) follow them (prefix `cs26b_`).
//!
//! Frozen interface: `openspec/changes/cs-07-settings/design.md` §3.1.
//! Planner-owned — READ-ONLY for the implementer.
//!
//! Every store test uses a unique child of `std::env::temp_dir()` and removes
//! it at the end; the real per-user directory is never touched
//! (`settings_dir` is exercised with fake `SettingsDirEnv` values only).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_config::settings::{
    ClusterSwitchPolicy, Density, GroupColors, HexColor, MAX_SETTINGS_WARNINGS, MAX_WARNING_KEY_LEN,
    SETTINGS_BACKUP_SUFFIX, SETTINGS_FILE_NAME, SETTINGS_MAX_BYTES, SETTINGS_VERSION, SETTINGS_VERSION_KEY,
    SettingKey, Settings, SettingsDirEnv, SettingsPatch, SettingsSnapshot, SettingsStore, SettingsWarning,
    ThemePreference, normalize_reset_keys, parse_settings, settings_dir,
};
use k8x_config::{ConfigError, load_jsonc, remove_key_preserve};
use serde_json::{Value, json};

static NEXT: AtomicU32 = AtomicU32::new(0);

/// Unique, not-yet-existing directory under the OS temp dir.
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs07-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        TempDir(p)
    }
    /// The store directory (`<tmp>/cfg`, not created).
    fn store_dir(&self) -> PathBuf {
        self.0.join("cfg")
    }
    /// Creates the store directory owner-only (0700 on Unix, whatever the
    /// umask) so trust checks never depend on the test machine.
    fn create_store_dir(&self) -> PathBuf {
        let d = self.store_dir();
        fs::create_dir_all(&d).expect("test-only: mkdir");
        set_mode(&d, 0o700);
        d
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
fn set_mode(p: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(p, fs::Permissions::from_mode(mode)).expect("test-only: chmod");
}

#[cfg(not(unix))]
fn set_mode(_p: &Path, _mode: u32) {}

/// Writes `settings.json` owner-only (0600 on Unix, whatever the umask).
fn write_file(dir: &Path, text: &str) -> PathBuf {
    let p = dir.join(SETTINGS_FILE_NAME);
    fs::write(&p, text).expect("test-only: write");
    set_mode(&p, 0o600);
    p
}

fn names_in(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .expect("test-only: read_dir")
        .map(|e| {
            e.expect("test-only: entry")
                .file_name()
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    v.sort();
    v
}

/// Wire form of a patch that sets every key (9 after CS-H10; superseded from
/// 8 — openspec/changes/cs-h10-windows-shell/tasks.md "Superseded").
fn all_some_patch_wire() -> Value {
    json!({
        "workbenchTheme": "auto",
        "tableDensity": "compact",
        "confirmTypedDelete": false,
        "windowOnClusterSwitch": "keepTabs",
        "workbenchGroupColors": { "network": "#00ff00" },
        "workbenchSideBarPinned": false,
        "workbenchPanelPinned": false,
        "workbenchAuxBarPinned": false,
        "terminalWindowsShell": "gitBash",
        "inspectorPodLayout": "tabs",
        "inspectorRememberCollapsed": false,
        "inspectorWidth": 512,
        "inspectorServiceEndpoints": false,
        "inspectorSectionShortcuts": true,
        "inspectorPodRawJson": true,
        "inspectorKeepDeletedSnapshot": false,
        "tableSortCycle": "twoState",
        "tableConfirmTypeThreshold": 20,
        "tableHiddenRowsOnFilter": "keep",
        "tableRowMenuHover": "always"
    })
}

fn dark() -> SettingsPatch {
    SettingsPatch {
        workbench_theme: Some(ThemePreference::K8xDark),
        ..SettingsPatch::default()
    }
}

// ---------------------------------------------------------------- defaults + wire

#[test]
fn defaults_follow_decisions_40_and_ui_shell() {
    let s = Settings::default();
    assert_eq!(s.workbench_theme, ThemePreference::Auto);
    assert_eq!(s.table_density, Density::Compact);
    assert!(
        s.confirm_typed_delete,
        "DECISIONS #40: typed delete on by default"
    );
    assert_eq!(
        s.window_on_cluster_switch,
        ClusterSwitchPolicy::NewWindow,
        "DECISIONS #43: a cluster switch opens a new window by default"
    );
    assert_eq!(
        s.workbench_group_colors,
        GroupColors::default(),
        "CS-26 R-26-3: no colour override by default (theme defaults)"
    );
    let snap = SettingsSnapshot::defaults();
    assert!(snap.modified.is_empty() && snap.warnings.is_empty() && snap.writable);
    assert_eq!(SETTINGS_FILE_NAME, "settings.json");
    assert_eq!(SETTINGS_VERSION, 1);
    assert_eq!(SETTINGS_VERSION_KEY, "settingsVersion");
    assert_eq!(SETTINGS_MAX_BYTES, 256 * 1024);
}

#[test]
fn wire_shapes_are_camel_case_with_dotted_keys() {
    fn assert_specta<T: specta::Type>() {}
    assert_specta::<Settings>();
    assert_specta::<SettingsPatch>();
    assert_specta::<SettingsSnapshot>();
    assert_specta::<SettingKey>();
    let snap = SettingsSnapshot {
        values: Settings::default(),
        modified: vec![SettingKey::ConfirmTypedDelete],
        warnings: vec![
            SettingsWarning::InvalidValue {
                key: SettingKey::TableDensity,
            },
            SettingsWarning::NewerVersion { found: 2 },
        ],
        writable: false,
    };
    assert_eq!(
        serde_json::to_value(&snap).expect("test-only"),
        json!({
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
            "modified": ["confirm.typedDelete"],
            "warnings": [
                { "kind": "invalidValue", "key": "table.density" },
                { "kind": "newerVersion", "found": 2 }
            ],
            "writable": false
        })
    );
    let keys: Vec<&str> = SettingKey::ALL.iter().map(|k| k.as_str()).collect();
    assert_eq!(
        keys,
        [
            "workbench.theme",
            "table.density",
            "confirm.typedDelete",
            "window.onClusterSwitch",
            "workbench.groupColors",
            "workbench.sideBar.pinned",
            "workbench.panel.pinned",
            "workbench.auxBar.pinned",
            "terminal.windowsShell",
            "inspector.podLayout",
            "inspector.rememberCollapsed",
            "inspector.width",
            "inspector.serviceEndpoints",
            "inspector.sectionShortcuts",
            "inspector.podRawJson",
            "inspector.keepDeletedSnapshot",
            // Superseded by CS-35 (the 4 table.* keys are appended after CS-34's inspector.* keys).
            "table.sortCycle",
            "table.confirmTypeThreshold",
            "table.hiddenRowsOnFilter",
            "table.rowMenuHover"
        ]
    );
    assert_eq!(SettingKey::parse("table.density"), Some(SettingKey::TableDensity));
    assert_eq!(SettingKey::parse("table.Density"), None);
    assert_eq!(
        serde_json::to_value(ThemePreference::K8xLight).expect("test-only"),
        json!("k8x-light")
    );
}

#[test]
fn patch_rejects_unknown_fields_and_bad_values() {
    let ok: SettingsPatch =
        serde_json::from_value(json!({ "tableDensity": "comfortable" })).expect("valid patch");
    assert_eq!(ok.table_density, Some(Density::Comfortable));
    assert_eq!(ok.keys(), vec![SettingKey::TableDensity]);
    for bad in [
        json!({ "tableDensity": "compact", "path": "../../.kube/config" }),
        json!({ "workbench.theme": "auto" }),
        json!({ "workbenchTheme": "solarized" }),
        json!({ "confirmTypedDelete": "false" }),
        json!({ "confirmTypedDelete": 0 }),
    ] {
        assert!(
            serde_json::from_value::<SettingsPatch>(bad.clone()).is_err(),
            "{bad}"
        );
    }
    // Built from the wire form so the literal does not depend on how many
    // fields the struct has (26-0b grows it 5 -> 8).
    let all: SettingsPatch = serde_json::from_value(all_some_patch_wire()).expect("all-Some patch");
    assert_eq!(all.keys(), SettingKey::ALL.to_vec());
}

// CS-23-0: `window.onClusterSwitch` (DECISIONS #43; cs-23 design.md 23-0).
#[test]
fn window_on_cluster_switch_round_trips_and_rejects_unknown_values() {
    fn assert_specta<T: specta::Type>() {}
    assert_specta::<ClusterSwitchPolicy>();
    for (policy, wire) in [
        (ClusterSwitchPolicy::NewWindow, "newWindow"),
        (ClusterSwitchPolicy::KeepTabs, "keepTabs"),
    ] {
        assert_eq!(serde_json::to_value(policy).expect("test-only"), json!(wire));
        let snap = parse_settings(&format!(r#"{{ "window.onClusterSwitch": "{wire}" }}"#));
        assert_eq!(snap.values.window_on_cluster_switch, policy, "{wire}");
        assert_eq!(snap.modified, vec![SettingKey::WindowOnClusterSwitch], "{wire}");
        assert!(snap.warnings.is_empty(), "{wire}: {:?}", snap.warnings);
        let patch: SettingsPatch =
            serde_json::from_value(json!({ "windowOnClusterSwitch": wire })).expect("valid patch");
        assert_eq!(patch.window_on_cluster_switch, Some(policy));
        assert_eq!(patch.keys(), vec![SettingKey::WindowOnClusterSwitch]);
    }
    assert_eq!(
        SettingKey::parse("window.onClusterSwitch"),
        Some(SettingKey::WindowOnClusterSwitch)
    );
    // Unknown / mis-cased / wrong-typed values: default + invalidValue, never echoed.
    for bad in [
        r#""NewWindow""#,
        r#""SECRET-MARKER""#,
        "true",
        "1",
        "null",
        r#"["keepTabs"]"#,
    ] {
        let snap = parse_settings(&format!(r#"{{ "window.onClusterSwitch": {bad} }}"#));
        assert_eq!(snap.values, Settings::default(), "{bad}");
        assert!(snap.modified.is_empty(), "{bad}");
        assert_eq!(
            snap.warnings,
            vec![SettingsWarning::InvalidValue {
                key: SettingKey::WindowOnClusterSwitch
            }],
            "{bad}"
        );
        let wire = serde_json::to_string(&snap).expect("test-only");
        assert!(!wire.contains("MARKER"), "values must never be echoed: {wire}");
    }
    for bad in [
        json!({ "windowOnClusterSwitch": "NewWindow" }),
        json!({ "windowOnClusterSwitch": "sideways" }),
        json!({ "windowOnClusterSwitch": true }),
        json!({ "window.onClusterSwitch": "keepTabs" }),
    ] {
        assert!(
            serde_json::from_value::<SettingsPatch>(bad.clone()).is_err(),
            "{bad}"
        );
    }
    // Duplicate key: last-wins serde vs first-entry splice => whole file corrupt.
    let dup =
        parse_settings(r#"{ "window.onClusterSwitch": "newWindow", "window.onClusterSwitch": "keepTabs" }"#);
    assert_eq!(dup.warnings, vec![SettingsWarning::Corrupt]);
    assert_eq!(dup.values, Settings::default());
}

#[test]
fn window_on_cluster_switch_writes_and_resets_through_the_store() {
    let t = TempDir::new("cluster-switch");
    let dir = t.create_store_dir();
    let store = SettingsStore::new(dir.clone());
    write_file(
        &dir,
        "{\n  // keep\n  \"settingsVersion\": 1,\n  \"confirm.typedDelete\": false\n}\n",
    );
    let snap = store
        .apply(&SettingsPatch {
            window_on_cluster_switch: Some(ClusterSwitchPolicy::KeepTabs),
            ..SettingsPatch::default()
        })
        .expect("apply");
    assert_eq!(
        snap.values.window_on_cluster_switch,
        ClusterSwitchPolicy::KeepTabs
    );
    assert!(!snap.values.confirm_typed_delete, "untouched key kept");
    assert_eq!(
        snap.modified,
        vec![SettingKey::ConfirmTypedDelete, SettingKey::WindowOnClusterSwitch]
    );
    let raw = fs::read_to_string(store.path()).expect("read");
    assert!(raw.contains("// keep"), "{raw}");
    let v = load_jsonc(&raw).expect("valid");
    assert_eq!(v["window.onClusterSwitch"], json!("keepTabs"));
    assert_eq!(store.load(), snap);
    let reset = store.reset(&[SettingKey::WindowOnClusterSwitch]).expect("reset");
    assert_eq!(
        reset.values.window_on_cluster_switch,
        ClusterSwitchPolicy::NewWindow
    );
    assert_eq!(reset.modified, vec![SettingKey::ConfirmTypedDelete]);
}

#[test]
fn errors_map_into_the_shared_taxonomy() {
    use k8x_core::K8xError;
    assert!(matches!(
        K8xError::from(ConfigError::EmptyPatch),
        K8xError::IpcValidation(_)
    ));
    let newer: K8xError = ConfigError::NewerVersion {
        found: 3,
        supported: 1,
    }
    .into();
    assert!(matches!(newer, K8xError::Config { .. }));
    assert!(newer.to_string().contains("newer"));
}

// ---------------------------------------------------------------- pure parse

#[test]
fn parses_flat_keys_with_comments_and_reports_modified_in_canonical_order() {
    let snap = parse_settings(
        r#"{
  // mine
  "settingsVersion": 1,
  "confirm.typedDelete": false, /* risky */
  "workbench.theme": "k8x-light",
}"#,
    );
    assert_eq!(snap.values.workbench_theme, ThemePreference::K8xLight);
    assert_eq!(snap.values.table_density, Density::Compact);
    assert!(!snap.values.confirm_typed_delete);
    assert_eq!(
        snap.modified,
        vec![SettingKey::WorkbenchTheme, SettingKey::ConfirmTypedDelete]
    );
    assert!(snap.warnings.is_empty(), "{:?}", snap.warnings);
    assert!(snap.writable);
}

#[test]
fn unknown_and_nested_keys_are_ignored_with_a_warning() {
    let snap = parse_settings(r#"{ "workbench": { "theme": "k8x-light" }, "editor.fontSize": 14 }"#);
    assert_eq!(snap.values, Settings::default());
    assert!(snap.modified.is_empty());
    assert_eq!(
        snap.warnings,
        vec![
            SettingsWarning::UnknownKey {
                key: "editor.fontSize".to_owned()
            },
            SettingsWarning::UnknownKey {
                key: "workbench".to_owned()
            },
        ]
    );
}

#[test]
fn invalid_values_fall_back_to_defaults_with_a_warning() {
    let snap = parse_settings(
        r#"{ "workbench.theme": "solarized", "table.density": 3, "confirm.typedDelete": "no", "window.onClusterSwitch": "sideways", "workbench.groupColors": 7, "workbench.sideBar.pinned": "yes", "workbench.panel.pinned": 1, "workbench.auxBar.pinned": "false", "terminal.windowsShell": "zsh", "inspector.podLayout": "grid", "inspector.rememberCollapsed": 1, "inspector.width": 900, "inspector.serviceEndpoints": "true", "inspector.sectionShortcuts": null, "inspector.podRawJson": [], "inspector.keepDeletedSnapshot": {}, "table.sortCycle": "oneState", "table.confirmTypeThreshold": 3, "table.hiddenRowsOnFilter": true, "table.rowMenuHover": "never" }"#,
    );
    assert_eq!(
        snap.values,
        Settings::default(),
        "safe defaults — typed delete stays ON"
    );
    assert!(snap.modified.is_empty());
    // Merge ruling R-M-35-2: 20 invalid keys exceed the frozen CS-07 cap
    // (MAX_SETTINGS_WARNINGS = 16, extras dropped); per-key table.* warnings
    // are pinned in cs35_table_settings.
    assert_eq!(
        snap.warnings,
        SettingKey::ALL
            .iter()
            .take(MAX_SETTINGS_WARNINGS)
            .map(|&key| SettingsWarning::InvalidValue { key })
            .collect::<Vec<_>>()
    );
}

#[test]
fn corrupt_text_never_panics_and_yields_defaults() {
    let deep = "[".repeat(10_000);
    for text in [
        "{",
        "[]",
        "null",
        "\"x\"",
        "42",
        "{ \"a\": }",
        "{\"workbench.theme\":\"k8x-light\"",
        &deep,
    ] {
        let snap = parse_settings(text);
        assert_eq!(snap.values, Settings::default(), "{:.20}", text);
        assert!(snap.modified.is_empty());
        assert_eq!(snap.warnings, vec![SettingsWarning::Corrupt], "{:.20}", text);
        assert!(
            snap.writable,
            "a corrupt file is replaced (after backup) on the next write"
        );
    }
    assert_eq!(parse_settings("  \n "), SettingsSnapshot::defaults());
}

#[test]
fn version_rules() {
    let newer = parse_settings(r#"{ "settingsVersion": 2, "table.density": "comfortable" }"#);
    assert_eq!(
        newer.values.table_density,
        Density::Comfortable,
        "values still read"
    );
    assert_eq!(newer.warnings, vec![SettingsWarning::NewerVersion { found: 2 }]);
    assert!(!newer.writable);
    for bad in [
        r#"{ "settingsVersion": "1" }"#,
        r#"{ "settingsVersion": 0 }"#,
        r#"{ "settingsVersion": 1.5 }"#,
    ] {
        let snap = parse_settings(bad);
        assert_eq!(snap.warnings, vec![SettingsWarning::InvalidVersion], "{bad}");
        assert!(snap.writable, "{bad}");
    }
    assert!(
        parse_settings(r#"{ "table.density": "compact" }"#)
            .warnings
            .is_empty(),
        "missing = v1"
    );
}

#[test]
fn warnings_are_sanitized_capped_and_never_echo_values() {
    let mut text = String::from("{ \"bad\\u0007key\": 1, ");
    text.push_str(&format!("\"{}\": 1, ", "k".repeat(500)));
    text.push_str("\"workbench.theme\": \"TOKEN-MARKER-123\", ");
    for i in 0..40 {
        text.push_str(&format!("\"x{i}\": \"SECRET-MARKER-{i}\", "));
    }
    text.push_str("\"z\": 0 }");
    let snap = parse_settings(&text);
    assert_eq!(snap.warnings.len(), MAX_SETTINGS_WARNINGS);
    // Order (design §3.1): file-level, then invalidValue in SettingKey::ALL order,
    // then unknownKey sorted by the RAW key (byte order).
    assert_eq!(
        snap.warnings[0],
        SettingsWarning::InvalidValue {
            key: SettingKey::WorkbenchTheme
        }
    );
    assert_eq!(
        snap.warnings[1],
        SettingsWarning::UnknownKey {
            key: "bad?key".to_owned()
        }
    );
    match &snap.warnings[2] {
        SettingsWarning::UnknownKey { key } => assert_eq!(key.chars().count(), MAX_WARNING_KEY_LEN),
        other => panic!("unexpected {other:?}"),
    }
    assert_eq!(MAX_WARNING_KEY_LEN, 64);
    let wire = serde_json::to_string(&snap).expect("test-only");
    assert!(!wire.contains("MARKER"), "values must never be echoed: {wire}");
}

#[test]
fn normalize_reset_keys_dedupes_and_expands_empty() {
    assert_eq!(normalize_reset_keys(&[]).expect("ok"), SettingKey::ALL.to_vec());
    assert_eq!(
        normalize_reset_keys(&[
            SettingKey::ConfirmTypedDelete,
            SettingKey::WorkbenchTheme,
            SettingKey::ConfirmTypedDelete
        ])
        .expect("ok"),
        vec![SettingKey::WorkbenchTheme, SettingKey::ConfirmTypedDelete]
    );
}

#[test]
fn remove_key_preserve_keeps_comments_and_siblings() {
    let raw = "{\n  // a\n  \"workbench.theme\": \"k8x-dark\", // trailing\n  /* b */\n  \"table.density\": \"comfortable\"\n}";
    let out = remove_key_preserve(raw, "workbench.theme").expect("remove first");
    assert!(out.contains("// a") && out.contains("/* b */"), "{out}");
    assert_eq!(
        load_jsonc(&out).expect("valid"),
        json!({ "table.density": "comfortable" })
    );
    let out = remove_key_preserve(raw, "table.density").expect("remove last");
    assert_eq!(
        load_jsonc(&out).expect("valid"),
        json!({ "workbench.theme": "k8x-dark" })
    );
    assert_eq!(remove_key_preserve(raw, "nope").expect("missing ok"), raw);
    let only = remove_key_preserve("{ \"a\": 1, }", "a").expect("only key");
    assert_eq!(load_jsonc(&only).expect("valid"), json!({}));
    assert!(matches!(
        remove_key_preserve("[1]", "a"),
        Err(ConfigError::NotAnObject { .. })
    ));
    assert!(matches!(
        remove_key_preserve("{", "a"),
        Err(ConfigError::Parse { .. })
    ));
}

// ---------------------------------------------------------------- directory

#[test]
fn settings_dir_is_per_user_and_platform_specific() {
    let base = std::env::temp_dir().join("k8x-cs07-env");
    let env = SettingsDirEnv {
        local_app_data: Some(base.join("Local")),
        xdg_config_home: Some(base.join("xdg")),
        home: Some(base.join("home")),
    };
    let dir = settings_dir(&env).expect("dir");
    let expected = if cfg!(windows) {
        base.join("Local").join("k8x").join("config")
    } else if cfg!(target_os = "macos") {
        base.join("home")
            .join("Library")
            .join("Application Support")
            .join("k8x")
    } else {
        base.join("xdg").join("k8x")
    };
    assert_eq!(dir, expected);
    if cfg!(all(unix, not(target_os = "macos"))) {
        let no_xdg = SettingsDirEnv {
            xdg_config_home: Some(PathBuf::from("relative/xdg")),
            ..env.clone()
        };
        assert_eq!(
            settings_dir(&no_xdg).expect("home fallback"),
            base.join("home").join(".config").join("k8x")
        );
    }
}

#[test]
fn settings_dir_refuses_relative_missing_and_credential_dirs() {
    assert!(matches!(
        settings_dir(&SettingsDirEnv::default()),
        Err(ConfigError::NotWritable { .. })
    ));
    let rel = SettingsDirEnv {
        local_app_data: Some(PathBuf::from("Local")),
        xdg_config_home: Some(PathBuf::from("xdg")),
        home: Some(PathBuf::from("home")),
    };
    assert!(matches!(settings_dir(&rel), Err(ConfigError::NotWritable { .. })));
    for bad in [".kube", ".ssh", ".aws", ".gnupg", ".KUBE"] {
        let root = std::env::temp_dir().join(bad).join("x");
        let env = SettingsDirEnv {
            local_app_data: Some(root.clone()),
            xdg_config_home: Some(root.clone()),
            home: Some(root),
        };
        assert!(
            matches!(settings_dir(&env), Err(ConfigError::NotWritable { .. })),
            "{bad} must be refused"
        );
    }
}

// ---------------------------------------------------------------- store

#[test]
fn load_of_a_missing_file_is_defaults_and_creates_nothing() {
    let t = TempDir::new("missing");
    let store = SettingsStore::new(t.store_dir());
    assert_eq!(store.path(), t.store_dir().join("settings.json"));
    assert_eq!(store.load(), SettingsSnapshot::defaults());
    assert!(!t.store_dir().exists(), "load must never create the directory");
}

#[test]
fn load_reads_the_file_and_ignores_an_oversized_one() {
    let t = TempDir::new("load");
    let dir = t.create_store_dir();
    write_file(&dir, r#"{ "table.density": "comfortable" }"#);
    let store = SettingsStore::new(dir.clone());
    let snap = store.load();
    assert_eq!(snap.values.table_density, Density::Comfortable);
    assert_eq!(snap.modified, vec![SettingKey::TableDensity]);

    let mut big = String::from("{ \"table.density\": \"comfortable\", \"pad\": \"");
    big.push_str(&"x".repeat(usize::try_from(SETTINGS_MAX_BYTES).expect("fits")));
    big.push_str("\" }");
    write_file(&dir, &big);
    let snap = store.load();
    assert_eq!(snap.values, Settings::default());
    assert_eq!(snap.warnings, vec![SettingsWarning::TooLarge]);
    assert!(snap.writable);
}

#[test]
fn first_write_creates_dir_and_versioned_file() {
    let t = TempDir::new("first");
    let store = SettingsStore::new(t.store_dir());
    let snap = store.apply(&dark()).expect("first write");
    assert_eq!(snap.values.workbench_theme, ThemePreference::K8xDark);
    assert_eq!(snap.modified, vec![SettingKey::WorkbenchTheme]);
    assert!(snap.warnings.is_empty());
    let raw = fs::read_to_string(store.path()).expect("file written");
    let v = load_jsonc(&raw).expect("valid jsonc");
    assert_eq!(v, json!({ "settingsVersion": 1, "workbench.theme": "k8x-dark" }));
    assert_eq!(store.load(), snap, "load after write = returned snapshot");
    assert_eq!(
        names_in(&t.store_dir()),
        vec!["settings.json"],
        "no temp file left behind"
    );
}

#[test]
fn write_into_empty_or_versionless_file_works() {
    let t = TempDir::new("empty");
    let dir = t.create_store_dir();
    let store = SettingsStore::new(dir.clone());
    write_file(&dir, "");
    store.apply(&dark()).expect("empty file");
    write_file(&dir, "{}");
    let snap = store
        .apply(&SettingsPatch {
            confirm_typed_delete: Some(false),
            ..SettingsPatch::default()
        })
        .expect("{} file");
    assert!(!snap.values.confirm_typed_delete);
    let v = load_jsonc(&fs::read_to_string(store.path()).expect("read")).expect("valid");
    assert_eq!(v[SETTINGS_VERSION_KEY], json!(1), "version added when missing");
    assert_eq!(v["confirm.typedDelete"], json!(false));
}

#[test]
fn write_preserves_comments_unknown_and_invalid_entries() {
    let t = TempDir::new("preserve");
    let dir = t.create_store_dir();
    write_file(
        &dir,
        "{\n  // my settings\n  \"settingsVersion\": 1,\n  \"future.key\": [1, 2], /* keep */\n  \"table.density\": \"huge\",\n  \"workbench.theme\": \"k8x-light\"\n}\n",
    );
    let store = SettingsStore::new(dir);
    let snap = store
        .apply(&SettingsPatch {
            workbench_theme: Some(ThemePreference::Auto),
            confirm_typed_delete: Some(false),
            ..SettingsPatch::default()
        })
        .expect("write");
    let raw = fs::read_to_string(store.path()).expect("read");
    assert!(
        raw.contains("// my settings") && raw.contains("/* keep */"),
        "{raw}"
    );
    let v: Value = load_jsonc(&raw).expect("valid");
    assert_eq!(v["future.key"], json!([1, 2]));
    assert_eq!(
        v["table.density"],
        json!("huge"),
        "an untouched invalid entry is left as is"
    );
    assert_eq!(v["workbench.theme"], json!("auto"));
    assert_eq!(v["confirm.typedDelete"], json!(false));
    assert_eq!(
        snap.modified,
        vec![SettingKey::WorkbenchTheme, SettingKey::ConfirmTypedDelete]
    );
    assert!(snap.warnings.contains(&SettingsWarning::InvalidValue {
        key: SettingKey::TableDensity
    }));
}

#[test]
fn write_over_a_corrupt_file_backs_it_up_first() {
    let t = TempDir::new("corrupt");
    let dir = t.create_store_dir();
    let old = "{ \"workbench.theme\": oops // half-edited\n";
    write_file(&dir, old);
    let store = SettingsStore::new(dir.clone());
    assert_eq!(store.load().warnings, vec![SettingsWarning::Corrupt]);
    assert_eq!(names_in(&dir), vec!["settings.json"], "load never backs up");
    let snap = store.apply(&dark()).expect("write over corrupt");
    assert!(snap.warnings.is_empty());
    let bak = dir.join(format!("{SETTINGS_FILE_NAME}{SETTINGS_BACKUP_SUFFIX}"));
    assert_eq!(
        fs::read_to_string(&bak).expect("backup"),
        old,
        "backup is byte-exact"
    );
    assert_eq!(names_in(&dir), vec!["settings.json", "settings.json.bak"]);
    assert_eq!(store.load().values.workbench_theme, ThemePreference::K8xDark);
}

#[test]
fn newer_version_and_empty_patch_are_refused_without_touching_the_file() {
    let t = TempDir::new("newer");
    let dir = t.create_store_dir();
    let text = r#"{ "settingsVersion": 7, "table.density": "comfortable" }"#;
    write_file(&dir, text);
    let store = SettingsStore::new(dir);
    assert!(matches!(
        store.apply(&dark()),
        Err(ConfigError::NewerVersion {
            found: 7,
            supported: 1
        })
    ));
    assert!(matches!(store.reset(&[]), Err(ConfigError::NewerVersion { .. })));
    assert_eq!(fs::read_to_string(store.path()).expect("read"), text);
    assert!(matches!(
        store.apply(&SettingsPatch::default()),
        Err(ConfigError::EmptyPatch)
    ));
}

#[test]
fn reset_removes_keys_and_keeps_the_rest() {
    let t = TempDir::new("reset");
    let dir = t.create_store_dir();
    write_file(
        &dir,
        "{\n  // keep\n  \"settingsVersion\": 1,\n  \"workbench.theme\": \"k8x-light\",\n  \"confirm.typedDelete\": false,\n  \"other\": 1\n}",
    );
    let store = SettingsStore::new(dir);
    let snap = store.reset(&[SettingKey::ConfirmTypedDelete]).expect("reset one");
    assert!(snap.values.confirm_typed_delete, "back to the safe default");
    assert_eq!(snap.modified, vec![SettingKey::WorkbenchTheme]);
    let raw = fs::read_to_string(store.path()).expect("read");
    assert!(raw.contains("// keep"));
    assert_eq!(
        load_jsonc(&raw).expect("valid"),
        json!({ "settingsVersion": 1, "workbench.theme": "k8x-light", "other": 1 })
    );
    let snap = store.reset(&[]).expect("reset all");
    assert_eq!(snap.values, Settings::default());
    assert!(snap.modified.is_empty());
}

#[test]
fn reset_of_a_missing_file_creates_nothing() {
    let t = TempDir::new("reset-missing");
    let store = SettingsStore::new(t.store_dir());
    assert_eq!(store.reset(&[]).expect("no-op"), SettingsSnapshot::defaults());
    assert!(!t.store_dir().exists());
}

#[cfg(unix)]
#[test]
fn unix_new_dir_and_file_are_owner_only() {
    use std::os::unix::fs::PermissionsExt;
    let t = TempDir::new("perm");
    let store = SettingsStore::new(t.store_dir());
    store.apply(&dark()).expect("write");
    let mode = |p: &Path| fs::metadata(p).expect("meta").permissions().mode() & 0o777;
    assert_eq!(mode(&t.store_dir()), 0o700);
    assert_eq!(mode(&store.path()), 0o600);
    store
        .apply(&SettingsPatch {
            table_density: Some(Density::Comfortable),
            ..SettingsPatch::default()
        })
        .expect("rewrite");
    assert_eq!(mode(&store.path()), 0o600, "rename keeps owner-only");
}

#[cfg(unix)]
#[test]
fn unix_untrusted_file_or_link_is_ignored_and_not_written() {
    use std::os::unix::fs::PermissionsExt;
    let t = TempDir::new("untrusted");
    let dir = t.create_store_dir();
    let p = write_file(&dir, r#"{ "confirm.typedDelete": false }"#);
    let store = SettingsStore::new(dir.clone());
    // Design D6: only OTHER-writable is untrusted — a group-writable file
    // (umask 002, per-user groups) is read normally.
    fs::set_permissions(&p, fs::Permissions::from_mode(0o664)).expect("chmod file");
    let snap = store.load();
    assert!(
        !snap.values.confirm_typed_delete,
        "group-writable file is trusted"
    );
    assert!(snap.warnings.is_empty() && snap.writable);
    fs::set_permissions(&p, fs::Permissions::from_mode(0o666)).expect("chmod file");
    let snap = store.load();
    assert!(
        snap.values.confirm_typed_delete,
        "a tamperable file never weakens safety"
    );
    assert_eq!(snap.warnings, vec![SettingsWarning::Untrusted]);
    assert!(!snap.writable);
    assert!(matches!(
        store.apply(&dark()),
        Err(ConfigError::NotWritable { .. })
    ));

    fs::remove_file(&p).expect("rm");
    let target = t.0.join("elsewhere.json");
    fs::write(&target, r#"{ "confirm.typedDelete": false }"#).expect("write target");
    std::os::unix::fs::symlink(&target, &p).expect("symlink");
    let snap = store.load();
    assert!(snap.values.confirm_typed_delete);
    assert_eq!(snap.warnings, vec![SettingsWarning::Untrusted]);
    assert!(matches!(
        store.apply(&dark()),
        Err(ConfigError::NotWritable { .. })
    ));
    assert_eq!(
        fs::read_to_string(&target).expect("read"),
        r#"{ "confirm.typedDelete": false }"#,
        "a link target is never written"
    );
}

// ------------------------------------------------ spec-owner ruling (Zone A round 1)

/// `n` nested arrays: `[[[...]]]`.
fn nested(n: usize) -> String {
    format!("{}{}", "[".repeat(n), "]".repeat(n))
}

/// A syntactically VALID file whose 65-deep array is hidden from a pre-scan
/// that disagrees with the parser about where a string / comment ends. The
/// pre-scan must never under-count: such a file is Corrupt + defaults.
fn assert_deep_file_is_corrupt(text: &str) {
    let snap = parse_settings(text);
    assert_eq!(snap.warnings, vec![SettingsWarning::Corrupt], "{text:.80}");
    assert_eq!(snap.values, Settings::default());
    assert!(snap.modified.is_empty());
}

#[test]
fn depth_prescan_matches_the_parser_on_raw_lf_in_a_string() {
    let deep = nested(65);
    assert_deep_file_is_corrupt(&format!(
        "{{\"x\": [\"a\nb\", {deep}, \"y\"], \"workbench.theme\": \"k8x-dark\"}}"
    ));
}

#[test]
fn depth_prescan_matches_the_parser_on_a_lone_cr_ending_a_line_comment() {
    let deep = nested(65);
    assert_deep_file_is_corrupt(&format!(
        "{{\"x\": [ //c\r{deep}], \"workbench.theme\": \"k8x-dark\"}}"
    ));
}

#[test]
fn depth_prescan_matches_the_parser_on_backslash_crlf_in_a_string() {
    let deep = nested(65);
    assert_deep_file_is_corrupt(&format!(
        // backslash, CR, LF inside the string (N1: a real CR byte).
        "{{\"x\": [\"a\\\r\nb\", {deep}, \"y\"], \"workbench.theme\": \"k8x-dark\"}}"
    ));
}

#[test]
fn depth_prescan_counts_brackets_after_quotes_inside_comments_and_single_quotes() {
    let deep = nested(65);
    assert_deep_file_is_corrupt(&format!(
        "{{\"x\": [/* \" */ 'a\"b', {deep}], \"workbench.theme\": \"k8x-dark\"}}"
    ));
    assert_deep_file_is_corrupt(&format!(
        "{{\"x\": [ // \"\n{deep}], \"workbench.theme\": \"k8x-dark\"}}"
    ));
    // Brackets that really are inside strings / comments do not count.
    let in_str = format!(
        "{{\"x\": \"{}\", \"workbench.theme\": \"k8x-dark\"}}",
        "[".repeat(200)
    );
    let snap = parse_settings(&in_str);
    assert!(snap.warnings.iter().all(|w| *w != SettingsWarning::Corrupt));
    assert_eq!(snap.values.workbench_theme, ThemePreference::K8xDark);
}

#[test]
fn append_after_a_comment_containing_a_comma_keeps_untouched_keys() {
    let t = TempDir::new("comment-comma");
    let dir = t.create_store_dir();
    write_file(
        &dir,
        "{\n  \"future.key\": [1, 2],\n  \"confirm.typedDelete\": true\n  // ,\"confirm.typedDelete\": false\n}\n",
    );
    let store = SettingsStore::new(dir);
    let snap = store.apply(&dark()).expect("apply must succeed on this layout");
    assert!(
        snap.values.confirm_typed_delete,
        "a safety setting must not be weakened"
    );
    let raw = fs::read_to_string(store.path()).expect("read");
    let reloaded = store.load();
    assert!(reloaded.values.confirm_typed_delete, "{raw}");
    assert_eq!(reloaded.values.workbench_theme, ThemePreference::K8xDark);
    let v = load_jsonc(&raw).expect("valid");
    assert_eq!(v["confirm.typedDelete"], json!(true), "{raw}");
    assert_eq!(v["future.key"], json!([1, 2]));
    assert!(
        raw.contains("// ,\"confirm.typedDelete\": false"),
        "comment kept: {raw}"
    );
}

#[test]
fn a_trailing_comment_with_a_comma_does_not_make_the_file_uneditable() {
    let t = TempDir::new("trailing-comment");
    let dir = t.create_store_dir();
    write_file(
        &dir,
        "{\n  \"table.density\": \"compact\" // compact, comfortable\n}\n",
    );
    let store = SettingsStore::new(dir);
    let snap = store.apply(&dark()).expect("file stays editable");
    assert_eq!(snap.values.workbench_theme, ThemePreference::K8xDark);
    let raw = fs::read_to_string(store.path()).expect("read");
    let v = load_jsonc(&raw).expect("valid");
    assert_eq!(v["table.density"], json!("compact"), "{raw}");
    assert_eq!(v["workbench.theme"], json!("k8x-dark"), "{raw}");
    assert!(raw.contains("// compact, comfortable"), "{raw}");
}

// ------------------------------------------------ cs-za-hardening za-07 (Fable 5.2 re-review)
//
// openspec/changes/cs-za-hardening/design.md §3. Planner-owned, READ-ONLY.
// RED until za-07 lands: za07_duplicate_known_keys_parse_as_corrupt_defaults,
//   za07_duplicate_typed_delete_file_is_backed_up_by_apply,
//   za07_duplicate_typed_delete_file_is_backed_up_by_reset,
//   za07_reset_handles_any_parser_whitespace_before_a_comma,
//   za07_windows_settings_dir_accepts_only_drive_letter_paths (Windows).
// PIN (green now): the rest of this section.

/// `n` root entries of `confirm.typedDelete`: the first `true`, the rest `false`.
fn dup_typed_delete(n: usize) -> String {
    let mut entries = vec![r#""confirm.typedDelete": true"#.to_string()];
    entries.extend((1..n).map(|_| r#""confirm.typedDelete": false"#.to_string()));
    format!("{{\n  \"settingsVersion\": 1,\n  {}\n}}\n", entries.join(",\n  "))
}

/// Whitespace the JSONC parser skips but `u8::is_ascii_whitespace` does not.
const PARSER_ONLY_WHITESPACE: [&str; 4] = ["\u{00A0}", "\u{000B}", "\u{3000}", "\u{2028}"];

// ---- L1: duplicate known keys ------------------------------------------------

#[test]
fn za07_duplicate_known_keys_parse_as_corrupt_defaults() {
    let cases = [
        r#"{ "confirm.typedDelete": true, "confirm.typedDelete": false }"#.to_string(),
        r#"{ "confirm.typedDelete": false, "confirm.typedDelete": true }"#.to_string(),
        // Same key after escape decoding (`\u0044` = `D`).
        "{ \"confirm.typedDelete\": true, \"confirm.typed\\u0044elete\": false }".to_string(),
        // A duplicate version must not hide `newerVersion` (last-wins would read 1).
        r#"{ "settingsVersion": 99, "settingsVersion": 1, "confirm.typedDelete": false }"#.to_string(),
        r#"{ "workbench.theme": "k8x-dark", "workbench.theme": "k8x-light" }"#.to_string(),
        dup_typed_delete(2),
        dup_typed_delete(65),
    ];
    for text in &cases {
        let snap = parse_settings(text);
        assert_eq!(
            snap.warnings,
            vec![SettingsWarning::Corrupt],
            "duplicate known key => corrupt: {text:.120}"
        );
        assert_eq!(snap.values, Settings::default(), "{text:.120}");
        assert!(snap.values.confirm_typed_delete, "typed delete stays ON");
        assert!(snap.modified.is_empty());
        assert!(snap.writable, "next write backs the file up and rewrites it");
    }
}

#[test]
fn za07_unknown_duplicate_keys_stay_a_plain_unknown_key_warning() {
    let snap = parse_settings(r#"{ "future.x": 1, "future.x": 2, "workbench.theme": "k8x-dark" }"#);
    assert_eq!(
        snap.warnings,
        vec![SettingsWarning::UnknownKey {
            key: "future.x".to_string()
        }]
    );
    assert_eq!(snap.values.workbench_theme, ThemePreference::K8xDark);
    assert_eq!(snap.modified, vec![SettingKey::WorkbenchTheme]);
}

#[test]
fn za07_duplicate_typed_delete_file_is_backed_up_by_apply() {
    for n in [2, 65] {
        let t = TempDir::new(&format!("dup-apply-{n}"));
        let dir = t.create_store_dir();
        let text = dup_typed_delete(n);
        write_file(&dir, &text);
        let store = SettingsStore::new(dir.clone());
        let before = store.load();
        assert_eq!(before.warnings, vec![SettingsWarning::Corrupt], "n={n}");
        assert!(before.values.confirm_typed_delete && before.writable, "n={n}");

        let snap = store.apply(&dark()).expect("apply over a duplicate-key file");
        assert!(snap.warnings.is_empty(), "n={n}");
        assert!(snap.values.confirm_typed_delete, "n={n}");
        assert_eq!(snap.values.workbench_theme, ThemePreference::K8xDark);
        let bak = dir.join(format!("{SETTINGS_FILE_NAME}{SETTINGS_BACKUP_SUFFIX}"));
        assert_eq!(
            fs::read_to_string(&bak).expect("backup"),
            text,
            "byte-exact backup, n={n}"
        );
        assert_eq!(names_in(&dir), vec!["settings.json", "settings.json.bak"]);

        let after = store.load();
        assert!(after.warnings.is_empty(), "n={n}");
        assert!(after.values.confirm_typed_delete, "n={n}");
        assert_eq!(after.modified, vec![SettingKey::WorkbenchTheme], "n={n}");
    }
}

#[test]
fn za07_duplicate_typed_delete_file_is_backed_up_by_reset() {
    for (n, keys) in [(2, vec![]), (65, vec![SettingKey::ConfirmTypedDelete])] {
        let t = TempDir::new(&format!("dup-reset-{n}"));
        let dir = t.create_store_dir();
        let text = dup_typed_delete(n);
        write_file(&dir, &text);
        let store = SettingsStore::new(dir.clone());
        let snap = store.reset(&keys).expect("reset of a duplicate-key file");
        assert_eq!(snap.values, Settings::default(), "n={n}");
        assert!(snap.warnings.is_empty(), "n={n}");
        let bak = dir.join(format!("{SETTINGS_FILE_NAME}{SETTINGS_BACKUP_SUFFIX}"));
        assert_eq!(
            fs::read_to_string(&bak).expect("backup"),
            text,
            "byte-exact backup, n={n}"
        );
        let after = store.load();
        assert_eq!(after.values, Settings::default(), "n={n}");
        assert!(after.warnings.is_empty() && after.modified.is_empty(), "n={n}");
    }
}

// ---- L2: splice trivia == parser whitespace ----------------------------------

#[test]
fn za07_reset_handles_any_parser_whitespace_before_a_comma() {
    for ws in PARSER_ONLY_WHITESPACE {
        let removed = remove_key_preserve(&format!("{{\"a\": 1{ws}, \"b\": 2}}"), "a")
            .unwrap_or_else(|e| panic!("remove before {ws:?}: {e}"));
        assert_eq!(load_jsonc(&removed).expect("valid"), json!({ "b": 2 }), "{ws:?}");

        let t = TempDir::new("ws-reset");
        let dir = t.create_store_dir();
        write_file(
            &dir,
            &format!(
                "{{\n  \"settingsVersion\": 1,\n  \"confirm.typedDelete\": false{ws},\n  \"workbench.theme\": \"k8x-dark\"\n}}\n"
            ),
        );
        let store = SettingsStore::new(dir.clone());
        let before = store.load();
        assert!(
            before.warnings.is_empty() && !before.values.confirm_typed_delete,
            "the parser accepts {ws:?} as whitespace"
        );
        let snap = store
            .reset(&[SettingKey::ConfirmTypedDelete])
            .unwrap_or_else(|e| panic!("reset must succeed with {ws:?} before the comma: {e}"));
        assert!(snap.values.confirm_typed_delete, "{ws:?}");
        assert_eq!(snap.modified, vec![SettingKey::WorkbenchTheme], "{ws:?}");
        let raw = fs::read_to_string(store.path()).expect("read");
        assert_eq!(
            load_jsonc(&raw).expect("valid"),
            json!({ "settingsVersion": 1, "workbench.theme": "k8x-dark" }),
            "{ws:?}"
        );
        assert_eq!(names_in(&dir), vec!["settings.json"], "no backup for an edit");
    }
}

#[test]
fn za07_apply_appends_after_any_parser_whitespace_before_a_trailing_comma() {
    for ws in PARSER_ONLY_WHITESPACE {
        let t = TempDir::new("ws-apply");
        let dir = t.create_store_dir();
        write_file(
            &dir,
            &format!("{{\n  \"settingsVersion\": 1,\n  \"table.density\": \"comfortable\"{ws},\n}}\n"),
        );
        let store = SettingsStore::new(dir);
        store
            .apply(&dark())
            .unwrap_or_else(|e| panic!("apply with {ws:?} before a trailing comma: {e}"));
        let raw = fs::read_to_string(store.path()).expect("read");
        assert_eq!(
            load_jsonc(&raw).expect("valid"),
            json!({ "settingsVersion": 1, "table.density": "comfortable", "workbench.theme": "k8x-dark" }),
            "{ws:?}"
        );
    }
}

// ---- L4: Windows settings dir must be a local drive path ----------------------

#[cfg(windows)]
#[test]
fn za07_windows_settings_dir_accepts_only_drive_letter_paths() {
    let env_of = |p: PathBuf| SettingsDirEnv {
        local_app_data: Some(p),
        xdg_config_home: None,
        home: None,
    };
    // Refused BEFORE any file-system call (no SMB/NTLM touch, no device open).
    for bad in [
        r"\\127.0.0.1\k8x-za07-none$\Local",
        r"\\localhost\k8x-za07-none\Local",
        r"\\?\UNC\127.0.0.1\k8x-za07-none\Local",
        r"\\.\pipe\k8x-za07",
        r"\\.\C:\k8x-za07\Local",
        r"\\?\GLOBALROOT\Device\k8x-za07\Local",
    ] {
        assert!(
            matches!(
                settings_dir(&env_of(PathBuf::from(bad))),
                Err(ConfigError::NotWritable { .. })
            ),
            "{bad} must be refused (only Disk / VerbatimDisk prefixes)"
        );
    }
    let base = std::env::temp_dir().join("k8x-za07-env").join("Local");
    assert_eq!(
        settings_dir(&env_of(base.clone())).expect("drive path"),
        base.join("k8x").join("config")
    );
    let verbatim = PathBuf::from(format!(r"\\?\{}", base.display()));
    assert_eq!(
        settings_dir(&env_of(verbatim.clone())).expect("verbatim drive path"),
        verbatim.join("k8x").join("config")
    );
}

// ---- L5: trust-path pins (junction, hard link, .bak directory) ---------------

#[cfg(windows)]
#[test]
fn za07_windows_junction_store_dir_is_untrusted_and_never_written() {
    let t = TempDir::new("junction");
    let real = t.0.join("real");
    fs::create_dir_all(&real).expect("test-only: mkdir");
    let text = r#"{ "settingsVersion": 1, "confirm.typedDelete": false }"#;
    write_file(&real, text);
    let link = t.store_dir();
    // Junctions need no privilege (unlike symlinks); a failure here must fail
    // the test, never skip it.
    let status = std::process::Command::new("cmd")
        .arg("/c")
        .arg("mklink")
        .arg("/J")
        .arg(&link)
        .arg(&real)
        .stdout(std::process::Stdio::null())
        .status()
        .expect("test-only: run cmd");
    assert!(status.success(), "test-only: mklink /J failed");
    let store = SettingsStore::new(link);
    let snap = store.load();
    assert!(
        snap.values.confirm_typed_delete,
        "a junction never weakens safety"
    );
    assert_eq!(snap.warnings, vec![SettingsWarning::Untrusted]);
    assert!(!snap.writable);
    assert!(matches!(
        store.apply(&dark()),
        Err(ConfigError::NotWritable { .. })
    ));
    assert!(matches!(store.reset(&[]), Err(ConfigError::NotWritable { .. })));
    assert_eq!(
        fs::read_to_string(real.join(SETTINGS_FILE_NAME)).expect("read"),
        text
    );
    assert_eq!(
        names_in(&real),
        vec!["settings.json"],
        "nothing written behind the junction"
    );
}

#[test]
fn za07_hardlinked_settings_file_is_never_written_through() {
    let t = TempDir::new("hardlink");
    let dir = t.create_store_dir();
    let twin = t.0.join("twin.json");
    let text = r#"{ "settingsVersion": 1, "table.density": "comfortable" }"#;
    fs::write(&twin, text).expect("test-only: write");
    set_mode(&twin, 0o600);
    fs::hard_link(&twin, dir.join(SETTINGS_FILE_NAME)).expect("test-only: hard link");
    let store = SettingsStore::new(dir);
    store.apply(&dark()).expect("write replaces the directory entry");
    assert_eq!(
        fs::read_to_string(&twin).expect("read twin"),
        text,
        "the other name of a hard link is never written"
    );
    let after = store.load();
    assert_eq!(after.values.workbench_theme, ThemePreference::K8xDark);
    assert_eq!(after.values.table_density, Density::Comfortable);
}

#[test]
fn za07_backup_path_occupied_by_a_directory_fails_closed() {
    let t = TempDir::new("bak-dir");
    let dir = t.create_store_dir();
    let old = "{ \"confirm.typedDelete\": oops\n";
    write_file(&dir, old);
    fs::create_dir(dir.join(format!("{SETTINGS_FILE_NAME}{SETTINGS_BACKUP_SUFFIX}")))
        .expect("test-only: mkdir");
    let store = SettingsStore::new(dir.clone());
    assert!(matches!(store.apply(&dark()), Err(ConfigError::Io { .. })));
    assert!(matches!(store.reset(&[]), Err(ConfigError::Io { .. })));
    assert_eq!(
        fs::read_to_string(store.path()).expect("read"),
        old,
        "original untouched"
    );
    assert_eq!(
        names_in(&dir),
        vec!["settings.json", "settings.json.bak"],
        "no temporary file left behind"
    );
    let snap = store.load();
    assert_eq!(snap.warnings, vec![SettingsWarning::Corrupt]);
    assert!(snap.values.confirm_typed_delete);
}

// ---------------------------------------------------------------- CS-26-0 workbench.groupColors
// openspec/changes/cs-26-kind-colors/design.md section "26-0" (R-26-3).
// Maintainer 2026-11-18: 7 colours, one per sidebar group; palette
// user-editable in Settings.

fn hex(text: &str) -> HexColor {
    HexColor::parse(text).expect("test-only: valid hex")
}

#[test]
fn cs26_hex_color_parse_is_strict_and_normalizes_to_lowercase() {
    for (input, out) in [
        ("#1a2b3c", "#1a2b3c"),
        ("#1A2B3C", "#1a2b3c"),
        ("#000000", "#000000"),
        ("#FFFFFF", "#ffffff"),
    ] {
        let c = HexColor::parse(input).unwrap_or_else(|| panic!("{input} must parse"));
        assert_eq!(c.to_hex(), out, "{input}");
        assert_eq!(serde_json::to_value(c).expect("test-only"), json!(out), "{input}");
        let back: HexColor = serde_json::from_value(json!(input)).expect("test-only: valid");
        assert_eq!(back, c, "{input}");
    }
    for bad in [
        "",
        "#",
        "#fff",
        "#12345",
        "#1234567",
        "#1a2b3c80",
        "1a2b3c",
        " #1a2b3c",
        "#1a2b3c ",
        "#1a2b3c\n",
        "#gggggg",
        "red",
        "var(--color-bg)",
        "#1a2b3c;background:url(x)",
        "\u{ff03}1a2b3c",
        "#\u{ff11}a2b3c",
    ] {
        assert_eq!(HexColor::parse(bad), None, "{bad:?}");
        assert!(serde_json::from_value::<HexColor>(json!(bad)).is_err(), "{bad:?}");
    }
    assert!(serde_json::from_value::<HexColor>(json!(0x1a2b3c)).is_err());
    assert!(serde_json::from_value::<HexColor>(json!(null)).is_err());
}

#[test]
fn cs26_settings_and_patch_stay_copy_and_specta() {
    fn assert_copy<T: Copy>() {}
    fn assert_specta<T: specta::Type>() {}
    assert_copy::<Settings>();
    assert_copy::<SettingsPatch>();
    assert_copy::<GroupColors>();
    assert_copy::<HexColor>();
    assert_specta::<GroupColors>();
    assert_specta::<HexColor>();
}

#[test]
fn cs26_group_colors_wire_shape_omits_absent_groups() {
    assert_eq!(
        serde_json::to_value(GroupColors::default()).expect("test-only"),
        json!({})
    );
    let g = GroupColors {
        workloads: Some(hex("#AABBCC")),
        custom: Some(hex("#010203")),
        ..GroupColors::default()
    };
    assert_eq!(
        serde_json::to_value(g).expect("test-only"),
        json!({ "workloads": "#aabbcc", "custom": "#010203" })
    );
    let all: GroupColors = serde_json::from_value(json!({
        "cluster": "#000001", "workloads": "#000002", "config": "#000003", "network": "#000004",
        "storage": "#000005", "access": "#000006", "custom": "#000007"
    }))
    .expect("all 7 group ids are accepted");
    assert_eq!(all.cluster, Some(hex("#000001")));
    assert_eq!(all.access, Some(hex("#000006")));
    assert_eq!(all.custom, Some(hex("#000007")));
    // `null` = absent (theme default).
    let null_ok: GroupColors = serde_json::from_value(json!({ "cluster": null })).expect("null = absent");
    assert_eq!(null_ok, GroupColors::default());
}

#[test]
fn cs26_patch_accepts_group_colors_and_rejects_bad_ones() {
    let ok: SettingsPatch = serde_json::from_value(json!({
        "workbenchGroupColors": { "network": "#00ff00" }
    }))
    .expect("valid patch");
    assert_eq!(
        ok.workbench_group_colors,
        Some(GroupColors {
            network: Some(hex("#00ff00")),
            ..GroupColors::default()
        })
    );
    assert_eq!(ok.keys(), vec![SettingKey::WorkbenchGroupColors]);
    let empty_obj: SettingsPatch =
        serde_json::from_value(json!({ "workbenchGroupColors": {} })).expect("{} is a valid value");
    assert_eq!(empty_obj.keys(), vec![SettingKey::WorkbenchGroupColors]);
    for bad in [
        json!({ "workbenchGroupColors": "#000000" }),
        json!({ "workbenchGroupColors": ["#000000"] }),
        json!({ "workbenchGroupColors": { "pods": "#000000" } }),
        json!({ "workbenchGroupColors": { "Cluster": "#000000" } }),
        json!({ "workbenchGroupColors": { "cluster": "#fff" } }),
        json!({ "workbenchGroupColors": { "cluster": "red; background:url(x)" } }),
        json!({ "workbenchGroupColors": { "cluster": 123 } }),
        json!({ "workbench.groupColors": {} }),
    ] {
        assert!(
            serde_json::from_value::<SettingsPatch>(bad.clone()).is_err(),
            "{bad}"
        );
    }
    assert_eq!(
        SettingKey::parse("workbench.groupColors"),
        Some(SettingKey::WorkbenchGroupColors)
    );
    assert_eq!(SettingKey::ALL.get(4), Some(&SettingKey::WorkbenchGroupColors));
}

#[test]
fn cs26_group_colors_parse_from_file() {
    let snap = parse_settings(
        r##"{
  // user palette
  "workbench.groupColors": { "workloads": "#AABBCC", "network": "#102030" }
}"##,
    );
    assert!(snap.warnings.is_empty(), "{:?}", snap.warnings);
    assert_eq!(snap.modified, vec![SettingKey::WorkbenchGroupColors]);
    assert_eq!(
        snap.values.workbench_group_colors,
        GroupColors {
            workloads: Some(hex("#aabbcc")),
            network: Some(hex("#102030")),
            ..GroupColors::default()
        }
    );
    let wire = serde_json::to_value(&snap).expect("test-only");
    assert_eq!(
        wire["values"]["workbenchGroupColors"],
        json!({ "workloads": "#aabbcc", "network": "#102030" })
    );
    // An empty object is a valid (all-defaults) value.
    let empty = parse_settings(r#"{ "workbench.groupColors": {} }"#);
    assert!(empty.warnings.is_empty(), "{:?}", empty.warnings);
    assert_eq!(empty.modified, vec![SettingKey::WorkbenchGroupColors]);
    assert_eq!(empty.values, Settings::default());
}

#[test]
fn cs26_invalid_group_colors_fall_back_whole_key_and_never_echo() {
    for bad in [
        r##"{ "pods": "#000000" }"##,
        r##"{ "cluster": "#SECRET-MARKER" }"##,
        r##"{ "cluster": "#000000", "network": "SECRET-MARKER" }"##,
        r##"{ "cluster": "#000000", "SECRET-MARKER": "#000000" }"##,
        r##"{ "cluster": "#fff" }"##,
        r##"{ "cluster": 7 }"##,
        r##""#000000""##,
        r##"["#000000"]"##,
        "true",
        "null",
    ] {
        let snap = parse_settings(&format!(
            r#"{{ "confirm.typedDelete": false, "workbench.groupColors": {bad} }}"#
        ));
        assert_eq!(
            snap.values.workbench_group_colors,
            GroupColors::default(),
            "whole key falls back: {bad}"
        );
        assert!(!snap.values.confirm_typed_delete, "other keys still read: {bad}");
        assert_eq!(snap.modified, vec![SettingKey::ConfirmTypedDelete], "{bad}");
        assert_eq!(
            snap.warnings,
            vec![SettingsWarning::InvalidValue {
                key: SettingKey::WorkbenchGroupColors
            }],
            "{bad}"
        );
        let wire = serde_json::to_string(&snap).expect("test-only");
        assert!(!wire.contains("MARKER"), "values must never be echoed: {wire}");
    }
    // Duplicate root key: last-wins serde vs first-entry splice => corrupt.
    let dup = parse_settings(
        r##"{ "workbench.groupColors": { "cluster": "#000000" }, "workbench.groupColors": {} }"##,
    );
    assert_eq!(dup.warnings, vec![SettingsWarning::Corrupt]);
    assert_eq!(dup.values, Settings::default());
}

#[test]
fn cs26_group_colors_write_replace_and_reset_through_the_store() {
    let t = TempDir::new("group-colors");
    let dir = t.create_store_dir();
    let store = SettingsStore::new(dir.clone());
    write_file(
        &dir,
        "{\n  // keep\n  \"settingsVersion\": 1,\n  \"table.density\": \"comfortable\",\n  \"x.unknown\": 1\n}\n",
    );
    let first = GroupColors {
        workloads: Some(hex("#112233")),
        access: Some(hex("#ABCDEF")),
        ..GroupColors::default()
    };
    let snap = store
        .apply(&SettingsPatch {
            workbench_group_colors: Some(first),
            ..SettingsPatch::default()
        })
        .expect("apply");
    assert_eq!(snap.values.workbench_group_colors, first);
    assert_eq!(
        snap.values.table_density,
        Density::Comfortable,
        "untouched key kept"
    );
    assert_eq!(
        snap.modified,
        vec![SettingKey::TableDensity, SettingKey::WorkbenchGroupColors]
    );
    let raw = fs::read_to_string(store.path()).expect("read");
    assert!(raw.contains("// keep"), "{raw}");
    let v = load_jsonc(&raw).expect("valid");
    assert_eq!(
        v["workbench.groupColors"],
        json!({ "workloads": "#112233", "access": "#abcdef" }),
        "stored lowercase, absent groups omitted"
    );
    assert_eq!(v["x.unknown"], json!(1), "unknown key kept");
    assert_eq!(store.load(), snap);

    // A second patch REPLACES the whole object (no merge).
    let second = GroupColors {
        network: Some(hex("#445566")),
        ..GroupColors::default()
    };
    let snap2 = store
        .apply(&SettingsPatch {
            workbench_group_colors: Some(second),
            ..SettingsPatch::default()
        })
        .expect("apply 2");
    assert_eq!(snap2.values.workbench_group_colors, second);
    let v2 = load_jsonc(&fs::read_to_string(store.path()).expect("read")).expect("valid");
    assert_eq!(v2["workbench.groupColors"], json!({ "network": "#445566" }));

    let reset = store.reset(&[SettingKey::WorkbenchGroupColors]).expect("reset");
    assert_eq!(reset.values.workbench_group_colors, GroupColors::default());
    assert_eq!(reset.values.table_density, Density::Comfortable);
    assert_eq!(reset.modified, vec![SettingKey::TableDensity]);
    let v3 = load_jsonc(&fs::read_to_string(store.path()).expect("read")).expect("valid");
    assert!(v3.get("workbench.groupColors").is_none(), "{v3}");
}

#[test]
fn cs26_group_colors_write_keeps_an_invalid_untouched_entry_and_refuses_newer_files() {
    // Writing another key leaves an invalid groupColors entry as is.
    let t = TempDir::new("group-colors-invalid");
    let dir = t.create_store_dir();
    let store = SettingsStore::new(dir.clone());
    write_file(
        &dir,
        "{ \"settingsVersion\": 1, \"workbench.groupColors\": { \"pods\": \"#000000\" } }",
    );
    let snap = store.apply(&dark()).expect("apply");
    assert_eq!(
        snap.warnings,
        vec![SettingsWarning::InvalidValue {
            key: SettingKey::WorkbenchGroupColors
        }]
    );
    let v = load_jsonc(&fs::read_to_string(store.path()).expect("read")).expect("valid");
    assert_eq!(v["workbench.groupColors"], json!({ "pods": "#000000" }));

    // Newer file version: read-only, refused, file untouched.
    let t2 = TempDir::new("group-colors-newer");
    let dir2 = t2.create_store_dir();
    let store2 = SettingsStore::new(dir2.clone());
    let text = "{ \"settingsVersion\": 2 }";
    write_file(&dir2, text);
    let err = store2
        .apply(&SettingsPatch {
            workbench_group_colors: Some(GroupColors {
                cluster: Some(hex("#000000")),
                ..GroupColors::default()
            }),
            ..SettingsPatch::default()
        })
        .expect_err("newer version is read-only");
    assert!(matches!(err, ConfigError::NewerVersion { .. }), "{err:?}");
    assert_eq!(fs::read_to_string(store2.path()).expect("read"), text);
}

// ---------------------------------------------------------------- CS-26-0b
// openspec/changes/cs-26-kind-colors/design.md R-26-9 (Zone A): three strict
// boolean panel-pin settings, default `true`. Written against the wire/JSON
// form so the file compiles before the new fields exist (red at runtime).
// Implementer note: `SettingsPatch` AND the private `SettingsPatchWire` twin
// must both gain the 3 fields.

/// (patch/`Settings` wire field, setting key) of each 26-0b setting.
const PIN_FIELDS: [(&str, &str); 3] = [
    ("workbenchSideBarPinned", "workbench.sideBar.pinned"),
    ("workbenchPanelPinned", "workbench.panel.pinned"),
    ("workbenchAuxBarPinned", "workbench.auxBar.pinned"),
];

/// Exact camelCase key set of `SettingsPatch` / `Settings` (CS-H10 adds
/// `terminalWindowsShell`; superseded from 8 keys).
const PATCH_WIRE_KEYS: [&str; 20] = [
    "confirmTypedDelete",
    "inspectorKeepDeletedSnapshot",
    "inspectorPodLayout",
    "inspectorPodRawJson",
    "inspectorRememberCollapsed",
    "inspectorSectionShortcuts",
    "inspectorServiceEndpoints",
    "inspectorWidth",
    "tableConfirmTypeThreshold",
    "tableDensity",
    "tableHiddenRowsOnFilter",
    "tableRowMenuHover",
    "tableSortCycle",
    "terminalWindowsShell",
    "windowOnClusterSwitch",
    "workbenchAuxBarPinned",
    "workbenchGroupColors",
    "workbenchPanelPinned",
    "workbenchSideBarPinned",
    "workbenchTheme",
];

fn sorted_keys(v: &Value) -> Vec<String> {
    let mut k: Vec<String> = v
        .as_object()
        .expect("test-only: object")
        .keys()
        .cloned()
        .collect();
    k.sort();
    k
}

#[test]
fn cs26b_key_set_grows_to_eight_with_pins_defaulting_true() {
    // Superseded by CS-H10 (9 keys), CS-34-2 (16 keys) and CS-35 (20 keys);
    // the pins stay at positions 5..8.
    assert_eq!(SettingKey::ALL.len(), 20);
    let tail: Vec<&str> = SettingKey::ALL
        .iter()
        .skip(5)
        .take(3)
        .map(|k| k.as_str())
        .collect();
    assert_eq!(
        tail,
        [
            "workbench.sideBar.pinned",
            "workbench.panel.pinned",
            "workbench.auxBar.pinned"
        ]
    );
    for (_, key) in PIN_FIELDS {
        let parsed = SettingKey::parse(key).unwrap_or_else(|| panic!("{key} must parse"));
        assert_eq!(parsed.as_str(), key);
    }
    let wire = serde_json::to_value(Settings::default()).expect("test-only");
    assert_eq!(sorted_keys(&wire), PATCH_WIRE_KEYS);
    for (field, _) in PIN_FIELDS {
        assert_eq!(wire[field], json!(true), "{field} defaults to true (OQ-26-19)");
    }
    let snap = serde_json::to_value(SettingsSnapshot::defaults()).expect("test-only");
    assert_eq!(snap["modified"], json!([]));
}

#[test]
fn cs26b_patch_accepts_bool_and_rejects_bad_values() {
    for (field, key) in PIN_FIELDS {
        for b in [true, false] {
            let p: SettingsPatch =
                serde_json::from_value(json!({ field: b })).unwrap_or_else(|e| panic!("{field}: {e}"));
            let keys: Vec<&str> = p.keys().iter().map(|k| k.as_str()).collect();
            assert_eq!(keys, [key], "{field}");
            assert_eq!(serde_json::to_value(p).expect("test-only")[field], json!(b));
        }
        for bad in [
            json!("true"),
            json!("false"),
            json!(0),
            json!(1),
            json!([true]),
            json!({ "pinned": true }),
        ] {
            let patch = json!({ field: bad });
            assert!(
                serde_json::from_value::<SettingsPatch>(patch.clone()).is_err(),
                "{patch}"
            );
        }
        // The dotted setting name and lookalikes are not patch fields.
        for name in [key, "workbenchSidebarPinned", "workbenchSideBarPinned2"] {
            assert!(
                serde_json::from_value::<SettingsPatch>(json!({ name: true })).is_err(),
                "{name}"
            );
        }
    }
}

#[test]
fn cs26b_every_patch_field_rejects_wrong_types_and_unknown_siblings() {
    // Each of the 8 fields: a wrong-typed value is rejected, and so is an
    // unknown field next to valid ones (Fable 26-0 Low-1: patch/wire drift).
    let wrong: [(&str, Value); 8] = [
        ("workbenchTheme", json!(1)),
        ("tableDensity", json!(true)),
        ("confirmTypedDelete", json!("yes")),
        ("windowOnClusterSwitch", json!([])),
        ("workbenchGroupColors", json!(false)),
        ("workbenchSideBarPinned", json!("yes")),
        ("workbenchPanelPinned", json!(2)),
        ("workbenchAuxBarPinned", json!({})),
    ];
    let valid = all_some_patch_wire();
    assert!(serde_json::from_value::<SettingsPatch>(valid.clone()).is_ok());
    for (field, bad) in wrong {
        let mut p = valid.clone();
        p[field] = bad;
        assert!(serde_json::from_value::<SettingsPatch>(p.clone()).is_err(), "{p}");
    }
    let mut q = valid;
    q["extraField"] = json!(true);
    assert!(serde_json::from_value::<SettingsPatch>(q.clone()).is_err(), "{q}");
}

#[test]
fn cs26b_all_some_patch_round_trips_with_the_exact_key_set() {
    let patch: SettingsPatch =
        serde_json::from_value(all_some_patch_wire()).expect("all-Some patch is valid");
    assert_eq!(patch.keys(), SettingKey::ALL.to_vec());
    let wire = serde_json::to_value(patch).expect("test-only");
    assert_eq!(sorted_keys(&wire), PATCH_WIRE_KEYS, "serialized key set");
    assert_eq!(
        wire,
        all_some_patch_wire(),
        "serialize is the inverse of deserialize"
    );
    let back: SettingsPatch = serde_json::from_value(wire).expect("round trip");
    assert_eq!(back, patch);
}

#[test]
fn cs26b_rejected_patch_error_text_never_echoes_the_value() {
    // Fable 26-0 Low-2. Values only: serde's own `unknown field` text for a
    // stray key is not pinned. Needs static error text for the new booleans
    // (serde would print `invalid type: string "..."`).
    const MARKER: &str = "ZZ-MARKER-0b17";
    for field in [
        "workbenchGroupColors",
        "workbenchSideBarPinned",
        "workbenchPanelPinned",
        "workbenchAuxBarPinned",
    ] {
        for bad in [json!(MARKER), json!([MARKER]), json!({ "cluster": MARKER })] {
            let patch = json!({ field: bad });
            let err = serde_json::from_value::<SettingsPatch>(patch.clone()).expect_err("rejected");
            assert!(!err.to_string().contains(MARKER), "{patch} -> {err}");
            assert!(!format!("{err:?}").contains(MARKER), "{patch}");
        }
    }
}

#[test]
fn cs26b_group_colors_null_is_untouched_and_the_sequence_form_is_rejected() {
    let p: SettingsPatch =
        serde_json::from_value(json!({ "workbenchGroupColors": null })).expect("null = absent");
    assert!(p.keys().is_empty(), "{:?}", p.keys());
    assert_eq!(p, SettingsPatch::default());
    // Serde maps a JSON array onto struct fields positionally; a patch is an
    // object only: the 5-element form of Fable 26-0 Low-2 ...
    assert!(serde_json::from_value::<SettingsPatch>(json!([null, null, null, null, ["#000000"]])).is_err());
    // ... and the 8-field forms that would silently set a pin boolean.
    for seq in [
        json!([null, null, null, null, null, false, null, null]),
        json!([null, null, null, null, null, null, false, null]),
        json!([null, null, null, null, null, null, null, false]),
        json!([]),
    ] {
        assert!(
            serde_json::from_value::<SettingsPatch>(seq.clone()).is_err(),
            "sequence form accepted: {seq}"
        );
    }
}

#[test]
fn cs26b_pins_parse_from_file_and_report_modified() {
    let snap = parse_settings(
        r#"{
  // panels
  "workbench.sideBar.pinned": false,
  "workbench.auxBar.pinned": false
}"#,
    );
    assert!(snap.warnings.is_empty(), "{:?}", snap.warnings);
    assert_eq!(
        serde_json::to_value(&snap.modified).expect("test-only"),
        json!(["workbench.sideBar.pinned", "workbench.auxBar.pinned"])
    );
    let wire = serde_json::to_value(&snap).expect("test-only");
    assert_eq!(wire["values"]["workbenchSideBarPinned"], json!(false));
    assert_eq!(wire["values"]["workbenchPanelPinned"], json!(true));
    assert_eq!(wire["values"]["workbenchAuxBarPinned"], json!(false));
}

#[test]
fn cs26b_invalid_pin_values_fall_back_to_true_with_a_warning_and_never_echo() {
    for (field, key) in PIN_FIELDS {
        for bad in [
            r#""MARKER-yes""#,
            "0",
            "1",
            "null",
            r#"["MARKER"]"#,
            r#"{ "MARKER": true }"#,
        ] {
            let snap = parse_settings(&format!(r#"{{ "confirm.typedDelete": false, "{key}": {bad} }}"#));
            let wire = serde_json::to_value(&snap).expect("test-only");
            assert_eq!(wire["values"][field], json!(true), "{key} = {bad}: default");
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
fn cs26b_duplicate_pin_keys_are_corrupt() {
    for (_, key) in PIN_FIELDS {
        let snap = parse_settings(&format!(r#"{{ "{key}": true, "{key}": false }}"#));
        assert_eq!(snap.warnings, vec![SettingsWarning::Corrupt], "{key}");
        assert_eq!(snap.values, Settings::default(), "{key}");
    }
}

#[test]
fn cs26b_pins_write_and_reset_through_the_store() {
    let t = TempDir::new("pins");
    let dir = t.create_store_dir();
    let store = SettingsStore::new(dir.clone());
    write_file(
        &dir,
        "{\n  // keep\n  \"settingsVersion\": 1,\n  \"table.density\": \"comfortable\",\n  \"x.unknown\": 1\n}\n",
    );
    let patch: SettingsPatch = serde_json::from_value(json!({
        "workbenchPanelPinned": false,
        "workbenchAuxBarPinned": true
    }))
    .expect("valid patch");
    let snap = store.apply(&patch).expect("apply");
    let wire = serde_json::to_value(&snap).expect("test-only");
    assert_eq!(wire["values"]["workbenchPanelPinned"], json!(false));
    assert_eq!(wire["values"]["workbenchAuxBarPinned"], json!(true));
    assert_eq!(wire["values"]["workbenchSideBarPinned"], json!(true));
    assert_eq!(
        wire["modified"],
        json!([
            "table.density",
            "workbench.panel.pinned",
            "workbench.auxBar.pinned"
        ]),
        "written pins count as modified, in canonical order"
    );
    let raw = fs::read_to_string(store.path()).expect("read");
    assert!(raw.contains("// keep"), "{raw}");
    let v = load_jsonc(&raw).expect("valid");
    assert_eq!(v["workbench.panel.pinned"], json!(false));
    assert_eq!(v["workbench.auxBar.pinned"], json!(true));
    assert!(
        v.get("workbench.sideBar.pinned").is_none(),
        "untouched key not written"
    );
    assert_eq!(v["x.unknown"], json!(1));
    assert_eq!(store.load(), snap);

    let key = SettingKey::parse("workbench.panel.pinned").expect("test-only: 26-0b key");
    let reset = store.reset(&[key]).expect("reset");
    let rwire = serde_json::to_value(&reset).expect("test-only");
    assert_eq!(rwire["values"]["workbenchPanelPinned"], json!(true));
    assert_eq!(rwire["values"]["tableDensity"], json!("comfortable"));
    let v2 = load_jsonc(&fs::read_to_string(store.path()).expect("read")).expect("valid");
    assert!(v2.get("workbench.panel.pinned").is_none(), "{v2}");
    assert_eq!(v2["workbench.auxBar.pinned"], json!(true), "other pin kept");
}

#[test]
fn cs26b_pin_write_is_refused_on_a_newer_file_and_keeps_an_invalid_entry() {
    let t = TempDir::new("pins-newer");
    let dir = t.create_store_dir();
    let store = SettingsStore::new(dir.clone());
    let text = "{ \"settingsVersion\": 2 }";
    write_file(&dir, text);
    let patch: SettingsPatch =
        serde_json::from_value(json!({ "workbenchSideBarPinned": false })).expect("valid patch");
    let err = store.apply(&patch).expect_err("newer version is read-only");
    assert!(matches!(err, ConfigError::NewerVersion { .. }), "{err:?}");
    assert_eq!(fs::read_to_string(store.path()).expect("read"), text);

    let t2 = TempDir::new("pins-invalid");
    let dir2 = t2.create_store_dir();
    let store2 = SettingsStore::new(dir2.clone());
    write_file(
        &dir2,
        "{ \"settingsVersion\": 1, \"workbench.auxBar.pinned\": \"MARKER\" }",
    );
    let snap = store2.apply(&dark()).expect("apply");
    assert_eq!(
        serde_json::to_value(&snap.warnings).expect("test-only"),
        json!([{ "kind": "invalidValue", "key": "workbench.auxBar.pinned" }])
    );
    let v = load_jsonc(&fs::read_to_string(store2.path()).expect("read")).expect("valid");
    assert_eq!(
        v["workbench.auxBar.pinned"],
        json!("MARKER"),
        "untouched invalid entry kept"
    );
}

#[test]
fn cs26b_settings_and_patch_stay_copy_and_specta() {
    fn assert_copy<T: Copy>() {}
    fn assert_specta<T: specta::Type>() {}
    assert_copy::<Settings>();
    assert_copy::<SettingsPatch>();
    assert_specta::<Settings>();
    assert_specta::<SettingsPatch>();
    assert_specta::<SettingsSnapshot>();
    assert_specta::<SettingKey>();
}

// ---------------------------------------------------------------- CS-H10
// openspec/changes/cs-h10-windows-shell (Zone A): `terminal.windowsShell`,
// a closed enum `powershell | cmd | gitBash`, default `powershell`.

#[test]
fn csh10_windows_shell_key_is_last_and_defaults_to_powershell() {
    // Superseded by CS-34-2 and CS-35: the `inspector.*` and `table.*` keys
    // are appended after it, so it stays at index 8.
    assert_eq!(
        SettingKey::ALL.get(8).map(|k| k.as_str()),
        Some("terminal.windowsShell")
    );
    let parsed = SettingKey::parse("terminal.windowsShell").expect("key parses");
    assert_eq!(parsed.as_str(), "terminal.windowsShell");
    let wire = serde_json::to_value(Settings::default()).expect("test-only");
    assert_eq!(wire["terminalWindowsShell"], json!("powershell"));
}

#[test]
fn csh10_patch_accepts_the_three_shells_and_rejects_anything_else() {
    for v in ["powershell", "cmd", "gitBash"] {
        let p: SettingsPatch = serde_json::from_value(json!({ "terminalWindowsShell": v }))
            .unwrap_or_else(|e| panic!("{v}: {e}"));
        let keys: Vec<&str> = p.keys().iter().map(|k| k.as_str()).collect();
        assert_eq!(keys, ["terminal.windowsShell"], "{v}");
        assert_eq!(
            serde_json::to_value(p).expect("test-only")["terminalWindowsShell"],
            json!(v)
        );
    }
    for bad in [
        json!("bash"),
        json!("PowerShell"),
        json!("git-bash"),
        json!("wsl"),
        json!("C:/Windows/System32/cmd.exe"),
        json!(""),
        json!(1),
        json!(true),
        json!(["cmd"]),
        json!({ "program": "cmd" }),
    ] {
        let patch = json!({ "terminalWindowsShell": bad });
        assert!(
            serde_json::from_value::<SettingsPatch>(patch.clone()).is_err(),
            "{patch}"
        );
    }
}

#[test]
fn csh10_file_value_round_trips_and_an_unknown_value_falls_back_with_a_warning() {
    let s = parse_settings(r#"{ "terminal.windowsShell": "cmd" }"#);
    let wire = serde_json::to_value(s.values).expect("test-only");
    assert_eq!(wire["terminalWindowsShell"], json!("cmd"));
    assert!(s.modified.iter().any(|k| k.as_str() == "terminal.windowsShell"));

    let bad = parse_settings(r#"{ "terminal.windowsShell": "C:/evil/sh.exe" }"#);
    let wire = serde_json::to_value(bad.values).expect("test-only");
    assert_eq!(
        wire["terminalWindowsShell"],
        json!("powershell"),
        "fail closed to default"
    );
    assert!(!bad.warnings.is_empty(), "invalid value is reported");
}

// ---------------------------------------------------------------- CS-34-2
// openspec/changes/cs-34-inspector-ux (Zone A): seven `inspector.*` keys
// appended after `terminal.windowsShell`; width is an integer 320..=640.

use k8x_config::settings::{
    INSPECTOR_WIDTH_DEFAULT, INSPECTOR_WIDTH_MAX, INSPECTOR_WIDTH_MIN, InspectorPodLayout,
};

/// (patch wire field, setting key) of each CS-34 key.
const CS34_KEYS: [(&str, &str); 7] = [
    ("inspectorPodLayout", "inspector.podLayout"),
    ("inspectorRememberCollapsed", "inspector.rememberCollapsed"),
    ("inspectorWidth", "inspector.width"),
    ("inspectorServiceEndpoints", "inspector.serviceEndpoints"),
    ("inspectorSectionShortcuts", "inspector.sectionShortcuts"),
    ("inspectorPodRawJson", "inspector.podRawJson"),
    ("inspectorKeepDeletedSnapshot", "inspector.keepDeletedSnapshot"),
];

#[test]
fn cs34_keys_are_appended_in_order_with_design_defaults() {
    // Merge ruling R-M-35-1: CS-35 appends 4 table.* keys after these 7.
    let tail: Vec<&str> = SettingKey::ALL
        .iter()
        .skip(9)
        .take(CS34_KEYS.len())
        .map(|k| k.as_str())
        .collect();
    let want: Vec<&str> = CS34_KEYS.iter().map(|(_, k)| *k).collect();
    assert_eq!(tail, want);
    for (_, key) in CS34_KEYS {
        let parsed = SettingKey::parse(key).expect("key parses");
        assert_eq!(parsed.as_str(), key);
    }
    assert_eq!(
        (INSPECTOR_WIDTH_MIN, INSPECTOR_WIDTH_MAX, INSPECTOR_WIDTH_DEFAULT),
        (320, 640, 400)
    );
    let s = Settings::default();
    assert_eq!(s.inspector_pod_layout, InspectorPodLayout::Sections);
    assert!(s.inspector_remember_collapsed);
    assert_eq!(s.inspector_width, 400);
    assert!(s.inspector_service_endpoints);
    assert!(!s.inspector_section_shortcuts);
    assert!(!s.inspector_pod_raw_json);
    assert!(s.inspector_keep_deleted_snapshot);
}

#[test]
fn cs34_patch_accepts_valid_values_and_names_one_key_each() {
    let cases = [
        ("inspectorPodLayout", json!("tabs")),
        ("inspectorPodLayout", json!("sections")),
        ("inspectorRememberCollapsed", json!(false)),
        ("inspectorWidth", json!(320)),
        ("inspectorWidth", json!(640)),
        ("inspectorWidth", json!(512)),
        ("inspectorServiceEndpoints", json!(false)),
        ("inspectorSectionShortcuts", json!(true)),
        ("inspectorPodRawJson", json!(true)),
        ("inspectorKeepDeletedSnapshot", json!(false)),
    ];
    for (field, v) in cases {
        let p: SettingsPatch = serde_json::from_value(json!({ field: v.clone() }))
            .unwrap_or_else(|e| panic!("{field}={v}: {e}"));
        let key = CS34_KEYS
            .iter()
            .find(|(f, _)| *f == field)
            .map(|(_, k)| *k)
            .expect("test-only");
        let keys: Vec<&str> = p.keys().iter().map(|k| k.as_str()).collect();
        assert_eq!(keys, [key], "{field}");
        assert_eq!(serde_json::to_value(p).expect("test-only")[field], v, "{field}");
    }
}

#[test]
fn cs34_patch_rejects_bad_values() {
    let bad = [
        ("inspectorPodLayout", json!("grid")),
        ("inspectorPodLayout", json!("Tabs")),
        ("inspectorPodLayout", json!(1)),
        ("inspectorWidth", json!(319)),
        ("inspectorWidth", json!(641)),
        ("inspectorWidth", json!(0)),
        ("inspectorWidth", json!(-400)),
        ("inspectorWidth", json!(400.5)),
        ("inspectorWidth", json!("400")),
        ("inspectorWidth", json!(65_936)),
        ("inspectorRememberCollapsed", json!("true")),
        ("inspectorServiceEndpoints", json!(1)),
        ("inspectorSectionShortcuts", json!("false")),
        ("inspectorPodRawJson", json!([])),
        ("inspectorKeepDeletedSnapshot", json!({})),
    ];
    for (field, v) in bad {
        let patch = json!({ field: v });
        assert!(
            serde_json::from_value::<SettingsPatch>(patch.clone()).is_err(),
            "{patch}"
        );
    }
}

#[test]
fn cs34_file_values_parse_and_out_of_range_width_falls_back_with_a_warning() {
    let s = parse_settings(
        r#"{ "inspector.podLayout": "tabs", "inspector.rememberCollapsed": false, "inspector.width": 640, "inspector.serviceEndpoints": false, "inspector.sectionShortcuts": true, "inspector.podRawJson": true, "inspector.keepDeletedSnapshot": false }"#,
    );
    assert!(s.warnings.is_empty(), "{:?}", s.warnings);
    assert_eq!(s.modified.len(), 7);
    let wire = serde_json::to_value(s.values).expect("test-only");
    assert_eq!(wire["inspectorPodLayout"], json!("tabs"));
    assert_eq!(wire["inspectorWidth"], json!(640));
    assert_eq!(wire["inspectorSectionShortcuts"], json!(true));

    for w in [
        "319",
        "641",
        "0",
        "-1",
        "400.0",
        "1e3",
        "\"400\"",
        "70000",
        "18446744073709551615",
    ] {
        let text = format!(r#"{{ "inspector.width": {w} }}"#);
        let snap = parse_settings(&text);
        assert_eq!(snap.values.inspector_width, INSPECTOR_WIDTH_DEFAULT, "{w}");
        assert!(snap.modified.is_empty(), "{w}");
        assert_eq!(
            snap.warnings,
            vec![SettingsWarning::InvalidValue {
                key: SettingKey::InspectorWidth
            }],
            "{w}"
        );
    }
}

#[test]
fn cs34_store_apply_reset_and_round_trip() {
    let t = TempDir::new("cs34");
    let dir = t.create_store_dir();
    let store = SettingsStore::new(dir);
    let patch: SettingsPatch = serde_json::from_value(json!({
        "inspectorPodLayout": "tabs",
        "inspectorRememberCollapsed": false,
        "inspectorWidth": 512,
        "inspectorServiceEndpoints": false,
        "inspectorSectionShortcuts": true,
        "inspectorPodRawJson": true,
        "inspectorKeepDeletedSnapshot": false
    }))
    .expect("valid patch");
    let snap = store.apply(&patch).expect("apply");
    assert_eq!(snap.values.inspector_pod_layout, InspectorPodLayout::Tabs);
    assert_eq!(snap.values.inspector_width, 512);
    assert_eq!(snap.modified.len(), 7);
    let raw = fs::read_to_string(store.path()).expect("read");
    let v = load_jsonc(&raw).expect("valid");
    assert_eq!(v["inspector.podLayout"], json!("tabs"));
    assert_eq!(v["inspector.width"], json!(512));
    assert_eq!(v["inspector.keepDeletedSnapshot"], json!(false));
    assert_eq!(store.load(), snap, "round trip");

    let reset = store
        .reset(&[SettingKey::InspectorWidth, SettingKey::InspectorPodLayout])
        .expect("reset");
    assert_eq!(reset.values.inspector_width, INSPECTOR_WIDTH_DEFAULT);
    assert_eq!(reset.values.inspector_pod_layout, InspectorPodLayout::Sections);
    assert_eq!(reset.modified.len(), 5);
    assert!(!reset.values.inspector_remember_collapsed, "untouched key kept");
    let all: Vec<SettingKey> = SettingKey::ALL.to_vec();
    let cleared = store.reset(&all).expect("reset all");
    assert_eq!(cleared.values, Settings::default());
    assert!(cleared.modified.is_empty());
}
