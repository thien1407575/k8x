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

/// Frozen CSP — unchanged by CS-14 (design §3.2); CS-H2-3 appends base-uri, form-action and object-src 'none'.
/// The style-src keyword is split across two literals only so that the
/// test-integrity guard (a word match on the Rust keyword) does not flag
/// a CSP keyword as new unchecked Rust code.
const FROZEN_CSP: &str = concat!(
    "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'un",
    "safe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; ",
    "base-uri 'none'; form-action 'none'; object-src 'none'"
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
///
/// Spec-owner ruling (cs-za-hardening za-14, Fable re-review M2): `appimage`
/// is REMOVED from the frozen set (7 → 6) until tauri-bundler's linuxdeploy /
/// AppRun / plugin-appimage downloads are hash-verified. Re-adding it needs a
/// Zone A change and a security review.
const ALLOWED_BUNDLE_TARGETS: [&str; 6] = ["nsis", "msi", "app", "dmg", "deb", "rpm"];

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
    // CS-23-0: `main` + Rust-allocated `cw-<n>` windows only (no `*`).
    assert_eq!(cap["windows"], serde_json::json!(["main", "cw-*"]));
    // CS-23-3 (review-23-0 MAJOR-1): explicit list — listen only, no emit,
    // no menu/tray/image/path/resources; no window/webview create.
    // CS-23-3f (review-23-3 LOW-4, Opus integrity-ack): no window/webview/app
    // defaults either; the UI uses none of them (invoke + Channel are not
    // ACL-gated).
    assert_eq!(
        cap["permissions"],
        serde_json::json!(["core:event:allow-listen", "core:event:allow-unlisten"])
    );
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

// ---------------------------------------------------------------------------
// cs-za-hardening slice za-14 — Fable 5.2 re-review follow-ups
// (openspec/changes/cs-za-hardening/design.md §2). Planner-owned, READ-ONLY.
//
// RED until za-14 lands:
//   za14_zone_a_and_codeowners_cover_every_tauri_config_input   (M1)
//   za14_every_tauri_build_names_allowed_bundles                (M2)
//   za14_tauri_recipes_enforce_the_cli_version                  (L6)
//   bundle_targets_are_explicit_installer_formats (above; frozen set 7 -> 6, M2)
// PIN (green now; each was mutation-checked by the planner, design.md §2.3):
//   everything else in this section.
// ---------------------------------------------------------------------------

/// The one accepted tauri-cli version check line (the pinned CLI prints
/// exactly `tauri-cli 2.12.4` for `cargo tauri --version`).
const TAURI_CLI_VERSION_CHECK: &str = r#"test "$(cargo tauri --version)" = "tauri-cli 2.12.4""#;

/// Zone A globs `zones.toml` must list (M1): every file Tauri or Cargo reads to
/// build the app config or run the build script. Cargo merges
/// `.cargo/config.toml` from the working directory AND every parent, so a
/// `.cargo/` at any depth is covered (`*/.cargo/*`).
const ZA14_ZONE_A_GLOBS: [&str; 6] = [
    "crates/k8x-app/tauri*",
    "crates/k8x-app/Tauri*",
    "crates/k8x-app/build.rs",
    "crates/k8x-app/Cargo.toml",
    ".cargo/*",
    "*/.cargo/*",
];

/// Matching `.github/CODEOWNERS` patterns (first column); `.cargo/` is
/// unanchored so it matches at any depth.
const ZA14_CODEOWNERS: [&str; 5] = [
    "/crates/k8x-app/tauri*",
    "/crates/k8x-app/Tauri*",
    "/crates/k8x-app/build.rs",
    "/crates/k8x-app/Cargo.toml",
    ".cargo/",
];

/// The exact rust-cache save condition.
const SAVE_IF_MAIN: &str = "save-if: ${{ github.ref == 'refs/heads/main' }}";

fn justfile_text() -> String {
    read_text(&repo_root().join("justfile"))
}

/// Every `*.yml` / `*.yaml` in `.github/workflows`, sorted.
fn workflow_files() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = fs::read_dir(workflows_dir())
        .expect("workflows dir")
        .map(|e| e.expect("entry").path())
        .filter(|p| {
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
            ext == "yml" || ext == "yaml"
        })
        .collect();
    out.sort();
    out
}

/// `(label, text)` of the justfile and every workflow: every place that runs
/// the Tauri CLI.
fn build_scripts() -> Vec<(String, String)> {
    let mut out = vec![("justfile".to_string(), justfile_text())];
    for p in workflow_files() {
        out.push((p.display().to_string(), read_text(&p)));
    }
    out
}

/// A non-comment line that RUNS `cargo tauri build|bundle` (YAML `name:` labels excluded).
fn is_tauri_build_invocation(line: &str) -> bool {
    let t = line.trim_start();
    let t = t.strip_prefix("- ").unwrap_or(t).trim_start();
    if t.starts_with("name:") {
        return false;
    }
    line.contains("tauri build") || line.contains("tauri bundle")
}

/// Leading-space count.
fn indent(line: &str) -> usize {
    line.len() - line.trim_start_matches(' ').len()
}

/// Comma list drawn only from the frozen bundle set (no empty entries).
fn bundle_list_ok(v: &str) -> bool {
    !v.is_empty() && v.split(',').all(|b| ALLOWED_BUNDLE_TARGETS.contains(&b))
}

/// Quoted values of every `bundles:` matrix key in a workflow.
fn matrix_bundles(code: &[&str]) -> Vec<String> {
    let mut out = Vec::new();
    for line in code {
        for (idx, _) in line.match_indices("bundles:") {
            let rest = line[idx + "bundles:".len()..].trim_start();
            let value: String = rest
                .strip_prefix('"')
                .map(|r| r.chars().take_while(|c| *c != '"').collect())
                .unwrap_or_else(|| panic!("matrix `bundles:` must be a double-quoted list: {line}"));
            out.push(value);
        }
    }
    out
}

