//! CS-23 slice 23-3 acceptance tests (Zone A, design.md 23-3; review-23-0
//! binding reqs 2 + 8; OQ-8 focus-or-open; OQ-9 title). Pure
//! `k8x_core::window` logic — `k8x-app` has no test targets (tauri#14580),
//! so `window_open` / `window_take_intent` delegate every decision here.

use k8x_core::WindowManager;
use k8x_core::window::{
    CloseKind, MAX_WINDOW_TITLE_CHARS, MAX_WINDOWS, OpenPlan, WindowError, is_valid_window_label,
    window_title,
};

fn manager() -> WindowManager {
    let mut m = WindowManager::new(MAX_WINDOWS);
    m.register_main().expect("main");
    m
}

fn created(plan: OpenPlan) -> String {
    match plan {
        OpenPlan::Create(label) => label,
        OpenPlan::FocusExisting(label) => panic!("expected Create, got FocusExisting({label})"),
    }
}

// ---- plan_open: create ------------------------------------------------------------

#[test]
fn open_for_a_new_cluster_allocates_a_valid_rust_label() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    assert_eq!(label, "cw-1");
    assert!(is_valid_window_label(&label));
    assert!(m.is_registered(&label));
    assert_eq!(m.len(), 2);
}

#[test]
fn open_without_a_cluster_creates_an_empty_window_without_intent() {
    let mut m = manager();
    let label = created(m.plan_open(None).expect("open"));
    assert_eq!(m.take_intent(&label), None);
    // A second empty window is always a new one (nothing to focus).
    let second = created(m.plan_open(None).expect("open"));
    assert_ne!(label, second);
}

#[test]
fn intent_is_not_a_binding() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    assert_eq!(m.cluster_of(&label), None, "intent never binds");
    assert_eq!(m.resolve(&label, "prod"), Err(WindowError::NotBound));
    assert!(!m.is_bound_to(&label, "prod"));
}

// ---- take_intent: one-shot ----------------------------------------------------------

#[test]
fn intent_is_taken_exactly_once() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    assert_eq!(m.take_intent(&label).as_deref(), Some("prod"));
    assert_eq!(m.take_intent(&label), None, "one-shot");
}

#[test]
fn intent_belongs_only_to_the_window_it_was_created_for() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    assert_eq!(m.take_intent("main"), None);
    assert_eq!(m.take_intent("cw-999"), None);
    assert_eq!(m.take_intent("not a label"), None);
    assert_eq!(m.take_intent(&label).as_deref(), Some("prod"));
}

#[test]
fn destroyed_window_drops_its_intent_and_label_is_not_reused() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    let _ = m.release_for_close(&label, CloseKind::Destroyed);
    assert_eq!(m.take_intent(&label), None);
    let next = created(m.plan_open(Some("prod")).expect("reopen"));
    assert_ne!(label, next, "labels are never reused");
}

#[test]
fn reload_clears_a_pending_intent_fail_closed() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    assert!(!m.page_load_started(&label), "first load");
    let _ = m.release_for_close(&label, CloseKind::Reload);
    assert_eq!(m.take_intent(&label), None, "a reload never replays an intent");
    assert!(m.is_registered(&label), "reload keeps the registration");
}

#[test]
fn manual_bind_to_another_cluster_clears_a_pending_intent() {
    // review-23-3 LOW-1: an intent must not outlive a manual bind.
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    let _ = m.bind(&label, "staging").expect("bind");
    assert_eq!(m.take_intent(&label), None, "bind drops the intent");
    // `prod` is no longer pending on `label`: a new open creates a window.
    let next = created(m.plan_open(Some("prod")).expect("reopen"));
    assert_ne!(next, label);
}

#[test]
fn manual_bind_to_the_intended_cluster_also_clears_the_intent() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    let _ = m.bind(&label, "prod").expect("bind");
    assert_eq!(m.take_intent(&label), None, "bind drops the intent");
    // An idempotent re-bind keeps it cleared.
    let _ = m.bind(&label, "prod").expect("rebind");
    assert_eq!(m.take_intent(&label), None);
}

