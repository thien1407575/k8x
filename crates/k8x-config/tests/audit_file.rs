//! CS-24 R-24-0-i: owner-only append-only audit file (durable sink of
//! `secret_reveal`). Every test uses a unique child of `std::env::temp_dir()`
//! and removes it; the real per-user directory is never touched (`audit_dir`
//! is exercised with fake `SettingsDirEnv` values only). No junctions or
//! symlinks are created on Windows.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_config::ConfigError;
use k8x_config::settings::{
    AUDIT_DIR_NAME, SettingsDirEnv, append_line_rotating, audit_dir, ensure_owner_only_dir,
    open_owner_only_append,
};
use k8x_core::redact::{RevealOutcome, SECRET_AUDIT_FILE_NAME, SecretAuditRecord};

const MARKER: &str = "K8X-LEAK-MARKER-audit";

static NEXT: AtomicU32 = AtomicU32::new(0);

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs24-audit-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        TempDir(p)
    }
    /// `<tmp>/audit` (not created).
    fn audit(&self) -> PathBuf {
        self.0.join(AUDIT_DIR_NAME)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// One attempt's record. The value (`MARKER`) exists only in the caller;
/// the record type has no field that could carry it.
fn record_line(i: u64, outcome: RevealOutcome) -> String {
    let secret_value = format!("{MARKER}-{i}");
    let rec = SecretAuditRecord {
        window: "main",
        cluster: "kind-k8x",
        namespace: "default",
        name: "db",
        key: "password",
        outcome,
        byte_len: Some(u32::try_from(secret_value.len()).unwrap_or(0)),
    };
    rec.json_line(1_700_000_000_000 + i, None)
}

fn read(p: &Path) -> String {
    fs::read_to_string(p).expect("test-only: read")
}

#[test]
fn audit_dir_is_the_k8x_audit_folder() {
    let env = SettingsDirEnv {
        local_app_data: Some(PathBuf::from(r"C:\Users\u\AppData\Local")),
        xdg_config_home: Some(PathBuf::from("/home/u/.config")),
        home: Some(PathBuf::from("/home/u")),
    };
    let dir = audit_dir(&env).expect("audit dir");
    if cfg!(windows) {
        assert_eq!(dir, PathBuf::from(r"C:\Users\u\AppData\Local\k8x\audit"));
    } else if cfg!(target_os = "macos") {
        assert_eq!(
            dir,
            PathBuf::from("/home/u/Library/Application Support/k8x/audit")
        );
    } else {
        assert_eq!(dir, PathBuf::from("/home/u/.config/k8x/audit"));
    }
}

#[test]
fn audit_dir_inherits_settings_dir_refusals() {
    let env = SettingsDirEnv::default();
    assert!(matches!(audit_dir(&env), Err(ConfigError::NotWritable { .. })));
}

#[test]
fn one_line_per_attempt_without_the_value() {
    let t = TempDir::new("lines");
    let dir = t.audit();
    let outcomes = [
        RevealOutcome::Revealed,
        RevealOutcome::Forbidden,
        RevealOutcome::Invalid,
        RevealOutcome::Throttled,
    ];
    for (i, o) in (0_u64..).zip(outcomes) {
        append_line_rotating(&dir, SECRET_AUDIT_FILE_NAME, &record_line(i, o), 1024 * 1024).expect("append");
    }
    let text = read(&dir.join(SECRET_AUDIT_FILE_NAME));
    assert!(!text.contains(MARKER), "value leaked into the audit file");
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines.len(), outcomes.len());
    for (line, o) in lines.iter().zip(outcomes) {
        let v: serde_json::Value = serde_json::from_str(line).expect("json line");
        assert_eq!(v["event"], "secret_reveal");
        assert_eq!(v["outcome"], o.as_str());
        assert_eq!(v["key"], "password");
    }
    assert!(text.ends_with('\n'));
}

