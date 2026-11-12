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

use std::collections::HashMap;

use crate::K8xError;

/// One live subscription: its cluster plus the caller-owned handle
/// (k8x-app stores the pump's `JoinHandle` so unwatch can abort it).
#[derive(Debug)]
struct Entry<H> {
    cluster_id: String,
    handle: H,
}

#[derive(Debug)]
pub struct SubscriptionRegistry<H> {
    per_cluster_cap: usize,
    entries: HashMap<String, Entry<H>>,
    /// Monotonic id source — never reset, so ids are never reused and a
    /// stale unwatch can never hit a newer subscription.
    next_id: u64,
    /// Id prefix (CS-06 watches: `"w-"`; CS-15 log sessions: `"l-"`).
    prefix: &'static str,
}

impl<H> SubscriptionRegistry<H> {
    #[must_use]
    pub fn new(per_cluster_cap: usize) -> Self {
        Self::with_prefix(per_cluster_cap, "w-")
    }

    /// Same as [`Self::new`] but ids are `<prefix><n>` instead of `w-<n>`
    /// (CS-15: log sessions use `"l-"`). `new(cap)` keeps `w-` (CS-06 frozen).
    #[must_use]
    pub fn with_prefix(per_cluster_cap: usize, prefix: &'static str) -> Self {
        Self {
            per_cluster_cap,
            entries: HashMap::new(),
            next_id: 0,
            prefix,
        }
    }

    /// Number of live entries whose handle matches `pred` (CS-15: per-window
    /// session cap).
    #[must_use]
    pub fn count_where(&self, pred: impl Fn(&H) -> bool) -> usize {
        self.entries.values().filter(|e| pred(&e.handle)).count()
    }

    /// Register a handle for `cluster_id`; returns the new subscription id.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] when `cluster_id` already has
    /// `per_cluster_cap` subscriptions.
    pub fn insert(&mut self, cluster_id: &str, handle: H) -> Result<String, K8xError> {
        let in_use = self
            .entries
            .values()
            .filter(|e| e.cluster_id == cluster_id)
            .count();
        if in_use >= self.per_cluster_cap {
            return Err(K8xError::IpcValidation(format!(
                "subscription cap reached for cluster {cluster_id} (max {})",
                self.per_cluster_cap
            )));
        }
        // wrapping_add keeps this panic-free even after u64::MAX ids; ids stay
        // unique in practice (a registry never lives that long).
        self.next_id = self.next_id.wrapping_add(1);
        let id = format!("{}{}", self.prefix, self.next_id);
        self.entries.insert(
            id.clone(),
            Entry {
                cluster_id: cluster_id.to_owned(),
                handle,
            },
        );
        Ok(id)
    }

    /// Remove one subscription (idempotent).
    pub fn remove(&mut self, subscription_id: &str) -> Option<H> {
        self.entries.remove(subscription_id).map(|e| e.handle)
    }

    /// Remove every subscription of a cluster (on disconnect).
    pub fn remove_by_cluster(&mut self, cluster_id: &str) -> Vec<H> {
        let ids: Vec<String> = self
            .entries
            .iter()
            .filter(|(_, e)| e.cluster_id == cluster_id)
            .map(|(id, _)| id.clone())
            .collect();
        ids.into_iter()
            .filter_map(|id| self.entries.remove(&id))
            .map(|e| e.handle)
            .collect()
    }

    /// Remove every subscription whose handle matches `pred` (e.g. all
    /// subscriptions of a reloaded/closed window).
    pub fn remove_where(&mut self, pred: impl Fn(&H) -> bool) -> Vec<H> {
        let ids: Vec<String> = self
            .entries
            .iter()
            .filter(|(_, e)| pred(&e.handle))
            .map(|(id, _)| id.clone())
            .collect();
        ids.into_iter()
            .filter_map(|id| self.entries.remove(&id))
            .map(|e| e.handle)
            .collect()
    }

    /// Cluster owning a subscription.
    #[must_use]
    pub fn cluster_of(&self, subscription_id: &str) -> Option<&str> {
        self.entries.get(subscription_id).map(|e| e.cluster_id.as_str())
    }

    /// Borrow a handle by id without ending the subscription (CS-15:
    /// `logs_ack` releases credit and `logs_stop` checks the owning window on
    /// a LIVE session). Read-only; unknown/ended id → `None`.
    #[must_use]
    pub fn get(&self, subscription_id: &str) -> Option<&H> {
        self.entries.get(subscription_id).map(|e| &e.handle)
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}
