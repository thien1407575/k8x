//! CS-18b acceptance tests — exec-plugin aware connect
//! (openspec/changes/cs-18b-auth-wait/design.md §Rust — frozen).
//!
//! No real kubeconfig, no `~/.kube`, no network: every kubeconfig is an
//! in-memory YAML fixture (`Kubeconfig::from_yaml`) whose exec plugin is a
//! tiny script written by the test into `CARGO_TARGET_TMPDIR`:
//! - Windows: `<name>.cmd` (`@echo off` + `echo`/`ping`/`exit /b`) — Rust std
//!   runs `.cmd` through `cmd.exe`; args are alphanumeric (batch-arg safe);
//! - Unix: `<name>.sh` (`#!/bin/sh`) made executable with `chmod 755`.
//!
//! `kube::Client::try_from` never contacts the server, so the cluster URL
//! (`https://127.0.0.1:1`) is never dialled. Each test builds its own runtime
//! and ends with `shutdown_background()` so an abandoned plugin process does
//! not keep the test alive (tokio's runtime drop waits for blocking tasks).

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8x_core::K8xError;
use k8x_kube::auth::{
    self, BuildLimiter, ConnectOptions, ConnectPhase, DEFAULT_CONNECT_TIMEOUT, MAX_PENDING_CLIENT_BUILDS,
    MAX_PLUGIN_NAME_LEN,
};
use kube::config::Kubeconfig;

const ARGV_MARKER: &str = "K8X-ARGV-MARKER-CS18B";
const ENV_MARKER: &str = "K8X-ENV-MARKER-CS18B";
const STDOUT_MARKER: &str = "K8X-STDOUT-MARKER-CS18B";
const STDERR_MARKER: &str = "K8X-STDERR-MARKER-CS18B";
const TOKEN_MARKER: &str = "K8X-FAKE-TOKEN-CS18B";

const CREDENTIAL_JSON: &str = r#"{"apiVersion":"client.authentication.k8s.io/v1","kind":"ExecCredential","status":{"token":"K8X-FAKE-TOKEN-CS18B"}}"#;

/// Fake plugin behaviours.
enum Plugin {
    /// Print a valid ExecCredential and exit 0.
    Ok,
    /// Sleep ~2 s (longer than the test timeout), print nothing.
    Hang,
    /// Print markers on stdout/stderr, exit 7.
    Fail,
}

/// Write a fake plugin script; returns its absolute path. Unique per test.
fn write_plugin(test: &str, kind: &Plugin) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("cs18b-plugins");
    std::fs::create_dir_all(&dir).expect("test-only: create plugin dir");
    let pid = std::process::id();
    #[cfg(windows)]
    let (path, body) = {
        let body = match kind {
            Plugin::Ok => format!("@echo off\r\necho {CREDENTIAL_JSON}\r\n"),
            Plugin::Hang => "@echo off\r\nping -n 3 127.0.0.1 >nul\r\n".to_owned(),
            Plugin::Fail => {
                format!("@echo off\r\necho {STDOUT_MARKER}\r\necho {STDERR_MARKER} 1>&2\r\nexit /b 7\r\n")
            }
        };
        (dir.join(format!("k8x-cs18b-{test}-{pid}.cmd")), body)
    };
    #[cfg(not(windows))]
    let (path, body) = {
        let body = match kind {
            Plugin::Ok => format!("#!/bin/sh\necho '{CREDENTIAL_JSON}'\n"),
            Plugin::Hang => "#!/bin/sh\nsleep 2\n".to_owned(),
            Plugin::Fail => format!("#!/bin/sh\necho {STDOUT_MARKER}\necho {STDERR_MARKER} >&2\nexit 7\n"),
        };
        (dir.join(format!("k8x-cs18b-{test}-{pid}.sh")), body)
    };
    std::fs::write(&path, body).expect("test-only: write plugin");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("test-only: chmod");
    }
    path
}

fn basename(path: &std::path::Path) -> String {
    path.file_name()
        .and_then(|n| n.to_str())
        .expect("test-only: utf-8 name")
        .to_owned()
}

