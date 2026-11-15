//! CS-10a acceptance tests — credential-free overlay kubeconfig (Zone A).
//!
//! Binding requirements: `docs/vi/design/terminal-context-pin.md` MUST 1–7, 9
//! (DECISIONS #29/#35). Frozen interface:
//! `openspec/changes/cs-10a-local-shell/design.md` §3.1.
//!
//! Temp directories are created under `std::env::temp_dir()` with a unique
//! name and removed at the end (tests pass the base dir explicitly — the
//! production base dir is never `/tmp`, see `base_dir_*`). The Windows ACL
//! test uses the REAL per-user base dir (a unique `acl-test-*` child) because
//! the property under test is the inherited `%LOCALAPPDATA%` ACL.
//! Never reads `~/.kube`; the user kubeconfig is an in-memory fixture.

use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_core::K8xError;
use k8x_kube::kubeconfig::overlay::{
    INSTANCE_DIR_PREFIX, INSTANCE_LOCK_FILE, KUBECONFIG_SEPARATOR, OVERLAY_FILE_SUFFIX,
    OVERLAY_MAX_CONTEXT_LEN, OVERLAY_READ_MAX_BYTES, OverlayDirEnv, OverlayPin, OverlayRead, OverlayStore,
    build_overlay, default_kubeconfig_path, kubeconfig_env_value, overlay_base_dir, read_overlay_pin,
    secure_overlay_base, sweep_dead_instances, validate_overlay_context_name, validate_overlay_namespace,
};
use kube::config::Kubeconfig;
use serde_json::Value;

/// Merged "user" kubeconfig: every credential shape kubectl knows, plus a
/// context with extensions and an unknown field. Marker strings must never
/// reach an overlay, an error or a read-back result.
const USER_KUBECONFIG: &str = r#"
apiVersion: v1
kind: Config
current-context: ctx-b
preferences: {}
clusters:
  - name: cluster-a
    cluster:
      server: https://SERVER-MARKER.example.com:6443
      certificate-authority-data: Q0EtREFUQS1NQVJLRVI=
  - name: cluster-b
    cluster:
      server: https://b.example.com:6443
contexts:
  - name: ctx-a
    context:
      cluster: cluster-a
      user: admin-a
      namespace: team-a
      extensions:
        - name: ext-a
          extension:
            color: blue
            owner: platform
      smuggled: SMUGGLED-MARKER
  - name: ctx-b
    context:
      cluster: cluster-b
      user: oidc-b
  - name: "x: y"
    context:
      cluster: cluster-b
      user: oidc-b
  - name: empty-entry
users:
  - name: admin-a
    user:
      token: TOKEN-MARKER
      client-key-data: S0VZLU1BUktFUg==
      client-certificate-data: Q0VSVC1NQVJLRVI=
      username: alice
      password: PASSWORD-MARKER
  - name: oidc-b
    user:
      auth-provider:
        name: oidc
        config:
          id-token: IDTOKEN-MARKER
      exec:
        apiVersion: client.authentication.k8s.io/v1
        command: EXEC-MARKER-plugin
        args: ["--secret", "ARG-MARKER"]
"#;

const MARKERS: &[&str] = &[
    "SERVER-MARKER",
    "Q0EtREFUQS1NQVJLRVI",
    "SMUGGLED-MARKER",
    "TOKEN-MARKER",
    "S0VZLU1BUktFUg",
    "Q0VSVC1NQVJLRVI",
    "PASSWORD-MARKER",
    "IDTOKEN-MARKER",
    "EXEC-MARKER",
    "ARG-MARKER",
];

fn kc() -> Kubeconfig {
    Kubeconfig::from_yaml(USER_KUBECONFIG).expect("fixture is valid kubeconfig")
}

fn overlay_json(context: &str, ns: Option<&str>) -> Value {
    let ov = build_overlay(&kc(), context, ns).expect("overlay builds");
    let bytes = ov.to_json_bytes().expect("serializes");
    serde_json::from_slice(&bytes).expect("overlay bytes are JSON")
}

fn is_validation<T: std::fmt::Debug>(r: &Result<T, K8xError>) -> bool {
    matches!(r, Err(K8xError::IpcValidation(_)))
}

static COUNTER: AtomicU32 = AtomicU32::new(0);

