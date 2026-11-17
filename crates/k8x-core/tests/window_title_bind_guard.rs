//! CS-23 slice 23-4b source-lint guard (Zone B; tasks.md 23-4b, OQ-9, review-23-3
//! deferred item). The window title is set from Rust when `cluster_connect`
//! binds (`main` and rebound windows); the webview has no `core:window`
//! permission (review-23-3 INFO-4). `k8x-app` has no test targets, so this reads
//! `commands.rs` as text (same technique as `window_open_guard.rs`).

use std::fs;
use std::path::Path;

fn commands_rs() -> String {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("k8x-app")
        .join("src")
        .join("commands.rs");
    fs::read_to_string(p)
        .expect("commands.rs must exist")
        .replace("\r\n", "\n")
}

/// Body of `cluster_connect` (up to the next top-level `pub async fn`).
fn connect_body(src: &str) -> String {
    let start = src
        .find("pub async fn cluster_connect(")
        .expect("cluster_connect must exist");
    let rest = &src[start..];
    let end = rest[1..].find("\npub async fn ").map_or(rest.len(), |i| i + 1);
    rest[..end].to_owned()
}

#[test]
fn cluster_connect_sets_the_title_from_rust_after_the_bind() {
    let body = connect_body(&commands_rs());
    let bind = body.find("bind_window(").expect("cluster_connect must bind");
    let set = body
        .find(".set_title(")
        .expect("cluster_connect must call set_title (CS-23-4b, OQ-9)");
    assert!(set > bind, "set_title must come AFTER bind_window");
    let line = body[set..].lines().next().unwrap_or_default();
    let before: String = body[..set].lines().last().unwrap_or_default().to_owned();
    let stmt = format!("{before}{line}");
    assert!(
        body[bind..].contains("window_title("),
        "the title must be built with k8x_core::window::window_title (strips control/bidi/invisible, caps 80)"
    );
    assert!(
        !stmt.contains('?'),
        "set_title failure must not fail the connect (best effort): {stmt}"
    );
}

#[test]
fn only_rust_sets_titles_the_ui_has_no_set_title_path() {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("ui")
        .join("src");
    fn walk(dir: &Path, out: &mut Vec<String>) {
        for e in fs::read_dir(dir).expect("dir").flatten() {
            let path = e.path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|x| x == "ts" || x == "tsx")
                && !path.to_string_lossy().contains(".test.")
            {
                let t = fs::read_to_string(&path).unwrap_or_default();
                if t.contains("setTitle") || t.contains("document.title") {
                    out.push(path.display().to_string());
                }
            }
        }
    }
    let mut hits = Vec::new();
    walk(&p, &mut hits);
    assert!(
        hits.is_empty(),
        "UI must not set the window title (OQ-9): {hits:?}"
    );
}
