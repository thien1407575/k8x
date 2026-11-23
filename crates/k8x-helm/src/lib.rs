//! `k8x-helm` — Helm operations (PLAN §5, P2; CS-33 slice 33-2b, Zone B).
//!
//! Types, constants and signatures are the contract pinned by
//! `crates/k8x-helm/tests/*.rs` (frozen). Design:
//! `openspec/changes/cs-33-helm-topology/design.md` §1 (+ the frozen argv table
//! §1.3a) and `design-review.md` A1–A10 (binding).
//!
//! Strategy: spawn the user's `helm` with a closed argv template (never a
//! shell), a scrubbed environment, capped output and a hard timeout. Helm's own
//! output is decoded into typed rows or masked; stderr is classified, never
//! returned or logged.

mod argv;
mod decode;
mod env;
mod mask;
mod runner;
mod session;

use std::time::Duration;

use k8x_core::K8xError;
use serde::{Deserialize, Serialize};

pub use argv::{build_argv, locate_helm, parse_version};
pub use decode::{
    HelmUnavailableReason, ReleaseSummary, RevisionRow, classify_failure, hint, parse_history, parse_list,
};
pub use env::{HELM_KUBECONFIG_RELATIVE_HINT, pin_default_kubeconfig, scrub_env};
pub use mask::{
    ImpactSummary, MaskedManifest, UNPARSED_PLACEHOLDER, VALUE_MASK, ValuesDetail, mask_manifest,
    mask_values, summarize_manifest,
};
pub use runner::{HelmError, RawOutput, RunLimits, cached_program, run_capped, run_capped_mutation};
pub use session::{
    HelmAction, HelmCommand, HelmGateError, HelmLimits, HelmOwner, HelmPlan, HelmReadSlots, HelmSession,
    HelmSlots, ReadSlotGuard, SlotGuard,
};

/// Most bytes of helm stdout (over ⇒ kill + [`HelmError::TooLarge`]).
pub const MAX_OUTPUT_BYTES: usize = 8 * 1024 * 1024;
/// Stderr bytes kept (the head, for classification); the rest is drained and dropped.
pub const MAX_STDERR_DRAIN_BYTES: usize = 64 * 1024;
pub const READ_TIMEOUT: Duration = Duration::from_secs(20);
pub const MUTATE_TIMEOUT: Duration = Duration::from_secs(120);
/// `helm list --max`.
pub const MAX_RELEASES: usize = 500;
/// `helm history --max`.
pub const MAX_HISTORY: usize = 256;
/// Helm MUTATION processes app-wide (≤ 1 per window).
pub const MAX_CONCURRENT: usize = 2;
/// Helm READ processes app-wide (G2-33-2b MED-1; separate from the mutation
/// slots so a read never blocks an approved mutation).
pub const MAX_CONCURRENT_READS: usize = 4;
/// Helm READ processes per window.
pub const MAX_READS_PER_WINDOW: usize = 2;
pub const TICKET_TTL: Duration = Duration::from_secs(120);
pub const TICKETS_PER_WINDOW_CAP: usize = 4;
pub const TICKETS_CAP: usize = 16;
/// `--timeout=` of a mutation: [`MUTATE_TIMEOUT`] − 15 s (design-review A4).
pub const HELM_MUTATE_FLAG_TIMEOUT_SECS: u64 = 105;

/// A release in a namespace. Untrusted (IPC).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReleaseRef {
    pub namespace: String,
    pub name: String,
}

impl ReleaseRef {
    /// Namespace: lowercase RFC 1123 label ≤ 63. Release name: Helm's rule —
    /// lowercase RFC 1123 subdomain, ≤ 53 chars, never a leading `-`.
    ///
    /// # Errors
    /// `IpcValidation` whose text contains `namespace` / `release` and NEVER
    /// the offending value (not even an escaped preview).
    pub fn validate(&self) -> Result<(), K8xError> {
        argv::validate_release(self)
    }
}

/// One Helm invocation (closed set; no free-form flags).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HelmOp {
    /// `None` ⇒ `--all-namespaces`.
    List {
        namespace: Option<String>,
    },
    History(ReleaseRef),
    GetValues {
        release: ReleaseRef,
        revision: Option<u32>,
        all: bool,
    },
    GetManifest {
        release: ReleaseRef,
        revision: Option<u32>,
    },
    Rollback {
        release: ReleaseRef,
        revision: u32,
    },
    Uninstall(ReleaseRef),
    Version,
}