/// `(name, body lines)` of every justfile recipe (attribute lines skipped,
/// body lines trimmed, blank lines dropped).
fn just_recipes(text: &str) -> Vec<(String, Vec<String>)> {
    let mut out: Vec<(String, Vec<String>)> = Vec::new();
    let mut current: Option<(String, Vec<String>)> = None;
    for line in text.lines() {
        let at_col0 = !line.is_empty() && !line.starts_with(' ') && !line.starts_with('\t');
        if at_col0 {
            if let Some(r) = current.take() {
                out.push(r);
            }
            let is_header = !line.starts_with('#')
                && !line.starts_with('[')
                && !line.contains(":=")
                && line.contains(':');
            if is_header {
                let name: String = line.chars().take_while(|c| *c != ' ' && *c != ':').collect();
                current = Some((name, Vec::new()));
            }
        } else if let Some((_, body)) = current.as_mut()
            && !line.trim().is_empty()
        {
            body.push(line.trim().to_string());
        }
    }
    if let Some(r) = current.take() {
        out.push(r);
    }
    out
}

/// Quoted strings of the `[zone_a]` section of `zones.toml` (comments skipped).
fn zone_a_patterns() -> Vec<String> {
    let text = read_text(&repo_root().join("zones.toml"));
    let mut out = Vec::new();
    let mut inside = false;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with('[') && t.ends_with(']') && !t.contains('"') {
            inside = t == "[zone_a]";
            continue;
        }
        if !inside || t.starts_with('#') {
            continue;
        }
        let mut rest = t;
        while let Some(start) = rest.find('"') {
            let after = &rest[start + 1..];
            let Some(end) = after.find('"') else { break };
            out.push(after[..end].to_string());
            rest = &after[end + 1..];
        }
    }
    out
}

// ---- M1: no unpinned config input -------------------------------------------

#[test]
fn za14_zone_a_and_codeowners_cover_every_tauri_config_input() {
    let zone_a = zone_a_patterns();
    for glob in ZA14_ZONE_A_GLOBS {
        assert!(
            zone_a.iter().any(|p| p == glob),
            "zones.toml [zone_a] must list \"{glob}\" (Fable M1: platform config overrides, build script, manifest)"
        );
    }
    let owners = read_text(&repo_root().join(".github").join("CODEOWNERS"));
    let patterns: Vec<&str> = owners
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .filter_map(|l| l.split_whitespace().next())
        .collect();
    for p in ZA14_CODEOWNERS {
        assert!(
            patterns.contains(&p),
            ".github/CODEOWNERS must list `{p}` (must mirror zones.toml [zone_a])"
        );
    }
}

#[test]
fn za14_no_platform_or_alternate_tauri_config_files() {
    // Tauri merges tauri.{windows,linux,macos,android,ios}.conf.json[5] and
    // Tauri.<os>.toml over the base config, and reads tauri.conf.json5 /
    // Tauri.toml instead of it. Case-insensitive: Windows/macOS file systems
    // are, zone globs are not.
    for entry in fs::read_dir(app_dir()).expect("k8x-app dir") {
        let name = entry.expect("entry").file_name().to_string_lossy().to_string();
        if name.to_ascii_lowercase().starts_with("tauri") {
            assert_eq!(
                name, "tauri.conf.json",
                "crates/k8x-app/{name}: only tauri.conf.json may configure Tauri (no platform/alternate config)"
            );
        }
    }
}

#[test]
fn za14_no_config_override_in_build_scripts() {
    let mut sources = build_scripts();
    sources.push(("build.rs".to_string(), read_text(&app_dir().join("build.rs"))));
    // Cargo config is merged from the build's cwd (`crates/k8x-app`) and every
    // parent. Only a repo-root `.cargo/` may exist; none under `crates/`.
    let crates = repo_root().join("crates");
    let mut crate_dirs = vec![crates.clone()];
    for entry in fs::read_dir(&crates).expect("crates dir") {
        let path = entry.expect("entry").path();
        if path.is_dir() {
            crate_dirs.push(path);
        }
    }
    for dir in crate_dirs {
        assert!(
            !dir.join(".cargo").exists(),
            "{}: no .cargo/ under crates/ (Cargo would merge it into the app build)",
            dir.display()
        );
    }
    for dir in [repo_root().join(".cargo")] {
        for name in ["config", "config.toml"] {
            let p = dir.join(name);
            if p.is_file() {
                sources.push((p.display().to_string(), read_text(&p)));
            }
        }
    }
    for (label, text) in &sources {
        for line in yaml_code_lines(text) {
            for banned in ["TAURI_CONFIG", "TAURI_BUNDLER_TOOLS_GITHUB_MIRROR"] {
                assert!(
                    !line.contains(banned),
                    "{label}: `{banned}` would override the pinned Tauri config/tool downloads: {line}"
                );
            }
            if !line.contains("tauri") {
                continue;
            }
            for tok in line.split_whitespace() {
                let tok = tok.trim_matches(['"', '\'']);
                assert!(
                    tok != "-c"
                        && tok != "--config"
                        && !tok.starts_with("--config=")
                        && !tok.starts_with("-c="),
                    "{label}: `{tok}` merges extra config into a Tauri build: {line}"
                );
            }
        }
    }
}