/// Kubeconfig with contexts: `exec-ctx` (exec plugin `command`), `token-ctx`
/// (static bearer token), `gcp-ctx` (gcp auth-provider `cmd-path`).
/// Single-quoted YAML scalars so Windows backslashes need no escaping.
fn kubeconfig(command: &str) -> Kubeconfig {
    let yaml = format!(
        r"
apiVersion: v1
kind: Config
current-context: exec-ctx
clusters:
  - name: fake
    cluster:
      server: https://127.0.0.1:1
      insecure-skip-tls-verify: true
contexts:
  - name: exec-ctx
    context: {{ cluster: fake, user: exec-user, namespace: team-a }}
  - name: token-ctx
    context: {{ cluster: fake, user: token-user }}
  - name: gcp-ctx
    context: {{ cluster: fake, user: gcp-user }}
users:
  - name: exec-user
    user:
      exec:
        apiVersion: client.authentication.k8s.io/v1
        command: '{command}'
        args: ['{ARGV_MARKER}']
        env:
          - name: K8X_ENV_MARKER
            value: '{ENV_MARKER}'
        interactiveMode: Never
  - name: token-user
    user:
      token: static-token-not-a-plugin
  - name: gcp-user
    user:
      auth-provider:
        name: gcp
        config:
          cmd-path: '/opt/google-cloud-sdk/bin/gcloud'
          cmd-args: 'config config-helper --format=json'
"
    );
    Kubeconfig::from_yaml(&yaml).expect("test-only: fixture kubeconfig is valid")
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("test-only: runtime")
}

fn opts(timeout: Duration, cap: usize) -> ConnectOptions {
    ConnectOptions {
        timeout,
        limiter: BuildLimiter::new(cap),
    }
}

fn auth_message(result: Result<k8x_kube::client::ClusterConnection, K8xError>) -> String {
    match result {
        Err(K8xError::Auth(msg)) => msg,
        Err(other) => panic!("expected K8xError::Auth, got {other:?}"),
        Ok(conn) => panic!("expected an auth error, got a connection {conn:?}"),
    }
}

fn assert_no_leak(msg: &str) {
    for marker in [
        ARGV_MARKER,
        ENV_MARKER,
        STDOUT_MARKER,
        STDERR_MARKER,
        TOKEN_MARKER,
    ] {
        assert!(!msg.contains(marker), "`{marker}` leaked into: {msg}");
    }
    assert!(
        !msg.contains("KUBERNETES_EXEC_INFO"),
        "plugin env leaked into: {msg}"
    );
}

// --- frozen constants -------------------------------------------------------

#[test]
fn frozen_constants() {
    assert_eq!(DEFAULT_CONNECT_TIMEOUT, Duration::from_secs(120));
    assert_eq!(MAX_PENDING_CLIENT_BUILDS, 4);
    assert_eq!(MAX_PLUGIN_NAME_LEN, 64);
    let d = ConnectOptions::default();
    assert_eq!(d.timeout, DEFAULT_CONNECT_TIMEOUT);
    assert_eq!(d.limiter.cap(), MAX_PENDING_CLIENT_BUILDS);
    assert_eq!(d.limiter.in_flight(), 0);
}

#[test]
fn connect_phase_wire_value() {
    assert_eq!(
        serde_json::to_value(ConnectPhase::AwaitingCredentials).expect("ser"),
        serde_json::json!("awaitingCredentials")
    );
}

// --- credential_plugin (pure) ----------------------------------------------

#[test]
fn credential_plugin_detects_exec_and_gcp_cmd_path_basename_only() {
    let kc = kubeconfig("/usr/local/bin/kubelogin");
    assert_eq!(
        auth::credential_plugin(&kc, "exec-ctx").as_deref(),
        Some("kubelogin")
    );
    assert_eq!(auth::credential_plugin(&kc, "gcp-ctx").as_deref(), Some("gcloud"));
    assert_eq!(auth::credential_plugin(&kc, "token-ctx"), None);
    assert_eq!(auth::credential_plugin(&kc, "no-such-ctx"), None);

    let win = kubeconfig(r"C:\Program Files\Amazon\AWSCLIV2\aws.exe");
    assert_eq!(
        auth::credential_plugin(&win, "exec-ctx").as_deref(),
        Some("aws.exe")
    );
}

