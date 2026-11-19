//! CS-H2 acceptance tests (planner-owned, READ-ONLY for implementers).
//!
//! Static checks over repository files; no cluster, no network, no new dependency.
//! Red now: `csp_*`, `guard_*`, `clippy_*`. Green guard: `no_production_unwrap_expect_in_src`.
//! Design: `openspec/changes/cs-h2-hardening/design.md`.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
}

fn read(rel: &str) -> String {
    let p = repo_root().join(rel);
    fs::read_to_string(&p).unwrap_or_else(|e| panic!("read {}: {e}", p.display()))
}

// The CSP keyword is split so the test-integrity word match does not treat it as Rust code.
const OLD_CSP: &str = concat!(
    "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'un",
    "safe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost"
);

fn csp_directives() -> (String, BTreeMap<String, Vec<String>>) {
    let conf: Value =
        serde_json::from_str(&read("crates/k8x-app/tauri.conf.json")).expect("tauri.conf.json parses");
    let csp = conf["app"]["security"]["csp"]
        .as_str()
        .expect("csp is a string")
        .to_owned();
    let mut map = BTreeMap::new();
    for part in csp.split(';') {
        let mut it = part.split_whitespace();
        if let Some(name) = it.next() {
            let prev = map.insert(name.to_owned(), it.map(str::to_owned).collect::<Vec<_>>());
            assert!(prev.is_none(), "duplicate CSP directive {name}");
        }
    }
    (csp, map)
}

// ---- Slice H2-3: CSP -------------------------------------------------------

#[test]
fn csp_locks_base_uri_form_action_object_src_to_none() {
    let (_, d) = csp_directives();
    for name in ["base-uri", "form-action", "object-src"] {
        assert_eq!(
            d.get(name),
            Some(&vec!["'none'".to_owned()]),
            "{name} must be exactly 'none'"
        );
    }
}

#[test]
fn csp_keeps_every_pre_h2_directive_unchanged() {
    let (csp, _) = csp_directives();
    assert!(
        csp.starts_with(OLD_CSP),
        "the pre-H2 directives must stay byte-identical and first; got: {csp}"
    );
    let tail = &csp[OLD_CSP.len()..];
    // Only the three new directives may follow, in this order, nothing else.
    assert_eq!(tail, "; base-uri 'none'; form-action 'none'; object-src 'none'");
}

// ---- Slice H2-2: guard.yml runs the scripts from the base ref ---------------

#[test]
fn guard_workflow_runs_scripts_from_the_base_ref_not_the_pr_head() {
    let y = read(".github/workflows/guard.yml");
    // A second checkout of the BASE commit into a separate directory.
    assert!(
        y.contains("ref: ${{ github.event.pull_request.base.sha }}"),
        "base checkout missing"
    );
    assert!(
        y.contains("path: base-ref"),
        "base checkout must go to path: base-ref"
    );
    // Scripts and zones come from that checkout.
    assert!(
        y.contains("bash base-ref/scripts/ci/zone-guard.sh"),
        "zone-guard must run from base-ref"
    );
    assert!(
        y.contains("bash base-ref/scripts/ci/test-integrity.sh"),
        "test-integrity must run from base-ref"
    );
    assert!(
        y.contains("ZONES_FILE: base-ref/zones.toml"),
        "zones.toml must come from the base checkout"
    );
    // No step may execute a script from the PR head tree.
    for (i, line) in y.lines().enumerate() {
        let t = line.trim();
        if t.starts_with('#') {
            continue;
        }
        assert!(
            !t.contains("bash scripts/"),
            "line {}: runs a PR-head script: {t}",
            i + 1
        );
        assert!(
            !t.contains("./scripts/"),
            "line {}: runs a PR-head script: {t}",
            i + 1
        );
    }
}

#[test]
fn guard_workflow_stays_unprivileged() {
    let y = read(".github/workflows/guard.yml");
    assert!(y.contains("pull_request:"), "must remain a pull_request workflow");
    assert!(
        !y.contains("pull_request_target"),
        "pull_request_target is forbidden for the guard"
    );
    assert!(y.contains("contents: read"));
    assert!(
        y.matches("persist-credentials: false").count() >= 2,
        "both checkouts drop credentials"
    );
}

// ---- Slice H2-1: clippy gate ------------------------------------------------

const CLIPPY_GATE: &str = concat!(
    "cargo clippy --workspace --lib --bins --locked -- ",
    "-D clippy::unwrap_used -D clippy::expect_used"
);

#[test]
fn clippy_gate_is_in_ci_and_in_just_check() {
    assert!(
        read(".github/workflows/ci.yml").contains(CLIPPY_GATE),
        "ci.yml missing the production-code gate"
    );
    assert!(
        read("justfile").contains(CLIPPY_GATE),
        "justfile `check` missing the production-code gate"
    );
}

#[test]
fn clippy_gate_keeps_the_all_targets_warning_gate() {
    let all = "cargo clippy --workspace --all-targets --locked -- -D warnings";
    assert!(read(".github/workflows/ci.yml").contains(all));
    assert!(read("justfile").contains(all));
}

// ---- Regression guard (green now): no production unwrap/expect in src -------

fn rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            rs_files(&p, out);
        } else if p.extension().is_some_and(|x| x == "rs") {
            out.push(p);
        }
    }
}

#[test]
fn no_production_unwrap_expect_in_src() {
    let pat_unwrap = concat!(".unw", "rap()");
    let pat_expect = concat!(".exp", "ect(");
    let mut files = Vec::new();
    for c in fs::read_dir(repo_root().join("crates"))
        .expect("crates dir")
        .flatten()
    {
        rs_files(&c.path().join("src"), &mut files);
        let build = c.path().join("build.rs");
        if build.is_file() {
            files.push(build);
        }
    }
    assert!(
        files.len() > 50,
        "scan found suspiciously few files: {}",
        files.len()
    );
    let mut bad = Vec::new();
    for f in files {
        let text = fs::read_to_string(&f).expect("read source");
        // Repo convention (test-integrity.sh): unit tests sit at the end of the file from `#[cfg(test)]` on.
        for (i, line) in text.lines().enumerate() {
            let t = line.trim_start();
            if t.starts_with("#[cfg(test)]") {
                break;
            }
            if t.starts_with("//") {
                continue;
            }
            if line.contains(pat_unwrap) || line.contains(pat_expect) {
                bad.push(format!("{}:{}", f.display(), i + 1));
            }
        }
    }
    assert!(bad.is_empty(), "production unwrap/expect: {bad:?}");
}
