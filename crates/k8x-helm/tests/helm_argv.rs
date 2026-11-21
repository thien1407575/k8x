//! CS-33 slice 33-2b acceptance tests — the frozen per-`HelmOp` argv table
//! (design.md §1.3a; design-review A4, A6), `locate_helm`, `parse_version`.
//! Planner-owned — READ-ONLY for implementers. Pure: no process is spawned.
//! Whole-argv equality: a stray flag, a reordering or a missing `--` fails.

use std::cell::RefCell;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use k8x_core::K8xError;
use k8x_helm::{
    HELM_MUTATE_FLAG_TIMEOUT_SECS, HelmOp, MUTATE_TIMEOUT, ReleaseRef, build_argv, locate_helm, parse_version,
};

const CTX: &str = "arn:aws:eks:us-east-1:123456789012:cluster/prod";

fn rel(ns: &str, name: &str) -> ReleaseRef {
    ReleaseRef {
        namespace: ns.to_owned(),
        name: name.to_owned(),
    }
}

fn argv(parts: &[&str]) -> Vec<OsString> {
    parts.iter().map(OsString::from).collect()
}

fn built(op: &HelmOp) -> Vec<OsString> {
    build_argv(op, CTX).expect("valid op must build")
}

fn err_text(r: Result<Vec<OsString>, K8xError>) -> String {
    match r {
        Err(K8xError::IpcValidation(m)) => m,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

// ---- the frozen table --------------------------------------------------------

#[test]
fn list_in_a_namespace() {
    let op = HelmOp::List {
        namespace: Some("shop".to_owned()),
    };
    assert_eq!(
        built(&op),
        argv(&[
            "list",
            "--kube-context=arn:aws:eks:us-east-1:123456789012:cluster/prod",
            "--namespace=shop",
            "--all",
            "--output=json",
            "--max=500",
        ])
    );
}

#[test]
fn list_across_all_namespaces() {
    let op = HelmOp::List { namespace: None };
    assert_eq!(
        built(&op),
        argv(&[
            "list",
            "--kube-context=arn:aws:eks:us-east-1:123456789012:cluster/prod",
            "--all-namespaces",
            "--all",
            "--output=json",
            "--max=500",
        ])
    );
}

#[test]
fn history() {
    assert_eq!(
        built(&HelmOp::History(rel("shop", "web"))),
        argv(&[
            "history",
            "--kube-context=arn:aws:eks:us-east-1:123456789012:cluster/prod",
            "--namespace=shop",
            "--output=json",
            "--max=256",
            "--",
            "web",
        ])
    );
}

#[test]
fn get_values_plain_all_and_revision() {
    let prefix = [
        "get",
        "values",
        "--kube-context=arn:aws:eks:us-east-1:123456789012:cluster/prod",
        "--namespace=shop",
    ];
    let plain = HelmOp::GetValues {
        release: rel("shop", "web"),
        revision: None,
        all: false,
    };
    let mut want = prefix.to_vec();
    want.extend(["--output=json", "--", "web"]);
    assert_eq!(built(&plain), argv(&want));

    let all = HelmOp::GetValues {
        release: rel("shop", "web"),
        revision: None,
        all: true,
    };
    let mut want = prefix.to_vec();
    want.extend(["--all", "--output=json", "--", "web"]);
    assert_eq!(built(&all), argv(&want));

    let both = HelmOp::GetValues {
        release: rel("shop", "web"),
        revision: Some(7),
        all: true,
    };
    let mut want = prefix.to_vec();
    want.extend(["--all", "--revision=7", "--output=json", "--", "web"]);
    assert_eq!(built(&both), argv(&want));

    let rev_only = HelmOp::GetValues {
        release: rel("shop", "web"),
        revision: Some(7),
        all: false,
    };
    let mut want = prefix.to_vec();
    want.extend(["--revision=7", "--output=json", "--", "web"]);
    assert_eq!(built(&rev_only), argv(&want));
}

#[test]
fn get_manifest_has_no_output_flag() {
    let latest = HelmOp::GetManifest {
        release: rel("shop", "web"),
        revision: None,
    };
    assert_eq!(
        built(&latest),
        argv(&[
            "get",
            "manifest",
            "--kube-context=arn:aws:eks:us-east-1:123456789012:cluster/prod",
            "--namespace=shop",
            "--",
            "web",
        ])
    );
    let pinned = HelmOp::GetManifest {
        release: rel("shop", "web"),
        revision: Some(3),
    };
    assert_eq!(
        built(&pinned),
        argv(&[
            "get",
            "manifest",
            "--kube-context=arn:aws:eks:us-east-1:123456789012:cluster/prod",
            "--namespace=shop",
            "--revision=3",
            "--",
            "web",
        ])
    );
}

#[test]
fn rollback_and_uninstall_carry_the_mutation_timeout_and_nothing_else() {
    assert_eq!(HELM_MUTATE_FLAG_TIMEOUT_SECS, 105);
    assert_eq!(
        MUTATE_TIMEOUT.as_secs() - HELM_MUTATE_FLAG_TIMEOUT_SECS,
        15,
        "A4: MUTATE_TIMEOUT − 15 s"
    );
    assert_eq!(
        built(&HelmOp::Rollback {
            release: rel("shop", "web"),
            revision: 4,
        }),
        argv(&[
            "rollback",
            "--kube-context=arn:aws:eks:us-east-1:123456789012:cluster/prod",
            "--namespace=shop",
            "--timeout=105s",
            "--",
            "web",
            "4",
        ])
    );
    assert_eq!(
        built(&HelmOp::Uninstall(rel("shop", "web"))),
        argv(&[
            "uninstall",
            "--kube-context=arn:aws:eks:us-east-1:123456789012:cluster/prod",
            "--namespace=shop",
            "--timeout=105s",
            "--",
            "web",
        ])
    );
}

#[test]
fn version_has_no_cluster_flags() {
    assert_eq!(
        built(&HelmOp::Version),
        argv(&["version", "--template={{.Version}}"])
    );
}

#[test]
fn no_forbidden_flag_ever_appears() {
    // design §1.2: none of these may be producible by any op. Guard: also
    // requires every op to build a NON-empty argv (a stub returning `[]` fails).
    let release = rel("shop", "web");
    let ops = [
        HelmOp::List { namespace: None },
        HelmOp::History(release.clone()),
        HelmOp::GetValues {
            release: release.clone(),
            revision: Some(2),
            all: true,
        },
        HelmOp::GetManifest {
            release: release.clone(),
            revision: Some(2),
        },
        HelmOp::Rollback {
            release: release.clone(),
            revision: 2,
        },
        HelmOp::Uninstall(release),
        HelmOp::Version,
    ];
    for op in &ops {
        let a = built(op);
        assert!(!a.is_empty(), "{op:?} built an empty argv");
        for a in a {
            let a = a.to_string_lossy().into_owned();
            for bad in [
                "--kubeconfig",
                "--kube-apiserver",
                "--kube-token",
                "--kube-as-user",
                "--kube-as-group",
                "--kube-ca-file",
                "--post-renderer",
                "--debug",
                "--set",
                "--values",
                "-f",
                "--repo",
                "--plugins",
                "--wait",
                "--force",
                "--recreate-pods",
                "--keep-history",
            ] {
                assert!(!a.starts_with(bad), "forbidden flag {bad} in {op:?}");
            }
        }
    }
}

// ---- validation -------------------------------------------------------------

#[test]
fn kube_context_names_are_not_dns1123_and_must_build() {
    let op = HelmOp::History(rel("shop", "web"));
    for ctx in [
        "arn:aws:eks:us-east-1:123456789012:cluster/x",
        "user@cluster.example.com",
        "gke_proj_us-central1-a_cl",
        "kind-kind",
        "Prod Cluster",
    ] {
        let a = build_argv(&op, ctx).unwrap_or_else(|e| panic!("context {ctx:?} rejected: {e:?}"));
        assert_eq!(a[1], OsString::from(format!("--kube-context={ctx}")));
    }
}

#[test]
fn hostile_contexts_are_rejected_without_echo() {
    let op = HelmOp::History(rel("shop", "web"));
    let long = "c".repeat(254);
    for ctx in [
        "",
        "-x",
        "--kubeconfig=/etc/passwd",
        "a\nb",
        "a\u{0}b",
        "a\u{7f}b",
        "a\u{1b}[31mb",
        long.as_str(),
    ] {
        let text = err_text(build_argv(&op, ctx));
        assert!(text.contains("context"), "must name the field: {text}");
        if ctx.len() > 3 {
            assert!(!text.contains(ctx), "must not echo the value: {text}");
        }
    }
    // the boundary: 253 is fine.
    assert!(build_argv(&op, &"c".repeat(253)).is_ok());
}

#[test]
fn hostile_release_names_are_rejected_without_echo() {
    let long = "a".repeat(54);
    for name in [
        "",
        "-rf",
        "--post-renderer=evil",
        "a b",
        "a;b",
        "a/../b",
        "Upper",
        "a_b",
        "trailing-",
        ".leading",
        "a\nb",
        long.as_str(),
    ] {
        let op = HelmOp::History(rel("shop", name));
        let text = err_text(build_argv(&op, CTX));
        assert!(
            text.contains("release"),
            "must name the field for {name:?}: {text}"
        );
        if name.len() > 3 {
            assert!(!text.contains(name), "must not echo the value: {text}");
        }
    }
    // boundary: 53 chars with dots and dashes is fine.
    let ok = format!("a{}.b-c", "x".repeat(46));
    assert!(ok.len() <= 53);
    assert!(build_argv(&HelmOp::History(rel("shop", &ok)), CTX).is_ok());
    assert!(build_argv(&HelmOp::History(rel("shop", &"a".repeat(53))), CTX).is_ok());
}

#[test]
fn hostile_namespaces_are_rejected_without_echo_even_as_a_preview() {
    let long = "n".repeat(64);
    for ns in [
        "",
        "Default",
        "a/b",
        "default/secrets?",
        "a b",
        "-ns",
        "ns-",
        "MARKER_NS_Q",
        long.as_str(),
    ] {
        for op in [
            HelmOp::History(rel(ns, "web")),
            HelmOp::List {
                namespace: Some(ns.to_owned()),
            },
        ] {
            let text = err_text(build_argv(&op, CTX));
            assert!(
                text.contains("namespace"),
                "must name the field for {ns:?}: {text}"
            );
            if ns.len() > 3 {
                assert!(
                    !text.contains(ns),
                    "must not echo the value (no preview either): {text}"
                );
            }
        }
    }
    assert!(build_argv(&HelmOp::History(rel(&"n".repeat(63), "web")), CTX).is_ok());
}

#[test]
fn revision_zero_is_invalid_everywhere() {
    let r = rel("shop", "web");
    let ops = [
        HelmOp::GetValues {
            release: r.clone(),
            revision: Some(0),
            all: false,
        },
        HelmOp::GetManifest {
            release: r.clone(),
            revision: Some(0),
        },
        HelmOp::Rollback {
            release: r,
            revision: 0,
        },
    ];
    for op in &ops {
        let text = err_text(build_argv(op, CTX));
        assert!(text.contains("revision"), "{text}");
    }
    let max = HelmOp::GetManifest {
        release: rel("shop", "web"),
        revision: Some(u32::MAX),
    };
    assert!(build_argv(&max, CTX).is_ok());
}

#[test]
fn release_ref_validate_matches_build_argv() {
    assert!(rel("shop", "web").validate().is_ok());
    let text = match rel("shop", "-bad").validate() {
        Err(K8xError::IpcValidation(m)) => m,
        other => panic!("{other:?}"),
    };
    assert!(text.contains("release") && !text.contains("-bad"));
    let text = match rel("BAD_NS", "web").validate() {
        Err(K8xError::IpcValidation(m)) => m,
        other => panic!("{other:?}"),
    };
    assert!(text.contains("namespace") && !text.contains("BAD_NS"));
}

#[test]
fn release_ref_wire_shape_rejects_unknown_fields() {
    let ok: ReleaseRef =
        serde_json::from_str(r#"{"namespace":"shop","name":"web"}"#).expect("camelCase wire");
    assert_eq!(ok, rel("shop", "web"));
    assert!(serde_json::from_str::<ReleaseRef>(r#"{"namespace":"shop","name":"web","extra":1}"#).is_err());
}

// ---- locate_helm ------------------------------------------------------------

fn exe_name() -> &'static str {
    if cfg!(windows) { "helm.exe" } else { "helm" }
}

fn abs_dirs() -> (PathBuf, PathBuf) {
    let base = std::env::temp_dir();
    (base.join("k8x-helm-test-a"), base.join("k8x-helm-test-b"))
}

#[test]
fn locate_helm_ignores_relative_entries_and_returns_an_absolute_exe() {
    let (a, b) = abs_dirs();
    let path = std::env::join_paths([PathBuf::from("."), PathBuf::from("bin"), a.clone(), b]).expect("join");
    let asked = RefCell::new(Vec::<PathBuf>::new());
    let found = locate_helm(&path, |p| {
        asked.borrow_mut().push(p.to_path_buf());
        true
    });
    assert_eq!(found, Some(a.join(exe_name())), "first absolute entry wins");
    for p in asked.borrow().iter() {
        assert!(p.is_absolute(), "is_file asked about a relative candidate: {p:?}");
        assert_eq!(p.file_name().and_then(|n| n.to_str()), Some(exe_name()));
    }
}

#[test]
fn locate_helm_never_asks_about_scripts_or_the_cwd() {
    let (a, _) = abs_dirs();
    let path = std::env::join_paths([a]).expect("join");
    let asked = RefCell::new(Vec::<PathBuf>::new());
    let _ = locate_helm(&path, |p| {
        asked.borrow_mut().push(p.to_path_buf());
        false
    });
    assert!(
        !asked.borrow().is_empty(),
        "a valid absolute entry must be probed"
    );
    for p in asked.borrow().iter() {
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        assert_eq!(
            name,
            exe_name(),
            "only the exact executable name is probed (no .bat/.cmd/.com)"
        );
    }
}

#[test]
fn locate_helm_relative_only_path_finds_nothing_even_if_everything_exists() {
    let path =
        std::env::join_paths([PathBuf::from("."), PathBuf::from("bin"), PathBuf::from("")]).expect("join");
    assert_eq!(locate_helm(&path, |_| true), None);
}

#[test]
fn locate_helm_skips_a_directory_without_helm() {
    let (a, b) = abs_dirs();
    let want = b.join(exe_name());
    let path = std::env::join_paths([a, b]).expect("join");
    let found = locate_helm(&path, |p: &Path| p == want);
    assert_eq!(found, Some(want));
}

// ---- parse_version ----------------------------------------------------------

#[test]
fn parse_version_accepts_v3_and_v4_only() {
    assert_eq!(parse_version("v3.14.0"), Some(3));
    assert_eq!(parse_version("v3.14.0\n"), Some(3));
    assert_eq!(parse_version("  v3.0.0-rc.1+gabcdef \r\n"), Some(3));
    assert_eq!(parse_version("v4.0.1+g1234567"), Some(4));
    assert_eq!(parse_version("v4.2"), Some(4));
}

#[test]
fn parse_version_rejects_everything_else() {
    for s in [
        "",
        "\n",
        "v2.17.0",
        "v5.0.0",
        "v10.0.0",
        "3.14.0",
        "version v3.1",
        "v",
        "vx.1",
        "v3",
        "garbage",
        "v3.x",
    ] {
        assert_eq!(parse_version(s), None, "{s:?}");
    }
}
