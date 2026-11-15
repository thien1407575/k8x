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
        for var in [
            "GIT_DIR",
            "GIT_INDEX_FILE",
            "GIT_WORK_TREE",
            "GIT_OBJECT_DIRECTORY",
            "GIT_COMMON_DIR",
            "GIT_CEILING_DIRECTORIES",
            "INTEGRITY_ACK",
            "GITHUB_OUTPUT",
            "ZONES_FILE",
        ] {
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
    "CRATES/K8X-CONFIG/src/lib.rs",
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
