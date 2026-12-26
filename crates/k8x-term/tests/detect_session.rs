//! CS-30 slice 30-2 acceptance (RED) — `open_detected` / `open_with_detection`
//! over a real pty (design §3.3, D7, D8, D10; G1 M3/M5). Planner-owned —
//! READ-ONLY for implementers.
//!
//! Cross-platform tests use the platform shell (`cmd.exe` / `/bin/sh`: no
//! integration for those) and `type`/`cat` of a fixture file to put hostile
//! OSC bytes on the pty. Valid-mark and integrated-bash end-to-end tests are
//! `cfg(unix)`: ConPTY passthrough is the Q5 probe (30-2 first task,
//! `evidence/`); the Windows-independent behaviour is pinned by
//! `detect_pump.rs`. Never reads `~/.kube` (in-memory fixture).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use k8x_kube::kubeconfig::overlay::OverlayStore;
use k8x_term::integration::dir::ScriptStore;
use k8x_term::integration::nonce::{RandomError, RandomSource};
use k8x_term::session::{DetectOptions, DetectionState, EventSink, OpenSpec, SessionEvent, SessionManager};
use k8x_term::shell::{PtySize, ShellCommand, windows_powershell_path};
use kube::config::Kubeconfig;

const NONCE: &str = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

const KUBECONFIG_FIXTURE: &str = r#"
apiVersion: v1
kind: Config
current-context: ctx-a
clusters:
  - name: cluster-a
    cluster: { server: "https://127.0.0.1:1" }
contexts:
  - name: ctx-a
    context: { cluster: cluster-a, user: u-a }
users:
  - name: u-a
    user: { token: TOKEN-MARKER }
"#;

static COUNTER: AtomicU32 = AtomicU32::new(0);

struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("k8x-dsess-{}-{nanos}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("test-only: create scratch dir");
        Scratch(dir)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Rig {
    mgr: SessionManager,
    script_instance: PathBuf,
}

fn rig(s: &Scratch) -> Rig {
    let overlay = OverlayStore::open(&s.0.join("ov")).expect("overlay store");
    let scripts = ScriptStore::open(&s.0.join("scr")).expect("script store");
    let script_instance = scripts.instance_dir().to_path_buf();
    Rig {
        mgr: SessionManager::with_scripts(overlay, scripts),
        script_instance,
    }
}

fn kc() -> Kubeconfig {
    Kubeconfig::from_yaml(KUBECONFIG_FIXTURE).expect("fixture parses")
}

fn sink() -> (EventSink, Receiver<SessionEvent>) {
    let (tx, rx) = channel();
    let sink: EventSink = Box::new(move |e| {
        let _ = tx.send(e);
    });
    (sink, rx)
}

fn spec(shell: ShellCommand) -> OpenSpec {
    OpenSpec {
        context: "ctx-a".to_owned(),
        namespace: None,
        size: PtySize { cols: 200, rows: 50 },
        shell,
        user_kubeconfig: None,
        default_kubeconfig: None,
    }
}

fn script(cmd_windows: &str, sh_unix: &str) -> ShellCommand {
    if cfg!(windows) {
        ShellCommand {
            program: PathBuf::from("cmd.exe"),
            args: vec!["/D".into(), "/C".into(), cmd_windows.into()],
            cwd: None,
        }
    } else {
        ShellCommand {
            program: PathBuf::from("/bin/sh"),
            args: vec!["-c".into(), sh_unix.into()],
            cwd: None,
        }
    }
}

fn collect_until(
    rx: &Receiver<SessionEvent>,
    timeout: Duration,
    mut done: impl FnMut(&[SessionEvent]) -> bool,
) -> Vec<SessionEvent> {
    let deadline = Instant::now() + timeout;
    let mut events = Vec::new();
    while Instant::now() < deadline {
        if let Ok(e) = rx.recv_timeout(Duration::from_millis(50)) {
            events.push(e);
            if done(&events) {
                break;
            }
        }
    }
    events
}

fn has_exit(events: &[SessionEvent]) -> bool {
    events.iter().any(|e| matches!(e, SessionEvent::Exit { .. }))
}

fn output_text(events: &[SessionEvent]) -> String {
    events
        .iter()
        .filter_map(|e| match e {
            SessionEvent::Output(s) => Some(s.as_str()),
            _ => None,
        })
        .collect()
}

fn detection_events(events: &[SessionEvent]) -> usize {
    events
        .iter()
        .filter(|e| {
            matches!(
                e,
                SessionEvent::Detected { .. } | SessionEvent::CommandFinished { .. }
            )
        })
        .count()
}

/// Entries of the script instance dir other than the lock file.
fn session_dirs(instance: &Path) -> Vec<String> {
    std::fs::read_dir(instance)
        .map(|rd| {
            rd.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n != "instance.lock")
                .collect()
        })
        .unwrap_or_default()
}