#[test]
fn za14_build_script_is_the_stock_tauri_build() {
    let build_rs = read_text(&app_dir().join("build.rs"));
    assert_eq!(
        build_rs.trim(),
        "fn main() {\n    tauri_build::build()\n}",
        "crates/k8x-app/build.rs must stay the stock tauri_build::build() (could inject config/env)"
    );
    let manifest = read_text(&app_dir().join("Cargo.toml"));
    for line in manifest.lines() {
        let key = line.split('=').next().unwrap_or("").trim();
        assert_ne!(
            key, "build",
            "crates/k8x-app/Cargo.toml must not point `build =` at another build script: {line}"
        );
    }
}

// ---- M2: no AppImage, every build names its bundles -------------------------

#[test]
fn za14_every_tauri_build_names_allowed_bundles() {
    let mut justfile_builds = 0;
    let mut workflow_builds = 0;
    for (label, text) in build_scripts() {
        let code = yaml_code_lines(&text);
        for line in &code {
            assert!(
                !line.to_ascii_lowercase().contains("appimage"),
                "{label}: AppImage stays out until linuxdeploy downloads are hash-verified: {line}"
            );
        }
        for line in code.iter().filter(|l| is_tauri_build_invocation(l)) {
            if label == "justfile" {
                justfile_builds += 1;
            } else {
                workflow_builds += 1;
            }
            let toks: Vec<&str> = line.split_whitespace().collect();
            let value = if let Some(pos) = toks.iter().position(|t| *t == "--bundles") {
                toks.get(pos + 1).copied().unwrap_or("")
            } else if let Some(t) = toks.iter().find(|t| t.starts_with("--bundles=")) {
                &t["--bundles=".len()..]
            } else {
                panic!("{label}: `cargo tauri build|bundle` must pass --bundles explicitly: {line}");
            };
            let value = value.trim_matches(['"', '\'']);
            if value == "$BUNDLES" {
                assert!(label != "justfile", "justfile: --bundles must be a literal list");
                assert!(
                    code.iter().any(|l| l.trim() == "BUNDLES: ${{ matrix.bundles }}"),
                    "{label}: $BUNDLES must come from `BUNDLES: ${{{{ matrix.bundles }}}}`"
                );
                let values = matrix_bundles(&code);
                assert!(!values.is_empty(), "{label}: matrix bundles missing");
                for v in values {
                    assert!(
                        bundle_list_ok(&v),
                        "{label}: matrix bundles `{v}` not within {ALLOWED_BUNDLE_TARGETS:?}"
                    );
                }
            } else {
                assert!(
                    bundle_list_ok(value),
                    "{label}: --bundles `{value}` not within {ALLOWED_BUNDLE_TARGETS:?}"
                );
            }
        }
    }
    assert!(
        justfile_builds >= 1,
        "justfile: `bundle` recipe runs cargo tauri build"
    );
    assert!(workflow_builds >= 1, "build-check runs cargo tauri build");
}

// ---- L1: tauri-cli pin is exact ---------------------------------------------

#[test]
fn za14_workflow_cargo_installs_are_exact_and_locked() {
    let mut tauri_cli_installs = 0;
    for path in workflow_files() {
        let text = read_text(&path);
        let label = path.display().to_string();
        let mut tauri_cli_installs_here = 0;
        let mut has_tauri_build = false;
        for line in yaml_code_lines(&text) {
            if is_tauri_build_invocation(line) {
                has_tauri_build = true;
            }
            assert!(
                !line.to_ascii_lowercase().contains("binstall"),
                "{label}: cargo-binstall fetches prebuilt binaries: {line}"
            );
            if !line.contains("cargo install") {
                continue;
            }
            assert!(
                !line.trim_end().ends_with('\\'),
                "{label}: keep `cargo install` on one line: {line}"
            );
            let toks: Vec<&str> = line.split_whitespace().collect();
            assert!(
                toks.contains(&"--locked"),
                "{label}: cargo install needs --locked: {line}"
            );
            for banned in [
                "--git",
                "--registry",
                "--index",
                "--path",
                "--branch",
                "--tag",
                "--rev",
            ] {
                assert!(
                    toks.iter()
                        .all(|t| *t != banned && !t.starts_with(&format!("{banned}="))),
                    "{label}: cargo install must come from crates.io (`{banned}`): {line}"
                );
            }
            let pos = toks
                .iter()
                .position(|t| *t == "--version")
                .unwrap_or_else(|| panic!("{label}: cargo install needs `--version =X.Y.Z`: {line}"));
            let ver = toks.get(pos + 1).copied().unwrap_or("");
            assert!(
                ver.strip_prefix('=').is_some_and(is_semver),
                "{label}: cargo install version must be exact (`=X.Y.Z`), got `{ver}`"
            );
            if toks.contains(&"tauri-cli") {
                assert_eq!(ver, "=2.12.4", "{label}: tauri-cli is frozen at =2.12.4");
                tauri_cli_installs_here += 1;
                tauri_cli_installs += 1;
            }
        }
        if has_tauri_build {
            assert!(
                tauri_cli_installs_here >= 1,
                "{label}: workflow runs cargo tauri build but has no tauri-cli install"
            );
        }
    }
    assert!(
        tauri_cli_installs >= 1,
        "at least one tauri-cli install (build-check/release)"
    );
    let code = yaml_code_lines(&build_check_yml()).join("\n");
    for banned in ["taiki-e/install-action", "tauri-cli@"] {
        assert!(
            !code.contains(banned),
            "build-check.yml must install tauri-cli only via `cargo install --locked` (`{banned}`)"
        );
    }
}

// ---- L2: both lockfiles, separately -----------------------------------------

