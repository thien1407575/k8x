//! CS-23 slice 23-3 source-lint guard (Zone A; design.md 23-3; review-23-0
//! binding reqs 1-5 + 8 and MAJOR-1/MINOR-1/MINOR-2; review-23-2c OQ-2c-7).
//! `k8x-app` has no test targets (tauri#14580), so this reads its sources and
//! capability as text — same technique as `window_f1_guard.rs`.

use std::fs;
use std::path::{Path, PathBuf};

fn app_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("k8x-app")
}

fn raw(path: &Path) -> String {
    fs::read_to_string(path)
        .unwrap_or_else(|_| panic!("{} must exist (CS-23-3)", path.display()))
        .replace("\r\n", "\n")
}

/// Source with whole-line and trailing `//` comments removed.
fn code_of(path: &Path) -> String {
    raw(path)
        .lines()
        .map(|l| match l.find("//") {
            Some(i) if !l[..i].contains('"') => &l[..i],
            _ => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn app_file(name: &str) -> String {
    code_of(&app_dir().join("src").join(name))
}

fn app_sources() -> Vec<(String, String)> {
    let mut out = Vec::new();
    for dir in [app_dir().join("src"), app_dir().join("src").join("bin")] {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries {
            let path = entry.expect("dir entry").path();
            if path.extension().is_some_and(|e| e == "rs") {
                let name = path.file_name().expect("name").to_string_lossy().into_owned();
                out.push((name, code_of(&path)));
            }
        }
    }
    out.sort();
    out
}

/// Text of the fn whose header contains `fn <name>(` (up to the next item).
fn fn_text(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code
        .find(&needle)
        .unwrap_or_else(|| panic!("`{needle}` not found"));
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

/// Header (signature) of `fn <name>(` up to the opening `{`.
fn sig_of(code: &str, name: &str) -> String {
    let f = fn_text(code, name);
    let end = f.find('{').unwrap_or(f.len());
    f[..end].to_owned()
}

fn idx(hay: &str, needle: &str, what: &str) -> usize {
    hay.find(needle)
        .unwrap_or_else(|| panic!("{what}: `{needle}` not found"))
}

/// Text immediately preceding `fn <name>(` (attributes of that fn).
fn attrs_before(code: &str, name: &str) -> String {
    let at = idx(code, &format!("fn {name}("), "window.rs");
    let from = at.saturating_sub(160);
    code[from..at].to_owned()
}

// ---- command shape (DoD) ----------------------------------------------------------

#[test]
fn window_open_is_an_async_command_without_label_or_url() {
    let w = app_file("window.rs");
    let before = attrs_before(&w, "window_open");
    assert!(before.contains("#[tauri::command]") && before.contains("#[specta::specta]"));
    assert!(
        before.contains("pub async "),
        "window_open must be async (sync build deadlocks on Windows)"
    );
    let sig = sig_of(&w, "window_open");
    assert!(sig.contains("cluster: Option<String>"), "{sig}");
    assert!(sig.contains("Result<WindowOpened, IpcError>"), "{sig}");
    for banned in ["label", "url", "Url", "WebviewWindow", "path"] {
        assert!(
            !sig.contains(banned),
            "window_open takes no `{banned}` from the client: {sig}"
        );
    }
}

#[test]
fn window_opened_returns_no_label() {
    let w = app_file("window.rs");
    let at = idx(&w, "pub struct WindowOpened", "window.rs");
    let body = &w[at..at + w[at..].find('}').expect("struct end")];
    assert!(body.contains("pub focused_existing: bool"), "{body}");
    assert_eq!(
        body.matches("pub ").count(),
        2,
        "WindowOpened has one field: {body}"
    );
    assert!(!body.to_lowercase().contains("label"), "{body}");
}

#[test]
fn window_take_intent_reads_only_the_callers_own_label() {
    let w = app_file("window.rs");
    let before = attrs_before(&w, "window_take_intent");
    assert!(before.contains("#[tauri::command]") && before.contains("pub async "));
    let sig = sig_of(&w, "window_take_intent");
    assert!(sig.contains("window: tauri::WebviewWindow"), "{sig}");
    assert!(sig.contains("Result<Option<String>, IpcError>"), "{sig}");
    assert!(!sig.contains("label"), "no label argument: {sig}");
    let body = fn_text(&w, "window_take_intent");
    assert!(body.contains("window.label()"));
    assert!(body.contains("is_valid_window_label("));
    assert!(body.contains("take_window_intent("));
}

#[test]
fn both_commands_are_registered() {
    let lib = app_file("lib.rs");
    assert!(lib.contains("window::window_open"));
    assert!(lib.contains("window::window_take_intent"));
}

// ---- req 2: Rust-allocated label, fixed URL -----------------------------------------

#[test]
fn window_open_plans_then_validates_the_label_before_building() {
    let w = app_file("window.rs");
    let body = fn_text(&w, "window_open");
    let plan = idx(&body, "plan_window_open(", "window_open");
    let valid = idx(&body, "is_valid_window_label(", "window_open");
    let build = idx(&body, "WebviewWindowBuilder::new(", "window_open");
    assert!(
        plan < valid && valid < build,
        "plan -> is_valid_window_label -> builder"
    );
    assert!(
        body.contains("WebviewUrl::App(\"index.html\".into())"),
        "URL is fixed to index.html (no query/hash with the cluster)"
    );
    for banned in [
        "External",
        "CustomProtocol",
        "format!(",
        "on_navigation",
        "#",
        "?cluster",
    ] {
        assert!(!body.contains(banned), "window_open: `{banned}` not allowed");
    }
    assert!(body.contains(".title(window_title("), "title from window_title()");
    assert!(
        body.contains("abort_window_open("),
        "a failed build frees the slot"
    );
    assert!(!body.contains("windows.lock("), "async fn never locks `windows`");
    assert!(!body.contains(".unwrap(") && !body.contains(".expect("));
}

#[test]
fn window_open_focuses_an_existing_window() {
    let w = app_file("window.rs");
    let body = fn_text(&w, "window_open");
    let focus = idx(&body, "FocusExisting", "window_open");
    let unmin = idx(&body, ".unminimize()", "window_open");
    let show = idx(&body, ".show()", "window_open");
    let set_focus = idx(&body, ".set_focus()", "window_open");
    assert!(
        focus < unmin && unmin < show && show < set_focus,
        "unminimize -> show -> set_focus"
    );
    assert!(body.contains("focused_existing: true"));
    assert!(body.contains("focused_existing: false"));
}

#[test]
fn window_sync_helpers_own_the_lock() {
    let w = app_file("window.rs");
    for (name, inner) in [
        ("plan_window_open", ".plan_open("),
        ("take_window_intent", ".take_intent("),
        ("abort_window_open", ".abort_open("),
    ] {
        let f = fn_text(&w, name);
        assert!(f.contains(inner), "window.rs::{name} uses {inner}");
        assert!(
            f.contains("windows.lock("),
            "window.rs::{name} owns the windows lock"
        );
        assert!(
            f.contains("map_err("),
            "window.rs::{name}: poisoned lock -> static error"
        );
        assert!(!f.contains("async fn") && !f.contains(".await"));
    }
}

// ---- req 3: builders in one file, no `cw-` literal -----------------------------------

#[test]
fn window_and_webview_builders_live_only_in_window_rs() {
    for (file, code) in app_sources() {
        if file == "window.rs" {
            // CS-31 31-2 (IA-31-2-a, Opus ruling 2026-11-20): exactly two
            // builder sites - window_open and build_popout_window.
            assert_eq!(
                code.matches("WebviewWindowBuilder::new(").count(),
                2,
                "two builder sites: window_open + build_popout_window"
            );
            for name in ["window_open", "build_popout_window"] {
                assert_eq!(
                    fn_text(&code, name).matches("WebviewWindowBuilder::new(").count(),
                    1,
                    "one builder inside window.rs::{name}"
                );
            }
            continue;
        }
        for banned in [
            "WebviewWindowBuilder",
            "WindowBuilder",
            "WebviewBuilder",
            "add_child(",
        ] {
            assert!(!code.contains(banned), "{file}: `{banned}` only in window.rs");
        }
    }
}

#[test]
fn no_cw_label_literal_outside_the_prefix_constant() {
    for (file, code) in app_sources() {
        assert!(
            !code.contains("\"cw-"),
            "{file}: use WINDOW_LABEL_PREFIX, not a `cw-` literal"
        );
    }
    let core_src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let window = code_of(&core_src.join("window.rs"));
    assert_eq!(
        window.matches("\"cw-").count(),
        1,
        "k8x-core window.rs: only WINDOW_LABEL_PREFIX spells `cw-`"
    );
    assert!(window.contains("pub const WINDOW_LABEL_PREFIX: &str = \"cw-\";"));
}

// ---- req 8: no cluster names in logs ------------------------------------------------

#[test]
fn window_rs_never_logs() {
    let w = app_file("window.rs");
    for banned in [
        "info!(",
        "warn!(",
        "error!(",
        "debug!(",
        "trace!(",
        "println!(",
        "eprintln!(",
        "dbg!(",
    ] {
        assert!(
            !w.contains(banned),
            "window.rs: `{banned}` could leak a cluster name"
        );
    }
}

// ---- OQ-2c-7: main registered before any page load ------------------------------------

#[test]
fn main_is_registered_before_the_tauri_builder_runs() {
    let lib = app_file("lib.rs");
    let run = fn_text(&lib, "run");
    let register = idx(&run, "register_main(", "lib.rs::run");
    let builder = idx(&run, "tauri::Builder::default()", "lib.rs::run");
    let manage = idx(&run, ".manage(", "lib.rs::run");
    assert!(
        register < builder && builder < manage,
        "register main, then build, then manage the state"
    );
    let setup = idx(&run, ".setup(", "lib.rs::run");
    assert!(
        !run[setup..].contains("register_main("),
        "not in setup (after the main window exists)"
    );
    assert_eq!(lib.matches("register_main(").count(), 1);
}

// ---- reqs 1, 4, 5 + MAJOR-1 / MINOR-1/2: explicit capability --------------------------

#[test]
fn capability_is_an_explicit_list_without_emit_or_window_control() {
    let text = raw(&app_dir().join("capabilities").join("default.json"));
    let cap: serde_json::Value = serde_json::from_str(&text).expect("capability json");
    assert_eq!(cap["windows"], serde_json::json!(["main", "cw-*"]));
    assert!(cap.get("remote").is_none(), "no remote capability (req 5)");
    assert_eq!(
        cap["permissions"],
        serde_json::json!(["core:event:allow-listen", "core:event:allow-unlisten"]),
        "explicit list (MAJOR-1; LOW-4 23-3f): no core:default, no emit, no window/webview/app"
    );
    for banned in [
        "core:default",
        "allow-emit",
        "create",
        "set-focus",
        "close",
        "destroy",
        "set-title",
        "unminimize",
        "show",
        "navigate",
    ] {
        assert!(!text.contains(banned), "capability must not grant `{banned}`");
    }
}

#[test]
fn window_and_webview_defaults_grant_no_window_control() {
    // Req 4: the expansion of the two `default` sets kept in the capability
    // (generated by tauri-build) holds no create/focus/close/destroy/title-set.
    let text = raw(&app_dir().join("gen").join("schemas").join("acl-manifests.json"));
    let acl: serde_json::Value = serde_json::from_str(&text).expect("acl json");
    for set in ["core:window", "core:webview", "core:app"] {
        let perms = acl[set]["default_permission"]["permissions"]
            .as_array()
            .unwrap_or_else(|| panic!("{set} default permissions"));
        for p in perms {
            let p = p.as_str().expect("permission id");
            for banned in [
                "create",
                "set-focus",
                "close",
                "destroy",
                "set-title",
                "unminimize",
                "allow-show",
                "navigate",
                "emit",
            ] {
                assert!(!p.contains(banned), "{set}:default grants `{p}`");
            }
        }
    }
}

// ---- CS-31 31-2 (IA-31-2-a, Opus ruling 2026-11-20): pop-out builder -----------------
// Mirrors window_open_plans_then_validates_the_label_before_building for the
// second (and last) builder site. Planner-owned: READ-ONLY for the implementer.

#[test]
fn build_popout_window_plans_then_validates_the_label_before_building() {
    let w = app_file("window.rs");
    let sig = sig_of(&w, "build_popout_window");
    assert!(
        !sig.contains("async"),
        "build_popout_window is sync (called from the async layout_pop_out)"
    );
    assert!(
        sig.trim_end().ends_with("-> Result<(), IpcError>"),
        "build_popout_window returns Result<(), IpcError> - no label leaves Rust: {sig}"
    );
    let body = fn_text(&w, "build_popout_window");
    let plan = idx(&body, "plan_popout_window(", "build_popout_window");
    let valid = idx(&body, "is_valid_window_label(", "build_popout_window");
    let build = idx(&body, "WebviewWindowBuilder::new(", "build_popout_window");
    assert!(
        plan < valid && valid < build,
        "plan -> is_valid_window_label -> builder"
    );
    assert!(
        body.contains("WebviewUrl::App(\"index.html\".into())"),
        "URL is fixed to index.html (no query/hash with the cluster)"
    );
    for banned in [
        "External",
        "CustomProtocol",
        "format!(",
        "on_navigation",
        "#",
        "?cluster",
    ] {
        assert!(
            !body.contains(banned),
            "build_popout_window: `{banned}` not allowed"
        );
    }
    assert!(
        body.contains(".title(popout_title("),
        "title from k8x_core::window::popout_title()"
    );
    assert!(
        body.contains(".min_inner_size(POPOUT_MIN_SIZE.0, POPOUT_MIN_SIZE.1)"),
        "pop-out min size from POPOUT_MIN_SIZE"
    );
    assert!(
        w.contains("const POPOUT_MIN_SIZE: (f64, f64) = (640.0, 400.0);"),
        "POPOUT_MIN_SIZE = (640.0, 400.0) (design.md §4)"
    );
    assert!(
        body.contains("abort_window_open("),
        "a failed build frees the slot"
    );
    assert!(
        !body.contains("windows.lock("),
        "builder fn never locks `windows`"
    );
    assert!(!body.contains(".await"), "builder fn is sync");
    assert!(!body.contains(".unwrap(") && !body.contains(".expect("));
}

#[test]
fn plan_popout_window_is_a_sync_helper_owning_the_lock() {
    let w = app_file("window.rs");
    let sig = sig_of(&w, "plan_popout_window");
    assert!(
        sig.contains("source_label: &str") && sig.contains("Result<String, IpcError>"),
        "plan_popout_window(state, source_label: &str) -> Result<String, IpcError>: {sig}"
    );
    let f = fn_text(&w, "plan_popout_window");
    assert!(f.contains(".plan_popout("), "uses WindowManager::plan_popout");
    assert!(f.contains("windows.lock("), "owns the windows lock");
    assert!(f.contains("map_err("), "poisoned lock -> static error");
    assert!(!f.contains("async fn") && !f.contains(".await"));
    assert!(!f.contains(".unwrap(") && !f.contains(".expect("));
}

// ---- CS-31 31-2 IA-31-2-a security review fixes (LOW-3, NIT-4) --------------------
// Planner-owned: READ-ONLY for the implementer.

/// LOW-3: the layout state is staged for the validated label before the
/// webview exists. NIT-4: the builder fn never logs or Debug-formats.
#[test]
fn build_popout_window_stages_after_validation_and_never_logs() {
    let w = app_file("window.rs");
    let body = fn_text(&w, "build_popout_window");
    let valid = idx(&body, "is_valid_window_label(", "build_popout_window");
    let stage = idx(&body, "stage(", "build_popout_window");
    let build = idx(&body, "WebviewWindowBuilder::new(", "build_popout_window");
    assert!(
        valid < stage && stage < build,
        "is_valid_window_label -> stage(label) -> builder"
    );
    for banned in [
        "tracing::",
        "log::",
        "{:?}",
        "{:#?}",
        ":?}",
        ":#?}",
        "info!(",
        "warn!(",
        "error!(",
        "debug!(",
        "trace!(",
        "println!(",
        "eprintln!(",
        "dbg!(",
    ] {
        assert!(
            !body.contains(banned),
            "build_popout_window: `{banned}` could leak a cluster name"
        );
    }
}
