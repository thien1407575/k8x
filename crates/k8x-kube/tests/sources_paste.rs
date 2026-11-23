//! CS-36 acceptance tests (slice 36-4, Zone A) — pasted kubeconfig: validate,
//! then create ONE new file at the path the user chose (create-only, never
//! overwrite, owner-only), DECISIONS #29 unchanged (Q1 = a).
//!
//! Frozen contract: `openspec/changes/cs-36-kubeconfig-import/design.md` §5
//! (`k8x_kube::kubeconfig::sources::create_pasted_kubeconfig`). Planner-owned —
//! READ-ONLY for the implementer. **Red state: does not compile until the
//! function exists.** The Windows owner-only ACL has no portable test; it is a
//! security-review item (design.md §5, OQ-5).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_core::K8xError;
use k8x_kube::kubeconfig::sources::{SOURCE_FILE_MAX_BYTES, create_pasted_kubeconfig};

static NEXT: AtomicU32 = AtomicU32::new(0);

struct Scratch(PathBuf);

impl Scratch {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs36p-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).expect("test-only: mkdir");
        Scratch(p)
    }
    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const PASTED: &str = "# pasted from the cloud console\napiVersion: v1\nkind: Config\nclusters:\n  - name: cp\n    cluster:\n      server: https://paste.example.com:6443\n      certificate-authority-data: CA-MARKER-CS36P\ncontexts:\n  - name: pasted-ctx\n    context: { cluster: cp, user: up, namespace: web }\nusers:\n  - name: up\n    user:\n      token: TOKEN-MARKER-CS36P\n";

fn is_validation<T: std::fmt::Debug>(r: &Result<T, K8xError>) -> bool {
    matches!(r, Err(K8xError::IpcValidation(_)))
}

#[test]
fn cs36p_valid_paste_creates_the_file_byte_for_byte_and_lists_contexts() {
    let s = Scratch::new("ok");
    let target = s.path().join("new-cluster.yaml");
    let infos = create_pasted_kubeconfig(&target, PASTED).expect("created");
    assert_eq!(
        fs::read(&target).expect("read"),
        PASTED.as_bytes(),
        "never re-serialized"
    );
    assert_eq!(infos.len(), 1);
    assert_eq!(infos[0].name, "pasted-ctx");
    assert_eq!(infos[0].server.as_deref(), Some("https://paste.example.com:6443"));
    assert_eq!(infos[0].namespace.as_deref(), Some("web"));
    let shown = format!("{infos:?}{}", serde_json::to_string(&infos).expect("json"));
    assert!(!shown.contains("TOKEN-MARKER-CS36P") && !shown.contains("CA-MARKER-CS36P"));
}

#[test]
fn cs36p_never_overwrites_an_existing_file() {
    let s = Scratch::new("exists");
    let target = s.path().join("mine.yaml");
    fs::write(&target, "precious: original\n").expect("test-only: write");
    assert!(create_pasted_kubeconfig(&target, PASTED).is_err());
    assert_eq!(
        fs::read_to_string(&target).expect("read"),
        "precious: original\n",
        "create-only: the existing file is untouched"
    );
}

#[test]
fn cs36p_invalid_input_creates_nothing() {
    let s = Scratch::new("invalid");
    let cap = usize::try_from(SOURCE_FILE_MAX_BYTES).expect("fits");
    let too_big = format!("{PASTED}#{}\n", "x".repeat(cap));
    let cases: [(&str, String); 4] = [
        ("garbage.yaml", "{{{{ TOKEN-MARKER-CS36P not yaml".to_owned()),
        ("empty.yaml", String::new()),
        ("no-contexts.yaml", "apiVersion: v1\nkind: Config\n".to_owned()),
        ("big.yaml", too_big),
    ];
    for (name, text) in cases {
        let target = s.path().join(name);
        let r = create_pasted_kubeconfig(&target, &text);
        assert!(is_validation(&r), "{name}: input errors are IpcValidation");
        assert!(!target.exists(), "{name}: no file is left behind");
        let msg = format!("{r:?}");
        assert!(
            !msg.contains("TOKEN-MARKER-CS36P"),
            "{name}: errors never echo pasted content"
        );
    }
}

#[test]
fn cs36p_target_must_be_absolute_and_its_folder_must_exist() {
    let s = Scratch::new("target");
    assert!(is_validation(&create_pasted_kubeconfig(
        Path::new("relative.yaml"),
        PASTED
    )));
    let nested = s.path().join("no").join("such").join("dir").join("k.yaml");
    assert!(create_pasted_kubeconfig(&nested, PASTED).is_err());
    assert!(
        !s.path().join("no").exists(),
        "no directories are created on the user's behalf"
    );
}

#[cfg(unix)]
#[test]
fn cs36p_file_is_owner_only_from_creation() {
    use std::os::unix::fs::PermissionsExt;
    let s = Scratch::new("mode");
    let target = s.path().join("k.yaml");
    create_pasted_kubeconfig(&target, PASTED).expect("created");
    let mode = fs::metadata(&target).expect("meta").permissions().mode() & 0o777;
    assert_eq!(mode, 0o600);
}

#[cfg(unix)]
#[test]
fn cs36p_dangling_symlink_target_is_refused_not_followed() {
    let s = Scratch::new("symlink");
    let victim = s.path().join("victim-not-created.yaml");
    let link = s.path().join("link.yaml");
    std::os::unix::fs::symlink(&victim, &link).expect("test-only: symlink");
    assert!(create_pasted_kubeconfig(&link, PASTED).is_err());
    assert!(
        !victim.exists(),
        "create_new never follows a symlink to create its target"
    );
}
