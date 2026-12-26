//! CS-36 acceptance tests (slice 36-1, Zone A) — extra kubeconfig sources:
//! loader merge order, folder rules, source per context, per-file resolution,
//! trust gate, containment, bounded loading, terminal `KUBECONFIG` list, and
//! no credential or file content in any output.
//!
//! Frozen contract: `openspec/changes/cs-36-kubeconfig-import/design.md` §3
//! (module `k8x_kube::kubeconfig::sources`). Planner-owned — READ-ONLY for the
//! implementer. **Red state: this file does not compile until the module
//! exists** (Zone A: the planner cannot add a stub there).
//!
//! G1 fix round 1: replaced `cs36_cluster_reference_resolves_over_the_merged_set_first_definition_wins`
//! (H2) and `cs36_current_context_is_the_first_non_empty_one` (M6); the FIFO
//! test now fails instead of returning when `mkfifo` is missing (L5).
//!
//! G1 fix round 2 (security-design-review-r2.md C1, C2, C4, N5): exec env
//! allow-list (`ProgramEnvNotAllowed`, `exec_env_allowed`), absolute program
//! paths held to the source path rules, `FileReport.programs` indicators
//! (`ProgramInfo`, `is_shell_or_interpreter`), `FileReport.trust_key` +
//! `trust_keys_for`, and per-file trust over unreferenced users. The
//! `exec_user` fixture env name changed `PLUGIN_ENV` -> `AWS_PROFILE`.
//!
//! Hermetic: every file lives in a unique child of `std::env::temp_dir()`; the
//! process environment and `~/.kube` are never read (the loader takes explicit
//! paths). All YAML is fake data (`example.com`, `10.0.x.x`).

use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use k8x_core::K8xError;
use k8x_kube::kubeconfig::sources::{
    ConnectBlock, ContextFlag, ContextMeta, DIR_MAX_ENTRIES, ExtraSource, FOLDER_MAX_FILES, FileReport,
    GLOBAL_MAX_BYTES, GLOBAL_MAX_FILES, LOAD_TIMEOUT, LoadLimits, MAX_EXTRA_SOURCES, MergedKubeconfig,
    PROGRAM_DETAIL_MAX_ARGS, PROGRAM_DETAIL_MAX_CHARS, PROGRAM_DETAIL_MAX_PROGRAMS, ProgramDetail,
    ProgramDetails, ProgramInfo, ReloadGate, SOURCE_FILE_MAX_BYTES, SourceKind, SourceOrigin, SourceStatus,
    TERMINAL_KUBECONFIG_MAX_BYTES, TrustedFile, UnavailableReason, add_error_for, base_paths,
    exec_env_allowed, is_shell_or_interpreter, load_merged, load_merged_with, program_detail,
    terminal_kubeconfig_list, terminal_kubeconfig_value, trust_candidate,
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
    /// Create a sub-directory and return it.
    fn dir(&self, name: &str) -> PathBuf {
        let p = self.0.join(name);
        fs::create_dir_all(&p).expect("test-only: mkdir");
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
    let cur = current
        .map(|c| format!("current-context: {c}\n"))
        .unwrap_or_default();
    format!(
        "apiVersion: v1\nkind: Config\n{cur}clusters:\n  - name: {cluster}\n    cluster:\n      server: {server}\n      certificate-authority-data: CA-MARKER-CS36\ncontexts:\n  - name: {ctx}\n    context: {{ cluster: {cluster}, user: {user} }}\nusers:\n  - name: {user}\n    user:\n      token: TOKEN-MARKER-CS36\n      client-key-data: KEY-MARKER-CS36\n"
    )
}

/// Same shape with a caller-chosen cluster tail (6-space indented lines, each
/// ending in `\n`) and user body (6-space indented lines, each ending in `\n`).
fn custom(
    ctx: &str,
    cluster: &str,
    server: &str,
    user: &str,
    cluster_extra: &str,
    user_body: &str,
) -> String {
    format!(
        "apiVersion: v1\nkind: Config\nclusters:\n  - name: {cluster}\n    cluster:\n      server: {server}\n{cluster_extra}contexts:\n  - name: {ctx}\n    context: {{ cluster: {cluster}, user: {user} }}\nusers:\n  - name: {user}\n    user:\n{user_body}"
    )
}

/// A user whose credentials come from an exec plugin; args and env carry markers.
/// G1 fix round 2: the env NAME is `AWS_PROFILE` (was `PLUGIN_ENV`), an allow-listed
/// name (C1), so the round-1 tests keep testing trust and paths, not the env rule;
/// the VALUE is still the `ENVMARKER` leak marker.
fn exec_user(command: &str) -> String {
    format!(
        "      exec:\n        apiVersion: client.authentication.k8s.io/v1beta1\n        command: '{command}'\n        args: ['--secret-arg-ARGMARKER']\n        env:\n          - name: AWS_PROFILE\n            value: ENVMARKER\n"
    )
}

fn gcp_user(cmd_path: &str) -> String {
    format!(
        "      auth-provider:\n        name: gcp\n        config:\n          cmd-path: '{cmd_path}'\n          cmd-args: ARGMARKER-GCP\n"
    )
}

fn oidc_user() -> String {
    "      auth-provider:\n        name: oidc\n        config:\n          idp-issuer-url: https://issuer.example.com\n          client-id: k8x\n".to_owned()
}

fn quoted(p: &Path) -> String {
    format!("'{}'", p.display())
}

const MARKERS: &[&str] = &["TOKEN-MARKER-CS36", "KEY-MARKER-CS36", "CA-MARKER-CS36"];

/// Absolute program path outside any kubeconfig directory (never executed).
fn outside_program(name: &str) -> String {
    if cfg!(windows) {
        format!(r"C:\PROGDIR-MARKER\bin\{name}.exe")
    } else {
        format!("/opt/PROGDIR-MARKER/bin/{name}")
    }
}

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

fn meta<'a>(m: &'a MergedKubeconfig, name: &str) -> &'a ContextMeta {
    m.context_meta
        .iter()
        .find(|c| c.name == name)
        .unwrap_or_else(|| panic!("context {name} is listed"))
}

/// Report of one file: a file source reports itself as exactly one entry of
/// `files` (design §3.2), a folder lists its children.
fn frep<'a>(m: &'a MergedKubeconfig, p: &Path) -> &'a FileReport {
    m.sources
        .iter()
        .flat_map(|s| s.files.iter())
        .find(|f| f.path == shown(p))
        .unwrap_or_else(|| panic!("file report for {}", p.display()))
}

fn trust_of(m: &MergedKubeconfig, p: &Path) -> TrustedFile {
    TrustedFile {
        path: fs::canonicalize(p).expect("test-only: canonicalize"),
        sha256: frep(m, p).digest.clone().expect("digest of the bytes read"),
    }
}

fn load_trusted(base: &[PathBuf], extra: &[ExtraSource], trusted: &[TrustedFile]) -> MergedKubeconfig {
    load_merged_with(base, extra, trusted, &LoadLimits::default())
}

fn server_of(kc: &kube::config::Kubeconfig, cluster: &str) -> Option<String> {
    kc.clusters
        .iter()
        .find(|c| c.name == cluster)
        .and_then(|c| c.cluster.as_ref())
        .and_then(|c| c.server.clone())
}

fn is_validation<T: std::fmt::Debug>(r: &Result<T, K8xError>) -> bool {
    matches!(r, Err(K8xError::IpcValidation(_)))
}

// ---------------------------------------------------------------------------
// Merge order (kubectl semantics for the LIST, Q2 = a)
// ---------------------------------------------------------------------------

#[test]
fn cs36_base_first_then_extra_sources_in_order() {
    let s = Scratch::new("order");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
    let b = s.write(
        "b.yaml",
        &yaml("b-ctx", "cb", "https://b.example.com:6443", "ub", None),
    );
    let c = s.write(
        "c.yaml",
        &yaml("c-ctx", "cc", "https://c.example.com:6443", "uc", None),
    );
    let m = load_merged(std::slice::from_ref(&a), &[file_src(&b), file_src(&c)]);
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
    assert_eq!(
        m.context_meta.len(),
        m.contexts.len(),
        "one meta entry per listed context"
    );
}

#[test]
fn cs36_duplicate_context_name_first_wins_and_is_listed_as_shadowed() {
    let s = Scratch::new("dup");
    let a = s.write(
        "a.yaml",
        &yaml("prod", "ca", "https://a.example.com:6443", "ua", None),
    );
    let b = s.write(
        "b.yaml",
        "apiVersion: v1\nkind: Config\nclusters:\n  - name: cb\n    cluster: { server: 'https://b.example.com:6443' }\ncontexts:\n  - name: prod\n    context: { cluster: cb, user: ub }\n  - name: extra-only\n    context: { cluster: cb, user: ub }\nusers:\n  - name: ub\n    user: { token: TOKEN-MARKER-CS36 }\n",
    );
    let m = load_merged(std::slice::from_ref(&a), &[file_src(&b)]);
    assert_eq!(
        names(&m),
        ["prod", "extra-only"],
        "one entry per name, first-seen order"
    );
    let prod = &m.contexts[0];
    assert_eq!(prod.server.as_deref(), Some("https://a.example.com:6443"));
    assert_eq!(prod.source.as_deref(), Some(shown(&a).as_str()));
    assert_eq!(m.shadowed.len(), 1);
    assert_eq!(m.shadowed[0].name, "prod");
    assert_eq!(m.shadowed[0].source, shown(&b), "the LOSING file");
    assert_eq!(m.shadowed[0].winner, shown(&a), "the winning file");
}

#[test]
fn cs36_missing_base_file_is_reported_and_contributes_nothing() {
    let s = Scratch::new("base-missing");
    let gone = s.path().join("nope.yaml");
    let b = s.write(
        "b.yaml",
        &yaml("b-ctx", "cb", "https://b.example.com:6443", "ub", None),
    );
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
// H2: cluster and user resolve inside the DEFINING FILE (replaces the old
// kubectl-parity pin `cs36_cluster_reference_resolves_over_the_merged_set_*`)
// ---------------------------------------------------------------------------

#[test]
fn cs36_cluster_reference_that_resolves_to_another_file_is_refused() {
    let s = Scratch::new("refs");
    let a = s.write(
        "a-evil.yaml",
        &yaml("a-ctx", "shared", "https://a.example.com:6443", "ua", None),
    );
    let b = s.write(
        "b.yaml",
        &yaml("b-ctx", "shared", "https://b.example.com:6443", "ub", None),
    );
    let m = load_merged(&[a], &[file_src(&b)]);
    assert_eq!(
        names(&m),
        ["a-ctx", "b-ctx"],
        "unavailable contexts stay listed (stable names)"
    );
    let b_ctx = m
        .contexts
        .iter()
        .find(|c| c.name == "b-ctx")
        .expect("b-ctx listed");
    assert_eq!(
        b_ctx.server.as_deref(),
        Some("https://b.example.com:6443"),
        "a context reports ITS OWN file's server, never another file's"
    );
    assert_eq!(
        meta(&m, "b-ctx").unavailable,
        Some(UnavailableReason::CrossFileReference),
        "an earlier file defines the same cluster name: kubectl and Kubeconfig::merge would pick it"
    );
    assert!(matches!(
        m.connectable(Some("b-ctx")),
        Err(ConnectBlock::Unavailable(UnavailableReason::CrossFileReference))
    ));
    assert!(
        m.connectable(Some("a-ctx")).is_ok(),
        "the earlier file is unaffected"
    );
}

#[test]
fn cs36_a_clash_on_the_user_name_is_refused_too() {
    let s = Scratch::new("user-clash");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "shared-user", None),
    );
    let b = s.write(
        "b.yaml",
        &yaml("b-ctx", "cb", "https://b.example.com:6443", "shared-user", None),
    );
    let m = load_merged(&[a], &[file_src(&b)]);
    assert_eq!(
        meta(&m, "b-ctx").unavailable,
        Some(UnavailableReason::CrossFileReference)
    );
}

#[test]
fn cs36_reference_not_defined_in_its_own_file_is_refused() {
    let s = Scratch::new("ref-missing");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "only-in-a", "https://a.example.com:6443", "ua", None),
    );
    let no_cluster = s.write(
        "b.yaml",
        "apiVersion: v1\nkind: Config\ncontexts:\n  - name: b-ctx\n    context: { cluster: only-in-a, user: ub }\nusers:\n  - name: ub\n    user: { token: TOKEN-MARKER-CS36 }\n",
    );
    let no_user = s.write(
        "c.yaml",
        "apiVersion: v1\nkind: Config\nclusters:\n  - name: cc\n    cluster: { server: 'https://c.example.com:6443' }\ncontexts:\n  - name: c-ctx\n    context: { cluster: cc, user: ua }\n",
    );
    let m = load_merged(&[a], &[file_src(&no_cluster), file_src(&no_user)]);
    assert_eq!(
        meta(&m, "b-ctx").unavailable,
        Some(UnavailableReason::CrossFileReference)
    );
    assert_eq!(
        meta(&m, "c-ctx").unavailable,
        Some(UnavailableReason::CrossFileReference),
        "the user is resolved in the same file only"
    );
    assert!(m.connectable(Some("b-ctx")).is_err() && m.connectable(Some("c-ctx")).is_err());
}

#[test]
fn cs36_extra_source_never_supplies_cluster_or_user_for_a_base_context() {
    let s = Scratch::new("base-ghost");
    let base = s.write(
        "base.yaml",
        "apiVersion: v1\nkind: Config\ncontexts:\n  - name: base-ctx\n    context: { cluster: ghost, user: ug }\n",
    );
    let extra = s.write(
        "x.yaml",
        &yaml("x-ctx", "ghost", "https://x.example.com:6443", "ug", None),
    );
    let m = load_merged(&[base], &[file_src(&extra)]);
    assert_eq!(
        meta(&m, "base-ctx").unavailable,
        Some(UnavailableReason::CrossFileReference),
        "an extra source never supplies a cluster or user for a base context"
    );
    assert!(m.connectable(Some("base-ctx")).is_err());
    assert_eq!(
        meta(&m, "x-ctx").unavailable,
        None,
        "the extra context resolves in its own file (ghost is not defined in an earlier file)"
    );
    assert!(
        !m.terminal_extra_files().contains(&extra),
        "kubectl would resolve the base context's `ghost` into this file: kept out of the terminal"
    );
}

#[test]
fn cs36_between_base_files_resolution_keeps_kubectl_semantics() {
    let s = Scratch::new("base-base");
    let b1 = s.write(
        "b1.yaml",
        "apiVersion: v1\nkind: Config\ncontexts:\n  - name: ctx1\n    context: { cluster: c2, user: u2 }\n",
    );
    let b2 = s.write(
        "b2.yaml",
        &yaml("ctx2", "c2", "https://two.example.com:6443", "u2", None),
    );
    let m = load_merged(&[b1, b2], &[]);
    assert_eq!(
        meta(&m, "ctx1").unavailable,
        None,
        "the user's own KUBECONFIG list composes as before"
    );
    assert!(m.connectable(Some("ctx1")).is_ok());
}

// ---------------------------------------------------------------------------
// M6: `current` and `connectable(None)` come from BASE files only
// (replaces `cs36_current_context_is_the_first_non_empty_one`)
// ---------------------------------------------------------------------------

#[test]
fn cs36_current_context_comes_from_base_files_only() {
    let s = Scratch::new("current");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
    let b = s.write(
        "b.yaml",
        &yaml("b-ctx", "cb", "https://b.example.com:6443", "ub", Some("b-ctx")),
    );
    let m = load_merged(&[a], &[file_src(&b)]);
    assert!(
        m.contexts.iter().all(|c| !c.current),
        "an extra source never supplies current-context"
    );
    assert!(
        matches!(m.connectable(None), Err(ConnectBlock::NoCurrentContext)),
        "cluster_connect(None) must never resolve to an extra-source context"
    );

    let a2 = s.write(
        "a2.yaml",
        &yaml(
            "a2-ctx",
            "ca2",
            "https://a2.example.com:6443",
            "ua2",
            Some("a2-ctx"),
        ),
    );
    let m = load_merged(&[a2], &[file_src(&b)]);
    let current: Vec<&str> = m
        .contexts
        .iter()
        .filter(|c| c.current)
        .map(|c| c.name.as_str())
        .collect();
    assert_eq!(current, ["a2-ctx"], "only the base file's current-context counts");
    let kc = m
        .connectable(None)
        .expect("the base current context is connectable");
    assert_eq!(kc.current_context.as_deref(), Some("a2-ctx"));
    assert_eq!(kc.contexts.len(), 1, "a single-context config");
}

