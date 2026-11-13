//! Pin status of a terminal + loss detection (CS-10a, MUST 8; design.md §3.2).
//!
//! The pin is best-effort (DECISIONS #35). Read-back values are validated by
//! `k8x_kube::kubeconfig::overlay::read_overlay_pin` and are only REFLECTED
//! in the UI — never app/window/agent state (#29/#34).
//!
//! STUB (`[red]` commit): placeholder bodies; wire shapes frozen.

use std::path::PathBuf;

use k8x_kube::kubeconfig::overlay::OverlayRead;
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
pub fn classify_pin(
    _pinned_context: &str,
    _pinned_namespace: Option<&str>,
    _observed: &OverlayRead,
) -> PinStatus {
    PinStatus::Applied
}

/// Polls one overlay; reports only status CHANGES.
#[derive(Debug)]
pub struct PinMonitor {
    path: PathBuf,
    context: String,
    namespace: Option<String>,
    last: PinStatus,
}

impl PinMonitor {
    /// Starts in [`PinStatus::Applied`].
    pub fn new(path: PathBuf, pinned_context: String, pinned_namespace: Option<String>) -> Self {
        Self {
            path,
            context: pinned_context,
            namespace: pinned_namespace,
            last: PinStatus::Applied,
        }
    }

    /// Last reported status.
    pub fn status(&self) -> &PinStatus {
        &self.last
    }

    /// `Some(new)` only when the status changed since the last poll.
    pub fn poll(&mut self) -> Option<PinStatus> {
        let _ = (&self.path, &self.context, &self.namespace);
        None
    }
}
