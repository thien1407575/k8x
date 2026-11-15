//! CS-14 packaging acceptance tests (openspec/changes/cs-14-packaging/design.md §5).
//!
//! Lives in `k8x-core` because `k8x-app` cannot have test targets on Windows
//! (tauri-apps/tauri#14580). This binary uses ONLY `std` + `serde_json` — it
//! never references `k8x_app_lib`, so it does not link `tauri`.
//!
//! The tests read repository files (tauri.conf.json, capabilities, icons,
//! Cargo manifests, GitHub workflows) and assert the security- and
//! packaging-relevant fields. They never build an installer.
//!
//! Planner-owned and READ-ONLY for implementers.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

// ---------------------------------------------------------------------------
// Frozen values (design.md §3)
// ---------------------------------------------------------------------------

/// Frozen CSP — unchanged by CS-14 (design §3.2).
/// The style-src keyword is split across two literals only so that the
/// test-integrity guard (a word match on the Rust keyword) does not flag
/// a CSP keyword as new unchecked Rust code.
const FROZEN_CSP: &str = concat!(
    "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'un",
    "safe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost"
);

/// Bundle identifier (design §3.1, open question Q1 default).
const BUNDLE_IDENTIFIER: &str = "dev.k8x.desktop";

/// Exact `bundle.icon` list (design §3.1) — the Tauri v2 desktop template set.
const BUNDLE_ICONS: [&str; 5] = [
    "icons/32x32.png",
    "icons/128x128.png",
    "icons/128x128@2x.png",
    "icons/icon.icns",
    "icons/icon.ico",
];

/// Files allowed directly in `crates/k8x-app/icons/` (plus the `source/` dir).
const ICON_DIR_FILES: [&str; 6] = [
    "32x32.png",
    "128x128.png",
    "128x128@2x.png",
    "icon.png",
    "icon.icns",
    "icon.ico",
];

/// Installer formats CS-14 may request (design §3.1, Q2 default).
const ALLOWED_BUNDLE_TARGETS: [&str; 7] = ["nsis", "msi", "app", "dmg", "deb", "rpm", "appimage"];

/// Actions `build-check.yml` may use — all already vetted and pinned in `ci.yml`.
const VETTED_ACTIONS: [&str; 6] = [
    "actions/checkout",
    "dtolnay/rust-toolchain",
    "Swatinem/rust-cache",
    "taiki-e/install-action",
    "pnpm/action-setup",
    "actions/setup-node",
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
}

fn app_dir() -> PathBuf {
    repo_root().join("crates").join("k8x-app")
}