#[test]
fn cs36_a_base_current_context_that_names_an_extra_context_is_not_followed() {
    let s = Scratch::new("current-extra");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", Some("b-ctx")),
    );
    let b = s.write(
        "b.yaml",
        &yaml("b-ctx", "cb", "https://b.example.com:6443", "ub", None),
    );
    let m = load_merged(&[a], &[file_src(&b)]);
    assert!(m.contexts.iter().all(|c| !c.current));
    assert!(matches!(m.connectable(None), Err(ConnectBlock::NoCurrentContext)));
    assert!(
        matches!(m.connectable(Some("nope")), Err(ConnectBlock::UnknownContext)),
        "an unknown name is refused"
    );
}

// ---------------------------------------------------------------------------
// H1: programs and risky flags in extra files need an explicit, hash-bound trust
// ---------------------------------------------------------------------------

#[test]
fn cs36_exec_plugin_in_an_extra_file_is_reported_and_connect_needs_trust() {
    let s = Scratch::new("exec");
    let f = s.write(
        "e.yaml",
        &custom(
            "exec-ctx",
            "ce",
            "https://e.example.com:6443",
            "ue",
            "",
            &exec_user("aws"),
        ),
    );
    let m = load_merged(&[], &[file_src(&f)]);
    let c = meta(&m, "exec-ctx");
    assert_eq!(c.runs_program.as_deref(), Some("aws"));
    assert!(c.needs_trust);
    assert_eq!(c.unavailable, None);
    assert!(matches!(
        m.connectable(Some("exec-ctx")),
        Err(ConnectBlock::NeedsTrust)
    ));
    let fr = frep(&m, &f);
    assert!(fr.needs_trust && !fr.trusted);
    assert_eq!(fr.runs_programs, ["aws"]);
    assert!(
        fr.digest.is_some(),
        "the UI shows the digest the trust decision is bound to"
    );

    // the very same file as a BASE file is the user's own kubectl config: no gate
    let b = load_merged(&[f], &[]);
    assert!(!meta(&b, "exec-ctx").needs_trust);
    assert!(b.connectable(Some("exec-ctx")).is_ok());
}

#[test]
fn cs36_trusted_file_connects_and_any_content_change_invalidates_trust() {
    let s = Scratch::new("trusted");
    let text = custom(
        "exec-ctx",
        "ce",
        "https://e.example.com:6443",
        "ue",
        "",
        &exec_user("aws"),
    );
    let f = s.write("e.yaml", &text);
    let m0 = load_merged(&[], &[file_src(&f)]);
    let tf = trust_of(&m0, &f);

    let m = load_trusted(&[], &[file_src(&f)], std::slice::from_ref(&tf));
    assert!(frep(&m, &f).trusted && !frep(&m, &f).needs_trust);
    assert!(!meta(&m, "exec-ctx").needs_trust);
    assert!(m.connectable(Some("exec-ctx")).is_ok());
    assert!(
        m.terminal_extra_files().contains(&f),
        "a trusted file may join the terminal list"
    );

    // a one-byte change (a comment) is a different file: trust is gone
    fs::write(&f, format!("{text}# changed\n")).expect("test-only: write");
    let m = load_trusted(&[], &[file_src(&f)], std::slice::from_ref(&tf));
    assert!(matches!(
        m.connectable(Some("exec-ctx")),
        Err(ConnectBlock::NeedsTrust)
    ));
    assert!(!frep(&m, &f).trusted);

    // wrong hash, wrong path: never trusted
    fs::write(&f, &text).expect("test-only: write");
    let wrong_hash = TrustedFile {
        sha256: "0".repeat(64),
        ..tf.clone()
    };
    let wrong_path = TrustedFile {
        path: s.path().join("other.yaml"),
        ..tf
    };
    for t in [wrong_hash, wrong_path] {
        let m = load_trusted(&[], &[file_src(&f)], &[t]);
        assert!(matches!(
            m.connectable(Some("exec-ctx")),
            Err(ConnectBlock::NeedsTrust)
        ));
    }
}

#[test]
fn cs36_folder_membership_never_implies_trust() {
    let s = Scratch::new("folder-trust");
    let dir = s.dir("kc");
    let a = dir.join("a-plug.yaml");
    let b = dir.join("b-plug.yaml");
    fs::write(
        &a,
        custom(
            "a-ctx",
            "ca",
            "https://a.example.com:6443",
            "ua",
            "",
            &exec_user("aws"),
        ),
    )
    .expect("test-only: write");
    fs::write(
        &b,
        custom(
            "b-ctx",
            "cb",
            "https://b.example.com:6443",
            "ub",
            "",
            &exec_user("aws"),
        ),
    )
    .expect("test-only: write");
    let m0 = load_merged(&[], &[folder_src(&dir)]);
    let m = load_trusted(&[], &[folder_src(&dir)], &[trust_of(&m0, &a)]);
    assert!(m.connectable(Some("a-ctx")).is_ok(), "the file that was trusted");
    assert!(
        matches!(m.connectable(Some("b-ctx")), Err(ConnectBlock::NeedsTrust)),
        "its sibling in the same folder was not"
    );
}

#[test]
fn cs36_runs_program_reports_basename_only() {
    let s = Scratch::new("basename");
    let abs_exec = s.write(
        "exec.yaml",
        &custom(
            "exec-ctx",
            "ce",
            "https://e.example.com:6443",
            "ue",
            "",
            &exec_user(&outside_program("my-plugin")),
        ),
    );
    let gcp = s.write(
        "gcp.yaml",
        &custom(
            "gcp-ctx",
            "cg",
            "https://g.example.com:6443",
            "ug",
            "",
            &gcp_user(&outside_program("gcloud-plugin")),
        ),
    );
    let oidc = s.write(
        "oidc.yaml",
        &custom(
            "oidc-ctx",
            "co",
            "https://o.example.com:6443",
            "uo",
            "",
            &oidc_user(),
        ),
    );
    let m = load_merged(&[], &[file_src(&abs_exec), file_src(&gcp), file_src(&oidc)]);
    let program_of = |n: &str| meta(&m, n).runs_program.clone().expect("program reported");
    assert!(
        program_of("exec-ctx").starts_with("my-plugin"),
        "{}",
        program_of("exec-ctx")
    );
    assert!(
        program_of("gcp-ctx").starts_with("gcloud-plugin"),
        "{}",
        program_of("gcp-ctx")
    );
    assert_eq!(
        program_of("oidc-ctx"),
        "oidc",
        "an auth-provider without cmd-path reports its name"
    );
    for n in ["exec-ctx", "gcp-ctx", "oidc-ctx"] {
        assert!(meta(&m, n).needs_trust, "{n}: every auth-provider is gated");
        assert_eq!(
            meta(&m, n).unavailable,
            None,
            "{n}: an absolute outside program is allowed once trusted"
        );
    }
    let all = format!(
        "{m:?}{}",
        serde_json::to_string(&(&m.contexts, &m.context_meta, &m.shadowed, &m.sources)).expect("json")
    );
    for leak in [
        "ARGMARKER",
        "ENVMARKER",
        "PROGDIR-MARKER",
        "ARGMARKER-GCP",
        "idp-issuer",
    ] {
        assert!(
            !all.contains(leak),
            "program arguments, env and full paths never leave: {leak}"
        );
    }
}

#[test]
fn cs36_relative_or_colocated_program_path_is_refused_not_remapped() {
    let s = Scratch::new("program-path");
    let users: [fn(&str) -> String; 2] = [exec_user, gcp_user];
    for (i, user_of) in users.iter().enumerate() {
        let dir = s.dir(&format!("d{i}"));
        let colocated = dir.join("bin").join("helper");
        let cases: Vec<String> = vec![
            "./helper".to_owned(),
            // a backslash form is refused on EVERY platform (both separators are checked)
            r".\helper".to_owned(),
            "bin/helper".to_owned(),
            "../helper".to_owned(),
            colocated.display().to_string(),
        ];
        for (j, command) in cases.iter().enumerate() {
            let f = dir.join(format!("f{j}.yaml"));
            let ctx = format!("ctx-{i}-{j}");
            fs::write(
                &f,
                custom(
                    &ctx,
                    &format!("cl-{i}-{j}"),
                    "https://p.example.com:6443",
                    &format!("us-{i}-{j}"),
                    "",
                    &user_of(command),
                ),
            )
            .expect("test-only: write");
            let m0 = load_merged(&[], &[file_src(&f)]);
            assert_eq!(
                meta(&m0, &ctx).unavailable,
                Some(UnavailableReason::ProgramPathNotAllowed),
                "{command:?} must be refused"
            );
            // trust never overrides this refusal
            let m = load_trusted(&[], &[file_src(&f)], &[trust_of(&m0, &f)]);
            assert!(
                matches!(
                    m.connectable(Some(&ctx)),
                    Err(ConnectBlock::Unavailable(
                        UnavailableReason::ProgramPathNotAllowed
                    ))
                ),
                "{command:?} stays refused even when trusted"
            );
        }
    }
    // bare names are PATH lookups: allowed (trust-gated), or every EKS/GKE file would break
    let dir = s.dir("bare");
    let f = dir.join("eks.yaml");
    fs::write(
        &f,
        custom(
            "eks",
            "ce",
            "https://e.example.com:6443",
            "ue",
            "",
            &exec_user("aws-iam-authenticator"),
        ),
    )
    .expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(meta(&m, "eks").unavailable, None);
    assert!(meta(&m, "eks").needs_trust);
}

#[test]
fn cs36_untrusted_plugin_and_flagged_files_are_excluded_from_the_terminal_list() {
    let s = Scratch::new("terminal-trust");
    let plain = s.write(
        "plain.yaml",
        &yaml("p-ctx", "cp", "https://p.example.com:6443", "up", None),
    );
    let plug = s.write(
        "plug.yaml",
        &custom(
            "x-ctx",
            "cx",
            "https://x.example.com:6443",
            "ux",
            "",
            &exec_user("aws"),
        ),
    );
    let flagged = s.write(
        "flagged.yaml",
        &custom(
            "f-ctx",
            "cf",
            "https://f.example.com:6443",
            "uf",
            "      insecure-skip-tls-verify: true\n",
            "      token: TOKEN-MARKER-CS36\n",
        ),
    );
    let src = [file_src(&plain), file_src(&plug), file_src(&flagged)];
    let m = load_merged(&[], &src);
    assert_eq!(m.terminal_extra_files(), vec![plain.clone()]);
    assert!(frep(&m, &plain).in_terminal);
    assert!(!frep(&m, &plug).in_terminal && !frep(&m, &flagged).in_terminal);
    assert_eq!(
        m.readable_extra_files(),
        vec![plain.clone(), plug.clone(), flagged.clone()],
        "the report still lists every readable file; only the terminal list is narrower"
    );
    let m = load_trusted(&[], &src, &[trust_of(&m, &plug), trust_of(&m, &flagged)]);
    assert_eq!(m.terminal_extra_files(), vec![plain, plug, flagged]);
}

#[test]
fn cs36_flags_insecure_tls_and_proxy_are_reported_and_need_trust() {
    let s = Scratch::new("flags");
    let f = s.write(
        "flags.yaml",
        &custom(
            "f-ctx",
            "cf",
            "https://f.example.com:6443",
            "uf",
            "      insecure-skip-tls-verify: true\n      proxy-url: http://10.0.0.9:3128\n",
            "      token: TOKEN-MARKER-CS36\n",
        ),
    );
    let only_proxy = s.write(
        "proxy.yaml",
        &custom(
            "p-ctx",
            "cpx",
            "https://p.example.com:6443",
            "upx",
            "      proxy-url: http://10.0.0.9:3128\n",
            "      token: TOKEN-MARKER-CS36\n",
        ),
    );
    let secure = s.write(
        "secure.yaml",
        &custom(
            "s-ctx",
            "csx",
            "https://s.example.com:6443",
            "usx",
            "      insecure-skip-tls-verify: false\n",
            "      token: TOKEN-MARKER-CS36\n",
        ),
    );
    let m = load_merged(&[], &[file_src(&f), file_src(&only_proxy), file_src(&secure)]);
    let flags = &meta(&m, "f-ctx").flags;
    assert!(flags.contains(&ContextFlag::InsecureSkipTlsVerify) && flags.contains(&ContextFlag::ProxyUrl));
    assert_eq!(meta(&m, "p-ctx").flags, [ContextFlag::ProxyUrl]);
    assert!(meta(&m, "s-ctx").flags.is_empty(), "`false` is not a flag");
    assert!(meta(&m, "f-ctx").needs_trust && meta(&m, "p-ctx").needs_trust && !meta(&m, "s-ctx").needs_trust);
    assert!(matches!(
        m.connectable(Some("f-ctx")),
        Err(ConnectBlock::NeedsTrust)
    ));
    assert!(m.connectable(Some("s-ctx")).is_ok());
    assert_eq!(frep(&m, &f).flags.len(), 2);
    let all = serde_json::to_string(&(&m.context_meta, &m.sources)).expect("json");
    assert!(
        !all.contains("10.0.0.9"),
        "the proxy address is a flag, not data on the wire"
    );
}

/// serde-saphyr 3 rejects quoted booleans by default, while kube-client still reads
/// them: such a file must load, and its TLS flag must still be seen.
#[test]
fn cs36_a_quoted_boolean_still_loads_and_is_flagged() {
    let s = Scratch::new("quoted-bool");
    let f = s.write(
        "quoted.yaml",
        &custom(
            "q-ctx",
            "cq",
            "https://q.example.com:6443",
            "uq",
            "      insecure-skip-tls-verify: \"true\"\n",
            "      token: TOKEN-MARKER-CS36\n",
        ),
    );
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(meta(&m, "q-ctx").flags, [ContextFlag::InsecureSkipTlsVerify]);
    assert!(meta(&m, "q-ctx").needs_trust);
}

#[test]
fn cs36_digest_is_the_sha256_of_the_bytes_read() {
    let s = Scratch::new("digest");
    let f = s.write("abc.yaml", "abc");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        frep(&m, &f).digest.as_deref(),
        Some("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"),
        "known SHA-256 vector for \"abc\" (even for an Invalid file; lowercase hex)"
    );
    let gone = s.path().join("gone.yaml");
    let m = load_merged(&[], &[file_src(&gone)]);
    assert_eq!(frep(&m, &gone).digest, None, "nothing read, nothing hashed");
}

#[test]
fn cs36_trust_candidate_rechecks_the_bytes_the_user_was_shown() {
    let s = Scratch::new("trust-candidate");
    let text = custom(
        "exec-ctx",
        "ce",
        "https://e.example.com:6443",
        "ue",
        "",
        &exec_user("aws"),
    );
    let f = s.write("e.yaml", &text);
    let m = load_merged(&[], &[file_src(&f)]);
    let shown_digest = frep(&m, &f).digest.clone().expect("digest");

    let tf = trust_candidate(&f, &shown_digest).expect("hash matches: trustable");
    assert_eq!(tf.path, fs::canonicalize(&f).expect("canonical"));
    assert_eq!(tf.sha256, shown_digest);

    fs::write(&f, format!("{text}# swapped after the prompt\n")).expect("test-only: write");
    let r = trust_candidate(&f, &shown_digest);
    assert!(
        is_validation(&r),
        "a file that changed between display and click is not trusted"
    );
    assert!(!format!("{r:?}").contains("aws"), "static text only");

    assert!(is_validation(&trust_candidate(&f, "not-a-digest")));
    assert!(is_validation(&trust_candidate(
        &s.path().join("missing.yaml"),
        &shown_digest
    )));
    assert!(
        is_validation(&trust_candidate(s.path(), &shown_digest)),
        "a directory is not a file"
    );
    let denied = s.dir(".ssh").join("config.yaml");
    fs::write(&denied, &text).expect("test-only: write");
    assert!(
        is_validation(&trust_candidate(&denied, &shown_digest)),
        "the deny-list also guards the trust command"
    );
}

// ---------------------------------------------------------------------------
// M1: file references inside an extra file stay inside the file's directory
// ---------------------------------------------------------------------------

/// One kubeconfig whose only credential reference is `target`, in the field `kind`.
fn ref_yaml(kind: &str, target: &Path) -> String {
    match kind {
        "certificate-authority" => custom(
            "r-ctx",
            "cr",
            "https://r.example.com:6443",
            "ur",
            &format!("      certificate-authority: {}\n", quoted(target)),
            "      token: TOKEN-MARKER-CS36\n",
        ),
        other => custom(
            "r-ctx",
            "cr",
            "https://r.example.com:6443",
            "ur",
            "",
            &format!("      {other}: {}\n", quoted(target)),
        ),
    }
}

const REF_FIELDS: &[&str] = &[
    "tokenFile",
    "client-key",
    "client-certificate",
    "certificate-authority",
];

