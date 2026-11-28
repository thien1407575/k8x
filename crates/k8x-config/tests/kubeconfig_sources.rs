//! CS-36 acceptance tests (slice 36-1, Zone A) — the `kubeconfig.extraSources`
//! setting: path validation, closed-set storage, no IPC patch route, reset
//! behaviour, tolerant load.
//!
//! Frozen contract: `openspec/changes/cs-36-kubeconfig-import/design.md` §2
//! (`k8x_config::kubeconfig_sources` + two `SettingsStore` methods). The key is
//! deliberately NOT a `SettingKey`: `Settings`/`SettingsPatch` stay `Copy` and
//! the generic `config_set` IPC cannot reach it (DECISIONS #34).
//! Planner-owned — READ-ONLY for the implementer. **Red state: does not
//! compile until the module exists** (Zone A: no stub possible).
//!
//! Every store test uses a unique child of `std::env::temp_dir()`; the real
//! per-user directory and `~/.kube` are never touched. Paths stored in the
//! setting are fake and never need to exist (validation is lexical).

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_config::kubeconfig_sources::{
    ExtraSourceEntry, KUBECONFIG_SOURCES_KEY, MAX_EXTRA_SOURCES, MAX_SOURCE_PATH_CHARS, SourceKind,
    plan_add_source, plan_remove_source, validate_source_path,
};
use k8x_config::settings::{
    SETTINGS_FILE_NAME, SettingKey, SettingsPatch, SettingsStore, SettingsWarning, parse_settings,
};
use serde_json::json;

static NEXT: AtomicU32 = AtomicU32::new(0);

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs36cfg-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        TempDir(p)
    }
    /// The store directory, created owner-only so trust checks never depend
    /// on the machine's umask.
    fn store_dir(&self) -> PathBuf {
        let d = self.0.join("cfg");
        fs::create_dir_all(&d).expect("test-only: mkdir");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&d, fs::Permissions::from_mode(0o700)).expect("test-only: chmod");
        }
        d
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Platform-absolute fake path.
fn abs(name: &str) -> String {
    if cfg!(windows) {
        format!(r"C:\Users\u\kube\{name}")
    } else {
        format!("/home/u/kube/{name}")
    }
}

fn entry(kind: SourceKind, name: &str) -> ExtraSourceEntry {
    ExtraSourceEntry {
        kind,
        path: abs(name),
    }
}

fn is_validation<T: std::fmt::Debug>(r: &Result<T, k8x_core::K8xError>) -> bool {
    matches!(r, Err(k8x_core::K8xError::IpcValidation(_)))
}

// ---------------------------------------------------------------------------
// Key + closed set
// ---------------------------------------------------------------------------

#[test]
fn cs36cfg_key_name_is_pinned_and_is_not_a_generic_setting_key() {
    assert_eq!(KUBECONFIG_SOURCES_KEY, "kubeconfig.extraSources");
    assert_eq!(
        SettingKey::parse(KUBECONFIG_SOURCES_KEY),
        None,
        "not in the closed SettingKey set: Settings stays Copy, config_set/config_reset cannot name it"
    );
    assert!(
        SettingKey::ALL
            .iter()
            .all(|k| k.as_str() != KUBECONFIG_SOURCES_KEY),
        "reset-all and `modified` never list it"
    );
}

#[test]
fn cs36cfg_generic_patch_cannot_carry_the_sources() {
    for field in [
        "kubeconfigExtraSources",
        "kubeconfig.extraSources",
        "extraSources",
    ] {
        let patch = serde_json::from_value::<SettingsPatch>(json!({ field: [] }));
        assert!(patch.is_err(), "config_set must reject {field:?} (unknown field)");
    }
}

// ---------------------------------------------------------------------------
// Path validation (lexical, before any file-system access)
// ---------------------------------------------------------------------------

#[test]
fn cs36cfg_validate_accepts_absolute_paths() {
    assert!(validate_source_path(&abs("config")).is_ok());
    assert!(validate_source_path(&abs("my cluster (prod).yaml")).is_ok());
    #[cfg(unix)]
    assert!(
        validate_source_path("/home/u/.kube/configs").is_ok(),
        ".kube is allowed"
    );
    #[cfg(windows)]
    {
        assert!(
            validate_source_path(r"C:\Users\u\.kube\configs").is_ok(),
            ".kube is allowed"
        );
        assert!(validate_source_path(r"\\?\C:\Users\u\kube\config").is_ok());
    }
}

