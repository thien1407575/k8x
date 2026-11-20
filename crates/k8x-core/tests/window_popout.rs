//! CS-31 slice 31-2 acceptance tests (IA-31-2-a, Opus ruling 2026-11-20;
//! design.md §4 `layout_pop_out` / `layout_redock`). Planner-owned:
//! READ-ONLY for the implementer.
//!
//! Pure `k8x_core::window` / `k8x_core::layout` behaviour plus source-lint of
//! `crates/k8x-app/src/layout.rs` (`k8x-app` has no test targets,
//! tauri#14580). RED against the stubs: `WindowManager::plan_popout`,
//! `popout_title`, `k8x_app_lib::layout::seed_from_wire` and the missing
//! `layout_pop_out` / `layout_redock` commands.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use k8x_core::WindowManager;
use k8x_core::layout::{
    ActivitySeed, ActivitySeeds, Kind, LayoutError, LayoutState, SaveDecision, owner_window,
};
use k8x_core::window::{
    MAX_WINDOW_TITLE_CHARS, MAX_WINDOWS, OpenPlan, WindowError, is_valid_window_label, popout_title,
};

fn manager() -> WindowManager {
    let mut m = WindowManager::new(MAX_WINDOWS);
    m.register_main().expect("main");
    m
}

fn seed(kind: Kind) -> ActivitySeed {
    ActivitySeed {
        kind,
        namespace: "default".to_owned(),
        target: "v1/pods".to_owned(),
    }
}