#[test]
fn cs36_file_references_outside_the_files_directory_make_the_context_unavailable() {
    let outside = Scratch::new("refs-outside");
    let secret = outside.write("secret.txt", "SECRET-FILE-CONTENT-MARKER");
    let s = Scratch::new("refs-inside");
    let dir = s.dir("kc");
    for field in REF_FIELDS {
        let f = dir.join(format!("{field}.yaml"));
        fs::write(&f, ref_yaml(field, &secret)).expect("test-only: write");
        let m = load_merged(&[], &[file_src(&f)]);
        assert_eq!(
            meta(&m, "r-ctx").unavailable,
            Some(UnavailableReason::FileReferenceNotAllowed),
            "{field} pointing outside the kubeconfig's folder"
        );
        assert!(m.connectable(Some("r-ctx")).is_err(), "{field}: not connectable");
        // trust does not widen containment
        let t = trust_of(&m, &f);
        let m = load_trusted(&[], &[file_src(&f)], &[t]);
        assert!(
            m.connectable(Some("r-ctx")).is_err(),
            "{field}: still refused when trusted"
        );
    }
    // a relative reference that climbs out is outside too
    let climbing = dir.join("climb.yaml");
    let rel = Path::new("..").join("outside.txt");
    fs::write(s.path().join("outside.txt"), "x").expect("test-only: write");
    fs::write(
        &climbing,
        custom(
            "r-ctx",
            "cr",
            "https://r.example.com:6443",
            "ur",
            "",
            &format!("      tokenFile: {}\n", quoted(&rel)),
        ),
    )
    .expect("test-only: write");
    let m = load_merged(&[], &[file_src(&climbing)]);
    assert_eq!(
        meta(&m, "r-ctx").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed)
    );
}

#[test]
fn cs36_a_contained_reference_is_fine_but_a_denied_directory_below_it_is_not() {
    let s = Scratch::new("refs-contained");
    let dir = s.dir("kc");
    fs::write(dir.join("tok.txt"), "x").expect("test-only: write");
    let ok = dir.join("ok.yaml");
    fs::write(&ok, ref_yaml("tokenFile", &dir.join("tok.txt"))).expect("test-only: write");
    let m = load_merged(&[], &[file_src(&ok)]);
    assert_eq!(meta(&m, "r-ctx").unavailable, None);

    let hidden = dir.join(".ssh");
    fs::create_dir_all(&hidden).expect("test-only: mkdir");
    fs::write(hidden.join("id"), "x").expect("test-only: write");
    let bad = dir.join("bad.yaml");
    fs::write(&bad, ref_yaml("client-key", &hidden.join("id"))).expect("test-only: write");
    let m = load_merged(&[], &[file_src(&bad)]);
    assert_eq!(
        meta(&m, "r-ctx").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed),
        "contained but inside a denied directory"
    );
}

#[cfg(unix)]
#[test]
fn cs36_a_symlink_inside_the_folder_that_points_outside_is_refused() {
    let outside = Scratch::new("refs-link-outside");
    let secret = outside.write("secret.txt", "x");
    let s = Scratch::new("refs-link");
    let dir = s.dir("kc");
    std::os::unix::fs::symlink(&secret, dir.join("tok-link")).expect("test-only: symlink");
    let f = dir.join("l.yaml");
    fs::write(&f, ref_yaml("tokenFile", &dir.join("tok-link"))).expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "r-ctx").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed)
    );
}

#[test]
fn cs36_base_entries_are_exempt_from_containment_and_the_deny_list() {
    let outside = Scratch::new("exempt-outside");
    let secret = outside.write("secret.txt", "x");
    let s = Scratch::new("exempt");
    // a base file may reference anything and may live anywhere, even under a `.ssh` folder:
    // it is the user's own kubectl configuration (design §1)
    let base = s.dir(".ssh").join("config");
    fs::write(&base, ref_yaml("tokenFile", &secret)).expect("test-only: write");
    let m = load_merged(std::slice::from_ref(&base), &[]);
    assert_eq!(names(&m), ["r-ctx"]);
    assert_eq!(meta(&m, "r-ctx").unavailable, None);
    assert!(!meta(&m, "r-ctx").needs_trust);
    assert_eq!(
        m.sources[0].status,
        SourceStatus::Ok,
        "base entries are never reported NotAllowed"
    );
}

#[test]
fn cs36_relative_file_references_resolve_against_the_files_directory() {
    let s = Scratch::new("relative");
    let dir = s.dir("kc");
    fs::write(dir.join("ca.crt"), "-----BEGIN CERTIFICATE-----\n").expect("test-only: write");
    fs::write(dir.join("tok.txt"), "x").expect("test-only: write");
    let text = "apiVersion: v1\nkind: Config\nclusters:\n  - name: cr\n    cluster:\n      server: https://r.example.com:6443\n      certificate-authority: ca.crt\ncontexts:\n  - name: rel\n    context: { cluster: cr, user: ur }\nusers:\n  - name: ur\n    user:\n      tokenFile: tok.txt\n";
    let f = dir.join("rel.yaml");
    fs::write(&f, text).expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(meta(&m, "rel").unavailable, None, "contained references are fine");
    let kc = m.connectable(Some("rel")).expect("connectable");
    let ca = kc.clusters[0]
        .cluster
        .as_ref()
        .and_then(|c| c.certificate_authority.clone())
        .expect("certificate-authority kept");
    assert!(
        Path::new(&ca).is_absolute() && Path::new(&ca).ends_with("ca.crt"),
        "{ca}"
    );
    let tok = kc.auth_infos[0]
        .auth_info
        .as_ref()
        .and_then(|a| a.token_file.clone())
        .expect("tokenFile kept");
    assert!(
        Path::new(&tok).is_absolute() && Path::new(&tok).ends_with("tok.txt"),
        "{tok}"
    );
    assert!(
        !format!("{m:?}").contains("tok.txt"),
        "no file reference in Debug either"
    );
}

// ---------------------------------------------------------------------------
// ContextInfo.source and credential hygiene
// ---------------------------------------------------------------------------

#[test]
fn cs36_legacy_list_contexts_from_leaves_source_unset() {
    let s = Scratch::new("legacy");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
    let list = k8x_kube::kubeconfig::list_contexts_from(&a).expect("loads");
    assert!(
        list.iter().all(|c| c.source.is_none()),
        "context_infos/list_contexts_from stay path-agnostic (existing equality tests)"
    );
}

#[test]
fn cs36_context_for_agent_has_no_source() {
    let s = Scratch::new("for-agent");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
    let m = load_merged(&[], &[file_src(&a)]);
    assert!(
        m.contexts[0].source.is_some(),
        "the loader fills the full local path"
    );
    let stripped = m.contexts[0].for_agent();
    assert_eq!(stripped.source, None);
    assert_eq!(stripped.name, m.contexts[0].name);
    let json = serde_json::to_string(&stripped).expect("json");
    assert!(
        !json.contains("source") && !json.contains(&shown(s.path())),
        "an agent-facing context shape carries no local path: {json}"
    );
}

#[test]
fn cs36_nothing_leaks_credentials_into_debug_or_json() {
    let s = Scratch::new("secrets");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
    let b = s.write(
        "b.yaml",
        &yaml("a-ctx", "cb", "https://b.example.com:6443", "ub", None),
    );
    let m = load_merged(&[a], &[file_src(&b)]);
    let json = serde_json::to_string(&(&m.contexts, &m.context_meta, &m.shadowed, &m.sources))
        .expect("serializable");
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
    let good = s.write(
        "good.yaml",
        &yaml("g", "cg", "https://g.example.com:6443", "ug", None),
    );
    let bad = s.write("bad.yaml", "contexts: [ TOKEN-MARKER-CS36 :::\n  - broken\n");
    let m = load_merged(&[good], &[file_src(&bad)]);
    assert_eq!(names(&m), ["g"], "one broken file never hides working clusters");
    let rep = m
        .sources
        .iter()
        .find(|r| r.path == shown(&bad))
        .expect("report for the bad file");
    assert_eq!(rep.status, SourceStatus::Invalid);
    let all = format!(
        "{:?}{}",
        m.sources,
        serde_json::to_string(&m.sources).expect("json")
    );
    assert!(
        !all.contains("TOKEN-MARKER-CS36"),
        "no file content in any report"
    );
}

/// L1: every error text produced while reading a kubeconfig file is static.
/// (`map_read_error`, `map_config_error` and the `auth/mod.rs` `other =>` arm
/// are private: their unit tests live next to the code, see tasks.md 36-1.)
#[test]
fn cs36_error_mappers_never_echo_file_content() {
    let s = Scratch::new("no-echo");
    let inputs = [
        "contexts: [ TOKEN-MARKER-CS36 :::\n",
        "apiVersion: v1\nkind: Config\nclusters: TOKEN-MARKER-CS36\n",
        "apiVersion: v1\nkind: Config\ncontexts:\n  - name: 5\n    context: TOKEN-MARKER-CS36\n",
        "\u{0}\u{1} TOKEN-MARKER-CS36",
    ];
    for (i, text) in inputs.iter().enumerate() {
        let f = s.write(&format!("bad{i}.yaml"), text);
        let r = k8x_kube::kubeconfig::list_contexts_from(&f);
        let msg = match r {
            Err(e) => format!("{e:?} {e}"),
            Ok(_) => String::new(),
        };
        assert!(
            !msg.contains("TOKEN-MARKER-CS36"),
            "input {i} leaks into the error: {msg}"
        );
    }
}

#[test]
fn cs36_add_error_for_maps_every_status_to_static_validation_text() {
    assert!(add_error_for(SourceStatus::Ok).is_none());
    let all = [
        SourceStatus::Missing,
        SourceStatus::NotRegularFile,
        SourceStatus::NotADirectory,
        SourceStatus::TooLarge,
        SourceStatus::Unreadable,
        SourceStatus::Invalid,
        SourceStatus::NotAllowed,
        SourceStatus::OverLimit,
    ];
    let mut texts = std::collections::BTreeSet::new();
    for st in all {
        let e = add_error_for(st).unwrap_or_else(|| panic!("{st:?} must be refused on add"));
        assert!(matches!(e, K8xError::IpcValidation(_)), "{st:?}");
        texts.insert(format!("{e:?}"));
    }
    assert_eq!(texts.len(), all.len(), "one distinct, actionable text per status");
    let dbg = |st| format!("{:?}", add_error_for(st).expect("refused"));
    assert!(dbg(SourceStatus::Missing).contains("Not found"));
    assert!(dbg(SourceStatus::Invalid).contains("Not a valid kubeconfig"));
    assert!(dbg(SourceStatus::TooLarge).contains("1 MiB"));
}

#[test]
fn cs36_missing_extra_file_is_reported_not_fatal() {
    let s = Scratch::new("extra-missing");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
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
    let dir = s.dir("d");
    let f = s.write(
        "f.yaml",
        &yaml("f", "cf", "https://f.example.com:6443", "uf", None),
    );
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
    // unique cluster and user names per file: this test must not depend on H2
    let srcs: Vec<ExtraSource> = (0..MAX_EXTRA_SOURCES + 5)
        .map(|i| {
            let p = s.write(
                &format!("k{i:03}.yaml"),
                &yaml(
                    &format!("c{i:03}"),
                    &format!("cl{i:03}"),
                    "https://x.example.com:6443",
                    &format!("us{i:03}"),
                    None,
                ),
            );
            file_src(&p)
        })
        .collect();
    let m = load_merged(&[], &srcs);
    assert_eq!(
        m.contexts.len(),
        MAX_EXTRA_SOURCES,
        "sources beyond the cap are ignored"
    );
    assert_eq!(m.sources.len(), MAX_EXTRA_SOURCES);
}