#[test]
fn rotates_to_dot_one_past_the_cap_and_keeps_one_generation() {
    let t = TempDir::new("rotate");
    let dir = t.audit();
    let line = record_line(0, RevealOutcome::Revealed);
    let per = u64::try_from(line.len() + 1).unwrap_or(u64::MAX);
    let cap = per * 2; // two lines fit, the third rotates
    for i in 0..3 {
        append_line_rotating(
            &dir,
            SECRET_AUDIT_FILE_NAME,
            &record_line(i, RevealOutcome::Revealed),
            cap,
        )
        .expect("append");
    }
    let main = dir.join(SECRET_AUDIT_FILE_NAME);
    let old = dir.join(format!("{SECRET_AUDIT_FILE_NAME}.1"));
    assert_eq!(read(&old).lines().count(), 2);
    assert_eq!(read(&main).lines().count(), 1);
    for i in 3..5 {
        append_line_rotating(
            &dir,
            SECRET_AUDIT_FILE_NAME,
            &record_line(i, RevealOutcome::Revealed),
            cap,
        )
        .expect("append");
    }
    // Second rotation replaced `.1`; no `.2` is ever created.
    assert_eq!(read(&old).lines().count(), 2);
    assert_eq!(read(&main).lines().count(), 1);
    assert!(!dir.join(format!("{SECRET_AUDIT_FILE_NAME}.2")).exists());
    let total = read(&old) + &read(&main);
    assert!(!total.contains(MARKER));
}

#[test]
fn an_oversized_single_line_is_still_written_to_an_empty_file() {
    let t = TempDir::new("big");
    let dir = t.audit();
    append_line_rotating(
        &dir,
        SECRET_AUDIT_FILE_NAME,
        &record_line(0, RevealOutcome::Revealed),
        1,
    )
    .expect("append");
    assert_eq!(read(&dir.join(SECRET_AUDIT_FILE_NAME)).lines().count(), 1);
    assert!(!dir.join(format!("{SECRET_AUDIT_FILE_NAME}.1")).exists());
}

#[test]
fn multi_line_records_are_refused() {
    let t = TempDir::new("multi");
    let dir = t.audit();
    for bad in ["a\nb", "a\rb"] {
        assert!(matches!(
            append_line_rotating(&dir, SECRET_AUDIT_FILE_NAME, bad, 1024),
            Err(ConfigError::Unsupported { .. })
        ));
    }
    assert!(!dir.join(SECRET_AUDIT_FILE_NAME).exists());
}

#[test]
fn a_directory_at_the_file_path_is_refused() {
    let t = TempDir::new("isdir");
    let dir = t.audit();
    fs::create_dir_all(dir.join(SECRET_AUDIT_FILE_NAME)).expect("test-only: mkdir");
    assert!(open_owner_only_append(&dir.join(SECRET_AUDIT_FILE_NAME)).is_err());
    assert!(append_line_rotating(&dir, SECRET_AUDIT_FILE_NAME, "x", 1024).is_err());
}

