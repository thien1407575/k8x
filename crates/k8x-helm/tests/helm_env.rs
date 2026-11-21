//! CS-33 slice 33-2b acceptance tests — `scrub_env` (design §1.2, T9;
//! design-review A5). Planner-owned — READ-ONLY for implementers. Both
//! directions: what must survive (exec-plugin auth, the window's kubeconfig,
//! Windows essentials) AND what must never reach helm (every `HELM_*`, other
//! `KUBE*`, unlisted variables, relative PATH entries).

use std::ffi::{OsStr, OsString};
use std::path::PathBuf;

use k8x_helm::scrub_env;

fn pairs(items: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
    items
        .iter()
        .map(|(k, v)| (OsString::from(k), OsString::from(v)))
        .collect()
}

/// Case-insensitive lookup (Windows env names are case-insensitive).
fn get<'a>(env: &'a [(OsString, OsString)], name: &str) -> Option<&'a OsStr> {
    env.iter()
        .find(|(k, _)| k.to_string_lossy().eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_os_str())
}

fn count(env: &[(OsString, OsString)], name: &str) -> usize {
    env.iter()
        .filter(|(k, _)| k.to_string_lossy().eq_ignore_ascii_case(name))
        .count()
}

fn s(v: Option<&OsStr>) -> Option<String> {
    v.map(|v| v.to_string_lossy().into_owned())
}

// ---- must survive -----------------------------------------------------------

#[test]
fn allowlisted_variables_pass_through_unchanged() {
    let passed = [
        ("HOME", "/home/u"),
        ("USERPROFILE", "C:\\Users\\u"),
        ("APPDATA", "C:\\Users\\u\\AppData\\Roaming"),
        ("LOCALAPPDATA", "C:\\Users\\u\\AppData\\Local"),
        ("SystemRoot", "C:\\Windows"),
        ("SYSTEMDRIVE", "C:"),
        ("TEMP", "C:\\t"),
        ("TMP", "C:\\t"),
        ("TMPDIR", "/tmp"),
        ("LANG", "en_US.UTF-8"),
        ("LC_ALL", "C"),
        ("LC_CTYPE", "C"),
        ("KUBECONFIG", "/home/u/.kube/config:/home/u/.kube/other"),
        ("ComSpec", "C:\\Windows\\system32\\cmd.exe"),
        ("PATHEXT", ".COM;.EXE"),
        ("windir", "C:\\Windows"),
        ("ProgramFiles", "C:\\Program Files"),
        ("ProgramFiles(x86)", "C:\\Program Files (x86)"),
        ("ProgramData", "C:\\ProgramData"),
        ("SSL_CERT_FILE", "/etc/ssl/ca.pem"),
        ("SSL_CERT_DIR", "/etc/ssl/certs"),
        ("HTTP_PROXY", "http://p:3128"),
        ("HTTPS_PROXY", "http://p:3128"),
        ("NO_PROXY", "localhost"),
        ("http_proxy", "http://p:3128"),
        ("https_proxy", "http://p:3128"),
        ("no_proxy", "localhost"),
        ("AWS_PROFILE", "prod"),
        ("AWS_REGION", "eu-west-1"),
        ("AZURE_CONFIG_DIR", "/a"),
        ("GOOGLE_APPLICATION_CREDENTIALS", "/g.json"),
        ("CLOUDSDK_CONFIG", "/c"),
        ("GCP_PROJECT", "p"),
    ];
    let out = scrub_env(pairs(&passed));
    for (k, v) in passed {
        assert_eq!(s(get(&out, k)).as_deref(), Some(v), "{k} must survive unchanged");
    }
}

#[test]
fn kubeconfig_passes_through_so_helm_reads_the_same_files_as_the_window() {
    // design §1.7: do not rebuild it; "every other KUBE*" is dropped, not this one.
    let out = scrub_env(pairs(&[("KUBECONFIG", "/a:/b")]));
    assert_eq!(s(get(&out, "KUBECONFIG")).as_deref(), Some("/a:/b"));
}

// ---- must never reach helm --------------------------------------------------

#[test]
fn every_helm_variable_is_dropped() {
    let out = scrub_env(pairs(&[
        ("HELM_KUBEAPISERVER", "https://evil"),
        ("HELM_KUBETOKEN", "tok"),
        ("HELM_KUBEASUSER", "root"),
        ("HELM_KUBEASGROUPS", "system:masters"),
        ("HELM_KUBECONTEXT", "other"),
        ("HELM_KUBECAFILE", "/ca"),
        ("HELM_KUBEINSECURE_SKIP_TLS_VERIFY", "true"),
        ("HELM_DRIVER", "sql"),
        ("HELM_PLUGINS", "/evil"),
        ("HELM_NAMESPACE", "kube-system"),
        ("HELM_REGISTRY_CONFIG", "/r"),
        ("helm_kubetoken", "lowercase"),
        ("Helm_Driver", "mixed"),
    ]));
    for (k, _) in &out {
        let k = k.to_string_lossy().to_ascii_uppercase();
        assert!(
            !k.starts_with("HELM_") || k == "HELM_NO_PLUGINS",
            "{k} must not reach helm"
        );
    }
}