/// `crates/k8x-app/src/layout.rs` with whole-line and trailing `//` comments removed.
fn app_layout() -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("k8x-app")
        .join("src")
        .join("layout.rs");
    fs::read_to_string(&path)
        .unwrap_or_else(|_| panic!("{} must exist (CS-31 31-2)", path.display()))
        .replace("\r\n", "\n")
        .lines()
        .map(|l| match l.find("//") {
            Some(i) if !l[..i].contains('"') => &l[..i],
            _ => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Text of `fn <name>(` up to the next item.
fn fn_text(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code
        .find(&needle)
        .unwrap_or_else(|| panic!("`{needle}` not found in k8x-app/src/layout.rs"));
    let rest = &code[start..];
    let end = [
        "\npub async fn ",
        "\npub fn ",
        "\nasync fn ",
        "\nfn ",
        "\npub(crate) ",
        "\n#[tauri::command]",
        "\n#[derive(",
        "\n///",
    ]
    .iter()
    .filter_map(|p| rest[needle.len()..].find(p).map(|i| i + needle.len()))
    .min()
    .unwrap_or(rest.len());
    rest[..end].to_owned()
}

fn idx(hay: &str, needle: &str, what: &str) -> usize {
    hay.find(needle)
        .unwrap_or_else(|| panic!("{what}: `{needle}` not found"))
}

// ---- WindowManager::plan_popout ------------------------------------------------------

#[test]
fn plan_popout_requires_a_bound_source_and_never_focuses() {
    let mut m = manager();
    assert_eq!(
        m.plan_popout("main"),
        Err(WindowError::NotBound),
        "unbound source"
    );
    assert_eq!(m.len(), 1, "nothing allocated for an unbound source");
    assert_eq!(
        m.plan_popout("cw-99"),
        Err(WindowError::UnknownWindow),
        "unknown source"
    );
    assert_eq!(m.len(), 1, "nothing allocated for an unknown source");

    m.bind("main", "prod").expect("bind main");
    let first = m.plan_popout("main").expect("pop-out 1");
    let second = m.plan_popout("main").expect("pop-out 2");
    assert_eq!(first, "cw-1");
    assert_eq!(
        second, "cw-2",
        "never FocusExisting: every pop-out is a new window"
    );
    for label in [&first, &second] {
        assert!(is_valid_window_label(label), "{label}");
        assert!(m.is_registered(label), "{label}");
        assert_eq!(m.cluster_of(label), None, "{label} is not bound by plan_popout");
    }
    assert_eq!(m.windows_bound_to("prod"), vec!["main".to_owned()]);
}

#[test]
fn plan_popout_sets_the_source_cluster_as_the_one_shot_intent() {
    let mut m = manager();
    m.bind("main", "prod").expect("bind main");
    let label = m.plan_popout("main").expect("pop-out");
    assert_eq!(m.take_intent(&label).as_deref(), Some("prod"));
    assert_eq!(m.take_intent(&label), None, "intent is one-shot");
    assert_eq!(m.cluster_of("main"), Some("prod"), "source binding unchanged");

    // A pop-out of a cw-* window carries THAT window's cluster.
    let other = match m.plan_open(Some("dev")).expect("open dev") {
        OpenPlan::Create(l) => l,
        OpenPlan::FocusExisting(l) => panic!("unexpected focus {l}"),
    };
    let _ = m.take_intent(&other);
    m.bind(&other, "dev").expect("bind dev");
    let child = m.plan_popout(&other).expect("pop-out of a cw window");
    assert_eq!(m.take_intent(&child).as_deref(), Some("dev"));
}

#[test]
fn plan_popout_respects_the_window_cap() {
    let mut m = WindowManager::new(3);
    m.register_main().expect("main");
    m.bind("main", "prod").expect("bind main");
    let first = m.plan_popout("main").expect("pop-out 1");
    let _second = m.plan_popout("main").expect("pop-out 2");
    assert_eq!(m.plan_popout("main"), Err(WindowError::TooManyWindows));
    assert_eq!(m.len(), 3, "nothing allocated over the cap");
    // A failed build frees the slot; labels are never reused.
    m.abort_open(&first);
    let third = m.plan_popout("main").expect("slot freed");
    assert_eq!(third, "cw-3");
}

// ---- popout_title ----------------------------------------------------------------------

#[test]
fn popout_title_is_activity_then_cluster_filtered_and_capped() {
    assert_eq!(popout_title("workloads", "prod"), "workloads \u{2014} prod");
    assert_eq!(
        popout_title("work\u{202E}loads", "pr\u{200B}od\n"),
        "workloads \u{2014} prod",
        "spoofing title chars dropped from both parts"
    );
    assert_eq!(
        popout_title("", "prod"),
        "prod",
        "one empty part: the other alone"
    );
    assert_eq!(popout_title("workloads", ""), "workloads");
    assert_eq!(
        popout_title("\u{200B}", "\u{202E}"),
        "k8x",
        "both empty: app name"
    );
    let long = popout_title(&"a".repeat(200), "prod");
    assert_eq!(long.chars().count(), MAX_WINDOW_TITLE_CHARS);
    assert!(long.ends_with('\u{2026}'), "ellipsis on truncation: {long}");
}

// ---- layout_pop_out refusals -------------------------------------------------------------

#[test]
fn pop_out_refused_for_session_kinds_and_for_popouts() {
    // Core half: session kinds never move; a pop-out is never an owner.
    for kind in [Kind::Logs, Kind::Terminal] {
        assert_eq!(
            ActivitySeed::validated(seed(kind)),
            Err(LayoutError::NotMovable),
            "{}",
            kind.as_str()
        );
    }
    let mut state = LayoutState::new();
    state.mark_popout("cw-1");
    assert!(state.is_popout("cw-1"));
    assert_eq!(
        state.save_decision("cw-1", &["cw-1".to_owned()]),
        SaveDecision::NotOwner
    );

    // Wire half: the app validates the untrusted seed through the core rule.
    let wire = |kind: &str| k8x_app_lib::layout::WireSeed {
        kind: kind.to_owned(),
        namespace: "default".to_owned(),
        target: "v1/pods".to_owned(),
    };
    for refused in ["logs", "terminal", "pods", ""] {
        assert_eq!(
            k8x_app_lib::layout::seed_from_wire(wire(refused)),
            Err(LayoutError::NotMovable),
            "{refused}"
        );
    }
    assert_eq!(
        k8x_app_lib::layout::seed_from_wire(wire("workloads")),
        Ok(seed(Kind::Workloads))
    );

    // Command half: binding + pop-out + seed checks all precede the build;
    // a failed build rolls the layout state back.
    let body = fn_text(&app_layout(), "layout_pop_out");
    let build = idx(&body, "build_popout_window(", "layout_pop_out");
    for check in ["layout_binding(", "is_popout(", "seed_from_wire("] {
        assert!(
            idx(&body, check, "layout_pop_out") < build,
            "layout_pop_out: `{check}` before build_popout_window("
        );
    }
    for needed in ["mark_popout(", "clear_window(", "remove_window("] {
        assert!(body.contains(needed), "layout_pop_out: `{needed}`");
    }
}

// ---- layout_redock ---------------------------------------------------------------------------

#[test]
fn redock_targets_the_owner_and_clears_the_slot() {
    let mut m = manager();
    m.bind("main", "prod").expect("bind main");
    let popout = m.plan_popout("main").expect("pop-out");
    let _ = m.take_intent(&popout);
    m.bind(&popout, "prod")
        .expect("pop-out connects to the same cluster");

    // Target = owner of the caller's cluster, excluding the caller and pop-outs.
    let popouts: BTreeSet<String> = std::iter::once(popout.clone()).collect();
    let bound: Vec<String> = m
        .windows_bound_to("prod")
        .into_iter()
        .filter(|l| *l != popout)
        .collect();
    assert_eq!(owner_window(&bound, &popouts), Some("main"));
    assert_eq!(owner_window(&[], &popouts), None, "no owner: redock refused");

    // The seed slot of the target is one-shot; closing the pop-out frees it.
    let mut seeds = ActivitySeeds::new();
    seeds.put("main", seed(Kind::Workloads)).expect("put");
    assert_eq!(seeds.take("main"), Some(seed(Kind::Workloads)));
    assert_eq!(seeds.take("main"), None);
    let _ = m.remove_window(&popout);
    assert_eq!(m.windows_bound_to("prod"), vec!["main".to_owned()]);

    // Command shape: caller must be a pop-out; seed stored before the event,
    // the pop-out closed last; empty event payload, no label to the webview.
    let body = fn_text(&app_layout(), "layout_redock");
    for needed in [
        "layout_binding(",
        "is_popout(",
        "owner_window(",
        "seed_from_wire(",
    ] {
        assert!(body.contains(needed), "layout_redock: `{needed}`");
    }
    let put = idx(&body, ".put(", "layout_redock");
    let emit = idx(&body, "emit_to(", "layout_redock");
    let close = body
        .find(".close()")
        .or_else(|| body.find(".destroy()"))
        .expect("layout_redock closes the pop-out");
    assert!(put < emit && emit < close, "put -> emit_to -> close");
    assert!(body.contains("\"k8x://layout.seed\""), "event name");
    assert!(!body.contains(".emit("), "never broadcast");
}

// ---- CS-31 31-2 IA-31-2-a security review fix (LOW-2) -------------------------------
// Planner-owned: READ-ONLY for the implementer.

/// LOW-2: the re-dock event goes to the owner (never back to the caller)
/// with an empty `()` payload: the seed travels through the one-shot slot.
#[test]
fn redock_event_targets_the_owner_with_an_empty_payload() {
    let body = fn_text(&app_layout(), "layout_redock");
    let flat: String = body.chars().filter(|c| !c.is_whitespace()).collect();
    assert!(
        flat.contains("\"k8x://layout.seed\",()"),
        "layout_redock emits `\"k8x://layout.seed\", ()` (empty payload)"
    );
    let at = flat
        .find("emit_to(")
        .expect("layout_redock: `emit_to(` not found");
    let args = &flat[at + "emit_to(".len()..];
    let first = &args[..args.find(',').unwrap_or(args.len())];
    assert!(
        !first.contains("window.label()"),
        "layout_redock: emit_to target `{first}` must be the owner, not the calling window"
    );
}