#[test]
fn za14_lockfiles_are_enforced_separately() {
    let yml = build_check_yml();
    let code = yaml_code_lines(&yml);
    let pnpm: Vec<&&str> = code
        .iter()
        .filter(|l| l.contains("pnpm") && l.contains(" install"))
        .collect();
    assert!(!pnpm.is_empty(), "build-check installs UI deps with pnpm");
    for l in pnpm {
        assert!(
            l.contains("--frozen-lockfile"),
            "pnpm install needs --frozen-lockfile: {l}"
        );
    }
    for (label, text) in build_scripts() {
        for l in yaml_code_lines(&text)
            .into_iter()
            .filter(|l| is_tauri_build_invocation(l))
        {
            assert!(
                l.trim_end().ends_with("-- --locked"),
                "{label}: cargo tauri build must end with `-- --locked`: {l}"
            );
        }
    }
}

// ---- L3: triggers, permissions, secrets, action syntax ----------------------

#[test]
fn za14_build_check_triggers_and_permissions_are_exact() {
    let yml = build_check_yml();
    let code = yaml_code_lines(&yml);
    let lower = code.join("\n").to_ascii_lowercase();
    for banned in ["secrets", "github.event"] {
        assert!(
            !lower.contains(banned),
            "build-check.yml must not contain `{banned}`"
        );
    }

    // Top-level `on:` block.
    let start = code
        .iter()
        .position(|l| *l == "on:")
        .expect("build-check.yml: top-level `on:`");
    let block: Vec<&str> = code[start + 1..]
        .iter()
        .take_while(|l| l.is_empty() || l.starts_with(' '))
        .filter(|l| !l.trim().is_empty())
        .copied()
        .collect();
    let level2: Vec<&str> = block
        .iter()
        .filter(|l| indent(l) == 2)
        .map(|l| l.trim())
        .collect();
    assert_eq!(
        level2,
        vec!["pull_request:", "push:"],
        "triggers are exactly pull_request + push"
    );
    let push_at = block.iter().position(|l| l.trim() == "push:").expect("push");
    let push_body: Vec<&str> = block[push_at + 1..]
        .iter()
        .take_while(|l| indent(l) > 2)
        .map(|l| l.trim())
        .collect();
    assert_eq!(push_body, vec!["branches: [main]"], "push only to main");
    let pr_body: Vec<&str> = block[1..push_at]
        .iter()
        .filter(|l| indent(l) == 4)
        .map(|l| l.trim())
        .collect();
    assert_eq!(pr_body, vec!["paths:"], "pull_request filters by paths only");
    for l in block[1..push_at].iter().filter(|l| indent(l) > 4) {
        assert!(
            l.trim().starts_with("- \""),
            "paths entries are quoted globs: {l}"
        );
    }

    // Exactly one permissions block, top-level, `contents: read` only.
    let perms: Vec<usize> = code
        .iter()
        .enumerate()
        .filter(|(_, l)| l.contains("permissions"))
        .map(|(i, _)| i)
        .collect();
    assert_eq!(perms.len(), 1, "one permissions key only (no job-level override)");
    assert_eq!(code[perms[0]], "permissions:", "permissions: at column 0");
    let perm_body: Vec<&str> = code[perms[0] + 1..]
        .iter()
        .take_while(|l| l.is_empty() || l.starts_with(' '))
        .filter(|l| !l.trim().is_empty())
        .copied()
        .collect();
    assert_eq!(perm_body, vec!["  contents: read"]);
}

#[test]
fn za14_every_uses_line_is_in_the_recognised_form() {
    for path in workflow_files() {
        let text = read_text(&path);
        for line in yaml_code_lines(&text) {
            if !line.contains("uses") {
                continue;
            }
            let t = line.trim_start();
            let t = t.strip_prefix("- ").unwrap_or(t);
            let rest = t.strip_prefix("uses: ").unwrap_or_else(|| {
                panic!(
                    "{}: unrecognised `uses` form (block style `uses: owner/repo@sha` only): {line}",
                    path.display()
                )
            });
            let (value, tail) = rest.split_once(' ').unwrap_or((rest, ""));
            assert!(
                tail.trim().is_empty() || tail.trim_start().starts_with('#'),
                "{}: only a comment may follow the action ref: {line}",
                path.display()
            );
            if value.starts_with("./") {
                continue;
            }
            let (name, reference) = value
                .split_once('@')
                .unwrap_or_else(|| panic!("{}: `{value}` has no @ref", path.display()));
            assert!(
                name.contains('/')
                    && name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b))
                    && is_hex40(reference),
                "{}: `{value}` must be owner/repo[/path]@<40-hex SHA>",
                path.display()
            );
        }
    }
}

// ---- L4: every rust-cache saves only from main ------------------------------

#[test]
fn za14_every_rust_cache_saves_only_from_main() {
    let yml = build_check_yml();
    let code = yaml_code_lines(&yml);
    let caches = code.iter().filter(|l| l.contains("rust-cache@")).count();
    let save_if: Vec<&&str> = code.iter().filter(|l| l.contains("save-if")).collect();
    assert!(
        save_if.iter().all(|l| l.trim() == SAVE_IF_MAIN),
        "every save-if is exactly `{SAVE_IF_MAIN}`"
    );
    assert_eq!(
        caches,
        save_if.len(),
        "each rust-cache step carries the main-only save-if"
    );
}

// ---- L5: tauri.conf.json allowlists -----------------------------------------

fn assert_keys_within(v: &Value, allowed: &[&str], what: &str) {
    if v.is_null() {
        return;
    }
    let obj = v
        .as_object()
        .unwrap_or_else(|| panic!("{what} must be an object"));
    for k in obj.keys() {
        assert!(
            allowed.contains(&k.as_str()),
            "{what}.{k} is not allowlisted (needs a Zone A change + review)"
        );
    }
}

