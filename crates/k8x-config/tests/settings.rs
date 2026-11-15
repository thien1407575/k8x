//! CS-07-0 acceptance tests — typed settings store (Zone A).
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
    Density, MAX_SETTINGS_WARNINGS, MAX_WARNING_KEY_LEN, SETTINGS_BACKUP_SUFFIX, SETTINGS_FILE_NAME,
    SETTINGS_MAX_BYTES, SETTINGS_VERSION, SETTINGS_VERSION_KEY, SettingKey, Settings, SettingsDirEnv,
    SettingsPatch, SettingsSnapshot, SettingsStore, SettingsWarning, ThemePreference, normalize_reset_keys,
    parse_settings, settings_dir,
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
            "values": { "workbenchTheme": "auto", "tableDensity": "compact", "confirmTypedDelete": true },
            "modified": ["confirm.typedDelete"],
            "warnings": [
                { "kind": "invalidValue", "key": "table.density" },
                { "kind": "newerVersion", "found": 2 }
            ],
            "writable": false
        })
    );
    let keys: Vec<&str> = SettingKey::ALL.iter().map(|k| k.as_str()).collect();
    assert_eq!(keys, ["workbench.theme", "table.density", "confirm.typedDelete"]);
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
    let all = SettingsPatch {
        workbench_theme: Some(ThemePreference::Auto),
        table_density: Some(Density::Compact),
        confirm_typed_delete: Some(false),
    };
    assert_eq!(all.keys(), SettingKey::ALL.to_vec());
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
        r#"{ "workbench.theme": "solarized", "table.density": 3, "confirm.typedDelete": "no" }"#,
    );
    assert_eq!(
        snap.values,
        Settings::default(),
        "safe defaults — typed delete stays ON"
    );
    assert!(snap.modified.is_empty());
    assert_eq!(
        snap.warnings,
        SettingKey::ALL
            .iter()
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
