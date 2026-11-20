//! Window registry + cluster binding (CS-23 slice 23-1, Zone B) — pure
//! bookkeeping, free of tauri/tokio so it is unit-testable here (k8x-app has
//! no test targets — tauri#14580).
//!
//! Contract (openspec/changes/cs-23-window-per-cluster/design.md — frozen):
//! - labels are assigned by Rust only: `main` or `cw-<n>` (n = canonical
//!   decimal >= 1, monotonic, **never reused** within a process);
//! - a window is bound to at most ONE cluster id; binding is the authority
//!   for every cluster-bound IPC command (DECISIONS #34, review F1) — a
//!   client-supplied cluster id is only an assertion checked by [`resolve`];
//! - releasing the last window of a cluster reports it as *orphaned* so the
//!   caller can disconnect; releasing one of several does not;
//! - errors are static (never echo a cluster id or label).
//!
//! [`resolve`]: WindowManager::resolve

/// Label of the first window (declared in `tauri.conf.json`, Zone A).
pub const MAIN_WINDOW_LABEL: &str = "main";
/// Prefix of every Rust-allocated extra window label.
pub const WINDOW_LABEL_PREFIX: &str = "cw-";
/// Hard cap of registered windows (no setting; UI warning deferred — OQ-5/Q2).
pub const MAX_WINDOWS: usize = 16;
/// Maximum cluster id length accepted by [`WindowManager::bind`].
pub const MAX_BOUND_CLUSTER_ID_CHARS: usize = 253;
/// Maximum window title length in chars (OQ-9), prefix included.
pub const MAX_WINDOW_TITLE_CHARS: usize = 80;

/// Title parts of every window bound to a context (OQ-9).
const TITLE_APP: &str = "k8x";
const TITLE_SEPARATOR: &str = " \u{2014} ";
const TITLE_ELLIPSIS: char = '\u{2026}';

/// Largest `cw-<n>` number that is still a canonical valid label
/// (9 decimal digits, no leading zero).
const MAX_WINDOW_NUMBER: u64 = 999_999_999;

/// Static, name-free window errors.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum WindowError {
    #[error("window label is not valid")]
    InvalidLabel,
    #[error("cluster id is not valid")]
    InvalidCluster,
    #[error("window is not registered")]
    UnknownWindow,
    #[error("window is already registered")]
    AlreadyRegistered,
    #[error("too many windows are open")]
    TooManyWindows,
    #[error("this window is not connected to a cluster")]
    NotBound,
    #[error("this window is bound to a different cluster")]
    ClusterMismatch,
}

/// Result of [`WindowManager::bind`].
///
/// `#[must_use]` lives on [`WindowManager::bind`] (review-23-2a MINOR-1, ruling B): a rebind's `previous` cluster needs
/// session cleanup + orphan teardown — discarding the outcome leaks them.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct BindOutcome {
    /// Cluster this window was bound to before, only when it differs from the
    /// new one (`None` for a first bind or an idempotent re-bind).
    pub previous: Option<String>,
    /// `previous` has no other bound window left (caller may disconnect it).
    pub previous_orphaned: bool,
}

/// Result of [`WindowManager::unbind`] / [`WindowManager::remove_window`].
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Released {
    /// Cluster the window was bound to (`None` if it was not bound).
    pub cluster: Option<String>,
    /// No other window is bound to `cluster` any more.
    pub cluster_orphaned: bool,
}

/// Why a window's registration/binding is being released (CS-23-2b).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseKind {
    /// `WindowEvent::Destroyed`: the window is gone — unregister it (label
    /// never reused).
    Destroyed,
    /// Webview reload: the window stays registered but UNBOUND (fail-closed,
    /// OQ-2); the reloaded UI reconnects.
    Reload,
}

/// What `window_open` must do (CS-23-3, OQ-8 focus-or-open).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenPlan {
    /// A window is already bound to (or about to connect to) the cluster:
    /// unminimize + show + focus it; create nothing.
    FocusExisting(String),
    /// A freshly allocated, Rust-owned label to build a window for. Any
    /// cluster intent is already stored on it (one-shot, see
    /// [`WindowManager::take_intent`]).
    Create(String),
}

