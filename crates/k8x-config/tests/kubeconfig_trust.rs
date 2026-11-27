//! CS-36 acceptance tests (slice 36-1, Zone A) — the kubeconfig TRUST store
//! (G1 H1): per-file trust keyed to a canonical path and a content hash,
//! stored apart from `settings.json`, owner-only, tolerant on load (a corrupt
//! file trusts nothing), strict on write.
//!
//! Frozen contract: `openspec/changes/cs-36-kubeconfig-import/design.md` §2.1
//! (`k8x_config::kubeconfig_trust` + three `SettingsStore` methods).
//! Planner-owned — READ-ONLY for the implementer. **Red state: does not
//! compile until the module exists** (Zone A: no stub possible).
//!
//! G1 fix round 2 (C4): `untrust_kubeconfig_file` returns `Result<bool, _>`
//! (whether an entry was removed); new test `cs36trust_untrust_*`.
//!
//! Hermetic: unique child of `std::env::temp_dir()`; the real per-user
//! directory and `~/.kube` are never touched. Paths and hashes are fake.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_config::kubeconfig_trust::{MAX_TRUSTED_FILES, TRUST_FILE_NAME, TrustedEntry, validate_trust_entry};
use k8x_config::settings::{SETTINGS_FILE_NAME, SettingsStore};

static NEXT: AtomicU32 = AtomicU32::new(0);

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs36trust-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        TempDir(p)
    }
    /// Store directory, created owner-only so trust checks never depend on umask.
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

fn abs(name: &str) -> String {
    if cfg!(windows) {
        format!(r"C:\Users\u\kube\{name}")
    } else {
        format!("/home/u/kube/{name}")
    }
}

fn hex(c: char) -> String {
    std::iter::repeat_n(c, 64).collect()
}

fn entry(name: &str, h: char) -> TrustedEntry {
    TrustedEntry {
        path: abs(name),
        sha256: hex(h),
    }
}

fn is_validation<T: std::fmt::Debug>(r: &Result<T, k8x_core::K8xError>) -> bool {
    matches!(r, Err(k8x_core::K8xError::IpcValidation(_)))
}

#[test]
fn cs36trust_file_name_and_cap_are_pinned() {
    assert_eq!(TRUST_FILE_NAME, "kubeconfig-trust.json");
    assert_ne!(
        TRUST_FILE_NAME, SETTINGS_FILE_NAME,
        "trust never lives in settings.json (a reset or a hand edit must not grant or drop it)"
    );
    assert_eq!(MAX_TRUSTED_FILES, 256);
}

#[test]
fn cs36trust_validate_requires_an_absolute_path_and_a_lowercase_sha256() {
    assert!(validate_trust_entry(&entry("a.yaml", 'a')).is_ok());
    // `fs::canonicalize` returns the verbatim drive form on Windows: it must round-trip
    #[cfg(windows)]
    assert!(
        validate_trust_entry(&TrustedEntry {
            path: r"\\?\C:\Users\u\kube\a.yaml".to_owned(),
            sha256: hex('a'),
        })
        .is_ok(),
        "the canonical verbatim drive form is accepted (design §2)"
    );
    let mut bad = vec![
        TrustedEntry {
            path: "relative.yaml".to_owned(),
            sha256: hex('a'),
        },
        TrustedEntry {
            path: abs("a.yaml"),
            sha256: "abc".to_owned(),
        },
        TrustedEntry {
            path: abs("a.yaml"),
            sha256: hex('A'),
        },
        TrustedEntry {
            path: abs("a.yaml"),
            sha256: format!("{}g", "a".repeat(63)),
        },
        TrustedEntry {
            path: abs("a.yaml"),
            sha256: format!("{}0", hex('a')),
        },
        TrustedEntry {
            path: format!("{}\u{0}x", abs("a.yaml")),
            sha256: hex('a'),
        },
    ];
    #[cfg(unix)]
    bad.push(TrustedEntry {
        path: "/home/u/.ssh/config".to_owned(),
        sha256: hex('a'),
    });
    #[cfg(windows)]
    bad.push(TrustedEntry {
        path: r"\\server\share\k.yaml".to_owned(),
        sha256: hex('a'),
    });
    for e in &bad {
        let r = validate_trust_entry(e);
        assert!(is_validation(&r), "should reject {e:?}");
        let msg = format!("{r:?}");
        assert!(
            !msg.contains(&e.path) || e.path.is_empty(),
            "never echoes the path: {msg}"
        );
    }
}

