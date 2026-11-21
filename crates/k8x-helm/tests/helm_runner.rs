//! CS-33 slice 33-2b acceptance tests — `run_capped` (design §1.2;
//! design-review A4, A7): concurrent stdout/stderr drain, stderr head cap,
//! stdout cap + kill, timeout + kill + reap, cancel, exact environment, cwd,
//! null stdin. Planner-owned — READ-ONLY for implementers.
//!
//! The fake `helm` is THIS test binary re-invoked (`current_exe`) with
//! `fake_helm_child --exact --nocapture`; the `K8X_FAKE_HELM_MODE` variable
//! (passed through the `env` argument — `run_capped` uses it verbatim) selects
//! the behaviour. Without the variable `fake_helm_child` is a no-op. No
//! dependency, no `#[ignore]`, no shell. libtest prints its own banner lines
//! on the child's stdout, so tests assert on caps and markers, never on exact
//! output.

use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use k8x_helm::{HelmError, MAX_STDERR_DRAIN_BYTES, RawOutput, RunLimits, run_capped};

const MODE_VAR: &str = "K8X_FAKE_HELM_MODE";
const TICK_VAR: &str = "K8X_FAKE_HELM_TICK";

// ---- the fake child ----------------------------------------------------------

fn write_all_or_exit(out: &mut impl Write, bytes: &[u8]) {
    if out.write_all(bytes).and_then(|()| out.flush()).is_err() {
        // The parent closed the pipe (it killed us): stop quietly.
        std::process::exit(0);
    }
}