#[test]
fn failed_bind_keeps_the_pending_intent() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    assert_eq!(m.bind(&label, ""), Err(WindowError::InvalidCluster));
    assert_eq!(m.take_intent(&label).as_deref(), Some("prod"));
}

// ---- plan_open: focus existing (OQ-8) ------------------------------------------------

#[test]
fn open_focuses_the_window_bound_to_the_cluster() {
    let mut m = manager();
    let _ = m.bind("main", "prod").expect("bind");
    let len = m.len();
    assert_eq!(
        m.plan_open(Some("prod")).expect("open"),
        OpenPlan::FocusExisting("main".to_owned())
    );
    assert_eq!(m.len(), len, "no window created");
}

#[test]
fn open_focuses_a_window_whose_intent_is_still_pending() {
    // Two quick window_open(c) calls must not create two windows for c.
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    let len = m.len();
    assert_eq!(
        m.plan_open(Some("prod")).expect("again"),
        OpenPlan::FocusExisting(label.clone())
    );
    assert_eq!(m.len(), len);
    // Focusing does not consume the intent.
    assert_eq!(m.take_intent(&label).as_deref(), Some("prod"));
}

#[test]
fn open_focuses_the_new_window_once_it_is_bound() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    let _ = m.take_intent(&label);
    let _ = m.bind(&label, "prod").expect("bind");
    assert_eq!(
        m.plan_open(Some("prod")).expect("again"),
        OpenPlan::FocusExisting(label)
    );
}

#[test]
fn a_bound_window_wins_over_a_pending_intent() {
    let mut m = manager();
    let pending = created(m.plan_open(Some("prod")).expect("open"));
    let _ = m.bind("main", "prod").expect("bind");
    assert_eq!(
        m.plan_open(Some("prod")).expect("again"),
        OpenPlan::FocusExisting("main".to_owned())
    );
    assert_ne!(pending, "main");
}

#[test]
fn another_cluster_gets_its_own_window() {
    let mut m = manager();
    let _ = m.bind("main", "prod").expect("bind");
    let label = created(m.plan_open(Some("staging")).expect("open"));
    assert_ne!(label, "main");
}

// ---- cap + validation (req 8) ----------------------------------------------------------

#[test]
fn cap_is_enforced_and_consumes_nothing() {
    let mut m = manager();
    for i in 1..MAX_WINDOWS {
        let _ = created(m.plan_open(Some(&format!("c{i}"))).expect("under cap"));
    }
    assert_eq!(m.len(), MAX_WINDOWS);
    assert_eq!(m.plan_open(Some("one-more")), Err(WindowError::TooManyWindows));
    assert_eq!(m.plan_open(None), Err(WindowError::TooManyWindows));
    assert_eq!(m.len(), MAX_WINDOWS);
    // At the cap an existing cluster is still focusable.
    assert_eq!(
        m.plan_open(Some("c3")).expect("focus at cap"),
        OpenPlan::FocusExisting("cw-3".to_owned())
    );
}

#[test]
fn invalid_cluster_is_rejected_without_allocating() {
    let mut m = manager();
    let too_long = "a".repeat(254);
    for bad in ["", "bad\nname", "nul\u{0}", too_long.as_str()] {
        assert_eq!(
            m.plan_open(Some(bad)),
            Err(WindowError::InvalidCluster),
            "{bad:?}"
        );
    }
    assert_eq!(m.len(), 1, "nothing allocated");
    let ok = "a".repeat(253);
    let _ = created(m.plan_open(Some(&ok)).expect("253 chars ok"));
}

#[test]
fn abort_open_frees_the_slot_after_a_failed_build() {
    let mut m = manager();
    let label = created(m.plan_open(Some("prod")).expect("open"));
    m.abort_open(&label);
    assert!(!m.is_registered(&label));
    assert_eq!(m.take_intent(&label), None);
    assert_eq!(m.len(), 1);
    // The cluster is no longer "pending": a retry creates a new window.
    let retry = created(m.plan_open(Some("prod")).expect("retry"));
    assert_ne!(retry, label);
}

