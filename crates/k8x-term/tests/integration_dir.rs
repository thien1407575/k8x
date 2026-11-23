//! CS-30 slice 30-2 acceptance (RED) — private script directory (design D8 /
//! Q3, G1 L2): owner-only at creation, `create_new`, removed on session end,
//! dead-instance sweep that never follows symlinks. Planner-owned — READ-ONLY.
//!
//! Symlink and mode tests are `cfg(unix)` (Windows: inherited per-user ACL,
//! same as the #29 overlay store; no portable way to create a link in a test).

use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_term::integration::dir::{
    INSTANCE_LOCK_FILE, SCRIPT_INSTANCE_DIR_PREFIX, ScriptStore, sweep_dead_script_instances,
};

static COUNTER: AtomicU32 = AtomicU32::new(0);

struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        Scratch(std::env::temp_dir().join(format!("k8x-sdir-{}-{nanos}-{n}", std::process::id())))
    }
    fn base(&self) -> PathBuf {
        self.0.join("base")
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn open(s: &Scratch) -> ScriptStore {
    ScriptStore::open(&s.base()).expect("store opens")
}

/// A dead instance: old creation time in its name, lock file present, nobody
/// holds the lock; contains one session dir with one file.
fn make_dead(base: &Path, name: &str) -> PathBuf {
    let dir = base.join(name);
    std::fs::create_dir_all(dir.join("t-9")).expect("mkdir");
    File::create(dir.join(INSTANCE_LOCK_FILE)).expect("lock file");
    std::fs::write(dir.join("t-9").join("a.sh"), "x").expect("file");
    dir
}

#[test]
fn instance_dir_is_named_with_the_prefix_and_holds_a_lock_file() {
    let s = Scratch::new();
    let store = open(&s);
    let inst = store.instance_dir();
    assert_eq!(inst.parent(), Some(s.base().as_path()));
    let name = inst
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    assert!(name.starts_with(SCRIPT_INSTANCE_DIR_PREFIX), "{name}");
    assert!(inst.join(INSTANCE_LOCK_FILE).exists());
}

#[test]
fn session_dirs_and_files_use_create_new() {
    let s = Scratch::new();
    let store = open(&s);
    let dir = store.create_dir("t-1").expect("first create");
    assert!(dir.path().starts_with(store.instance_dir()));
    assert!(
        store.create_dir("t-1").is_err(),
        "second create_dir of the same id must fail"
    );
    let p = dir.write_file("script.sh", "echo 1").expect("first write");
    assert_eq!(std::fs::read_to_string(&p).expect("read"), "echo 1");
    assert!(
        dir.write_file("script.sh", "echo 2").is_err(),
        "create_new: no overwrite"
    );
    assert_eq!(std::fs::read_to_string(&p).expect("read"), "echo 1");
}

#[test]
fn malformed_session_ids_and_file_names_are_rejected() {
    let s = Scratch::new();
    let store = open(&s);
    for id in [
        "",
        "t-",
        "T-1",
        "t_1",
        "../x",
        "t-1/..",
        "t-1/x",
        "t-1\\x",
        "t-1\n",
        "-1",
        "t-99999999999999999999999",
    ] {
        assert!(store.create_dir(id).is_err(), "accepted id {id:?}");
    }
    let dir = store.create_dir("t-2").expect("dir");
    for name in ["", ".", "..", "../evil", "a/b", "a\\b", "/abs", "C:evil", "x\0y"] {
        assert!(dir.write_file(name, "x").is_err(), "accepted file name {name:?}");
    }
    assert!(dir.write_file(".zshrc", "x").is_ok());
    assert!(dir.write_file("integration.ps1", "x").is_ok());
    // nothing escaped the session dir
    let outside: Vec<_> = std::fs::read_dir(store.instance_dir())
        .expect("list")
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert!(
        outside.iter().all(|n| n == INSTANCE_LOCK_FILE || n == "t-2"),
        "{outside:?}"
    );
}

#[test]
fn remove_deletes_the_session_dir_and_is_idempotent() {
    let s = Scratch::new();
    let store = open(&s);
    let dir = store.create_dir("t-3").expect("dir");
    dir.write_file("a", "1").expect("file");
    let path = dir.path().to_path_buf();
    dir.remove().expect("remove");
    assert!(!path.exists());
    assert!(
        store.instance_dir().exists(),
        "the instance survives a session end"
    );

    let dir = store.create_dir("t-4").expect("dir");
    std::fs::remove_dir_all(dir.path()).expect("external removal");
    dir.remove().expect("a missing dir is Ok");
}

#[test]
fn sweep_removes_dead_instances_and_keeps_live_ones() {
    let s = Scratch::new();
    let live = open(&s);
    live.create_dir("t-1").expect("live session");
    let base = s.base();

    let dead = make_dead(&base, &format!("{SCRIPT_INSTANCE_DIR_PREFIX}1-1"));
    // another process' live instance: lock held, old name
    let held = make_dead(&base, &format!("{SCRIPT_INSTANCE_DIR_PREFIX}2-1"));
    let lock = File::options()
        .read(true)
        .write(true)
        .open(held.join(INSTANCE_LOCK_FILE))
        .expect("open lock");
    lock.try_lock().expect("take the lock");

    let report = sweep_dead_script_instances(&base).expect("sweep");
    assert_eq!(report.removed_dirs, 1, "{report:?}");
    assert!(report.skipped_live >= 2, "{report:?}");
    assert!(!dead.exists(), "dead instance removed");
    assert!(held.exists(), "live (locked) instance kept");
    assert!(live.instance_dir().join("t-1").exists(), "own instance kept");
    drop(lock);
}

#[test]
fn sweep_never_touches_unrelated_or_unparsable_entries() {
    let s = Scratch::new();
    let _live = open(&s);
    let base = s.base();
    std::fs::create_dir_all(base.join("keep-me")).expect("mkdir");
    std::fs::write(base.join("keep-me").join("f"), "x").expect("file");
    std::fs::write(base.join("loose-file"), "x").expect("file");
    let weird = base.join(format!("{SCRIPT_INSTANCE_DIR_PREFIX}notanumber"));
    std::fs::create_dir_all(&weird).expect("mkdir");
    sweep_dead_script_instances(&base).expect("sweep");
    assert!(base.join("keep-me").join("f").exists());
    assert!(base.join("loose-file").exists());
    assert!(weird.exists(), "an unparsable instance name is never touched");
}

#[test]
fn sweep_of_a_missing_base_is_ok_and_empty() {
    let s = Scratch::new();
    let report = sweep_dead_script_instances(&s.0.join("nope")).expect("ok");
    assert_eq!((report.removed_dirs, report.skipped_live), (0, 0));
}

#[cfg(unix)]
mod unix_only {
    use super::*;
    use std::os::unix::fs::{PermissionsExt, symlink};

    fn mode(p: &Path) -> u32 {
        std::fs::symlink_metadata(p)
            .expect("metadata")
            .permissions()
            .mode()
            & 0o777
    }

    #[test]
    fn dirs_and_files_are_owner_only_from_creation() {
        let s = Scratch::new();
        let store = open(&s);
        assert_eq!(mode(store.instance_dir()) & 0o077, 0, "instance dir");
        let dir = store.create_dir("t-1").expect("dir");
        assert_eq!(mode(dir.path()), 0o700, "session dir");
        let f = dir.write_file("a.sh", "x").expect("file");
        assert_eq!(mode(&f), 0o600, "script file");
    }

    #[test]
    fn many_files_never_exceed_owner_only() {
        // Modes are applied at creation (mode on open/mkdir), not by a later
        // chmod; the no-race property itself is reviewed at G2.
        let s = Scratch::new();
        let store = open(&s);
        let dir = store.create_dir("t-5").expect("dir");
        for i in 0..20 {
            let f = dir.write_file(&format!("f{i}"), "x").expect("file");
            assert_eq!(mode(&f) & 0o077, 0);
        }
    }

    #[test]
    fn sweep_never_follows_symlinks_inside_a_dead_instance() {
        let s = Scratch::new();
        let _live = open(&s);
        let base = s.base();
        let outside = s.0.join("outside");
        std::fs::create_dir_all(&outside).expect("mkdir");
        std::fs::write(outside.join("sentinel"), "precious").expect("file");
        let outside_file = s.0.join("outside-file");
        std::fs::write(&outside_file, "precious").expect("file");

        let dead = make_dead(&base, &format!("{SCRIPT_INSTANCE_DIR_PREFIX}7-1"));
        symlink(&outside, dead.join("t-9").join("dirlink")).expect("symlink dir");
        symlink(&outside, dead.join("toplink")).expect("symlink dir");
        symlink(&outside_file, dead.join("filelink")).expect("symlink file");

        let report = sweep_dead_script_instances(&base).expect("sweep");
        assert_eq!(report.removed_dirs, 1);
        assert!(!dead.exists(), "dead instance (links included) removed");
        assert_eq!(
            std::fs::read_to_string(outside.join("sentinel")).expect("sentinel"),
            "precious"
        );
        assert_eq!(std::fs::read_to_string(&outside_file).expect("file"), "precious");
    }

    #[test]
    fn sweep_does_not_follow_a_symlinked_instance_dir() {
        let s = Scratch::new();
        let _live = open(&s);
        let base = s.base();
        let outside = s.0.join("outside2");
        std::fs::create_dir_all(&outside).expect("mkdir");
        File::create(outside.join(INSTANCE_LOCK_FILE)).expect("lock-like file");
        std::fs::write(outside.join("keep.txt"), "precious").expect("file");
        symlink(&outside, base.join(format!("{SCRIPT_INSTANCE_DIR_PREFIX}8-1"))).expect("symlink");

        let _ = sweep_dead_script_instances(&base); // Ok or Err — never a deletion through the link
        assert_eq!(
            std::fs::read_to_string(outside.join("keep.txt")).expect("keep"),
            "precious"
        );
        assert!(outside.join(INSTANCE_LOCK_FILE).exists());
    }

    #[test]
    fn a_symlinked_base_is_refused() {
        let s = Scratch::new();
        let real = s.0.join("real");
        std::fs::create_dir_all(real.join(format!("{SCRIPT_INSTANCE_DIR_PREFIX}9-1"))).expect("mkdir");
        symlink(&real, s.base()).expect("symlink");
        assert!(sweep_dead_script_instances(&s.base()).is_err());
        assert!(ScriptStore::open(&s.base()).is_err());
        assert!(
            real.join(format!("{SCRIPT_INSTANCE_DIR_PREFIX}9-1")).exists(),
            "nothing deleted"
        );
    }
}
