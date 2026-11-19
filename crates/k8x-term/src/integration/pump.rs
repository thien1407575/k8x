//! Pure detection pump (CS-30 30-2, design D7/D10). FROZEN STUBS.
//!
//! Bytes in → the SAME bytes out (concatenated `Output` is byte-identical to
//! the input), plus `Detected` / `Finished` items. A chunk containing a valid
//! `133;C` mark is split: `Output(prefix incl. the mark)`, `Detected`,
//! `Output(rest)`. Detected intents that fail wire validation (G1 M7) are
//! dropped (no item) while the bytes still pass through.

use crate::osc::NonceError;
use crate::wire::DetectedIntent;

/// One item for the session reader to forward in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PumpItem {
    Output(Vec<u8>),
    Detected { id: u32, intent: DetectedIntent },
    Finished { id: u32, exit_code: Option<i32> },
}

/// Stateful, chunk-boundary-safe pump (wraps `CommandDetector`).
pub struct DetectionPump {
    _private: (),
}

impl std::fmt::Debug for DetectionPump {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DetectionPump").finish_non_exhaustive()
    }
}

impl DetectionPump {
    /// # Errors
    /// [`NonceError`] when `nonce` is not `[A-Za-z0-9]{16,64}`.
    pub fn new(nonce: &str) -> Result<Self, NonceError> {
        if !crate::osc::valid_nonce(nonce) {
            return Err(NonceError);
        }
        Ok(Self { _private: () })
    }

    /// Feed one chunk of PTY bytes.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<PumpItem> {
        if bytes.is_empty() {
            return Vec::new();
        }
        vec![PumpItem::Output(bytes.to_vec())] // placeholder: no detection
    }

    /// Dropped 133/633 marks so far (saturating). Never logged.
    #[must_use]
    pub fn dropped_marks(&self) -> u32 {
        0
    }
}