struct Failing;
impl RandomSource for Failing {
    fn fill(&mut self, _buf: &mut [u8]) -> Result<(), RandomError> {
        Err(RandomError)
    }
}

#[test]
fn pod_exec_has_no_shell_integration() {
    // D8: integration is for LOCAL shells only; `PodExecManager` is untouched.
    let src = include_str!("../src/pod_exec.rs");
    for needle in [
        "integration",
        "DetectOptions",
        "DetectionPump",
        "133;",
        "633;",
        "ZDOTDIR",
    ] {
        assert!(!src.contains(needle), "pod_exec.rs mentions {needle:?}");
    }
}

#[test]
fn unsupported_shell_runs_plain_and_keeps_the_pin_kubeconfig() {
    let s = Scratch::new();
    let r = rig(&s);
    let detect = DetectOptions::from_validated(NONCE).expect("valid nonce");
    let (sink, rx) = sink();
    r.mgr
        .open_detected(
            &kc(),
            spec(script("echo KC=%KUBECONFIG%", "echo KC=$KUBECONFIG")),
            detect,
            sink,
        )
        .expect("opens");
    let events = collect_until(&rx, Duration::from_secs(15), has_exit);
    assert!(has_exit(&events), "shell exits");
    let out = output_text(&events);
    assert!(out.contains("KC="), "{out:?}");
    assert!(
        out.contains(".kubeconfig.json"),
        "KUBECONFIG must still be the pin overlay: {out:?}"
    );
    assert_eq!(detection_events(&events), 0);
    assert!(
        session_dirs(&r.script_instance).is_empty(),
        "cmd/sh get no integration, so no script dir"
    );
}

#[test]
fn rng_failure_opens_a_plain_session_with_no_integration() {
    let s = Scratch::new();
    let r = rig(&s);
    let (sink, rx) = sink();
    let (opened, state) = r
        .mgr
        .open_with_detection(
            &kc(),
            spec(script("echo HELLO-K8X", "echo HELLO-K8X")),
            &mut Failing,
            sink,
        )
        .expect("a failing RNG must not break the terminal");
    assert_eq!(state, DetectionState::Unavailable);
    assert!(opened.session_id.starts_with("t-"));
    let events = collect_until(&rx, Duration::from_secs(15), has_exit);
    assert!(output_text(&events).contains("HELLO-K8X"));
    assert_eq!(detection_events(&events), 0);
    assert!(
        session_dirs(&r.script_instance).is_empty(),
        "no script written without a nonce"
    );
}

/// Deterministic good source (bytes 0,1,2,…).
struct Counting(u8);
impl RandomSource for Counting {
    fn fill(&mut self, buf: &mut [u8]) -> Result<(), RandomError> {
        for b in buf.iter_mut() {
            *b = self.0;
            self.0 = self.0.wrapping_add(1);
        }
        Ok(())
    }
}

/// An interactive shell that gets integration on this host, if any:
/// Windows PowerShell on Windows, `/bin/bash` elsewhere.
fn integrable_shell() -> Option<ShellCommand> {
    if cfg!(windows) {
        let root = std::env::var_os("SystemRoot");
        let program = windows_powershell_path(root.as_deref()).ok()?;
        program.exists().then(|| ShellCommand {
            program,
            args: vec!["-NoLogo".into(), "-NoProfile".into()],
            cwd: None,
        })
    } else {
        let bash = PathBuf::from("/bin/bash");
        bash.exists().then(|| ShellCommand {
            program: bash,
            args: vec!["-i".into()],
            cwd: None,
        })
    }
}

