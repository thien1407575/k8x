//! CS-10a acceptance tests — pin classification, pin monitor, WSL detection,
//! UTF-8 carry (pure, no pty). Binding: `terminal-context-pin.md` MUST 7/8;
//! `openspec/changes/cs-10a-local-shell/design.md` §3.2.

use std::fs;
use std::path::{Path, PathBuf};

use k8x_kube::kubeconfig::overlay::{OverlayPin, OverlayRead, build_overlay};
use k8x_term::pin::{NotAppliedReason, PinLossReason, PinMonitor, PinStatus, classify_pin};
use k8x_term::shell::is_wsl_program;
use k8x_term::utf8::Utf8Carry;
use kube::config::Kubeconfig;

fn pin(ctx: Option<&str>, ns: Option<&str>) -> OverlayRead {
    OverlayRead::Pin(OverlayPin {
        current_context: ctx.map(str::to_owned),
        namespace: ns.map(str::to_owned),
    })
}

fn lost(reason: PinLossReason) -> PinStatus {
    PinStatus::Lost { reason }
}

#[test]
fn classify_table() {
    let p = |o: &OverlayRead| classify_pin("ctx-a", Some("team-a"), o);
    assert_eq!(p(&OverlayRead::Missing), lost(PinLossReason::OverlayRemoved));
    assert_eq!(
        p(&OverlayRead::Unreadable),
        lost(PinLossReason::OverlayUnreadable)
    );
    assert_eq!(p(&pin(None, None)), lost(PinLossReason::CurrentContextEmpty));
    assert_eq!(p(&pin(Some("ctx-a"), Some("team-a"))), PinStatus::Applied);
    assert_eq!(
        p(&pin(Some("other"), Some("x"))),
        lost(PinLossReason::Switched {
            context: "other".into(),
            namespace: Some("x".into())
        })
    );
    assert_eq!(
        p(&pin(Some("other"), None)),
        lost(PinLossReason::Switched {
            context: "other".into(),
            namespace: None
        })
    );
    assert_eq!(
        p(&pin(Some("ctx-a"), Some("payments"))),
        lost(PinLossReason::Switched {
            context: "ctx-a".into(),
            namespace: Some("payments".into())
        })
    );
    assert_eq!(
        classify_pin("ctx-b", None, &pin(Some("ctx-b"), None)),
        PinStatus::Applied
    );
}

struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const KC: &str = r#"
apiVersion: v1
kind: Config
contexts:
  - name: ctx-a
    context: { cluster: c, user: u, namespace: team-a }
"#;

fn write(p: &Path, b: &[u8]) {
    fs::write(p, b).expect("write overlay");
}

#[test]
fn monitor_reports_changes_only() {
    let dir = std::env::temp_dir().join(format!("k8x-term-monitor-{}", std::process::id()));
    fs::create_dir_all(&dir).expect("dir");
    let _g = Scratch(dir.clone());
    let path = dir.join("t-1.kubeconfig.json");
    let kc = Kubeconfig::from_yaml(KC).expect("kc");
    let bytes = build_overlay(&kc, "ctx-a", None)
        .expect("ov")
        .to_json_bytes()
        .expect("bytes");
    write(&path, &bytes);

    let mut m = PinMonitor::new(path.clone(), "ctx-a".into(), Some("team-a".into()));
    assert_eq!(m.status(), &PinStatus::Applied);
    assert_eq!(m.poll(), None, "unchanged ⇒ no event");

    write(
        &path,
        b"apiVersion: v1\nkind: Config\ncurrent-context: other\ncontexts:\n- name: other\n  context: {cluster: c, namespace: ns2}\n",
    );
    let switched = lost(PinLossReason::Switched {
        context: "other".into(),
        namespace: Some("ns2".into()),
    });
    assert_eq!(m.poll(), Some(switched.clone()));
    assert_eq!(m.poll(), None, "same status twice ⇒ one event");
    assert_eq!(m.status(), &switched);

    fs::remove_file(&path).expect("rm");
    assert_eq!(m.poll(), Some(lost(PinLossReason::OverlayRemoved)));

    write(&path, b"{{{{");
    assert_eq!(m.poll(), Some(lost(PinLossReason::OverlayUnreadable)));

    write(&path, b"apiVersion: v1\nkind: Config\ncurrent-context: \"\"\n");
    assert_eq!(m.poll(), Some(lost(PinLossReason::CurrentContextEmpty)));

    write(&path, &bytes);
    assert_eq!(
        m.poll(),
        Some(PinStatus::Applied),
        "use-context back to the pin ⇒ applied again"
    );
}

#[test]
fn wsl_launchers_are_detected() {
    for p in ["wsl.exe", "wsl", "kali.exe", "opensuse-leap-15.6.exe"] {
        assert!(is_wsl_program(Path::new(p)), "{p}");
    }
    #[cfg(windows)]
    for p in [
        r"C:\Windows\System32\wsl.exe",
        r"C:\WINDOWS\system32\WSL.EXE",
        r"C:\Windows\System32\bash.exe",
        r"C:\Windows\Sysnative\bash.exe",
        r"C:\Windows\System32\wslhost.exe",
        r"C:\Users\u\AppData\Local\Microsoft\WindowsApps\ubuntu2204.exe",
        r"C:\Users\u\AppData\Local\Microsoft\WindowsApps\debian.exe",
    ] {
        assert!(is_wsl_program(Path::new(p)), "{p}");
    }
    for p in [
        r"C:\Program Files\Git\bin\bash.exe",
        "powershell.exe",
        "pwsh",
        "cmd.exe",
        "/bin/bash",
        "/usr/bin/zsh",
        "/bin/sh",
        "wslview",
    ] {
        assert!(!is_wsl_program(Path::new(p)), "{p}");
    }
}

#[test]
fn not_applied_reason_is_wsl() {
    let s = PinStatus::NotApplied {
        reason: NotAppliedReason::WslShell,
    };
    assert_ne!(s, PinStatus::Applied);
}

#[test]
fn utf8_carry_handles_split_and_invalid_sequences() {
    let mut c = Utf8Carry::new();
    assert_eq!(c.push(b"abc"), "abc");
    assert_eq!(c.push(&[0xC3]), "");
    assert_eq!(c.push(&[0xA9, b'!']), "é!");
    let emoji = "😀".as_bytes();
    assert_eq!(c.push(&emoji[..1]), "");
    assert_eq!(c.push(&emoji[1..3]), "");
    assert_eq!(c.push(&emoji[3..]), "😀");
    assert_eq!(c.push(&[0xFF, b'a']), "\u{FFFD}a");
    assert_eq!(c.push(&[0xC3]), "");
    assert_eq!(c.push(b"a"), "\u{FFFD}a");
    assert_eq!(c.push(&[0xE2, 0x82]), "");
    assert_eq!(c.finish(), "\u{FFFD}");
    assert_eq!(c.finish(), "", "tail cleared");
}