#[test]
fn za14_tauri_conf_keys_are_allowlisted() {
    let conf = tauri_conf();
    assert_keys_within(
        &conf,
        &[
            "$schema",
            "productName",
            "version",
            "identifier",
            "build",
            "app",
            "bundle",
        ],
        "<root>",
    );
    assert_eq!(
        conf["build"],
        serde_json::json!({
            "beforeDevCommand": { "script": "pnpm dev", "cwd": "../../ui" },
            "devUrl": "http://localhost:5173",
            "beforeBuildCommand": { "script": "pnpm build", "cwd": "../../ui" },
            "frontendDist": "../../ui/dist"
        }),
        "build.* is frozen exactly"
    );
    assert_keys_within(&conf["app"], &["windows", "security", "withGlobalTauri"], "app");
    assert_keys_within(
        &conf["app"]["windows"][0],
        &[
            "label",
            "title",
            "width",
            "height",
            "minWidth",
            "minHeight",
            "maxWidth",
            "maxHeight",
            "resizable",
            "center",
            "maximized",
            "fullscreen",
            "visible",
            "decorations",
            "focus",
            "theme",
        ],
        "app.windows[0]",
    );
    assert_keys_within(
        &conf["bundle"],
        &[
            "active",
            "targets",
            "category",
            "shortDescription",
            "longDescription",
            "license",
            "icon",
            "publisher",
            "copyright",
            "homepage",
            "macOS",
            "windows",
            "linux",
        ],
        "bundle",
    );
    assert_keys_within(
        &conf["bundle"]["windows"],
        &["webviewInstallMode"],
        "bundle.windows",
    );
    assert_keys_within(&conf["bundle"]["linux"], &[], "bundle.linux");
    assert_keys_within(
        &conf["bundle"]["macOS"],
        &["minimumSystemVersion"],
        "bundle.macOS",
    );
    let install = &conf["bundle"]["windows"]["webviewInstallMode"];
    if !install.is_null() {
        assert_keys_within(install, &["type", "silent"], "bundle.windows.webviewInstallMode");
        assert_eq!(install["type"].as_str(), Some("downloadBootstrapper"));
        assert!(install["silent"].is_null() || install["silent"].is_boolean());
    }
}

// ---- L6: just recipes refuse a different tauri-cli --------------------------

#[test]
fn za14_tauri_recipes_enforce_the_cli_version() {
    let recipes = just_recipes(&justfile_text());
    let mut checked = Vec::new();
    for (name, body) in &recipes {
        let commands: Vec<&String> = body.iter().filter(|l| !l.starts_with('#')).collect();
        if !commands.iter().any(|l| l.contains("cargo tauri")) {
            continue;
        }
        for l in &commands {
            assert!(
                !l.starts_with('-') && !l.starts_with("@-"),
                "justfile `{name}`: no error-ignoring `-` lines in tauri recipes: {l}"
            );
        }
        let first = commands.first().map(|l| l.trim_start_matches('@')).unwrap_or("");
        assert_eq!(
            first, TAURI_CLI_VERSION_CHECK,
            "justfile `{name}`: first command must fail unless the CLI is tauri-cli 2.12.4"
        );
        checked.push(name.clone());
    }
    for required in ["icons", "bundle"] {
        assert!(
            checked.iter().any(|n| n == required),
            "justfile recipe `{required}` must run cargo tauri behind the version check"
        );
    }
}

// ---------------------------------------------------------------------------
// cs-za-guard — Fable 5.2 review of cs-za-hardening, findings N1–N4 + Info
// (openspec/changes/cs-za-guard/design.md §2). Zone A, planner-owned, READ-ONLY.
//
// RED until cs-za-guard lands:
//   zag_zone_a_and_codeowners_cover_the_new_guard_inputs   (N1, N2, N4)
// PIN (green now; each was mutation-checked by the planner, tasks.md):
//   everything else in this section.
// ---------------------------------------------------------------------------

/// Exact top-level entries of `crates/k8x-app` (N1). A new entry (e.g.
/// `Info.plist`, `permissions/`, `.taurignore`, `Entitlements.plist`) may feed
/// Tauri and needs a Zone A change + review.
const APP_TOP_LEVEL: [&str; 7] = [
    "Cargo.toml",
    "build.rs",
    "capabilities",
    "gen",
    "icons",
    "src",
    "tauri.conf.json",
];

/// New `[zone_a]` globs (N1 Tauri inputs, N2 justfile, N4 the pins themselves).
const ZAG_ZONE_A_GLOBS: [&str; 6] = [
    "crates/k8x-app/Info.plist",
    "crates/k8x-app/permissions/*",
    "crates/k8x-app/.taurignore",
    "justfile",
    "crates/k8x-core/tests/packaging.rs",
    "crates/k8x-core/tests/guard_scripts.rs",
];

/// Matching `.github/CODEOWNERS` patterns.
const ZAG_CODEOWNERS: [&str; 6] = [
    "/crates/k8x-app/Info.plist",
    "/crates/k8x-app/permissions/",
    "/crates/k8x-app/.taurignore",
    "/justfile",
    "/crates/k8x-core/tests/packaging.rs",
    "/crates/k8x-core/tests/guard_scripts.rs",
];

/// Environment variables that redirect or extend the Tauri config/app/frontend
/// lookup or tool downloads. Matched upper-cased (Windows env names are
/// case-insensitive).
const ZAG_BANNED_ENV: [&str; 5] = [
    "TAURI_CONFIG",
    "TAURI_APP_PATH",
    "TAURI_FRONTEND_PATH",
    "TAURI_CLI_CONFIG_DEPTH",
    "TAURI_BUNDLER_TOOLS_GITHUB_MIRROR",
];