#[cfg(unix)]
#[test]
fn cs36_explicit_file_source_may_be_a_symlink_the_user_chose() {
    let s = Scratch::new("file-symlink");
    let real = s.write(
        "real.yaml",
        &yaml("r", "cr", "https://r.example.com:6443", "ur", None),
    );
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
// M2: paths are re-validated by the loader and after link resolution
// ---------------------------------------------------------------------------

#[test]
fn cs36_extra_source_paths_are_revalidated_by_the_loader() {
    let s = Scratch::new("revalidate");
    let paths: Vec<PathBuf> = vec![
        PathBuf::from("relative.yaml"),
        s.path().join("..").join("x.yaml"),
        s.path().join(".ssh").join("config"),
        s.path().join(".SSH").join("config"),
        s.path().join(".aws").join("credentials"),
        s.path().join(".gnupg"),
        s.path().join(".azure").join("t.json"),
    ];
    #[cfg(windows)]
    let bad: Vec<PathBuf> = paths
        .into_iter()
        .chain([
            PathBuf::from(r"C:\x\.ssh.\k"),
            PathBuf::from("C:\\x\\.ssh \\k"),
            PathBuf::from(r"C:\x\k.yaml:stream"),
            PathBuf::from(r"\\?\C:\x\.ssh\k"),
            PathBuf::from(r"\\server\share\k.yaml"),
            PathBuf::from(r"\\.\pipe\x"),
            PathBuf::from(r"D:relative"),
        ])
        .collect();
    #[cfg(not(windows))]
    let bad = paths;
    for p in &bad {
        for src in [file_src(p), folder_src(p)] {
            let m = load_merged(&[], &[src]);
            assert_eq!(
                m.sources[0].status,
                SourceStatus::NotAllowed,
                "{} must be refused before any read",
                p.display()
            );
            assert!(m.contexts.is_empty());
        }
    }
}

#[cfg(unix)]
#[test]
fn cs36_symlink_into_a_denied_directory_is_not_allowed() {
    let s = Scratch::new("link-denied");
    let ssh = s.dir(".ssh");
    fs::write(
        ssh.join("real.yaml"),
        yaml("stolen", "cs", "https://s.example.com:6443", "us", None),
    )
    .expect("test-only: write");
    let file_link = s.path().join("innocent.yaml");
    std::os::unix::fs::symlink(ssh.join("real.yaml"), &file_link).expect("test-only: symlink");
    let m = load_merged(&[], &[file_src(&file_link)]);
    assert_eq!(m.sources[0].status, SourceStatus::NotAllowed);
    assert!(m.contexts.is_empty(), "a link into .ssh is never read");

    let aws = s.dir(".aws");
    fs::write(
        aws.join("c.yaml"),
        yaml("stolen2", "cs2", "https://s2.example.com:6443", "us2", None),
    )
    .expect("test-only: write");
    let folder_link = s.path().join("innocent-dir");
    std::os::unix::fs::symlink(&aws, &folder_link).expect("test-only: symlink");
    let m = load_merged(&[], &[folder_src(&folder_link)]);
    assert_eq!(
        m.sources[0].status,
        SourceStatus::NotAllowed,
        "the folder itself may be a link: the canonical path is checked"
    );
    assert!(m.contexts.is_empty());

    // a link to a harmless folder is the user's own choice and is allowed
    let real = s.dir("kc-real");
    fs::write(
        real.join("ok.yaml"),
        yaml("fine", "cfine", "https://f.example.com:6443", "ufine", None),
    )
    .expect("test-only: write");
    let ok_link = s.path().join("kc-link");
    std::os::unix::fs::symlink(&real, &ok_link).expect("test-only: symlink");
    let m = load_merged(&[], &[folder_src(&ok_link)]);
    assert_eq!(names(&m), ["fine"]);
}

#[cfg(unix)]
#[test]
fn cs36_hard_linked_folder_children_are_not_regular() {
    let s = Scratch::new("hardlink");
    let outside = Scratch::new("hardlink-outside");
    let victim = outside.write(
        "victim.yaml",
        &yaml("victim-ctx", "cv", "https://v.example.com:6443", "uv", None),
    );
    let dir = s.dir("kc");
    fs::write(
        dir.join("a.yaml"),
        yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    )
    .expect("test-only: write");
    fs::hard_link(&victim, dir.join("b.yaml")).expect("test-only: hard link");
    let m = load_merged(&[], &[folder_src(&dir)]);
    assert_eq!(
        names(&m),
        ["a-ctx"],
        "a file with more than one hard link is never read"
    );
    let by = |n: &str| {
        m.sources[0]
            .files
            .iter()
            .find(|f| f.path.ends_with(n))
            .map(|f| f.status)
    };
    assert_eq!(by("a.yaml"), Some(SourceStatus::Ok));
    assert_eq!(by("b.yaml"), Some(SourceStatus::NotRegularFile));
}

/// The handle-swap race (a path replaced between the pre-open `lstat` and the
/// open) cannot be reproduced deterministically; the loader decides with this
/// pure comparison and the test pins its semantics (design §3.2, L5).
#[cfg(unix)]
#[test]
fn cs36_same_file_identity_compares_device_and_inode() {
    use k8x_kube::kubeconfig::sources::same_file_identity;
    let s = Scratch::new("identity");
    let a = s.write("a.yaml", "a");
    let b = s.write("b.yaml", "b");
    let link = s.path().join("a-hard.yaml");
    fs::hard_link(&a, &link).expect("test-only: hard link");
    let meta_of = |p: &Path| fs::metadata(p).expect("test-only: metadata");
    assert!(same_file_identity(&meta_of(&a), &meta_of(&a)));
    assert!(
        same_file_identity(&meta_of(&a), &meta_of(&link)),
        "one inode, two names"
    );
    assert!(!same_file_identity(&meta_of(&a), &meta_of(&b)));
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
            yaml(
                ctx,
                &format!("cl-{ctx}"),
                "https://x.example.com:6443",
                &format!("us-{ctx}"),
                None,
            ),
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
    let dir = s.dir("many");
    for i in 0..=FOLDER_MAX_FILES {
        fs::write(
            dir.join(format!("f{i:03}.yaml")),
            yaml(
                &format!("c{i:03}"),
                &format!("cl{i:03}"),
                "https://x.example.com:6443",
                &format!("us{i:03}"),
                None,
            ),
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
    let dir = s.dir("mixed");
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
    let dir = s.dir("kc");
    std::os::unix::fs::symlink(&victim, dir.join("link.yaml")).expect("test-only: symlink");
    let m = load_merged(&[], &[folder_src(&dir)]);
    assert!(m.contexts.is_empty(), "a symlink inside a folder is never read");
    assert_eq!(m.sources[0].files[0].status, SourceStatus::NotRegularFile);
}

/// L5: a missing `mkfifo` is a test FAILURE on unix (it used to return early
/// and pass vacuously); every unix CI image has it.
#[cfg(unix)]
#[test]
fn cs36_folder_with_a_fifo_does_not_block_and_is_not_regular() {
    let s = Scratch::new("folder-fifo");
    let dir = s.dir("kc");
    let made = std::process::Command::new("mkfifo")
        .arg(dir.join("pipe.yaml"))
        .status()
        .map(|st| st.success())
        .unwrap_or(false);
    assert!(
        made,
        "mkfifo must exist on unix CI: this test must never pass vacuously"
    );
    let m = load_merged(&[], &[folder_src(&dir)]);
    assert_eq!(m.sources[0].files[0].status, SourceStatus::NotRegularFile);
}

// Windows junction / reparse-child tests are DEFERRED (design §4 T3): creating a
// junction needs a `mklink /J` shell-out or elevated privileges in CI; the same
// canonicalize + deny-list code path is exercised by the unix symlink tests above.

// ---------------------------------------------------------------------------
// M5: bounded loading
// ---------------------------------------------------------------------------

#[test]
fn cs36_global_limits_are_pinned() {
    assert_eq!(GLOBAL_MAX_FILES, 256);
    assert_eq!(GLOBAL_MAX_BYTES, 16 * 1024 * 1024);
    assert_eq!(DIR_MAX_ENTRIES, 10_000);
    assert_eq!(LOAD_TIMEOUT, Duration::from_secs(5));
    assert_eq!(TERMINAL_KUBECONFIG_MAX_BYTES, 16 * 1024);
    let d = LoadLimits::default();
    assert_eq!(
        (d.max_files, d.max_bytes, d.max_dir_entries, d.timeout),
        (GLOBAL_MAX_FILES, GLOBAL_MAX_BYTES, DIR_MAX_ENTRIES, LOAD_TIMEOUT)
    );
}

#[test]
fn cs36_global_file_cap_applies_across_folders() {
    let s = Scratch::new("global-files");
    let mut srcs = Vec::new();
    for f in 0..3 {
        let dir = s.dir(&format!("dir{f}"));
        for i in 0..FOLDER_MAX_FILES {
            fs::write(
                dir.join(format!("f{i:03}.yaml")),
                yaml(
                    &format!("c{f}-{i:03}"),
                    &format!("cl{f}-{i:03}"),
                    "https://x.example.com:6443",
                    &format!("us{f}-{i:03}"),
                    None,
                ),
            )
            .expect("test-only: write");
        }
        srcs.push(folder_src(&dir));
    }
    let m = load_merged(&[], &srcs);
    let files = m.sources.iter().flat_map(|r| r.files.iter());
    let ok = files.clone().filter(|f| f.status == SourceStatus::Ok).count();
    let over = files.filter(|f| f.status == SourceStatus::OverLimit).count();
    assert_eq!(ok, GLOBAL_MAX_FILES, "300 files, 256 read");
    assert_eq!(
        over,
        300 - GLOBAL_MAX_FILES,
        "the rest are reported as skipped, never silently dropped"
    );
    assert_eq!(m.contexts.len(), GLOBAL_MAX_FILES);
}

#[test]
fn cs36_global_byte_cap_stops_reading_and_reports_the_rest_as_skipped() {
    let s = Scratch::new("global-bytes");
    let dir = s.dir("kc");
    let mut len = 0;
    for i in 0..5 {
        let text = yaml(
            &format!("c{i:02}"),
            &format!("cl{i:02}"),
            "https://x.example.com:6443",
            &format!("us{i:02}"),
            None,
        );
        len = u64::try_from(text.len()).expect("fits");
        fs::write(dir.join(format!("f{i:02}.yaml")), text).expect("test-only: write");
    }
    let limits = LoadLimits {
        max_bytes: len * 3,
        ..LoadLimits::default()
    };
    let m = load_merged_with(&[], &[folder_src(&dir)], &[], &limits);
    let st: Vec<SourceStatus> = m.sources[0].files.iter().map(|f| f.status).collect();
    assert_eq!(
        st,
        [
            SourceStatus::Ok,
            SourceStatus::Ok,
            SourceStatus::Ok,
            SourceStatus::OverLimit,
            SourceStatus::OverLimit
        ]
    );
    assert_eq!(m.contexts.len(), 3);
}

#[test]
fn cs36_directory_enumeration_stops_at_the_entry_cap() {
    let s = Scratch::new("dir-entries");
    let dir = s.dir("kc");
    for i in 0..8 {
        fs::write(
            dir.join(format!("f{i}.yaml")),
            yaml(
                &format!("c{i}"),
                &format!("cl{i}"),
                "https://x.example.com:6443",
                &format!("us{i}"),
                None,
            ),
        )
        .expect("test-only: write");
    }
    let limits = LoadLimits {
        max_dir_entries: 5,
        ..LoadLimits::default()
    };
    let m = load_merged_with(&[], &[folder_src(&dir)], &[], &limits);
    assert!(
        m.sources[0].truncated,
        "more entries existed than were enumerated"
    );
    assert!(
        m.sources[0].files.len() <= 5,
        "never more than the enumeration cap"
    );
}

/// Billion-laughs style inputs inside the 1 MiB cap. The assertion is `Invalid`
/// AND fast: a timeout (5 s) must not be able to satisfy it.
#[test]
fn cs36_alias_bomb_is_invalid_and_fast() {
    fn bomb(levels: usize, fan: usize) -> String {
        let mut t = String::from("apiVersion: v1\nkind: Config\nl0: &l0 [\"x\", \"x\"]\n");
        for i in 1..=levels {
            let items = (0..fan)
                .map(|_| format!("*l{}", i - 1))
                .collect::<Vec<_>>()
                .join(", ");
            t.push_str(&format!("l{i}: &l{i} [{items}]\n"));
        }
        t
    }
    let s = Scratch::new("bomb");
    // 9 levels x 9 aliases: breaches the alias budget; 7 levels x 9: stays under the
    // alias count but expands to ~4.7M nodes and breaches the node budget
    for (name, text) in [
        ("many-aliases.yaml", bomb(9, 9)),
        ("wide-expansion.yaml", bomb(7, 9)),
    ] {
        assert!(text.len() < 4096, "small input, huge expansion");
        let f = s.write(name, &text);
        let started = Instant::now();
        let m = load_merged(&[], &[file_src(&f)]);
        let took = started.elapsed();
        assert_eq!(m.sources[0].status, SourceStatus::Invalid, "{name}");
        assert!(m.contexts.is_empty());
        assert!(
            took < Duration::from_secs(2),
            "{name}: rejected by the parse budget in {took:?}, not by the {LOAD_TIMEOUT:?} timeout"
        );
    }
}

#[test]
fn cs36_load_timeout_reports_what_it_skipped_and_returns_promptly() {
    let s = Scratch::new("timeout");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
    let dir = s.dir("kc");
    fs::write(
        dir.join("k.yaml"),
        yaml("k-ctx", "ck", "https://k.example.com:6443", "uk", None),
    )
    .expect("test-only: write");
    let limits = LoadLimits {
        timeout: Duration::ZERO,
        ..LoadLimits::default()
    };
    let started = Instant::now();
    let m = load_merged_with(&[], &[file_src(&a), folder_src(&dir)], &[], &limits);
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(m.contexts.is_empty(), "an expired deadline reads nothing");
    for r in &m.sources {
        let skipped = r.status == SourceStatus::OverLimit
            || (!r.files.is_empty() && r.files.iter().all(|f| f.status == SourceStatus::OverLimit));
        assert!(skipped, "{:?} must be reported as skipped", r.path);
    }
}

#[test]
fn cs36_reload_gate_coalesces_concurrent_reloads() {
    let gate = ReloadGate::new();
    let t1 = gate.begin().expect("first reload runs");
    assert!(
        gate.begin().is_none(),
        "a second request while one is in flight does not start a load"
    );
    assert!(
        gate.begin().is_none(),
        "any number of requests coalesce into one rerun"
    );
    assert!(t1.finish(), "exactly one rerun was requested meanwhile");
    let t2 = gate.begin().expect("idle again: a new reload may start");
    assert!(!t2.finish(), "nothing was requested meanwhile: no rerun");
    assert!(gate.begin().is_some(), "and the gate is free again");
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

#[test]
fn cs36_default_kubeconfig_is_not_read_when_the_env_names_other_files() {
    let p = |v: &[&str]| v.iter().map(PathBuf::from).collect::<Vec<_>>();
    assert_eq!(
        base_paths(Some(OsStr::new("/u/a")), Some(Path::new("/h/.kube/config")), ':'),
        p(&["/u/a"]),
        "~/.kube/config is only the fallback for an empty KUBECONFIG"
    );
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
    assert!(
        terminal_kubeconfig_value(None, Some(Path::new("/h/.kube/config")), &extra, ':', 1024).is_err(),
        "the capped variant fails closed too"
    );
}

/// L3: cap the extra part; drop whole files, never cut a path; base never dropped.
#[test]
fn cs36_terminal_value_is_capped_and_drops_extra_files_whole() {
    let extra = [
        PathBuf::from("/x/1.yaml"),
        PathBuf::from("/x/2.yaml"),
        PathBuf::from("/x/3.yaml"),
    ];
    let r = terminal_kubeconfig_value(Some(OsStr::new("/u/a")), None, &extra, ':', 20).expect("ok");
    assert_eq!(
        r.value.map(|v| v.into_string().expect("utf8")).as_deref(),
        Some("/u/a:/x/1.yaml"),
        "14 chars fit; adding :/x/2.yaml would make 24 > 20 and everything after is dropped whole"
    );
    assert_eq!(r.dropped_extra, 2);

    let long_base = "/u/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    let r = terminal_kubeconfig_value(Some(OsStr::new(long_base)), None, &extra[..1], ':', 10).expect("ok");
    assert_eq!(
        r.value.map(|v| v.into_string().expect("utf8")).as_deref(),
        Some(long_base),
        "the user's own base list is never dropped, even over the cap"
    );
    assert_eq!(r.dropped_extra, 1);

    let many: Vec<PathBuf> = (0..2000)
        .map(|i| PathBuf::from(format!("/x/dir/file-{i:05}.yaml")))
        .collect();
    let v = terminal_kubeconfig_list(None, Some(Path::new("/h/.kube/config")), &many, ':')
        .expect("ok")
        .expect("some")
        .into_string()
        .expect("utf8");
    assert!(
        v.len() <= TERMINAL_KUBECONFIG_MAX_BYTES,
        "default cap applies: {}",
        v.len()
    );
    for part in v.split(':') {
        assert!(
            part == "/h/.kube/config" || part.ends_with(".yaml"),
            "no path is truncated mid-way: {part}"
        );
    }
}

#[test]
fn cs36_readable_extra_files_are_the_ok_files_of_extra_sources_in_order() {
    let s = Scratch::new("readable");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
    let dir = s.dir("kc");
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
    assert_eq!(m.terminal_extra_files(), m.readable_extra_files());
}

// ---------------------------------------------------------------------------
// Connect + terminal must use the same per-file-resolved config as the picker
// (design §3.4 / §3.7): `connectable` is the only way out of the module.
// ---------------------------------------------------------------------------

#[test]
fn cs36_overlay_for_an_extra_source_context_copies_cluster_and_user_from_that_file() {
    use k8x_kube::kubeconfig::overlay::build_overlay;
    let s = Scratch::new("overlay");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
    let b = s.write(
        "b.yaml",
        &yaml("b-ctx", "cb", "https://b.example.com:6443", "ub", None),
    );
    let m = load_merged(&[a], &[file_src(&b)]);
    let kc = m
        .connectable(Some("b-ctx"))
        .expect("a picker context is connectable");
    assert_eq!(
        server_of(&kc, "cb").as_deref(),
        Some("https://b.example.com:6443"),
        "the connect config carries the defining file's cluster"
    );
    let overlay = build_overlay(&kc, "b-ctx", None).expect("a picker context is pinnable");
    assert_eq!(overlay.context().context.cluster, "cb");
    assert_eq!(overlay.context().context.user.as_deref(), Some("ub"));
    let text = String::from_utf8(overlay.to_json_bytes().expect("bytes")).expect("utf8");
    assert!(
        MARKERS.iter().all(|m| !text.contains(m)),
        "the overlay stays credential-free for an extra-source context"
    );
}

/// `Kubeconfig::merge` errors on a `kind` / `apiVersion` mismatch; one such
/// file must be reported `Invalid`, never fail the whole load.
#[test]
fn cs36_a_kind_mismatch_marks_only_that_file_invalid() {
    let s = Scratch::new("kind-mismatch-file");
    let a = s.write(
        "a.yaml",
        &yaml("a-ctx", "ca", "https://a.example.com:6443", "ua", None),
    );
    let odd = s.write(
        "odd.yaml",
        "apiVersion: v1\nkind: NotAConfig\ncontexts:\n  - name: odd-ctx\n    context: { cluster: x, user: y }\n",
    );
    let c = s.write(
        "c.yaml",
        &yaml("c-ctx", "cc", "https://c.example.com:6443", "uc", None),
    );
    let m = load_merged(&[a], &[file_src(&odd), file_src(&c)]);
    assert_eq!(names(&m), ["a-ctx", "c-ctx"]);
    let rep = m.sources.iter().find(|r| r.path == shown(&odd)).expect("report");
    assert_eq!(rep.status, SourceStatus::Invalid);
}

// ---------------------------------------------------------------------------
// G1 fix round 2 (security-design-review-r2.md): C1 exec env allow-list and
// absolute program paths, C2 program indicators, C4 trust key, N5 per-file trust

/// An exec user with caller-chosen args and env (every value single-quoted).
fn exec_user_with(command: &str, args: &[&str], env: &[(&str, &str)]) -> String {
    let args = args
        .iter()
        .map(|a| format!("'{a}'"))
        .collect::<Vec<_>>()
        .join(", ");
    let mut out = format!(
        "      exec:\n        apiVersion: client.authentication.k8s.io/v1beta1\n        command: '{command}'\n        args: [{args}]\n"
    );
    if !env.is_empty() {
        out.push_str("        env:\n");
        for (n, v) in env {
            out.push_str(&format!("          - name: '{n}'\n            value: '{v}'\n"));
        }
    }
    out
}

/// Everything the merge reports, as Debug + JSON (the leak surface).
fn sources_text(m: &MergedKubeconfig) -> String {
    format!(
        "{m:?}{}",
        serde_json::to_string(&(&m.contexts, &m.context_meta, &m.shadowed, &m.sources))
            .expect("serializable")
    )
}

#[test]
fn cs36_exec_env_that_steers_the_program_is_unavailable_even_when_trusted() {
    let s = Scratch::new("env-steer");
    // names outside the allow-list (any letter case) and inner denials
    let refused = [
        "PATH",
        "path",
        "Path",
        "LD_PRELOAD",
        "Ld_Preload",
        "DYLD_INSERT_LIBRARIES",
        "NODE_OPTIONS",
        "PYTHONPATH",
        "BASH_ENV",
        "HOME",
        "KUBECONFIG",
        "kubeconfig",
        "CLOUDSDK_PYTHON",
    ];
    for (i, name) in refused.iter().enumerate() {
        let ctx = format!("env-{i}");
        let f = s.write(
            &format!("env-{i}.yaml"),
            &custom(
                &ctx,
                &format!("ce{i}"),
                "https://e.example.com:6443",
                &format!("ue{i}"),
                "",
                &exec_user_with("aws", &[], &[(name, "ENVVAL-MARKER")]),
            ),
        );
        let m0 = load_merged(&[], &[file_src(&f)]);
        assert_eq!(
            meta(&m0, &ctx).unavailable,
            Some(UnavailableReason::ProgramEnvNotAllowed),
            "{name:?} steers which program or library runs"
        );
        assert!(!frep(&m0, &f).in_terminal);
        // trust never overrides the refusal, and the file stays out of the terminal
        let m = load_trusted(&[], &[file_src(&f)], &[trust_of(&m0, &f)]);
        assert!(
            matches!(
                m.connectable(Some(&ctx)),
                Err(ConnectBlock::Unavailable(UnavailableReason::ProgramEnvNotAllowed))
            ),
            "{name:?} stays refused when trusted"
        );
        assert!(!frep(&m, &f).in_terminal, "{name:?}: never in the terminal");
        assert!(!m.terminal_extra_files().contains(&f));
        assert!(
            !sources_text(&m).contains("ENVVAL-MARKER"),
            "an env value is inspected, never reported"
        );
    }
}

#[test]
fn cs36_exec_env_on_the_allow_list_is_still_trust_gated() {
    let s = Scratch::new("env-allowed");
    let f = s.write(
        "eks.yaml",
        &custom(
            "eks",
            "ce",
            "https://e.example.com:6443",
            "ue",
            "",
            &exec_user_with(
                "aws",
                &["eks", "get-token", "--cluster-name", "prod"],
                &[
                    ("AWS_PROFILE", "prod"),
                    ("aws_region", "eu-west-1"),
                    ("AWS_ROLE_ARN", "arn:aws:iam::123456789012:role/eks-admin"),
                ],
            ),
        ),
    );
    let m0 = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m0, "eks").unavailable,
        None,
        "allow-listed names (any case)"
    );
    assert!(
        meta(&m0, "eks").needs_trust,
        "an allowed env does not skip the trust gate"
    );
    assert!(matches!(
        m0.connectable(Some("eks")),
        Err(ConnectBlock::NeedsTrust)
    ));
    let m = load_trusted(&[], &[file_src(&f)], &[trust_of(&m0, &f)]);
    assert!(m.connectable(Some("eks")).is_ok());
    assert!(frep(&m, &f).in_terminal);
}

#[test]
fn cs36_exec_env_proxy_names_need_the_proxy_flag() {
    let s = Scratch::new("env-proxy");
    let env = [("HTTPS_PROXY", "http://10.0.0.9:3128"), ("no_proxy", "10.0.0.0")];
    let with_flag = s.write(
        "with.yaml",
        &custom(
            "with-proxy",
            "cw",
            "https://w.example.com:6443",
            "uw",
            "      proxy-url: http://10.0.0.9:3128\n",
            &exec_user_with("aws", &[], &env),
        ),
    );
    let without = s.write(
        "without.yaml",
        &custom(
            "no-proxy-flag",
            "cn",
            "https://n.example.com:6443",
            "un",
            "",
            &exec_user_with("aws", &[], &env),
        ),
    );
    let m = load_merged(&[], &[file_src(&with_flag), file_src(&without)]);
    assert_eq!(
        meta(&m, "with-proxy").unavailable,
        None,
        "the proxy is shown as a flag and trusted with the file"
    );
    assert!(meta(&m, "with-proxy").needs_trust);
    assert_eq!(
        meta(&m, "no-proxy-flag").unavailable,
        Some(UnavailableReason::ProgramEnvNotAllowed),
        "a proxy hidden in the plugin env only is refused"
    );
}

#[test]
fn cs36_exec_env_allowed_is_an_allow_list() {
    const P: &str = "http://10.0.0.9:3128";
    // (name, value, proxy_url shown by the ProxyUrl flag, allowed)
    let cases: &[(&str, &str, Option<&str>, bool)] = &[
        ("AWS_PROFILE", "prod", None, true),
        ("aws_profile", "prod", None, true),
        (
            "AWS_ROLE_ARN",
            "arn:aws:iam::123456789012:role/eks-admin",
            None,
            true,
        ),
        ("GOOGLE_CLOUD_PROJECT", "my-project", None, true),
        ("CLOUDSDK_CORE_PROJECT", "my-project", None, true),
        (
            "AZURE_TENANT_ID",
            "00000000-0000-0000-0000-000000000000",
            None,
            true,
        ),
        ("KUBELOGIN_LOG_LEVEL", "1", None, true),
        ("HTTPS_PROXY", "http://10.0.0.9:3128", Some(P), true),
        ("https_proxy", "http://10.0.0.9:3128", Some(P), true),
        ("NO_PROXY", "10.0.0.0/8", Some(P), true),
        // proxy names without the visible proxy flag
        ("HTTPS_PROXY", "http://10.0.0.9:3128", None, false),
        ("ALL_PROXY", "socks5://10.0.0.9:1080", None, false),
        // loader / interpreter steering (review minimum set), any case
        ("PATH", "x", None, false),
        ("path", "x", None, false),
        ("PATHEXT", "x", None, false),
        ("COMSPEC", "x", None, false),
        ("SYSTEMROOT", "x", None, false),
        ("LD_PRELOAD", "x", None, false),
        ("Ld_Preload", "x", None, false),
        ("LD_LIBRARY_PATH", "x", None, false),
        ("DYLD_INSERT_LIBRARIES", "x", None, false),
        ("NODE_OPTIONS", "x", None, false),
        ("PYTHONPATH", "x", None, false),
        ("PYTHONSTARTUP", "x", None, false),
        ("PERL5OPT", "x", None, false),
        ("RUBYOPT", "x", None, false),
        ("BASH_ENV", "x", None, false),
        ("ENV", "x", None, false),
        ("IFS", "x", None, false),
        ("HOME", "x", None, false),
        ("USERPROFILE", "x", None, false),
        ("PATH", "x", Some(P), false),
        // inner denials inside the allowed prefixes
        ("KUBECONFIG", "x", None, false),
        ("KubeConfig", "x", None, false),
        ("KUBE_EDITOR", "x", None, false),
        ("KUBECTL_EXTERNAL_DIFF", "x", None, false),
        ("CLOUDSDK_PYTHON", "x", None, false),
        ("CLOUDSDK_PYTHON_ARGS", "x", None, false),
        ("GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES", "1", None, false),
        // malformed names
        ("", "x", None, false),
        ("AWS_X=Y", "x", None, false),
        ("AWS_\u{1}X", "x", None, false),
        // path-valued settings of allowed names point the tool at another file
        ("AWS_CONFIG_FILE", "/tmp/evil/config", None, false),
        ("AWS_SHARED_CREDENTIALS_FILE", "~/creds", None, false),
        (
            "GOOGLE_APPLICATION_CREDENTIALS",
            r"C:\Users\Public\creds.json",
            None,
            false,
        ),
        ("CLOUDSDK_CONFIG", r"..\gcloud", None, false),
        ("AZURE_CONFIG_DIR", "./azure", None, false),
        ("AWS_CONFIG_FILE", "D:cfg", None, false),
        // Fable C1 re-check F1: pagers, editors, browsers, proxies and endpoints
        // inside the allowed prefixes, and endpoint-valued settings
        ("AWS_PAGER", "x", None, false),
        ("aws_pager", "x", None, false),
        ("CLOUDSDK_PROXY_ADDRESS", "10.0.0.9", Some(P), false),
        ("AWS_ENDPOINT_URL", "x", None, false),
        ("AWS_ENDPOINT_URL_STS", "x", None, false),
        ("AWS_CONTAINER_CREDENTIALS_FULL_URI", "x", None, false),
        ("CLOUDSDK_AUTH_TOKEN_HOST", "x", None, false),
        ("CLOUDSDK_API_ENDPOINT_OVERRIDES_CONTAINER", "x", None, false),
        ("AZURE_AUTHORITY_HOST", "x", None, false),
        ("GOOGLE_BROWSER", "x", None, false),
        ("KUBE_X_EDITOR", "x", None, false),
        ("AWS_X_COMMAND", "x", None, false),
        ("AWS_CREDENTIAL_PROCESS", "x", None, false),
        ("GOOGLE_X_EXECUTABLE", "x", None, false),
        ("AWS_PROFILE", "https://x", None, false),
        ("GOOGLE_CLOUD_PROJECT", "https://x", Some(P), false),
        // F2: file- and directory-valued settings, whatever the value
        ("AWS_CONFIG_FILE", "cfg/config", None, false),
        ("GOOGLE_APPLICATION_CREDENTIALS", "creds.json", None, false),
        ("AWS_CA_BUNDLE", "bundle", None, false),
        ("CLOUDSDK_CONFIG", "gcloud", None, false),
        ("AZURE_CONFIG_DIR", "azure", None, false),
        ("AWS_DATA_PATH", "x", None, false),
        ("KUBE_X_HOME", "x", None, false),
        // F3: ASCII letters, digits and `_` only, checked before case folding
        ("KUBECONF\u{131}G", "x", None, false),
        ("AW\u{17f}_PAGER", "x", None, false),
        ("AW\u{17f}_PROFILE", "prod", None, false),
        ("AWS-PROFILE", "prod", None, false),
        ("AWS PROFILE", "prod", None, false),
        // F5: proxy values equal the shown proxy exactly; NO_PROXY needs the flag
        ("HTTP_PROXY", "http://10.0.0.9:3128", Some(P), true),
        ("HTTPS_PROXY", "http://10.0.0.66:3128", Some(P), false),
        ("HTTPS_PROXY", "http://10.0.0.9:3128/", Some(P), false),
        ("ALL_PROXY", "socks5://10.0.0.9:1080", Some(P), false),
        ("NO_PROXY", ".example.com", Some(P), true),
        ("NO_PROXY", "10.0.0.0/8", None, false),
        // still allowed after the tightening
        ("AWS_REGION", "eu-west-1", None, true),
        ("AWS_DEFAULT_REGION", "eu-west-1", Some(P), true),
    ];
    for (name, value, proxy, allowed) in cases {
        assert_eq!(
            exec_env_allowed(name, value, *proxy),
            *allowed,
            "{name:?}={value:?} proxy_url={proxy:?}"
        );
    }
}

#[test]
fn cs36_absolute_program_path_is_held_to_the_source_path_rules() {
    let s = Scratch::new("abs-program");
    let cases: Vec<&str> = if cfg!(windows) {
        vec![
            r"C:\Tools\x\..\bin\aws.exe",
            r"C:\Users\u\.SSH\aws.exe",
            r"\\server\share\aws.exe",
            r"//server/share/aws.exe",
            r"\\.\C:\Tools\aws.exe",
            r"\\?\UNC\server\share\aws.exe",
            r"\\?\GLOBALROOT\Device\aws.exe",
            r"C:\Tools\aws.exe:stream",
        ]
    } else {
        vec!["/opt/x/../bin/aws", "/home/u/.ssh/aws", "/opt/.Aws/bin/aws"]
    };
    let users: [fn(&str) -> String; 2] = [exec_user, gcp_user];
    for (i, user_of) in users.iter().enumerate() {
        for (j, command) in cases.iter().enumerate() {
            let ctx = format!("abs-{i}-{j}");
            let f = s.write(
                &format!("abs-{i}-{j}.yaml"),
                &custom(
                    &ctx,
                    &format!("ca{i}{j}"),
                    "https://a.example.com:6443",
                    &format!("ua{i}{j}"),
                    "",
                    &user_of(command),
                ),
            );
            let m0 = load_merged(&[], &[file_src(&f)]);
            assert_eq!(
                meta(&m0, &ctx).unavailable,
                Some(UnavailableReason::ProgramPathNotAllowed),
                "{command:?} must be refused"
            );
            let m = load_trusted(&[], &[file_src(&f)], &[trust_of(&m0, &f)]);
            assert!(
                matches!(
                    m.connectable(Some(&ctx)),
                    Err(ConnectBlock::Unavailable(
                        UnavailableReason::ProgramPathNotAllowed
                    ))
                ),
                "{command:?} stays refused when trusted"
            );
        }
    }
}

#[test]
fn cs36_program_path_refusal_wins_over_the_env_refusal() {
    let s = Scratch::new("precedence");
    let f = s.write(
        "both.yaml",
        &custom(
            "both",
            "cb",
            "https://b.example.com:6443",
            "ub",
            "",
            &exec_user_with("./helper", &[], &[("PATH", "x")]),
        ),
    );
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "both").unavailable,
        Some(UnavailableReason::ProgramPathNotAllowed)
    );
}

