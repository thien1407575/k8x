//! CS-36 acceptance tests (slice 36-4, Zone A) — pasted kubeconfig: validate,
//! then create ONE new file with a user-chosen NAME inside the app-owned folder
//! `<local app data>/k8x/kubeconfigs/` (create-only, never overwrite,
//! owner-only), DECISIONS #29 amendment requested (G1 M4, OQ-5).
//!
//! Frozen contract: `openspec/changes/cs-36-kubeconfig-import/design.md` §5
//! (`k8x_kube::kubeconfig::sources::{paste_dir, validate_paste_name,
//! create_pasted_kubeconfig, PastedKubeconfig}`). Planner-owned — READ-ONLY for
//! the implementer. **Red state: does not compile until the functions exist.**
//!
//! NOT tested here, by design (recorded in tasks.md): the Windows owner-only
//! ACL (inherited per-user LocalAppData ACL, no portable test, same model as
//! DECISIONS #35) and the removal of a half-written file after an I/O error
//! (no fault-injection seam; a Fable code-review item).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_core::K8xError;
use k8x_kube::kubeconfig::sources::{
    PASTE_NAME_MAX_CHARS, SOURCE_FILE_MAX_BYTES, create_pasted_kubeconfig, paste_dir, validate_paste_name,
};

static NEXT: AtomicU32 = AtomicU32::new(0);

/// `create_dir_all`, then (unix) 0700 on the new path and every ancestor inside
/// the scratch dir, so the tests do not depend on the runner's umask
/// (security-review-g2 G5 / security-review-36-4 R5).
fn mkdirs(p: &Path) {
    fs::create_dir_all(p).expect("test-only: mkdir");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for a in p.ancestors() {
            if !a.to_string_lossy().contains("k8x-cs36p-") {
                break;
            }
            fs::set_permissions(a, fs::Permissions::from_mode(0o700)).expect("test-only: chmod");
        }
    }
}

/// Stands in for `%LOCALAPPDATA%` / `~/.local/share`: the caller passes it in.
struct Scratch(PathBuf);