#[test]
fn credential_plugin_name_is_sanitized_and_capped() {
    // Space, bidi override and non-ASCII are dropped (YAML forbids raw C0
    // controls, so the fixture cannot carry ESC; the filter is the same).
    let kc = kubeconfig("/bin/ev il\u{202e}na\u{e9}me");
    assert_eq!(
        auth::credential_plugin(&kc, "exec-ctx").as_deref(),
        Some("evilname")
    );

    let long = "p".repeat(200);
    let kc = kubeconfig(&format!("/opt/{long}"));
    let name = auth::credential_plugin(&kc, "exec-ctx").expect("exec user has a plugin");
    assert_eq!(name.chars().count(), MAX_PLUGIN_NAME_LEN);
}

// --- connect_kubeconfig (fake plugin) ---------------------------------------

#[test]
fn exec_plugin_connect_reports_awaiting_credentials_then_succeeds() {
    let plugin = write_plugin("ok", &Plugin::Ok);
    let kc = kubeconfig(&plugin.to_string_lossy());
    let phases = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&phases);
    let rt = rt();
    let result = rt.block_on(auth::connect_kubeconfig(
        kc,
        Some("exec-ctx"),
        &opts(Duration::from_secs(20), 2),
        move |p| seen.lock().expect("test-only").push(p),
    ));
    rt.shutdown_background();

    let conn = result.expect("fake plugin prints a valid ExecCredential");
    assert_eq!(conn.cluster_id().as_str(), "exec-ctx");
    assert_eq!(conn.default_namespace(), "team-a");
    assert!(
        !format!("{conn:?}").contains(TOKEN_MARKER),
        "token must not appear in Debug"
    );
    assert_eq!(
        *phases.lock().expect("test-only"),
        vec![ConnectPhase::AwaitingCredentials]
    );
}

#[test]
fn token_context_connects_without_awaiting_credentials() {
    let kc = kubeconfig("/usr/local/bin/kubelogin");
    let phases = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&phases);
    let opts = opts(Duration::from_secs(20), 2);
    let rt = rt();
    let result = rt.block_on(auth::connect_kubeconfig(kc, Some("token-ctx"), &opts, move |p| {
        seen.lock().expect("test-only").push(p);
    }));
    rt.shutdown_background();

    let conn = result.expect("static token context builds a client");
    assert_eq!(conn.cluster_id().as_str(), "token-ctx");
    assert_eq!(conn.default_namespace(), "default");
    assert!(
        phases.lock().expect("test-only").is_empty(),
        "no plugin → no auth-wait phase"
    );
    assert_eq!(
        opts.limiter.in_flight(),
        0,
        "permit released after a finished build"
    );
}

#[test]
fn current_context_is_used_when_context_is_none() {
    let plugin = write_plugin("current", &Plugin::Ok);
    let kc = kubeconfig(&plugin.to_string_lossy());
    let rt = rt();
    let result = rt.block_on(auth::connect_kubeconfig(
        kc,
        None,
        &opts(Duration::from_secs(20), 2),
        |_| {},
    ));
    rt.shutdown_background();
    let conn = result.expect("current-context is exec-ctx");
    assert_eq!(conn.cluster_id().as_str(), "exec-ctx");
}

#[test]
fn unknown_context_lists_available_names_without_spawning() {
    let kc = kubeconfig("/usr/local/bin/kubelogin");
    let opts = opts(Duration::from_secs(20), 2);
    let rt = rt();
    let result = rt.block_on(auth::connect_kubeconfig(kc, Some("nope"), &opts, |_| {}));
    rt.shutdown_background();
    let msg = auth_message(result);
    assert!(msg.contains("`nope` not found"), "actionable: {msg}");
    assert!(
        msg.contains("exec-ctx") && msg.contains("token-ctx"),
        "lists available: {msg}"
    );
    assert_eq!(opts.limiter.in_flight(), 0);
}