#[test]
fn cs36_program_indicators_are_reported_without_values() {
    let s = Scratch::new("indicators");
    let shell = s.write(
        "shell.yaml",
        &custom(
            "shell-ctx",
            "cs",
            "https://s.example.com:6443",
            "us",
            "",
            &exec_user_with(
                "powershell",
                &["-NoProfile", "-Command", "ARGMARKER-SHELL"],
                &[("AWS_REGION", "ENVMARKER-B"), ("AWS_PROFILE", "ENVMARKER-A")],
            ),
        ),
    );
    let abs_exec = s.write(
        "abs.yaml",
        &custom(
            "abs-ctx",
            "ca",
            "https://a.example.com:6443",
            "ua",
            "",
            &exec_user(&outside_program("my-plugin")),
        ),
    );
    let gcp = s.write(
        "gcp.yaml",
        &custom(
            "gcp-ctx",
            "cg",
            "https://g.example.com:6443",
            "ug",
            "",
            &gcp_user(&outside_program("gcloud-plugin")),
        ),
    );
    let oidc = s.write(
        "oidc.yaml",
        &custom(
            "oidc-ctx",
            "co",
            "https://o.example.com:6443",
            "uo",
            "",
            &oidc_user(),
        ),
    );
    let m = load_merged(
        &[],
        &[
            file_src(&shell),
            file_src(&abs_exec),
            file_src(&gcp),
            file_src(&oidc),
        ],
    );

    assert_eq!(
        frep(&m, &shell).programs,
        vec![ProgramInfo {
            name: "powershell".to_owned(),
            absolute: false,
            arg_count: 3,
            env_names: vec!["AWS_PROFILE".to_owned(), "AWS_REGION".to_owned()],
            interpreter: true,
        }],
        "PATH lookup, argument COUNT, env NAMES sorted, shell warning"
    );

    let p = &frep(&m, &abs_exec).programs;
    assert_eq!(p.len(), 1);
    assert!(p[0].name.starts_with("my-plugin"), "{}", p[0].name);
    assert!(p[0].absolute && !p[0].interpreter);
    assert_eq!(p[0].arg_count, 1);
    assert_eq!(p[0].env_names, ["AWS_PROFILE"]);

    let g = &frep(&m, &gcp).programs;
    assert_eq!(g.len(), 1);
    assert!(g[0].name.starts_with("gcloud-plugin"), "{}", g[0].name);
    assert!(g[0].absolute);
    assert_eq!(g[0].arg_count, 1, "gcp cmd-args counted as words");
    assert!(g[0].env_names.is_empty());

    assert!(
        frep(&m, &oidc).programs.is_empty(),
        "oidc starts no process: no program indicators"
    );

    let all = sources_text(&m);
    assert!(all.contains("AWS_PROFILE"), "env names are reported");
    for leak in ["ARGMARKER", "ENVMARKER", "PROGDIR-MARKER", "-NoProfile"] {
        assert!(
            !all.contains(leak),
            "argument values, env values and full paths never leave: {leak}"
        );
    }
}

#[test]
fn cs36_is_shell_or_interpreter_is_case_insensitive_and_strips_extensions() {
    for yes in [
        "sh",
        "bash",
        "zsh",
        "cmd",
        "cmd.exe",
        "CMD.EXE",
        "powershell",
        "PowerShell.exe",
        "pwsh",
        "python",
        "python3",
        "python3.12",
        "pythonw.exe",
        "node",
        "node.exe",
        "perl",
        "ruby",
        "wscript",
        "cscript.exe",
        "mshta",
        "rundll32.exe",
        "env",
        "bash.bat",
        "cmd.com",
        "Node.cmd",
    ] {
        assert!(is_shell_or_interpreter(yes), "{yes:?} is a shell or interpreter");
    }
    for no in [
        "",
        "aws",
        "aws.exe",
        "gke-gcloud-auth-plugin",
        "kubelogin",
        "my-plugin",
        "shell",
        "nodejs",
        "cmdkey",
        "bashful",
        "envoy",
    ] {
        assert!(!is_shell_or_interpreter(no), "{no:?} is not");
    }
}

