//! `k8x-kube` — Kubernetes client layer (PLAN §5.2, Zone A/B split).
//!
//! Implemented so far (OpenSpec changes):
//! - **CS-01**: [`kubeconfig`] — kubeconfig load/merge + context listing (Zone A).
//!
//! Planned modules (added by their own changes):
//! - `auth/` — exec credential plugins, token cache, OIDC (Zone A);
//! - `watch/` — watcher + reflector lifecycle (ADR-003);
//! - `stream/` — logs, exec, port-forward;
//! - `write/` — SSA apply, dry-run, diff, delete.
//!
//! Security invariants (DEV-WORKFLOW §4.2):
//! never log request bodies, tokens or Secret values; exec-plugin credentials
//! stay in memory and are zeroized; every stream has timeout + buffer caps.

pub mod kubeconfig;