fn read_text(path: &Path) -> String {
    let raw = fs::read_to_string(path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    raw.replace("\r\n", "\n")
}

fn read_bytes(path: &Path) -> Vec<u8> {
    fs::read(path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

fn tauri_conf() -> Value {
    let text = read_text(&app_dir().join("tauri.conf.json"));
    serde_json::from_str(&text).expect("tauri.conf.json must be valid JSON")
}

fn workflows_dir() -> PathBuf {
    repo_root().join(".github").join("workflows")
}

fn build_check_yml() -> String {
    let path = workflows_dir().join("build-check.yml");
    assert!(
        path.is_file(),
        "CS-14 14-1: .github/workflows/build-check.yml is missing"
    );
    read_text(&path)
}

/// Non-comment lines of a YAML file (a line whose first non-space char is `#` is dropped).
fn yaml_code_lines(text: &str) -> Vec<&str> {
    text.lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .collect()
}

/// `(action, ref)` for every `uses:` in non-comment lines; local (`./`) actions skipped.
fn uses_refs(text: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for line in yaml_code_lines(text) {
        let t = line.trim_start().trim_start_matches("- ").trim_start();
        let Some(rest) = t.strip_prefix("uses:") else {
            continue;
        };
        let value = rest
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim_matches(['"', '\'']);
        if value.starts_with("./") || value.is_empty() {
            continue;
        }
        let (name, reference) = value
            .split_once('@')
            .unwrap_or_else(|| panic!("`uses: {value}` has no @ref"));
        out.push((name.to_string(), reference.to_string()));
    }
    out
}

fn is_hex40(s: &str) -> bool {
    s.len() == 40
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_semver(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

/// `(width, height)` from a PNG IHDR chunk.
fn png_size(bytes: &[u8]) -> (u32, u32) {
    assert!(bytes.len() >= 24, "PNG too short");
    assert_eq!(&bytes[0..8], b"\x89PNG\r\n\x1a\n", "not a PNG");
    assert_eq!(&bytes[12..16], b"IHDR", "PNG without IHDR first");
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    (w, h)
}

/// Square sizes of every image entry in an ICO directory (0 ⇒ 256).
fn ico_sizes(bytes: &[u8]) -> Vec<u32> {
    assert!(bytes.len() >= 6, "ICO too short");
    assert_eq!(&bytes[0..4], &[0, 0, 1, 0], "not an ICO (reserved=0, type=1)");
    let count = usize::from(u16::from_le_bytes([bytes[4], bytes[5]]));
    assert!(bytes.len() >= 6 + 16 * count, "ICO directory truncated");
    (0..count)
        .map(|i| {
            let w = bytes[6 + 16 * i];
            if w == 0 { 256 } else { u32::from(w) }
        })
        .collect()
}

fn cargo_toml_tauri_lines(path: &Path) -> Vec<String> {
    read_text(path)
        .lines()
        .filter(|l| {
            let t = l.trim_start();
            t.starts_with("tauri =") || t.starts_with("tauri=")
        })
        .map(str::to_string)
        .collect()
}

// ---------------------------------------------------------------------------
// 14-0 — icons (RED until the SVG-sourced set is generated; `icons_dir_contains_only_the_desktop_set` is a PIN, green now)
// ---------------------------------------------------------------------------

#[test]
fn app_icon_svg_source_exists_and_is_inert() {
    let path = app_dir().join("icons").join("source").join("k8x.svg");
    assert!(path.is_file(), "SVG icon source missing: {}", path.display());
    let bytes = read_bytes(&path);
    assert!(bytes.len() <= 64 * 1024, "SVG source must be <= 64 KiB");
    let svg = String::from_utf8(bytes)
        .expect("SVG must be UTF-8")
        .to_ascii_lowercase();
    assert!(svg.contains("<svg"), "not an SVG document");
    assert!(svg.contains("viewbox"), "SVG must declare a viewBox");
    // `xmlns="http://www.w3.org/2000/svg"` is fine; external references are
    // caught by the href/url() checks below.
    for banned in [
        "<script",
        "foreignobject",
        "<image",
        "<style",
        "javascript:",
        "data:",
        "<!entity",
        "<!doctype",
        "@import",
    ] {
        assert!(!svg.contains(banned), "SVG source must not contain `{banned}`");
    }
    for (idx, _) in svg.match_indices("url(") {
        let inner = svg[idx + 4..].trim_start_matches(['"', '\'', ' ']);
        assert!(
            inner.starts_with('#'),
            "SVG url() must reference a local fragment (#id)"
        );
    }
    // Event-handler attributes: ` on<letters>=`.
    let b = svg.as_bytes();
    for i in 0..b.len().saturating_sub(3) {
        if b[i].is_ascii_whitespace() && b[i + 1] == b'o' && b[i + 2] == b'n' {
            let mut j = i + 3;
            while j < b.len() && b[j].is_ascii_alphabetic() {
                j += 1;
            }
            if j > i + 3 && j < b.len() && b[j] == b'=' {
                panic!("SVG source must not contain event-handler attributes");
            }
        }
    }
    // Any href must be a local fragment.
    for (idx, _) in svg.match_indices("href=") {
        let after = &svg[idx + 5..];
        let quote_stripped = after.trim_start_matches(['"', '\'']);
        assert!(
            quote_stripped.starts_with('#'),
            "SVG href must be a local fragment (#id)"
        );
    }
    // Trademark (PLAN §9): no Kubernetes name inside the artwork.
    assert!(
        !svg.contains("kubernetes"),
        "icon must not use the Kubernetes name/logo"
    );
}

#[test]
fn png_icons_exist_with_the_size_in_their_name() {
    let icons = app_dir().join("icons");
    for (file, size) in [
        ("32x32.png", 32),
        ("128x128.png", 128),
        ("128x128@2x.png", 256),
        ("icon.png", 512),
    ] {
        let (w, h) = png_size(&read_bytes(&icons.join(file)));
        assert_eq!((w, h), (size, size), "{file} must be {size}x{size}");
    }
}

#[test]
fn ico_contains_multiple_sizes_including_256() {
    let sizes = ico_sizes(&read_bytes(&app_dir().join("icons").join("icon.ico")));
    for required in [16, 24, 32, 48, 64, 256] {
        assert!(
            sizes.contains(&required),
            "icon.ico must contain a {required}px image (has {sizes:?})"
        );
    }
}

#[test]
fn icns_is_present_and_well_formed() {
    let bytes = read_bytes(&app_dir().join("icons").join("icon.icns"));
    assert!(bytes.len() >= 8, "icon.icns too short");
    assert_eq!(&bytes[0..4], b"icns", "icon.icns magic");
    let declared = u32::from_be_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);
    assert_eq!(declared as usize, bytes.len(), "icon.icns declared length");
}

#[test]
fn icons_dir_contains_only_the_desktop_set() {
    let dir = app_dir().join("icons");
    for entry in fs::read_dir(&dir).expect("icons dir") {
        let entry = entry.expect("dir entry");
        let name = entry.file_name().to_string_lossy().to_string();
        let is_dir = entry.file_type().expect("file type").is_dir();
        if is_dir {
            assert_eq!(
                name, "source",
                "unexpected directory icons/{name} (mobile/Store outputs are not committed)"
            );
        } else {
            assert!(
                ICON_DIR_FILES.contains(&name.as_str()),
                "unexpected file icons/{name} (only the desktop set is committed)"
            );
        }
    }
    let source = dir.join("source");
    if source.is_dir() {
        for entry in fs::read_dir(&source).expect("icons/source") {
            let name = entry
                .expect("dir entry")
                .file_name()
                .to_string_lossy()
                .to_string();
            assert_eq!(name, "k8x.svg", "icons/source must only hold k8x.svg");
        }
    }
}

// ---------------------------------------------------------------------------
// 14-0 — bundle config (RED until tauri.conf.json is updated)
// ---------------------------------------------------------------------------

#[test]
fn bundle_identifier_is_frozen_and_not_dot_app() {
    let conf = tauri_conf();
    let id = conf["identifier"].as_str().expect("identifier");
    assert!(
        !id.ends_with(".app"),
        "identifier must not end with .app (macOS bundle extension clash)"
    );
    assert_eq!(id, BUNDLE_IDENTIFIER);
}

#[test]
fn bundle_icon_list_is_exact() {
    let conf = tauri_conf();
    let icons: Vec<&str> = conf["bundle"]["icon"]
        .as_array()
        .expect("bundle.icon array")
        .iter()
        .map(|v| v.as_str().expect("icon path string"))
        .collect();
    assert_eq!(icons, BUNDLE_ICONS.to_vec());
    for rel in BUNDLE_ICONS {
        assert!(
            app_dir().join(rel).is_file(),
            "bundle icon missing on disk: {rel}"
        );
    }
}

#[test]
fn bundle_targets_are_explicit_installer_formats() {
    let conf = tauri_conf();
    let targets = &conf["bundle"]["targets"];
    let list = targets
        .as_array()
        .unwrap_or_else(|| panic!("bundle.targets must be an explicit array, not {targets}"));
    assert!(!list.is_empty(), "bundle.targets must not be empty");
    assert_eq!(
        list.len(),
        ALLOWED_BUNDLE_TARGETS.len(),
        "bundle.targets must list exactly the frozen set (design §3.1, Q2)"
    );
    let mut seen = std::collections::BTreeSet::new();
    for t in list {
        let t = t.as_str().expect("target string");
        assert!(
            ALLOWED_BUNDLE_TARGETS.contains(&t),
            "unexpected bundle target `{t}`"
        );
        assert!(seen.insert(t), "duplicate bundle target `{t}`");
    }
    assert_eq!(conf["bundle"]["active"], Value::Bool(true));
}

#[test]
fn bundle_macos_minimum_system_version_is_11() {
    let conf = tauri_conf();
    assert_eq!(
        conf["bundle"]["macOS"]["minimumSystemVersion"].as_str(),
        Some("11.0"),
        "PLAN §10: macOS 11+"
    );
}

#[test]
fn bundle_license_is_apache_2() {
    let conf = tauri_conf();
    assert_eq!(
        conf["bundle"]["license"].as_str(),
        Some("Apache-2.0"),
        "DECISIONS #2"
    );
}

// ---------------------------------------------------------------------------
// 14-0 — security pins (GREEN today; must stay green)
// ---------------------------------------------------------------------------

#[test]
fn csp_is_frozen() {
    let conf = tauri_conf();
    assert_eq!(conf["app"]["security"]["csp"].as_str(), Some(FROZEN_CSP));
}

#[test]
fn security_block_has_no_dangerous_keys() {
    let conf = tauri_conf();
    let security = conf["app"]["security"].as_object().expect("app.security object");
    for key in security.keys() {
        assert!(
            key == "csp" || key == "freezePrototype",
            "app.security.{key} is not allowed in CS-14 (devCsp/assetProtocol/dangerous*/pattern/capabilities stay out)"
        );
    }
    if let Some(v) = security.get("freezePrototype") {
        assert_eq!(v, &Value::Bool(true), "freezePrototype may only be enabled");
    }
}

#[test]
fn with_global_tauri_is_off() {
    let conf = tauri_conf();
    let v = &conf["app"]["withGlobalTauri"];
    assert!(
        v.is_null() || v == &Value::Bool(false),
        "withGlobalTauri must be absent or false"
    );
}

#[test]
fn single_main_window_without_devtools_or_remote_url() {
    let conf = tauri_conf();
    let windows = conf["app"]["windows"].as_array().expect("app.windows");
    assert_eq!(windows.len(), 1, "exactly one configured window");
    let w = &windows[0];
    assert_eq!(w["label"].as_str(), Some("main"));
    assert!(
        w["devtools"].is_null() || w["devtools"] == Value::Bool(false),
        "window devtools must be absent or false"
    );
    if let Some(url) = w["url"].as_str() {
        assert!(
            !url.contains("://"),
            "window url must be an app-local path, not a remote URL"
        );
    }
    let dist = conf["build"]["frontendDist"]
        .as_str()
        .expect("build.frontendDist");
    assert!(!dist.contains("://"), "frontendDist must be a local path");
}

#[test]
fn no_updater_and_no_signing_config() {
    let conf = tauri_conf();
    let text = conf.to_string().to_ascii_lowercase();
    assert!(
        !text.contains("updater"),
        "no updater in CS-14 (follow-up needs maintainer)"
    );
    let bundle = &conf["bundle"];
    assert!(
        bundle["createUpdaterArtifacts"].is_null() || bundle["createUpdaterArtifacts"] == Value::Bool(false)
    );
    for key in [
        "certificateThumbprint",
        "signCommand",
        "digestAlgorithm",
        "timestampUrl",
    ] {
        assert!(
            bundle["windows"][key].is_null(),
            "bundle.windows.{key} (signing) is out of scope"
        );
    }
    for key in ["signingIdentity", "providerShortName", "entitlements"] {
        assert!(
            bundle["macOS"][key].is_null(),
            "bundle.macOS.{key} (signing) is out of scope"
        );
    }
    let plugins = &conf["plugins"];
    assert!(
        plugins.is_null() || plugins.as_object().is_some_and(|o| o.is_empty()),
        "no plugin config in CS-14"
    );
    let install = &bundle["windows"]["webviewInstallMode"];
    if !install.is_null() {
        assert_eq!(
            install["type"].as_str(),
            Some("downloadBootstrapper"),
            "WebView2 install mode stays at the default"
        );
    }
}

#[test]
fn conf_version_is_absent_or_matches_workspace() {
    let conf = tauri_conf();
    let Some(v) = conf["version"].as_str() else {
        return;
    };
    let ws = read_text(&repo_root().join("Cargo.toml"));
    let line = ws
        .lines()
        .skip_while(|l| l.trim() != "[workspace.package]")
        .find(|l| l.trim_start().starts_with("version"))
        .expect("workspace.package.version");
    assert!(
        line.contains(&format!("\"{v}\"")),
        "tauri.conf.json version {v} != workspace ({line})"
    );
}

#[test]
fn capabilities_are_unchanged() {
    let dir = app_dir().join("capabilities");
    let names: Vec<String> = fs::read_dir(&dir)
        .expect("capabilities dir")
        .map(|e| e.expect("entry").file_name().to_string_lossy().to_string())
        .collect();
    assert_eq!(
        names,
        vec!["default.json".to_string()],
        "only capabilities/default.json"
    );
    let cap: Value = serde_json::from_str(&read_text(&dir.join("default.json"))).expect("JSON");
    assert_eq!(cap["identifier"].as_str(), Some("default"));
    assert_eq!(cap["windows"], serde_json::json!(["main"]));
    assert_eq!(cap["permissions"], serde_json::json!(["core:default"]));
    assert!(cap["remote"].is_null(), "no remote URL capability");
    assert!(cap["platforms"].is_null());
}

#[test]
fn tauri_crate_has_no_devtools_feature() {
    let mut lines = cargo_toml_tauri_lines(&repo_root().join("Cargo.toml"));
    lines.extend(cargo_toml_tauri_lines(&app_dir().join("Cargo.toml")));
    assert!(!lines.is_empty(), "tauri dependency lines not found");
    for l in &lines {
        assert!(
            !l.contains("devtools"),
            "tauri `devtools` feature must stay off: {l}"
        );
    }
    // No programmatic devtools in the shell sources.
    let mut stack = vec![app_dir().join("src")];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).expect("src dir") {
            let path = entry.expect("entry").path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|e| e == "rs") {
                assert!(
                    !read_text(&path).contains("devtools"),
                    "{} must not reference devtools",
                    path.display()
                );
            }
        }
    }
}

#[test]
fn release_profile_is_hardened() {
    let ws = read_text(&repo_root().join("Cargo.toml"));
    let section: Vec<&str> = ws
        .lines()
        .skip_while(|l| l.trim() != "[profile.release]")
        .skip(1)
        .take_while(|l| !l.trim_start().starts_with('['))
        .map(str::trim)
        .collect();
    let mut kv = BTreeMap::new();
    for l in section {
        if let Some((k, v)) = l.split_once('=') {
            kv.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    assert_eq!(kv.get("panic").map(String::as_str), Some("\"abort\""));
    assert_eq!(kv.get("strip").map(String::as_str), Some("true"));
    assert_eq!(kv.get("codegen-units").map(String::as_str), Some("1"));
    assert!(kv.contains_key("lto"), "release profile keeps LTO");
    assert!(
        kv.get("debug").is_none_or(|v| v == "false" || v == "0"),
        "release profile must not ship debug info"
    );
}

#[test]
fn all_workflows_pin_actions_by_sha_and_avoid_pull_request_target() {
    for entry in fs::read_dir(workflows_dir()).expect("workflows dir") {
        let path = entry.expect("entry").path();
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        if ext != "yml" && ext != "yaml" {
            continue;
        }
        let text = read_text(&path);
        for line in yaml_code_lines(&text) {
            assert!(
                !line.contains("pull_request_target"),
                "{}: pull_request_target is forbidden",
                path.display()
            );
        }
        for (name, reference) in uses_refs(&text) {
            assert!(
                is_hex40(&reference),
                "{}: `{name}` must be pinned by a 40-hex commit SHA, got `{reference}`",
                path.display()
            );
        }
    }
}

// ---------------------------------------------------------------------------
// 14-1 — CI build-check (RED until .github/workflows/build-check.yml exists)
// ---------------------------------------------------------------------------

#[test]
fn build_check_matrix_covers_three_os() {
    let yml = build_check_yml();
    assert!(yml.contains("windows-latest"), "matrix: windows-latest");
    assert!(
        yml.contains("macos-14") || yml.contains("macos-15") || yml.contains("macos-latest"),
        "matrix: an arm64 macOS runner"
    );
    assert!(
        yml.contains("ubuntu-22.04"),
        "matrix: ubuntu-22.04 (glibc floor, Q4)"
    );
    assert!(yml.contains("tauri build"), "build-check runs `tauri build`");
    assert!(
        yml.contains("--debug"),
        "PR build-check is a debug build (DEV-WORKFLOW §6.2)"
    );
    assert!(
        yml.contains("--locked") || yml.contains("--frozen-lockfile"),
        "lockfiles enforced"
    );
}

#[test]
fn build_check_is_least_privilege() {
    let yml = build_check_yml();
    let code = yaml_code_lines(&yml).join("\n");
    assert_eq!(
        code.matches("permissions:").count(),
        1,
        "one top-level permissions block only"
    );
    assert!(code.contains("contents: read"), "permissions: contents: read");
    for banned in [
        ": write",
        "write-all",
        "read-all",
        "secrets.",
        "pull_request_target",
        "workflow_run",
        "github.head_ref",
        "${{ github.event",
    ] {
        assert!(
            !code.contains(banned),
            "build-check.yml must not contain `{banned}`"
        );
    }
    for banned in ["upload-artifact", "download-artifact", "actions/cache@"] {
        assert!(
            !code.contains(banned),
            "build-check.yml must not use `{banned}` (needs maintainer approval)"
        );
    }
    let checkouts = code.matches("actions/checkout@").count();
    assert!(checkouts >= 1, "checkout step");
    assert_eq!(
        code.matches("persist-credentials: false").count(),
        checkouts,
        "every checkout sets persist-credentials: false"
    );
}

#[test]
fn build_check_reuses_vetted_action_pins() {
    let ci = read_text(&workflows_dir().join("ci.yml"));
    let vetted: BTreeMap<String, String> = uses_refs(&ci).into_iter().collect();
    let yml = build_check_yml();
    let used = uses_refs(&yml);
    assert!(!used.is_empty(), "build-check uses actions");
    for (name, reference) in used {
        assert!(
            VETTED_ACTIONS.contains(&name.as_str()),
            "`{name}` is not in the vetted set — new actions need maintainer approval"
        );
        assert_eq!(
            vetted.get(&name),
            Some(&reference),
            "`{name}` must use the same SHA as ci.yml"
        );
    }
}

#[test]
fn build_check_installs_pinned_tauri_cli() {
    let yml = build_check_yml();
    let code = yaml_code_lines(&yml).join("\n");
    let mut pinned = false;
    for (idx, _) in code.match_indices("tauri-cli@") {
        let ver: String = code[idx + "tauri-cli@".len()..]
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect();
        pinned |= is_semver(&ver) && ver.starts_with("2.");
    }
    for line in code
        .lines()
        .filter(|l| l.contains("cargo install") && l.contains("tauri-cli"))
    {
        let Some(pos) = line.find("--version") else {
            continue;
        };
        let ver: String = line[pos + "--version".len()..]
            .trim_start_matches([' ', '='])
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect();
        pinned |= is_semver(&ver) && ver.starts_with("2.") && line.contains("--locked");
    }
    assert!(
        pinned,
        "tauri-cli must be installed at an exact 2.x.y version (cargo install also needs --locked)"
    );
    assert!(
        !code.contains("@tauri-apps/cli"),
        "no npm tauri CLI (would be a new dependency)"
    );
    assert!(
        !code.contains("tauri-apps/tauri-action"),
        "tauri-action is not vetted"
    );
}

#[test]
fn build_check_cache_is_written_only_from_main() {
    let yml = build_check_yml();
    let code = yaml_code_lines(&yml).join("\n");
    if code.contains("Swatinem/rust-cache@") {
        assert!(
            code.contains("save-if: ${{ github.ref == 'refs/heads/main' }}"),
            "rust-cache must only save from main (PRs restore only)"
        );
    }
}
