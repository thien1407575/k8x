//! CS-H4 H4-6 / G1-A3 acceptance tests — `run_capped_mutation` (pass-2
//! planner, READ-ONLY for implementers). [red: compile-red until
//! `k8x_helm::run_capped_mutation` exists.]
//!
//! Contract (design H4-6 + design-review G1-A3):
//!   `pub fn run_capped_mutation(program, args, env, limits, cancel)
//!        -> Result<RawOutput, HelmError>`
//! has exactly `run_capped`'s signature and behaviour EXCEPT one case: the
//! child exited (any status) but a reader thread was abandoned after the
//! reader grace period because a grandchild still holds the pipe. Then it
//! returns `Ok(RawOutput { stdout: empty, stderr_head: empty, exit_ok:
//! status.success() })` instead of `Err(HelmError::Io)`. A non-zero exit is
//! never hidden; timeout / cancel / too-large / spawn errors are unchanged.
//! `run_capped` keeps returning `Io` there (reads must not build the A3 risk
//! summary from an abandoned, empty stdout) — pinned below as a characterization.
//!
//! The fake `helm` is THIS test binary re-invoked (`current_exe`), same
//! technique as `helm_runner.rs`; `K8X_FAKE_HELM_MODE` selects the behaviour.
//! The `orphan_*` modes spawn a grandchild that inherits stdout/stderr and
//! sleeps `ORPHAN_SECS` (longer than the 2 s reader grace + the assertions),
//! then the child itself exits.

use std::ffi::OsString;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use k8x_helm::{HelmError, RawOutput, RunLimits, run_capped, run_capped_mutation};

const MODE_VAR: &str = "K8X_FAKE_HELM_MODE";
const ORPHAN_SECS: u64 = 10;

// ---- the fake child ----------------------------------------------------------

fn child_arg_list() -> [&'static str; 4] {
    ["fake_helm_child", "--exact", "--nocapture", "--test-threads=1"]
}

#[test]
fn fake_helm_child() {
    let Ok(mode) = std::env::var(MODE_VAR) else {
        return; // normal test run: nothing to do
    };
    match mode.as_str() {
        "orphan_exit0" | "orphan_exit3" => {
            let code = if mode == "orphan_exit3" { 3 } else { 0 };
            let spawned = std::env::current_exe().ok().and_then(|exe| {
                Command::new(exe)
                    .args(child_arg_list())
                    .env(MODE_VAR, "orphan_sleeper")
                    .stdin(Stdio::null())
                    .stdout(Stdio::inherit())
                    .stderr(Stdio::inherit())
                    .spawn()
                    .ok()
            });
            if spawned.is_none() {
                std::process::exit(7);
            }
            std::process::exit(code);
        }
        "orphan_sleeper" => {
            std::thread::sleep(Duration::from_secs(ORPHAN_SECS));
            std::process::exit(0);
        }
        "exit3" => {
            let _ = std::io::stdout().write_all(b"PARTIAL-STDOUT\n");
            let _ = std::io::stdout().flush();
            let _ = std::io::stderr().write_all(b"Error: release: not found\n");
            std::process::exit(3);
        }
        "flood_stdout" => {
            let chunk = vec![b'x'; 64 * 1024];
            let mut out = std::io::stdout();
            for _ in 0..4096 {
                if out.write_all(&chunk).and_then(|()| out.flush()).is_err() {
                    std::process::exit(0);
                }
            }
            std::process::exit(0);
        }
        "hang" => {
            for _ in 0..1200 {
                std::thread::sleep(Duration::from_millis(50));
            }
            std::process::exit(0);
        }
        _ => std::process::exit(9),
    }
}

// ---- harness -----------------------------------------------------------------

fn exe() -> PathBuf {
    std::env::current_exe().expect("test exe")
}

fn child_args() -> Vec<OsString> {
    child_arg_list().iter().map(OsString::from).collect()
}

fn child_env(mode: &str) -> Vec<(OsString, OsString)> {
    let mut env = vec![(OsString::from(MODE_VAR), OsString::from(mode))];
    for k in ["SystemRoot", "SYSTEMROOT", "windir", "PATH", "TEMP", "TMP"] {
        if let Some(v) = std::env::var_os(k) {
            env.push((OsString::from(k), v));
        }
    }
    env
}

fn limits(timeout: Duration, max_output_bytes: usize) -> RunLimits {
    RunLimits {
        timeout,
        max_output_bytes,
        cwd: std::env::temp_dir(),
    }
}

