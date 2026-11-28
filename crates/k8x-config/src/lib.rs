//! `k8x-config` — the settings engine (ADR-008 layer 1, Zone A).
//!
//! Responsibilities (PLAN §5, ARCHITECTURE §7):
//! - parse **JSONC** (comments + trailing commas) user config files;
//! - merge precedence layers `Default → User → Cluster → Workspace → Cli` (C7);
//! - answer "which layer did this value come from" (`source_of`) for the Settings UI;
//! - **preserve comments** when writing values back from the Settings UI
//!   (P0 spike — DECISIONS/ARCHITECTURE §11).
//!
//! - CS-31a: the `layout.json` byte store ([`layout_store`] — no schema, no key
//!   parameter; bounded reads, atomic capped owner-only writes).
//! - CS-37: the safe cluster flag ([`safe_cluster`] — `safeCluster.*` keys,
//!   token detector, pure write guard, audit record).
//! - CS-07: the typed L1 settings store ([`settings`] — `settings.json`,
//!   closed flat key set, atomic owner-only writes, tolerant load).
//! - CS-36: extra kubeconfig sources ([`kubeconfig_sources`] — the
//!   `kubeconfig.extraSources` root key, lexical path rules) and the per-file
//!   kubeconfig trust store ([`kubeconfig_trust`] — its own owner-only file).
//!
//! Known spike limitations (to be lifted in P1 changes):
//! - `set_path_preserve` replaces existing leaf values and appends new keys to
//!   *existing* objects only; it does not create intermediate objects
//!   (CS-07 settings use flat root keys, so they never need one);
//! - inserted values are serialized compact (no per-node formatting options).

pub mod error;
pub mod jsonc;
pub mod kubeconfig_sources;
pub mod kubeconfig_trust;
pub mod layered;
pub mod layout_store;
pub mod safe_cluster;
pub mod settings;

pub use error::ConfigError;
pub use jsonc::{load_jsonc, remove_key_preserve, set_path_preserve};
pub use layered::{LayeredConfig, Source};
