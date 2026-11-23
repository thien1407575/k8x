//! CS-31a acceptance tests — Zone A `layout.json` byte store
//! (`openspec/changes/cs-31-layout/design.md` §3, `tasks.md` "## cs-31a",
//! `security-design-review.md` conditions 3–4). Written by Opus; READ-ONLY for
//! implementers.
//!
//! Contract pinned here:
//! - the public API is exactly `read_layout_bytes(dir)` / `write_layout_bytes(dir, bytes)`
//!   + `LAYOUT_FILE_NAME`: no key / `&str` parameter, no schema knowledge;
//! - the file name is the constant only; the temp-file name never depends on the content;
//! - reads are byte-transparent and bounded (`MAX_LAYOUT_FILE_BYTES + 1`), so an
//!   oversized file reaches core as `Defaulted(TooLarge)`;
//! - writes are atomic, capped, never leave a temp file, and can replace a
//!   corrupt / oversized file (LOW-1 reset path);
//! - a link / junction / non-directory / other-writable store fails closed and
//!   nothing is written behind it; errors never echo the directory path.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_config::ConfigError;
use k8x_config::layout_store::{LAYOUT_FILE_NAME, read_layout_bytes, write_layout_bytes};
use k8x_core::layout::{LoadFailure, LoadStatus, MAX_LAYOUT_FILE_BYTES, parse_layout_file};

static NEXT: AtomicU32 = AtomicU32::new(0);

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs31a-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        TempDir(p)
    }
    /// The store directory (`<tmp>/cfg`, not created).
    fn store_dir(&self) -> PathBuf {
        self.0.join("cfg")
    }
    /// Creates the store directory owner-only (0700 on Unix, whatever the umask).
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

fn source() -> String {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("layout_store.rs");
    fs::read_to_string(p).expect("test-only: read layout_store.rs")
}

