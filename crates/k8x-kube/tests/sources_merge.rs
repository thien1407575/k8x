//! CS-36 acceptance tests (slice 36-1, Zone A) — extra kubeconfig sources:
//! loader merge order, folder rules, source per context, no credential or file
//! content in any output, terminal `KUBECONFIG` list.
//!
//! Frozen contract: `openspec/changes/cs-36-kubeconfig-import/design.md` §3
//! (module `k8x_kube::kubeconfig::sources`). Planner-owned — READ-ONLY for the
//! implementer. **Red state: this file does not compile until the module
//! exists** (Zone A: the planner cannot add a stub there).
//!
//! Hermetic: every file lives in a unique child of `std::env::temp_dir()`; the
//! process environment and `~/.kube` are never read (the loader takes explicit
//! paths). All YAML is fake data (`example.com`).

use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_kube::kubeconfig::sources::{
    ExtraSource, FOLDER_MAX_FILES, MAX_EXTRA_SOURCES, MergedKubeconfig, SOURCE_FILE_MAX_BYTES, SourceKind,
    SourceOrigin, SourceStatus, base_paths, load_merged, terminal_kubeconfig_list,
};

static NEXT: AtomicU32 = AtomicU32::new(0);

/// Unique scratch directory, removed on drop.
struct Scratch(PathBuf);

impl Scratch {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs36-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).expect("test-only: mkdir");
        Scratch(p)
    }
    fn path(&self) -> &Path {
        &self.0
    }
    fn write(&self, name: &str, text: &str) -> PathBuf {
        let p = self.0.join(name);
        fs::write(&p, text).expect("test-only: write");
        p
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// One-context kubeconfig with credential markers in every secret field.
fn yaml(ctx: &str, cluster: &str, server: &str, user: &str, current: Option<&str>) -> String {
    let cur = current.map(|c| format!("current-context: {c}\n")).unwrap_or_default();
    format!(
        "apiVersion: v1\nkind: Config\n{cur}clusters:\n  - name: {cluster}\n    cluster:\n      server: {server}\n      certificate-authority-data: CA-MARKER-CS36\ncontexts:\n  - name: {ctx}\n    context: {{ cluster: {cluster}, user: {user} }}\nusers:\n  - name: {user}\n    user:\n      token: TOKEN-MARKER-CS36\n      client-key-data: KEY-MARKER-CS36\n"
    )
}

const MARKERS: &[&str] = &["TOKEN-MARKER-CS36", "KEY-MARKER-CS36", "CA-MARKER-CS36"];

fn file_src(p: &Path) -> ExtraSource {
    ExtraSource {
        kind: SourceKind::File,
        path: p.to_path_buf(),
    }
}

fn folder_src(p: &Path) -> ExtraSource {
    ExtraSource {
        kind: SourceKind::Folder,
        path: p.to_path_buf(),
    }
}

fn shown(p: &Path) -> String {
    p.display().to_string()
}

fn names(m: &MergedKubeconfig) -> Vec<&str> {
    m.contexts.iter().map(|c| c.name.as_str()).collect()
}

// ---------------------------------------------------------------------------
// Merge order (kubectl semantics, Q2 = a)
// ---------------------------------------------------------------------------

#[test]
fn cs36_base_first_then_extra_sources_in_order() {
    let s = Scratch::new("order");
    let a = s.write("a.yaml", &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None));
    let b = s.write("b.yaml", &yaml("b-ctx", "cb", "https://b.example.com:6443", "ub", None));
    let c = s.write("c.yaml", &yaml("c-ctx", "cc", "https://c.example.com:6443", "uc", None));
    let m = load_merged(&[a.clone()], &[file_src(&b), file_src(&c)]);
    assert_eq!(names(&m), ["a-ctx", "b-ctx", "c-ctx"]);
    let origins: Vec<(SourceOrigin, String)> = m.sources.iter().map(|r| (r.origin, r.path.clone())).collect();
    assert_eq!(
        origins,
        [
            (SourceOrigin::Base, shown(&a)),
            (SourceOrigin::Extra, shown(&b)),
            (SourceOrigin::Extra, shown(&c)),
        ],
        "reports follow merge order: base files, then extra sources as configured"
    );
    assert!(m.shadowed.is_empty());
}