/// What `cluster_connect` does about the connection registry (OQ-7).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConnectPlan {
    /// No live connection: connect and insert.
    ConnectFresh,
    /// A live connection is held by ANOTHER bound window: reuse it (no new
    /// `Arc`, no teardown of that window's sessions).
    ReuseLive,
    /// A live connection exists but nobody else is bound: connect anew,
    /// replace the `Arc`, stop the old connection's sessions.
    ConnectReplace,
}

/// Decide the `cluster_connect` registry action. `live` = a connection for
/// the cluster id is registered; `shared_by_other` = a window other than the
/// caller is bound to that cluster (see [`WindowManager::shares_cluster`]).
///
/// A binding without a live connection cannot be reused (`ConnectFresh`);
/// reuse never replaces the `Arc` nor tears down the sharers' sessions (OQ-7).
#[must_use]
pub fn plan_connect(live: bool, shared_by_other: bool) -> ConnectPlan {
    if !live {
        return ConnectPlan::ConnectFresh;
    }
    if shared_by_other {
        ConnectPlan::ReuseLive
    } else {
        ConnectPlan::ConnectReplace
    }
}

impl BindOutcome {
    /// The window moved A -> B: its sessions on A must be stopped (OQ-10).
    #[must_use]
    pub fn rebound(&self) -> bool {
        self.previous.is_some()
    }

    /// Previous cluster to disconnect: `Some(A)` only when the rebind left it
    /// without any bound window.
    #[must_use]
    pub fn orphaned_previous(&self) -> Option<&str> {
        if self.previous_orphaned {
            self.previous.as_deref()
        } else {
            None
        }
    }
}

impl Released {
    /// The cluster whose connection must now be closed (`Some` only when the
    /// release orphaned it).
    #[must_use]
    pub fn orphaned_cluster(&self) -> Option<&str> {
        if self.cluster_orphaned {
            self.cluster.as_deref()
        } else {
            None
        }
    }
}

/// `true` for `main` and canonical `cw-<n>` (n in 1..=999_999_999).
#[must_use]
pub fn is_valid_window_label(label: &str) -> bool {
    if label == MAIN_WINDOW_LABEL {
        return true;
    }
    let Some(digits) = label.strip_prefix(WINDOW_LABEL_PREFIX) else {
        return false;
    };
    // Canonical decimal: 1..=9 ASCII digits, first one non-zero. This rejects
    // `cw-0`, `cw-01`, signs, unicode digits, whitespace and >9-digit numbers.
    let length_ok = (1..=9).contains(&digits.len());
    let first_ok = matches!(digits.as_bytes().first(), Some(b'1'..=b'9'));
    length_ok && first_ok && digits.bytes().all(|b| b.is_ascii_digit())
}

/// A registered window and its (at most one) cluster binding.
#[derive(Debug)]
struct WindowEntry {
    label: String,
    cluster: Option<String>,
    /// A page load has already started for this window (CS-23-2c LOW-2):
    /// the FIRST `Started` is the initial load (keep a pre-bound binding),
    /// every later one is a reload (fail-closed teardown).
    loaded: bool,
    /// One-shot cluster intent set by [`WindowManager::plan_open`] for a
    /// window it created (CS-23-3). Not a binding: the new window reads it
    /// once via [`WindowManager::take_intent`] and then runs the normal
    /// `cluster_connect` flow. Dropped with the entry on `Destroyed`, cleared
    /// on `Reload` (fail-closed: a reload never replays it).
    intent: Option<String>,
}

/// Registry of windows and their cluster bindings, in registration order.
///
/// Pure bookkeeping: no IO, no async. The caller (`k8x-app`, slices 23-2a/b)
/// serialises access behind a mutex and acts on the orphan flags.
#[derive(Debug)]
pub struct WindowManager {
    max_windows: usize,
    /// Registration order — `windows_bound_to` / `window_for_cluster` report
    /// in this order (earliest registered window is the focus target).
    windows: Vec<WindowEntry>,
    /// Monotonic `cw-<n>` counter; never decremented, never reused — a late
    /// event for a destroyed window must never hit a new one.
    next_number: u64,
}

impl WindowManager {
    #[must_use]
    pub fn new(max_windows: usize) -> Self {
        Self {
            // Callers can lower the cap but never raise it above MAX_WINDOWS.
            max_windows: max_windows.min(MAX_WINDOWS),
            windows: Vec::new(),
            next_number: 1,
        }
    }

