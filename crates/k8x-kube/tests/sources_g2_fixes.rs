//! CS-36 G2 pre-merge fixes (Zone A, Opus, DECISIONS #41).
//!
//! - Item 1 (SAFETY): the safe-cluster index reads kubeconfig cluster names
//!   from the SAME merged view the app connects with (base + extra sources),
//!   so a context that only exists in an extra source keeps cluster-name
//!   auto-detection. `MergedKubeconfig::kube_cluster_for` / `context_clusters` are
//!   the lookups `crates/k8x-app/src/safe_cluster.rs` uses (source pin:
//!   `crates/k8x-core/tests/safe_cluster_merged_sources_pin.rs`).
//! - Item 2 (security-review-36-4 R1): on unix a group/world-writable
//!   `local_app_data` base is refused before anything is created.
//! - Item 4 (R3 nit): `COM0` / `LPT0` are reserved device names.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_core::K8xError;
#[cfg(unix)]
use k8x_kube::kubeconfig::sources::create_pasted_kubeconfig;
use k8x_kube::kubeconfig::sources::{
    ExtraSource, LoadLimits, SourceKind, load_merged_with, validate_paste_name,
};

static NEXT: AtomicU32 = AtomicU32::new(0);

struct Scratch(PathBuf);

impl Scratch {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs36g2-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).expect("test-only: mkdir");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&p, fs::Permissions::from_mode(0o700)).expect("test-only: chmod");
        }
        Scratch(p)
    }
    fn path(&self) -> &Path {
        &self.0
    }
    fn write(&self, name: &str, text: &str) -> PathBuf {
        let p = self.path().join(name);
        fs::write(&p, text).expect("test-only: write");
        p
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn file_src(p: &Path) -> ExtraSource {
    ExtraSource {
        kind: SourceKind::File,
        path: p.to_path_buf(),
    }
}

fn one_context(ctx: &str, cluster: &str, server: &str) -> String {
    format!(
        "apiVersion: v1\nkind: Config\nclusters:\n  - name: {cluster}\n    cluster: {{ server: '{server}' }}\ncontexts:\n  - name: {ctx}\n    context: {{ cluster: {cluster}, user: u-{ctx} }}\nusers:\n  - name: u-{ctx}\n    user: {{ token: TOKEN-MARKER-CS36G2 }}\n"
    )
}

// ---------------------------------------------------------------------------
// Item 1: safe-cluster cluster names come from the merged view
// ---------------------------------------------------------------------------

#[test]
fn cs36g2_extra_source_context_resolves_its_cluster_name_like_a_base_one() {
    let s = Scratch::new("safe-extra");
    let base = s.write(
        "base.yaml",
        &one_context("base-ctx", "production", "https://base.example.com:6443"),
    );
    let extra = s.write(
        "extra.yaml",
        &one_context("extra-ctx", "production", "https://extra.example.com:6443"),
    );
    let m = load_merged_with(
        std::slice::from_ref(&base),
        &[file_src(&extra)],
        &[],
        &LoadLimits::default(),
    );
    assert_eq!(
        m.kube_cluster_for("base-ctx"),
        Some(Some("production".to_owned())),
        "base context: cluster name visible to the safe-cluster index"
    );
    assert_eq!(
        m.kube_cluster_for("extra-ctx"),
        Some(Some("production".to_owned())),
        "an extra-source context must carry its cluster name exactly like a base one"
    );
    assert_eq!(
        m.kube_cluster_for("absent"),
        None,
        "a context outside the merged view is NOT listed (caller fails closed)"
    );
    let pairs = m.context_clusters();
    assert_eq!(
        pairs,
        vec![
            ("base-ctx".to_owned(), Some("production".to_owned())),
            ("extra-ctx".to_owned(), Some("production".to_owned())),
        ],
        "every merged context, base first, then extra sources"
    );
}

#[test]
fn cs36g2_shadowed_name_resolves_to_the_connectable_winner() {
    let s = Scratch::new("safe-shadow");
    let base = s.write(
        "base.yaml",
        &one_context("prod", "prod-cluster", "https://a.example.com:6443"),
    );
    let extra = s.write(
        "extra.yaml",
        &one_context("prod", "dev-cluster", "https://b.example.com:6443"),
    );
    let m = load_merged_with(
        std::slice::from_ref(&base),
        &[file_src(&extra)],
        &[],
        &LoadLimits::default(),
    );
    let kc = m.connectable(Some("prod")).expect("connectable");
    let connected_cluster = kc
        .contexts
        .first()
        .and_then(|c| c.context.as_ref())
        .map(|c| c.cluster.clone());
    assert_eq!(connected_cluster.as_deref(), Some("prod-cluster"));
    assert_eq!(
        m.kube_cluster_for("prod"),
        Some(connected_cluster),
        "the guard judges the cluster that connect actually uses (first wins)"
    );
}

#[test]
fn cs36g2_context_without_cluster_name_is_listed_as_none() {
    let s = Scratch::new("safe-empty");
    let extra = s.write(
        "extra.yaml",
        "apiVersion: v1\nkind: Config\ncontexts:\n  - name: bare\n    context: { cluster: '', user: u }\n",
    );
    let m = load_merged_with(&[], &[file_src(&extra)], &[], &LoadLimits::default());
    assert_eq!(m.kube_cluster_for("bare"), Some(None));
}

fn is_validation<T: std::fmt::Debug>(r: &Result<T, K8xError>) -> bool {
    matches!(r, Err(K8xError::IpcValidation(_)))
}

// ---------------------------------------------------------------------------
// Item 2: unix base-mode check (security-review-36-4 R1)
// ---------------------------------------------------------------------------

#[cfg(unix)]
const PASTED: &str = "apiVersion: v1\nkind: Config\nclusters:\n  - name: cp\n    cluster:\n      server: https://paste.example.com:6443\ncontexts:\n  - name: pasted-ctx\n    context: { cluster: cp, user: up }\nusers:\n  - name: up\n    user:\n      token: TOKEN-MARKER-CS36G2\n";

#[cfg(unix)]
#[test]
fn cs36g2_group_or_world_writable_base_is_refused_before_creating_folders() {
    use std::os::unix::fs::PermissionsExt;
    for mode in [0o777, 0o775, 0o757, 0o1777] {
        let s = Scratch::new("base-mode");
        let lad = s.path().join("lad");
        fs::create_dir(&lad).expect("test-only: mkdir");
        fs::set_permissions(&lad, fs::Permissions::from_mode(mode)).expect("test-only: chmod");
        let r = create_pasted_kubeconfig(&lad, "k.yaml", PASTED);
        assert!(is_validation(&r), "mode {mode:o} must be refused");
        if let Err(K8xError::IpcValidation(msg)) = &r {
            assert!(
                !msg.contains("lad") && !msg.contains("k.yaml"),
                "static text only"
            );
        }
        assert!(
            !lad.join("k8x").exists(),
            "mode {mode:o}: nothing is created under a writable-by-others base"
        );
    }
}

#[cfg(unix)]
#[test]
fn cs36g2_owner_only_or_0755_base_is_accepted() {
    use std::os::unix::fs::PermissionsExt;
    for mode in [0o700, 0o755] {
        let s = Scratch::new("base-ok");
        let lad = s.path().join("lad");
        fs::create_dir(&lad).expect("test-only: mkdir");
        fs::set_permissions(&lad, fs::Permissions::from_mode(mode)).expect("test-only: chmod");
        assert!(
            create_pasted_kubeconfig(&lad, "k.yaml", PASTED).is_ok(),
            "mode {mode:o} is a normal per-user base"
        );
    }
}

// ---------------------------------------------------------------------------
// Item 4: COM0 / LPT0
// ---------------------------------------------------------------------------

#[test]
fn cs36g2_com0_and_lpt0_are_reserved_device_names() {
    for name in ["COM0.yaml", "lpt0.yml", "Com0.yaml", "LPT0.yaml"] {
        assert!(is_validation(&validate_paste_name(name)), "{name}");
    }
    assert!(validate_paste_name("com10.yaml").is_ok());
}