/// Unique scratch dir (removed by `Scratch::drop`).
struct Scratch(PathBuf);
impl Scratch {
    fn new(tag: &str) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-overlay-{tag}-{}-{nanos}-{n}", std::process::id()));
        Scratch(p)
    }
    fn path(&self) -> &Path {
        &self.0
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

// ---------------------------------------------------------------------------
// MUST 1 — overlay struct, serde_json, no credential
// ---------------------------------------------------------------------------

#[test]
fn overlay_json_has_only_allowed_top_level_keys() {
    let v = overlay_json("ctx-a", None);
    let obj = v.as_object().expect("object");
    let mut keys: Vec<&str> = obj.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(keys, ["apiVersion", "contexts", "current-context", "kind"]);
    assert_eq!(v["apiVersion"], "v1");
    assert_eq!(v["kind"], "Config");
    assert_eq!(v["current-context"], "ctx-a");
    let contexts = v["contexts"].as_array().expect("array");
    assert_eq!(contexts.len(), 1, "exactly one context entry");
    let mut entry_keys: Vec<&str> = contexts[0]
        .as_object()
        .expect("obj")
        .keys()
        .map(String::as_str)
        .collect();
    entry_keys.sort_unstable();
    assert_eq!(entry_keys, ["context", "name"]);
    assert_eq!(contexts[0]["name"], "ctx-a");
    for k in contexts[0]["context"].as_object().expect("obj").keys() {
        assert!(
            ["cluster", "user", "namespace", "extensions"].contains(&k.as_str()),
            "unexpected context key {k}"
        );
    }
}

#[test]
fn overlay_bytes_never_contain_credential_markers() {
    for ctx in ["ctx-a", "ctx-b"] {
        let ov = build_overlay(&kc(), ctx, None).expect("builds");
        let text = String::from_utf8(ov.to_json_bytes().expect("serializes")).expect("utf8");
        let lower = text.to_lowercase();
        for forbidden in [
            "clusters",
            "users",
            "token",
            "client-key",
            "client-certificate",
            "exec",
            "auth-provider",
            "password",
        ] {
            assert!(
                !lower.contains(forbidden),
                "{ctx}: overlay contains {forbidden:?}"
            );
        }
        for m in MARKERS {
            assert!(!text.contains(m), "{ctx}: overlay leaks {m}");
        }
    }
}

#[test]
fn overlay_drops_unknown_context_fields() {
    let v = overlay_json("ctx-a", None);
    assert!(v["contexts"][0]["context"].get("smuggled").is_none());
}

#[test]
fn overlay_bytes_are_a_kubeconfig_kube_can_read() {
    let ov = build_overlay(&kc(), "ctx-a", Some("other")).expect("builds");
    assert_eq!(ov.current_context(), "ctx-a");
    assert_eq!(ov.context().name, "ctx-a");
    let text = String::from_utf8(ov.to_json_bytes().expect("serializes")).expect("utf8");
    let back = Kubeconfig::from_yaml(&text).expect("kube parses the JSON overlay");
    assert_eq!(back.current_context.as_deref(), Some("ctx-a"));
    assert_eq!(back.contexts.len(), 1);
    assert!(back.clusters.is_empty() && back.auth_infos.is_empty());
}

// ---------------------------------------------------------------------------
// MUST 2 — verbatim copy, only namespace may differ
// ---------------------------------------------------------------------------

#[test]
fn build_copies_cluster_user_extensions_verbatim() {
    let v = overlay_json("ctx-a", None);
    let c = &v["contexts"][0]["context"];
    assert_eq!(c["cluster"], "cluster-a");
    assert_eq!(c["user"], "admin-a");
    assert_eq!(c["namespace"], "team-a");
    assert_eq!(
        c["extensions"],
        serde_json::json!([{ "name": "ext-a", "extension": { "color": "blue", "owner": "platform" } }])
    );
    let b = overlay_json("ctx-b", None);
    assert_eq!(b["contexts"][0]["context"]["cluster"], "cluster-b");
    assert_eq!(b["contexts"][0]["context"]["user"], "oidc-b");
    assert!(b["contexts"][0]["context"].get("namespace").is_none());
}

#[test]
fn build_namespace_override_is_the_only_difference() {
    let base = overlay_json("ctx-a", None);
    let mut over = overlay_json("ctx-a", Some("payments"));
    assert_eq!(over["contexts"][0]["context"]["namespace"], "payments");
    over["contexts"][0]["context"]["namespace"] = Value::String("team-a".into());
    assert_eq!(over, base, "nothing but the namespace may differ");
}

#[test]
fn build_without_namespace_keeps_context_namespace() {
    assert_eq!(
        overlay_json("ctx-a", None)["contexts"][0]["context"]["namespace"],
        "team-a"
    );
}

#[test]
fn build_rejects_unknown_context() {
    assert!(is_validation(&build_overlay(&kc(), "nope", None)));
    assert!(
        is_validation(&build_overlay(&kc(), "ctx-A", None)),
        "names are case-sensitive"
    );
    assert!(
        is_validation(&build_overlay(&kc(), "empty-entry", None)),
        "entry without body"
    );
    assert!(is_validation(&build_overlay(
        &Kubeconfig::default(),
        "ctx-a",
        None
    )));
}

// ---------------------------------------------------------------------------
// MUST 3 — name validation (injection strings)
// ---------------------------------------------------------------------------

#[test]
fn context_name_injection_rejected() {
    let too_long = "a".repeat(OVERLAY_MAX_CONTEXT_LEN + 1);
    let bad = [
        "",
        "a\nusers:",
        "a\rb",
        "a\tb",
        "nul\u{0}",
        "del\u{7f}",
        "nel\u{85}x",
        "ls\u{2028}x",
        "ps\u{2029}x",
        too_long.as_str(),
    ];
    for name in bad {
        assert!(
            is_validation(&validate_overlay_context_name(name)),
            "should reject {name:?}"
        );
        assert!(
            is_validation(&build_overlay(&kc(), name, None)),
            "build should reject {name:?}"
        );
    }
    // "x: y" has no control char: the name rule accepts it and the overlay
    // is safe because it is serialized with serde_json (MUST 1). A name that
    // is not in the config is rejected (MUST 2/3).
    assert!(validate_overlay_context_name("x: y").is_ok());
    let v = overlay_json("x: y", None);
    assert_eq!(v["current-context"], "x: y");
    assert!(is_validation(&build_overlay(&kc(), "x: z", None)));
    let max = "a".repeat(OVERLAY_MAX_CONTEXT_LEN);
    for ok in [
        "kind-k8x-test",
        "arn:aws:eks:us-east-1:123456789012:cluster/prod",
        "gke_proj_europe-west1_c1",
        "ctx with spaces",
        "üñí-ctx",
        max.as_str(),
    ] {
        assert!(validate_overlay_context_name(ok).is_ok(), "should accept {ok:?}");
    }
}

#[test]
fn namespace_must_be_dns1123_label() {
    for ok in ["default", "kube-system", "a", "0abc", &"a".repeat(63)] {
        assert!(validate_overlay_namespace(ok).is_ok(), "should accept {ok:?}");
    }
    let too_long = "a".repeat(64);
    for bad in [
        "",
        "Default",
        "a.b",
        "-a",
        "a-",
        "a b",
        "a\nb",
        "../x",
        "a/b",
        too_long.as_str(),
    ] {
        assert!(
            is_validation(&validate_overlay_namespace(bad)),
            "should reject {bad:?}"
        );
        assert!(
            is_validation(&build_overlay(&kc(), "ctx-a", Some(bad))),
            "build should reject {bad:?}"
        );
    }
}

// ---------------------------------------------------------------------------
// MUST 4 — storage directory
// ---------------------------------------------------------------------------

#[cfg(windows)]
#[test]
fn base_dir_windows_uses_local_app_data_not_roaming() {
    let env = OverlayDirEnv {
        local_app_data: Some(PathBuf::from(r"C:\Users\u\AppData\Local")),
        xdg_runtime_dir: None,
        home: Some(PathBuf::from(r"C:\Users\u")),
    };
    let dir = overlay_base_dir(&env).expect("base dir");
    assert_eq!(dir, PathBuf::from(r"C:\Users\u\AppData\Local\k8x\term"));
    let no_local = OverlayDirEnv {
        local_app_data: None,
        ..env.clone()
    };
    assert!(
        overlay_base_dir(&no_local).is_err(),
        "never falls back to Roaming/home"
    );
    let relative = OverlayDirEnv {
        local_app_data: Some(PathBuf::from(r"AppData\Local")),
        ..env
    };
    assert!(
        overlay_base_dir(&relative).is_err(),
        "relative LOCALAPPDATA is ignored"
    );
}

/// cs-za-guard (Fable Info): `%LOCALAPPDATA%` gets the same lexical
/// drive-letter check as `k8x-config::settings_dir` — UNC, `\\?\UNC\`, device
/// and non-drive verbatim prefixes are refused before any file-system access.
/// `overlay_base_dir` is pure, so the refused inputs are never touched.
#[cfg(windows)]
#[test]
fn zag_base_dir_windows_accepts_only_drive_letter_local_app_data() {
    let with = |p: &str| OverlayDirEnv {
        local_app_data: Some(PathBuf::from(p)),
        xdg_runtime_dir: None,
        home: Some(PathBuf::from(r"C:\Users\u")),
    };
    for bad in [
        r"\\127.0.0.1\share\AppData\Local",
        r"\\server\share",
        r"\\?\UNC\server\share\AppData\Local",
        r"\\.\pipe\x",
        r"\\.\C:\Users\u\AppData\Local",
        r"\\?\GLOBALROOT\Device\HarddiskVolume1\Users\u",
        r"\\?\Volume{00000000-0000-0000-0000-000000000000}\Users\u",
    ] {
        assert!(
            overlay_base_dir(&with(bad)).is_err(),
            "LOCALAPPDATA {bad:?} must be refused (not a drive-letter path)"
        );
    }
    assert_eq!(
        overlay_base_dir(&with(r"C:\Users\u\AppData\Local")).expect("drive path"),
        PathBuf::from(r"C:\Users\u\AppData\Local\k8x\term")
    );
    assert_eq!(
        overlay_base_dir(&with(r"\\?\C:\Users\u\AppData\Local")).expect("verbatim drive path"),
        PathBuf::from(r"\\?\C:\Users\u\AppData\Local\k8x\term")
    );
}

#[cfg(target_os = "linux")]
#[test]
fn base_dir_linux_prefers_xdg_runtime_dir() {
    let env = OverlayDirEnv {
        local_app_data: None,
        xdg_runtime_dir: Some(PathBuf::from("/run/user/1000")),
        home: Some(PathBuf::from("/home/u")),
    };
    assert_eq!(
        overlay_base_dir(&env).expect("dir"),
        PathBuf::from("/run/user/1000/k8x/term")
    );
    let no_xdg = OverlayDirEnv {
        xdg_runtime_dir: None,
        ..env.clone()
    };
    assert_eq!(
        overlay_base_dir(&no_xdg).expect("dir"),
        PathBuf::from("/home/u/.local/state/k8x/term")
    );
    let relative = OverlayDirEnv {
        xdg_runtime_dir: Some(PathBuf::from("run/user")),
        ..env
    };
    assert_eq!(
        overlay_base_dir(&relative).expect("dir"),
        PathBuf::from("/home/u/.local/state/k8x/term")
    );
}

#[cfg(target_os = "macos")]
#[test]
fn base_dir_macos_uses_library_caches() {
    let env = OverlayDirEnv {
        local_app_data: None,
        xdg_runtime_dir: None,
        home: Some(PathBuf::from("/Users/u")),
    };
    assert_eq!(
        overlay_base_dir(&env).expect("dir"),
        PathBuf::from("/Users/u/Library/Caches/k8x/term")
    );
}

#[test]
fn base_dir_never_tmp_and_requires_absolute_inputs() {
    let empty = OverlayDirEnv::default();
    assert!(
        overlay_base_dir(&empty).is_err(),
        "no per-user dir ⇒ error, never a shared temp dir"
    );
    let real = overlay_base_dir(&OverlayDirEnv::from_process()).expect("real per-user base dir resolves");
    assert!(real.is_absolute());
    assert!(
        !real.starts_with("/tmp") && !real.starts_with("/var/tmp"),
        "{}",
        real.display()
    );
    assert!(
        real.ends_with(Path::new("k8x").join("term")),
        "{}",
        real.display()
    );
    assert!(
        !real
            .components()
            .any(|c| c.as_os_str().eq_ignore_ascii_case("Roaming")),
        "{}",
        real.display()
    );
}

#[test]
fn store_open_creates_instance_dir_with_held_lock() {
    let s = Scratch::new("open");
    let store = OverlayStore::open(s.path()).expect("store opens");
    let inst = store.instance_dir();
    assert!(inst.starts_with(s.path()));
    let name = inst.file_name().and_then(OsStr::to_str).expect("name");
    assert!(name.starts_with(INSTANCE_DIR_PREFIX), "{name}");
    let lock = inst.join(INSTANCE_LOCK_FILE);
    assert!(lock.is_file());
    // Held by the store: a second handle cannot lock it.
    let other = fs::File::open(&lock).expect("open lock");
    assert!(
        other.try_lock().is_err(),
        "liveness lock must be held while the store lives"
    );
    drop(other);
    drop(store);
    // Dropping may or may not remove the instance dir (the next sweep does);
    // if the lock file is still there it must be free.
    if lock.exists() {
        let again = fs::File::open(&lock).expect("open lock");
        assert!(
            again.try_lock().is_ok(),
            "lock released when the store is dropped"
        );
    }
}

#[test]
fn store_create_is_create_new_and_session_id_checked() {
    let s = Scratch::new("create");
    let store = OverlayStore::open(s.path()).expect("store");
    let ov = build_overlay(&kc(), "ctx-a", None).expect("ov");
    let file = store.create("t-1", &ov).expect("created");
    let expected = store.instance_dir().join(format!("t-1{OVERLAY_FILE_SUFFIX}"));
    assert_eq!(file.path(), expected.as_path());
    assert_eq!(
        fs::read(file.path()).expect("read"),
        ov.to_json_bytes().expect("bytes")
    );
    assert!(
        store.create("t-1", &ov).is_err(),
        "create_new: existing file is never overwritten"
    );
    for bad in [
        "",
        "t-",
        "T-1",
        "t-1/..",
        "../t-1",
        "t-1\n",
        "t_1",
        "tt-1",
        "t-12345678901234567890123",
    ] {
        assert!(
            is_validation(&store.create(bad, &ov)),
            "should reject session id {bad:?}"
        );
    }
}

#[test]
fn overlay_file_remove_deletes_file_and_client_go_lock() {
    let s = Scratch::new("remove");
    let store = OverlayStore::open(s.path()).expect("store");
    let ov = build_overlay(&kc(), "ctx-a", None).expect("ov");
    let file = store.create("t-7", &ov).expect("created");
    let path = file.path().to_path_buf();
    let mut lock_name = path.clone().into_os_string();
    lock_name.push(".lock");
    let lock = PathBuf::from(lock_name);
    fs::write(&lock, b"").expect("client-go style lock");
    file.remove().expect("removed");
    assert!(!path.exists() && !lock.exists());
    let file2 = store.create("t-8", &ov).expect("created");
    fs::remove_file(file2.path()).expect("external delete");
    assert!(file2.remove().is_ok(), "missing file = Ok");
}

#[cfg(unix)]
#[test]
fn unix_modes_are_0700_and_0600() {
    use std::os::unix::fs::PermissionsExt;
    let s = Scratch::new("modes");
    let store = OverlayStore::open(s.path()).expect("store");
    let ov = build_overlay(&kc(), "ctx-a", None).expect("ov");
    let file = store.create("t-1", &ov).expect("created");
    let mode = |p: &Path| fs::symlink_metadata(p).expect("meta").permissions().mode() & 0o777;
    assert_eq!(mode(s.path()), 0o700);
    assert_eq!(mode(store.instance_dir()), 0o700);
    assert_eq!(mode(file.path()), 0o600);
}

#[cfg(unix)]
#[test]
fn store_rejects_symlinked_or_permissive_base() {
    use std::os::unix::fs::{DirBuilderExt, symlink};
    let s = Scratch::new("symlink");
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(s.path().join("real"))
        .expect("real");
    symlink(s.path().join("real"), s.path().join("link")).expect("symlink");
    assert!(
        OverlayStore::open(&s.path().join("link")).is_err(),
        "symlinked base dir refused"
    );
    fs::DirBuilder::new()
        .mode(0o755)
        .create(s.path().join("open"))
        .expect("0755 dir");
    assert!(
        OverlayStore::open(&s.path().join("open")).is_err(),
        "group/other-accessible base refused"
    );
}

/// Windows: the overlay relies on the inherited `%LOCALAPPDATA%` ACL
/// (owner/SYSTEM/Administrators). Asserts no broad principal is granted.
#[cfg(windows)]
#[test]
fn windows_acl_grants_no_broad_principals() {
    let base = overlay_base_dir(&OverlayDirEnv::from_process())
        .expect("real base dir")
        .join(format!(
            "acl-test-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
    struct Cleanup(PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Cleanup(base.clone());
    let store = OverlayStore::open(&base).expect("store");
    let ov = build_overlay(&kc(), "ctx-a", None).expect("ov");
    let file = store.create("t-1", &ov).expect("created");
    for target in [base.as_path(), store.instance_dir(), file.path()] {
        let out = std::process::Command::new("icacls")
            .arg(target)
            .output()
            .expect("icacls runs");
        assert!(out.status.success(), "icacls failed for {}", target.display());
        let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
        for broad in [
            "everyone:",
            "\\users:",
            "authenticated users:",
            "*s-1-1-0:",
            "*s-1-5-32-545:",
            "*s-1-5-11:",
        ] {
            assert!(
                !text.contains(broad),
                "{} grants {broad}: {text}",
                target.display()
            );
        }
    }
}

// ---------------------------------------------------------------------------
// MUST 5 — sweep of dead instances
// ---------------------------------------------------------------------------

fn fake_dead_instance(base: &Path, name: &str, extra_unknown: bool) -> PathBuf {
    let dir = base.join(name);
    fs::create_dir_all(&dir).expect("dead dir");
    fs::write(dir.join(INSTANCE_LOCK_FILE), b"").expect("lock");
    fs::write(dir.join(format!("t-1{OVERLAY_FILE_SUFFIX}")), b"{}").expect("overlay");
    fs::write(dir.join(format!("t-1{OVERLAY_FILE_SUFFIX}.lock")), b"").expect("client-go lock");
    if extra_unknown {
        fs::write(dir.join("notes.txt"), b"keep").expect("unknown");
    }
    dir
}

#[test]
fn sweep_removes_dead_instance_files_and_locks() {
    let s = Scratch::new("sweep-dead");
    let live = OverlayStore::open(s.path()).expect("live store (creates base)");
    let dead = fake_dead_instance(s.path(), "inst-1-1", false);
    let dead_extra = fake_dead_instance(s.path(), "inst-2-2", true);
    let report = sweep_dead_instances(s.path()).expect("sweep");
    assert!(!dead.exists(), "dead instance dir removed");
    assert!(
        dead_extra.join("notes.txt").exists(),
        "unknown files are never deleted"
    );
    assert!(!dead_extra.join(format!("t-1{OVERLAY_FILE_SUFFIX}")).exists());
    assert!(!dead_extra.join(format!("t-1{OVERLAY_FILE_SUFFIX}.lock")).exists());
    assert_eq!(report.removed_dirs, 1);
    assert_eq!(report.removed_files, 6);
    assert!(report.skipped_live >= 1);
    assert!(live.instance_dir().exists());
}

#[test]
fn sweep_keeps_live_instance() {
    let s = Scratch::new("sweep-live");
    let live = OverlayStore::open(s.path()).expect("store");
    let ov = build_overlay(&kc(), "ctx-a", None).expect("ov");
    let file = live.create("t-1", &ov).expect("created");
    let report = sweep_dead_instances(s.path()).expect("sweep");
    assert!(
        file.path().exists(),
        "overlay of a live instance survives the sweep"
    );
    assert_eq!(report.skipped_live, 1);
    assert_eq!(report.removed_files, 0);
}

#[cfg(unix)]
#[test]
fn sweep_does_not_follow_symlinks_or_recurse() {
    use std::os::unix::fs::symlink;
    let s = Scratch::new("sweep-links");
    let _live = OverlayStore::open(s.path()).expect("store");
    let outside = Scratch::new("outside");
    fs::create_dir_all(outside.path()).expect("outside");
    let victim = outside.path().join(format!("t-9{OVERLAY_FILE_SUFFIX}"));
    fs::write(&victim, b"victim").expect("victim");
    let dead = fake_dead_instance(s.path(), "inst-3-3", false);
    symlink(&victim, dead.join(format!("t-9{OVERLAY_FILE_SUFFIX}"))).expect("file symlink");
    fs::create_dir_all(dead.join("sub")).expect("nested");
    let nested = dead.join("sub").join(format!("t-2{OVERLAY_FILE_SUFFIX}"));
    fs::write(&nested, b"{}").expect("nested overlay");
    symlink(outside.path(), s.path().join("inst-4-4")).expect("dir symlink");
    sweep_dead_instances(s.path()).expect("sweep");
    assert!(victim.exists(), "symlink target never deleted");
    assert!(nested.exists(), "no recursion into sub-directories");
    assert!(outside.path().exists());
}

// ---------------------------------------------------------------------------
// MUST 6 — KUBECONFIG value (pure)
// ---------------------------------------------------------------------------

fn env_value(
    overlay: &str,
    user: Option<&str>,
    default: Option<&str>,
    sep: char,
) -> Result<String, K8xError> {
    kubeconfig_env_value(
        Path::new(overlay),
        user.map(OsStr::new),
        default.map(Path::new),
        sep,
    )
    .map(|v| v.into_string().expect("utf8"))
}

#[test]
fn env_value_overlay_first_then_user_list() {
    assert_eq!(
        env_value("/o/t-1.json", Some("/u/a:/u/b"), Some("/h/.kube/config"), ':').expect("ok"),
        "/o/t-1.json:/u/a:/u/b"
    );
    assert_eq!(
        env_value(r"C:\o\t-1.json", Some(r"C:\u\a;D:\b"), None, ';').expect("ok"),
        r"C:\o\t-1.json;C:\u\a;D:\b"
    );
}

#[test]
fn env_value_dedups_drops_empty_keeps_order() {
    assert_eq!(
        env_value("/o/t.json", Some("/u/b::/u/a:/u/b:/o/t.json:"), None, ':').expect("ok"),
        "/o/t.json:/u/b:/u/a"
    );
}

#[test]
fn env_value_falls_back_to_default_path() {
    assert_eq!(
        env_value("/o/t.json", None, Some("/h/.kube/config"), ':').expect("ok"),
        "/o/t.json:/h/.kube/config"
    );
    assert_eq!(
        env_value("/o/t.json", Some(""), Some("/h/.kube/config"), ':').expect("ok"),
        "/o/t.json:/h/.kube/config"
    );
    assert_eq!(
        env_value("/o/t.json", Some(":"), Some("/h/.kube/config"), ':').expect("ok"),
        "/o/t.json:/h/.kube/config"
    );
    assert_eq!(env_value("/o/t.json", None, None, ':').expect("ok"), "/o/t.json");
}

#[test]
fn env_value_fails_closed_on_separator_in_path() {
    assert!(env_value("/o/we:ird.json", None, None, ':').is_err());
    assert!(env_value("/o/t.json", None, Some("/h/we:ird/config"), ':').is_err());
    assert!(env_value(r"C:\o;x\t.json", None, None, ';').is_err());
}

#[test]
fn env_value_never_quotes() {
    let v = env_value("/o/my dir/t.json", Some("/u/my file"), None, ':').expect("ok");
    assert_eq!(v, "/o/my dir/t.json:/u/my file");
    assert!(!v.contains('"') && !v.contains('\''));
}

#[test]
fn separator_matches_platform_and_default_path_is_home_kube_config() {
    assert_eq!(KUBECONFIG_SEPARATOR, if cfg!(windows) { ';' } else { ':' });
    let p = default_kubeconfig_path().expect("home dir resolves on dev/CI machines");
    assert!(p.ends_with(Path::new(".kube").join("config")), "{}", p.display());
}

// ---------------------------------------------------------------------------
// MUST 7 — untrusted read-back
// ---------------------------------------------------------------------------

fn write_file(dir: &Path, name: &str, content: &[u8]) -> PathBuf {
    fs::create_dir_all(dir).expect("dir");
    let p = dir.join(name);
    fs::write(&p, content).expect("write");
    p
}

#[test]
fn read_back_extracts_only_context_and_namespace() {
    let s = Scratch::new("read-json");
    let bytes = build_overlay(&kc(), "ctx-a", Some("payments"))
        .expect("ov")
        .to_json_bytes()
        .expect("bytes");
    let p = write_file(s.path(), "t-1.kubeconfig.json", &bytes);
    assert_eq!(
        read_overlay_pin(&p),
        OverlayRead::Pin(OverlayPin {
            current_context: Some("ctx-a".into()),
            namespace: Some("payments".into())
        })
    );
}

#[test]
fn read_back_parses_yaml_rewrite_and_ignores_credentials() {
    let s = Scratch::new("read-yaml");
    // What kubectl writes after `use-context other` + `set-credentials`.
    let yaml = br#"apiVersion: v1
kind: Config
current-context: other
contexts:
- name: ctx-a
  context: {cluster: cluster-a, user: admin-a, namespace: team-a}
- name: other
  context: {cluster: cluster-b, user: typed, namespace: other-ns}
users:
- name: typed
  user: {token: TOKEN-MARKER}
"#;
    let p = write_file(s.path(), "t-1.kubeconfig.json", yaml);
    let got = read_overlay_pin(&p);
    assert_eq!(
        got,
        OverlayRead::Pin(OverlayPin {
            current_context: Some("other".into()),
            namespace: Some("other-ns".into())
        })
    );
    assert!(!format!("{got:?}").contains("TOKEN-MARKER"));
}

#[test]
fn read_back_context_outside_overlay_and_empty_current_context() {
    let s = Scratch::new("read-edge");
    let p = write_file(
        s.path(),
        "a",
        b"apiVersion: v1\nkind: Config\ncurrent-context: in-user-file\ncontexts: []\n",
    );
    assert_eq!(
        read_overlay_pin(&p),
        OverlayRead::Pin(OverlayPin {
            current_context: Some("in-user-file".into()),
            namespace: None
        })
    );
    let p = write_file(
        s.path(),
        "b",
        b"apiVersion: v1\nkind: Config\ncurrent-context: \"\"\n",
    );
    assert_eq!(
        read_overlay_pin(&p),
        OverlayRead::Pin(OverlayPin {
            current_context: None,
            namespace: None
        })
    );
    let p = write_file(s.path(), "c", b"apiVersion: v1\nkind: Config\n");
    assert_eq!(
        read_overlay_pin(&p),
        OverlayRead::Pin(OverlayPin {
            current_context: None,
            namespace: None
        })
    );
}

#[test]
fn read_back_caps_size() {
    let s = Scratch::new("read-cap");
    let head = b"apiVersion: v1\nkind: Config\ncurrent-context: ctx-a\n#";
    let mut big = head.to_vec();
    let cap = usize::try_from(OVERLAY_READ_MAX_BYTES).expect("fits");
    big.resize(cap + 1, b'x');
    big.push(b'\n');
    let p = write_file(s.path(), "big", &big);
    assert_eq!(read_overlay_pin(&p), OverlayRead::Unreadable);
}

#[test]
fn read_back_rejects_control_chars_invalid_ns_and_garbage() {
    let s = Scratch::new("read-bad");
    let p = write_file(
        s.path(),
        "a",
        b"apiVersion: v1\nkind: Config\ncurrent-context: \"a\\nusers:\"\n",
    );
    assert_eq!(read_overlay_pin(&p), OverlayRead::Unreadable);
    let p = write_file(
        s.path(),
        "b",
        b"apiVersion: v1\nkind: Config\ncurrent-context: c\ncontexts:\n- name: c\n  context: {cluster: x, namespace: Bad_NS}\n",
    );
    assert_eq!(read_overlay_pin(&p), OverlayRead::Unreadable);
    let p = write_file(s.path(), "c", b"{{{{ not yaml");
    assert_eq!(read_overlay_pin(&p), OverlayRead::Unreadable);
}

#[test]
fn read_back_missing_file() {
    let s = Scratch::new("read-missing");
    assert_eq!(
        read_overlay_pin(&s.path().join("nope.kubeconfig.json")),
        OverlayRead::Missing
    );
}

#[cfg(unix)]
#[test]
fn read_back_refuses_symlink() {
    let s = Scratch::new("read-link");
    let bytes = build_overlay(&kc(), "ctx-a", None)
        .expect("ov")
        .to_json_bytes()
        .expect("bytes");
    let real = write_file(s.path(), "real", &bytes);
    std::os::unix::fs::symlink(&real, s.path().join("link")).expect("symlink");
    assert_eq!(read_overlay_pin(&s.path().join("link")), OverlayRead::Unreadable);
}

// ---------------------------------------------------------------------------
// MUST 9 — errors never echo kubeconfig / overlay content
// ---------------------------------------------------------------------------

#[test]
fn errors_never_echo_overlay_or_kubeconfig_content() {
    let errs = [
        build_overlay(&kc(), "nope", None).map(|_| ()),
        build_overlay(&kc(), "a\nTOKEN-MARKER", None).map(|_| ()),
        build_overlay(&kc(), "ctx-a", Some("PASSWORD-MARKER")).map(|_| ()),
        validate_overlay_context_name("x\nSMUGGLED-MARKER"),
    ];
    for e in errs {
        let e = e.expect_err("must fail");
        let shown = format!("{e} {e:?}");
        for m in MARKERS {
            assert!(!shown.contains(m), "error leaks {m}: {shown}");
        }
    }
}

// ---------------------------------------------------------------------------
// Security-review ruling (spec owner: Claude) — ADDED tests, nothing above was
// changed. Findings: ancestors / XDG root trusted blindly (MEDIUM), unverified
// sweep base, lock create/lock race, read-back re-check (LOW).
// Unix-only tests below cannot run on the Windows dev machine: they MUST run
// on Linux/macOS CI.
// ---------------------------------------------------------------------------

/// Create `p` (and parents) and make it owner-only (0700 on Unix).
fn private_dir(p: &Path) {
    fs::create_dir_all(p).expect("create dir");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(p, fs::Permissions::from_mode(0o700)).expect("chmod 0700");
    }
}

/// Env whose platform root is `root` (Windows: LOCALAPPDATA, Linux:
/// XDG_RUNTIME_DIR, macOS: HOME). No other fallback is offered.
fn env_rooted(root: &Path) -> OverlayDirEnv {
    OverlayDirEnv {
        local_app_data: Some(root.to_path_buf()),
        xdg_runtime_dir: Some(root.to_path_buf()),
        home: if cfg!(target_os = "macos") {
            Some(root.to_path_buf())
        } else {
            None
        },
    }
}

#[cfg(unix)]
fn chmod(p: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(p, fs::Permissions::from_mode(mode)).expect("chmod");
}

#[test]
fn secure_base_creates_verified_chain_and_is_idempotent() {
    let s = Scratch::new("secure-create");
    private_dir(s.path());
    let env = env_rooted(s.path());
    let want = overlay_base_dir(&env).expect("pure base dir");
    let got = secure_overlay_base(&env, true)
        .expect("secure base")
        .expect("created");
    assert_eq!(got, want);
    assert!(got.is_dir());
    let again = secure_overlay_base(&env, true)
        .expect("idempotent")
        .expect("exists");
    assert_eq!(again, want);
    assert!(OverlayStore::open(&got).is_ok(), "the verified base is usable");
}

#[test]
fn secure_base_without_create_reports_missing_and_creates_nothing() {
    let s = Scratch::new("secure-nocreate");
    private_dir(s.path());
    let env = env_rooted(s.path());
    assert_eq!(secure_overlay_base(&env, false).expect("no error"), None);
    assert!(!overlay_base_dir(&env).expect("pure").exists());
}

#[test]
fn secure_base_fails_closed_without_usable_env() {
    assert!(secure_overlay_base(&OverlayDirEnv::default(), true).is_err());
    assert!(secure_overlay_base(&OverlayDirEnv::default(), false).is_err());
}

#[test]
fn open_leaves_no_temporary_instance_dir() {
    let s = Scratch::new("atomic-open");
    let store = OverlayStore::open(s.path()).expect("store");
    let names: Vec<String> = fs::read_dir(s.path())
        .expect("list")
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names.len(), 1, "{names:?}");
    assert!(names[0].starts_with(INSTANCE_DIR_PREFIX), "{names:?}");
    assert!(store.instance_dir().join(INSTANCE_LOCK_FILE).is_file());
}

#[test]
fn sweep_cleans_stale_temporary_dirs_but_never_fresh_ones() {
    let s = Scratch::new("sweep-new");
    let _live = OverlayStore::open(s.path()).expect("store");
    let stale = fake_dead_instance(s.path(), "new-1-1", false);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let fresh = fake_dead_instance(s.path(), &format!("new-{}-{nanos}", std::process::id()), false);
    let unparsable = fake_dead_instance(s.path(), "new-garbage", false);
    sweep_dead_instances(s.path()).expect("sweep");
    assert!(!stale.exists(), "stale temporary dir (grace passed) is swept");
    assert!(
        fresh.exists(),
        "a fresh temporary dir may be mid-creation: untouched"
    );
    assert!(unparsable.exists(), "unknown age => fail closed, untouched");
}

#[test]
fn read_back_refuses_a_directory() {
    let s = Scratch::new("read-dir");
    private_dir(s.path());
    assert_eq!(read_overlay_pin(s.path()), OverlayRead::Unreadable);
}

#[cfg(unix)]
#[test]
fn store_open_does_not_create_missing_ancestors() {
    let s = Scratch::new("no-ancestors");
    assert!(
        OverlayStore::open(&s.path().join("a").join("b")).is_err(),
        "ancestors are verified/created by secure_overlay_base only"
    );
    assert!(!s.path().join("a").exists());
}

#[cfg(unix)]
#[test]
fn secure_base_refuses_permissive_k8x_or_term_dir() {
    let s = Scratch::new("secure-modes");
    private_dir(s.path());
    let env = env_rooted(s.path());
    let base = secure_overlay_base(&env, true).expect("ok").expect("created");
    let k8x = base.parent().expect("term parent").to_path_buf();
    for (dir, name) in [(&k8x, "k8x"), (&base, "term")] {
        for bad in [0o777, 0o755, 0o750, 0o707] {
            chmod(dir, bad);
            assert!(
                secure_overlay_base(&env, true).is_err(),
                "{name} with mode {bad:o} must be refused (also when it already exists)"
            );
            assert!(
                secure_overlay_base(&env, false).is_err(),
                "{name} with mode {bad:o} must be refused without create too"
            );
            chmod(dir, 0o700);
        }
    }
    assert!(secure_overlay_base(&env, true).is_ok(), "0700 is accepted again");
}

#[cfg(unix)]
#[test]
fn secure_base_refuses_symlinked_term_dir() {
    use std::os::unix::fs::symlink;
    let s = Scratch::new("secure-symlink");
    private_dir(s.path());
    let env = env_rooted(s.path());
    let base = secure_overlay_base(&env, true).expect("ok").expect("created");
    let real = Scratch::new("secure-symlink-target");
    private_dir(real.path());
    fs::remove_dir(&base).expect("rm term");
    symlink(real.path(), &base).expect("symlinked term");
    assert!(
        secure_overlay_base(&env, true).is_err(),
        "a symlinked term dir is refused even if its target is private"
    );
}

#[cfg(all(unix, not(target_os = "macos")))]
#[test]
fn secure_base_refuses_permissive_xdg_runtime_dir() {
    let s = Scratch::new("xdg-perm");
    private_dir(s.path());
    chmod(s.path(), 0o777);
    let env = OverlayDirEnv {
        local_app_data: None,
        xdg_runtime_dir: Some(s.path().to_path_buf()),
        home: None,
    };
    assert!(
        secure_overlay_base(&env, true).is_err(),
        "0777 XDG_RUNTIME_DIR refused, no fallback => fail closed"
    );
    assert!(
        !s.path().join("k8x").exists(),
        "nothing created under a refused root"
    );
    chmod(s.path(), 0o755);
    assert!(
        secure_overlay_base(&env, true).is_err(),
        "XDG_RUNTIME_DIR must be exactly private (mode & 0o077 == 0)"
    );
    chmod(s.path(), 0o700);
    assert!(secure_overlay_base(&env, true).is_ok());
}

#[cfg(all(unix, not(target_os = "macos")))]
#[test]
fn secure_base_falls_back_to_home_when_xdg_root_fails() {
    let xdg = Scratch::new("xdg-bad");
    private_dir(xdg.path());
    chmod(xdg.path(), 0o777);
    let home = Scratch::new("xdg-home");
    private_dir(home.path());
    let env = OverlayDirEnv {
        local_app_data: None,
        xdg_runtime_dir: Some(xdg.path().to_path_buf()),
        home: Some(home.path().to_path_buf()),
    };
    let got = secure_overlay_base(&env, true)
        .expect("fallback works")
        .expect("created");
    assert_eq!(
        got,
        home.path().join(".local").join("state").join("k8x").join("term")
    );
    assert!(!xdg.path().join("k8x").exists());
}

#[cfg(all(unix, not(target_os = "macos")))]
#[test]
fn secure_base_refuses_symlinked_xdg_root_and_permissive_home() {
    use std::os::unix::fs::symlink;
    let real = Scratch::new("xdg-real");
    private_dir(real.path());
    let link = Scratch::new("xdg-link");
    symlink(real.path(), link.path()).expect("symlink");
    let env = OverlayDirEnv {
        local_app_data: None,
        xdg_runtime_dir: Some(link.path().to_path_buf()),
        home: None,
    };
    assert!(
        secure_overlay_base(&env, true).is_err(),
        "symlinked XDG root refused"
    );
    // A home that is group/other writable is not a trusted root either.
    let home = Scratch::new("home-perm");
    private_dir(home.path());
    chmod(home.path(), 0o777);
    let env = OverlayDirEnv {
        local_app_data: None,
        xdg_runtime_dir: None,
        home: Some(home.path().to_path_buf()),
    };
    assert!(
        secure_overlay_base(&env, true).is_err(),
        "world-writable home refused"
    );
    chmod(home.path(), 0o755);
    assert!(
        secure_overlay_base(&env, true).is_ok(),
        "a normal 0755 home owned by the user is accepted"
    );
}

#[cfg(unix)]
#[test]
fn sweep_refuses_permissive_base_and_deletes_nothing() {
    let s = Scratch::new("sweep-perm");
    private_dir(s.path());
    let dead = fake_dead_instance(s.path(), "inst-5-5", false);
    chmod(s.path(), 0o777);
    assert!(sweep_dead_instances(s.path()).is_err(), "0777 base refused");
    chmod(s.path(), 0o755);
    assert!(sweep_dead_instances(s.path()).is_err(), "0755 base refused");
    assert!(dead.join(INSTANCE_LOCK_FILE).exists(), "nothing deleted");
    chmod(s.path(), 0o700);
    assert!(sweep_dead_instances(s.path()).is_ok());
    assert!(!dead.exists());
}
