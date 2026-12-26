//! CS-10a acceptance tests — `SessionManager` over a real pty (Zone B).
//!
//! Binding: `docs/vi/design/terminal-context-pin.md` MUST 5/6/8 +
//! `openspec/changes/cs-10a-local-shell/design.md` §3.2. Runs real shells
//! (`cmd.exe` on Windows, `/bin/sh` elsewhere) in a pty; never reads
//! `~/.kube` (in-memory fixture; the e2e test copies the kind kubeconfig set
//! by `just it` into a scratch dir and only ever touches the copy).
//!
//! `e2e_*` is gated by `K8X_E2E=1` (`just it "-E 'test(e2e_kind_pin)'"`).

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use k8x_kube::kubeconfig::overlay::OverlayStore;
use k8x_term::session::{EventSink, OpenSpec, SessionEvent, SessionManager};
use k8x_term::shell::{PtySize, ShellCommand};
use kube::config::Kubeconfig;

pub const KUBECONFIG_FIXTURE: &str = r#"
apiVersion: v1
kind: Config
current-context: ctx-b
clusters:
  - name: cluster-a
    cluster: { server: "https://127.0.0.1:1" }
contexts:
  - name: ctx-a
    context: { cluster: cluster-a, user: u-a, namespace: team-a }
  - name: ctx-b
    context: { cluster: cluster-a, user: u-a }
users:
  - name: u-a
    user: { token: TOKEN-MARKER }
"#;

pub fn kc() -> Kubeconfig {
    Kubeconfig::from_yaml(KUBECONFIG_FIXTURE).expect("fixture parses")
}

static COUNTER: AtomicU32 = AtomicU32::new(0);

/// Unique scratch dir under the OS temp dir, removed on drop.
pub struct Scratch(pub PathBuf);
impl Scratch {
    pub fn new(tag: &str) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("k8x-term-{tag}-{}-{nanos}-{n}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        Scratch(dir)
    }
    pub fn path(&self) -> &Path {
        &self.0
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Manager over a fresh store; returns the instance dir too.
pub fn manager(s: &Scratch) -> (SessionManager, PathBuf) {
    let store = OverlayStore::open(&s.path().join("base")).expect("overlay store opens");
    let inst = store.instance_dir().to_path_buf();
    (SessionManager::new(store), inst)
}

/// Sink that forwards every event to a channel.
pub fn sink() -> (EventSink, Receiver<SessionEvent>) {
    let (tx, rx) = channel();
    let sink: EventSink = Box::new(move |e| {
        let _ = tx.send(e);
    });
    (sink, rx)
}

pub fn spec(context: &str, shell: ShellCommand, user_kubeconfig: Option<OsString>) -> OpenSpec {
    OpenSpec {
        context: context.to_owned(),
        namespace: None,
        size: PtySize { cols: 1000, rows: 50 },
        shell,
        user_kubeconfig,
        default_kubeconfig: None,
    }
}

/// Non-interactive command run through the platform shell.
pub fn script(cmd_windows: &str, sh_unix: &str) -> ShellCommand {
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

/// Interactive shell that stays alive until closed.
pub fn interactive() -> ShellCommand {
    if cfg!(windows) {
        ShellCommand {
            program: PathBuf::from("cmd.exe"),
            args: vec!["/D".into(), "/Q".into()],
            cwd: None,
        }
    } else {
        ShellCommand {
            program: PathBuf::from("/bin/sh"),
            args: vec!["-i".into()],
            cwd: None,
        }
    }
}

/// Shell that sleeps ~`secs` seconds then exits 0.
pub fn sleeper(secs: u32) -> ShellCommand {
    script(
        &format!("ping -n {} 127.0.0.1 >NUL", secs + 1),
        &format!("sleep {secs}"),
    )
}

/// Drop ANSI CSI/OSC sequences (ConPTY/xterm noise) for substring checks.
pub fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c != '\u{1b}' {
            out.push(c);
            continue;
        }
        match it.peek() {
            Some('[') => {
                it.next();
                for d in it.by_ref() {
                    if ('@'..='~').contains(&d) {
                        break;
                    }
                }
            }
            Some(']') => {
                it.next();
                while let Some(d) = it.next() {
                    if d == '\u{7}' {
                        break;
                    }
                    if d == '\u{1b}' {
                        it.next();
                        break;
                    }
                }
            }
            _ => {
                it.next();
            }
        }
    }
    out
}

/// Receive events until `done` returns true or `timeout`; returns all events seen.
pub fn recv_until(
    rx: &Receiver<SessionEvent>,
    timeout: Duration,
    mut done: impl FnMut(&[SessionEvent]) -> bool,
) -> (Vec<SessionEvent>, bool) {
    let deadline = Instant::now() + timeout;
    let mut seen = Vec::new();
    loop {
        if done(&seen) {
            return (seen, true);
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return (seen, false);
        }
        match rx.recv_timeout(left.min(Duration::from_millis(100))) {
            Ok(e) => seen.push(e),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return (seen, done(&[])),
        }
    }
}

pub fn output_text(events: &[SessionEvent]) -> String {
    let joined: String = events
        .iter()
        .filter_map(|e| match e {
            SessionEvent::Output(s) => Some(s.as_str()),
            _ => None,
        })
        .collect();
    strip_ansi(&joined)
}

pub fn has_exit(events: &[SessionEvent]) -> bool {
    events.iter().any(|e| matches!(e, SessionEvent::Exit { .. }))
}

pub fn overlay_files(inst: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(inst)
        .map(|rd| {
            rd.filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|p| p.to_string_lossy().ends_with(".kubeconfig.json"))
                .collect()
        })
        .unwrap_or_default()
}