    /// Register the `main` window (unbound).
    ///
    /// # Errors
    /// [`WindowError::AlreadyRegistered`], [`WindowError::TooManyWindows`].
    pub fn register_main(&mut self) -> Result<(), WindowError> {
        if self.is_registered(MAIN_WINDOW_LABEL) {
            return Err(WindowError::AlreadyRegistered);
        }
        if self.windows.len() >= self.max_windows {
            return Err(WindowError::TooManyWindows);
        }
        self.windows.push(WindowEntry {
            label: MAIN_WINDOW_LABEL.to_owned(),
            cluster: None,
            loaded: false,
            intent: None,
        });
        Ok(())
    }

    /// Allocate + register the next `cw-<n>` label (unbound).
    ///
    /// # Errors
    /// [`WindowError::TooManyWindows`] at the cap (no number is consumed).
    pub fn allocate(&mut self) -> Result<String, WindowError> {
        if self.windows.len() >= self.max_windows || self.next_number > MAX_WINDOW_NUMBER {
            return Err(WindowError::TooManyWindows);
        }
        let label = format!("{WINDOW_LABEL_PREFIX}{}", self.next_number);
        self.next_number += 1;
        self.windows.push(WindowEntry {
            label: label.clone(),
            cluster: None,
            loaded: false,
            intent: None,
        });
        Ok(label)
    }

    /// `window_open` decision in ONE call under the caller's lock (CS-23-3).
    ///
    /// `Some(cluster)`: validate it; when a window is bound to it — or still
    /// has a pending intent for it, so two quick opens never create two
    /// windows — return [`OpenPlan::FocusExisting`] (bound windows first,
    /// registration order). Otherwise allocate a `cw-<n>` label and store
    /// the intent on it. `None`: always allocate an empty window.
    ///
    /// # Errors
    /// [`WindowError::InvalidCluster`] (nothing allocated),
    /// [`WindowError::TooManyWindows`] at the cap (focusing still works).
    pub fn plan_open(&mut self, cluster: Option<&str>) -> Result<OpenPlan, WindowError> {
        let Some(cluster) = cluster else {
            return self.allocate().map(OpenPlan::Create);
        };
        validate_cluster_id(cluster)?;
        if let Some(label) = self.window_for_cluster(cluster) {
            return Ok(OpenPlan::FocusExisting(label));
        }
        if let Some(entry) = self.windows.iter().find(|w| w.intent.as_deref() == Some(cluster)) {
            return Ok(OpenPlan::FocusExisting(entry.label.clone()));
        }
        let label = self.allocate()?;
        // `allocate` just pushed the new entry: it is the last one.
        if let Some(entry) = self.windows.last_mut() {
            entry.intent = Some(cluster.to_owned());
        }
        Ok(OpenPlan::Create(label))
    }

    /// Pop-out decision in ONE call under the caller's lock (CS-31 31-2,
    /// design.md §4): `source` must be registered AND bound; allocate the
    /// next `cw-<n>` label and store the source's cluster on it as the
    /// one-shot intent (read once via [`take_intent`](Self::take_intent),
    /// then the normal `cluster_connect` flow binds it). Unlike
    /// [`plan_open`](Self::plan_open) it never focuses an existing window:
    /// every call creates a new one. The new window is NOT bound here.
    ///
    /// # Errors
    /// [`WindowError::UnknownWindow`], [`WindowError::NotBound`] (nothing
    /// allocated), [`WindowError::TooManyWindows`] at the cap.
    pub fn plan_popout(&mut self, source: &str) -> Result<String, WindowError> {
        // Fail before allocating: an unknown or unbound source changes nothing.
        let idx = self.index_of(source).ok_or(WindowError::UnknownWindow)?;
        let cluster = self.windows[idx].cluster.clone().ok_or(WindowError::NotBound)?;
        let label = self.allocate()?;
        // `allocate` just pushed the new entry: it is the last one. The intent
        // is one-shot; the new webview reads it via `take_intent` and then runs
        // the normal `cluster_connect` flow (no direct bind here).
        if let Some(entry) = self.windows.last_mut() {
            entry.intent = Some(cluster);
        }
        Ok(label)
    }