impl Scratch {
    fn new(tag: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!("k8x-cs36p-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        mkdirs(&p);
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
fn cs36p_paste_dir_is_under_k8x_kubeconfigs_of_the_given_local_app_data() {
    let lad = Path::new("/lad");
    let d = paste_dir(lad);
    assert!(d.starts_with(lad));
    assert!(
        d.ends_with(Path::new("k8x").join("kubeconfigs")),
        "<local app data>/k8x/kubeconfigs, not Roaming and not user-chosen: {}",
        d.display()
    );
}

#[test]
fn cs36p_valid_paste_creates_the_file_byte_for_byte_and_lists_contexts() {
    let s = Scratch::new("ok");
    let r = create_pasted_kubeconfig(s.path(), "new-cluster.yaml", PASTED).expect("created");
    assert_eq!(r.path, paste_dir(s.path()).join("new-cluster.yaml"));
    assert_eq!(
        fs::read(&r.path).expect("read"),
        PASTED.as_bytes(),
        "never re-serialized"
    );
    assert_eq!(r.contexts.len(), 1);
    assert_eq!(r.contexts[0].name, "pasted-ctx");
    assert_eq!(
        r.contexts[0].server.as_deref(),
        Some("https://paste.example.com:6443")
    );
    assert_eq!(r.contexts[0].namespace.as_deref(), Some("web"));
    let shown = format!(
        "{:?}{}",
        r.contexts,
        serde_json::to_string(&r.contexts).expect("json")
    );
    assert!(!shown.contains("TOKEN-MARKER-CS36P") && !shown.contains("CA-MARKER-CS36P"));
}

#[test]
fn cs36p_never_overwrites_an_existing_file() {
    let s = Scratch::new("exists");
    let dir = paste_dir(s.path());
    mkdirs(&dir);
    let target = dir.join("mine.yaml");
    fs::write(&target, "precious: original\n").expect("test-only: write");
    assert!(create_pasted_kubeconfig(s.path(), "mine.yaml", PASTED).is_err());
    assert_eq!(
        fs::read_to_string(&target).expect("read"),
        "precious: original\n",
        "create-only: the existing file is untouched"
    );
}

#[test]
fn cs36p_invalid_input_creates_nothing_not_even_the_folder() {
    let s = Scratch::new("invalid");
    let cap = usize::try_from(SOURCE_FILE_MAX_BYTES).expect("fits");
    let too_big = format!("{PASTED}#{}\n", "x".repeat(cap));
    let bomb = "apiVersion: v1\nkind: Config\nl0: &l0 [\"x\"]\nl1: &l1 [*l0,*l0,*l0,*l0,*l0,*l0,*l0,*l0,*l0]\nl2: &l2 [*l1,*l1,*l1,*l1,*l1,*l1,*l1,*l1,*l1]\nl3: &l3 [*l2,*l2,*l2,*l2,*l2,*l2,*l2,*l2,*l2]\nl4: &l4 [*l3,*l3,*l3,*l3,*l3,*l3,*l3,*l3,*l3]\nl5: &l5 [*l4,*l4,*l4,*l4,*l4,*l4,*l4,*l4,*l4]\nl6: &l6 [*l5,*l5,*l5,*l5,*l5,*l5,*l5,*l5,*l5]\nl7: &l7 [*l6,*l6,*l6,*l6,*l6,*l6,*l6,*l6,*l6]\nl8: &l8 [*l7,*l7,*l7,*l7,*l7,*l7,*l7,*l7,*l7]\nl9: &l9 [*l8,*l8,*l8,*l8,*l8,*l8,*l8,*l8,*l8]\n".to_owned();
    let cases: [(&str, String); 5] = [
        ("garbage.yaml", "{{{{ TOKEN-MARKER-CS36P not yaml".to_owned()),
        ("empty.yaml", String::new()),
        ("no-contexts.yaml", "apiVersion: v1\nkind: Config\n".to_owned()),
        ("big.yaml", too_big),
        ("bomb.yaml", bomb),
    ];
    for (name, text) in cases {
        let r = create_pasted_kubeconfig(s.path(), name, &text);
        assert!(is_validation(&r), "{name}: input errors are IpcValidation");
        assert!(
            !paste_dir(s.path()).join(name).exists(),
            "{name}: no file is left behind"
        );
        let msg = format!("{r:?}");
        assert!(
            !msg.contains("TOKEN-MARKER-CS36P"),
            "{name}: errors never echo pasted content"
        );
    }
    assert!(
        !s.path().join("k8x").exists(),
        "input is validated BEFORE any directory is created (order pinned)"
    );
}

#[test]
fn cs36p_oversized_text_is_refused_before_it_is_parsed() {
    let s = Scratch::new("cap");
    let cap = usize::try_from(SOURCE_FILE_MAX_BYTES).expect("fits");
    // valid YAML that is exactly one byte over the cap: refused for its SIZE
    let mut text = PASTED.to_owned();
    text.push('#');
    while text.len() < cap {
        text.push('x');
    }
    text.push('\n');
    assert_eq!(text.len(), cap + 1);
    assert!(is_validation(&create_pasted_kubeconfig(
        s.path(),
        "big.yaml",
        &text
    )));
    // exactly at the cap is accepted
    let mut ok = PASTED.to_owned();
    ok.push('#');
    while ok.len() < cap - 1 {
        ok.push('x');
    }
    ok.push('\n');
    assert_eq!(ok.len(), cap);
    assert!(create_pasted_kubeconfig(s.path(), "exact.yaml", &ok).is_ok());
}

#[test]
fn cs36p_file_name_rule_is_a_single_validated_component() {
    assert_eq!(PASTE_NAME_MAX_CHARS, 64);
    for ok in ["prod.yaml", "my-cluster_1.YML", "a.b.yaml", "K.yml"] {
        assert!(validate_paste_name(ok).is_ok(), "{ok} is fine");
    }
    let long = format!("{}.yaml", "a".repeat(PASTE_NAME_MAX_CHARS));
    let bad: Vec<String> = [
        "",
        "a",
        ".yaml",
        "prod.txt",
        "prod",
        ".hidden.yaml",
        "a/b.yaml",
        r"a\b.yaml",
        "../x.yaml",
        r"..\x.yaml",
        "a:b.yaml",
        "a.yaml:stream",
        "a.yaml.",
        "a.yaml ",
        "a b.yaml",
        "é.yaml",
        "a\u{0}.yaml",
        "a\n.yaml",
        "con.yaml",
        "NUL.yml",
        "Com1.yaml",
        "lpt9.yaml",
    ]
    .iter()
    .map(|s| (*s).to_owned())
    .chain([long])
    .collect();
    for name in &bad {
        let r = validate_paste_name(name);
        assert!(is_validation(&r), "should reject {name:?}");
    }
    let msg = format!("{:?}", validate_paste_name("TOPSECRET-NAME/../x.yaml"));
    assert!(!msg.contains("TOPSECRET-NAME"), "never echoes the name: {msg}");
}

#[test]
fn cs36p_bad_names_create_nothing_and_never_escape_the_folder() {
    let s = Scratch::new("names");
    for name in ["../escape.yaml", r"..\escape.yaml", "a:b.yaml", "x/y.yaml"] {
        assert!(
            is_validation(&create_pasted_kubeconfig(s.path(), name, PASTED)),
            "{name}"
        );
    }
    assert!(!s.path().join("escape.yaml").exists());
    assert!(
        !s.path().join("k8x").exists(),
        "nothing is created for a refused name"
    );
}

#[test]
fn cs36p_local_app_data_must_be_absolute_and_must_already_exist() {
    let s = Scratch::new("lad");
    assert!(is_validation(&create_pasted_kubeconfig(
        Path::new("relative-dir"),
        "k.yaml",
        PASTED
    )));
    let missing = s.path().join("no-such-local-app-data");
    assert!(create_pasted_kubeconfig(&missing, "k.yaml", PASTED).is_err());
    assert!(
        !missing.exists(),
        "k8x never creates the per-user base directory itself"
    );
}

#[cfg(unix)]
#[test]
fn cs36p_folders_are_created_0700_and_the_file_0600() {
    use std::os::unix::fs::PermissionsExt;
    let s = Scratch::new("mode");
    let r = create_pasted_kubeconfig(s.path(), "k.yaml", PASTED).expect("created");
    let mode = |p: &Path| fs::metadata(p).expect("meta").permissions().mode() & 0o777;
    assert_eq!(mode(&r.path), 0o600);
    assert_eq!(mode(&paste_dir(s.path())), 0o700);
    assert_eq!(mode(&s.path().join("k8x")), 0o700);
}

#[cfg(unix)]
#[test]
fn cs36p_a_symlink_at_the_target_or_in_the_folder_chain_is_refused_not_followed() {
    let s = Scratch::new("symlink");
    // dangling symlink at the target name
    let dir = paste_dir(s.path());
    mkdirs(&dir);
    let victim = s.path().join("victim-not-created.yaml");
    std::os::unix::fs::symlink(&victim, dir.join("link.yaml")).expect("test-only: symlink");
    assert!(create_pasted_kubeconfig(s.path(), "link.yaml", PASTED).is_err());
    assert!(
        !victim.exists(),
        "create_new never follows a symlink to create its target"
    );

    // `k8x` is a symlink to somewhere else
    let t = Scratch::new("symlink-chain");
    let elsewhere = t.path().join("elsewhere");
    mkdirs(&elsewhere);
    let lad = t.path().join("lad");
    mkdirs(&lad);
    std::os::unix::fs::symlink(&elsewhere, lad.join("k8x")).expect("test-only: symlink");
    assert!(create_pasted_kubeconfig(&lad, "k.yaml", PASTED).is_err());
    assert!(
        fs::read_dir(&elsewhere).expect("read").next().is_none(),
        "nothing was written through the link"
    );

    // `kubeconfigs` is a symlink to somewhere else
    let u = Scratch::new("symlink-leaf");
    let target_dir = u.path().join("target-dir");
    mkdirs(&target_dir);
    let lad = u.path().join("lad");
    mkdirs(&lad.join("k8x"));
    std::os::unix::fs::symlink(&target_dir, lad.join("k8x").join("kubeconfigs")).expect("test-only: symlink");
    assert!(create_pasted_kubeconfig(&lad, "k.yaml", PASTED).is_err());
    assert!(fs::read_dir(&target_dir).expect("read").next().is_none());
}