use k8x_core::K8xError;
use k8x_kube::kubeconfig::overlay::{KUBECONFIG_SEPARATOR, OVERLAY_FILE_SUFFIX, kubeconfig_env_value};
use k8x_term::pin::{PinLossReason, PinStatus};
use k8x_term::session::{
    CLOSE_EXIT_TIMEOUT, PIN_POLL_INTERVAL, TERMINAL_CREDIT_WINDOW_BYTES, TERMINAL_MAX_WRITE_BYTES,
    TERMINAL_READ_CHUNK, TERMINAL_SESSION_ID_PREFIX,
};
use k8x_term::shell::{MAX_COLS, MAX_ROWS, build_command};

const LONG: Duration = Duration::from_secs(30);

fn pin_lost(events: &[SessionEvent], want: &PinLossReason) -> bool {
    events
        .iter()
        .any(|e| matches!(e, SessionEvent::Pin(PinStatus::Lost { reason }) if reason == want))
}

// ---------------------------------------------------------------------------
// MUST 6 — KUBECONFIG only on the pty command
// ---------------------------------------------------------------------------

#[test]
fn build_command_sets_env_only_on_builder() {
    let before = std::env::var_os("KUBECONFIG");
    let before_term = std::env::var_os("TERM");
    let cmd = script("echo x", "echo x");
    let b = build_command(&cmd, std::ffi::OsStr::new("/o/t-1.kubeconfig.json"));
    assert_eq!(
        b.get_env("KUBECONFIG"),
        Some(std::ffi::OsStr::new("/o/t-1.kubeconfig.json"))
    );
    assert_eq!(b.get_env("TERM"), Some(std::ffi::OsStr::new("xterm-256color")));
    assert_eq!(b.get_env("COLORTERM"), Some(std::ffi::OsStr::new("truecolor")));
    assert_eq!(
        b.get_argv().first().map(OsString::as_os_str),
        Some(cmd.program.as_os_str())
    );
    assert_eq!(std::env::var_os("KUBECONFIG"), before, "process env untouched");
    assert_eq!(std::env::var_os("TERM"), before_term, "process env untouched");
}

