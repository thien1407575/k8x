//! Blocking capped runner over `std::process` (design §1.2; design-review A4,
//! A7).

use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

use crate::{MAX_OUTPUT_BYTES, MAX_STDERR_DRAIN_BYTES, READ_TIMEOUT};

/// Main-loop poll interval (cancel / timeout / overflow / exit).
const POLL: Duration = Duration::from_millis(20);
/// How long a reader thread may take to hit EOF once the child is gone. A
/// grandchild that inherited the pipe can keep it open; the reader is then
/// abandoned (it exits when the pipe closes) instead of hanging the call.
const READER_GRACE: Duration = Duration::from_secs(2);
/// Read chunk size.
const CHUNK: usize = 64 * 1024;

/// Failure tokens of the runner (no text: nothing from the child is carried).
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum HelmError {
    #[error("helm could not be started")]
    Spawn,
    #[error("helm timed out")]
    Timeout,
    #[error("helm output too large")]
    TooLarge,
    #[error("helm cancelled")]
    Cancelled,
    #[error("helm i/o failed")]
    Io,
}

/// Per-run caps.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunLimits {
    /// Hard wall-clock limit; the child is killed on expiry.
    pub timeout: Duration,
    /// Most stdout bytes kept; one more ⇒ kill + [`HelmError::TooLarge`].
    pub max_output_bytes: usize,
    /// Working directory of the child (an empty per-user temp dir).
    pub cwd: PathBuf,
}

impl RunLimits {
    /// Reads: [`READ_TIMEOUT`], [`MAX_OUTPUT_BYTES`].
    #[must_use]
    pub fn read(cwd: PathBuf) -> Self {
        Self {
            timeout: READ_TIMEOUT,
            max_output_bytes: MAX_OUTPUT_BYTES,
            cwd,
        }
    }

    /// Mutations: [`crate::MUTATE_TIMEOUT`], [`MAX_OUTPUT_BYTES`].
    #[must_use]
    pub fn mutate(cwd: PathBuf) -> Self {
        Self {
            timeout: crate::MUTATE_TIMEOUT,
            max_output_bytes: MAX_OUTPUT_BYTES,
            cwd,
        }
    }
}

/// What a finished child left behind. Manual `Debug`: lengths only.
#[derive(Clone, PartialEq, Eq)]
pub struct RawOutput {
    pub stdout: Vec<u8>,
    /// First [`crate::MAX_STDERR_DRAIN_BYTES`] of stderr, for classification
    /// only — never returned to the webview, never logged.
    pub stderr_head: Vec<u8>,
    /// Exit status 0.
    pub exit_ok: bool,
}

impl std::fmt::Debug for RawOutput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RawOutput")
            .field("stdout_bytes", &self.stdout.len())
            .field("stderr_head_bytes", &self.stderr_head.len())
            .field("exit_ok", &self.exit_ok)
            .finish()
    }
}

/// Read stdout up to `cap`; one byte more sets `overflow` and stops reading
/// (the main loop then kills the child).
fn read_stdout(mut pipe: impl Read, cap: usize, overflow: &AtomicBool) -> Result<Vec<u8>, HelmError> {
    let mut out: Vec<u8> = Vec::new();
    let mut buf = vec![0u8; CHUNK];
    loop {
        let n = match pipe.read(&mut buf) {
            Ok(0) => return Ok(out),
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(HelmError::Io),
        };
        if out.len().saturating_add(n) > cap {
            overflow.store(true, Ordering::SeqCst);
            return Err(HelmError::TooLarge);
        }
        out.extend_from_slice(buf.get(..n).unwrap_or_default());
    }
}

/// Keep the first [`MAX_STDERR_DRAIN_BYTES`] of stderr, drain the rest to EOF.
fn read_stderr(mut pipe: impl Read) -> Result<Vec<u8>, HelmError> {
    let mut head: Vec<u8> = Vec::new();
    let mut buf = vec![0u8; CHUNK];
    loop {
        let n = match pipe.read(&mut buf) {
            Ok(0) => return Ok(head),
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(HelmError::Io),
        };
        let room = MAX_STDERR_DRAIN_BYTES.saturating_sub(head.len());
        let keep = n.min(room);
        head.extend_from_slice(buf.get(..keep).unwrap_or_default());
    }
}

