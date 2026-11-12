//! Pending-connect registry (CS-18b, Zone B) — pure bookkeeping for connect
//! attempts that may wait on an exec-plugin login.
//!
//! Generic over the handle `H` (k8x-app stores the cancel `oneshot::Sender`)
//! so it stays free of tokio/tauri and is unit-testable here (k8x-app has no
//! test targets — tauri#14580).
//!
//! Contract (openspec/changes/cs-18b-auth-wait/design.md §Registry — frozen):
//! - key = (`window_label`, `context_key`); `context_key` is the requested
//!   context name, `""` for "kubeconfig current-context";
//! - at most ONE pending attempt per key: [`PendingConnects::begin`] on a
//!   busy key replaces the entry and returns the superseded handle (the caller
//!   drops/fires it so the older attempt resolves `cancelled`);
//! - tickets are unique for the registry's lifetime (never reused);
//! - [`PendingConnects::finish`] removes the entry only when the ticket is
//!   still the registered one and returns whether it was (the caller commits
//!   the connection only on `true`, under the same lock);
//! - [`PendingConnects::cancel`] / [`PendingConnects::remove_window`] are
//!   idempotent and return the removed handles.

use std::collections::HashMap;

/// Opaque attempt ticket (monotonic, never reused).
pub type ConnectTicket = u64;

#[derive(Debug)]
pub struct PendingConnects<H> {
    entries: HashMap<(String, String), (ConnectTicket, H)>,
    next_ticket: ConnectTicket,
}

impl<H> Default for PendingConnects<H> {
    fn default() -> Self {
        Self::new()
    }
}

impl<H> PendingConnects<H> {
    #[must_use]
    pub fn new() -> Self {
        Self {
            entries: HashMap::new(),
            next_ticket: 1,
        }
    }

    /// Register an attempt; returns its ticket and the superseded handle of
    /// the same key, if any.
    pub fn begin(&mut self, window_label: &str, context_key: &str, handle: H) -> (ConnectTicket, Option<H>) {
        let ticket = self.next_ticket;
        self.next_ticket = self.next_ticket.saturating_add(1);
        let superseded = self
            .entries
            .insert(
                (window_label.to_owned(), context_key.to_owned()),
                (ticket, handle),
            )
            .map(|(_, h)| h);
        (ticket, superseded)
    }

    /// Cancel the pending attempt of this key (any ticket). Idempotent.
    pub fn cancel(&mut self, window_label: &str, context_key: &str) -> Option<H> {
        self.entries
            .remove(&(window_label.to_owned(), context_key.to_owned()))
            .map(|(_, h)| h)
    }

    /// Attempt finished: remove it only if `ticket` is still registered for
    /// this key. `true` = still current (caller may commit the connection).
    pub fn finish(&mut self, window_label: &str, context_key: &str, ticket: ConnectTicket) -> bool {
        let key = (window_label.to_owned(), context_key.to_owned());
        match self.entries.get(&key) {
            Some((current, _)) if *current == ticket => {
                self.entries.remove(&key);
                true
            }
            _ => false,
        }
    }

    /// Window reloaded/destroyed: remove and return every handle it owns.
    pub fn remove_window(&mut self, window_label: &str) -> Vec<H> {
        let keys: Vec<(String, String)> = self
            .entries
            .keys()
            .filter(|(w, _)| w == window_label)
            .cloned()
            .collect();
        keys.into_iter()
            .filter_map(|k| self.entries.remove(&k).map(|(_, h)| h))
            .collect()
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
