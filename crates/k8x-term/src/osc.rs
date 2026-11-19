//! OSC 133 / 633 mark scanner (CS-30 slice 30-1, Zone B, design §3.2).
//!
//! An OBSERVER of the PTY byte stream: it takes `&[u8]` and returns marks; it
//! never returns, changes or drops terminal bytes. Every k8x mark ends with a
//! field `n=<nonce>` — marks without the session nonce are untrusted data
//! (`cat`, `kubectl logs`, a hostile pod) and are dropped and counted.
//! Never logs; `Debug` never prints the nonce or buffered bytes.

use std::fmt;

/// Bytes buffered for one OSC sequence; longer sequences are dropped.
pub const MAX_OSC_PAYLOAD: usize = 4096;
/// Nonce length bounds (`[A-Za-z0-9]` only).
pub const NONCE_MIN_LEN: usize = 16;
pub const NONCE_MAX_LEN: usize = 64;

/// The nonce is not `[A-Za-z0-9]{16,64}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NonceError;

/// Is `nonce` acceptable (`[A-Za-z0-9]{16,64}`)?
#[must_use]
pub fn valid_nonce(_nonce: &str) -> bool {
    // CS-30 [red] stub — implemented in slice 30-1.
    false
}

/// One trusted mark.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mark {
    /// `133;A`
    PromptStart,
    /// `133;B`
    InputStart,
    /// `133;C`
    OutputStart,
    /// `133;D[;<exit>]`
    CommandFinished { exit_code: Option<i32> },
    /// `633;E;<escaped command line>`
    CommandLine(String),
}

/// Stateful, chunk-boundary-safe scanner.
pub struct OscScanner {
    _private: (),
}

impl fmt::Debug for OscScanner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OscScanner").finish_non_exhaustive()
    }
}

impl OscScanner {
    /// # Errors
    /// [`NonceError`] when `nonce` is not `[A-Za-z0-9]{16,64}`.
    pub fn new(_nonce: &str) -> Result<Self, NonceError> {
        // CS-30 [red] stub — implemented in slice 30-1.
        Err(NonceError)
    }

    /// Feed one chunk; returns the trusted marks completed inside it.
    pub fn feed(&mut self, _bytes: &[u8]) -> Vec<Mark> {
        // CS-30 [red] stub — implemented in slice 30-1.
        Vec::new()
    }

    /// 133/633 payloads dropped for any reason (saturating).
    #[must_use]
    pub fn dropped_marks(&self) -> u32 {
        0
    }

    /// Bytes currently buffered for an unfinished sequence (≤ [`MAX_OSC_PAYLOAD`]).
    #[must_use]
    pub fn pending_bytes(&self) -> usize {
        0
    }
}