#[test]
fn cs36_duplicate_context_name_first_wins_and_is_listed_as_shadowed() {
    let s = Scratch::new("dup");
    let a = s.write("a.yaml", &yaml("prod", "ca", "https://a.example.com:6443", "ua", None));
    let b = s.write(
        "b.yaml",
        "apiVersion: v1\nkind: Config\nclusters:\n  - name: cb\n    cluster: { server: 'https://b.example.com:6443' }\ncontexts:\n  - name: prod\n    context: { cluster: cb, user: ub }\n  - name: extra-only\n    context: { cluster: cb, user: ub }\nusers:\n  - name: ub\n    user: { token: TOKEN-MARKER-CS36 }\n",
    );
    let m = load_merged(&[a.clone()], &[file_src(&b)]);
    assert_eq!(names(&m), ["prod", "extra-only"], "one entry per name, first-seen order");
    let prod = &m.contexts[0];
    assert_eq!(prod.server.as_deref(), Some("https://a.example.com:6443"));
    assert_eq!(prod.source.as_deref(), Some(shown(&a).as_str()));
    assert_eq!(m.shadowed.len(), 1);
    assert_eq!(m.shadowed[0].name, "prod");
    assert_eq!(m.shadowed[0].source, shown(&b), "the LOSING file");
    assert_eq!(m.shadowed[0].winner, shown(&a), "the winning file");
}

#[test]
fn cs36_current_context_is_the_first_non_empty_one() {
    let s = Scratch::new("current");
    let a = s.write("a.yaml", &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None));
    let b = s.write(
        "b.yaml",
        &yaml("b-ctx", "cb", "https://b.example.com:6443", "ub", Some("b-ctx")),
    );
    let c = s.write(
        "c.yaml",
        &yaml("c-ctx", "cc", "https://c.example.com:6443", "uc", Some("c-ctx")),
    );
    let m = load_merged(&[a], &[file_src(&b), file_src(&c)]);
    let current: Vec<&str> = m
        .contexts
        .iter()
        .filter(|c| c.current)
        .map(|c| c.name.as_str())
        .collect();
    assert_eq!(current, ["b-ctx"], "kubectl: first non-empty current-context wins");
}

/// kubectl parity (design §6 R6, OQ-3 recommended answer): cluster and user
/// references resolve by NAME over the merged set, first definition wins.
#[test]
fn cs36_cluster_reference_resolves_over_the_merged_set_first_definition_wins() {
    let s = Scratch::new("refs");
    let a = s.write("a.yaml", &yaml("a-ctx", "shared", "https://a.example.com:6443", "ua", None));
    let b = s.write("b.yaml", &yaml("b-ctx", "shared", "https://b.example.com:6443", "ub", None));
    let m = load_merged(&[a], &[file_src(&b)]);
    let b_ctx = m.contexts.iter().find(|c| c.name == "b-ctx").expect("b-ctx listed");
    assert_eq!(b_ctx.server.as_deref(), Some("https://a.example.com:6443"));
}

#[test]
fn cs36_missing_base_file_is_reported_and_contributes_nothing() {
    let s = Scratch::new("base-missing");
    let gone = s.path().join("nope.yaml");
    let b = s.write("b.yaml", &yaml("b-ctx", "cb", "https://b.example.com:6443", "ub", None));
    let m = load_merged(&[gone], &[file_src(&b)]);
    assert_eq!(names(&m), ["b-ctx"]);
    let base = m
        .sources
        .iter()
        .find(|r| r.origin == SourceOrigin::Base)
        .expect("base report");
    assert_eq!(base.status, SourceStatus::Missing);
}

// ---------------------------------------------------------------------------
// ContextInfo.source and credential hygiene
// ---------------------------------------------------------------------------