    /// Take (and clear) the one-shot intent of `window`. `None` for an
    /// unknown window, `main`, an empty window, or any later call.
    pub fn take_intent(&mut self, window: &str) -> Option<String> {
        let idx = self.index_of(window)?;
        self.windows[idx].intent.take()
    }

    /// Roll back an [`OpenPlan::Create`] whose window failed to build: frees
    /// the cap slot and drops the intent (the label is still never reused).
    /// `main` is never removed.
    pub fn abort_open(&mut self, window: &str) {
        if window == MAIN_WINDOW_LABEL {
            return;
        }
        // A never-built window has no binding: the release report is empty.
        let _ = self.remove_window(window);
    }

    #[must_use]
    pub fn is_registered(&self, window: &str) -> bool {
        self.index_of(window).is_some()
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.windows.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.windows.is_empty()
    }

    /// Bind `window` to `cluster` atomically (replaces a previous binding).
    /// A successful bind also drops the window's pending open intent.
    ///
    /// # Errors
    /// [`WindowError::UnknownWindow`], [`WindowError::InvalidCluster`]
    /// (empty, > [`MAX_BOUND_CLUSTER_ID_CHARS`] chars, or a control char).
    #[must_use = "a rebind's `previous` cluster needs session cleanup + orphan teardown"]
    pub fn bind(&mut self, window: &str, cluster: &str) -> Result<BindOutcome, WindowError> {
        let idx = self.index_of(window).ok_or(WindowError::UnknownWindow)?;
        validate_cluster_id(cluster)?;
        let entry = &mut self.windows[idx];
        // review-23-3 LOW-1: a pending open intent never outlives a bind.
        entry.intent = None;
        if entry.cluster.as_deref() == Some(cluster) {
            // Idempotent re-bind: nothing changes, nothing is orphaned.
            return Ok(BindOutcome::default());
        }
        let previous = entry.cluster.replace(cluster.to_owned());
        // The entry now holds the new cluster, so any remaining holder of
        // `previous` is a different window.
        let previous_orphaned = previous
            .as_deref()
            .is_some_and(|old| self.bound_to(old).next().is_none());
        Ok(BindOutcome {
            previous,
            previous_orphaned,
        })
    }

    /// Clear the binding; the window stays registered. Idempotent.
    ///
    /// # Errors
    /// [`WindowError::UnknownWindow`].
    pub fn unbind(&mut self, window: &str) -> Result<Released, WindowError> {
        let idx = self.index_of(window).ok_or(WindowError::UnknownWindow)?;
        let cluster = self.windows[idx].cluster.take();
        Ok(self.released(cluster))
    }

    /// Window destroyed: drop it (label never reused). Idempotent — an
    /// unknown label yields `Released::default()`.
    pub fn remove_window(&mut self, window: &str) -> Released {
        let Some(idx) = self.index_of(window) else {
            return Released::default();
        };
        let entry = self.windows.remove(idx);
        self.released(entry.cluster)
    }

    #[must_use]
    pub fn cluster_of(&self, window: &str) -> Option<&str> {
        self.index_of(window)
            .and_then(|idx| self.windows[idx].cluster.as_deref())
    }

    /// Windows bound to `cluster`, in registration order.
    #[must_use]
    pub fn windows_bound_to(&self, cluster: &str) -> Vec<String> {
        self.bound_to(cluster).map(str::to_owned).collect()
    }

    /// First window (registration order) bound to `cluster` — focus target.
    #[must_use]
    pub fn window_for_cluster(&self, cluster: &str) -> Option<String> {
        self.bound_to(cluster).next().map(str::to_owned)
    }

    /// The cluster a command from `window` may act on. `claimed` is the
    /// client-supplied cluster id: it never selects, it must equal the
    /// binding (review F1).
    ///
    /// # Errors
    /// [`WindowError::UnknownWindow`], [`WindowError::NotBound`],
    /// [`WindowError::ClusterMismatch`].
    pub fn resolve(&self, window: &str, claimed: &str) -> Result<&str, WindowError> {
        let idx = self.index_of(window).ok_or(WindowError::UnknownWindow)?;
        let bound = self.windows[idx]
            .cluster
            .as_deref()
            .ok_or(WindowError::NotBound)?;
        if claimed != bound {
            return Err(WindowError::ClusterMismatch);
        }
        Ok(bound)
    }

