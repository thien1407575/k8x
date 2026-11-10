//! Risk classification for every action/tool (PLAN §5.1, ADR-005).
//!
//! The policy engine (`k8x-agent`, Zone A) decides based on this; UI friction
//! scales with it (PRINCIPLES D5): ReadOnly → none, Mutating → confirm,
//! Destructive → typed-name confirm + blast radius + dry-run diff.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Risk {
    /// Cannot change cluster state (get/list/watch/logs/describe/explain).
    ReadOnly,
    /// Changes cluster state, recoverable (scale, rollout restart, apply, patch).
    Mutating,
    /// Hard to reverse or high blast radius (delete, drain, force apply, exec into pod).
    Destructive,
}

impl Risk {
    /// True when an action may change cluster state (needs policy evaluation).
    #[must_use]
    pub fn is_write(self) -> bool {
        !matches!(self, Risk::ReadOnly)
    }

    /// Ordering helper: higher = more dangerous.
    #[must_use]
    pub fn level(self) -> u8 {
        match self {
            Risk::ReadOnly => 0,
            Risk::Mutating => 1,
            Risk::Destructive => 2,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_writes_are_flagged() {
        assert!(!Risk::ReadOnly.is_write());
        assert!(Risk::Mutating.is_write());
        assert!(Risk::Destructive.is_write());
    }

    #[test]
    fn levels_are_ordered() {
        assert!(Risk::ReadOnly.level() < Risk::Mutating.level());
        assert!(Risk::Mutating.level() < Risk::Destructive.level());
    }
}