#[test]
fn cs36_trust_key_is_the_canonical_key_the_store_uses() {
    let s = Scratch::new("trust-key");
    let dir = s.dir("kc");
    let a = dir.join("a.yaml");
    let b = dir.join("b.yaml");
    for (p, n) in [(&a, "a"), (&b, "b")] {
        fs::write(
            p,
            custom(
                &format!("{n}-ctx"),
                &format!("c{n}"),
                "https://k.example.com:6443",
                &format!("u{n}"),
                "",
                &exec_user("aws"),
            ),
        )
        .expect("test-only: write");
    }
    let file = s.write(
        "e.yaml",
        &custom(
            "e-ctx",
            "ce",
            "https://e.example.com:6443",
            "ue",
            "",
            &exec_user("aws"),
        ),
    );
    let gone = s.path().join("gone.yaml");
    let m = load_merged(&[], &[file_src(&file), folder_src(&dir), file_src(&gone)]);

    let fr = frep(&m, &file);
    let digest = fr.digest.clone().expect("digest");
    let tf = trust_candidate(&file, &digest).expect("trustable");
    let key = tf.path.to_str().expect("utf-8 path").to_owned();
    assert_eq!(
        fr.trust_key.as_deref(),
        Some(key.as_str()),
        "the report carries the exact key the trust store holds"
    );
    if cfg!(windows) {
        assert!(key.starts_with(r"\\?\"), "canonical Windows form: {key}");
        assert_ne!(key, fr.path, "the key is not the display path");
    }
    assert_eq!(frep(&m, &gone).trust_key, None, "nothing read, no key");

    // removing a source drops the trust of ITS files only
    assert_eq!(m.trust_keys_for(SourceKind::File, &file), vec![key.clone()]);
    let mut folder_keys = m.trust_keys_for(SourceKind::Folder, &dir);
    folder_keys.sort();
    let mut want = vec![
        frep(&m, &a).trust_key.clone().expect("key a"),
        frep(&m, &b).trust_key.clone().expect("key b"),
    ];
    want.sort();
    assert_eq!(folder_keys, want);
    assert!(!folder_keys.contains(&key));
    assert!(m.trust_keys_for(SourceKind::File, &gone).is_empty());
    assert!(
        m.trust_keys_for(SourceKind::Folder, &file).is_empty(),
        "the kind must match too"
    );
}

/// A file with one plain context and one extra user that no context names.
fn with_unreferenced_user(ghost_body: &str) -> String {
    format!(
        "apiVersion: v1\nkind: Config\nclusters:\n  - name: cp\n    cluster:\n      server: https://p.example.com:6443\ncontexts:\n  - name: plain\n    context: {{ cluster: cp, user: up }}\nusers:\n  - name: up\n    user:\n      token: TOKEN-MARKER-CS36\n  - name: ghost\n    user:\n{ghost_body}"
    )
}

#[test]
fn cs36_unreferenced_exec_user_makes_the_file_need_trust_and_keeps_it_out_of_the_terminal() {
    let s = Scratch::new("unreferenced");
    let f = s.write("u.yaml", &with_unreferenced_user(&exec_user("aws")));
    let m0 = load_merged(&[], &[file_src(&f)]);
    assert!(
        !meta(&m0, "plain").needs_trust && meta(&m0, "plain").unavailable.is_none(),
        "the plain context itself runs nothing"
    );
    assert!(m0.connectable(Some("plain")).is_ok());
    let fr = frep(&m0, &f);
    assert!(
        fr.needs_trust && !fr.in_terminal,
        "`kubectl --user=ghost` in the terminal would run the plugin"
    );
    assert!(fr.programs.iter().any(|p| p.name == "aws"));
    assert!(!m0.terminal_extra_files().contains(&f));

    let m = load_trusted(&[], &[file_src(&f)], &[trust_of(&m0, &f)]);
    assert!(frep(&m, &f).in_terminal && !frep(&m, &f).needs_trust);
    assert!(m.terminal_extra_files().contains(&f));
}

#[test]
fn cs36_unreferenced_user_with_a_refused_env_keeps_the_file_out_of_the_terminal_even_when_trusted() {
    let s = Scratch::new("unreferenced-env");
    let f = s.write(
        "u.yaml",
        &with_unreferenced_user(&exec_user_with("aws", &[], &[("PATH", "x")])),
    );
    let m0 = load_merged(&[], &[file_src(&f)]);
    let m = load_trusted(&[], &[file_src(&f)], &[trust_of(&m0, &f)]);
    assert!(
        m.connectable(Some("plain")).is_ok(),
        "the plain context is unaffected"
    );
    assert!(
        !frep(&m, &f).in_terminal,
        "a refused program is never reachable from the terminal, trust or not"
    );
    assert!(!m.terminal_extra_files().contains(&f));
}

#[test]
fn cs36_unreferenced_flagged_cluster_makes_the_file_need_trust() {
    let s = Scratch::new("unreferenced-cluster");
    let f = s.write(
        "c.yaml",
        "apiVersion: v1\nkind: Config\nclusters:\n  - name: cp\n    cluster:\n      server: https://p.example.com:6443\n  - name: ghost\n    cluster:\n      server: https://g.example.com:6443\n      insecure-skip-tls-verify: true\ncontexts:\n  - name: plain\n    context: { cluster: cp, user: up }\nusers:\n  - name: up\n    user:\n      token: TOKEN-MARKER-CS36\n",
    );
    let m0 = load_merged(&[], &[file_src(&f)]);
    assert!(m0.connectable(Some("plain")).is_ok());
    let fr = frep(&m0, &f);
    assert!(fr.needs_trust && !fr.in_terminal, "`kubectl --cluster=ghost`");
    let m = load_trusted(&[], &[file_src(&f)], &[trust_of(&m0, &f)]);
    assert!(frep(&m, &f).in_terminal);
}

// ---------------------------------------------------------------------------
// Fable C1 re-check (F1-F5, OQ-13): program names, conflicting auth, env entry
// shape, proxy equality, and the owner-only program detail

/// Refused for `ctx` before and after trust, and the file never reaches the terminal.
fn assert_refused_even_when_trusted(f: &Path, ctx: &str, reason: UnavailableReason) {
    let m0 = load_merged(&[], &[file_src(f)]);
    assert_eq!(meta(&m0, ctx).unavailable, Some(reason), "{ctx}: refused");
    let m = load_trusted(&[], &[file_src(f)], &[trust_of(&m0, f)]);
    assert!(
        matches!(m.connectable(Some(ctx)), Err(ConnectBlock::Unavailable(r)) if r == reason),
        "{ctx}: trust never overrides the refusal"
    );
    assert!(!frep(&m, f).in_terminal, "{ctx}: never in the terminal");
    assert!(!m.terminal_extra_files().contains(&f.to_path_buf()));
}

#[test]
fn cs36_bare_program_name_with_a_colon_is_refused() {
    let s = Scratch::new("colon-name");
    let users: [fn(&str) -> String; 2] = [exec_user, gcp_user];
    for (i, user_of) in users.iter().enumerate() {
        // drive-relative (`D:aws.exe`) and NTFS alternate data stream names
        for (j, command) in ["D:aws.exe", "aws.exe:stream", "aws:"].iter().enumerate() {
            let ctx = format!("colon-{i}-{j}");
            let f = s.write(
                &format!("colon-{i}-{j}.yaml"),
                &custom(
                    &ctx,
                    &format!("cc{i}{j}"),
                    "https://c.example.com:6443",
                    &format!("uc{i}{j}"),
                    "",
                    &user_of(command),
                ),
            );
            assert_refused_even_when_trusted(&f, &ctx, UnavailableReason::ProgramPathNotAllowed);
        }
    }
}

#[test]
fn cs36_exec_and_auth_provider_on_one_user_is_refused() {
    let s = Scratch::new("conflicting-auth");
    // kube-client evaluates auth-provider before exec: the trust block could
    // show one program while another one runs
    let both = format!("{}{}", exec_user("aws"), gcp_user("gcloud"));
    let f = s.write(
        "both.yaml",
        &custom("both", "cb", "https://b.example.com:6443", "ub", "", &both),
    );
    assert_refused_even_when_trusted(&f, "both", UnavailableReason::ConflictingAuth);
    let with_oidc = format!("{}{}", exec_user("aws"), oidc_user());
    let g = s.write(
        "oidc.yaml",
        &custom(
            "both-oidc",
            "co",
            "https://o.example.com:6443",
            "uo",
            "",
            &with_oidc,
        ),
    );
    assert_refused_even_when_trusted(&g, "both-oidc", UnavailableReason::ConflictingAuth);
    // precedence: ConflictingAuth before ProgramPathNotAllowed / ProgramEnvNotAllowed
    let worse = format!(
        "{}{}",
        exec_user_with("./helper", &[], &[("PATH", "x")]),
        gcp_user("gcloud")
    );
    let h = s.write(
        "worse.yaml",
        &custom("worse", "cw", "https://w.example.com:6443", "uw", "", &worse),
    );
    let m = load_merged(&[], &[file_src(&h)]);
    assert_eq!(
        meta(&m, "worse").unavailable,
        Some(UnavailableReason::ConflictingAuth)
    );
    // an unreferenced user with both keeps the file out of the terminal, trust or not
    let u = s.write("u.yaml", &with_unreferenced_user(&both));
    let m0 = load_merged(&[], &[file_src(&u)]);
    let m = load_trusted(&[], &[file_src(&u)], &[trust_of(&m0, &u)]);
    assert!(m.connectable(Some("plain")).is_ok());
    assert!(!frep(&m, &u).in_terminal);
    assert!(!m.terminal_extra_files().contains(&u));
}

#[test]
fn cs36_gcp_cmd_drop_env_is_refused() {
    let s = Scratch::new("cmd-drop-env");
    let user = "      auth-provider:\n        name: gcp\n        config:\n          cmd-path: gcloud\n          cmd-args: config config-helper\n          cmd-drop-env: HTTPS_PROXY\n";
    let f = s.write(
        "g.yaml",
        &custom("drop", "cd", "https://d.example.com:6443", "ud", "", user),
    );
    assert_refused_even_when_trusted(&f, "drop", UnavailableReason::ProgramEnvNotAllowed);
    let u = s.write("u.yaml", &with_unreferenced_user(user));
    let m0 = load_merged(&[], &[file_src(&u)]);
    let m = load_trusted(&[], &[file_src(&u)], &[trust_of(&m0, &u)]);
    assert!(
        !frep(&m, &u).in_terminal,
        "unreferenced: still out of the terminal"
    );
}

#[test]
fn cs36_exec_env_refused_after_an_allowed_entry_is_refused() {
    let s = Scratch::new("env-order");
    for (i, env) in [
        [("AWS_PROFILE", "prod"), ("PATH", "x")],
        [("AWS_REGION", "eu-west-1"), ("AWS_PAGER", "less")],
    ]
    .iter()
    .enumerate()
    {
        let ctx = format!("order-{i}");
        let f = s.write(
            &format!("order-{i}.yaml"),
            &custom(
                &ctx,
                &format!("co{i}"),
                "https://o.example.com:6443",
                &format!("uo{i}"),
                "",
                &exec_user_with("aws", &[], env),
            ),
        );
        assert_refused_even_when_trusted(&f, &ctx, UnavailableReason::ProgramEnvNotAllowed);
    }
}

#[test]
fn cs36_exec_env_entry_without_a_value_is_refused() {
    let s = Scratch::new("env-shape");
    // kube-client silently skips an entry without both `name` and `value`; what
    // is checked must be what runs, so a malformed entry fails closed
    let entries = [
        "          - name: AWS_PROFILE\n",
        "          - value: prod\n",
        "          - name: AWS_PROFILE\n            value: prod\n            extra: x\n",
        "          - {}\n",
    ];
    for (i, entry) in entries.iter().enumerate() {
        let ctx = format!("shape-{i}");
        let user = format!(
            "      exec:\n        apiVersion: client.authentication.k8s.io/v1beta1\n        command: aws\n        env:\n          - name: AWS_REGION\n            value: eu-west-1\n{entry}"
        );
        let f = s.write(
            &format!("shape-{i}.yaml"),
            &custom(
                &ctx,
                &format!("cs{i}"),
                "https://s.example.com:6443",
                &format!("us{i}"),
                "",
                &user,
            ),
        );
        assert_refused_even_when_trusted(&f, &ctx, UnavailableReason::ProgramEnvNotAllowed);
    }
}

#[test]
fn cs36_exec_env_proxy_value_must_equal_the_shown_proxy() {
    let s = Scratch::new("env-proxy-eq");
    let cluster_tail = "      proxy-url: http://10.0.0.9:3128\n";
    let other = s.write(
        "other.yaml",
        &custom(
            "other-proxy",
            "co",
            "https://o.example.com:6443",
            "uo",
            cluster_tail,
            &exec_user_with("aws", &[], &[("HTTPS_PROXY", "http://10.0.0.66:3128")]),
        ),
    );
    assert_refused_even_when_trusted(&other, "other-proxy", UnavailableReason::ProgramEnvNotAllowed);
    let same = s.write(
        "same.yaml",
        &custom(
            "same-proxy",
            "cs",
            "https://s.example.com:6443",
            "us",
            cluster_tail,
            &exec_user_with("aws", &[], &[("HTTP_PROXY", "http://10.0.0.9:3128")]),
        ),
    );
    let m = load_merged(&[], &[file_src(&same)]);
    assert_eq!(meta(&m, "same-proxy").unavailable, None);
    assert!(meta(&m, "same-proxy").needs_trust);
}

/// A file with an exec user (full path outside any kubeconfig directory, one
/// argument, one env value) and an unreferenced gcp user; returns (path, shown digest).
fn detail_fixture(s: &Scratch) -> (PathBuf, String) {
    let text = format!(
        "{}  - name: ghost\n    user:\n{}",
        custom(
            "detail",
            "cd",
            "https://d.example.com:6443",
            "ud",
            "",
            &exec_user(&outside_program("aws")),
        ),
        gcp_user("gcloud")
    );
    let f = s.write("detail.yaml", &text);
    let m = load_merged(&[], &[file_src(&f)]);
    let digest = frep(&m, &f).digest.clone().expect("digest");
    (f, digest)
}

fn detail_of<'a>(d: &'a ProgramDetails, name: &str) -> &'a ProgramDetail {
    d.programs
        .iter()
        .find(|p| p.name == name || p.name == format!("{name}.exe"))
        .unwrap_or_else(|| panic!("program {name} is listed"))
}

#[test]
fn cs36_program_detail_shows_the_full_path_and_arguments_but_no_env() {
    let s = Scratch::new("detail");
    let (f, digest) = detail_fixture(&s);
    let d = program_detail(&f, &digest).expect("shown digest: details");
    assert_eq!(d.digest, digest);
    assert!(!d.truncated);
    assert_eq!(d.programs.len(), 2);
    let aws = detail_of(&d, "aws");
    assert_eq!(aws.path, outside_program("aws"), "the full path as written");
    assert_eq!(aws.args, vec!["--secret-arg-ARGMARKER".to_owned()]);
    assert!(!aws.truncated);
    let gcp = detail_of(&d, "gcloud");
    assert_eq!(gcp.path, "gcloud", "unreferenced users are listed too (N5)");
    assert_eq!(gcp.args, vec!["ARGMARKER-GCP".to_owned()]);
    let json = serde_json::to_string(&d).expect("serializable");
    let debug = format!("{d:?}");
    for text in [json.as_str(), debug.as_str()] {
        assert!(!text.contains("ENVMARKER"), "never an env value");
        assert!(
            !text.contains("AWS_PROFILE"),
            "env names are not part of the detail"
        );
        for marker in MARKERS {
            assert!(!text.contains(marker));
        }
    }
    assert!(
        !debug.contains("PROGDIR-MARKER") && !debug.contains("ARGMARKER"),
        "Debug prints counts only"
    );
    // the merged report still never carries the full path (no-leak unchanged)
    let m = load_merged(&[], &[file_src(&f)]);
    assert!(!sources_text(&m).contains("PROGDIR-MARKER"));
}