type Runner =
    fn(&Path, &[OsString], &[(OsString, OsString)], &RunLimits, &AtomicBool) -> Result<RawOutput, HelmError>;

fn run_with(
    runner: Runner,
    mode: &str,
    lim: &RunLimits,
    cancel: &AtomicBool,
) -> Result<RawOutput, HelmError> {
    runner(&exe(), &child_args(), &child_env(mode), lim, cancel)
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

/// 2 s reader grace on stdout, then on stderr, plus slack — and well under
/// `ORPHAN_SECS` so the grandchild still holds the pipe throughout.
const ORPHAN_BUDGET: Duration = Duration::from_secs(8);

// ---- H4-6: the mutation path tolerates an abandoned reader ---------------------

#[test]
fn a_mutation_whose_child_exited_zero_is_succeeded_even_if_a_grandchild_holds_the_pipe() {
    let started = Instant::now();
    let out = run_with(
        run_capped_mutation,
        "orphan_exit0",
        &limits(Duration::from_secs(30), 1024 * 1024),
        &AtomicBool::new(false),
    )
    .expect("a finished mutation must not be reported as an i/o failure");
    assert!(started.elapsed() < ORPHAN_BUDGET, "took {:?}", started.elapsed());
    assert!(out.exit_ok, "the child exited 0");
    assert!(
        out.stdout.is_empty(),
        "an abandoned reader yields EMPTY stdout, never partial text"
    );
    assert!(
        out.stderr_head.is_empty(),
        "an abandoned reader yields EMPTY stderr"
    );
}

#[test]
fn a_nonzero_exit_is_never_hidden_by_the_tolerance() {
    let out = run_with(
        run_capped_mutation,
        "orphan_exit3",
        &limits(Duration::from_secs(30), 1024 * 1024),
        &AtomicBool::new(false),
    )
    .expect("a finished mutation must not be reported as an i/o failure");
    assert!(!out.exit_ok, "exit status 3 must stay a failure");
}

#[test]
fn reads_are_unchanged_run_capped_still_reports_io_for_an_abandoned_reader() {
    let started = Instant::now();
    let r = run_with(
        run_capped,
        "orphan_exit0",
        &limits(Duration::from_secs(30), 1024 * 1024),
        &AtomicBool::new(false),
    );
    assert_eq!(r.unwrap_err(), HelmError::Io);
    assert!(started.elapsed() < ORPHAN_BUDGET, "took {:?}", started.elapsed());
}

// ---- the mutation path is otherwise `run_capped` -------------------------------

#[test]
fn without_an_orphan_the_mutation_path_returns_the_data_like_run_capped() {
    let out = run_with(
        run_capped_mutation,
        "exit3",
        &limits(Duration::from_secs(15), 1024 * 1024),
        &AtomicBool::new(false),
    )
    .expect("a non-zero exit is data, not an error");
    assert!(!out.exit_ok);
    assert!(contains(&out.stdout, b"PARTIAL-STDOUT"));
    assert!(contains(&out.stderr_head, b"release: not found"));
}

#[test]
fn the_mutation_path_still_times_out() {
    let started = Instant::now();
    let r = run_with(
        run_capped_mutation,
        "hang",
        &limits(Duration::from_millis(500), 1024),
        &AtomicBool::new(false),
    );
    assert_eq!(r.unwrap_err(), HelmError::Timeout);
    assert!(started.elapsed() < ORPHAN_BUDGET, "took {:?}", started.elapsed());
}

#[test]
fn the_mutation_path_still_honours_cancel() {
    let r = run_with(
        run_capped_mutation,
        "hang",
        &limits(Duration::from_secs(30), 1024),
        &AtomicBool::new(true),
    );
    assert_eq!(r.unwrap_err(), HelmError::Cancelled);
}

#[test]
fn the_mutation_path_still_enforces_the_output_cap() {
    let r = run_with(
        run_capped_mutation,
        "flood_stdout",
        &limits(Duration::from_secs(15), 64 * 1024),
        &AtomicBool::new(false),
    );
    assert_eq!(r.unwrap_err(), HelmError::TooLarge);
}

#[test]
fn a_missing_program_is_still_a_spawn_error_on_the_mutation_path() {
    let missing = std::env::temp_dir().join("k8x-helm-h4-definitely-not-here.exe");
    let r = run_capped_mutation(
        &missing,
        &[],
        &[],
        &limits(Duration::from_secs(5), 1024),
        &AtomicBool::new(false),
    );
    assert_eq!(r.unwrap_err(), HelmError::Spawn);
}
