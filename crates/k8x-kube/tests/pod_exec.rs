//! CS-10b-1 acceptance tests — pod exec handshake, argv, validation, status
//! classification and error mapping (openspec/changes/cs-10b-pod-exec/
//! design.md §3.1, module contract in `crates/k8x-kube/src/exec.rs`).
//! Planner-owned — READ-ONLY for implementers.
//!
//! No cluster needed: pure functions + the loopback fake API server in
//! `tests/support` (kube's `connect` maps a 4xx `Status` to `Error::Api`
//! BEFORE the WebSocket upgrade check, so 403/404/hang are testable without
//! a WebSocket peer). The real round trip is `e2e_kind_exec_*` in
//! `crates/k8x-term/tests/pod_exec.rs`.

mod support;

use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::exec::{
    EXEC_OPEN_TIMEOUT, ExecExit, ExecShell, ExecSize, ExecTarget, MAX_CONTAINER_NAME_LEN, MAX_POD_NAME_LEN,
    classify_exec_status, map_exec_error, open_exec,
};
use serde_json::json;
use support::{Reply, conn_for, e2e, fake_api, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS10B";
const EXEC_PATH: &str = "/api/v1/namespaces/shop/pods/web-0/exec";
const SIZE: ExecSize = ExecSize { cols: 120, rows: 30 };
const BOUND: Duration = Duration::from_secs(10);

fn target() -> ExecTarget {
    ExecTarget::new("shop", "web-0", "app").expect("valid target")
}

fn status(v: serde_json::Value) -> kube::core::Status {
    serde_json::from_value(v).expect("status fixture")
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8xError::K8s, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// argv + shell enum (no command injection)
// ---------------------------------------------------------------------------

#[test]
fn shell_argv_is_one_fixed_absolute_path() {
    assert_eq!(ExecShell::Sh.argv(), &["/bin/sh"]);
    assert_eq!(ExecShell::Bash.argv(), &["/bin/bash"]);
    assert!(EXEC_OPEN_TIMEOUT >= Duration::from_secs(5) && EXEC_OPEN_TIMEOUT <= Duration::from_secs(60));
}

#[test]
fn shell_wire_is_sh_or_bash_only() {
    assert_eq!(
        serde_json::from_value::<ExecShell>(json!("sh")).ok(),
        Some(ExecShell::Sh)
    );
    assert_eq!(
        serde_json::from_value::<ExecShell>(json!("bash")).ok(),
        Some(ExecShell::Bash)
    );
    assert_eq!(serde_json::to_value(ExecShell::Bash).ok(), Some(json!("bash")));
    for bad in ["/bin/sh", "zsh", "sh -c id", "Sh", "", "bash; id"] {
        assert!(
            serde_json::from_value::<ExecShell>(json!(bad)).is_err(),
            "{bad:?} must be rejected"
        );
    }
}

// ---------------------------------------------------------------------------
// ExecTarget validation (path-injection guard: kube-core does not
// percent-encode namespace/pod path segments)
// ---------------------------------------------------------------------------

#[test]
fn exec_target_accepts_valid_names() {
    let t = ExecTarget::new("kube-system", "coredns-5d78c9869d-abcde", "coredns").expect("valid");
    assert_eq!(
        (t.namespace(), t.pod(), t.container()),
        ("kube-system", "coredns-5d78c9869d-abcde", "coredns")
    );
    assert!(ExecTarget::new("a", "web-0.shop.v2", "c-1").is_ok());
    let long_pod = "p".repeat(MAX_POD_NAME_LEN);
    let long_container = "c".repeat(MAX_CONTAINER_NAME_LEN);
    assert!(ExecTarget::new("shop", &long_pod, &long_container).is_ok());
}

#[test]
fn exec_target_rejects_invalid_names_naming_the_field() {
    let cases: [(&str, &str, &str, &str); 12] = [
        ("", "web-0", "app", "namespace"),
        ("default/secrets?", "web-0", "app", "namespace"),
        ("Shop", "web-0", "app", "namespace"),
        ("shop", "", "app", "pod"),
        ("shop", "../secrets", "app", "pod"),
        ("shop", "web-0/exec?command=id", "app", "pod"),
        ("shop", "web..0", "app", "pod"),
        ("shop", &"p".repeat(MAX_POD_NAME_LEN + 1), "app", "pod"),
        ("shop", "web-0", "", "container"),
        ("shop", "web-0", "app&command=id", "container"),
        ("shop", "web-0", "a.b", "container"),
        (
            "shop",
            "web-0",
            &"c".repeat(MAX_CONTAINER_NAME_LEN + 1),
            "container",
        ),
    ];
    for (ns, pod, container, field) in cases {
        match ExecTarget::new(ns, pod, container) {
            Err(K8xError::IpcValidation(msg)) => {
                assert!(
                    msg.contains(field),
                    "{ns:?}/{pod:?}/{container:?}: {msg:?} must name `{field}`"
                );
            }
            other => panic!("{ns:?}/{pod:?}/{container:?} must be IpcValidation, got {other:?}"),
        }
    }
    // Control characters are never echoed raw.
    match ExecTarget::new("shop", "web-0", "app\u{1b}[31m") {
        Err(K8xError::IpcValidation(msg)) => assert!(!msg.contains('\u{1b}'), "{msg:?}"),
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// classify_exec_status (pure)
// ---------------------------------------------------------------------------

#[test]
fn classify_success_and_exit_codes() {
    let ok = status(json!({ "status": "Success", "metadata": {} }));
    assert_eq!(classify_exec_status(Some(&ok)), ExecExit::Exited { code: 0 });
    for code in [1_u32, 3, 137] {
        let s = status(json!({
            "status": "Failure",
            "reason": "NonZeroExitCode",
            "message": format!("command terminated with non-zero exit code: {MARKER}"),
            "details": { "causes": [ { "reason": "ExitCode", "message": code.to_string() } ] }
        }));
        assert_eq!(
            classify_exec_status(Some(&s)),
            ExecExit::Exited { code },
            "exit {code}"
        );
    }
}

#[test]
fn classify_missing_shell_as_shell_not_found() {
    for message in [
        "OCI runtime exec failed: exec failed: unable to start container process: exec: \"/bin/bash\": stat /bin/bash: no such file or directory: unknown",
        "failed to exec in container: exec: \"/bin/bash\": executable file not found in $PATH",
    ] {
        let s = status(json!({ "status": "Failure", "reason": "InternalError", "message": message }));
        assert_eq!(
            classify_exec_status(Some(&s)),
            ExecExit::ShellNotFound,
            "{message}"
        );
    }
}

#[test]
fn classify_other_failures_never_echo_the_message() {
    let s = status(json!({ "status": "Failure", "reason": "InternalError", "message": MARKER }));
    assert_eq!(
        classify_exec_status(Some(&s)),
        ExecExit::Failed {
            reason: Some("InternalError".to_owned())
        }
    );
    // A reason that is not a plain token is dropped, never echoed.
    let s =
        status(json!({ "status": "Failure", "reason": format!("bad reason {MARKER}"), "message": MARKER }));
    assert_eq!(classify_exec_status(Some(&s)), ExecExit::Failed { reason: None });
    // No status frame at all ⇒ the connection was lost.
    assert_eq!(classify_exec_status(None), ExecExit::ConnectionLost);
    // Wire shape (part of `PodExecEvent::Exit`).
    assert_eq!(
        serde_json::to_value(ExecExit::Exited { code: 3 }).ok(),
        Some(json!({ "kind": "exited", "code": 3 }))
    );
    assert_eq!(
        serde_json::to_value(ExecExit::ShellNotFound).ok(),
        Some(json!({ "kind": "shellNotFound" }))
    );
    assert_eq!(
        serde_json::to_value(ExecExit::ConnectionLost).ok(),
        Some(json!({ "kind": "connectionLost" }))
    );
}

// ---------------------------------------------------------------------------
// map_exec_error (static text only)
// ---------------------------------------------------------------------------

#[test]
fn transport_errors_map_to_static_text() {
    let err = kube::Error::Service(Box::new(std::io::Error::other(format!(
        "Authorization: Bearer abc.def {MARKER} https://10.0.0.1:6443{EXEC_PATH}?command=%2Fbin%2Fsh"
    ))));
    let mapped = map_exec_error(&err, &target());
    let text = format!("{mapped:?} {mapped}");
    assert!(!text.contains(MARKER), "{text}");
    assert!(!text.contains("Bearer"), "{text}");
    assert!(!text.contains("command="), "{text}");
    assert!(
        matches!(
            mapped,
            K8xError::K8s {
                code: K8sErrorCode::Unknown,
                ..
            }
        ),
        "{mapped:?}"
    );
}

// ---------------------------------------------------------------------------
// open_exec against the loopback fake API server
// ---------------------------------------------------------------------------

#[tokio::test]
async fn forbidden_exec_maps_to_pods_exec_rbac_hint_without_retry() {
    let fake = fake_api(vec![(
        EXEC_PATH,
        status_reply("403 Forbidden", 403, "Forbidden", MARKER),
    )]);
    let conn = conn_for(fake.port);
    let err = tokio::time::timeout(
        BOUND,
        open_exec(&conn, &target(), ExecShell::Sh, SIZE, Duration::from_secs(5)),
    )
    .await
    .expect("bounded")
    .expect_err("403 must fail");
    let (code, reason, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Forbidden);
    assert_eq!(reason, "Forbidden");
    assert!(hint.contains("pods/exec"), "{hint}");
    assert!(hint.contains("shop"), "{hint}");
    let text = format!("{err:?} {err}");
    assert!(
        !text.contains(MARKER),
        "server message must never be echoed: {text}"
    );
    // Exactly one request: no retry storm on 403.
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(fake.seen().len(), 1, "{:?}", fake.seen());
}

#[tokio::test]
async fn exec_request_is_one_get_with_fixed_argv_tty_and_container() {
    let fake = fake_api(vec![(
        EXEC_PATH,
        status_reply("403 Forbidden", 403, "Forbidden", MARKER),
    )]);
    let conn = conn_for(fake.port);
    let _ = tokio::time::timeout(
        BOUND,
        open_exec(&conn, &target(), ExecShell::Bash, SIZE, Duration::from_secs(5)),
    )
    .await
    .expect("bounded");
    let seen = fake.seen();
    assert_eq!(seen.len(), 1, "{seen:?}");
    assert_eq!(seen[0].method, "GET");
    assert_eq!(seen[0].path(), EXEC_PATH);
    // ruling 2026-11-14: kube 5.0.0 emits a leading '&' in the exec query — ignore empty pairs.
    let mut pairs: Vec<&str> = seen[0].query().split('&').filter(|p| !p.is_empty()).collect();
    pairs.sort_unstable();
    assert_eq!(
        pairs,
        vec![
            "command=%2Fbin%2Fbash",
            "container=app",
            "stdin=true",
            "stdout=true",
            "tty=true"
        ],
        "tty exec: stdin+stdout+tty, stderr merged (never stderr=true), one fixed argv element"
    );
}

#[tokio::test]
async fn missing_pod_maps_to_not_found() {
    let fake = fake_api(vec![(
        EXEC_PATH,
        status_reply("404 Not Found", 404, "NotFound", MARKER),
    )]);
    let conn = conn_for(fake.port);
    let err = open_exec(&conn, &target(), ExecShell::Sh, SIZE, Duration::from_secs(5))
        .await
        .expect_err("404 must fail");
    let (code, _reason, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::NotFound);
    assert!(hint.contains("web-0"), "{hint}");
    assert!(!format!("{err:?}").contains(MARKER));
}

#[tokio::test]
async fn hung_handshake_times_out_with_static_error() {
    let fake = fake_api(vec![(EXEC_PATH, Reply::Hang)]);
    let conn = conn_for(fake.port);
    let started = Instant::now();
    let err = tokio::time::timeout(
        BOUND,
        open_exec(&conn, &target(), ExecShell::Sh, SIZE, Duration::from_millis(300)),
    )
    .await
    .expect("open_exec must honour its own timeout")
    .expect_err("hang must fail");
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "{:?}",
        started.elapsed()
    );
    let (code, reason, _hint) = k8s_parts(&err);
    assert_eq!((code, reason.as_str()), (K8sErrorCode::Unknown, "timeout"));
}

#[tokio::test]
async fn forbidden_with_unparseable_body_is_still_forbidden() {
    let body = format!("<html>{MARKER}</html>").into_bytes();
    let fake = fake_api(vec![(EXEC_PATH, raw_reply("403 Forbidden", body))]);
    let conn = conn_for(fake.port);
    let err = open_exec(&conn, &target(), ExecShell::Sh, SIZE, Duration::from_secs(5))
        .await
        .expect_err("403 must fail");
    let (code, _reason, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Forbidden);
    assert!(hint.contains("pods/exec"), "{hint}");
    assert!(!format!("{err:?}").contains(MARKER));
}

// ---------------------------------------------------------------------------
// e2e on kind (K8X_E2E=1) — round trip lives in crates/k8x-term/tests/pod_exec.rs
// ---------------------------------------------------------------------------

#[tokio::test]
async fn e2e_kind_exec_missing_pod_is_not_found() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_exec)'\"`)");
        return;
    }
    let conn = k8x_kube::client::ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let t = ExecTarget::new("default", "k8x-no-such-pod", "app").expect("target");
    let err = open_exec(&conn, &t, ExecShell::Sh, SIZE, EXEC_OPEN_TIMEOUT)
        .await
        .expect_err("missing pod");
    let (code, _reason, hint) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::NotFound);
    assert!(hint.contains("k8x-no-such-pod"), "{hint}");
}
