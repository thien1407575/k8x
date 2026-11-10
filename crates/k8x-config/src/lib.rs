//! `k8x-config` — the settings engine (ADR-008 layer 1, Zone A).
//!
//! Responsibilities (PLAN §5, ARCHITECTURE §7):
//! - parse **JSONC** (comments + trailing commas) user config files;
//! - merge precedence layers `Default → User → Cluster → Workspace → Cli` (C7);
//! - answer "which layer did this value come from" (`source_of`) for the Settings UI;
//! - **preserve comments** when writing values back from the Settings UI
//!   (P0 spike — DECISIONS/ARCHITECTURE §11).
//!
//! Known spike limitations (to be lifted in P1 changes):
//! - `set_path_preserve` replaces existing leaf values and appends new keys to
//!   *existing* objects only; it does not create intermediate objects;
//! - inserted values are serialized compact (no per-node formatting options).

pub mod error;
pub mod jsonc;
pub mod layered;

pub use error::ConfigError;
pub use jsonc::{load_jsonc, set_path_preserve};
pub use layered::{LayeredConfig, Source};