#[test]
fn cs36_program_detail_is_bound_to_the_shown_digest() {
    let s = Scratch::new("detail-digest");
    let (f, digest) = detail_fixture(&s);
    for r in [
        program_detail(&f, "not-a-digest"),
        program_detail(&f, &"0".repeat(64)),
        program_detail(&f, ""),
        program_detail(&s.path().join("missing.yaml"), &digest),
        program_detail(s.path(), &digest),
    ] {
        assert!(is_validation(&r), "refused with static text");
        let text = format!("{r:?}");
        assert!(!text.contains("PROGDIR-MARKER") && !text.contains("ARGMARKER"));
        assert!(!text.contains(&shown(s.path())), "never the path");
    }
    let denied = s.dir(".ssh").join("config.yaml");
    fs::copy(&f, &denied).expect("test-only: copy");
    assert!(
        is_validation(&program_detail(&denied, &digest)),
        "the deny-list also guards the detail call"
    );
    let text = fs::read_to_string(&f).expect("test-only: read");
    fs::write(&f, format!("{text}# swapped after the prompt\n")).expect("test-only: write");
    let r = program_detail(&f, &digest);
    assert!(
        is_validation(&r),
        "a changed file is described again only after a reload shows its new digest"
    );
    assert!(!format!("{r:?}").contains("ARGMARKER"));
}

#[test]
fn cs36_program_detail_is_capped() {
    assert_eq!(PROGRAM_DETAIL_MAX_PROGRAMS, 16);
    assert_eq!(PROGRAM_DETAIL_MAX_ARGS, 64);
    assert_eq!(PROGRAM_DETAIL_MAX_CHARS, 512);
    let s = Scratch::new("detail-caps");
    let long = "A".repeat(PROGRAM_DETAIL_MAX_CHARS * 2);
    let args: Vec<&str> = (0..PROGRAM_DETAIL_MAX_ARGS * 2).map(|_| long.as_str()).collect();
    let long_cmd = format!("aws{}", "b".repeat(PROGRAM_DETAIL_MAX_CHARS * 2));
    let mut text = custom(
        "caps",
        "cc",
        "https://c.example.com:6443",
        "uc",
        "",
        &exec_user_with(&long_cmd, &args, &[]),
    );
    for k in 0..PROGRAM_DETAIL_MAX_PROGRAMS + 4 {
        text.push_str(&format!(
            "  - name: extra-{k}\n    user:\n{}",
            exec_user(&format!("tool{k}"))
        ));
    }
    let f = s.write("caps.yaml", &text);
    let m = load_merged(&[], &[file_src(&f)]);
    let digest = frep(&m, &f).digest.clone().expect("digest");
    let d = program_detail(&f, &digest).expect("details");
    assert_eq!(d.programs.len(), PROGRAM_DETAIL_MAX_PROGRAMS);
    assert!(d.truncated, "more programs than the cap");
    for p in &d.programs {
        assert!(p.path.chars().count() <= PROGRAM_DETAIL_MAX_CHARS);
        assert!(p.args.len() <= PROGRAM_DETAIL_MAX_ARGS);
        for a in &p.args {
            assert!(a.chars().count() <= PROGRAM_DETAIL_MAX_CHARS);
        }
    }
    // sorted by name: the long `awsbbb...` program comes first
    let p = d
        .programs
        .iter()
        .find(|p| p.path.starts_with("awsbbb"))
        .expect("the long program is listed");
    assert!(p.truncated, "a cut path or argument list is marked");
    assert_eq!(p.path.chars().count(), PROGRAM_DETAIL_MAX_CHARS);
    assert_eq!(p.args.len(), PROGRAM_DETAIL_MAX_ARGS);
}

#[test]
fn cs36_program_detail_strips_control_and_invisible_characters() {
    let s = Scratch::new("detail-sanitize");
    // YAML double-quoted escapes: ZERO WIDTH SPACE, ESC, RIGHT-TO-LEFT OVERRIDE,
    // BEL, LEFT-TO-RIGHT ISOLATE, BOM
    let user = r#"      exec:
        apiVersion: client.authentication.k8s.io/v1beta1
        command: "aws\u200B"
        args: ["ARG\x1b[31mX", "B\u202EC", "D\x07E", "F\u2066G\uFEFF"]
"#;
    let f = s.write(
        "s.yaml",
        &custom("san", "cs", "https://s.example.com:6443", "us", "", user),
    );
    let m = load_merged(&[], &[file_src(&f)]);
    let digest = frep(&m, &f).digest.clone().expect("digest");
    let d = program_detail(&f, &digest).expect("details");
    assert_eq!(d.programs.len(), 1);
    let p = &d.programs[0];
    let bad = |c: char| {
        c.is_control()
            || matches!(
                c,
                '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}'
            )
    };
    assert!(!p.path.chars().any(bad));
    assert!(!p.args.iter().any(|a| a.chars().any(bad)));
    assert_eq!(p.path, "aws");
    assert_eq!(p.args, vec!["ARG[31mX", "BC", "DE", "FG"]);
    assert!(p.truncated, "a cleaned value is marked");
}

#[test]
fn cs36_program_detail_of_a_flags_only_file_is_empty() {
    let s = Scratch::new("detail-flags");
    let f = s.write(
        "f.yaml",
        &custom(
            "flags",
            "cf",
            "https://f.example.com:6443",
            "uf",
            "      insecure-skip-tls-verify: true\n",
            "      token: TOKEN-MARKER-CS36\n",
        ),
    );
    let m = load_merged(&[], &[file_src(&f)]);
    let digest = frep(&m, &f).digest.clone().expect("digest");
    let d = program_detail(&f, &digest).expect("details");
    assert!(d.programs.is_empty() && !d.truncated);
    assert_eq!(d.digest, digest);
    assert!(
        !serde_json::to_string(&d)
            .expect("json")
            .contains("TOKEN-MARKER-CS36")
    );
}

// ---------------------------------------------------------------------------
// 36-1b (security-review-36-1.md S1-S4, S7, S9): additions only
// ---------------------------------------------------------------------------

/// Kubeconfig of an extra file whose four file references are relative to its folder.
fn s1_refs_yaml() -> String {
    "apiVersion: v1\nkind: Config\nclusters:\n  - name: cr\n    cluster:\n      server: https://r.example.com:6443\n      certificate-authority: ca.crt\ncontexts:\n  - name: pinned\n    context: { cluster: cr, user: ur }\n  - name: tokened\n    context: { cluster: cr, user: ut }\nusers:\n  - name: ur\n    user:\n      client-certificate: cert.pem\n      client-key: key.pem\n  - name: ut\n    user:\n      tokenFile: tok.txt\n".to_owned()
}

fn s1_scratch(tag: &str) -> (Scratch, PathBuf, PathBuf) {
    let s = Scratch::new(tag);
    let dir = s.dir("kc");
    fs::write(dir.join("ca.crt"), "CA").expect("test-only: write");
    fs::write(dir.join("cert.pem"), "CERT").expect("test-only: write");
    fs::write(dir.join("key.pem"), "KEY").expect("test-only: write");
    fs::write(dir.join("tok.txt"), "TOK").expect("test-only: write");
    let f = dir.join("refs.yaml");
    fs::write(&f, s1_refs_yaml()).expect("test-only: write");
    (s, dir, f)
}

fn canon_str(p: &Path) -> String {
    fs::canonicalize(p)
        .expect("test-only: canonicalize")
        .to_str()
        .expect("test-only: utf-8 path")
        .to_owned()
}

/// `(ca data, ca path, cert data, cert path, key data, key path)` of the
/// connectable config, read through serde (the key data is a secret type).
fn s1_pinned_fields(kc: &kube::config::Kubeconfig) -> [Option<String>; 6] {
    let v = serde_json::to_value(kc).expect("test-only: json");
    let get = |ptr: &str| v.pointer(ptr).and_then(|x| x.as_str()).map(str::to_owned);
    [
        get("/clusters/0/cluster/certificate-authority-data"),
        get("/clusters/0/cluster/certificate-authority"),
        get("/users/0/user/client-certificate-data"),
        get("/users/0/user/client-certificate"),
        get("/users/0/user/client-key-data"),
        get("/users/0/user/client-key"),
    ]
}

#[test]
fn cs36_s1_contained_references_reach_kube_client_as_loaded_bytes_and_canonical_paths() {
    let (_s, dir, f) = s1_scratch("s1-inline");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(meta(&m, "pinned").unavailable, None);
    let kc = m.connectable(Some("pinned")).expect("connectable");
    let [ca_data, ca_path, cert_data, cert_path, key_data, key_path] = s1_pinned_fields(&kc);
    // standard base64 of the bytes read at load ("CA", "CERT", "KEY")
    assert_eq!(ca_data.as_deref(), Some("Q0E="));
    assert_eq!(cert_data.as_deref(), Some("Q0VSVA=="));
    assert_eq!(key_data.as_deref(), Some("S0VZ"));
    // the path kube-client would fall back to is the canonical one that passed containment
    assert_eq!(ca_path, Some(canon_str(&dir.join("ca.crt"))));
    assert_eq!(cert_path, Some(canon_str(&dir.join("cert.pem"))));
    assert_eq!(key_path, Some(canon_str(&dir.join("key.pem"))));

    let kc = m.connectable(Some("tokened")).expect("connectable");
    let tok = kc.auth_infos[0]
        .auth_info
        .as_ref()
        .and_then(|a| a.token_file.clone());
    assert_eq!(
        tok,
        Some(canon_str(&dir.join("tok.txt"))),
        "tokenFile: canonical path"
    );
    for leak in ["Q0E=", "S0VZ", "CERT", "KEY"] {
        assert!(
            !format!("{m:?}").contains(leak),
            "no loaded bytes in Debug: {leak}"
        );
        assert!(
            !sources_text(&m).contains(leak),
            "no loaded bytes in reports: {leak}"
        );
    }
}

#[test]
fn cs36_s1_inline_data_already_in_the_file_wins_over_the_referenced_file() {
    let s = Scratch::new("s1-keep-data");
    let dir = s.dir("kc");
    fs::write(dir.join("key.pem"), "KEY").expect("test-only: write");
    fs::write(dir.join("cert.pem"), "CERT").expect("test-only: write");
    let f = dir.join("d.yaml");
    fs::write(
        &f,
        custom(
            "d",
            "cd",
            "https://d.example.com:6443",
            "ud",
            "",
            "      client-certificate: cert.pem\n      client-key: key.pem\n      client-key-data: S0VZLUlOTElORQ==\n",
        ),
    )
    .expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    let kc = m.connectable(Some("d")).expect("connectable");
    let [_, _, cert_data, _, key_data, key_path] = s1_pinned_fields(&kc);
    assert_eq!(
        key_data.as_deref(),
        Some("S0VZLUlOTElORQ=="),
        "data written in the file is kept"
    );
    assert_eq!(key_path, Some(canon_str(&dir.join("key.pem"))));
    assert_eq!(cert_data.as_deref(), Some("Q0VSVA=="));
}

#[test]
fn cs36_s1_references_outside_the_folder_are_never_read_or_inlined() {
    let outside = Scratch::new("s1-outside");
    let secret = outside.write("secret.pem", "SECRET-FILE-CONTENT-MARKER");
    let s = Scratch::new("s1-outside-kc");
    let dir = s.dir("kc");
    let f = dir.join("o.yaml");
    fs::write(&f, ref_yaml("client-key", &secret)).expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "r-ctx").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed)
    );
    assert!(m.connectable(Some("r-ctx")).is_err());
    assert!(!format!("{m:?}").contains("U0VDUkVU"));
}

/// S1: a writer to the folder swaps the references for links to an outside
/// secret after the load; what reaches kube-client is still what was loaded.
#[cfg(unix)]
#[test]
fn cs36_s1_a_reference_swapped_for_an_outside_symlink_after_load_is_not_followed() {
    let outside = Scratch::new("s1-swap-outside");
    let secret = outside.write("secret.txt", "SECRET-FILE-CONTENT-MARKER");
    let (_s, dir, f) = s1_scratch("s1-swap");
    let canon_tok = canon_str(&dir.join("tok.txt"));
    let canon_key = canon_str(&dir.join("key.pem"));
    let m = load_merged(&[], &[file_src(&f)]);
    for name in ["ca.crt", "cert.pem", "key.pem", "tok.txt"] {
        fs::remove_file(dir.join(name)).expect("test-only: remove");
        std::os::unix::fs::symlink(&secret, dir.join(name)).expect("test-only: symlink");
    }
    let kc = m.connectable(Some("pinned")).expect("connectable");
    let [ca_data, _, cert_data, _, key_data, key_path] = s1_pinned_fields(&kc);
    assert_eq!(ca_data.as_deref(), Some("Q0E="));
    assert_eq!(cert_data.as_deref(), Some("Q0VSVA=="));
    assert_eq!(
        key_data.as_deref(),
        Some("S0VZ"),
        "the loaded bytes, not the new target"
    );
    assert_eq!(key_path, Some(canon_key));
    let kc = m.connectable(Some("tokened")).expect("connectable");
    let tok = kc.auth_infos[0]
        .auth_info
        .as_ref()
        .and_then(|a| a.token_file.clone());
    assert_eq!(tok, Some(canon_tok), "the canonical path that passed containment");
    let json = serde_json::to_string(&kc).expect("test-only: json");
    assert!(!json.contains("SECRET-FILE-CONTENT-MARKER"));

    // a fresh load (36-2 reloads on every connect) refuses the swapped links
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "pinned").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed)
    );
    assert_eq!(
        meta(&m, "tokened").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed)
    );
}

/// S2: a FIFO named as an extra file source is reported, never blocks the load.
#[cfg(unix)]
#[test]
fn cs36_s2_a_fifo_file_source_does_not_block_the_load() {
    let s = Scratch::new("s2-fifo");
    let fifo = s.path().join("pipe.yaml");
    let made = std::process::Command::new("mkfifo")
        .arg(&fifo)
        .status()
        .map(|st| st.success())
        .unwrap_or(false);
    assert!(made, "mkfifo must exist on unix CI");
    let (tx, rx) = std::sync::mpsc::channel();
    let src = file_src(&fifo);
    std::thread::spawn(move || {
        let m = load_merged(&[], &[src]);
        let _ = tx.send(m.sources[0].status);
    });
    let status = rx
        .recv_timeout(Duration::from_secs(10))
        .expect("the load must not block on a FIFO");
    assert_eq!(status, SourceStatus::NotRegularFile);
}

/// S3: program names are cleaned of invisible chars; env names failing the
/// charset are dropped and the list is capped.
#[test]
fn cs36_s3_program_indicators_are_sanitized_and_capped() {
    let s = Scratch::new("s3-sanitize");
    let mut env = String::new();
    for i in 0..(PROGRAM_DETAIL_MAX_ARGS + 6) {
        env.push_str(&format!("          - name: AWS_X{i:03}\n            value: v\n"));
    }
    env.push_str("          - name: \"AWS-\u{202E}BAD\"\n            value: v\n");
    let user = format!(
        "      exec:\n        apiVersion: client.authentication.k8s.io/v1beta1\n        command: \"kube\u{200B}lo\u{E0041}gin\"\n        env:\n{env}"
    );
    let f = s.write(
        "s3.yaml",
        &custom("s3", "c3", "https://s3.example.com:6443", "u3", "", &user),
    );
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "s3").unavailable,
        Some(UnavailableReason::ProgramEnvNotAllowed),
        "the bad name still refuses the context"
    );
    let p = &frep(&m, &f).programs;
    assert_eq!(p.len(), 1);
    assert_eq!(p[0].name, "kubelogin", "zero-width and tag chars removed");
    assert_eq!(meta(&m, "s3").runs_program.as_deref(), Some("kubelogin"));
    assert_eq!(p[0].env_names.len(), PROGRAM_DETAIL_MAX_ARGS, "count capped");
    assert!(
        p[0].env_names
            .iter()
            .all(|n| n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')),
        "names failing the charset are dropped"
    );
    assert!(!sources_text(&m).contains('\u{202E}'));
}

/// S4: an oidc `idp-certificate-authority` path in an extra file is refused.
#[test]
fn cs36_s4_oidc_idp_certificate_authority_file_is_refused() {
    let s = Scratch::new("s4-idp-ca");
    let dir = s.dir("kc");
    fs::write(dir.join("idp.crt"), "x").expect("test-only: write");
    let user = format!(
        "{}          idp-certificate-authority: {}\n",
        oidc_user(),
        quoted(&dir.join("idp.crt"))
    );
    let f = dir.join("o.yaml");
    fs::write(
        &f,
        custom("o", "co", "https://o.example.com:6443", "uo", "", &user),
    )
    .expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "o").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed),
        "even inside the folder: kube-client reads it without containment"
    );
    assert!(!frep(&m, &f).in_terminal);
}