#[test]
fn a_file_at_the_dir_path_is_refused() {
    let t = TempDir::new("isfile");
    fs::create_dir_all(&t.0).expect("test-only: mkdir");
    fs::write(t.audit(), "x").expect("test-only: write");
    assert!(matches!(
        ensure_owner_only_dir(&t.audit()),
        Err(ConfigError::NotWritable { .. })
    ));
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn mode(p: &Path) -> u32 {
        fs::symlink_metadata(p)
            .expect("test-only: stat")
            .permissions()
            .mode()
            & 0o777
    }

    fn chmod(p: &Path, m: u32) {
        fs::set_permissions(p, fs::Permissions::from_mode(m)).expect("test-only: chmod");
    }

    #[test]
    fn dir_and_file_are_owner_only_including_after_rotation() {
        let t = TempDir::new("mode");
        let dir = t.audit();
        let line = record_line(0, RevealOutcome::Revealed);
        let cap = u64::try_from(line.len() + 1).unwrap_or(u64::MAX);
        for i in 0..2 {
            append_line_rotating(
                &dir,
                SECRET_AUDIT_FILE_NAME,
                &record_line(i, RevealOutcome::Revealed),
                cap,
            )
            .expect("append");
        }
        assert_eq!(mode(&dir), 0o700);
        assert_eq!(mode(&dir.join(SECRET_AUDIT_FILE_NAME)), 0o600);
        assert_eq!(mode(&dir.join(format!("{SECRET_AUDIT_FILE_NAME}.1"))), 0o600);
    }

    #[test]
    fn other_writable_file_or_dir_is_refused() {
        let t = TempDir::new("ow");
        let dir = t.audit();
        append_line_rotating(&dir, SECRET_AUDIT_FILE_NAME, "x", 1024).expect("append");
        let file = dir.join(SECRET_AUDIT_FILE_NAME);
        chmod(&file, 0o602);
        assert!(matches!(
            append_line_rotating(&dir, SECRET_AUDIT_FILE_NAME, "y", 1024),
            Err(ConfigError::NotWritable { .. })
        ));
        chmod(&file, 0o600);
        chmod(&dir, 0o707);
        assert!(matches!(
            ensure_owner_only_dir(&dir),
            Err(ConfigError::NotWritable { .. })
        ));
        chmod(&dir, 0o700);
        assert_eq!(read(&file), "x\n");
    }

    #[test]
    fn symlinked_file_or_dir_is_refused_and_target_untouched() {
        let t = TempDir::new("link");
        fs::create_dir_all(&t.0).expect("test-only: mkdir");
        let elsewhere = t.0.join("elsewhere");
        fs::create_dir_all(&elsewhere).expect("test-only: mkdir");
        chmod(&elsewhere, 0o700);
        // Linked directory.
        std::os::unix::fs::symlink(&elsewhere, t.audit()).expect("test-only: symlink");
        assert!(matches!(
            ensure_owner_only_dir(&t.audit()),
            Err(ConfigError::NotWritable { .. })
        ));
        assert!(append_line_rotating(&t.audit(), SECRET_AUDIT_FILE_NAME, "x", 1024).is_err());
        assert!(!elsewhere.join(SECRET_AUDIT_FILE_NAME).exists());
        // Linked file inside a real directory.
        let real = t.0.join("real");
        ensure_owner_only_dir(&real).expect("dir");
        let target = elsewhere.join("target");
        fs::write(&target, "").expect("test-only: write");
        chmod(&target, 0o600);
        std::os::unix::fs::symlink(&target, real.join(SECRET_AUDIT_FILE_NAME)).expect("test-only: symlink");
        assert!(matches!(
            append_line_rotating(&real, SECRET_AUDIT_FILE_NAME, "x", 1024),
            Err(ConfigError::NotWritable { .. })
        ));
        assert_eq!(read(&target), "");
    }
}

/// L-8: the file name is one plain component; anything that could escape
/// `dir` (or put `.1` elsewhere) is refused before any file system access.
#[test]
fn file_names_that_are_not_one_plain_component_are_refused() {
    let t = TempDir::new("fname");
    let dir = t.audit();
    let absolute = std::env::temp_dir().join(format!("k8x-cs24-abs-{}", std::process::id()));
    let absolute = absolute.to_string_lossy().into_owned();
    for bad in ["../x", "a/b", r"a\b", "x/", ".", "..", "", absolute.as_str()] {
        if bad == r"a\b" && !cfg!(windows) {
            continue; // a plain (odd) file name on Unix
        }
        assert!(
            matches!(
                append_line_rotating(&dir, bad, "x", 1024),
                Err(ConfigError::Unsupported { .. })
            ),
            "{bad:?} accepted"
        );
    }
    assert!(!t.0.exists(), "nothing created for a refused name");
    assert!(!Path::new(&absolute).exists());
    // the plain name still works
    append_line_rotating(&dir, SECRET_AUDIT_FILE_NAME, "x", 1024).expect("test-only: append");
    assert_eq!(read(&dir.join(SECRET_AUDIT_FILE_NAME)), "x\n");
}
