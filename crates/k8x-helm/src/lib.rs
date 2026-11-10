//! `k8x-helm` — Helm operations (PLAN §5, P2).
//!
//! P0 skeleton. Strategy per PLAN: shell out to the `helm` CLI first
//! (args array, never string interpolation — DEV-WORKFLOW §4.2),
//! behind this crate's API so it can be swapped for a native impl later.