    /// [`resolve`](Self::resolve) with an owned result: the cluster id is
    /// copied while the caller still holds the lock, so no `&str` borrowed
    /// from the manager outlives the guard (review 23-1 (b)).
    ///
    /// # Errors
    /// Same as [`resolve`](Self::resolve).
    pub fn resolve_owned(&self, window: &str, claimed: &str) -> Result<String, WindowError> {
        self.resolve(window, claimed).map(str::to_owned)
    }

    /// `cluster_disconnect` decision in ONE call (review 23-1 (c)): resolve
    /// `claimed` against the binding of `window`, then unbind it, reporting
    /// whether the cluster is now orphaned, all under the caller's single
    /// lock. A failed resolve changes nothing.
    ///
    /// # Errors
    /// Same as [`resolve`](Self::resolve); the binding is untouched on error.
    pub fn release_for_disconnect(&mut self, window: &str, claimed: &str) -> Result<Released, WindowError> {
        // Resolve first: a failed claim (unknown/unbound/foreign) changes
        // nothing. Only then clear the binding and report the orphan state.
        self.resolve(window, claimed)?;
        self.unbind(window)
    }

    /// `true` when a window OTHER than `window` is bound to `cluster` (the
    /// connection is shared: a reconnect/disconnect must not tear down
    /// resources of those windows). An unknown window shares nothing.
    #[must_use]
    pub fn shares_cluster(&self, window: &str, cluster: &str) -> bool {
        self.bound_to(cluster).any(|label| label != window)
    }

    /// `true` when `window` is registered AND currently bound to exactly
    /// `cluster` (CS-23-2c MEDIUM-1): the re-check every session start path
    /// runs in its registration critical section. Unknown/unbound window or
    /// another cluster -> `false` (fail closed).
    #[must_use]
    pub fn is_bound_to(&self, window: &str, cluster: &str) -> bool {
        // `cluster_of` is `None` for an unknown OR unbound window, so this is
        // exactly: registered AND bound to `cluster` (fail closed otherwise).
        self.cluster_of(window) == Some(cluster)
    }

    /// A webview page load started for `window` (CS-23-2c LOW-2). Returns
    /// `true` when this is a RELOAD (the window's page was loaded before) —
    /// the caller then runs the reload teardown. The FIRST load of a
    /// registered window returns `false` and must not touch its binding (a
    /// window bound before its page loaded, e.g. the 23-3 new-window flow).
    /// Unknown label -> `true` (fail closed: teardown of nothing is a no-op).
    pub fn page_load_started(&mut self, window: &str) -> bool {
        let Some(idx) = self.index_of(window) else {
            // Unknown label: fail closed as a reload (teardown of nothing).
            return true;
        };
        // First load: mark loaded, report `false` (not a reload). Every later
        // load reports the previous `true` — a reload.
        std::mem::replace(&mut self.windows[idx].loaded, true)
    }

    /// Window destroyed / webview reloaded: release its binding. `Destroyed`
    /// unregisters (like [`remove_window`](Self::remove_window)), `Reload`
    /// keeps the registration but unbinds (fail-closed, OQ-2). Idempotent: an
    /// unknown label yields `Released::default()`.
    pub fn release_for_close(&mut self, window: &str, kind: CloseKind) -> Released {
        match kind {
            CloseKind::Destroyed => self.remove_window(window),
            // Unknown label: nothing to release (review-23-1 (d) — the
            // caller still stops the window's sessions).
            CloseKind::Reload => {
                // Fail closed: a reload never replays a pending intent.
                if let Some(idx) = self.index_of(window) {
                    self.windows[idx].intent = None;
                }
                self.unbind(window).unwrap_or_default()
            }
        }
    }

    /// Subset of `all` the window may see in `cluster_list`: at most its own
    /// binding (empty for unbound/unknown windows, or when the binding has no
    /// live connection in `all`). Order of `all` is kept.
    #[must_use]
    pub fn visible_clusters(&self, window: &str, all: &[String]) -> Vec<String> {
        let Some(bound) = self.cluster_of(window) else {
            return Vec::new();
        };
        all.iter().filter(|id| id.as_str() == bound).cloned().collect()
    }

    fn index_of(&self, window: &str) -> Option<usize> {
        self.windows.iter().position(|w| w.label == window)
    }