#[test]
fn cs36_legacy_list_contexts_from_leaves_source_unset() {
    let s = Scratch::new("legacy");
    let a = s.write("a.yaml", &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None));
    let list = k8x_kube::kubeconfig::list_contexts_from(&a).expect("loads");
    assert!(
        list.iter().all(|c| c.source.is_none()),
        "context_infos/list_contexts_from stay path-agnostic (existing equality tests)"
    );
}

#[test]
fn cs36_nothing_leaks_credentials_into_debug_or_json() {
    let s = Scratch::new("secrets");
    let a = s.write("a.yaml", &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None));
    let b = s.write("b.yaml", &yaml("a-ctx", "cb", "https://b.example.com:6443", "ub", None));
    let m = load_merged(&[a], &[file_src(&b)]);
    let json = serde_json::to_string(&(&m.contexts, &m.shadowed, &m.sources)).expect("serializable");
    let debug = format!("{m:?} {:?} {:?} {:?}", m.contexts, m.shadowed, m.sources);
    for marker in MARKERS {
        assert!(!json.contains(marker), "JSON leaks {marker}");
        assert!(
            !debug.contains(marker),
            "Debug leaks {marker}: MergedKubeconfig must not derive Debug over the kubeconfig"
        );
    }
    assert!(json.contains("ua"), "user NAMES are references and may appear");
}

#[test]
fn cs36_invalid_file_is_reported_by_path_and_status_never_by_content() {
    let s = Scratch::new("invalid");
    let good = s.write("good.yaml", &yaml("g", "cg", "https://g.example.com:6443", "ug", None));
    let bad = s.write("bad.yaml", "contexts: [ TOKEN-MARKER-CS36 :::\n  - broken\n");
    let m = load_merged(&[good], &[file_src(&bad)]);
    assert_eq!(names(&m), ["g"], "one broken file never hides working clusters");
    let rep = m
        .sources
        .iter()
        .find(|r| r.path == shown(&bad))
        .expect("report for the bad file");
    assert_eq!(rep.status, SourceStatus::Invalid);
    let all = format!("{:?}{}", m.sources, serde_json::to_string(&m.sources).expect("json"));
    assert!(!all.contains("TOKEN-MARKER-CS36"), "no file content in any report");
}

#[test]
fn cs36_missing_extra_file_is_reported_not_fatal() {
    let s = Scratch::new("extra-missing");
    let a = s.write("a.yaml", &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None));
    let gone = s.path().join("gone.yaml");
    let m = load_merged(&[a], &[file_src(&gone)]);
    assert_eq!(names(&m), ["a-ctx"]);
    let rep = m.sources.iter().find(|r| r.path == shown(&gone)).expect("report");
    assert_eq!(rep.status, SourceStatus::Missing);
    assert_eq!(rep.origin, SourceOrigin::Extra);
}

#[test]
fn cs36_file_size_cap_is_1_mib_inclusive() {
    assert_eq!(SOURCE_FILE_MAX_BYTES, 1024 * 1024);
    let s = Scratch::new("size");
    let cap = usize::try_from(SOURCE_FILE_MAX_BYTES).expect("fits");
    let base = yaml("big-ctx", "cbig", "https://big.example.com:6443", "ubig", None);
    let pad = |total: usize| {
        let mut t = base.clone();
        t.push('#');
        while t.len() < total - 1 {
            t.push('x');
        }
        t.push('\n');
        assert_eq!(t.len(), total);
        t
    };
    let exact = s.write("exact.yaml", &pad(cap));
    let over = s.write("over.yaml", &pad(cap + 1));
    let m = load_merged(&[], &[file_src(&exact), file_src(&over)]);
    let status = |p: &Path| m.sources.iter().find(|r| r.path == shown(p)).map(|r| r.status);
    assert_eq!(status(&exact), Some(SourceStatus::Ok));
    assert_eq!(status(&over), Some(SourceStatus::TooLarge));
    assert_eq!(names(&m), ["big-ctx"], "only the file within the cap contributes");
}