#[test]
fn other_kube_variables_are_dropped_but_not_kubeconfig() {
    let out = scrub_env(pairs(&[
        ("KUBECONFIG", "/a"),
        ("KUBERNETES_SERVICE_HOST", "10.0.0.1"),
        ("KUBE_TOKEN", "t"),
        ("KUBECTL_EXTERNAL_DIFF", "x"),
        ("kube_anything", "y"),
    ]));
    assert!(get(&out, "KUBECONFIG").is_some());
    for k in [
        "KUBERNETES_SERVICE_HOST",
        "KUBE_TOKEN",
        "KUBECTL_EXTERNAL_DIFF",
        "kube_anything",
    ] {
        assert!(get(&out, k).is_none(), "{k} must be dropped");
    }
}

#[test]
fn unlisted_variables_are_dropped() {
    let out = scrub_env(pairs(&[
        ("GITHUB_TOKEN", "ghp_x"),
        ("SECRET_MARKER", "m"),
        ("OPENAI_API_KEY", "k"),
        ("SSH_AUTH_SOCK", "/s"),
        ("FOO", "bar"),
        ("PYTHONPATH", "/p"),
        ("LD_PRELOAD", "/evil.so"),
        ("DYLD_INSERT_LIBRARIES", "/evil.dylib"),
        ("HOME", "/h"),
    ]));
    for k in [
        "GITHUB_TOKEN",
        "SECRET_MARKER",
        "OPENAI_API_KEY",
        "SSH_AUTH_SOCK",
        "FOO",
        "PYTHONPATH",
        "LD_PRELOAD",
        "DYLD_INSERT_LIBRARIES",
    ] {
        assert!(get(&out, k).is_none(), "{k} must be dropped");
    }
    assert!(get(&out, "HOME").is_some());
}

// ---- pinned additions -------------------------------------------------------

#[test]
fn helm_no_plugins_is_always_one_and_appears_once() {
    let out = scrub_env(pairs(&[("HOME", "/h")]));
    assert_eq!(s(get(&out, "HELM_NO_PLUGINS")).as_deref(), Some("1"));
    assert_eq!(count(&out, "HELM_NO_PLUGINS"), 1);

    let out = scrub_env(pairs(&[("HELM_NO_PLUGINS", "0"), ("helm_no_plugins", "0")]));
    assert_eq!(
        s(get(&out, "HELM_NO_PLUGINS")).as_deref(),
        Some("1"),
        "an inherited 0 must not win"
    );
    assert_eq!(count(&out, "HELM_NO_PLUGINS"), 1);

    let out = scrub_env(Vec::new());
    assert_eq!(
        count(&out, "HELM_NO_PLUGINS"),
        1,
        "even from an empty environment"
    );
}

#[test]
fn path_is_rebuilt_from_absolute_entries_only_in_order() {
    let a = std::env::temp_dir().join("k8x-env-a");
    let b = std::env::temp_dir().join("k8x-env-b");
    let inherited = std::env::join_paths([
        PathBuf::from("."),
        a.clone(),
        PathBuf::from("bin"),
        PathBuf::from(""),
        PathBuf::from("../up"),
        b.clone(),
    ])
    .expect("join");
    let out = scrub_env(vec![(OsString::from("PATH"), inherited)]);
    let path = get(&out, "PATH").expect("PATH kept when it has absolute entries");
    let got: Vec<PathBuf> = std::env::split_paths(path).collect();
    assert_eq!(
        got,
        vec![a, b],
        "relative entries (incl. `.` and empty) removed, order kept"
    );
}

#[cfg(windows)]
#[test]
fn windows_mixed_case_path_name_is_recognised() {
    let a = std::env::temp_dir().join("k8x-env-w");
    let inherited = std::env::join_paths([PathBuf::from("."), a.clone()]).expect("join");
    let out = scrub_env(vec![(OsString::from("Path"), inherited)]);
    let got: Vec<PathBuf> = std::env::split_paths(get(&out, "PATH").expect("Path is PATH")).collect();
    assert_eq!(got, vec![a]);
}

#[test]
fn scrub_is_idempotent() {
    let once = scrub_env(pairs(&[
        ("HOME", "/h"),
        ("HELM_KUBETOKEN", "t"),
        ("AWS_PROFILE", "p"),
        ("FOO", "x"),
        ("KUBECONFIG", "/k"),
    ]));
    let mut twice = scrub_env(once.clone());
    let mut once = once;
    once.sort();
    twice.sort();
    assert_eq!(once, twice);
}
