//! Pin status of a terminal + loss detection (CS-10a, MUST 8; design.md §3.2).
//!
//! The pin is best-effort (DECISIONS #35). Read-back values are validated by
//! `k8x_kube::kubeconfig::overlay::read_overlay_pin` and are only REFLECTED
//! in the UI — never app/window/agent state (#29/#34).
//!
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use k8x_kube::kubeconfig::overlay::{OverlayRead, read_overlay_pin};
use serde::Serialize;

/// Wire: `{"state":"applied"}` | `{"state":"lost","reason":{…}}` |
/// `{"state":"notApplied","reason":{…}}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum PinStatus {
    /// Overlay present, current-context and namespace equal the pin.
    Applied,
    /// The pin was applied and is no longer in effect.
    Lost { reason: PinLossReason },
    /// The pin could not be applied at all.
    NotApplied { reason: NotAppliedReason },
}

/// Why an applied pin is no longer in effect. Wire tag `kind`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum PinLossReason {
    OverlayRemoved,
    OverlayUnreadable,
    CurrentContextEmpty,
    /// `use-context` / namespace change inside the terminal (reflected only).
    Switched {
        context: String,
        namespace: Option<String>,
    },
}

/// Why the pin was never applied. Wire tag `kind`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum NotAppliedReason {
    WslShell,
}

/// Pure classification (design.md §3.2).
///
/// Missing ⇒ `Lost(OverlayRemoved)`; Unreadable ⇒ `Lost(OverlayUnreadable)`;
/// no current-context ⇒ `Lost(CurrentContextEmpty)`; a different context or
/// namespace ⇒ `Lost(Switched{…})` (reflected only, never app state); else
/// `Applied`.
pub fn classify_pin(
    pinned_context: &str,
    pinned_namespace: Option<&str>,
    observed: &OverlayRead,
) -> PinStatus {
    match observed {
        OverlayRead::Missing => PinStatus::Lost {
            reason: PinLossReason::OverlayRemoved,
        },
        OverlayRead::Unreadable => PinStatus::Lost {
            reason: PinLossReason::OverlayUnreadable,
        },
        OverlayRead::Pin(pin) => {
            let Some(context) = &pin.current_context else {
                return PinStatus::Lost {
                    reason: PinLossReason::CurrentContextEmpty,
                };
            };
            if context == pinned_context && pin.namespace.as_deref() == pinned_namespace {
                PinStatus::Applied
            } else {
                PinStatus::Lost {
                    reason: PinLossReason::Switched {
                        context: context.clone(),
                        namespace: pin.namespace.clone(),
                    },
                }
            }
        }
    }
}

/// Max time one overlay read-back may take (security review Z4). A path
/// swapped to a FIFO can block `read_overlay_pin`'s open forever; a timeout
/// counts as [`OverlayRead::Unreadable`] (pin lost) so the session keeps
/// working. Reads run on a dedicated worker thread — never on the async
/// runtime — and are single-flight per session: while one read is blocked,
/// polls report `Unreadable` without queueing another read.
const PIN_READ_TIMEOUT: Duration = Duration::from_secs(2);

/// Polls one overlay; reports only status CHANGES.
#[derive(Debug)]
pub struct PinMonitor {
    context: String,
    namespace: Option<String>,
    last: PinStatus,
    /// Read-back worker (Z4), spawned with the monitor.
    reader: PinReader,
}

impl PinMonitor {
    /// Starts in [`PinStatus::Applied`].
    pub fn new(path: PathBuf, pinned_context: String, pinned_namespace: Option<String>) -> Self {
        Self {
            context: pinned_context,
            namespace: pinned_namespace,
            last: PinStatus::Applied,
            reader: PinReader::new(path),
        }
    }

    /// Last reported status.
    pub fn status(&self) -> &PinStatus {
        &self.last
    }

    /// `Some(new)` only when the status changed since the last poll.
    /// The read-back runs off the async runtime with a timeout (Z4).
    pub fn poll(&mut self) -> Option<PinStatus> {
        let observed = self.reader.read();
        let status = classify_pin(&self.context, self.namespace.as_deref(), &observed);
        if status != self.last {
            self.last = status.clone();
            Some(status)
        } else {
            None
        }
    }
}

