//! Command detector (CS-30 slice 30-1, Zone B, design §3.2): trusted OSC marks
//! -> `Started` / `Finished` events for navigation commands only.
//!
//! Observer only: bytes in, events out; nothing is written anywhere. An
//! unsupported command, another program or a forged mark produces NO event.

use std::fmt;

use k8x_intent::NavIntent;

use crate::osc::NonceError;

/// Event of one detected command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DetectorEvent {
    /// Output of a navigation command begins (`id` = 1, 2, … per detector).
    Started { id: u32, intent: NavIntent },
    /// The command with this `id` finished.
    Finished { id: u32, exit_code: Option<i32> },
}

/// Marks -> events state machine.
pub struct CommandDetector {
    _private: (),
}

impl fmt::Debug for CommandDetector {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CommandDetector").finish_non_exhaustive()
    }
}

impl CommandDetector {
    /// # Errors
    /// [`NonceError`] when `nonce` is not `[A-Za-z0-9]{16,64}`.
    pub fn new(_nonce: &str) -> Result<Self, NonceError> {
        // CS-30 [red] stub — implemented in slice 30-1.
        Err(NonceError)
    }

    /// Feed one chunk of PTY output.
    pub fn feed(&mut self, _bytes: &[u8]) -> Vec<DetectorEvent> {
        // CS-30 [red] stub — implemented in slice 30-1.
        Vec::new()
    }

    /// 133/633 payloads dropped for any reason (saturating).
    #[must_use]
    pub fn dropped_marks(&self) -> u32 {
        0
    }
}