#[test]
fn cs36trust_round_trip_replace_and_untrust() {
    let t = TempDir::new("roundtrip");
    let store = SettingsStore::new(t.store_dir());
    assert!(
        store.kubeconfig_trust().is_empty(),
        "missing file = nothing trusted"
    );

    store
        .trust_kubeconfig_file(entry("a.yaml", 'a'))
        .expect("trusted");
    store
        .trust_kubeconfig_file(entry("b.yaml", 'b'))
        .expect("trusted");
    assert_eq!(
        store.kubeconfig_trust(),
        vec![entry("a.yaml", 'a'), entry("b.yaml", 'b')]
    );

    // the same path with a new hash REPLACES the old entry (never two hashes per path)
    store
        .trust_kubeconfig_file(entry("a.yaml", 'c'))
        .expect("re-trusted");
    let got = store.kubeconfig_trust();
    assert_eq!(got.len(), 2);
    assert!(got.contains(&entry("a.yaml", 'c')) && !got.contains(&entry("a.yaml", 'a')));

    store.untrust_kubeconfig_file(&abs("a.yaml")).expect("untrusted");
    assert_eq!(store.kubeconfig_trust(), vec![entry("b.yaml", 'b')]);
    store
        .untrust_kubeconfig_file(&abs("never-trusted.yaml"))
        .expect("removing an absent entry is a no-op");
    assert_eq!(store.kubeconfig_trust().len(), 1);
}

#[test]
fn cs36trust_the_oldest_entry_is_dropped_beyond_the_cap() {
    let t = TempDir::new("cap");
    let store = SettingsStore::new(t.store_dir());
    for i in 0..=MAX_TRUSTED_FILES {
        store
            .trust_kubeconfig_file(entry(&format!("k{i}.yaml"), 'a'))
            .expect("trusted");
    }
    let got = store.kubeconfig_trust();
    assert_eq!(got.len(), MAX_TRUSTED_FILES);
    assert!(
        !got.contains(&entry("k0.yaml", 'a')),
        "oldest dropped (fail closed: it must be trusted again)"
    );
    assert!(got.contains(&entry(&format!("k{MAX_TRUSTED_FILES}.yaml"), 'a')));
}

#[test]
fn cs36trust_invalid_entries_are_refused_and_change_nothing() {
    let t = TempDir::new("reject");
    let store = SettingsStore::new(t.store_dir());
    store
        .trust_kubeconfig_file(entry("a.yaml", 'a'))
        .expect("trusted");
    let before = fs::read(store.path().with_file_name(TRUST_FILE_NAME)).expect("trust file");
    let bad = TrustedEntry {
        path: "relative.yaml".to_owned(),
        sha256: hex('a'),
    };
    assert!(is_validation(&store.trust_kubeconfig_file(bad)));
    assert_eq!(
        fs::read(store.path().with_file_name(TRUST_FILE_NAME)).expect("trust file"),
        before,
        "a refused write changes nothing"
    );
}

#[test]
fn cs36trust_is_a_separate_file_that_reset_and_settings_edits_cannot_touch() {
    let t = TempDir::new("separate");
    let dir = t.store_dir();
    let store = SettingsStore::new(dir.clone());
    store
        .trust_kubeconfig_file(entry("a.yaml", 'a'))
        .expect("trusted");
    assert!(
        dir.join(TRUST_FILE_NAME).is_file(),
        "stored beside settings.json in its own file"
    );
    assert!(
        !fs::read_to_string(dir.join(SETTINGS_FILE_NAME))
            .unwrap_or_default()
            .contains(&hex('a')),
        "no hash is ever written into settings.json"
    );
    store.reset(&[]).expect("reset all generic keys");
    assert_eq!(
        store.kubeconfig_trust().len(),
        1,
        "'Reset all settings' must not silently grant or drop trust"
    );
}