#[test]
fn fake_helm_child() {
    let Ok(mode) = std::env::var(MODE_VAR) else {
        return; // normal test run: nothing to do
    };
    let mut stdout = std::io::stdout();
    let mut stderr = std::io::stderr();
    match mode.as_str() {
        "stderr_then_stdout" => {
            // 1 MiB of stderr BEFORE any stdout: deadlocks unless drained concurrently.
            let mut e = b"HEAD".to_vec();
            e.extend(std::iter::repeat_n(b'e', 70_000));
            e.extend_from_slice(b"unauthorized");
            e.extend(std::iter::repeat_n(b'e', 1024 * 1024));
            write_all_or_exit(&mut stderr, &e);
            let mut o = b"OKOUT".to_vec();
            o.extend(std::iter::repeat_n(b'o', 512 * 1024));
            write_all_or_exit(&mut stdout, &o);
            std::process::exit(0);
        }
        "flood_stdout" => {
            let chunk = vec![b'x'; 64 * 1024];
            for _ in 0..4096 {
                write_all_or_exit(&mut stdout, &chunk);
            }
            std::process::exit(0);
        }
        "flood_both" => {
            let chunk = vec![b'x'; 64 * 1024];
            for _ in 0..2048 {
                write_all_or_exit(&mut stderr, &chunk);
                write_all_or_exit(&mut stdout, &chunk);
            }
            std::process::exit(0);
        }
        "hang" => {
            let tick = std::env::var_os(TICK_VAR).map(PathBuf::from);
            for _ in 0..1200 {
                if let Some(t) = &tick
                    && let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(t)
                {
                    let _ = f.write_all(b".");
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            std::process::exit(0);
        }
        "exit3" => {
            write_all_or_exit(&mut stdout, b"PARTIAL-STDOUT\n");
            write_all_or_exit(&mut stderr, b"Error: release: not found\n");
            std::process::exit(3);
        }
        "print_env" => {
            let mut s = String::new();
            for (k, _) in std::env::vars_os() {
                s.push_str("ENV:");
                s.push_str(&k.to_string_lossy());
                s.push('\n');
            }
            write_all_or_exit(&mut stdout, s.as_bytes());
            std::process::exit(0);
        }
        "print_cwd" => {
            let cwd = std::env::current_dir()
                .map(|p| p.display().to_string())
                .unwrap_or_default();
            write_all_or_exit(&mut stdout, format!("CWD:{cwd}\n").as_bytes());
            std::process::exit(0);
        }
        "read_stdin" => {
            let mut buf = Vec::new();
            let n = std::io::stdin().read_to_end(&mut buf).unwrap_or(usize::MAX);
            write_all_or_exit(&mut stdout, format!("STDIN:{n}\n").as_bytes());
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
    ["fake_helm_child", "--exact", "--nocapture", "--test-threads=1"]
        .iter()
        .map(OsString::from)
        .collect()
}

fn child_env(mode: &str, extra: &[(&str, &Path)]) -> Vec<(OsString, OsString)> {
    let mut env = vec![(OsString::from(MODE_VAR), OsString::from(mode))];
    for k in ["SystemRoot", "SYSTEMROOT", "windir", "PATH", "TEMP", "TMP"] {
        if let Some(v) = std::env::var_os(k) {
            env.push((OsString::from(k), v));
        }
    }
    for (k, v) in extra {
        env.push((OsString::from(k), v.as_os_str().to_owned()));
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

fn run(mode: &str, lim: &RunLimits, cancel: &AtomicBool) -> Result<RawOutput, HelmError> {
    run_capped(&exe(), &child_args(), &child_env(mode, &[]), lim, cancel)
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

const GENEROUS: Duration = Duration::from_secs(8);

// ---- A7: concurrent drain, stderr head ----------------------------------------

#[test]
fn stderr_flood_before_stdout_does_not_deadlock_and_keeps_only_the_head() {
    let started = Instant::now();
    let out = run(
        "stderr_then_stdout",
        &limits(Duration::from_secs(15), 8 * 1024 * 1024),
        &AtomicBool::new(false),
    )
    .expect("a child that fills stderr first must still finish");
    assert!(
        started.elapsed() < GENEROUS,
        "took {:?} — pipes were not drained concurrently",
        started.elapsed()
    );
    assert!(out.exit_ok);
    assert!(contains(&out.stdout, b"OKOUT"), "stdout lost");
    assert!(
        out.stdout.len() >= 512 * 1024,
        "stdout truncated: {}",
        out.stdout.len()
    );
    assert_eq!(
        out.stderr_head.len(),
        MAX_STDERR_DRAIN_BYTES,
        "stderr keeps exactly the first 64 KiB"
    );
    assert!(
        out.stderr_head.starts_with(b"HEAD"),
        "it must be the HEAD, not the tail"
    );
    assert!(
        !contains(&out.stderr_head, b"unauthorized"),
        "a probe word beyond the first 64 KiB must not be visible to classification"
    );
}

#[test]
fn both_streams_flooding_is_cut_by_the_stdout_cap() {
    let started = Instant::now();
    let r = run(
        "flood_both",
        &limits(Duration::from_secs(15), 1024 * 1024),
        &AtomicBool::new(false),
    );
    assert_eq!(r.unwrap_err(), HelmError::TooLarge);
    assert!(started.elapsed() < GENEROUS, "took {:?}", started.elapsed());
}

// ---- A7/T4: output cap --------------------------------------------------------

#[test]
fn stdout_over_the_cap_kills_the_child_and_reports_too_large() {
    let started = Instant::now();
    let r = run(
        "flood_stdout",
        &limits(Duration::from_secs(15), 64 * 1024),
        &AtomicBool::new(false),
    );
    assert_eq!(r.unwrap_err(), HelmError::TooLarge);
    assert!(
        started.elapsed() < GENEROUS,
        "must stop at the cap, not drain 256 MiB ({:?})",
        started.elapsed()
    );
}

// ---- timeout / cancel ---------------------------------------------------------

#[test]
fn timeout_kills_and_reaps_the_child() {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let tick = std::env::temp_dir().join(format!("k8x-helm-tick-{}-{nanos}", std::process::id()));
    let _ = std::fs::remove_file(&tick);
    let started = Instant::now();
    let r = run_capped(
        &exe(),
        &child_args(),
        &child_env("hang", &[(TICK_VAR, tick.as_path())]),
        &limits(Duration::from_millis(500), 1024),
        &AtomicBool::new(false),
    );
    assert_eq!(r.unwrap_err(), HelmError::Timeout);
    assert!(started.elapsed() < GENEROUS, "took {:?}", started.elapsed());
    // The child must be dead: its tick file stops growing once we returned.
    let len1 = std::fs::metadata(&tick).map(|m| m.len()).unwrap_or(0);
    std::thread::sleep(Duration::from_millis(400));
    let len2 = std::fs::metadata(&tick).map(|m| m.len()).unwrap_or(0);
    let _ = std::fs::remove_file(&tick);
    assert!(len1 > 0, "the child never ran (stub?)");
    assert_eq!(len1, len2, "the child is still running after the timeout");
}

#[test]
fn cancel_flag_kills_the_child_promptly() {
    let cancel = AtomicBool::new(false);
    let started = Instant::now();
    let r = std::thread::scope(|scope| {
        scope.spawn(|| {
            std::thread::sleep(Duration::from_millis(250));
            cancel.store(true, Ordering::SeqCst);
        });
        run("hang", &limits(Duration::from_secs(30), 1024), &cancel)
    });
    assert_eq!(r.unwrap_err(), HelmError::Cancelled);
    assert!(
        started.elapsed() < GENEROUS,
        "cancel was not polled: {:?}",
        started.elapsed()
    );
}

#[test]
fn an_already_set_cancel_flag_returns_cancelled() {
    let started = Instant::now();
    let r = run(
        "hang",
        &limits(Duration::from_secs(30), 1024),
        &AtomicBool::new(true),
    );
    assert_eq!(r.unwrap_err(), HelmError::Cancelled);
    assert!(started.elapsed() < GENEROUS);
}

// ---- exit status, environment, cwd, stdin -------------------------------------

#[test]
fn nonzero_exit_is_ok_data_with_both_streams() {
    let out = run(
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
fn child_environment_is_exactly_the_given_one() {
    assert!(
        std::env::var_os("CARGO_MANIFEST_DIR").is_some(),
        "precondition: cargo sets CARGO_MANIFEST_DIR for tests"
    );
    let out = run(
        "print_env",
        &limits(Duration::from_secs(15), 1024 * 1024),
        &AtomicBool::new(false),
    )
    .expect("run");
    assert!(contains(&out.stdout, b"ENV:K8X_FAKE_HELM_MODE"));
    for inherited in [
        "CARGO_MANIFEST_DIR",
        "CARGO_PKG_NAME",
        "RUST_BACKTRACE",
        "CARGO_TARGET_DIR",
    ] {
        assert!(
            !contains(&out.stdout, format!("ENV:{inherited}\n").as_bytes()),
            "{inherited} leaked: the parent environment must be cleared first"
        );
    }
}

#[test]
fn child_runs_in_the_given_directory() {
    let dir = std::env::temp_dir().join(format!("k8x-helm-cwd-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("mkdir");
    let lim = RunLimits {
        timeout: Duration::from_secs(15),
        max_output_bytes: 1024 * 1024,
        cwd: dir.clone(),
    };
    let out = run("print_cwd", &lim, &AtomicBool::new(false)).expect("run");
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let line = text
        .lines()
        .find_map(|l| l.split_once("CWD:").map(|(_, rest)| rest))
        .unwrap_or("");
    let got = std::fs::canonicalize(line).unwrap_or_default();
    let want = std::fs::canonicalize(&dir).expect("canonicalize");
    let _ = std::fs::remove_dir(&dir);
    assert_eq!(got, want);
}

#[test]
fn stdin_is_null() {
    let out = run(
        "read_stdin",
        &limits(Duration::from_secs(15), 1024 * 1024),
        &AtomicBool::new(false),
    )
    .expect("a child reading stdin must see EOF immediately");
    assert!(contains(&out.stdout, b"STDIN:0"));
}

#[test]
fn a_missing_program_is_a_spawn_error_not_a_panic() {
    let missing = std::env::temp_dir().join("k8x-helm-definitely-not-here.exe");
    let r = run_capped(
        &missing,
        &[],
        &[],
        &limits(Duration::from_secs(5), 1024),
        &AtomicBool::new(false),
    );
    assert_eq!(r.unwrap_err(), HelmError::Spawn);
}

#[test]
fn debug_of_raw_output_never_prints_bytes() {
    let raw = RawOutput {
        stdout: b"TOPSECRET-STDOUT".to_vec(),
        stderr_head: b"TOPSECRET-STDERR".to_vec(),
        exit_ok: true,
    };
    let dbg = format!("{raw:?}");
    assert!(!dbg.contains("TOPSECRET"), "{dbg}");
}