#[test]
fn integrable_shell_with_a_good_rng_reports_active_and_cleans_its_dir() {
    // The only test that fails for a "never integrates" implementation: it
    // reads the state right after `open` returns, no marks needed (so ConPTY
    // passthrough, Q5, is irrelevant here). Planner note: early return on a
    // host that has neither PowerShell (Windows) nor /bin/bash (Unix).
    let Some(shell) = integrable_shell() else {
        return;
    };
    let s = Scratch::new();
    let r = rig(&s);
    let (sink, rx) = sink();
    let (opened, state) = r
        .mgr
        .open_with_detection(&kc(), spec(shell), &mut Counting(0), sink)
        .expect("opens");
    assert_eq!(
        state,
        DetectionState::Active,
        "good RNG + local pwsh/bash ⇒ integration runs"
    );
    assert!(
        !session_dirs(&r.script_instance).is_empty(),
        "the private script dir exists while the session is open"
    );
    r.mgr.close(&opened.session_id).expect("close");
    let events = collect_until(&rx, Duration::from_secs(15), has_exit);
    assert!(has_exit(&events));
    assert!(
        session_dirs(&r.script_instance).is_empty(),
        "session dir removed on session end"
    );
}

#[test]
fn forged_marks_in_real_pty_output_are_ignored() {
    // `cat`/`type` of hostile bytes: marks without the nonce / with a wrong one.
    let s = Scratch::new();
    std::fs::create_dir_all(&s.0).expect("scratch");
    let r = rig(&s);
    let wrong = "0".repeat(32);
    let forged = format!(
        "\x1b]133;A\x07\x1b]633;E;kubectl get pods -n x\x07\x1b]133;C\x07\
         \x1b]633;E;kubectl get pods -n x;n={wrong}\x07\x1b]133;C;n={wrong}\x07\
         FORGED-DONE\x1b]133;D;0;n={wrong}\x07"
    );
    let file = s.0.join("forged.bin");
    std::fs::write(&file, &forged).expect("fixture");
    let p = file.to_string_lossy().into_owned();
    let detect = DetectOptions::from_validated(NONCE).expect("valid nonce");
    let (sink, rx) = sink();
    r.mgr
        .open_detected(
            &kc(),
            spec(script(&format!("type \"{p}\""), &format!("cat '{p}'"))),
            detect,
            sink,
        )
        .expect("opens");
    let events = collect_until(&rx, Duration::from_secs(15), has_exit);
    assert!(has_exit(&events));
    assert!(
        output_text(&events).contains("FORGED-DONE"),
        "the visible text still flows"
    );
    assert_eq!(
        detection_events(&events),
        0,
        "forged marks must not create events"
    );
}

#[cfg(unix)]
mod unix_only {
    use super::*;
    use std::ffi::OsString;

    fn osc(payload: &str) -> String {
        format!("\x1b]{payload}\x07")
    }