#[test]
fn cs36cfg_validate_rejects_unsafe_paths_without_echoing_them() {
    let long = format!("{}{}", abs(""), "a".repeat(MAX_SOURCE_PATH_CHARS));
    let mut bad: Vec<String> = vec![
        String::new(),
        "kubeconfig.yaml".to_owned(),
        "./kubeconfig.yaml".to_owned(),
        "~/config".to_owned(),
        format!("{}\u{0}x", abs("a")),
        format!("{}\nx", abs("a")),
        format!("{}\u{7f}x", abs("a")),
        long,
    ];
    #[cfg(unix)]
    bad.extend([
        "/home/u/../etc/passwd".to_owned(),
        "/home/u/kube/..".to_owned(),
        "/home/u/.ssh/config".to_owned(),
        "/home/u/.aws/credentials".to_owned(),
        "/home/u/.gnupg".to_owned(),
        // G1 M2: case-insensitive on every platform (macOS volumes are), and the extended list
        "/home/u/.SSH/config".to_owned(),
        "/home/u/.Aws/credentials".to_owned(),
        "/home/u/.azure/accessTokens.json".to_owned(),
        "/home/u/.docker/config.json".to_owned(),
        "/home/u/.password-store/x".to_owned(),
    ]);
    #[cfg(windows)]
    bad.extend([
        r"C:\Users\u\..\Administrator\x".to_owned(),
        r"C:\Users\u\.ssh\config".to_owned(),
        r"C:\Users\u\.aws\credentials".to_owned(),
        // G1 M2: case, trailing dot/space, NTFS streams, verbatim prefix, extended list
        r"C:\Users\u\.SSH\config".to_owned(),
        r"C:\Users\u\.ssh.\config".to_owned(),
        "C:\\Users\\u\\.ssh \\config".to_owned(),
        r"C:\Users\u\kube\config:stream".to_owned(),
        r"C:\Users\u\kube\config::$DATA".to_owned(),
        r"\\?\C:\Users\u\.ssh\config".to_owned(),
        r"C:\Users\u\.AZURE\x".to_owned(),
        r"C:\Users\u\.docker\config.json".to_owned(),
        r"\\server\share\kubeconfig".to_owned(),
        r"\\?\UNC\server\share\kubeconfig".to_owned(),
        r"\\.\pipe\x".to_owned(),
        r"\\?\GLOBALROOT\Device\HarddiskVolume1\x".to_owned(),
        r"D:relative-to-drive-cwd".to_owned(),
    ]);
    for p in &bad {
        let r = validate_source_path(p);
        assert!(is_validation(&r), "should reject {p:?}");
    }
    let secret_path = abs("TOPSECRET-DIRNAME/..");
    let msg = format!("{:?}", validate_source_path(&secret_path));
    assert!(
        !msg.contains("TOPSECRET-DIRNAME"),
        "error must not echo the value: {msg}"
    );
}

// ---------------------------------------------------------------------------
// Pure planning functions (G1 M3): the validation ORDER lives in Zone A
// ---------------------------------------------------------------------------

#[test]
fn cs36cfg_plan_add_validates_path_then_duplicate_then_limit() {
    let existing = vec![entry(SourceKind::File, "a.yaml")];

    let ok = plan_add_source(&existing, &entry(SourceKind::Folder, "configs")).expect("planned");
    assert_eq!(ok.len(), 2);
    assert_eq!(ok[0], existing[0], "existing entries keep their order");
    assert_eq!(
        ok[1],
        entry(SourceKind::Folder, "configs"),
        "the new entry is appended"
    );

    let bad_path = ExtraSourceEntry {
        kind: SourceKind::File,
        path: "relative.yaml".to_owned(),
    };
    assert!(is_validation(&plan_add_source(&existing, &bad_path)));

    let dup = plan_add_source(&existing, &entry(SourceKind::File, "a.yaml"));
    assert!(is_validation(&dup), "same kind + path is a duplicate");
    assert!(
        format!("{dup:?}").contains("Already added."),
        "static, actionable text the UI can show: {dup:?}"
    );
    assert!(
        plan_add_source(&existing, &entry(SourceKind::Folder, "a.yaml")).is_ok(),
        "same path, other kind is a different entry"
    );

    let full: Vec<ExtraSourceEntry> = (0..MAX_EXTRA_SOURCES)
        .map(|i| entry(SourceKind::File, &format!("k{i}.yaml")))
        .collect();
    let over = plan_add_source(&full, &entry(SourceKind::File, "one-more.yaml"));
    assert!(is_validation(&over));
    assert!(format!("{over:?}").contains("At most 64 sources."), "{over:?}");

    // invalid path wins over duplicate and over limit (order pinned)
    let both = plan_add_source(&full, &bad_path);
    assert!(
        !format!("{both:?}").contains("At most 64"),
        "the path check runs first: {both:?}"
    );

    let echoed = plan_add_source(
        &existing,
        &ExtraSourceEntry {
            kind: SourceKind::File,
            path: abs("TOPSECRET-DIRNAME/.."),
        },
    );
    assert!(
        !format!("{echoed:?}").contains("TOPSECRET-DIRNAME"),
        "planning errors never echo the path"
    );
}

