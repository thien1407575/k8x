//! Credit-based flow control for Rust → webview streams (CS-15, Zone B).
//!
//! `tauri::ipc::Channel` has no backpressure of its own (ipc-contract §7.2):
//! the producer may only send while `outstanding = sent - acked` is below the
//! window; the UI acknowledges consumed bytes (`logs_ack`). Pure bookkeeping —
//! no tokio/tauri — so it is unit-testable here (k8x-app has no test targets,
//! tauri#14580).
//!
//! Contract (openspec/changes/cs-15-logs-viewer/design.md §Credit — frozen):
//! - `new(0)` is clamped to a window of 1 byte (never a dead stream);
//! - `can_send()` ⇔ `outstanding() < window()` — one batch may overshoot the
//!   window (the producer checks BEFORE sending, not per byte);
//! - `record_sent` / `ack` saturate (never panic, never wrap);
//! - `ack(bytes)` is **untrusted input** (webview): it applies at most
//!   `outstanding()` and returns the amount applied — over-acking can never
//!   grant credit beyond the window.

/// Sent/acked byte counters of one stream.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CreditWindow {
    window: u64,
    sent: u64,
    acked: u64,
}

impl CreditWindow {
    /// New window of `window` bytes (`0` → `1`).
    #[must_use]
    pub fn new(window: u64) -> Self {
        Self {
            window: window.max(1),
            sent: 0,
            acked: 0,
        }
    }

    /// Configured window in bytes (≥ 1).
    #[must_use]
    pub fn window(&self) -> u64 {
        self.window
    }

    /// Bytes sent but not yet acknowledged.
    #[must_use]
    pub fn outstanding(&self) -> u64 {
        self.sent.saturating_sub(self.acked)
    }

    /// True while `outstanding() < window()`.
    #[must_use]
    pub fn can_send(&self) -> bool {
        self.outstanding() < self.window
    }

    /// Account for a batch just sent (saturating).
    pub fn record_sent(&mut self, bytes: u64) {
        self.sent = self.sent.saturating_add(bytes);
    }

    /// Apply an acknowledgement; returns the bytes actually applied
    /// (`min(bytes, outstanding())`).
    pub fn ack(&mut self, bytes: u64) -> u64 {
        let applied = bytes.min(self.outstanding());
        self.acked = self.acked.saturating_add(applied);
        applied
    }
}
