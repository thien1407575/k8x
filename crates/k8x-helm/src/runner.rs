//! Blocking capped runner over `std::process` (design §1.2; design-review A4,
//! A7). **Frozen stub (red).**

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use crate::{MAX_OUTPUT_BYTES, READ_TIMEOUT};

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
/// - a killed child is reaped; no thread outlives the call.
///
/// # Errors
/// [`HelmError`] token; a non-zero exit is `Ok` with `exit_ok == false`.
pub fn run_capped(
    _program: &Path,
    _args: &[OsString],
    _env: &[(OsString, OsString)],
    _limits: &RunLimits,
    _cancel: &AtomicBool,
) -> Result<RawOutput, HelmError> {
    // STUB (red).
    Err(HelmError::Spawn)
}
