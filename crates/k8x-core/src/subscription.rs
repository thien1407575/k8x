//! Subscription registry (CS-06, Zone B) — pure bookkeeping for Rust-owned
//! streams (watch now; logs/exec sessions may reuse it later).
//!
//! Generic over the handle type `H` (k8x-app stores the task abort handle)
//! so it stays free of tokio/tauri and is unit-testable here (k8x-app has no
//! test targets — tauri#14580).
//!
//! Contract (openspec/changes/cs-06-live-table/design.md §Registry):
//! - ids are opaque strings, unique for the registry's lifetime (never reused);
//! - at most `per_cluster_cap` live subscriptions per cluster
//!   (cap reached → `K8xError::IpcValidation` naming the cluster and the cap);
//! - `remove` is idempotent (unknown id → `None`);
//! - `remove_by_cluster` returns every handle of that cluster (disconnect).
//!
//! STUB (red commit): bodies are placeholders — the implementer fills them in.

use crate::K8xError;

#[derive(Debug)]
pub struct SubscriptionRegistry<H> {
    per_cluster_cap: usize,
    _handles: Vec<H>,
}

impl<H> SubscriptionRegistry<H> {
    #[must_use]
    pub fn new(per_cluster_cap: usize) -> Self {
        Self {
            per_cluster_cap,
            _handles: Vec::new(),
        }
    }

    /// Register a handle for `cluster_id`; returns the new subscription id.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] when `cluster_id` already has
    /// `per_cluster_cap` subscriptions.
    pub fn insert(&mut self, cluster_id: &str, handle: H) -> Result<String, K8xError> {
        let _ = (cluster_id, handle, self.per_cluster_cap);
        Err(K8xError::IpcValidation("not implemented (CS-06 stub)".to_owned()))
    }

    /// Remove one subscription (idempotent).
    pub fn remove(&mut self, subscription_id: &str) -> Option<H> {
        let _ = subscription_id;
        None
    }

    /// Remove every subscription of a cluster (on disconnect).
    pub fn remove_by_cluster(&mut self, cluster_id: &str) -> Vec<H> {
        let _ = cluster_id;
        Vec::new()
    }

    /// Cluster owning a subscription.
    #[must_use]
    pub fn cluster_of(&self, subscription_id: &str) -> Option<&str> {
        let _ = subscription_id;
        None
    }

    #[must_use]
    pub fn len(&self) -> usize {
        0
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