#[test]
fn pty_sees_kubeconfig_with_overlay_first_and_app_env_unchanged() {
    let s = Scratch::new("env");
    let (mgr, inst) = manager(&s);
    let before = std::env::var_os("KUBECONFIG");
    let sep = KUBECONFIG_SEPARATOR;
    let user = format!(
        "{}{sep}{}",
        s.path().join("user-a").display(),
        s.path().join("user-b").display()
    );
    let (sink, rx) = sink();
    let shell = script("echo KC=[%KUBECONFIG%]", "printf 'KC=[%s]\\n' \"$KUBECONFIG\"");
    let opened = mgr
        .open(&kc(), spec("ctx-a", shell, Some(OsString::from(&user))), sink)
        .expect("session opens");
    assert!(
        opened.session_id.starts_with(TERMINAL_SESSION_ID_PREFIX),
        "{}",
        opened.session_id
    );
    assert_eq!(opened.pin, PinStatus::Applied);
    let overlay = inst.join(format!("{}{OVERLAY_FILE_SUFFIX}", opened.session_id));
    let expected = kubeconfig_env_value(&overlay, Some(std::ffi::OsStr::new(&user)), None, sep)
        .expect("value")
        .into_string()
        .expect("utf8");
    let (events, exited) = recv_until(&rx, LONG, has_exit);
    assert!(exited, "shell exits");
    let text = output_text(&events);
    assert!(text.contains(&format!("KC=[{expected}]")), "pty env: {text:?}");
    assert_eq!(
        std::env::var_os("KUBECONFIG"),
        before,
        "app env unchanged (no set_var)"
    );
}

// ---------------------------------------------------------------------------
// MUST 5 — overlay removed only after the shell exited
// ---------------------------------------------------------------------------

#[test]
fn overlay_removed_only_after_shell_exit() {
    let s = Scratch::new("exit");
    let (mgr, inst) = manager(&s);
    let (sink, rx) = sink();
    let opened = mgr
        .open(&kc(), spec("ctx-a", sleeper(2), None), sink)
        .expect("opens");
    let overlay = inst.join(format!("{}{OVERLAY_FILE_SUFFIX}", opened.session_id));
    std::thread::sleep(Duration::from_millis(300));
    assert!(overlay.exists(), "overlay present while the shell runs");
    assert_eq!(
        mgr.overlay_path(&opened.session_id).as_deref(),
        Some(overlay.as_path())
    );
    let (events, exited) = recv_until(&rx, LONG, has_exit);
    assert!(exited);
    assert!(!overlay.exists(), "overlay removed once Exit is delivered");
    assert!(
        !pin_lost(&events, &PinLossReason::OverlayRemoved),
        "normal exit must not report a pin loss: {events:?}"
    );
    assert!(overlay_files(&inst).is_empty());
}

#[test]
fn close_kills_shell_then_removes_overlay() {
    let s = Scratch::new("close");
    let (mgr, inst) = manager(&s);
    let (sink, rx) = sink();
    let opened = mgr
        .open(&kc(), spec("ctx-a", interactive(), None), sink)
        .expect("opens");
    let id = opened.session_id.clone();
    assert_eq!(mgr.len(), 1);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(overlay_files(&inst).len(), 1);
    let started = Instant::now();
    mgr.close(&id).expect("close");
    assert!(started.elapsed() < CLOSE_EXIT_TIMEOUT + Duration::from_secs(2));
    assert!(overlay_files(&inst).is_empty(), "overlay gone when close returns");
    let (_, exited) = recv_until(&rx, LONG, has_exit);
    assert!(exited, "Exit delivered after close");
    assert!(mgr.is_empty());
    assert!(mgr.close(&id).is_ok(), "close is idempotent");
    assert!(mgr.write(&id, b"x").is_err(), "closed session refuses input");
}

/// Security-review M1 (Unix): a background job that keeps the pty slave open
/// must not wedge the exit path — `Exit` still arrives (bounded reader wait),
/// the overlay is removed, the cap slot is released, and nothing is emitted
/// after `Exit`. Spec-owner ruling addition; compile-gated off Windows.
#[cfg(unix)]
#[test]
fn background_job_holding_pty_does_not_block_exit() {
    let s = Scratch::new("bgjob");
    let (mgr, inst) = manager(&s);
    let (sink, rx) = sink();
    let opened = mgr
        .open(&kc(), spec("ctx-a", script("", "sleep 20 & exit 0"), None), sink)
        .expect("opens");
    let started = Instant::now();
    let (events, exited) = recv_until(&rx, Duration::from_secs(8), has_exit);
    assert!(exited, "Exit must arrive despite a detached job: {events:?}");
    assert!(started.elapsed() < Duration::from_secs(8));
    assert!(
        overlay_files(&inst).is_empty(),
        "overlay removed once Exit is delivered"
    );
    assert!(mgr.is_empty(), "cap slot released");
    assert!(mgr.close(&opened.session_id).is_ok(), "close is idempotent");
    std::thread::sleep(Duration::from_millis(500));
    assert!(
        rx.try_recv().is_err(),
        "no event may follow Exit (detached reader must stay silent)"
    );
}