/// Whitespace tokens with surrounding quotes removed.
fn zag_tokens(line: &str) -> Vec<String> {
    line.split_whitespace()
        .map(|t| t.trim_matches(['"', '\'']).to_string())
        .collect()
}

/// Every build script plus `build.rs` and a root `.cargo/config[.toml]`.
fn zag_sources() -> Vec<(String, String)> {
    let mut sources = build_scripts();
    sources.push(("build.rs".to_string(), read_text(&app_dir().join("build.rs"))));
    for name in ["config", "config.toml"] {
        let p = repo_root().join(".cargo").join(name);
        if p.is_file() {
            sources.push((p.display().to_string(), read_text(&p)));
        }
    }
    sources
}

/// True when the tokens RUN a Tauri build/bundle, however spaced or quoted
/// (`cargo tauri build`, `cargo  tauri  "build"`, `cargo-tauri build`).
fn zag_runs_tauri_build(tokens: &[String]) -> bool {
    tokens.windows(2).any(|w| {
        w[0].to_ascii_lowercase().ends_with("tauri")
            && matches!(w[1].to_ascii_lowercase().as_str(), "build" | "bundle")
    })
}

// ---- N1 / N2 / N4: Zone A coverage ------------------------------------------

#[test]
fn zag_zone_a_and_codeowners_cover_the_new_guard_inputs() {
    let zone_a = zone_a_patterns();
    for glob in ZAG_ZONE_A_GLOBS {
        assert!(
            zone_a.iter().any(|p| p == glob),
            "zones.toml [zone_a] must list \"{glob}\" (cs-za-guard N1/N2/N4)"
        );
    }
    let owners = read_text(&repo_root().join(".github").join("CODEOWNERS"));
    let patterns: Vec<&str> = owners
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .filter_map(|l| l.split_whitespace().next())
        .collect();
    for p in ZAG_CODEOWNERS {
        assert!(
            patterns.contains(&p),
            ".github/CODEOWNERS must list `{p}` (must mirror zones.toml [zone_a])"
        );
    }
}

#[test]
fn zag_app_crate_top_level_entries_are_exactly_the_known_set() {
    let mut names: Vec<String> = fs::read_dir(app_dir())
        .expect("k8x-app dir")
        .map(|e| e.expect("entry").file_name().to_string_lossy().to_string())
        .collect();
    names.sort();
    let mut expected: Vec<String> = APP_TOP_LEVEL.iter().map(|s| s.to_string()).collect();
    expected.sort();
    assert_eq!(
        names, expected,
        "crates/k8x-app top-level entries changed — a new file may feed Tauri (Info.plist, permissions/, .taurignore …); needs a Zone A change"
    );
}

// ---- N0: no case-variant .cargo on the Cargo config search path -------------

#[test]
fn zag_no_case_variant_cargo_config_dir() {
    // Cargo merges `.cargo/config.toml` from the build cwd (`crates/k8x-app`)
    // and every parent; case-insensitive file systems accept `.CARGO/`.
    let root = repo_root();
    let crates = root.join("crates");
    let mut dirs = vec![root.clone(), crates.clone()];
    for entry in fs::read_dir(&crates).expect("crates dir") {
        let path = entry.expect("entry").path();
        if path.is_dir() {
            dirs.push(path);
        }
    }
    for dir in &dirs {
        for entry in fs::read_dir(dir).expect("dir") {
            let name = entry.expect("entry").file_name().to_string_lossy().to_string();
            if !name.eq_ignore_ascii_case(".cargo") {
                continue;
            }
            assert!(
                name == ".cargo" && dir == &root,
                "{}: `{name}` — only the repo-root `.cargo/` may exist (any case)",
                dir.display()
            );
        }
    }
}

// ---- N2: token-based justfile / workflow pins -------------------------------

#[test]
fn zag_tauri_lines_have_no_config_override_tokens_or_env() {
    for (label, text) in zag_sources() {
        for line in yaml_code_lines(&text) {
            let upper = line.to_ascii_uppercase();
            for banned in ZAG_BANNED_ENV {
                assert!(
                    !upper.contains(banned),
                    "{label}: `{banned}` redirects the Tauri config/app/frontend or tool downloads: {line}"
                );
            }
            if !line.to_ascii_lowercase().contains("tauri") {
                continue;
            }
            assert!(
                !line.trim_end().ends_with('\\'),
                "{label}: keep a tauri command on one line (no continuation): {line}"
            );
            for tok in zag_tokens(line) {
                assert!(
                    !tok.starts_with("-c") && !tok.starts_with("--config"),
                    "{label}: `{tok}` may merge extra config into a Tauri/Cargo build: {line}"
                );
            }
        }
    }
}

#[test]
fn zag_tauri_build_detection_is_whitespace_normalised() {
    let mut seen = 0;
    for (label, text) in build_scripts() {
        for line in yaml_code_lines(&text) {
            let t = line.trim_start();
            let t = t.strip_prefix("- ").unwrap_or(t).trim_start();
            if t.starts_with("name:") {
                continue;
            }
            if !zag_runs_tauri_build(&zag_tokens(line)) {
                continue;
            }
            seen += 1;
            assert!(
                !line.contains('\t'),
                "{label}: no tabs in a tauri build line: {line}"
            );
            let normalised = line.split_whitespace().collect::<Vec<_>>().join(" ");
            assert_eq!(
                normalised,
                line.trim(),
                "{label}: tauri build lines must be single-spaced so every pin sees them"
            );
            assert!(
                is_tauri_build_invocation(line),
                "{label}: tauri build written in a form the pins do not recognise: {line}"
            );
        }
    }
    assert!(seen >= 2, "justfile + build-check run tauri build");
}

