//! CS-H3 H3-A acceptance tests — Zone A `layout.json` byte store follow-ups
//! (`openspec/changes/cs-h3-findings/design.md` H3-17 / H3-18,
//! `design-review.md` C4). Written by Opus; READ-ONLY for implementers.
//!
//! H3-17 (stale temp sweep, C4): a save removes leftover
//! `layout.json.tmp-<digits>-<digits>` regular files older than the stale bound,
//! and nothing else: never `layout.json`, never a link / junction (or its
//! target), never a directory, never a young or future-dated temp, never a
//! near-miss name; the sweep runs on the write path only and never fails the
//! save.
//!
//! H3-18 (coverage gaps of the frozen CS-31a suite): lexical directory checks
//! (relative / UNC / credential component), Windows file-level link, the
//! handle re-check, temp cleanup on a failed replace, `Io` never echoing the
//! directory, and a structural temp-name lint.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime};

use k8x_config::ConfigError;
use k8x_config::layout_store::{LAYOUT_FILE_NAME, read_layout_bytes, write_layout_bytes};

static NEXT: AtomicU32 = AtomicU32::new(0);

/// Comfortably past any reasonable stale bound (design: "e.g. 1 h").
const OLD: Duration = Duration::from_secs(3 * 24 * 3600);

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-csh3a-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        TempDir(p)
    }
    fn create_store_dir(&self) -> PathBuf {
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

/// Writes `bytes` to `p` and sets its modification time.
fn write_aged(p: &Path, bytes: &[u8], mtime: SystemTime) {
    fs::write(p, bytes).expect("test-only: write");
    let f = OpenOptions::new().write(true).open(p).expect("test-only: open");
    f.set_modified(mtime).expect("test-only: set mtime");
}

fn long_ago() -> SystemTime {
    SystemTime::now() - OLD
}

fn source() -> String {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("layout_store.rs");
    fs::read_to_string(p).expect("test-only: read layout_store.rs")
}

/// Code only: `//` comments stripped so doc text never satisfies a lint.
fn code_of(src: &str) -> String {
    src.lines()
        .map(|l| match l.find("//") {
            Some(i) => &l[..i],
            None => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The body of `pub fn read_layout_bytes` (up to the write fn).
fn read_body(code: &str) -> &str {
    let start = code.find("pub fn read_layout_bytes").expect("read fn present");
    let end = code[start..]
        .find("pub fn write_layout_bytes")
        .map_or(code.len(), |i| start + i);
    &code[start..end]
}

fn assert_no_path_echo(e: &ConfigError, dir: &Path) {
    let msg = e.to_string();
    let shown = dir.display().to_string();
    assert!(!msg.contains(&shown), "error echoes the store path: {msg}");
    let parent = dir.parent().map(|p| p.display().to_string()).unwrap_or_default();
    assert!(
        parent.is_empty() || !msg.contains(&parent),
        "error echoes a parent path: {msg}"
    );
}

fn temp_name(a: u64, b: u64) -> String {
    format!("{LAYOUT_FILE_NAME}.tmp-{a}-{b}")
}

// ---- H3-17: stale temp sweep ---------------------------------------------------

#[test]
fn h3a_save_removes_a_stale_structural_temp() {
    let t = TempDir::new("stale");
    let d = t.create_store_dir();
    write_aged(
        &d.join(temp_name(4242, 1_700_000_000_000_000_000)),
        b"{}",
        long_ago(),
    );
    write_layout_bytes(&d, b"{\"v\":2}").expect("save");
    assert_eq!(
        names_in(&d),
        vec![LAYOUT_FILE_NAME.to_owned()],
        "a stale leftover temp is swept by the next save"
    );
    assert_eq!(fs::read(d.join(LAYOUT_FILE_NAME)).expect("read"), b"{\"v\":2}");
}

#[test]
fn h3a_young_and_future_dated_temps_survive() {
    let t = TempDir::new("young");
    let d = t.create_store_dir();
    let young = temp_name(1, 2);
    let future = temp_name(3, 4);
    write_aged(&d.join(&young), b"y", SystemTime::now());
    write_aged(&d.join(&future), b"f", SystemTime::now() + OLD);
    // Control: a stale one in the same pass is removed (proves the sweep ran).
    write_aged(&d.join(temp_name(5, 6)), b"s", long_ago());
    write_layout_bytes(&d, b"{}").expect("save");
    let mut want = vec![LAYOUT_FILE_NAME.to_owned(), young, future];
    want.sort();
    assert_eq!(names_in(&d), want, "only the stale temp is removed");
}

#[test]
fn h3a_near_miss_names_survive() {
    let t = TempDir::new("nearmiss");
    let d = t.create_store_dir();
    let near = [
        "layout.json.tmp-",
        "layout.json.tmp-1",
        "layout.json.tmp-1-",
        "layout.json.tmp--1-2",
        "layout.json.tmp-1-2-3",
        "layout.json.tmp-a-2",
        "layout.json.tmp-1-2.bak",
        "layout.json.tmp-+1-2",
        "layout.json.tmp-1-2x",
        "layout.json.TMP-1-2",
        "xlayout.json.tmp-1-2",
        "settings.json.tmp-1-2",
        "layout.json.bak",
    ];
    for n in near {
        write_aged(&d.join(n), b"keep", long_ago());
    }
    // Control: the structural one in the same pass is removed.
    write_aged(&d.join(temp_name(7, 8)), b"s", long_ago());
    write_layout_bytes(&d, b"{}").expect("save");
    let mut want: Vec<String> = near.iter().map(|s| (*s).to_owned()).collect();
    want.push(LAYOUT_FILE_NAME.to_owned());
    want.sort();
    assert_eq!(names_in(&d), want, "only the structural name is swept");
}

#[test]
fn h3a_old_layout_file_itself_is_never_swept() {
    let t = TempDir::new("keeplayout");
    let d = t.create_store_dir();
    write_aged(&d.join(LAYOUT_FILE_NAME), b"old", long_ago());
    write_aged(&d.join(temp_name(9, 10)), b"s", long_ago());
    // An over-cap save is refused before touching disk: no sweep either.
    let big = vec![b' '; k8x_core::layout::MAX_LAYOUT_FILE_BYTES + 1];
    assert!(write_layout_bytes(&d, &big).is_err());
    assert_eq!(fs::read(d.join(LAYOUT_FILE_NAME)).expect("read"), b"old");
    assert_eq!(names_in(&d).len(), 2, "no sweep before the cap check");
    write_layout_bytes(&d, b"new").expect("save");
    assert_eq!(names_in(&d), vec![LAYOUT_FILE_NAME.to_owned()]);
    assert_eq!(fs::read(d.join(LAYOUT_FILE_NAME)).expect("read"), b"new");
}

#[test]
fn h3a_read_path_never_sweeps() {
    let t = TempDir::new("readonly");
    let d = t.create_store_dir();
    let stale = temp_name(11, 12);
    write_aged(&d.join(&stale), b"s", long_ago());
    write_aged(&d.join(LAYOUT_FILE_NAME), b"{}", long_ago());
    assert_eq!(read_layout_bytes(&d).expect("read"), Some(b"{}".to_vec()));
    let mut want = vec![LAYOUT_FILE_NAME.to_owned(), stale];
    want.sort();
    assert_eq!(names_in(&d), want, "a read deletes nothing");
}

#[test]
fn h3a_directory_named_like_a_temp_survives_and_save_succeeds() {
    let t = TempDir::new("tmpdir");
    let d = t.create_store_dir();
    let dir_name = temp_name(13, 14);
    fs::create_dir(d.join(&dir_name)).expect("test-only: mkdir");
    fs::write(d.join(&dir_name).join("inner"), b"keep").expect("test-only: write");
    write_layout_bytes(&d, b"{}").expect("save is never failed by the sweep");
    assert_eq!(
        fs::read(d.join(&dir_name).join("inner")).expect("inner survives"),
        b"keep"
    );
    let mut want = vec![LAYOUT_FILE_NAME.to_owned(), dir_name];
    want.sort();
    assert_eq!(names_in(&d), want);
}

#[cfg(windows)]
#[test]
fn h3a_windows_junction_named_like_a_temp_survives_with_its_target() {
    let t = TempDir::new("tmpjunction");
    let d = t.create_store_dir();
    let real = t.0.join("real");
    fs::create_dir_all(&real).expect("test-only: mkdir");
    fs::write(real.join("victim"), b"keep").expect("test-only: write");
    let link = d.join(temp_name(15, 16));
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
    write_layout_bytes(&d, b"{}").expect("save");
    assert!(fs::symlink_metadata(&link).is_ok(), "junction is not removed");
    assert_eq!(fs::read(real.join("victim")).expect("target"), b"keep");
    assert_eq!(names_in(&real), vec!["victim".to_owned()]);
}

#[cfg(unix)]
#[test]
fn h3a_unix_symlink_named_like_a_temp_survives_with_its_target() {
    let t = TempDir::new("tmpsymlink");
    let d = t.create_store_dir();
    let victim = t.0.join("victim");
    write_aged(&victim, b"keep", long_ago());
    let link = d.join(temp_name(17, 18));
    std::os::unix::fs::symlink(&victim, &link).expect("test-only: symlink");
    write_layout_bytes(&d, b"{}").expect("save");
    assert!(fs::symlink_metadata(&link).is_ok(), "link is not removed");
    assert_eq!(fs::read(&victim).expect("target"), b"keep");
}

#[cfg(windows)]
#[test]
fn h3a_windows_locked_stale_temp_does_not_fail_the_save() {
    use std::os::windows::fs::OpenOptionsExt;
    let t = TempDir::new("locked");
    let d = t.create_store_dir();
    let stale = temp_name(19, 20);
    write_aged(&d.join(&stale), b"s", long_ago());
    // Exclusive handle (no FILE_SHARE_DELETE): removing the temp must fail.
    let hold: std::fs::File = OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(d.join(&stale))
        .expect("test-only: exclusive open");
    write_layout_bytes(&d, b"{\"locked\":1}").expect("a failing sweep never fails the save");
    assert_eq!(
        fs::read(d.join(LAYOUT_FILE_NAME)).expect("read"),
        b"{\"locked\":1}"
    );
    drop(hold);
    let mut want = vec![LAYOUT_FILE_NAME.to_owned(), stale];
    want.sort();
    assert_eq!(names_in(&d), want);
}

#[test]
fn h3a_sweep_is_bounded_deletes_files_only_and_lives_on_the_write_path() {
    let code = code_of(&source());
    assert!(
        !code.contains("remove_dir"),
        "the sweep removes files only (never remove_dir / remove_dir_all)"
    );
    assert_eq!(code.matches("read_dir(").count(), 1, "exactly one directory scan");
    assert!(
        code.contains(".take("),
        "the directory scan is bounded (`.take(..)` on the entries)"
    );
    let read = read_body(&code);
    assert!(
        !read.contains("read_dir") && !read.contains("sweep") && !read.contains("remove_file"),
        "the read path never scans or deletes"
    );
    let write_body = &code[code.find("pub fn write_layout_bytes").expect("write fn")..];
    let sweep_at = write_body.find("sweep").expect("write path calls the sweep");
    let trust_at = write_body.find("trusted_dir").expect("dir trust check");
    assert!(
        trust_at < sweep_at,
        "the sweep runs only after the directory trust check"
    );
}

// ---- H3-18: coverage gaps -----------------------------------------------------

#[test]
fn h3a_relative_dir_is_refused_before_any_fs_access() {
    let rel = Path::new("k8x-csh3a-relative-never-created");
    let e = read_layout_bytes(rel).expect_err("relative dir refused");
    assert!(matches!(e, ConfigError::NotWritable { .. }), "{e}");
    let e = write_layout_bytes(rel, b"{}").expect_err("relative dir refused");
    assert!(matches!(e, ConfigError::NotWritable { .. }), "{e}");
    assert!(!rel.exists(), "nothing created for a relative path");
}

#[test]
fn h3a_credential_component_is_refused_and_nothing_created() {
    let t = TempDir::new("cred");
    let mut names = vec![".kube", ".ssh", ".aws", ".gnupg", ".KUBE"];
    if cfg!(windows) {
        names.extend([".kube.", ".ssh ", ".Aws. "]);
    }
    for c in names {
        let d = t.0.join(c).join("k8x");
        let e = write_layout_bytes(&d, b"{}").expect_err("credential dir refused");
        assert!(matches!(e, ConfigError::NotWritable { .. }), "{c}: {e}");
        assert_no_path_echo(&e, &d);
        let e = read_layout_bytes(&d).expect_err("credential dir refused");
        assert!(matches!(e, ConfigError::NotWritable { .. }), "{c}: {e}");
    }
    assert!(!t.0.exists(), "nothing is created under a credential component");
}

#[cfg(windows)]
#[test]
fn h3a_windows_unc_and_device_paths_are_refused() {
    for p in [
        r"\\k8x-no-such-host\share\cfg",
        r"\\?\UNC\k8x-no-such-host\share\cfg",
        r"\\.\C:\k8x-csh3a-device",
    ] {
        let d = Path::new(p);
        let e = write_layout_bytes(d, b"{}").expect_err("non-local path refused");
        assert!(matches!(e, ConfigError::NotWritable { .. }), "{p}: {e}");
        assert!(!e.to_string().contains("k8x-no-such-host"), "no path echo: {e}");
        let e = read_layout_bytes(d).expect_err("non-local path refused");
        assert!(matches!(e, ConfigError::NotWritable { .. }), "{p}: {e}");
    }
}

#[cfg(windows)]
#[test]
fn h3a_windows_file_symlink_layout_is_untrusted_when_creatable() {
    let t = TempDir::new("filelink");
    let d = t.create_store_dir();
    let victim = t.0.join("victim.json");
    fs::write(&victim, b"{\"victim\":1}").expect("test-only: write");
    let link = d.join(LAYOUT_FILE_NAME);
    if std::os::windows::fs::symlink_file(&victim, &link).is_err() {
        // Needs Developer Mode or SeCreateSymbolicLinkPrivilege; the junction
        // and reparse-attribute paths are covered by the frozen suite.
        return;
    }
    let e = read_layout_bytes(&d).expect_err("file symlink is untrusted");
    assert_no_path_echo(&e, &d);
    let e = write_layout_bytes(&d, b"{}").expect_err("never written through a link");
    assert_no_path_echo(&e, &d);
    assert_eq!(fs::read(&victim).expect("victim"), b"{\"victim\":1}");
}

#[test]
fn h3a_read_rechecks_the_opened_handle() {
    let code = code_of(&source());
    let body = read_body(&code);
    let open_at = body.find("open_read(").expect("opens via open_read");
    let recheck_at = body.find(".metadata()").expect("re-checks the handle");
    assert!(open_at < recheck_at, "handle metadata is checked after open");
    assert!(
        body[recheck_at..].contains("trusted_file") && body[recheck_at..].contains("same_file"),
        "handle re-check uses trusted_file + same_file"
    );
}

#[cfg(windows)]
#[test]
fn h3a_failed_replace_removes_the_temp_and_never_echoes_the_dir() {
    use std::os::windows::fs::OpenOptionsExt;
    let t = TempDir::new("failreplace");
    let d = t.create_store_dir();
    fs::write(d.join(LAYOUT_FILE_NAME), b"{\"keep\":1}").expect("test-only: write");
    // No FILE_SHARE_DELETE: the rename over layout.json must fail.
    let hold: std::fs::File = OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(d.join(LAYOUT_FILE_NAME))
        .expect("test-only: exclusive open");
    let e = write_layout_bytes(&d, b"{\"new\":1}").expect_err("replace fails while locked");
    drop(hold);
    match &e {
        ConfigError::Io { path, .. } => assert_eq!(path, LAYOUT_FILE_NAME, "bare file name only"),
        other => panic!("expected Io, got {other}"),
    }
    assert_no_path_echo(&e, &d);
    assert_eq!(
        names_in(&d),
        vec![LAYOUT_FILE_NAME.to_owned()],
        "the temp never survives an error"
    );
    assert_eq!(fs::read(d.join(LAYOUT_FILE_NAME)).expect("read"), b"{\"keep\":1}");
}

#[test]
fn h3a_temp_name_shape_is_structural() {
    let code = code_of(&source());
    assert_eq!(
        code.matches("\"{LAYOUT_FILE_NAME}.tmp-{}-{}\"").count(),
        1,
        "temp name is exactly `layout.json.tmp-<pid>-<nanos>` (the sweep's shape)"
    );
    for loose in [
        "starts_with(\"layout.json.tmp",
        "contains(\".tmp",
        "contains(\"tmp",
    ] {
        assert!(
            !code.contains(loose),
            "the sweep matches the structure, not a substring / prefix: {loose}"
        );
    }
}

// ---- H3-A Fable review (security-review-h3-a.md) LOW-1..3, NIT-2/3 -------------

/// The body of the private sweep fn (up to the name predicate).
fn sweep_body(code: &str) -> &str {
    let start = code.find("fn sweep_stale_temps").expect("sweep fn present");
    let end = code[start..]
        .find("fn is_temp_name")
        .map_or(code.len(), |i| start + i);
    &code[start..end]
}

#[test]
fn h3a_review_low1_sweep_inspects_a_bounded_number_of_entries() {
    let t = TempDir::new("bound");
    let d = t.create_store_dir();
    for i in 0..300u64 {
        write_aged(&d.join(temp_name(i, 7)), b"s", long_ago());
    }
    write_layout_bytes(&d, b"{}").expect("save");
    let left = names_in(&d).into_iter().filter(|n| n != LAYOUT_FILE_NAME).count();
    assert!(
        (44..300).contains(&left),
        "one save inspects at most 256 entries (left {left} of 300 stale temps)"
    );
    let code = code_of(&source());
    assert!(
        sweep_body(&code).contains(".take(MAX_SWEEP_ENTRIES)"),
        "the sweep scan itself is bounded"
    );
}

#[test]
fn h3a_review_low2_sweep_never_follows_links() {
    let code = code_of(&source());
    let body = sweep_body(&code);
    assert!(body.contains("symlink_metadata("), "lstat-style metadata");
    assert!(
        body.contains("trusted_file("),
        "links / dirs / untrusted files skipped"
    );
    assert!(!body.contains("fs::metadata("), "never a following metadata call");
}

#[test]
fn h3a_review_low3_stale_bound_is_about_an_hour() {
    let t = TempDir::new("bound-age");
    let d = t.create_store_dir();
    let half_hour = temp_name(11, 12);
    write_aged(
        &d.join(&half_hour),
        b"h",
        SystemTime::now() - Duration::from_secs(30 * 60),
    );
    write_aged(
        &d.join(temp_name(13, 14)),
        b"o",
        SystemTime::now() - Duration::from_secs(2 * 3600),
    );
    write_layout_bytes(&d, b"{}").expect("save");
    let mut want = vec![LAYOUT_FILE_NAME.to_owned(), half_hour];
    want.sort();
    assert_eq!(names_in(&d), want, "30 min old survives, 2 h old is swept");
}

#[test]
fn h3a_review_nit2_more_near_miss_names_survive() {
    let t = TempDir::new("near2");
    let d = t.create_store_dir();
    let long_run = "9".repeat(41);
    let names = vec![
        format!("{LAYOUT_FILE_NAME}.tmp-\u{0661}\u{0662}-3"),
        format!("{LAYOUT_FILE_NAME}.tmp-{long_run}-1"),
        format!("{LAYOUT_FILE_NAME}.tmp-1-{long_run}"),
        "LAYOUT.JSON.tmp-1-2".to_owned(),
    ];
    for n in &names {
        write_aged(&d.join(n), b"n", long_ago());
    }
    write_layout_bytes(&d, b"{}").expect("save");
    let got = names_in(&d);
    for n in &names {
        assert!(got.contains(n), "near-miss {n:?} must survive");
    }
}

#[test]
fn h3a_review_nit3_untrusted_layout_file_refuses_before_sweeping() {
    let t = TempDir::new("order");
    let d = t.create_store_dir();
    fs::create_dir(d.join(LAYOUT_FILE_NAME)).expect("test-only: mkdir");
    let stale = temp_name(21, 22);
    write_aged(&d.join(&stale), b"s", long_ago());
    write_layout_bytes(&d, b"{}").expect_err("a directory at layout.json is refused");
    assert!(names_in(&d).contains(&stale), "a refused save never sweeps");
}