// ---------------------------------------------------------------------------
// I/O, resize, validation, credit
// ---------------------------------------------------------------------------

#[test]
fn write_reaches_shell_and_output_comes_back() {
    let s = Scratch::new("io");
    let (mgr, _inst) = manager(&s);
    let (sink, rx) = sink();
    let opened = mgr
        .open(&kc(), spec("ctx-a", interactive(), None), sink)
        .expect("opens");
    let input: &[u8] = if cfg!(windows) {
        b"set /a 1234*1000+567\r\n"
    } else {
        b"echo $((1234*1000+567))\n"
    };
    mgr.write(&opened.session_id, input).expect("write");
    let (_, found) = recv_until(&rx, LONG, |ev| output_text(ev).contains("1234567"));
    assert!(found, "shell output streamed back");
    mgr.close(&opened.session_id).expect("close");
}

#[test]
fn size_and_input_are_validated() {
    assert!(PtySize::new(80, 24).is_ok());
    assert!(PtySize::new(MAX_COLS, MAX_ROWS).is_ok());
    for (c, r) in [(0, 24), (1, 24), (MAX_COLS + 1, 24), (80, 0), (80, MAX_ROWS + 1)] {
        assert!(
            matches!(PtySize::new(c, r), Err(K8xError::IpcValidation(_))),
            "{c}x{r}"
        );
    }
    let s = Scratch::new("validate");
    let (mgr, _inst) = manager(&s);
    let (sink, _rx) = sink();
    let opened = mgr
        .open(&kc(), spec("ctx-a", interactive(), None), sink)
        .expect("opens");
    let id = opened.session_id.clone();
    let size = PtySize::new(120, 40).expect("size");
    assert!(mgr.resize(&id, size).is_ok());
    let too_big = vec![b'a'; TERMINAL_MAX_WRITE_BYTES + 1];
    assert!(matches!(
        mgr.write(&id, &too_big),
        Err(K8xError::IpcValidation(_))
    ));
    assert!(mgr.write("t-999", b"x").is_err());
    assert!(mgr.resize("t-999", size).is_err());
    assert!(mgr.ack("t-999", 1).is_err());
    assert!(mgr.close("nope").is_err());
    mgr.close(&id).expect("close");
}

#[test]
fn open_rejects_bad_context_or_namespace_without_spawning() {
    let s = Scratch::new("reject");
    let (mgr, inst) = manager(&s);
    for (ctx, ns) in [("nope", None), ("ctx-a\n", None), ("ctx-a", Some("Bad_NS"))] {
        let (sink, _rx) = sink();
        let mut sp = spec(ctx, interactive(), None);
        sp.namespace = ns.map(str::to_owned);
        assert!(
            matches!(mgr.open(&kc(), sp, sink), Err(K8xError::IpcValidation(_))),
            "{ctx:?} {ns:?}"
        );
    }
    assert!(mgr.is_empty());
    assert!(
        overlay_files(&inst).is_empty(),
        "no overlay written for rejected opens"
    );
}