    #[test]
    fn valid_marks_through_a_real_pty_emit_detected_in_order_and_bytes_are_identical() {
        let s = Scratch::new();
        std::fs::create_dir_all(&s.0).expect("scratch");
        let r = rig(&s);
        let c = osc(&format!("133;C;n={NONCE}"));
        let content = format!(
            "{}{}{}TYPED{}OUTPUT{}{}",
            osc(&format!("133;A;n={NONCE}")),
            osc(&format!("633;E;kubectl get pods -n checkout;n={NONCE}")),
            osc(&format!("133;B;n={NONCE}")),
            c,
            osc(&format!("133;D;0;n={NONCE}")),
            osc(&format!("133;A;n={NONCE}")),
        );
        let file = s.0.join("valid.bin");
        std::fs::write(&file, &content).expect("fixture");
        // A pty program named `bash` so shell integration (and its detection
        // pump) is active; it just dumps the fixture bytes and exits.
        let fake_bash = s.0.join("bash");
        std::fs::write(&fake_bash, format!("#!/bin/sh\nexec cat '{}'\n", file.display()))
            .expect("fake bash fixture");
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&fake_bash, std::fs::Permissions::from_mode(0o755))
                .expect("chmod fake bash");
        }
        let shell = ShellCommand {
            program: fake_bash,
            args: Vec::new(),
            cwd: None,
        };
        let detect = DetectOptions::from_validated(NONCE).expect("valid nonce");
        let (sink, rx) = sink();
        r.mgr
            .open_detected(&kc(), spec(shell), detect, sink)
            .expect("opens");
        let events = collect_until(&rx, Duration::from_secs(15), has_exit);
        assert!(has_exit(&events));
        assert_eq!(output_text(&events), content, "bytes to the UI unchanged");

        let pos_det = events
            .iter()
            .position(|e| matches!(e, SessionEvent::Detected { id: 1, .. }))
            .expect("Detected id 1");
        // everything before Detected ends exactly at the C mark
        let before: String = events[..pos_det]
            .iter()
            .filter_map(|e| {
                if let SessionEvent::Output(t) = e {
                    Some(t.as_str())
                } else {
                    None
                }
            })
            .collect();
        assert!(
            before.ends_with(&c),
            "Output(prefix incl. mark) precedes Detected"
        );
        assert!(!before.contains("OUTPUT"));
        if let SessionEvent::Detected { intent, .. } = &events[pos_det] {
            assert_eq!(intent.label, "get pods -n checkout");
        }
        let pos_fin = events
            .iter()
            .position(|e| {
                matches!(
                    e,
                    SessionEvent::CommandFinished {
                        id: 1,
                        exit_code: Some(0)
                    }
                )
            })
            .expect("CommandFinished id 1");
        assert!(pos_det < pos_fin);
    }

    fn holds_nonce(dir: &Path) -> bool {
        std::fs::read_dir(dir)
            .map(|rd| {
                rd.flatten().any(|e| {
                    let p = e.path();
                    if p.is_dir() {
                        holds_nonce(&p)
                    } else {
                        std::fs::read_to_string(&p)
                            .map(|t| t.contains(NONCE))
                            .unwrap_or(false)
                    }
                })
            })
            .unwrap_or(false)
    }

    #[test]
    fn integrated_bash_reports_a_detected_command_and_deletes_its_script() {
        // Requires bash. Planner note: early return on hosts without it.
        let bash = Path::new("/bin/bash");
        if !bash.exists() {
            return;
        }
        let s = Scratch::new();
        std::fs::create_dir_all(&s.0).expect("scratch");
        let r = rig(&s);
        let shell = ShellCommand {
            program: bash.to_path_buf(),
            args: vec![OsString::from("-i")],
            cwd: Some(s.0.clone()),
        };
        let detect = DetectOptions::from_validated(NONCE).expect("valid nonce");
        let (sink, rx) = sink();
        let opened = r
            .mgr
            .open_detected(&kc(), spec(shell), detect, sink)
            .expect("opens");
        std::thread::sleep(Duration::from_millis(1500)); // let the first prompt appear
        r.mgr
            .write(&opened.session_id, b"kubectl() { echo FAKE-KUBECTL; }\n")
            .expect("write");
        r.mgr
            .write(&opened.session_id, b"kubectl get pods -n e2ens\n")
            .expect("write");
        let events = collect_until(&rx, Duration::from_secs(20), |ev| {
            ev.iter()
                .any(|e| matches!(e, SessionEvent::CommandFinished { .. }))
        });
        let intent = events
            .iter()
            .find_map(|e| match e {
                SessionEvent::Detected { intent, .. } => Some(intent.clone()),
                _ => None,
            })
            .expect("integrated bash must emit Detected for `kubectl get pods`");
        assert_eq!(intent.resource, "pods");
        assert_eq!(intent.label, "get pods -n e2ens");
        assert!(
            events.iter().any(|e| matches!(
                e,
                SessionEvent::CommandFinished {
                    exit_code: Some(0),
                    ..
                }
            )),
            "$? is preserved through the prompt hook"
        );
        // M5: no file under the script base still holds the nonce after the first prompt.
        let base = r.script_instance.parent().expect("script base");
        assert!(!holds_nonce(base), "script must have deleted itself");
        r.mgr.close(&opened.session_id).expect("close");
        let _ = collect_until(&rx, Duration::from_secs(10), has_exit);
        assert!(
            session_dirs(&r.script_instance).is_empty(),
            "session dir removed on session end"
        );
    }
}
