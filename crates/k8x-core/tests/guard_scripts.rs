//! cs-za-guard N0 acceptance tests: drive `scripts/ci/zone-guard.sh` and
//! `scripts/ci/test-integrity.sh` against throwaway git repositories
//! (openspec/changes/cs-za-guard/design.md §2).
//!
//! Zone A (zones.toml) and planner-owned: READ-ONLY for implementers.
//!
//! Uses only `std`. Each case builds a fresh repository under
//! `CARGO_TARGET_TMPDIR` with an isolated git configuration (no system/global
//! config, no inherited `GIT_*` overrides) and runs the REAL scripts against
//! the REAL `zones.toml`. Every assertion checks the exact exit code AND the
//! reported path, so a broken harness (missing bash/git, wrong `ZONES_FILE`,
//! git error) can never pass for "the guard refused".

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .canonicalize()
        .expect("repo root")
}

/// Forward-slash form (Git Bash on Windows; a no-op elsewhere). Strips the
/// `\\?\` prefix `canonicalize` adds on Windows.
fn slash(p: &Path) -> String {
    let s = p.display().to_string();
    let s = s.strip_prefix(r"\\?\").unwrap_or(&s).to_string();
    s.replace('\\', "/")
}

/// Git's own bash on Windows (never the System32 WSL launcher); `bash` from
/// PATH elsewhere. Fails loudly when it cannot be found.
fn bash_program() -> PathBuf {
    if cfg!(windows) {
        let out = Command::new("git")
            .arg("--exec-path")
            .output()
            .expect("git must be installed to run the guard tests");
        let exec = String::from_utf8_lossy(&out.stdout).trim().to_string();
        // <git>/mingw64/libexec/git-core -> <git>/usr/bin/bash.exe
        let bash = Path::new(&exec)
            .ancestors()
            .nth(3)
            .map(|g| g.join("usr").join("bin").join("bash.exe"))
            .expect("git exec path has a Git for Windows layout");
        assert!(
            bash.is_file(),
            "Git for Windows bash not found at {}",
            bash.display()
        );
        bash
    } else {
        PathBuf::from("bash")
    }
}

static SEQ: AtomicU32 = AtomicU32::new(0);

/// A throwaway repository with an isolated git environment.
struct Repo {
    dir: PathBuf,
    global_cfg: PathBuf,
}

impl Repo {
    fn new(tag: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let n = SEQ.fetch_add(1, Ordering::SeqCst);
        let base = PathBuf::from(env!("CARGO_TARGET_TMPDIR"))
            .join(format!("guard-{tag}-{}-{nanos}-{n}", std::process::id()));
        let dir = base.join("repo");
        fs::create_dir_all(&dir).expect("create temp repo dir");
        let global_cfg = base.join("gitconfig");
        fs::write(&global_cfg, "").expect("empty global git config");
        let repo = Repo { dir, global_cfg };
        repo.git(&["init", "-q", "-b", "main"]);
        repo
    }

    fn isolate(&self, cmd: &mut Command) {
        // cs-za-guard-2: drop EVERY inherited `GIT_*` variable (GIT_DIR,
        // GIT_CONFIG_COUNT / GIT_CONFIG_KEY_* / GIT_CONFIG_PARAMETERS,
        // GIT_EXTERNAL_DIFF, GIT_TEMPLATE_DIR, …), not a fixed list.
        for (key, _) in std::env::vars_os() {
            if key.to_string_lossy().to_ascii_uppercase().starts_with("GIT_") {
                cmd.env_remove(&key);
            }
        }
        for var in ["INTEGRITY_ACK", "GITHUB_OUTPUT", "ZONES_FILE"] {
            cmd.env_remove(var);
        }
        cmd.env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", &self.global_cfg)
            .env("GIT_AUTHOR_NAME", "guard-test")
            .env("GIT_AUTHOR_EMAIL", "guard-test@example.invalid")
            .env("GIT_COMMITTER_NAME", "guard-test")
            .env("GIT_COMMITTER_EMAIL", "guard-test@example.invalid")
            .current_dir(&self.dir);
    }

    fn git(&self, args: &[&str]) {
        let mut cmd = Command::new("git");
        cmd.args(["-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
            .args(args);
        self.isolate(&mut cmd);
        let out = cmd.output().expect("run git");
        assert!(
            out.status.success(),
            "git {args:?} failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    fn write(&self, rel: &str, content: &str) {
        let p = self.dir.join(rel);
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).expect("create parent");
        }
        fs::write(&p, content).expect("write file");
    }

    /// Stage an index entry directly (`git update-index --cacheinfo`), for
    /// paths or modes the file system cannot hold (quotes, TAB, symlinks,
    /// gitlinks). `content` is the blob (symlink target); gitlinks pass `None`
    /// and get a fixed commit id.
    fn stage_entry(&self, mode: &str, path: &str, content: Option<&[u8]>) {
        let id = match content {
            Some(bytes) => {
                let n = SEQ.fetch_add(1, Ordering::SeqCst);
                let blob_file = self.dir.parent().expect("temp base").join(format!("blob-{n}"));
                fs::write(&blob_file, bytes).expect("write blob source");
                let mut cmd = Command::new("git");
                cmd.args(["hash-object", "-w"]).arg(&blob_file);
                self.isolate(&mut cmd);
                let out = cmd.output().expect("run git hash-object");
                assert!(out.status.success(), "git hash-object failed");
                String::from_utf8_lossy(&out.stdout).trim().to_string()
            }
            None => "1111111111111111111111111111111111111111".to_string(),
        };
        let info = format!("{mode},{id},{path}");
        // Windows Git refuses `"`/TAB/… in index paths unless protectNTFS is off.
        self.git(&[
            "-c",
            "core.protectNTFS=false",
            "update-index",
            "--add",
            "--cacheinfo",
            &info,
        ]);
    }

    /// Commit what is staged (no `add`), e.g. after [`Repo::stage_entry`].
    fn commit_staged(&self, msg: &str) {
        self.git(&["-c", "core.protectNTFS=false", "commit", "-q", "-m", msg]);
    }

    /// Write `files` with exact `(path, content)` and commit them.
    fn commit_contents(&self, files: &[(&str, &str)], msg: &str) {
        for (f, content) in files {
            self.write(f, content);
        }
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", msg]);
    }

    /// Add `files` and commit them on the current branch.
    fn commit_files(&self, files: &[&str], msg: &str) {
        for f in files {
            self.write(f, &format!("// {f}\nfn x() {{}}\n"));
        }
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", msg]);
    }

    fn run_script(&self, script: &str, args: &[&str]) -> Output {
        let script = slash(&repo_root().join("scripts").join("ci").join(script));
        let mut cmd = Command::new(bash_program());
        self.isolate(&mut cmd);
        cmd.arg(script)
            .args(args)
            .env("ZONES_FILE", slash(&repo_root().join("zones.toml")))
            .output()
            .expect("run bash")
    }

    fn zone_guard(&self, branch: &str) -> (i32, String) {
        let out = self.run_script("zone-guard.sh", &["main", branch]);
        report(out)
    }

    fn test_integrity(&self) -> (i32, String) {
        let out = self.run_script("test-integrity.sh", &["main"]);
        report(out)
    }
}

impl Drop for Repo {
    fn drop(&mut self) {
        if let Some(base) = self.dir.parent() {
            let _ = fs::remove_dir_all(base);
        }
    }
}

fn report(out: Output) -> (i32, String) {
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .replace("\r\n", "\n");
    (out.status.code().unwrap_or(-1), text)
}

/// Paths zone-guard listed as Zone A (`  [A] <path>` lines).
fn zone_a_hits(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|l| l.trim_start().strip_prefix("[A] "))
        .map(|s| s.trim().to_string())
        .collect()
}

/// Base repo: one Zone A file, one test file, one Zone C file on `main`,
/// then branch `branch` checked out.
fn base_repo(tag: &str, branch: &str) -> Repo {
    let repo = Repo::new(tag);
    repo.commit_files(
        &[
            "crates/k8x-config/src/settings.rs",
            "crates/k8x-demo/tests/acceptance.rs",
            "docs/readme.md",
        ],
        "base",
    );
    repo.git(&["checkout", "-q", "-b", branch]);
    repo
}

// ---------------------------------------------------------------------------
// Controls (PIN: green before and after the fix)
// ---------------------------------------------------------------------------

#[test]
fn zag_control_zone_c_edit_on_cheap_branch_passes() {
    let repo = base_repo("ctl-c", "ai/oc/x");
    repo.commit_files(&["docs/other.md"], "zone c");
    let (code, text) = repo.zone_guard("ai/oc/x");
    assert_eq!(code, 0, "a Zone C edit must pass zone-guard:\n{text}");
    assert!(text.contains("zoneA=0"), "{text}");
}

#[test]
fn zag_control_zone_a_edit_on_cheap_branch_fails() {
    let repo = base_repo("ctl-a", "ai/oc/x");
    repo.commit_files(&["crates/k8x-config/src/new.rs"], "zone a");
    let (code, text) = repo.zone_guard("ai/oc/x");
    assert_eq!(code, 1, "a Zone A edit on ai/oc/* must fail:\n{text}");
    assert!(
        zone_a_hits(&text).contains(&"crates/k8x-config/src/new.rs".to_string()),
        "{text}"
    );
    // Same diff on a Claude branch: classified, not refused.
    let (code, text) = repo.zone_guard("ai/cc/x");
    assert_eq!(code, 0, "{text}");
}

#[test]
fn zag_control_test_integrity_clean_diff_is_ok() {
    let repo = base_repo("ctl-ti", "ai/oc/x");
    repo.commit_files(&["docs/other.md"], "docs");
    let (code, text) = repo.test_integrity();
    assert_eq!(code, 0, "{text}");
    assert!(text.contains("test-integrity: OK"), "{text}");
}

// ---------------------------------------------------------------------------
// N0 — renames (RED until zone-guard / test-integrity use --no-renames)
// ---------------------------------------------------------------------------

#[test]
fn zag_n0_renaming_a_zone_a_file_away_is_a_zone_a_change() {
    let repo = base_repo("mv-a", "ai/oc/x");
    repo.git(&["mv", "crates/k8x-config/src/settings.rs", "docs/settings.rs"]);
    repo.git(&["commit", "-q", "-m", "move"]);
    let (code, text) = repo.zone_guard("ai/oc/x");
    assert!(
        zone_a_hits(&text).contains(&"crates/k8x-config/src/settings.rs".to_string()),
        "the rename SOURCE must be classified Zone A:\n{text}"
    );
    assert_eq!(code, 1, "git mv of a Zone A file on ai/oc/* must fail:\n{text}");
}

#[test]
fn zag_n0_renaming_a_test_file_away_is_a_deleted_test() {
    let repo = base_repo("mv-t", "ai/oc/x");
    repo.git(&["mv", "crates/k8x-demo/tests/acceptance.rs", "docs/acceptance.txt"]);
    repo.git(&["commit", "-q", "-m", "move test"]);
    let (code, text) = repo.test_integrity();
    assert!(
        text.contains("crates/k8x-demo/tests/acceptance.rs"),
        "a renamed-away test must be reported as deleted:\n{text}"
    );
    assert_eq!(code, 1, "{text}");
}

// ---------------------------------------------------------------------------
// N0 — case variants + N1/N2/N4 coverage (RED until case-insensitive
// matching and the new [zone_a] entries land)
// ---------------------------------------------------------------------------

/// Paths that MUST be Zone A (as reported by zone-guard, original case).
const MUST_BE_ZONE_A: [&str; 10] = [
    ".CARGO/config.toml",
    "crates/k8x-kube/.Cargo/config.toml",
    "crates/k8x-app/TAURI.WINDOWS.CONF.JSON",
    ".GITHUB/workflows/evil.yml",
    "crates/k8x-app/Info.plist",
    "crates/k8x-app/permissions/extra.toml",
    "crates/k8x-app/.taurignore",
    "justfile",
    "crates/k8x-core/tests/packaging.rs",
    "crates/k8x-core/tests/guard_scripts.rs",
];

#[test]
fn zag_n0_case_variants_and_new_zone_a_paths_are_zone_a() {
    let repo = base_repo("case", "ai/oc/x");
    let mut files: Vec<&str> = MUST_BE_ZONE_A.to_vec();
    files.push("docs/zone-c.md");
    repo.commit_files(&files, "many");
    let (code, text) = repo.zone_guard("ai/oc/x");
    let hits = zone_a_hits(&text);
    for p in MUST_BE_ZONE_A {
        assert!(
            hits.iter().any(|h| h == p),
            "zone-guard must classify `{p}` as Zone A:\n{text}"
        );
    }
    assert!(
        !hits.iter().any(|h| h == "docs/zone-c.md"),
        "control: docs/zone-c.md is Zone C:\n{text}"
    );
    assert_eq!(code, 1, "{text}");
}

#[test]
fn zag_n0_case_variant_test_dir_deletion_is_reported() {
    let repo = Repo::new("case-t");
    repo.commit_files(&["crates/k8x-demo/Tests/upper.rs"], "base");
    repo.git(&["checkout", "-q", "-b", "ai/oc/x"]);
    repo.git(&["rm", "-q", "crates/k8x-demo/Tests/upper.rs"]);
    repo.git(&["commit", "-q", "-m", "rm"]);
    let (code, text) = repo.test_integrity();
    assert!(
        text.contains("crates/k8x-demo/Tests/upper.rs"),
        "a deleted test under a case-variant tests/ dir must be reported:\n{text}"
    );
    assert_eq!(code, 1, "{text}");
}

// ===========================================================================
// cs-za-guard-2 — Fable 5.2 review of cs-za-guard (M1–M3, Info)
// (openspec/changes/cs-za-guard-2/design.md §3). Zone A, planner-owned.
// ===========================================================================

/// A production line test-integrity must flag (`unwrap` in `crates/*/src`).
const UNWRAP_LINE: &str = "fn y() { let _ = z.unwrap(); }\n";

/// Assert test-integrity flagged `unwrap/expect` for `path` and exited 1.
fn assert_unwrap_flagged(repo: &Repo, path: &str) {
    let (code, text) = repo.test_integrity();
    assert!(
        text.lines()
            .any(|l| l.contains(&format!("{path}: ")) && l.contains("unwrap/expect")),
        "test-integrity must flag the added unwrap in `{path}`:\n{text}"
    );
    assert_eq!(code, 1, "{text}");
}

// ---- controls (PIN) --------------------------------------------------------

#[test]
fn zag2_control_plain_unwrap_is_flagged() {
    let repo = base_repo("c2-unwrap", "ai/oc/x");
    repo.commit_contents(&[("crates/k8x-demo/src/plain.rs", UNWRAP_LINE)], "unwrap");
    assert_unwrap_flagged(&repo, "crates/k8x-demo/src/plain.rs");
}

// ---- M1: C-quoted paths (RED) ----------------------------------------------

#[test]
fn zag2_m1_c_quoted_paths_are_classified_zone_a() {
    let repo = base_repo("m1-zg", "ai/oc/x");
    let paths = [
        "crates/k8x-config/src/a\"b.rs",
        ".github/workflows/t\tb.yml",
        "crates/k8x-store/back\\slash.rs",
        "crates/k8x-config/ctl\x01.rs",
    ];
    for p in paths {
        repo.stage_entry("100644", p, Some(b"x\n"));
    }
    repo.commit_staged("quoted");
    let (code, text) = repo.zone_guard("ai/oc/x");
    let hits = zone_a_hits(&text);
    for p in ["crates/k8x-config/src/a\"b.rs", ".github/workflows/t\tb.yml"] {
        assert!(
            hits.iter().any(|h| h == p),
            "zone-guard must classify the C-quotable path {p:?} as Zone A:\n{text}"
        );
    }
    assert!(
        hits.iter().any(|h| h.starts_with("crates/k8x-store/back")),
        "backslash path must be Zone A:\n{text}"
    );
    assert!(
        hits.iter().any(|h| h.starts_with("crates/k8x-config/ctl")),
        "control-char path must be Zone A:\n{text}"
    );
    assert_eq!(code, 1, "{text}");
}

#[test]
fn zag2_m1_c_quoted_diff_header_fails_closed() {
    let repo = base_repo("m1-ti", "ai/oc/x");
    repo.stage_entry(
        "100644",
        "crates/k8x-demo/src/q\"x.rs",
        Some(UNWRAP_LINE.as_bytes()),
    );
    repo.commit_staged("quoted unwrap");
    let (code, text) = repo.test_integrity();
    assert!(
        text.contains("k8x-demo/src/q"),
        "a C-quoted diff header must produce a finding (fail closed), not be skipped:\n{text}"
    );
    assert_eq!(code, 1, "{text}");
}

// ---- M2: symlink / gitlink named like a Zone A dir (RED) -------------------

#[test]
fn zag2_m2_symlink_named_like_a_zone_a_dir_is_zone_a() {
    let repo = base_repo("m2-ln", "ai/oc/x");
    repo.stage_entry("120000", ".cargo", Some(b"docs"));
    repo.commit_staged("symlink");
    let (code, text) = repo.zone_guard("ai/oc/x");
    assert!(
        zone_a_hits(&text).iter().any(|h| h == ".cargo"),
        "a symlink named `.cargo` must be Zone A:\n{text}"
    );
    assert_eq!(code, 1, "{text}");
}

#[test]
fn zag2_m2_any_symlink_or_gitlink_is_zone_a() {
    let repo = base_repo("m2-any", "ai/oc/x");
    repo.stage_entry("120000", "docs/link", Some(b"../crates"));
    repo.stage_entry("160000", "docs/vendored", None);
    repo.commit_staged("links");
    let (code, text) = repo.zone_guard("ai/oc/x");
    let hits = zone_a_hits(&text);
    for p in ["docs/link", "docs/vendored"] {
        assert!(
            hits.iter().any(|h| h == p),
            "symlink/gitlink `{p}` must be Zone A:\n{text}"
        );
    }
    assert_eq!(code, 1, "{text}");
}

// ---- Info: justfile / .gitattributes / .gitmodules at any depth (RED) -------

const ZAG2_MUST_BE_ZONE_A: [&str; 6] = [
    ".justfile",
    "tools/justfile",
    "tools/sub/.justfile",
    ".gitattributes",
    "crates/k8x-demo/.gitattributes",
    ".gitmodules",
];

#[test]
fn zag2_info_justfiles_gitattributes_gitmodules_are_zone_a() {
    let repo = base_repo("info", "ai/oc/x");
    let files: Vec<(&str, &str)> = ZAG2_MUST_BE_ZONE_A.iter().map(|p| (*p, "# x\n")).collect();
    repo.commit_contents(&files, "variants");
    let (code, text) = repo.zone_guard("ai/oc/x");
    let hits = zone_a_hits(&text);
    for p in ZAG2_MUST_BE_ZONE_A {
        assert!(
            hits.iter().any(|h| h == p),
            "zone-guard must classify `{p}` as Zone A:\n{text}"
        );
    }
    assert_eq!(code, 1, "{text}");
}

// ---- M3: added-line checks cannot be switched off (RED) ---------------------

#[test]
fn zag2_m3_space_in_file_name_does_not_hide_added_lines() {
    let repo = base_repo("m3-sp", "ai/oc/x");
    repo.commit_contents(&[("crates/k8x-demo/src/a b.rs", UNWRAP_LINE)], "space");
    assert_unwrap_flagged(&repo, "crates/k8x-demo/src/a b.rs");
}

#[test]
fn zag2_m3_gitattributes_minus_diff_does_not_hide_added_lines() {
    let repo = base_repo("m3-attr", "ai/oc/x");
    repo.commit_contents(
        &[
            (".gitattributes", "*.rs -diff\n"),
            ("crates/k8x-demo/src/attr.rs", UNWRAP_LINE),
        ],
        "binary attr",
    );
    assert_unwrap_flagged(&repo, "crates/k8x-demo/src/attr.rs");
}

#[test]
fn zag2_m3_nul_byte_does_not_hide_added_lines() {
    let repo = base_repo("m3-nul", "ai/oc/x");
    let content = format!("fn x() {{}}\n// \0\n{UNWRAP_LINE}");
    repo.commit_contents(&[("crates/k8x-demo/src/zerobyte.rs", &content)], "nul");
    assert_unwrap_flagged(&repo, "crates/k8x-demo/src/zerobyte.rs");
}

#[test]
fn zag2_m3_diff_noprefix_config_does_not_hide_added_lines() {
    let repo = base_repo("m3-nopfx", "ai/oc/x");
    repo.git(&["config", "diff.noprefix", "true"]);
    repo.git(&["config", "diff.mnemonicPrefix", "true"]);
    repo.commit_contents(&[("crates/k8x-demo/src/nopfx.rs", UNWRAP_LINE)], "nopfx");
    assert_unwrap_flagged(&repo, "crates/k8x-demo/src/nopfx.rs");
}

#[test]
fn zag2_m3_textconv_driver_does_not_hide_added_lines() {
    let repo = base_repo("m3-tc", "ai/oc/x");
    // A textconv driver that hides everything (repo-local config, as a dev
    // or a CI step could set it).
    repo.git(&["config", "diff.hide.textconv", "true"]);
    repo.commit_contents(
        &[
            (".gitattributes", "*.rs diff=hide\n"),
            ("crates/k8x-demo/src/tc.rs", UNWRAP_LINE),
        ],
        "textconv",
    );
    assert_unwrap_flagged(&repo, "crates/k8x-demo/src/tc.rs");
}

// ---- fail closed on a git error (RED) ---------------------------------------

#[test]
fn zag2_unknown_base_ref_fails_closed() {
    let repo = base_repo("badref", "ai/oc/x");
    repo.commit_files(&["crates/k8x-config/src/new.rs"], "zone a");
    let out = repo.run_script("zone-guard.sh", &["no-such-ref", "ai/oc/x"]);
    let (code, text) = report(out);
    assert_ne!(code, 0, "zone-guard must fail when git diff fails:\n{text}");
    let out = repo.run_script("test-integrity.sh", &["no-such-ref"]);
    let (code, text) = report(out);
    assert_ne!(code, 0, "test-integrity must fail when git diff fails:\n{text}");
}