/// Code only: `//` comments stripped so doc text never satisfies or breaks a lint.
fn code_of(src: &str) -> String {
    src.lines()
        .map(|l| match l.find("//") {
            Some(i) => &l[..i],
            None => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The error must not echo the directory (the user's home path).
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

// ---- API shape: no key, no schema (security-design-review condition 4) -------

#[test]
fn za31a_public_api_takes_no_key_parameter() {
    // Compile-time pin: any extra (key) parameter breaks these coercions.
    let _: fn(&Path) -> Result<Option<Vec<u8>>, ConfigError> = read_layout_bytes;
    let _: fn(&Path, &[u8]) -> Result<(), ConfigError> = write_layout_bytes;
    assert_eq!(LAYOUT_FILE_NAME, "layout.json");
}

#[test]
fn za31a_source_has_exactly_two_key_free_public_fns() {
    let code = code_of(&source());
    let pub_fns: Vec<&str> = code
        .lines()
        .filter(|l| l.trim_start().starts_with("pub fn "))
        .collect();
    assert_eq!(
        pub_fns.len(),
        2,
        "exactly read_layout_bytes + write_layout_bytes: {pub_fns:?}"
    );
    for l in &pub_fns {
        assert!(
            !l.contains("&str") && !l.contains("String"),
            "no key/name parameter: {l}"
        );
    }
    assert!(!code.contains("pub struct") && !code.contains("pub enum") && !code.contains("pub(crate) fn"));
}

#[test]
fn za31a_store_has_no_schema_knowledge_and_never_logs() {
    let code = code_of(&source());
    for banned in [
        "serde",
        "parse_layout",
        "LayoutDoc",
        "from_utf8",
        "tracing",
        "println!",
        "eprintln!",
        "dbg!",
        "log::",
    ] {
        assert!(
            !code.contains(banned),
            "layout_store.rs must stay byte-only and silent: `{banned}`"
        );
    }
}

#[test]
fn za31a_temp_file_name_is_independent_of_content() {
    let code = code_of(&source());
    let mut found = 0;
    let mut rest = code.as_str();
    while let Some(i) = rest.find("format!(") {
        let tail = &rest[i..];
        let end = tail.find(");").or_else(|| tail.find(')')).unwrap_or(tail.len());
        let call = &tail[..end];
        assert!(
            !call.contains("bytes") && !call.contains("key") && !call.contains("dir"),
            "a formatted name may use only the constant, pid and time: {call}"
        );
        if call.contains(".tmp-") {
            assert!(
                call.contains("LAYOUT_FILE_NAME"),
                "temp name derives from the constant: {call}"
            );
            found += 1;
        }
        rest = &tail[end..];
    }
    assert_eq!(found, 1, "exactly one temp-name format");
    // The final path is only ever `dir.join(LAYOUT_FILE_NAME)` (no other join target).
    for (i, _) in code.match_indices(".join(") {
        let arg = &code[i + 6..];
        let arg = &arg[..arg.find(')').unwrap_or(arg.len())];
        assert!(
            arg.trim() == "LAYOUT_FILE_NAME" || arg.trim() == "&tmp_name" || arg.trim() == "tmp_name",
            "join argument must be the constant or the content-free temp name: {arg}"
        );
    }
}

#[test]
fn za31a_two_writes_with_different_content_leave_only_the_layout_file() {
    let t = TempDir::new("tmpname");
    let d = t.create_store_dir();
    write_layout_bytes(&d, br#"{"version":1,"layouts":{"prod/../../etc":{}}}"#).expect("write 1");
    write_layout_bytes(&d, b"\x00\xff not even utf-8").expect("write 2");
    assert_eq!(
        names_in(&d),
        vec![LAYOUT_FILE_NAME.to_owned()],
        "no temp / key-derived file survives"
    );
}

// ---- read ---------------------------------------------------------------------

#[test]
fn za31a_missing_dir_or_file_reads_none_and_creates_nothing() {
    let t = TempDir::new("missing");
    let d = t.store_dir();
    assert!(read_layout_bytes(&d).expect("missing dir").is_none());
    assert!(!d.exists(), "a read never creates the directory");
    let d = t.create_store_dir();
    assert!(read_layout_bytes(&d).expect("missing file").is_none());
    assert!(names_in(&d).is_empty(), "a read never creates the file");
}

#[test]
fn za31a_round_trip_is_byte_transparent() {
    let t = TempDir::new("roundtrip");
    let d = t.create_store_dir();
    for bytes in [
        br#"{"version":1,"layouts":{}}"#.to_vec(),
        b"\xef\xbb\xbf{\"bom\":true}".to_vec(), // BOM kept: schema is core's job
        vec![0u8, 0xff, 0xfe, b'\n'],
        Vec::new(),
    ] {
        write_layout_bytes(&d, &bytes).expect("write");
        assert_eq!(read_layout_bytes(&d).expect("read"), Some(bytes));
    }
}

#[test]
fn za31a_oversized_file_reads_bounded_and_core_defaults_too_large() {
    let t = TempDir::new("bigread");
    let d = t.create_store_dir();
    fs::write(d.join(LAYOUT_FILE_NAME), vec![b' '; MAX_LAYOUT_FILE_BYTES * 2]).expect("test-only: write");
    let got = read_layout_bytes(&d)
        .expect("oversized file is not an error")
        .expect("present");
    assert_eq!(
        got.len(),
        MAX_LAYOUT_FILE_BYTES + 1,
        "bounded read: cap + 1 bytes"
    );
    let load = parse_layout_file(&got);
    assert_eq!(load.status, LoadStatus::Defaulted(LoadFailure::TooLarge));
}

#[test]
fn za31a_file_that_is_a_directory_fails_closed() {
    let t = TempDir::new("isdir");
    let d = t.create_store_dir();
    fs::create_dir(d.join(LAYOUT_FILE_NAME)).expect("test-only: mkdir");
    let e = read_layout_bytes(&d).expect_err("not a regular file");
    assert_no_path_echo(&e, &d);
    let e = write_layout_bytes(&d, b"{}").expect_err("never replaces a directory");
    assert_no_path_echo(&e, &d);
    assert!(d.join(LAYOUT_FILE_NAME).is_dir());
    assert_eq!(names_in(&d), vec![LAYOUT_FILE_NAME.to_owned()]);
}

#[test]
fn za31a_store_dir_that_is_a_file_fails_closed() {
    let t = TempDir::new("dirfile");
    fs::create_dir_all(&t.0).expect("test-only: mkdir");
    let d = t.store_dir();
    fs::write(&d, b"not a dir").expect("test-only: write");
    assert!(read_layout_bytes(&d).is_err());
    assert!(write_layout_bytes(&d, b"{}").is_err());
    assert_eq!(fs::read(&d).expect("read"), b"not a dir");
}

// ---- write --------------------------------------------------------------------

#[test]
fn za31a_write_creates_missing_store_dir() {
    let t = TempDir::new("mkdir");
    let d = t.store_dir();
    write_layout_bytes(&d, b"{}").expect("write");
    assert_eq!(fs::read(d.join(LAYOUT_FILE_NAME)).expect("read"), b"{}");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let dm = fs::metadata(&d).expect("md").permissions().mode() & 0o777;
        let fm = fs::metadata(d.join(LAYOUT_FILE_NAME))
            .expect("md")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(dm, 0o700, "owner-only directory");
        assert_eq!(fm, 0o600, "owner-only file");
    }
}

#[test]
fn za31a_write_refuses_over_cap_before_touching_disk() {
    let t = TempDir::new("cap");
    let d = t.store_dir();
    let e = write_layout_bytes(&d, &vec![b' '; MAX_LAYOUT_FILE_BYTES + 1]).expect_err("over cap");
    assert_no_path_echo(&e, &d);
    assert!(!d.exists(), "refused before creating anything");
    write_layout_bytes(&d, &vec![b' '; MAX_LAYOUT_FILE_BYTES]).expect("exactly the cap is fine");
    assert_eq!(
        fs::metadata(d.join(LAYOUT_FILE_NAME)).expect("md").len() as usize,
        MAX_LAYOUT_FILE_BYTES
    );
}

#[test]
fn za31a_write_replaces_corrupt_or_oversized_file_for_reset() {
    // LOW-1: after `Defaulted` the app is read-only until an explicit
    // `layout_reset`, which must be able to replace exactly that file.
    let t = TempDir::new("reset");
    let d = t.create_store_dir();
    let p = d.join(LAYOUT_FILE_NAME);
    fs::write(&p, vec![b'x'; MAX_LAYOUT_FILE_BYTES + 10]).expect("test-only: write");
    write_layout_bytes(&d, b"{\"version\":1}").expect("oversized file is replaceable");
    assert_eq!(fs::read(&p).expect("read"), b"{\"version\":1}");
    fs::write(&p, b"\xff\xfe garbage").expect("test-only: write");
    write_layout_bytes(&d, b"{}").expect("corrupt file is replaceable");
    assert_eq!(fs::read(&p).expect("read"), b"{}");
    assert_eq!(
        names_in(&d),
        vec![LAYOUT_FILE_NAME.to_owned()],
        "no backup, no temp"
    );
}

#[test]
fn za31a_settings_file_beside_the_layout_is_untouched() {
    let t = TempDir::new("beside");
    let d = t.create_store_dir();
    let s = d.join(k8x_config::settings::SETTINGS_FILE_NAME);
    fs::write(&s, b"{ \"settingsVersion\": 1 }").expect("test-only: write");
    write_layout_bytes(&d, b"{}").expect("write");
    assert_eq!(fs::read(&s).expect("read"), b"{ \"settingsVersion\": 1 }");
    assert_eq!(
        names_in(&d),
        vec![LAYOUT_FILE_NAME.to_owned(), "settings.json".to_owned()]
    );
}

// ---- trust: links, junctions, other-writable ------------------------------------

#[cfg(windows)]
#[test]
fn za31a_windows_junction_store_dir_is_untrusted_and_never_written() {
    let t = TempDir::new("junction");
    let real = t.0.join("real");
    fs::create_dir_all(&real).expect("test-only: mkdir");
    fs::write(real.join(LAYOUT_FILE_NAME), b"{\"v\":1}").expect("test-only: write");
    let link = t.store_dir();
    // Junctions need no privilege (unlike symlinks); a failure must fail the test.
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
    let e = read_layout_bytes(&link).expect_err("junction dir is untrusted");
    assert_no_path_echo(&e, &link);
    let e = write_layout_bytes(&link, b"{}").expect_err("never written through a junction");
    assert_no_path_echo(&e, &link);
    assert_eq!(fs::read(real.join(LAYOUT_FILE_NAME)).expect("read"), b"{\"v\":1}");
    assert_eq!(
        names_in(&real),
        vec![LAYOUT_FILE_NAME.to_owned()],
        "nothing written behind the junction"
    );
}

#[cfg(unix)]
#[test]
fn za31a_unix_symlinked_store_dir_is_untrusted_and_never_written() {
    let t = TempDir::new("symdir");
    let real = t.0.join("real");
    fs::create_dir_all(&real).expect("test-only: mkdir");
    set_mode(&real, 0o700);
    fs::write(real.join(LAYOUT_FILE_NAME), b"{\"v\":1}").expect("test-only: write");
    let link = t.store_dir();
    std::os::unix::fs::symlink(&real, &link).expect("test-only: symlink");
    assert!(read_layout_bytes(&link).is_err());
    assert!(write_layout_bytes(&link, b"{}").is_err());
    assert_eq!(fs::read(real.join(LAYOUT_FILE_NAME)).expect("read"), b"{\"v\":1}");
    assert_eq!(names_in(&real), vec![LAYOUT_FILE_NAME.to_owned()]);
}

#[cfg(unix)]
#[test]
fn za31a_unix_symlinked_layout_file_is_untrusted_and_target_untouched() {
    let t = TempDir::new("symfile");
    let d = t.create_store_dir();
    let target = t.0.join("elsewhere.json");
    fs::write(&target, b"secret-ish").expect("test-only: write");
    std::os::unix::fs::symlink(&target, d.join(LAYOUT_FILE_NAME)).expect("test-only: symlink");
    assert!(read_layout_bytes(&d).is_err(), "never read through a link");
    assert!(write_layout_bytes(&d, b"{}").is_err(), "never replace a link");
    assert_eq!(fs::read(&target).expect("read"), b"secret-ish");
}

#[cfg(unix)]
#[test]
fn za31a_unix_other_writable_dir_or_file_is_untrusted() {
    let t = TempDir::new("ow");
    let d = t.create_store_dir();
    set_mode(&d, 0o777);
    assert!(read_layout_bytes(&d).is_err());
    assert!(write_layout_bytes(&d, b"{}").is_err());
    assert!(names_in(&d).is_empty());
    set_mode(&d, 0o700);
    let p = d.join(LAYOUT_FILE_NAME);
    fs::write(&p, b"{}").expect("test-only: write");
    set_mode(&p, 0o666);
    assert!(read_layout_bytes(&d).is_err());
    assert!(write_layout_bytes(&d, b"[]").is_err());
    assert_eq!(fs::read(&p).expect("read"), b"{}");
}
