//! Command detector (CS-30 slice 30-1, Zone B, design §3.2): trusted OSC marks
//! -> `Started` / `Finished` events for navigation commands only.
//!
//! Observer only: bytes in, events out; nothing is written anywhere. An
//! unsupported command, another program or a forged mark produces NO event.
//! Runs inline on the reader thread (D7): single pass, bounded state, no
//! panicking code path, never back-pressures the PTY.

use std::fmt;

use k8x_intent::{NavIntent, ParseOutcome, parse_command_line};

use crate::osc::{Mark, NonceError, OscScanner};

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
    scanner: OscScanner,
    /// Latest trusted `633;E` line; `133;A` clears it, `133;C` consumes it.
    pending_line: Option<String>,
    /// The `Started` id still awaiting its `133;D` (one foreground command).
    running: Option<u32>,
    next_id: u32,
}

impl fmt::Debug for CommandDetector {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CommandDetector").finish_non_exhaustive()
    }
}

impl CommandDetector {
    /// # Errors
    /// [`NonceError`] when `nonce` is not `[A-Za-z0-9]{16,64}`.
    pub fn new(nonce: &str) -> Result<Self, NonceError> {
        Ok(Self {
            scanner: OscScanner::new(nonce)?,
            pending_line: None,
            running: None,
            next_id: 1,
        })
    }

    /// Feed one chunk of PTY output.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<DetectorEvent> {
        let mut events = Vec::new();
        for mark in self.scanner.feed(bytes) {
            match mark {
                Mark::PromptStart => self.pending_line = None,
                Mark::InputStart => {}
                Mark::CommandLine(line) => self.pending_line = Some(line),
                Mark::OutputStart => {
                    let Some(line) = self.pending_line.take() else {
                        continue;
                    };
                    if let ParseOutcome::Navigate(intent) = parse_command_line(&line) {
                        let id = self.next_id;
                        self.next_id = self.next_id.saturating_add(1);
                        self.running = Some(id);
                        events.push(DetectorEvent::Started { id, intent });
                    }
                }
                Mark::CommandFinished { exit_code } => {
                    if let Some(id) = self.running.take() {
                        events.push(DetectorEvent::Finished { id, exit_code });
                    }
                }
            }
        }
        events
    }

    /// 133/633 payloads dropped for any reason (saturating).
    #[must_use]
    pub fn dropped_marks(&self) -> u32 {
        self.scanner.dropped_marks()
    }
}