/// Kill + reap; errors are ignored (the child may have exited already).
fn kill_and_reap(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

/// Wait (bounded) for a reader's result.
fn collect<T>(rx: &Receiver<Result<T, HelmError>>) -> Result<T, HelmError> {
    rx.recv_timeout(READER_GRACE).unwrap_or(Err(HelmError::Io))
}

/// Run `program args…` with EXACTLY `env` (the child environment is cleared
/// first, then `env` is set — scrubbing is the caller's job via
/// `scrub_env`), stdin null, `limits.cwd` as cwd, no shell.
///
/// - stdout and stderr are drained CONCURRENTLY (a child filling one pipe
///   while the other is unread must not deadlock);
/// - stderr keeps the first [`crate::MAX_STDERR_DRAIN_BYTES`] and discards the
///   rest to EOF;
/// - stdout over `limits.max_output_bytes` ⇒ child killed, `TooLarge`;
/// - `limits.timeout` ⇒ child killed, `Timeout`;
/// - `cancel` observed set ⇒ child killed, `Cancelled` (polled ≤ every 50 ms);
/// - a killed child is reaped; no thread outlives the call (bounded: a reader
///   whose pipe a grandchild still holds open is abandoned after a grace
///   period and ends when that pipe closes).
///
/// # Errors
/// [`HelmError`] token; a non-zero exit is `Ok` with `exit_ok == false`.
pub fn run_capped(
    program: &Path,
    args: &[OsString],
    env: &[(OsString, OsString)],
    limits: &RunLimits,
    cancel: &AtomicBool,
) -> Result<RawOutput, HelmError> {
    if cancel.load(Ordering::SeqCst) {
        return Err(HelmError::Cancelled);
    }
    let mut command = Command::new(program);
    command
        .args(args)
        .env_clear()
        .envs(env.iter().map(|(k, v)| (k, v)))
        .current_dir(&limits.cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|_| HelmError::Spawn)?;
    let (Some(stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
        kill_and_reap(&mut child);
        return Err(HelmError::Io);
    };

    let overflow = Arc::new(AtomicBool::new(false));
    let (out_tx, out_rx) = mpsc::channel();
    let (err_tx, err_rx) = mpsc::channel();
    let cap = limits.max_output_bytes;
    let flag = Arc::clone(&overflow);
    let spawned_out = std::thread::Builder::new()
        .name("k8x-helm-stdout".to_owned())
        .spawn(move || {
            let _ = out_tx.send(read_stdout(stdout, cap, &flag));
        });
    let spawned_err = std::thread::Builder::new()
        .name("k8x-helm-stderr".to_owned())
        .spawn(move || {
            let _ = err_tx.send(read_stderr(stderr));
        });
    if spawned_out.is_err() || spawned_err.is_err() {
        kill_and_reap(&mut child);
        return Err(HelmError::Io);
    }

    let started = Instant::now();
    let status = loop {
        if overflow.load(Ordering::SeqCst) {
            kill_and_reap(&mut child);
            return Err(HelmError::TooLarge);
        }
        if cancel.load(Ordering::SeqCst) {
            kill_and_reap(&mut child);
            return Err(HelmError::Cancelled);
        }
        if started.elapsed() >= limits.timeout {
            kill_and_reap(&mut child);
            return Err(HelmError::Timeout);
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => std::thread::sleep(POLL),
            Err(_) => {
                kill_and_reap(&mut child);
                return Err(HelmError::Io);
            }
        }
    };

    let stdout = collect(&out_rx)?;
    let stderr_head = collect(&err_rx)?;
    Ok(RawOutput {
        stdout,
        stderr_head,
        exit_ok: status.success(),
    })
}
