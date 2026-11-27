//! CS-37 slice 37-1 acceptance tests: safe cluster detector, precedence,
//! guard, store and audit record (Zone A, DECISIONS #55).
//!
//! Spec: `openspec/changes/cs-37-safe-cluster/design.md` §2 (frozen).
//! Planner-owned, READ-ONLY for the implementer. Every behaviour test holds
//! at least one assertion the compile-only stub fails (no false greens);
//! tests named `pin_*` freeze wire shapes that the derives already satisfy.
//! Every test uses a unique child of `std::env::temp_dir()`; the real
//! per-user directory and any kubeconfig are never touched.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_config::load_jsonc;
use k8x_config::safe_cluster::{
    NameMatch, NameSource, SAFE_CLUSTER_AUTO_DETECT_KEY, SAFE_CLUSTER_MAX_NAME_LEN,
    SAFE_CLUSTER_MAX_OVERRIDES, SAFE_CLUSTER_OVERRIDES_KEY, SafeAuditEvent, SafeAuditVia,
    SafeClusterAuditRecord, SafeClusterConfig, SafeClusterLoad, SafeClusterReason, SafeClusterSetRequest,
    SafeSource, SafeState, build_list, detect, detect_token, evaluate, load_safe_cluster, require_writable,
    set_safe_cluster_auto_detect, set_safe_cluster_override, validate_context_name,
};
use k8x_config::settings::{
    SETTINGS_FILE_NAME, SettingKey, SettingsPatch, SettingsStore, SettingsWarning, ThemePreference,
    parse_settings,
};
use serde_json::{Value, json};