#[test]
fn ids_are_unique_and_pin_status_tracks_session() {
    let s = Scratch::new("ids");
    let (mgr, _inst) = manager(&s);
    let (s1, _r1) = sink();
    let (s2, _r2) = sink();
    let a = mgr
        .open(&kc(), spec("ctx-a", interactive(), None), s1)
        .expect("a");
    let b = mgr
        .open(&kc(), spec("ctx-b", interactive(), None), s2)
        .expect("b");
    assert_ne!(a.session_id, b.session_id);
    assert_eq!(mgr.len(), 2);
    assert_eq!(mgr.pin_status(&a.session_id), Some(PinStatus::Applied));
    mgr.close(&a.session_id).expect("close a");
    mgr.close(&b.session_id).expect("close b");
    let (s3, _r3) = sink();
    let c = mgr
        .open(&kc(), spec("ctx-a", interactive(), None), s3)
        .expect("c");
    assert!(
        c.session_id != a.session_id && c.session_id != b.session_id,
        "ids never reused"
    );
    mgr.close(&c.session_id).expect("close c");
}

#[test]
fn reader_stops_without_ack_and_resumes_after_ack() {
    let s = Scratch::new("credit");
    let (mgr, _inst) = manager(&s);
    let (sink, rx) = sink();
    let flood = script(
        "for /L %i in (1,1,200000) do @echo 0123456789012345678901234567890123456789",
        "yes 0123456789012345678901234567890123456789 | head -n 200000",
    );
    let opened = mgr.open(&kc(), spec("ctx-a", flood, None), sink).expect("opens");
    let (events, _) = recv_until(&rx, Duration::from_secs(4), |_| false);
    let received: usize = events
        .iter()
        .map(|e| match e {
            SessionEvent::Output(t) => t.len(),
            _ => 0,
        })
        .sum();
    let window = usize::try_from(TERMINAL_CREDIT_WINDOW_BYTES).expect("fits");
    assert!(received > 0, "some output before the window is spent");
    assert!(
        received <= window + TERMINAL_READ_CHUNK + 4,
        "no ack ⇒ at most one window (+1 chunk): got {received}"
    );
    mgr.ack(&opened.session_id, u32::try_from(received).expect("fits"))
        .expect("ack");
    let (more, _) = recv_until(&rx, Duration::from_secs(4), |ev| {
        ev.iter().any(|e| matches!(e, SessionEvent::Output(_)))
    });
    assert!(
        more.iter().any(|e| matches!(e, SessionEvent::Output(_))),
        "ack resumes the reader"
    );
    mgr.close(&opened.session_id).expect("close");
}

// ---------------------------------------------------------------------------
// MUST 8 (unit level) — overlay deleted while the shell lives ⇒ detected
// ---------------------------------------------------------------------------

#[test]
fn deleting_overlay_is_reported_as_pin_lost() {
    let s = Scratch::new("delete");
    let (mgr, _inst) = manager(&s);
    let (sink, rx) = sink();
    let opened = mgr
        .open(&kc(), spec("ctx-a", interactive(), None), sink)
        .expect("opens");
    let overlay = mgr.overlay_path(&opened.session_id).expect("overlay path");
    std::fs::remove_file(&overlay).expect("delete overlay");
    let (_, lost) = recv_until(&rx, PIN_POLL_INTERVAL * 4, |ev| {
        pin_lost(ev, &PinLossReason::OverlayRemoved)
    });
    assert!(lost, "pin loss reported");
    assert_eq!(
        mgr.pin_status(&opened.session_id),
        Some(PinStatus::Lost {
            reason: PinLossReason::OverlayRemoved
        })
    );
    mgr.close(&opened.session_id).expect("close");
}

// ---------------------------------------------------------------------------
// MUST 8 — kind e2e (K8X_E2E=1, `just it`)
// ---------------------------------------------------------------------------

fn e2e() -> bool {
    std::env::var("K8X_E2E").as_deref() == Ok("1")
}