#[test]
fn cs36_file_source_pointing_at_a_directory_and_folder_source_at_a_file() {
    let s = Scratch::new("kind-mismatch");
    let dir = s.path().join("d");
    fs::create_dir_all(&dir).expect("test-only: mkdir");
    let f = s.write("f.yaml", &yaml("f", "cf", "https://f.example.com:6443", "uf", None));
    let m = load_merged(&[], &[file_src(&dir), folder_src(&f)]);
    let status = |p: &Path| m.sources.iter().find(|r| r.path == shown(p)).map(|r| r.status);
    assert_eq!(status(&dir), Some(SourceStatus::NotRegularFile));
    assert_eq!(status(&f), Some(SourceStatus::NotADirectory));
    assert!(m.contexts.is_empty());
}

#[test]
fn cs36_extra_source_count_is_capped() {
    assert_eq!(MAX_EXTRA_SOURCES, 64);
    let s = Scratch::new("count-cap");
    let srcs: Vec<ExtraSource> = (0..MAX_EXTRA_SOURCES + 5)
        .map(|i| {
            let p = s.write(
                &format!("k{i:03}.yaml"),
                &yaml(&format!("c{i:03}"), "cx", "https://x.example.com:6443", "ux", None),
            );
            file_src(&p)
        })
        .collect();
    let m = load_merged(&[], &srcs);
    assert_eq!(m.contexts.len(), MAX_EXTRA_SOURCES, "sources beyond the cap are ignored");
    assert_eq!(m.sources.len(), MAX_EXTRA_SOURCES);
}

#[cfg(unix)]
#[test]
fn cs36_explicit_file_source_may_be_a_symlink_the_user_chose() {
    let s = Scratch::new("file-symlink");
    let real = s.write("real.yaml", &yaml("r", "cr", "https://r.example.com:6443", "ur", None));
    let link = s.path().join("link.yaml");
    std::os::unix::fs::symlink(&real, &link).expect("test-only: symlink");
    let m = load_merged(&[], &[file_src(&link)]);
    assert_eq!(
        names(&m),
        ["r"],
        "kubectl follows a symlinked kubeconfig; so does an explicit file source"
    );
}

// ---------------------------------------------------------------------------
// Folder rules (Q3 = a): non-recursive, files only, 100 files, 1 MiB each
// ---------------------------------------------------------------------------

#[test]
fn cs36_folder_is_non_recursive_files_only_skips_dot_files_and_sorts_bytewise() {
    assert_eq!(FOLDER_MAX_FILES, 100);
    let s = Scratch::new("folder");
    let dir = s.path().join("kc");
    fs::create_dir_all(dir.join("sub")).expect("test-only: mkdir");
    let write = |rel: &str, ctx: &str| {
        fs::write(
            dir.join(rel),
            yaml(ctx, "cx", "https://x.example.com:6443", "ux", None),
        )
        .expect("test-only: write");
    };
    write("b.yaml", "ctx-b");
    write("a.yaml", "ctx-a");
    write("C.yaml", "ctx-upper-c");
    write(".hidden.yaml", "ctx-hidden");
    write("sub/nested.yaml", "ctx-nested");
    let m = load_merged(&[], &[folder_src(&dir)]);
    assert_eq!(
        names(&m),
        ["ctx-upper-c", "ctx-a", "ctx-b"],
        "byte-wise file-name order (C < a < b); no recursion; dot files ignored"
    );
    let rep = &m.sources[0];
    assert_eq!(rep.kind, SourceKind::Folder);
    assert_eq!(rep.status, SourceStatus::Ok);
    assert_eq!(rep.files.len(), 3);
    assert!(!rep.truncated);
    assert_eq!(
        m.contexts[0].source.as_deref(),
        Some(shown(&dir.join("C.yaml")).as_str())
    );
}