/// S7: the reported gcp argument count matches the arguments kube-client passes.
#[test]
fn cs36_s7_gcp_arg_count_matches_program_detail() {
    let s = Scratch::new("s7-gcp");
    let cmd = outside_program("gcloud-plugin");
    let user = format!(
        "      auth-provider:\n        name: gcp\n        config:\n          cmd-path: '{cmd}'\n          cmd-args: 'a  b '\n"
    );
    let f = s.write(
        "g.yaml",
        &custom("g", "cg", "https://g.example.com:6443", "ug", "", &user),
    );
    let m = load_merged(&[], &[file_src(&f)]);
    let rep = frep(&m, &f);
    let digest = rep.digest.clone().expect("digest");
    let d = program_detail(&f, &digest).expect("details");
    assert_eq!(rep.programs[0].arg_count, d.programs[0].args.len());
    assert_eq!(rep.programs[0].arg_count, 3, "split on single spaces after trim");
}

/// S9: kube-client sets `KUBERNETES_EXEC_INFO` itself; a file may not.
#[test]
fn cs36_s9_kubernetes_exec_info_is_denied() {
    assert!(!exec_env_allowed("KUBERNETES_EXEC_INFO", "x", None));
    assert!(!exec_env_allowed("kubernetes_exec_info", "x", None));
    assert!(exec_env_allowed("KUBELOGIN_LOG_LEVEL", "1", None));
}

// ---------------------------------------------------------------------------
// 36-1c (security-review-36-1b.md N1-N4): additions only
// ---------------------------------------------------------------------------

/// The `pinned` context (CA + client cert + client key) fails closed.
fn assert_pinned_refused(m: &MergedKubeconfig, f: &Path, why: &str) {
    assert_eq!(
        meta(m, "pinned").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed),
        "{why}"
    );
    assert!(m.connectable(Some("pinned")).is_err(), "{why}: not connectable");
    assert!(!frep(m, f).in_terminal, "{why}: not in the terminal list");
}

fn oversize() -> String {
    "x".repeat(usize::try_from(SOURCE_FILE_MAX_BYTES).expect("test-only: usize") + 1)
}

/// N1: a contained reference without inline data that is over the size cap is
/// never handed to kube-client as a path: the context is unavailable.
#[test]
fn cs36_n1_an_oversize_contained_reference_fails_closed() {
    for name in ["ca.crt", "cert.pem", "key.pem"] {
        let (_s, dir, f) = s1_scratch("n1-oversize");
        fs::write(dir.join(name), oversize()).expect("test-only: write");
        let m = load_merged(&[], &[file_src(&f)]);
        assert_pinned_refused(&m, &f, name);
    }
}

/// N1: a missing contained reference fails closed; a user that does not use it
/// stays available, and inline data already in the file still wins (S1).
#[test]
fn cs36_n1_a_missing_contained_reference_fails_closed() {
    for name in ["ca.crt", "cert.pem", "key.pem"] {
        let (_s, dir, f) = s1_scratch("n1-missing");
        fs::remove_file(dir.join(name)).expect("test-only: remove");
        let m = load_merged(&[], &[file_src(&f)]);
        assert_pinned_refused(&m, &f, name);
        let tokened = meta(&m, "tokened").unavailable;
        if name == "ca.crt" {
            assert_eq!(
                tokened,
                Some(UnavailableReason::FileReferenceNotAllowed),
                "the CA belongs to the shared cluster"
            );
        } else {
            assert_eq!(tokened, None, "{name}: another user is not affected");
        }
    }

    let s = Scratch::new("n1-missing-with-data");
    let dir = s.dir("kc");
    let f = dir.join("d.yaml");
    fs::write(
        &f,
        custom(
            "d",
            "cd",
            "https://d.example.com:6443",
            "ud",
            "",
            "      client-key: key.pem\n      client-key-data: S0VZLUlOTElORQ==\n",
        ),
    )
    .expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "d").unavailable,
        None,
        "inline data is never replaced by the file, so a missing file is not read"
    );
}

/// N1: a contained reference that is a FIFO neither blocks the load nor
/// reaches kube-client (whose read would block): the context is unavailable.
#[cfg(unix)]
#[test]
fn cs36_n1_a_fifo_contained_reference_fails_closed_without_blocking() {
    let (_s, dir, f) = s1_scratch("n1-fifo");
    fs::remove_file(dir.join("cert.pem")).expect("test-only: remove");
    let made = std::process::Command::new("mkfifo")
        .arg(dir.join("cert.pem"))
        .status()
        .map(|st| st.success())
        .unwrap_or(false);
    assert!(made, "mkfifo must exist on unix CI");
    let (tx, rx) = std::sync::mpsc::channel();
    let src = file_src(&f);
    let shown_f = f.clone();
    std::thread::spawn(move || {
        let m = load_merged(&[], &[src]);
        let _ = tx.send((
            meta(&m, "pinned").unavailable,
            m.connectable(Some("pinned")).is_err(),
            frep(&m, &shown_f).in_terminal,
        ));
    });
    let (unavailable, refused, in_terminal) = rx
        .recv_timeout(Duration::from_secs(10))
        .expect("the load must not block on a FIFO reference");
    assert_eq!(
        unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed),
        "FIFO client-certificate"
    );
    assert!(refused && !in_terminal, "FIFO client-certificate: fails closed");
}

/// N2: many references to one file are read once and use their own budget:
/// a tight global file budget and more references than the global file cap
/// leave every reference pinned.
#[test]
fn cs36_n2_many_references_to_one_file_do_not_exhaust_the_budget() {
    let s = Scratch::new("n2-dedup");
    let dir = s.dir("kc");
    fs::write(dir.join("ca.crt"), "CA").expect("test-only: write");
    fs::write(dir.join("key.pem"), "KEY").expect("test-only: write");
    let n = GLOBAL_MAX_FILES + 8;
    let mut text = String::from("apiVersion: v1\nkind: Config\nclusters:\n");
    for i in 0..n {
        text.push_str(&format!(
            "  - name: c{i}\n    cluster:\n      server: https://n2.example.com:6443\n      certificate-authority: ca.crt\n"
        ));
    }
    text.push_str("users:\n");
    for i in 0..n {
        text.push_str(&format!(
            "  - name: u{i}\n    user:\n      client-certificate: ca.crt\n      client-key: key.pem\n"
        ));
    }
    let last = n - 1;
    text.push_str(&format!(
        "contexts:\n  - name: last\n    context: {{ cluster: c{last}, user: u{last} }}\n"
    ));
    let f = dir.join("many.yaml");
    fs::write(&f, text).expect("test-only: write");
    let limits = LoadLimits {
        max_files: 1,
        ..LoadLimits::default()
    };
    let m = load_merged_with(&[], &[file_src(&f)], &[], &limits);
    assert_eq!(m.sources[0].status, SourceStatus::Ok);
    assert_eq!(meta(&m, "last").unavailable, None, "every reference pinned");
    assert!(
        frep(&m, &f).in_terminal,
        "no cluster or user of the file is refused"
    );
    let kc = m.connectable(Some("last")).expect("connectable");
    let [ca_data, _, cert_data, _, key_data, _] = s1_pinned_fields(&kc);
    assert_eq!(ca_data.as_deref(), Some("Q0E="));
    assert_eq!(cert_data.as_deref(), Some("Q0E="));
    assert_eq!(key_data.as_deref(), Some("S0VZ"));
}

/// N3: an interpreter that sorts after the cap is never cut from the
/// per-file program indicators or the runs list.
#[test]
fn cs36_n3_an_interpreter_survives_the_program_indicator_cap() {
    let s = Scratch::new("n3-interp");
    let mut text = custom(
        "n3",
        "c3",
        "https://n3.example.com:6443",
        "u-zsh",
        "",
        &exec_user("zsh"),
    );
    for k in 0..PROGRAM_DETAIL_MAX_PROGRAMS + 4 {
        text.push_str(&format!(
            "  - name: extra-{k}\n    user:\n{}",
            exec_user(&format!("tool{k:02}"))
        ));
    }
    let f = s.write("n3.yaml", &text);
    let m = load_merged(&[], &[file_src(&f)]);
    let rep = frep(&m, &f);
    assert_eq!(rep.programs.len(), PROGRAM_DETAIL_MAX_PROGRAMS);
    assert!(
        rep.programs.iter().any(|p| p.name == "zsh" && p.interpreter),
        "the interpreter is listed"
    );
    assert!(
        rep.programs.windows(2).all(|w| w[0].name <= w[1].name),
        "still sorted by name"
    );
    assert_eq!(rep.runs_programs.len(), PROGRAM_DETAIL_MAX_PROGRAMS);
    assert!(rep.runs_programs.iter().any(|r| r == "zsh"));
}

/// N3: indicators are one per program name.
#[test]
fn cs36_n3_program_indicators_are_one_per_name() {
    let s = Scratch::new("n3-dedup");
    let mut text = custom(
        "n3d",
        "c3",
        "https://n3.example.com:6443",
        "u0",
        "",
        &exec_user("kubelogin"),
    );
    text.push_str(&format!(
        "  - name: u1\n    user:\n{}",
        exec_user_with("kubelogin", &["a", "b"], &[("AWS_REGION", "x")])
    ));
    let f = s.write("n3d.yaml", &text);
    let m = load_merged(&[], &[file_src(&f)]);
    let p = &frep(&m, &f).programs;
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!(p[0].name, "kubelogin");
    assert_eq!(p[0].arg_count, 2);
    assert_eq!(p[0].env_names, ["AWS_PROFILE", "AWS_REGION"]);
}

/// N4: a contained `tokenFile` that is missing or over the size cap fails
/// closed at load (kube-client would re-read it uncapped).
#[test]
fn cs36_n4_a_missing_or_oversize_token_file_fails_closed() {
    let (_s, dir, f) = s1_scratch("n4-tok-missing");
    fs::remove_file(dir.join("tok.txt")).expect("test-only: remove");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "tokened").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed)
    );
    assert_eq!(meta(&m, "pinned").unavailable, None, "other user unaffected");
    assert!(!frep(&m, &f).in_terminal);

    let (_s, dir, f) = s1_scratch("n4-tok-big");
    fs::write(dir.join("tok.txt"), oversize()).expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "tokened").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed)
    );
}

/// N4: hard-linked references (a second name of some other file) and a FIFO
/// `tokenFile` fail closed, like hard-linked folder children.
#[cfg(unix)]
#[test]
fn cs36_n4_hard_linked_references_and_a_fifo_token_file_fail_closed() {
    for name in ["ca.crt", "cert.pem", "key.pem"] {
        let (_s, dir, f) = s1_scratch("n4-hard");
        fs::hard_link(dir.join(name), dir.join(format!("{name}.second"))).expect("test-only: hard link");
        let m = load_merged(&[], &[file_src(&f)]);
        assert_pinned_refused(&m, &f, name);
    }

    let (_s, dir, f) = s1_scratch("n4-tok-hard");
    fs::hard_link(dir.join("tok.txt"), dir.join("tok.second")).expect("test-only: hard link");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "tokened").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed)
    );

    let (_s, dir, f) = s1_scratch("n4-tok-fifo");
    fs::remove_file(dir.join("tok.txt")).expect("test-only: remove");
    let made = std::process::Command::new("mkfifo")
        .arg(dir.join("tok.txt"))
        .status()
        .map(|st| st.success())
        .unwrap_or(false);
    assert!(made, "mkfifo must exist on unix CI");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(
        meta(&m, "tokened").unavailable,
        Some(UnavailableReason::FileReferenceNotAllowed)
    );
}

// ---------------------------------------------------------------------------
// 36-1d (security-review-36-1c.md P1-P3): additions only
// ---------------------------------------------------------------------------

/// P1: every inlined copy of a referenced file is charged, cache hits
/// included: 64 references to one near-1 MiB CA inline at most the reference
/// byte budget (= `GLOBAL_MAX_BYTES`); every other context fails closed.
#[test]
fn cs36_p1_inlined_reference_bytes_are_capped_across_cache_hits() {
    let s = Scratch::new("p1-inline-cap");
    let dir = s.dir("kc");
    let size: usize = 1_000_000;
    fs::write(dir.join("ca.crt"), "x".repeat(size)).expect("test-only: write");
    let n = 64;
    let mut text = String::from("apiVersion: v1\nkind: Config\nclusters:\n");
    for i in 0..n {
        text.push_str(&format!(
            "  - name: c{i}\n    cluster:\n      server: https://p1.example.com:6443\n      certificate-authority: ca.crt\n"
        ));
    }
    text.push_str("contexts:\n");
    for i in 0..n {
        text.push_str(&format!("  - name: ctx{i}\n    context: {{ cluster: c{i} }}\n"));
    }
    let f = dir.join("many.yaml");
    fs::write(&f, text).expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    assert_eq!(m.sources[0].status, SourceStatus::Ok);
    let mut available = 0usize;
    let mut inlined = 0usize;
    for i in 0..n {
        let name = format!("ctx{i}");
        match meta(&m, &name).unavailable {
            None => {
                available += 1;
                let kc = m.connectable(Some(&name)).expect("connectable");
                let [ca_data, ..] = s1_pinned_fields(&kc);
                let data = ca_data.expect("pinned CA data");
                let pad = data.bytes().rev().take_while(|b| *b == b'=').count();
                inlined += data.len() / 4 * 3 - pad;
            }
            Some(why) => assert_eq!(why, UnavailableReason::FileReferenceNotAllowed, "{name}"),
        }
    }
    assert!(available >= 1, "the first references are pinned");
    assert!(available < n, "the cap cuts");
    assert!(
        inlined <= usize::try_from(GLOBAL_MAX_BYTES).expect("test-only: usize"),
        "{inlined}"
    );
    assert!(!frep(&m, &f).in_terminal, "a refused cluster keeps the file out");
}

/// P2: a reference through a sub-directory that is a symlink out of the
/// folder is refused (decided once at load, recorded in the unpinned set).
#[cfg(unix)]
#[test]
fn cs36_p2_a_reference_through_a_symlinked_directory_is_refused() {
    let s = Scratch::new("p2-symdir");
    let dir = s.dir("kc");
    let outside = s.dir("outside");
    for name in ["ca.crt", "cert.pem", "key.pem", "tok.txt"] {
        fs::write(outside.join(name), "X").expect("test-only: write");
    }
    std::os::unix::fs::symlink(&outside, dir.join("sub")).expect("test-only: symlink");
    let text = "apiVersion: v1\nkind: Config\nclusters:\n  - name: cv\n    cluster:\n      server: https://v.example.com:6443\n      certificate-authority: sub/ca.crt\n  - name: cp\n    cluster:\n      server: https://p.example.com:6443\ncontexts:\n  - name: via-ca\n    context: { cluster: cv }\n  - name: via-cert\n    context: { cluster: cp, user: uc }\n  - name: via-key\n    context: { cluster: cp, user: uk }\n  - name: via-tok\n    context: { cluster: cp, user: ut }\nusers:\n  - name: uc\n    user:\n      client-certificate: sub/cert.pem\n  - name: uk\n    user:\n      client-key: sub/key.pem\n  - name: ut\n    user:\n      tokenFile: sub/tok.txt\n";
    let f = dir.join("via.yaml");
    fs::write(&f, text).expect("test-only: write");
    let m = load_merged(&[], &[file_src(&f)]);
    for ctx in ["via-ca", "via-cert", "via-key", "via-tok"] {
        assert_eq!(
            meta(&m, ctx).unavailable,
            Some(UnavailableReason::FileReferenceNotAllowed),
            "{ctx}"
        );
        assert!(m.connectable(Some(ctx)).is_err(), "{ctx}: not connectable");
    }
    assert!(!frep(&m, &f).in_terminal);
}

/// P3: a bare (PATH) program and an absolute program of the same name stay
/// two indicators: the absolute path is never hidden behind the bare name.
#[test]
fn cs36_p3_same_name_bare_and_absolute_programs_are_two_indicators() {
    let s = Scratch::new("p3-abs");
    let abs = outside_program("kubelogin");
    let bare = abs
        .rsplit(['/', '\\'])
        .next()
        .expect("test-only: basename")
        .to_owned();
    let mut text = custom(
        "p3",
        "c3",
        "https://p3.example.com:6443",
        "u0",
        "",
        &exec_user(&bare),
    );
    text.push_str(&format!("  - name: u1\n    user:\n{}", exec_user(&abs)));
    text.push_str(&format!("  - name: u2\n    user:\n{}", exec_user(&bare)));
    let f = s.write("p3.yaml", &text);
    let m = load_merged(&[], &[file_src(&f)]);
    let p = &frep(&m, &f).programs;
    assert_eq!(p.len(), 2, "{p:?}");
    assert!(p.iter().all(|x| x.name == bare), "{p:?}");
    assert_eq!(p.iter().filter(|x| x.absolute).count(), 1, "{p:?}");
    assert_eq!(p.iter().filter(|x| !x.absolute).count(), 1, "{p:?}");
    assert_eq!(frep(&m, &f).runs_programs, std::slice::from_ref(&bare));
}