static NEXT: AtomicU32 = AtomicU32::new(0);

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs37-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        TempDir(p)
    }
    /// `<tmp>/cfg`, created owner-only (0700 on Unix).
    fn store_dir(&self) -> PathBuf {
        let d = self.0.join("cfg");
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

fn write_settings(dir: &Path, text: &str) {
    let p = dir.join(SETTINGS_FILE_NAME);
    fs::write(&p, text).expect("test-only: write");
    set_mode(&p, 0o600);
}

fn file_json(dir: &Path) -> Value {
    load_jsonc(&fs::read_to_string(dir.join(SETTINGS_FILE_NAME)).expect("test-only: read"))
        .expect("test-only: jsonc")
}

fn ctx(token: &str) -> Option<NameMatch> {
    Some(NameMatch {
        source: NameSource::Context,
        token: token.to_owned(),
    })
}

fn cl(token: &str) -> Option<NameMatch> {
    Some(NameMatch {
        source: NameSource::Cluster,
        token: token.to_owned(),
    })
}

fn cfg(auto_detect: bool, overrides: &[(&str, bool)]) -> SafeClusterConfig {
    SafeClusterConfig {
        auto_detect,
        overrides: overrides.iter().map(|(k, v)| ((*k).to_owned(), *v)).collect(),
    }
}

fn refusal_reason(
    load: Option<&SafeClusterLoad>,
    context: &str,
    cluster: Option<&str>,
) -> Option<SafeClusterReason> {
    require_writable(load, context, cluster).err().map(|r| {
        assert_eq!(r.context_name, context, "refusal names the context it refused");
        r.reason
    })
}

// ---- detector (feature.md §3, proposal "Decided" 1, Q4) ---------------------

#[test]
fn detector_flags_prod_tokens_and_ignores_substrings() {
    let flagged = [
        ("gke_acme_asia_prod-1", "prod"),
        ("eks-PRD", "prd"),
        ("team.production", "production"),
        ("prod2", "prod2"),
        ("eu-prd01", "prd01"),
        ("acme-prd-eu", "prd"),
        ("PRODUCTION", "production"),
        ("arn:aws:eks:eu-west-1:1:cluster/prod", "prod"),
        ("admin@prod", "prod"),
        ("my prod cluster", "prod"),
        ("dev_Prod_x", "prod"),
    ];
    for (name, token) in flagged {
        assert_eq!(
            detect_token(name).as_deref(),
            Some(token),
            "`{name}` must be flagged by token `{token}`"
        );
    }
    let not_flagged = [
        "product-dev",
        "reproduce",
        "staging",
        "dev-local",
        "preprod",
        "prodx",
        "prdx1",
        "uat-sandbox",
        "productionish",
        "prod2a",
        "",
        "---",
    ];
    for name in not_flagged {
        assert_eq!(
            detect_token(name),
            None,
            "`{name}` must NOT be flagged (token rule, OQ-37-8)"
        );
    }
}

#[test]
fn detect_reads_the_context_name_first_then_the_cluster_name() {
    assert_eq!(detect("ops-main", Some("acme-prd-eu")), cl("prd"));
    assert_eq!(detect("eks-PRD", Some("x-prod")), ctx("prd"));
    assert_eq!(detect("gke_acme_asia_prod-1", None), ctx("prod"));
    assert_eq!(detect("staging", Some("staging")), None);
    assert_eq!(detect("product-dev", Some("reproduce")), None);
}

// ---- precedence (feature.md §3, OQ-37-4) ------------------------------------

#[test]
fn default_config_has_auto_detect_on_and_no_overrides() {
    let d = SafeClusterConfig::default();
    assert!(
        d.auto_detect,
        "safeCluster.autoDetect defaults to true (DECISIONS #55)"
    );
    assert!(d.overrides.is_empty());
}

#[test]
fn manual_override_beats_auto_detect() {
    let c = cfg(true, &[("eks-PRD", false), ("product-dev", true)]);
    assert_eq!(
        evaluate(&c, "eks-PRD", None),
        SafeState {
            safe: false,
            source: SafeSource::ManualOff {
                would_match: ctx("prd")
            }
        }
    );
    assert_eq!(
        evaluate(&c, "product-dev", None),
        SafeState {
            safe: true,
            source: SafeSource::ManualOn
        }
    );
    assert_eq!(
        evaluate(&c, "gke_acme_asia_prod-1", None),
        SafeState {
            safe: true,
            source: SafeSource::Auto {
                matched: ctx("prod").expect("some")
            }
        }
    );
    assert_eq!(
        evaluate(&c, "ops-main", Some("acme-prd-eu")),
        SafeState {
            safe: true,
            source: SafeSource::Auto {
                matched: cl("prd").expect("some")
            }
        }
    );
    assert_eq!(
        evaluate(&c, "staging", Some("staging")),
        SafeState {
            safe: false,
            source: SafeSource::NotFlagged
        }
    );
}

#[test]
fn auto_detect_off_keeps_manual_overrides() {
    let c = cfg(false, &[("eks-PRD", false), ("product-dev", true)]);
    // Manual on survives auto-detect off (OQ-37-4).
    assert_eq!(
        evaluate(&c, "product-dev", None),
        SafeState {
            safe: true,
            source: SafeSource::ManualOn
        }
    );
    // Manual off still reports what the name would match (ui-ux §2(b)).
    assert_eq!(
        evaluate(&c, "eks-PRD", None),
        SafeState {
            safe: false,
            source: SafeSource::ManualOff {
                would_match: ctx("prd")
            }
        }
    );
    // No override + auto-detect off => not flagged, even for a prod name.
    assert_eq!(
        evaluate(&c, "gke_acme_asia_prod-1", Some("prod")),
        SafeState {
            safe: false,
            source: SafeSource::NotFlagged
        }
    );
}

// ---- guard (fail closed) ------------------------------------------------------

#[test]
fn guard_refuses_safe_clusters_and_allows_the_rest() {
    let loaded = SafeClusterLoad::Loaded(cfg(true, &[("product-dev", true), ("eks-PRD", false)]));
    assert_eq!(refusal_reason(Some(&loaded), "dev-local", Some("kind-dev")), None);
    assert_eq!(
        refusal_reason(Some(&loaded), "eks-PRD", None),
        None,
        "manual off = writable"
    );
    assert_eq!(
        refusal_reason(Some(&loaded), "gke_acme_asia_prod-1", None),
        Some(SafeClusterReason::Flagged)
    );
    assert_eq!(
        refusal_reason(Some(&loaded), "ops-main", Some("acme-prd-eu")),
        Some(SafeClusterReason::Flagged),
        "the kubeconfig cluster name alone can flag"
    );
    assert_eq!(
        refusal_reason(Some(&loaded), "product-dev", None),
        Some(SafeClusterReason::Flagged)
    );
}

#[test]
fn guard_fails_closed_without_state_or_with_invalid_config() {
    // Writable control first, so a constant-refusal stub cannot pass.
    let ok = SafeClusterLoad::Loaded(SafeClusterConfig::default());
    assert_eq!(refusal_reason(Some(&ok), "dev-local", None), None);
    assert_eq!(
        refusal_reason(None, "dev-local", None),
        Some(SafeClusterReason::Unavailable)
    );
    assert_eq!(
        refusal_reason(Some(&SafeClusterLoad::Invalid), "dev-local", None),
        Some(SafeClusterReason::ConfigInvalid)
    );
}

// ---- store (settings.json root keys, never a SettingKey) --------------------

#[test]
fn store_round_trips_overrides_and_auto_detect_without_touching_other_keys() {
    let t = TempDir::new("roundtrip");
    let dir = t.store_dir();
    let store = SettingsStore::new(dir.clone());
    assert_eq!(
        load_safe_cluster(&store),
        SafeClusterLoad::Loaded(SafeClusterConfig::default()),
        "missing file = defaults"
    );

    let after = set_safe_cluster_override(&store, "eks-PRD", Some(false)).expect("set manual off");
    assert_eq!(after, cfg(true, &[("eks-PRD", false)]));
    set_safe_cluster_override(&store, "product-dev", Some(true)).expect("set manual on");
    assert_eq!(
        load_safe_cluster(&store),
        SafeClusterLoad::Loaded(cfg(true, &[("eks-PRD", false), ("product-dev", true)]))
    );
    assert_eq!(
        file_json(&dir)[SAFE_CLUSTER_OVERRIDES_KEY],
        json!({ "eks-PRD": false, "product-dev": true }),
        "flat root key `safeCluster.overrides` (object)"
    );

    let after = set_safe_cluster_override(&store, "eks-PRD", None).expect("reset to auto");
    assert_eq!(after, cfg(true, &[("product-dev", true)]));

    let after = set_safe_cluster_auto_detect(&store, false).expect("auto-detect off");
    assert_eq!(
        after,
        cfg(false, &[("product-dev", true)]),
        "overrides untouched (OQ-37-4)"
    );
    assert_eq!(file_json(&dir)[SAFE_CLUSTER_AUTO_DETECT_KEY], json!(false));

    // Only settings.json (+ nothing else) lives in the store dir: never a kubeconfig.
    let mut names: Vec<String> = fs::read_dir(&dir)
        .expect("test-only: ls")
        .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    assert_eq!(names, vec![SETTINGS_FILE_NAME.to_owned()]);
}

#[test]
fn settings_patch_and_reset_all_never_touch_safe_cluster_keys() {
    let t = TempDir::new("reset");
    let dir = t.store_dir();
    let store = SettingsStore::new(dir.clone());
    set_safe_cluster_override(&store, "product-dev", Some(true)).expect("set manual on");
    set_safe_cluster_auto_detect(&store, false).expect("auto-detect off");

    let patch = SettingsPatch {
        workbench_theme: Some(ThemePreference::K8xDark),
        ..SettingsPatch::default()
    };
    store.apply(&patch).expect("unrelated patch");
    store.reset(&[]).expect("reset all SettingKeys");

    assert_eq!(
        load_safe_cluster(&store),
        SafeClusterLoad::Loaded(cfg(false, &[("product-dev", true)])),
        "config_set / config_reset (incl. reset-all) cannot clear the flag without audit"
    );
    let snap = store.load();
    assert!(
        !snap
            .warnings
            .iter()
            .any(|w| matches!(w, SettingsWarning::UnknownKey { key } if key.starts_with("safeCluster."))),
        "safeCluster.* are known root keys (no unknown-key warning): {:?}",
        snap.warnings
    );
}

#[test]
fn invalid_safe_cluster_values_fail_closed() {
    // Valid control: other keys present, safe keys absent => defaults.
    let t = TempDir::new("valid");
    let dir = t.store_dir();
    write_settings(&dir, r#"{ "settingsVersion": 1, "workbench.theme": "k8x-dark" }"#);
    assert_eq!(
        load_safe_cluster(&SettingsStore::new(dir)),
        SafeClusterLoad::Loaded(SafeClusterConfig::default())
    );

    let many: BTreeMap<String, bool> = (0..=SAFE_CLUSTER_MAX_OVERRIDES)
        .map(|i| (format!("c{i}"), true))
        .collect();
    let too_many = json!({ "safeCluster.overrides": many }).to_string();
    let long_name = "a".repeat(SAFE_CLUSTER_MAX_NAME_LEN + 1);
    let long_key = json!({ "safeCluster.overrides": { long_name: true } }).to_string();
    let cases: Vec<(&str, String)> = vec![
        (
            "overrides-not-object",
            r#"{ "safeCluster.overrides": "yes" }"#.to_owned(),
        ),
        (
            "override-not-bool",
            r#"{ "safeCluster.overrides": { "dev-local": "on" } }"#.to_owned(),
        ),
        (
            "override-empty-key",
            r#"{ "safeCluster.overrides": { "": true } }"#.to_owned(),
        ),
        (
            "override-control-char",
            "{ \"safeCluster.overrides\": { \"a\\u0007b\": true } }".to_owned(),
        ),
        ("override-long-key", long_key),
        ("too-many", too_many),
        (
            "auto-detect-not-bool",
            r#"{ "safeCluster.autoDetect": "maybe" }"#.to_owned(),
        ),
        ("corrupt", "{ not json".to_owned()),
    ];
    for (tag, text) in cases {
        let t = TempDir::new(tag);
        let dir = t.store_dir();
        write_settings(&dir, &text);
        let store = SettingsStore::new(dir);
        let load = load_safe_cluster(&store);
        assert_eq!(
            load,
            SafeClusterLoad::Invalid,
            "{tag}: invalid safeCluster.* => Invalid"
        );
        assert_eq!(
            refusal_reason(Some(&load), "dev-local", None),
            Some(SafeClusterReason::ConfigInvalid),
            "{tag}: every cluster refuses writes"
        );
        assert!(
            set_safe_cluster_override(&store, "dev-local", Some(false)).is_err(),
            "{tag}: no write on top of an invalid config (design.md OQ-A2)"
        );
    }
}

#[test]
fn override_keys_are_validated_and_capped() {
    assert!(validate_context_name("gke_acme_asia_prod-1").is_ok());
    assert!(validate_context_name(&"a".repeat(SAFE_CLUSTER_MAX_NAME_LEN)).is_ok());
    for bad in [
        String::new(),
        "a\nb".to_owned(),
        "a\u{7f}b".to_owned(),
        "a".repeat(SAFE_CLUSTER_MAX_NAME_LEN + 1),
    ] {
        assert!(validate_context_name(&bad).is_err(), "{bad:?} must be refused");
    }

    let t = TempDir::new("cap");
    let dir = t.store_dir();
    let full: BTreeMap<String, bool> = (0..SAFE_CLUSTER_MAX_OVERRIDES)
        .map(|i| (format!("c{i}"), true))
        .collect();
    write_settings(&dir, &json!({ "safeCluster.overrides": full }).to_string());
    let store = SettingsStore::new(dir);
    assert!(
        set_safe_cluster_override(&store, "c0", Some(false)).is_ok(),
        "updating an existing key at the cap"
    );
    assert!(
        set_safe_cluster_override(&store, "one-more", Some(true)).is_err(),
        "a new key past the cap is refused"
    );
    assert!(set_safe_cluster_override(&store, "", Some(true)).is_err());
}

// ---- keys are NOT part of the generic settings surface ---------------------

#[test]
fn safe_cluster_keys_are_not_setting_keys() {
    assert!(SettingKey::parse(SAFE_CLUSTER_AUTO_DETECT_KEY).is_none());
    assert!(SettingKey::parse(SAFE_CLUSTER_OVERRIDES_KEY).is_none());
    assert!(
        serde_json::from_value::<SettingsPatch>(json!({ "safeClusterAutoDetect": false })).is_err(),
        "config_set cannot address safeCluster.*"
    );
    let snap =
        parse_settings(r#"{ "safeCluster.autoDetect": false, "safeCluster.overrides": { "a": true } }"#);
    assert!(snap.warnings.is_empty(), "known root keys: {:?}", snap.warnings);
}

// ---- audit record (cluster key only) -----------------------------------------

#[test]
fn audit_record_is_value_free_json() {
    assert_eq!(SafeAuditEvent::Set.as_str(), "cluster.safe.set");
    assert_eq!(SafeAuditEvent::Clear.as_str(), "cluster.safe.clear");
    let line = SafeClusterAuditRecord {
        event: SafeAuditEvent::Clear,
        context: Some("eks-PRD"),
        via: SafeAuditVia::Manual,
    }
    .json_line(1_700_000_000_000);
    assert!(!line.contains('\n'));
    assert_eq!(
        serde_json::from_str::<Value>(&line).expect("one JSON object"),
        json!({ "ts": 1_700_000_000_000_u64, "event": "cluster.safe.clear", "context": "eks-PRD", "via": "manual" })
    );
    let line = SafeClusterAuditRecord {
        event: SafeAuditEvent::Set,
        context: None,
        via: SafeAuditVia::AutoDetect,
    }
    .json_line(5);
    assert_eq!(
        serde_json::from_str::<Value>(&line).expect("one JSON object"),
        json!({ "ts": 5, "event": "cluster.safe.set", "context": null, "via": "autoDetect" })
    );
    let reset = SafeClusterAuditRecord {
        event: SafeAuditEvent::Set,
        context: Some("a\"b"),
        via: SafeAuditVia::Reset,
    }
    .json_line(1);
    assert_eq!(
        serde_json::from_str::<Value>(&reset).expect("escaped"),
        json!({ "ts": 1, "event": "cluster.safe.set", "context": "a\"b", "via": "reset" })
    );
}

// ---- Settings › Clusters list ------------------------------------------------

#[test]
fn build_list_keeps_order_and_marks_invalid_config_as_all_safe() {
    let contexts = vec![
        ("dev-local".to_owned(), Some("kind-dev".to_owned())),
        ("ops-main".to_owned(), Some("acme-prd-eu".to_owned())),
        ("product-dev".to_owned(), None),
    ];
    let list = build_list(
        &SafeClusterLoad::Loaded(cfg(true, &[("product-dev", true)])),
        &contexts,
    );
    assert!(list.auto_detect);
    assert!(!list.config_invalid);
    let rows: Vec<(&str, bool)> = list
        .entries
        .iter()
        .map(|e| (e.context_name.as_str(), e.state.safe))
        .collect();
    assert_eq!(
        rows,
        vec![("dev-local", false), ("ops-main", true), ("product-dev", true)]
    );
    assert_eq!(list.entries[1].kube_cluster.as_deref(), Some("acme-prd-eu"));

    let list = build_list(&SafeClusterLoad::Invalid, &contexts);
    assert!(list.config_invalid);
    assert_eq!(list.entries.len(), 3);
    assert!(list.entries.iter().all(|e| e.state
        == SafeState {
            safe: true,
            source: SafeSource::ConfigInvalid
        }));
}

// ---- wire pins (derives; already green) ----------------------------------------

#[test]
fn pin_wire_shapes_are_camel_case() {
    let auto = SafeState {
        safe: true,
        source: SafeSource::Auto {
            matched: NameMatch {
                source: NameSource::Cluster,
                token: "prd".to_owned(),
            },
        },
    };
    assert_eq!(
        serde_json::to_value(&auto).expect("ser"),
        json!({ "safe": true, "source": { "kind": "auto", "matched": { "source": "cluster", "token": "prd" } } })
    );
    let off = SafeSource::ManualOff { would_match: None };
    assert_eq!(
        serde_json::to_value(&off).expect("ser"),
        json!({ "kind": "manualOff", "wouldMatch": null })
    );
    assert_eq!(
        serde_json::to_value(SafeSource::ManualOn).expect("ser"),
        json!({ "kind": "manualOn" })
    );
    assert_eq!(
        serde_json::to_value(SafeSource::ConfigInvalid).expect("ser"),
        json!({ "kind": "configInvalid" })
    );
    assert_eq!(
        serde_json::to_value(SafeClusterReason::ConfigInvalid).expect("ser"),
        json!("configInvalid")
    );
    let req: SafeClusterSetRequest =
        serde_json::from_value(json!({ "contextName": "eks-PRD", "safe": null })).expect("de");
    assert_eq!(req.safe, None);
    assert!(
        serde_json::from_value::<SafeClusterSetRequest>(json!({ "contextName": "a", "safe": true, "x": 1 }))
            .is_err()
    );
}