#[test]
fn cs36_folder_reads_at_most_100_files_and_says_so() {
    let s = Scratch::new("folder-cap");
    let dir = s.path().join("many");
    fs::create_dir_all(&dir).expect("test-only: mkdir");
    for i in 0..=FOLDER_MAX_FILES {
        fs::write(
            dir.join(format!("f{i:03}.yaml")),
            yaml(&format!("c{i:03}"), "cx", "https://x.example.com:6443", "ux", None),
        )
        .expect("test-only: write");
    }
    let m = load_merged(&[], &[folder_src(&dir)]);
    assert_eq!(m.contexts.len(), FOLDER_MAX_FILES);
    assert!(
        m.contexts.iter().all(|c| c.name != "c100"),
        "the 101st file is never read"
    );
    let rep = &m.sources[0];
    assert_eq!(rep.files.len(), FOLDER_MAX_FILES);
    assert!(rep.truncated, "UI shows 'first 100 files read'");
}

#[test]
fn cs36_folder_per_file_errors_are_not_fatal() {
    let s = Scratch::new("folder-errors");
    let dir = s.path().join("mixed");
    fs::create_dir_all(&dir).expect("test-only: mkdir");
    fs::write(
        dir.join("a-good.yaml"),
        yaml("good", "cg", "https://g.example.com:6443", "ug", None),
    )
    .expect("test-only: write");
    fs::write(dir.join("b-bad.yaml"), "{{{{ TOKEN-MARKER-CS36 not yaml").expect("test-only: write");
    let cap = usize::try_from(SOURCE_FILE_MAX_BYTES).expect("fits");
    fs::write(dir.join("c-big.yaml"), vec![b'#'; cap + 1]).expect("test-only: write");
    let m = load_merged(&[], &[folder_src(&dir)]);
    assert_eq!(names(&m), ["good"]);
    let by_name = |n: &str| {
        m.sources[0]
            .files
            .iter()
            .find(|f| f.path.ends_with(n))
            .map(|f| f.status)
    };
    assert_eq!(by_name("a-good.yaml"), Some(SourceStatus::Ok));
    assert_eq!(by_name("b-bad.yaml"), Some(SourceStatus::Invalid));
    assert_eq!(by_name("c-big.yaml"), Some(SourceStatus::TooLarge));
    assert_eq!(m.sources[0].files[0].contexts, 1);
    assert!(!format!("{:?}", m.sources).contains("TOKEN-MARKER-CS36"));
}

#[test]
fn cs36_missing_folder_is_reported_as_missing() {
    let s = Scratch::new("folder-missing");
    let gone = s.path().join("gone-dir");
    let m = load_merged(&[], &[folder_src(&gone)]);
    assert_eq!(m.sources[0].status, SourceStatus::Missing);
    assert!(m.sources[0].files.is_empty());
}

#[cfg(unix)]
#[test]
fn cs36_folder_children_that_are_symlinks_are_not_followed() {
    let s = Scratch::new("folder-links");
    let outside = Scratch::new("folder-links-outside");
    let victim = outside.write(
        "victim.yaml",
        &yaml("victim-ctx", "cv", "https://v.example.com:6443", "uv", None),
    );
    let dir = s.path().join("kc");
    fs::create_dir_all(&dir).expect("test-only: mkdir");
    std::os::unix::fs::symlink(&victim, dir.join("link.yaml")).expect("test-only: symlink");
    let m = load_merged(&[], &[folder_src(&dir)]);
    assert!(m.contexts.is_empty(), "a symlink inside a folder is never read");
    assert_eq!(m.sources[0].files[0].status, SourceStatus::NotRegularFile);
}

#[cfg(unix)]
#[test]
fn cs36_folder_with_a_fifo_does_not_block_and_is_not_regular() {
    let s = Scratch::new("folder-fifo");
    let dir = s.path().join("kc");
    fs::create_dir_all(&dir).expect("test-only: mkdir");
    let made = std::process::Command::new("mkfifo")
        .arg(dir.join("pipe.yaml"))
        .status()
        .map(|st| st.success())
        .unwrap_or(false);
    if !made {
        return; // no mkfifo on this machine: nothing to assert
    }
    let m = load_merged(&[], &[folder_src(&dir)]);
    assert_eq!(m.sources[0].files[0].status, SourceStatus::NotRegularFile);
}