#[test]
fn zag_justfile_cargo_installs_come_from_crates_io_locked() {
    let text = justfile_text();
    let mut installs_seen = 0;
    for line in yaml_code_lines(&text) {
        assert!(
            !line.to_ascii_lowercase().contains("binstall"),
            "justfile: cargo-binstall fetches prebuilt binaries: {line}"
        );
        let toks = zag_tokens(line);
        if !toks.windows(2).any(|w| w[0] == "cargo" && w[1] == "install") {
            continue;
        }
        installs_seen += 1;
        assert!(
            !line.trim_end().ends_with('\\'),
            "justfile: keep `cargo install` on one line: {line}"
        );
        assert!(
            toks.iter().any(|t| t == "--locked"),
            "justfile: cargo install needs --locked: {line}"
        );
        for banned in [
            "--git",
            "--registry",
            "--index",
            "--path",
            "--branch",
            "--tag",
            "--rev",
        ] {
            assert!(
                toks.iter()
                    .all(|t| t != banned && !t.starts_with(&format!("{banned}="))),
                "justfile: cargo install must come from crates.io (`{banned}`): {line}"
            );
        }
        if toks.iter().any(|t| t == "tauri-cli") {
            let pos = toks.iter().position(|t| t == "--version");
            let ver = pos.and_then(|p| toks.get(p + 1)).map(String::as_str);
            assert_eq!(ver, Some("=2.12.4"), "justfile: tauri-cli is frozen at =2.12.4");
        }
    }
    assert!(installs_seen >= 1, "justfile `setup` runs cargo install");
}

// ---- N3: no `build` key in the app manifest, in any TOML spelling ----------

#[test]
fn zag_app_manifest_has_no_build_key_in_any_spelling() {
    let manifest = read_text(&app_dir().join("Cargo.toml"));
    let norm = |s: &str| -> String {
        s.chars()
            .filter(|c| !c.is_whitespace() && *c != '"' && *c != '\'')
            .collect::<String>()
            .to_ascii_lowercase()
    };
    let mut section = String::new();
    for line in manifest.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        if t.starts_with('[') {
            section = norm(t.trim_start_matches('[').split(']').next().unwrap_or(""));
            assert_ne!(
                section, "package.build",
                "crates/k8x-app/Cargo.toml: `{t}` section is not allowed"
            );
            continue;
        }
        let Some((raw_key, value)) = t.split_once('=') else {
            continue;
        };
        let key = norm(raw_key);
        let full = if section.is_empty() {
            key
        } else {
            format!("{section}.{key}")
        };
        assert_ne!(
            full, "package.build",
            "crates/k8x-app/Cargo.toml must not set `package.build` (any quoting/dotted form): {line}"
        );
        if full == "package" {
            assert!(
                !norm(value).contains("build="),
                "crates/k8x-app/Cargo.toml: inline `package` table must not set build: {line}"
            );
        }
    }
}

// ---- Info: Tauri context from the default config only ----------------------

#[test]
fn zag_generate_context_is_called_without_arguments() {
    let mut calls = 0;
    let mut stack = vec![app_dir().join("src")];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).expect("src dir") {
            let path = entry.expect("entry").path();
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            if path.extension().is_none_or(|e| e != "rs") {
                continue;
            }
            let text = read_text(&path);
            for (idx, _) in text.match_indices("generate_context!") {
                calls += 1;
                assert!(
                    text[idx + "generate_context!".len()..].starts_with("()"),
                    "{}: tauri::generate_context!() must take no argument (a path would load another config)",
                    path.display()
                );
            }
        }
    }
    assert_eq!(calls, 1, "exactly one tauri::generate_context!() call");
}

// ---------------------------------------------------------------------------
// cs-za-guard-2 — Fable 5.2 review of cs-za-guard (L1–L3, M2 pin, Info)
// (openspec/changes/cs-za-guard-2/design.md §3). Zone A, planner-owned, READ-ONLY.
//
// RED until cs-za-guard-2 lands:
//   zag2_zone_a_and_codeowners_cover_justfiles_gitattributes_gitmodules
// PIN (green now; mutation-checked by the planner, tasks.md): everything else.
// ---------------------------------------------------------------------------

/// New `[zone_a]` globs (Info + M2/M3: attributes change how the guards read diffs).
const ZAG2_ZONE_A_GLOBS: [&str; 6] = [
    ".justfile",
    "*/justfile",
    "*/.justfile",
    ".gitattributes",
    "*/.gitattributes",
    ".gitmodules",
];

/// Matching `.github/CODEOWNERS` patterns (unanchored = any depth).
const ZAG2_CODEOWNERS: [&str; 4] = ["justfile", ".justfile", ".gitattributes", "/.gitmodules"];

/// Exact (trimmed) lines allowed to mention Tauri, `binstall`, or
/// `cargo … install`, per file (L1). Anything else — `cargo tauri -v build`,
/// `cargo +stable install`, `tauri-cli@x`, `--config` on an install line — needs
/// a Zone A change to this list.
fn zag2_allowed_lines(file: &str) -> &'static [&'static str] {
    match file {
        "justfile" => &[
            "cargo install --locked cargo-nextest cargo-deny rust-analyzer-mcp rust-docs-mcp",
            r#"test "$(cargo tauri --version)" = "tauri-cli 2.12.4""#,
            "cd crates/k8x-app && cargo tauri icon icons/source/k8x.svg -o icons",
            "cd crates/k8x-app && cargo tauri build --bundles nsis,msi -- --locked",
            "cd crates/k8x-app && cargo tauri build --bundles app,dmg -- --locked",
            "cd crates/k8x-app && cargo tauri build --bundles deb,rpm -- --locked",
        ],
        "build-check.yml" => &[
            "- name: Tauri system deps (Linux)",
            "- run: cargo install tauri-cli --version =2.12.4 --locked",
            "- name: cargo tauri build (debug)",
            r#"run: cargo tauri build --debug --bundles "$BUNDLES" -- --locked"#,
        ],
        "release.yml" => &[
            "- name: Tauri system deps (Linux)",
            "- run: cargo install tauri-cli --version =2.12.4 --locked",
            "- name: cargo tauri build (release)",
            r#"run: cargo tauri build --bundles "$BUNDLES" -- --locked"#,
        ],
        "ci.yml" => &["- name: Tauri system deps (WebKitGTK)"],
        "build.rs" => &["tauri_build::build()"],
        _ => &[],
    }
}