fn kubectl(args: &[&str]) -> String {
    let out = std::process::Command::new("kubectl")
        .args(args)
        .output()
        .expect("kubectl must be on PATH for `just it` (K8X_E2E=1)");
    assert!(
        out.status.success(),
        "kubectl {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

#[test]
fn e2e_kind_pin_current_context_minify_use_context_and_removal() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_pin)'\"`)");
        return;
    }
    let source = std::env::var_os("KUBECONFIG").expect("`just it` sets KUBECONFIG to .tmp/kubeconfig");
    let s = Scratch::new("e2e");
    std::fs::create_dir_all(s.path()).expect("scratch");
    // Fixture B = a COPY of the kind kubeconfig (the shared file is never touched).
    let user_file = s.path().join("user-kubeconfig");
    std::fs::copy(&source, &user_file).expect("copy kind kubeconfig");
    let user_str = user_file.to_str().expect("utf8 path").to_owned();
    let kc_b = Kubeconfig::read_from(&user_file).expect("kind kubeconfig parses");
    let pinned = kc_b
        .current_context
        .clone()
        .expect("kind kubeconfig has a current-context");
    let body = kc_b
        .contexts
        .iter()
        .find(|c| c.name == pinned)
        .and_then(|c| c.context.clone())
        .expect("pinned context body");
    let user = body.user.clone().expect("context user");
    kubectl(&[
        "config",
        "set-context",
        "k8x-other",
        &format!("--cluster={}", body.cluster),
        &format!("--user={user}"),
        "--namespace=default",
        "--kubeconfig",
        &user_str,
    ]);
    let kc_b = Kubeconfig::read_from(&user_file).expect("re-read");
    let snapshot = std::fs::read(&user_file).expect("snapshot B");

    let (mgr, _inst) = manager(&s);
    let (sink, rx) = sink();
    let shell = script(
        "kubectl config current-context & echo SEP1 & kubectl config view --minify -o jsonpath={.contexts[0].context.namespace} & echo. & echo SEP2 & kubectl config use-context k8x-other & echo DONE & ping -n 31 127.0.0.1 >NUL",
        "kubectl config current-context; echo SEP1; kubectl config view --minify -o jsonpath='{.contexts[0].context.namespace}'; echo; echo SEP2; kubectl config use-context k8x-other; echo DONE; sleep 30",
    );
    let mut sp = spec(&pinned, shell, Some(OsString::from(&user_str)));
    sp.namespace = Some("kube-system".to_owned());
    let opened = mgr.open(&kc_b, sp, sink).expect("session opens");
    assert_eq!(opened.pin, PinStatus::Applied);

    let (events, done) = recv_until(&rx, Duration::from_secs(60), |ev| {
        output_text(ev).contains("DONE")
    });
    assert!(done, "script ran: {:?}", output_text(&events));
    let text = output_text(&events);
    let (ctx_part, rest) = text.split_once("SEP1").expect("SEP1");
    let (ns_part, _) = rest.split_once("SEP2").expect("SEP2");
    assert!(ctx_part.contains(&pinned), "current-context = pin: {ctx_part:?}");
    assert!(
        ns_part.contains("kube-system"),
        "view --minify namespace = pin: {ns_part:?}"
    );

    // use-context was captured by the overlay — reflected as a switch...
    let switched = PinLossReason::Switched {
        context: "k8x-other".to_owned(),
        namespace: Some("default".to_owned()),
    };
    let switched_none = PinLossReason::Switched {
        context: "k8x-other".to_owned(),
        namespace: None,
    };
    let (more, seen) = recv_until(&rx, PIN_POLL_INTERVAL * 5, |ev| {
        pin_lost(ev, &switched) || pin_lost(ev, &switched_none)
    });
    assert!(
        seen || pin_lost(&events, &switched) || pin_lost(&events, &switched_none),
        "use-context reflected: {more:?}"
    );
    // ...and the user's kubeconfig is byte-identical.
    assert_eq!(
        std::fs::read(&user_file).expect("read B"),
        snapshot,
        "user kubeconfig unchanged by use-context"
    );

    // Removing the overlay while the shell lives is detected.
    let overlay = mgr.overlay_path(&opened.session_id).expect("overlay path");
    std::fs::remove_file(&overlay).expect("delete overlay");
    let (_, lost) = recv_until(&rx, PIN_POLL_INTERVAL * 5, |ev| {
        pin_lost(ev, &PinLossReason::OverlayRemoved)
    });
    assert!(lost, "overlay removal detected");
    mgr.close(&opened.session_id).expect("close");
    assert_eq!(
        std::fs::read(&user_file).expect("read B"),
        snapshot,
        "user kubeconfig unchanged at the end"
    );
}