// ---------------------------------------------------------------------------
// Terminal KUBECONFIG list (DECISIONS #35): kubectl in the k8x terminal must
// see the same contexts as the picker
// ---------------------------------------------------------------------------

#[test]
fn cs36_base_paths_split_dedup_and_fall_back_to_default() {
    let p = |v: &[&str]| v.iter().map(PathBuf::from).collect::<Vec<_>>();
    assert_eq!(
        base_paths(
            Some(OsStr::new("/u/a:/u/b::/u/a")),
            Some(Path::new("/h/.kube/config")),
            ':'
        ),
        p(&["/u/a", "/u/b"]),
        "empty parts dropped, duplicates removed, order kept"
    );
    assert_eq!(
        base_paths(None, Some(Path::new("/h/.kube/config")), ':'),
        p(&["/h/.kube/config"])
    );
    assert_eq!(
        base_paths(Some(OsStr::new(":")), Some(Path::new("/h/.kube/config")), ':'),
        p(&["/h/.kube/config"]),
        "an effectively empty KUBECONFIG falls back to the default path"
    );
    assert_eq!(base_paths(None, None, ':'), Vec::<PathBuf>::new());
}

fn list(env: Option<&str>, default: Option<&str>, extra: &[&str], sep: char) -> Option<String> {
    let extra: Vec<PathBuf> = extra.iter().map(PathBuf::from).collect();
    terminal_kubeconfig_list(env.map(OsStr::new), default.map(Path::new), &extra, sep)
        .expect("ok")
        .map(|v| v.into_string().expect("utf8"))
}

#[test]
fn cs36_terminal_list_is_base_then_extra_files_deduped() {
    assert_eq!(
        list(
            Some("/u/a:/u/b"),
            Some("/h/.kube/config"),
            &["/x/1.yaml", "/u/b", "/x/2.yaml"],
            ':'
        )
        .as_deref(),
        Some("/u/a:/u/b:/x/1.yaml:/x/2.yaml")
    );
    assert_eq!(
        list(None, Some("/h/.kube/config"), &["/x/1.yaml"], ':').as_deref(),
        Some("/h/.kube/config:/x/1.yaml"),
        "no KUBECONFIG: default path first (kubectl), then the extras"
    );
    assert_eq!(
        list(Some(r"C:\u\a;D:\b"), None, &[r"C:\x\1.yaml"], ';').as_deref(),
        Some(r"C:\u\a;D:\b;C:\x\1.yaml")
    );
    assert_eq!(
        list(None, None, &[], ':'),
        None,
        "nothing to list: None, not an empty string"
    );
}

#[test]
fn cs36_terminal_list_fails_closed_on_a_separator_inside_a_path() {
    let extra = [PathBuf::from("/x/we:ird.yaml")];
    assert!(terminal_kubeconfig_list(None, Some(Path::new("/h/.kube/config")), &extra, ':').is_err());
}

#[test]
fn cs36_readable_extra_files_are_the_ok_files_of_extra_sources_in_order() {
    let s = Scratch::new("readable");
    let a = s.write("a.yaml", &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None));
    let dir = s.path().join("kc");
    fs::create_dir_all(&dir).expect("test-only: mkdir");
    fs::write(
        dir.join("1.yaml"),
        yaml("k1", "c1", "https://1.example.com:6443", "u1", None),
    )
    .expect("test-only: write");
    fs::write(dir.join("2.yaml"), "{{{{ broken").expect("test-only: write");
    fs::write(
        dir.join("3.yaml"),
        yaml("k3", "c3", "https://3.example.com:6443", "u3", None),
    )
    .expect("test-only: write");
    let gone = s.path().join("gone.yaml");
    let m = load_merged(&[a], &[folder_src(&dir), file_src(&gone)]);
    assert_eq!(
        m.readable_extra_files(),
        vec![dir.join("1.yaml"), dir.join("3.yaml")],
        "base files are not repeated (the terminal gets them from KUBECONFIG); invalid/missing are dropped"
    );
}