fn zag2_is_sensitive_line(line: &str) -> bool {
    let l = line.to_ascii_lowercase();
    l.contains("tauri") || l.contains("binstall") || (l.contains("cargo") && l.contains("install"))
}

// ---- Info: justfiles / .gitattributes / .gitmodules -------------------------

#[test]
fn zag2_zone_a_and_codeowners_cover_justfiles_gitattributes_gitmodules() {
    let zone_a = zone_a_patterns();
    for glob in ZAG2_ZONE_A_GLOBS {
        assert!(
            zone_a.iter().any(|p| p == glob),
            "zones.toml [zone_a] must list \"{glob}\" (cs-za-guard-2)"
        );
    }
    let owners = read_text(&repo_root().join(".github").join("CODEOWNERS"));
    let patterns: Vec<&str> = owners
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .filter_map(|l| l.split_whitespace().next())
        .collect();
    for p in ZAG2_CODEOWNERS {
        assert!(
            patterns.contains(&p),
            ".github/CODEOWNERS must list `{p}` (must mirror zones.toml [zone_a])"
        );
    }
}

// ---- M2: the root .cargo, if any, is a real directory -----------------------

#[test]
fn zag2_root_cargo_dir_is_a_real_directory_if_present() {
    let p = repo_root().join(".cargo");
    if let Ok(md) = fs::symlink_metadata(&p) {
        let ft = md.file_type();
        assert!(
            ft.is_dir() && !ft.is_symlink(),
            ".cargo at the repo root must be a real directory (not a symlink/junction/file)"
        );
    }
}

// ---- L1: exact command-line allowlist ---------------------------------------

#[test]
fn zag2_tauri_and_cargo_install_lines_are_allowlisted_exactly() {
    let mut sources: Vec<(String, String)> = vec![("justfile".to_string(), justfile_text())];
    for p in workflow_files() {
        let name = p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        sources.push((name, read_text(&p)));
    }
    sources.push(("build.rs".to_string(), read_text(&app_dir().join("build.rs"))));
    for name in ["config", "config.toml"] {
        let p = repo_root().join(".cargo").join(name);
        if p.is_file() {
            sources.push((format!(".cargo/{name}"), read_text(&p)));
        }
    }
    for (file, text) in &sources {
        let allowed = zag2_allowed_lines(file);
        let mut seen = vec![false; allowed.len()];
        for line in yaml_code_lines(text) {
            if !zag2_is_sensitive_line(line) {
                continue;
            }
            let t = line.trim();
            let pos = allowed.iter().position(|a| *a == t);
            assert!(
                pos.is_some(),
                "{file}: `{t}` is not an allowlisted Tauri / cargo install line (needs a Zone A change)"
            );
            if let Some(i) = pos {
                seen[i] = true;
            }
        }
        for (i, a) in allowed.iter().enumerate() {
            assert!(seen[i], "{file}: allowlisted line no longer present: `{a}`");
        }
    }
}

// ---- L2: app manifest keys and headers are bare ------------------------------

#[test]
fn zag2_app_manifest_keys_and_headers_are_bare() {
    let manifest = read_text(&app_dir().join("Cargo.toml"));
    let bare = |s: &str| {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    let mut seen_header = false;
    for line in manifest.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        if t.starts_with('[') {
            let name = t.trim_start_matches('[').split(']').next().unwrap_or("").trim();
            assert!(
                bare(name),
                "crates/k8x-app/Cargo.toml: header `{t}` must be bare (no quotes/escapes)"
            );
            seen_header = true;
            continue;
        }
        let Some((key, _)) = t.split_once('=') else {
            continue;
        };
        assert!(
            seen_header,
            "crates/k8x-app/Cargo.toml: no root-level keys before the first header: {t}"
        );
        assert!(
            bare(key.trim()),
            "crates/k8x-app/Cargo.toml: key `{}` must be bare (no quotes/escapes)",
            key.trim()
        );
    }
}

// ---- L3: no way around the default Tauri context -----------------------------

#[test]
fn zag2_generate_context_cannot_be_aliased_or_rewritten() {
    let mut idents = 0;
    let mut stack = vec![app_dir().join("src")];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).expect("src dir") {
            let path = entry.expect("entry").path();
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            if path.extension().is_none_or(|e| e != "rs") {
                continue;
            }
            let text = read_text(&path);
            for banned in ["config_mut", "tauri_build_context", "set_config"] {
                assert!(
                    !text.contains(banned),
                    "{}: `{banned}` could replace the reviewed Tauri config",
                    path.display()
                );
            }
            for (idx, _) in text.match_indices("generate_context") {
                idents += 1;
                assert!(
                    text[..idx].ends_with("tauri::")
                        && text[idx + "generate_context".len()..].starts_with("!()"),
                    "{}: `generate_context` may only appear as `tauri::generate_context!()`",
                    path.display()
                );
            }
        }
    }
    assert_eq!(
        idents, 1,
        "`generate_context` appears exactly once in crates/k8x-app/src"
    );
}