#[test]
fn abort_open_never_removes_main() {
    let mut m = manager();
    m.abort_open("main");
    assert!(m.is_registered("main"));
}

// ---- OQ-2c-7: main registration vs. first page load -------------------------------------

#[test]
fn main_registered_before_its_first_load_is_not_a_reload() {
    // lib.rs registers `main` before the Tauri builder runs (guarded in
    // window_open_guard.rs), so main's first Started always sees it.
    let mut m = manager();
    assert!(!m.page_load_started("main"), "initial load");
    assert!(m.page_load_started("main"), "real reload");
}

// ---- title (OQ-9) -------------------------------------------------------------------------

#[test]
fn title_is_k8x_dash_context() {
    assert_eq!(window_title("prod"), "k8x \u{2014} prod");
}

#[test]
fn empty_context_title_is_plain_k8x() {
    assert_eq!(window_title(""), "k8x");
    assert_eq!(window_title("\u{7}\n"), "k8x", "only control chars");
}

#[test]
fn title_is_truncated_to_80_chars() {
    let t = window_title(&"x".repeat(500));
    assert_eq!(t.chars().count(), MAX_WINDOW_TITLE_CHARS);
    assert_eq!(MAX_WINDOW_TITLE_CHARS, 80);
    assert!(t.starts_with("k8x \u{2014} xxx"));
    assert!(t.ends_with('\u{2026}'), "ellipsis marks truncation");
}

#[test]
fn title_truncation_counts_chars_not_bytes() {
    let t = window_title(&"\u{1ea1}".repeat(200));
    assert_eq!(t.chars().count(), MAX_WINDOW_TITLE_CHARS);
    let short = window_title("c\u{1ea1}m");
    assert_eq!(short, "k8x \u{2014} c\u{1ea1}m");
}

#[test]
fn exactly_80_chars_is_not_truncated() {
    let ctx = "y".repeat(MAX_WINDOW_TITLE_CHARS - "k8x \u{2014} ".chars().count());
    let t = window_title(&ctx);
    assert_eq!(t.chars().count(), MAX_WINDOW_TITLE_CHARS);
    assert!(!t.ends_with('\u{2026}'));
}

#[test]
fn title_strips_control_and_bidi_override_chars() {
    let t = window_title("pr\u{0}od\u{1b}[31m\u{202e}evil\u{2066}x\u{200f}");
    assert!(!t.chars().any(char::is_control), "{t:?}");
    for c in ['\u{202e}', '\u{2066}', '\u{200f}'] {
        assert!(!t.contains(c), "bidi {c:?} stripped: {t:?}");
    }
    assert_eq!(t, "k8x \u{2014} prod[31mevilx");
}

#[test]
fn title_strips_line_separators_and_zero_width_chars() {
    // review-23-3 LOW-3.
    let evil = "p\u{2028}r\u{2029}o\u{200b}d\u{200c}x\u{200d}y\u{2060}z\u{feff}w";
    assert_eq!(window_title(evil), "k8x \u{2014} prodxyzw");
}

#[test]
fn title_strips_tag_chars() {
    let tags: String = ('\u{e0000}'..='\u{e007f}').collect();
    assert_eq!(window_title(&format!("a{tags}b")), "k8x \u{2014} ab");
    assert_eq!(window_title(&tags), "k8x", "only tag chars");
}

#[test]
fn title_strips_every_bidi_control() {
    let bidi = [
        '\u{061c}', '\u{200e}', '\u{200f}', '\u{202a}', '\u{202b}', '\u{202c}', '\u{202d}', '\u{202e}',
        '\u{2066}', '\u{2067}', '\u{2068}', '\u{2069}',
    ];
    let s: String = bidi.iter().flat_map(|c| [*c, 'x']).collect();
    assert_eq!(
        window_title(&s),
        format!("k8x \u{2014} {}", "x".repeat(bidi.len()))
    );
}

#[test]
fn title_keeps_ordinary_non_ascii_text() {
    assert_eq!(
        window_title("c\u{1ea1}m-\u{65e5}\u{672c}"),
        "k8x \u{2014} c\u{1ea1}m-\u{65e5}\u{672c}"
    );
}