// ---------------------------------------------------------------------------
// Connect + terminal must see the same merged kubeconfig as the picker
// (design §3.4): the merged `Kubeconfig` stays private to the module and is
// reachable only through `MergedKubeconfig::kubeconfig()`.
// ---------------------------------------------------------------------------

#[test]
fn cs36_overlay_for_an_extra_source_context_copies_cluster_and_user_from_that_file() {
    use k8x_kube::kubeconfig::overlay::build_overlay;
    let s = Scratch::new("overlay");
    let a = s.write("a.yaml", &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None));
    let b = s.write("b.yaml", &yaml("b-ctx", "cb", "https://b.example.com:6443", "ub", None));
    let m = load_merged(&[a], &[file_src(&b)]);
    let overlay = build_overlay(m.kubeconfig(), "b-ctx", None).expect("a picker context is pinnable");
    assert_eq!(overlay.context().context.cluster, "cb");
    assert_eq!(overlay.context().context.user.as_deref(), Some("ub"));
    let text = String::from_utf8(overlay.to_json_bytes().expect("bytes")).expect("utf8");
    assert!(
        MARKERS.iter().all(|m| !text.contains(m)),
        "the overlay stays credential-free for an extra-source context"
    );
}

/// `Kubeconfig::read_from` resolves relative file references against the
/// file's own directory; the capped reader of this module MUST keep doing so
/// (design §3.3), or an imported file's CA / key / token-file silently breaks.
#[test]
fn cs36_relative_file_references_resolve_against_the_files_directory() {
    let s = Scratch::new("relative");
    let dir = s.path().join("kc");
    fs::create_dir_all(&dir).expect("test-only: mkdir");
    let text = "apiVersion: v1\nkind: Config\nclusters:\n  - name: cr\n    cluster:\n      server: https://r.example.com:6443\n      certificate-authority: ca.crt\ncontexts:\n  - name: rel\n    context: { cluster: cr, user: ur }\nusers:\n  - name: ur\n    user:\n      token-file: tok.txt\n";
    let f = dir.join("rel.yaml");
    fs::write(&f, text).expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    let kc = m.kubeconfig();
    let ca = kc.clusters[0]
        .cluster
        .as_ref()
        .and_then(|c| c.certificate_authority.clone())
        .expect("certificate-authority kept");
    assert!(Path::new(&ca).is_absolute() && Path::new(&ca).ends_with("ca.crt"), "{ca}");
    let tok = kc.auth_infos[0]
        .auth_info
        .as_ref()
        .and_then(|a| a.token_file.clone())
        .expect("token-file kept");
    assert!(Path::new(&tok).is_absolute() && Path::new(&tok).ends_with("tok.txt"), "{tok}");
    assert!(!format!("{m:?}").contains("tok.txt"), "no file reference in Debug either");
}

/// `Kubeconfig::merge` errors on a `kind` / `apiVersion` mismatch; one such
/// file must be reported `Invalid`, never fail the whole load.
#[test]
fn cs36_a_kind_mismatch_marks_only_that_file_invalid() {
    let s = Scratch::new("kind-mismatch-file");
    let a = s.write("a.yaml", &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None));
    let odd = s.write(
        "odd.yaml",
        "apiVersion: v1\nkind: NotAConfig\ncontexts:\n  - name: odd-ctx\n    context: { cluster: x, user: y }\n",
    );
    let c = s.write("c.yaml", &yaml("c-ctx", "cc", "https://c.example.com:6443", "uc", None));
    let m = load_merged(&[a], &[file_src(&odd), file_src(&c)]);
    assert_eq!(names(&m), ["a-ctx", "c-ctx"]);
    let rep = m.sources.iter().find(|r| r.path == shown(&odd)).expect("report");
    assert_eq!(rep.status, SourceStatus::Invalid);
}