#[test]
fn cs36cfg_plan_remove_drops_exact_matches_only() {
    let list = vec![
        entry(SourceKind::File, "a.yaml"),
        entry(SourceKind::Folder, "a.yaml"),
        entry(SourceKind::File, "b.yaml"),
    ];
    let left = plan_remove_source(&list, SourceKind::File, &abs("a.yaml"));
    assert_eq!(
        left,
        vec![
            entry(SourceKind::Folder, "a.yaml"),
            entry(SourceKind::File, "b.yaml")
        ]
    );
    assert_eq!(
        plan_remove_source(&list, SourceKind::File, &abs("missing.yaml")),
        list,
        "removing something that is not listed changes nothing"
    );
}

// ---------------------------------------------------------------------------
// Store: write, read back, closed shape
// ---------------------------------------------------------------------------

#[test]
fn cs36cfg_set_then_load_round_trips_in_order() {
    let t = TempDir::new("roundtrip");
    let store = SettingsStore::new(t.store_dir());
    assert!(
        store.kubeconfig_sources().entries.is_empty(),
        "missing file = no sources"
    );
    let want = vec![
        entry(SourceKind::Folder, "configs"),
        entry(SourceKind::File, "teammate.yaml"),
    ];
    store.set_kubeconfig_sources(&want).expect("written");
    let got = store.kubeconfig_sources();
    assert_eq!(got.entries, want);
    assert_eq!(got.dropped, 0);
    let text = fs::read_to_string(store.path()).expect("settings.json exists");
    let v: serde_json::Value = k8x_config::load_jsonc(&text).expect("valid jsonc");
    assert_eq!(
        v[KUBECONFIG_SOURCES_KEY],
        json!([
            { "kind": "folder", "path": abs("configs") },
            { "kind": "file", "path": abs("teammate.yaml") },
        ]),
        "closed shape: exactly kind + path"
    );
}

#[test]
fn cs36cfg_set_preserves_comments_and_other_keys() {
    let t = TempDir::new("preserve");
    let dir = t.store_dir();
    fs::write(
        dir.join(SETTINGS_FILE_NAME),
        "{\n  // my theme\n  \"workbench.theme\": \"k8x-light\",\n  \"settingsVersion\": 1\n}\n",
    )
    .expect("test-only: write");
    let store = SettingsStore::new(dir.clone());
    store
        .set_kubeconfig_sources(&[entry(SourceKind::File, "a.yaml")])
        .expect("written");
    let text = fs::read_to_string(dir.join(SETTINGS_FILE_NAME)).expect("read");
    assert!(text.contains("// my theme"), "comments survive");
    assert!(text.contains("k8x-light"), "other keys survive");
    assert_eq!(store.kubeconfig_sources().entries.len(), 1);
}

#[test]
fn cs36cfg_set_rejects_invalid_duplicate_and_too_many_and_writes_nothing() {
    let t = TempDir::new("reject");
    let store = SettingsStore::new(t.store_dir());
    let one = [entry(SourceKind::File, "ok.yaml")];
    store.set_kubeconfig_sources(&one).expect("written");
    let before = fs::read(store.path()).expect("read");

    let relative = [ExtraSourceEntry {
        kind: SourceKind::File,
        path: "relative.yaml".to_owned(),
    }];
    assert!(is_validation(&store.set_kubeconfig_sources(&relative)));

    let dup = [
        entry(SourceKind::File, "a.yaml"),
        entry(SourceKind::File, "a.yaml"),
    ];
    assert!(
        is_validation(&store.set_kubeconfig_sources(&dup)),
        "duplicate kind+path"
    );

    let many: Vec<ExtraSourceEntry> = (0..=MAX_EXTRA_SOURCES)
        .map(|i| entry(SourceKind::File, &format!("k{i}.yaml")))
        .collect();
    assert_eq!(MAX_EXTRA_SOURCES, 64);
    assert!(
        is_validation(&store.set_kubeconfig_sources(&many)),
        "more than 64 sources"
    );

    assert_eq!(
        fs::read(store.path()).expect("read"),
        before,
        "a refused write changes nothing"
    );
}