#[test]
fn cs36trust_a_corrupt_or_hostile_file_trusts_nothing_and_never_panics() {
    let t = TempDir::new("corrupt");
    let dir = t.store_dir();
    let store = SettingsStore::new(dir.clone());
    for text in [
        "not json at all",
        "{\"a\": 1}",
        "[{\"path\": \"relative.yaml\", \"sha256\": \"zz\"}]",
        "[1, 2, 3]",
        "",
    ] {
        fs::write(dir.join(TRUST_FILE_NAME), text).expect("test-only: write");
        assert!(
            store.kubeconfig_trust().is_empty(),
            "fail closed: {text:?} must trust nothing"
        );
    }
    // one valid entry among invalid ones: only the valid one counts
    let good = serde_json::json!([
        { "path": abs("ok.yaml"), "sha256": hex('a') },
        { "path": "relative.yaml", "sha256": hex('a') },
        { "path": abs("short.yaml"), "sha256": "abc" },
    ]);
    fs::write(dir.join(TRUST_FILE_NAME), good.to_string()).expect("test-only: write");
    assert_eq!(store.kubeconfig_trust(), vec![entry("ok.yaml", 'a')]);
}

#[cfg(unix)]
#[test]
fn cs36trust_file_is_owner_only() {
    use std::os::unix::fs::PermissionsExt;
    let t = TempDir::new("mode");
    let store = SettingsStore::new(t.store_dir());
    store
        .trust_kubeconfig_file(entry("a.yaml", 'a'))
        .expect("trusted");
    let mode = fs::metadata(store.path().with_file_name(TRUST_FILE_NAME))
        .expect("meta")
        .permissions()
        .mode()
        & 0o777;
    assert_eq!(mode, 0o600);
}

#[cfg(unix)]
#[test]
fn cs36trust_an_untrusted_directory_means_nothing_is_trusted_and_nothing_is_written() {
    use std::os::unix::fs::PermissionsExt;
    let t = TempDir::new("untrusted-dir");
    let dir = t.store_dir();
    let store = SettingsStore::new(dir.clone());
    store
        .trust_kubeconfig_file(entry("a.yaml", 'a'))
        .expect("trusted");
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o777)).expect("test-only: chmod");
    assert!(
        store.kubeconfig_trust().is_empty(),
        "same untrusted-dir rule as settings.json: a world-writable dir trusts nothing"
    );
    assert!(store.trust_kubeconfig_file(entry("b.yaml", 'b')).is_err());
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).expect("test-only: chmod");
    assert_eq!(store.kubeconfig_trust().len(), 1, "nothing was written meanwhile");
}

// ---------------------------------------------------------------------------
// G1 fix round 2, C4 (N4): untrust acts on the exact canonical key the trust
// was stored under and says whether an entry was removed.
// ---------------------------------------------------------------------------

/// The key form `trust_candidate` produces: on Windows `fs::canonicalize`
/// always returns the verbatim drive form `\?\C:\…`.
fn canonical_key(name: &str) -> String {
    if cfg!(windows) {
        format!(r"\\?\C:\Users\u\kube\{name}")
    } else {
        format!("/home/u/kube/{name}")
    }
}

#[test]
fn cs36trust_untrust_removes_the_exact_canonical_key_and_reports_it() {
    let t = TempDir::new("untrust-key");
    let store = SettingsStore::new(t.store_dir());
    let key = canonical_key("prod.yaml");
    store
        .trust_kubeconfig_file(TrustedEntry {
            path: key.clone(),
            sha256: hex('a'),
        })
        .expect("the canonical (verbatim on Windows) form is a valid trust key");
    store
        .trust_kubeconfig_file(entry("other.yaml", 'b'))
        .expect("trusted");

    if cfg!(windows) {
        // the display form the UI shows is NOT the key: nothing is removed, and the
        // caller is told so instead of silently believing trust was revoked
        let r = store.untrust_kubeconfig_file(&abs("prod.yaml"));
        assert_eq!(r.ok(), Some(false), "a display path is not the stored key");
        assert_eq!(store.kubeconfig_trust().len(), 2, "nothing was removed");
    }

    let removed: bool = store
        .untrust_kubeconfig_file(&key)
        .expect("untrust by the canonical key");
    assert!(removed, "the entry stored under that exact key was removed");
    assert_eq!(store.kubeconfig_trust(), vec![entry("other.yaml", 'b')]);

    let again = store.untrust_kubeconfig_file(&key).expect("no-op");
    assert!(!again, "a second revoke reports that nothing was removed");
    assert_eq!(store.kubeconfig_trust().len(), 1);
}