/// One read-back worker per monitor (Z4). The worker performs the overlay
/// read on request; the monitor waits at most `timeout` for the answer, so a
/// blocked read (FIFO swap) surfaces as `Unreadable` instead of hanging the
/// pin thread — and the waiter that joins it before removing the overlay.
#[derive(Debug)]
struct PinReader {
    request: mpsc::Sender<()>,
    result: mpsc::Receiver<OverlayRead>,
    timeout: Duration,
    /// A read is outstanding (timed out; the worker may still be blocked).
    /// Single-flight (Z4): no new request is sent until its answer arrives,
    /// so a blocked FIFO never piles up reads.
    in_flight: bool,
}

impl PinReader {
    fn new(path: PathBuf) -> Self {
        Self::with_read_fn(path, PIN_READ_TIMEOUT, read_overlay_pin)
    }

    /// `read` runs on the worker thread. If the thread cannot be spawned the
    /// channels disconnect and every read fails closed to `Unreadable`.
    fn with_read_fn<F>(path: PathBuf, timeout: Duration, read: F) -> Self
    where
        F: Fn(&Path) -> OverlayRead + Send + 'static,
    {
        let (request, req_rx) = mpsc::channel();
        let (res_tx, result) = mpsc::channel();
        let _ = std::thread::Builder::new()
            .name("k8x-pin-read".to_owned())
            .spawn(move || {
                while req_rx.recv().is_ok() {
                    if res_tx.send(read(&path)).is_err() {
                        break;
                    }
                }
            });
        Self {
            request,
            result,
            timeout,
            in_flight: false,
        }
    }

    /// One read-back, bounded by `timeout`; a timeout is `Unreadable`.
    /// Single-flight: while a previous read is still outstanding, do NOT send
    /// another request — just report `Unreadable` until the answer arrives.
    fn read(&mut self) -> OverlayRead {
        if self.in_flight {
            // A read is already blocked in the worker. Never queue another.
            return match self.result.try_recv() {
                Ok(read) => {
                    self.in_flight = false;
                    read
                }
                Err(mpsc::TryRecvError::Empty) => OverlayRead::Unreadable,
                Err(mpsc::TryRecvError::Disconnected) => {
                    self.in_flight = false;
                    OverlayRead::Unreadable
                }
            };
        }
        if self.request.send(()).is_err() {
            return OverlayRead::Unreadable;
        }
        match self.result.recv_timeout(self.timeout) {
            Ok(read) => read,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                // The worker may be blocked on a FIFO open. Mark the read
                // outstanding so subsequent polls do not pile up reads.
                self.in_flight = true;
                OverlayRead::Unreadable
            }
            // Worker gone: pin lost, never hang.
            Err(mpsc::RecvTimeoutError::Disconnected) => OverlayRead::Unreadable,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Instant;

    /// Z4: a blocked read-back times out ⇒ `Unreadable` (pin lost), and reads
    /// are single-flight: while one read is blocked, further polls must NOT
    /// queue additional reads (a swapped FIFO must never pile up reads).
    #[test]
    fn blocked_pin_read_times_out_and_stays_single_flight() {
        let calls = Arc::new(AtomicUsize::new(0));
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let counted = Arc::clone(&calls);
        let mut reader =
            PinReader::with_read_fn(PathBuf::from("unused"), Duration::from_millis(50), move |_path| {
                counted.fetch_add(1, Ordering::SeqCst);
                // Block like a FIFO-swapped overlay until released.
                let _ = release_rx.recv();
                OverlayRead::Missing
            });

        // Blocked read ⇒ timeout ⇒ Unreadable; further polls stay Unreadable.
        assert_eq!(reader.read(), OverlayRead::Unreadable);
        assert_eq!(reader.read(), OverlayRead::Unreadable);
        assert_eq!(calls.load(Ordering::SeqCst), 1, "one blocked read");

        // Release the blocked read. Single-flight: no queued follow-up reads
        // may run afterwards (the worker goes idle, not through a queue).
        drop(release_tx);
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(
            calls.load(Ordering::SeqCst),
            1,
            "blocked polls must not queue more reads (single-flight)"
        );

        // The late answer is consumed; a fresh poll issues a new read.
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut observed = OverlayRead::Unreadable;
        while Instant::now() < deadline {
            observed = reader.read();
            if observed == OverlayRead::Missing {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(observed, OverlayRead::Missing, "late answer recovered");
        assert_eq!(reader.read(), OverlayRead::Missing, "fresh read works");
        assert_eq!(calls.load(Ordering::SeqCst), 2, "new read after recovery");
    }
}