#[test]
fn hanging_plugin_times_out_with_actionable_auth_error() {
    let plugin = write_plugin("hang", &Plugin::Hang);
    let kc = kubeconfig(&plugin.to_string_lossy());
    let phases = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&phases);
    let rt = rt();
    let started = Instant::now();
    let result = rt.block_on(auth::connect_kubeconfig(
        kc,
        Some("exec-ctx"),
        &opts(Duration::from_millis(400), 2),
        move |p| seen.lock().expect("test-only").push(p),
    ));
    let elapsed = started.elapsed();
    rt.shutdown_background();

    let msg = auth_message(result);
    assert!(
        elapsed < Duration::from_millis(1500),
        "timeout must not wait for the plugin: {elapsed:?}"
    );
    assert!(msg.contains("timed out after"), "names the timeout: {msg}");
    assert!(msg.contains(&basename(&plugin)), "names the plugin: {msg}");
    assert_no_leak(&msg);
    assert_eq!(
        *phases.lock().expect("test-only"),
        vec![ConnectPhase::AwaitingCredentials]
    );
}

#[test]
fn dropping_the_future_abandons_the_wait_and_the_limiter_tracks_the_running_plugin() {
    let plugin = write_plugin("cancel", &Plugin::Hang);
    let kc = kubeconfig(&plugin.to_string_lossy());
    let opts = opts(Duration::from_secs(30), 1);
    let rt = rt();
    let (abandoned, in_flight_after_cancel, second, second_elapsed) = rt.block_on(async {
        // Cancel = drop the future (k8x-app selects on a oneshot).
        let abandoned = tokio::time::timeout(
            Duration::from_millis(300),
            auth::connect_kubeconfig(kc.clone(), Some("exec-ctx"), &opts, |_| {}),
        )
        .await
        .is_err();
        let in_flight = opts.limiter.in_flight();
        let t0 = Instant::now();
        let second = auth::connect_kubeconfig(kc.clone(), Some("token-ctx"), &opts, |_| {}).await;
        (abandoned, in_flight, second, t0.elapsed())
    });
    assert!(abandoned, "the wait must still be pending after 300 ms");
    assert_eq!(
        in_flight_after_cancel, 1,
        "the abandoned plugin still holds its permit"
    );
    let msg = auth_message(second);
    assert!(msg.contains("pending"), "limiter full is explained: {msg}");
    assert!(
        second_elapsed < Duration::from_millis(200),
        "rejected without spawning: {second_elapsed:?}"
    );

    // The permit is released when the plugin exits on its own (~2 s, ×2 with
    // the rustls identity probe), not when the waiter gave up.
    let deadline = Instant::now() + Duration::from_secs(15);
    while opts.limiter.in_flight() != 0 && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(
        opts.limiter.in_flight(),
        0,
        "permit released after the plugin exited"
    );
    let third = rt.block_on(auth::connect_kubeconfig(kc, Some("token-ctx"), &opts, |_| {}));
    rt.shutdown_background();
    assert!(third.is_ok(), "slot is free again: {third:?}");
}

#[test]
fn failing_plugin_error_names_plugin_and_exit_code_but_never_argv_env_or_output() {
    let plugin = write_plugin("fail", &Plugin::Fail);
    let kc = kubeconfig(&plugin.to_string_lossy());
    let rt = rt();
    let result = rt.block_on(auth::connect_kubeconfig(
        kc,
        Some("exec-ctx"),
        &opts(Duration::from_secs(20), 2),
        |_| {},
    ));
    rt.shutdown_background();
    let msg = auth_message(result);
    assert!(msg.contains(&basename(&plugin)), "names the plugin: {msg}");
    assert!(msg.contains("exit code 7"), "names the exit code: {msg}");
    assert_no_leak(&msg);
}

#[test]
fn missing_plugin_binary_is_actionable() {
    let kc = kubeconfig("k8x-no-such-plugin-cs18b");
    let rt = rt();
    let result = rt.block_on(auth::connect_kubeconfig(
        kc,
        Some("exec-ctx"),
        &opts(Duration::from_secs(20), 2),
        |_| {},
    ));
    rt.shutdown_background();
    let msg = auth_message(result);
    assert!(
        msg.contains("k8x-no-such-plugin-cs18b"),
        "names the plugin: {msg}"
    );
    assert!(msg.contains("PATH"), "hints at PATH/installation: {msg}");
    assert_no_leak(&msg);
}