    /// Labels of windows bound to `cluster`, in registration order.
    fn bound_to(&self, cluster: &str) -> impl Iterator<Item = &str> {
        self.windows
            .iter()
            .filter(move |w| w.cluster.as_deref() == Some(cluster))
            .map(|w| w.label.as_str())
    }

    /// Orphan report for a binding that was just cleared: the cluster is
    /// orphaned only when no *other* registered window still holds it.
    fn released(&self, cluster: Option<String>) -> Released {
        let cluster_orphaned = cluster
            .as_deref()
            .is_some_and(|c| self.bound_to(c).next().is_none());
        Released {
            cluster,
            cluster_orphaned,
        }
    }
}

/// Cluster ids are context names: non-empty, at most
/// [`MAX_BOUND_CLUSTER_ID_CHARS`] chars, no control characters.
fn validate_cluster_id(cluster: &str) -> Result<(), WindowError> {
    if cluster.is_empty()
        || cluster.chars().count() > MAX_BOUND_CLUSTER_ID_CHARS
        || cluster.chars().any(char::is_control)
    {
        return Err(WindowError::InvalidCluster);
    }
    Ok(())
}

/// Window title for a bound context (OQ-9): `k8x — <context>`, at most
/// [`MAX_WINDOW_TITLE_CHARS`] chars (an ellipsis marks truncation). Control
/// chars, bidi marks/overrides/isolates, line/paragraph separators,
/// zero-width/invisible chars and tag chars are dropped so a context name
/// cannot spoof the title; an empty result is the plain app name.
#[must_use]
pub fn window_title(context: &str) -> String {
    let clean: String = context.chars().filter(|c| !is_unsafe_title_char(*c)).collect();
    if clean.is_empty() {
        return TITLE_APP.to_owned();
    }
    let title = format!("{TITLE_APP}{TITLE_SEPARATOR}{clean}");
    if title.chars().count() <= MAX_WINDOW_TITLE_CHARS {
        return title;
    }
    let mut cut: String = title.chars().take(MAX_WINDOW_TITLE_CHARS - 1).collect();
    cut.push(TITLE_ELLIPSIS);
    cut
}

/// Title of a pop-out window (CS-31 31-2, design.md §4):
/// `<activity> — <cluster>`, with the SAME filtering and
/// [`MAX_WINDOW_TITLE_CHARS`] cap (ellipsis on truncation) as
/// [`window_title`] — spoofing title chars are dropped from BOTH parts so
/// neither a tab target nor a context name can spoof the title. One part
/// empty after filtering → the other part alone (no separator); both empty
/// → the plain app name.
#[must_use]
pub fn popout_title(activity: &str, cluster: &str) -> String {
    let activity: String = activity.chars().filter(|c| !is_unsafe_title_char(*c)).collect();
    let cluster: String = cluster.chars().filter(|c| !is_unsafe_title_char(*c)).collect();
    let title = match (activity.is_empty(), cluster.is_empty()) {
        (true, true) => return TITLE_APP.to_owned(),
        (true, false) => cluster,
        (false, true) => activity,
        (false, false) => format!("{activity}{TITLE_SEPARATOR}{cluster}"),
    };
    if title.chars().count() <= MAX_WINDOW_TITLE_CHARS {
        return title;
    }
    let mut cut: String = title.chars().take(MAX_WINDOW_TITLE_CHARS - 1).collect();
    cut.push(TITLE_ELLIPSIS);
    cut
}

/// Control chars, bidi marks/embeddings/overrides/isolates, line and
/// paragraph separators, zero-width and invisible format chars (incl. the
/// BOM) and tag chars (review-23-3 LOW-3).
fn is_unsafe_title_char(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            // Bidi: ALM, LRM/RLM, LRE..RLO, LRI..PDI.
            '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
            // Zero-width space/non-joiner/joiner, word joiner + invisible
            // operators, deprecated format chars, BOM / ZWNBSP.
            | '\u{200b}'..='\u{200d}' | '\u{2060}'..='\u{2064}' | '\u{206a}'..='\u{206f}' | '\u{feff}'
            // Line / paragraph separators.
            | '\u{2028}' | '\u{2029}'
            // Tag chars.
            | '\u{e0000}'..='\u{e007f}'
        )
}