#[test]
fn cs36cfg_empty_list_clears_the_sources() {
    let t = TempDir::new("clear");
    let store = SettingsStore::new(t.store_dir());
    store
        .set_kubeconfig_sources(&[entry(SourceKind::File, "a.yaml")])
        .expect("written");
    store.set_kubeconfig_sources(&[]).expect("cleared");
    assert!(store.kubeconfig_sources().entries.is_empty());
}

// ---------------------------------------------------------------------------
// Tolerant load + warnings + reset
// ---------------------------------------------------------------------------

#[test]
fn cs36cfg_the_key_is_known_so_it_never_raises_an_unknown_key_warning() {
    let text = format!(
        "{{ \"settingsVersion\": 1, \"{KUBECONFIG_SOURCES_KEY}\": [{{\"kind\":\"file\",\"path\":{}}}] }}",
        serde_json::to_string(&abs("a.yaml")).expect("json")
    );
    let snap = parse_settings(&text);
    assert!(
        !snap
            .warnings
            .iter()
            .any(|w| matches!(w, SettingsWarning::UnknownKey { .. })),
        "{:?}",
        snap.warnings
    );
}

#[test]
fn cs36cfg_load_drops_invalid_entries_and_counts_them_never_failing() {
    let t = TempDir::new("tolerant");
    let dir = t.store_dir();
    let good = json!({ "kind": "folder", "path": abs("good") });
    let text = serde_json::to_string(&json!({
        "settingsVersion": 1,
        KUBECONFIG_SOURCES_KEY: [
            good,
            { "kind": "file", "path": "relative.yaml" },
            { "kind": "symlink", "path": abs("x") },
            { "kind": "file" },
            "just-a-string",
            { "kind": "file", "path": abs("good2.yaml"), "extra": true },
        ],
    }))
    .expect("json");
    fs::write(dir.join(SETTINGS_FILE_NAME), text).expect("test-only: write");
    let got = SettingsStore::new(dir).kubeconfig_sources();
    assert_eq!(
        got.entries,
        vec![ExtraSourceEntry {
            kind: SourceKind::Folder,
            path: abs("good")
        }]
    );
    assert_eq!(
        got.dropped, 5,
        "relative, bad kind, missing path, non-object, unknown field"
    );
}

#[test]
fn cs36cfg_load_with_a_non_array_value_is_empty_and_does_not_panic() {
    let t = TempDir::new("nonarray");
    let dir = t.store_dir();
    fs::write(
        dir.join(SETTINGS_FILE_NAME),
        format!("{{ \"settingsVersion\": 1, \"{KUBECONFIG_SOURCES_KEY}\": {{\"a\": 1}} }}"),
    )
    .expect("test-only: write");
    let got = SettingsStore::new(dir).kubeconfig_sources();
    assert!(got.entries.is_empty());
}

#[test]
fn cs36cfg_load_caps_entries_at_the_maximum() {
    let t = TempDir::new("cap");
    let dir = t.store_dir();
    let arr: Vec<serde_json::Value> = (0..MAX_EXTRA_SOURCES + 3)
        .map(|i| json!({ "kind": "file", "path": abs(&format!("k{i}.yaml")) }))
        .collect();
    let doc = json!({ "settingsVersion": 1, KUBECONFIG_SOURCES_KEY: arr });
    let text = serde_json::to_string(&doc).expect("json");
    fs::write(dir.join(SETTINGS_FILE_NAME), text).expect("test-only: write");
    let got = SettingsStore::new(dir).kubeconfig_sources();
    assert_eq!(got.entries.len(), MAX_EXTRA_SOURCES);
    assert_eq!(got.dropped, 3);
}

#[test]
fn cs36cfg_reset_all_settings_keeps_the_users_sources() {
    let t = TempDir::new("reset");
    let store = SettingsStore::new(t.store_dir());
    store
        .set_kubeconfig_sources(&[entry(SourceKind::File, "a.yaml")])
        .expect("written");
    store.reset(&[]).expect("reset all generic keys");
    assert_eq!(
        store.kubeconfig_sources().entries.len(),
        1,
        "'Reset all settings' must not forget the user's clusters"
    );
}
