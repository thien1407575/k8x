//! Pure detection pump (CS-30 30-2, design D7/D10).
//!
//! Bytes in → the SAME bytes out (concatenated `Output` is byte-identical to
//! the input), plus `Detected` / `Finished` items. A chunk containing a valid
//! `133;C` mark is split: `Output(prefix incl. the mark)`, `Detected`,
//! `Output(rest)`. Detected intents that fail wire validation (G1 M7) are
//! dropped (no item) while the bytes still pass through.
//!
//! The detector is fed one byte at a time so an event is emitted exactly
//! between the last byte of its mark and the first byte after it, regardless
//! of chunk boundaries. Output bytes accumulate in `pending` and flush as one
//! `Output` item right before each event (and at the end of a feed), so the
//! concatenation of all `Output` items is the input, in order.

use crate::detector::{CommandDetector, DetectorEvent};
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
    detector: CommandDetector,
    /// Input bytes not yet emitted as `Output` (flushed before each event).
    pending: Vec<u8>,
    /// The id of the last emitted `Detected` still awaiting its `Finished`.
    last_detected: Option<u32>,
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
        Ok(Self {
            detector: CommandDetector::new(nonce)?,
            pending: Vec::new(),
            last_detected: None,
        })
    }

    /// Feed one chunk of PTY bytes.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<PumpItem> {
        let mut items = Vec::new();
        for &b in bytes {
            self.pending.push(b);
            for event in self.detector.feed(std::slice::from_ref(&b)) {
                match event {
                    DetectorEvent::Started { id, intent } => {
                        // G1 M7: an intent that fails wire validation produces
                        // no item — its bytes still flow through untouched.
                        if let Some(intent) = DetectedIntent::try_from_intent(&intent) {
                            self.flush(&mut items);
                            items.push(PumpItem::Detected { id, intent });
                            self.last_detected = Some(id);
                        }
                    }
                    DetectorEvent::Finished { id, exit_code } => {
                        // Only a command we actually surfaced can finish.
                        if self.last_detected == Some(id) {
                            self.flush(&mut items);
                            items.push(PumpItem::Finished { id, exit_code });
                            self.last_detected = None;
                        }
                    }
                }
            }
        }
        self.flush(&mut items);
        items
    }

    /// Emit the accumulated bytes (if any) as one `Output` item.
    fn flush(&mut self, items: &mut Vec<PumpItem>) {
        if !self.pending.is_empty() {
            items.push(PumpItem::Output(std::mem::take(&mut self.pending)));
        }
    }

    /// Dropped 133/633 marks so far (saturating). Never logged.
    #[must_use]
    pub fn dropped_marks(&self) -> u32 {
        self.detector.dropped_marks()
    }
}
