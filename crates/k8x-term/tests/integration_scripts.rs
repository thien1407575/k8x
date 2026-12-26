//! CS-30 slice 30-2 acceptance (RED) — shell integration injection + generated
//! script text (design D8, G1 M5, L1). Planner-owned — READ-ONLY.
//!
//! The scripts are compiled-in constants with the nonce as the only
//! substituted value; the tests assert on the generated text (no real shell
//! needed). Real-shell behaviour: `detect_session.rs` (unix-only e2e).

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use k8x_term::integration::dir::{ScriptDir, ScriptStore};
use k8x_term::integration::{Injection, IntegrationError, ShellKind, build_injection, shell_kind};

const NONCE: &str = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

static COUNTER: AtomicU32 = AtomicU32::new(0);

struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        Scratch(std::env::temp_dir().join(format!("k8x-integ-{}-{nanos}-{n}", std::process::id())))
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Fix {
    _scratch: Scratch,
    _store: ScriptStore,
    dir: ScriptDir,
    inj: Injection,
    /// (file name, content) of every written file.
    texts: Vec<(String, String)>,
}

fn os(items: &[&str]) -> Vec<OsString> {
    items.iter().map(OsString::from).collect()
}

fn try_fix(kind: ShellKind, user_args: &[&str], zdot: Option<&str>) -> Result<Fix, IntegrationError> {
    let scratch = Scratch::new();
    let store = ScriptStore::open(&scratch.0.join("base")).expect("script store opens");
    let dir = store.create_dir("t-1").expect("session dir");
    let inj = build_injection(kind, &os(user_args), zdot.map(OsStr::new), &dir, NONCE)?;
    let texts = inj
        .files
        .iter()
        .map(|p| {
            (
                p.file_name().map(lossy).unwrap_or_default(),
                std::fs::read_to_string(p).expect("script file readable"),
            )
        })
        .collect();
    Ok(Fix {
        _scratch: scratch,
        _store: store,
        dir,
        inj,
        texts,
    })
}

fn fix(kind: ShellKind) -> Fix {
    try_fix(kind, &[], None).expect("injection builds")
}

const KINDS: [ShellKind; 4] = [
    ShellKind::PowerShell,
    ShellKind::Bash,
    ShellKind::Zsh,
    ShellKind::Fish,
];

fn lossy(s: &OsStr) -> String {
    s.to_string_lossy().into_owned()
}

fn main_text(f: &Fix) -> &str {
    let name = f.inj.script_path.file_name().map(lossy).unwrap_or_default();
    f.texts
        .iter()
        .find(|(n, _)| *n == name)
        .map(|(_, t)| t.as_str())
        .expect("script_path is one of the written files")
}

fn has_any(text: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| text.contains(n))
}

#[test]
fn shell_kind_by_program_name() {
    let mut table: Vec<(&str, Option<ShellKind>)> = vec![
        ("pwsh", Some(ShellKind::PowerShell)),
        ("pwsh.exe", Some(ShellKind::PowerShell)),
        ("PowerShell.EXE", Some(ShellKind::PowerShell)),
        ("/bin/bash", Some(ShellKind::Bash)),
        ("/usr/bin/bash", Some(ShellKind::Bash)),
        ("/usr/bin/zsh", Some(ShellKind::Zsh)),
        ("/opt/homebrew/bin/fish", Some(ShellKind::Fish)),
        ("/bin/sh", None),
        ("/bin/dash", None),
        ("cmd.exe", None),
        ("/usr/bin/nu", None),
        ("/usr/bin/tmux", None),
        ("", None),
        // WSL launchers: pin cannot apply ⇒ no integration (D8)
        ("wsl.exe", None),
        ("wsl", None),
        ("ubuntu2204.exe", None),
        ("debian.exe", None),
        ("bash-completion", None),
    ];
    if cfg!(windows) {
        // backslash paths only parse as paths on Windows
        table.extend([
            (
                r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe",
                Some(ShellKind::PowerShell),
            ),
            (r"C:\Program Files\Git\bin\bash.exe", Some(ShellKind::Bash)),
            (r"C:\Windows\System32\bash.exe", None),
            (r"C:\Windows\Sysnative\bash.exe", None),
        ]);
    }
    for (program, want) in table {
        assert_eq!(shell_kind(Path::new(program)), want, "{program}");
    }
}

#[test]
fn nonce_never_reaches_argv_or_env() {
    for kind in KINDS {
        let f = fix(kind);
        for a in &f.inj.args {
            let a = lossy(a);
            assert!(!a.contains(NONCE), "{kind:?} argv leaks the nonce: {a}");
            assert!(
                !a.contains("133;") && !a.contains("633;") && !a.contains("n="),
                "{kind:?} argv: {a}"
            );
        }
        for (k, v) in &f.inj.env {
            assert!(
                !lossy(k).contains(NONCE) && !lossy(v).contains(NONCE),
                "{kind:?} env leaks"
            );
        }
    }
    let f = try_fix(ShellKind::Zsh, &[], Some("/home/u/zdot")).expect("zsh");
    for (k, v) in &f.inj.env {
        assert!(!lossy(k).contains(NONCE) && !lossy(v).contains(NONCE));
    }
}

#[test]
fn nonce_lives_only_in_private_files_inside_the_session_dir() {
    for kind in KINDS {
        let f = fix(kind);
        assert!(!f.inj.files.is_empty());
        for p in &f.inj.files {
            assert!(
                p.starts_with(f.dir.path()),
                "{kind:?}: {} outside the private dir",
                p.display()
            );
            assert!(!lossy(p.as_os_str()).contains(NONCE), "nonce in a file name");
            assert!(p.exists());
        }
        assert!(f.inj.files.contains(&f.inj.script_path));
        assert!(
            f.texts.iter().any(|(_, t)| t.contains(NONCE)),
            "{kind:?}: nonce not in any file"
        );
        // exactly once in the main script: a single non-exported variable carries it
        assert_eq!(main_text(&f).matches(NONCE).count(), 1, "{kind:?}");
    }
}

#[test]
fn kubeconfig_is_never_touched() {
    for kind in KINDS {
        let f = fix(kind);
        for (k, _) in &f.inj.env {
            assert!(
                !lossy(k).eq_ignore_ascii_case("KUBECONFIG"),
                "{kind:?} env sets KUBECONFIG"
            );
        }
        for (_, t) in &f.texts {
            assert!(
                !t.to_ascii_uppercase().contains("KUBECONFIG"),
                "{kind:?} script mentions KUBECONFIG"
            );
        }
    }
}

#[test]
fn argv_and_env_shape_per_shell() {
    // bash: --rcfile <script> before user args (bash rejects `-i --rcfile x`)
    let f = try_fix(ShellKind::Bash, &["-i"], None).expect("bash");
    assert_eq!(
        f.inj.args,
        [
            "--rcfile".into(),
            f.inj.script_path.clone().into_os_string(),
            OsString::from("-i"),
        ]
    );
    assert!(f.inj.env.is_empty());

    // pwsh: user args, -NoExit -Command <short inline pointer to the file>
    let f = try_fix(ShellKind::PowerShell, &["-NoLogo"], None).expect("pwsh");
    let a: Vec<String> = f.inj.args.iter().map(|a| lossy(a)).collect();
    assert_eq!(a[0], "-NoLogo");
    assert_eq!(&a[1..3], ["-NoExit", "-Command"]);
    assert_eq!(a.len(), 4);
    assert!(
        a[3].contains(&lossy(f.inj.script_path.as_os_str())),
        "inline command must source the file"
    );
    assert!(
        a[3].len() < 1024,
        "inline command stays a pointer, not the script"
    );
    assert!(f.inj.env.is_empty());

    // fish: --init-command <source file>
    let f = try_fix(ShellKind::Fish, &[], None).expect("fish");
    let a: Vec<String> = f.inj.args.iter().map(|a| lossy(a)).collect();
    assert_eq!(a[0], "--init-command");
    assert_eq!(a.len(), 2);
    assert!(a[1].contains(&lossy(f.inj.script_path.as_os_str())));
    assert!(f.inj.env.is_empty());

    // zsh: argv unchanged; ZDOTDIR = the private dir
    let f = try_fix(ShellKind::Zsh, &["-i"], None).expect("zsh");
    assert_eq!(f.inj.args, [OsString::from("-i")]);
    let zdot = f
        .inj
        .env
        .iter()
        .find(|(k, _)| k == "ZDOTDIR")
        .expect("zsh sets ZDOTDIR");
    assert_eq!(Path::new(&zdot.1), f.dir.path());
    assert!(
        f.inj.env.len() <= 2,
        "only ZDOTDIR (+ the user's original) travel by env"
    );
}

#[test]
fn user_args_that_would_clash_disable_integration() {
    let conflicts: [(ShellKind, &[&str]); 12] = [
        (ShellKind::Bash, &["-c", "ls"]),
        (ShellKind::Bash, &["--rcfile", "/x"]),
        (ShellKind::Bash, &["--init-file", "/x"]),
        (ShellKind::Bash, &["-l"]),
        (ShellKind::PowerShell, &["-Command", "x"]),
        (ShellKind::PowerShell, &["-c", "x"]),
        (ShellKind::PowerShell, &["-File", "x.ps1"]),
        (ShellKind::PowerShell, &["-EncodedCommand", "e"]),
        (ShellKind::Fish, &["-c", "x"]),
        (ShellKind::Fish, &["--command", "x"]),
        (ShellKind::Fish, &["-C", "x"]),
        (ShellKind::Zsh, &["-c", "x"]),
    ];
    for (kind, args) in conflicts {
        match try_fix(kind, args, None) {
            Err(e) => assert_eq!(e, IntegrationError::UserArgsConflict, "{kind:?} {args:?}"),
            Ok(_) => panic!("{kind:?} {args:?} must not be integrated"),
        }
    }
    // benign user args are accepted
    assert!(try_fix(ShellKind::PowerShell, &["-NoProfile", "-NoLogo"], None).is_ok());
    assert!(try_fix(ShellKind::Zsh, &["-i"], None).is_ok());
}

#[test]
fn an_invalid_nonce_is_refused_without_writing() {
    let scratch = Scratch::new();
    let store = ScriptStore::open(&scratch.0.join("base")).expect("store");
    let dir = store.create_dir("t-1").expect("dir");
    for kind in KINDS {
        let r = build_injection(kind, &[], None, &dir, "short");
        assert_eq!(r.err(), Some(IntegrationError::InvalidNonce), "{kind:?}");
    }
    assert_eq!(
        std::fs::read_dir(dir.path()).map(Iterator::count).unwrap_or(1),
        0,
        "nothing written"
    );
}

#[test]
fn scripts_emit_every_k8x_mark_with_a_trailing_nonce_field() {
    for kind in KINDS {
        let f = fix(kind);
        let all: String = f
            .texts
            .iter()
            .map(|(_, t)| t.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        for needle in ["133;A", "133;B", "133;C", "133;D", "633;E"] {
            assert!(all.contains(needle), "{kind:?} lacks {needle}");
        }
        assert!(
            all.matches(";n=").count() >= 5,
            "{kind:?}: every mark ends with ;n=<nonce>"
        );
    }
}

#[test]
fn every_script_file_deletes_itself_after_sourcing() {
    // M5: the nonce file does not outlive the first prompt.
    let delete = |kind: ShellKind| -> &'static [&'static str] {
        match kind {
            ShellKind::PowerShell => &["Remove-Item"],
            _ => &["rm -f", "rm --", "rm "],
        }
    };
    let self_ref = |kind: ShellKind| -> &'static [&'static str] {
        match kind {
            ShellKind::PowerShell => &["PSCommandPath"],
            ShellKind::Bash => &["BASH_SOURCE"],
            ShellKind::Zsh => &["%x", "$0", "ZDOTDIR"],
            ShellKind::Fish => &["status filename", "status -f", "status --current-filename"],
        }
    };
    for kind in KINDS {
        let f = fix(kind);
        for (name, text) in &f.texts {
            assert!(has_any(text, delete(kind)), "{kind:?} {name}: no self-delete");
        }
        assert!(
            has_any(main_text(&f), self_ref(kind)),
            "{kind:?}: no reference to its own path"
        );
    }
}

fn identifiers(line: &str) -> Vec<String> {
    const STOP: [&str; 10] = [
        "set", "local", "typeset", "declare", "readonly", "global", "script", "env", "private", "string",
    ];
    line.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
        .filter(|t| t.len() >= 3 && *t != NONCE && !STOP.contains(t))
        .map(str::to_owned)
        .collect()
}

#[test]
fn nonce_variable_is_never_exported() {
    const EXPORTERS: [&str; 11] = [
        "export",
        "declare -x",
        "typeset -x",
        "set -gx",
        "set -x",
        "--export",
        "-gx",
        "$env:",
        "setenv",
        "SetEnvironmentVariable",
        "Env:",
    ];
    for kind in KINDS {
        let f = fix(kind);
        let line = main_text(&f)
            .lines()
            .find(|l| l.contains(NONCE))
            .expect("nonce line")
            .to_owned();
        assert!(
            !has_any(&line, &EXPORTERS),
            "{kind:?}: nonce assigned on an exporting line: {line}"
        );
        let ids = identifiers(&line);
        assert!(
            !ids.is_empty(),
            "{kind:?}: could not find the variable on {line:?}"
        );
        for (name, text) in &f.texts {
            for l in text.lines().filter(|l| has_any(l, &EXPORTERS)) {
                for id in &ids {
                    assert!(
                        !l.contains(id.as_str()),
                        "{kind:?} {name}: `{id}` exported on {l:?}"
                    );
                }
            }
        }
    }
}

#[test]
fn status_is_captured_before_any_mark_and_the_user_prompt_is_chained() {
    let status: [(ShellKind, &str); 4] = [
        (ShellKind::PowerShell, "$?"),
        (ShellKind::Bash, "$?"),
        (ShellKind::Zsh, "$?"),
        (ShellKind::Fish, "$status"),
    ];
    for (kind, tok) in status {
        let f = fix(kind);
        let t = main_text(&f);
        let at = t.find(tok).unwrap_or(usize::MAX);
        let d = t.find("133;D").expect("D mark");
        let a = t.find("133;A").expect("A mark");
        assert!(
            at < d && at < a,
            "{kind:?}: `{tok}` must be read before the first mark is emitted"
        );
    }
    let t = main_text(&fix(ShellKind::PowerShell)).to_owned();
    assert!(t.contains("LASTEXITCODE"), "pwsh keeps $LASTEXITCODE");
    assert!(
        has_any(&t, &["function:prompt", "Get-Command prompt"]),
        "pwsh wraps and calls the user's prompt"
    );
    let t = main_text(&fix(ShellKind::Bash)).to_owned();
    assert!(
        t.matches("PROMPT_COMMAND").count() >= 2,
        "bash reads then extends the user's PROMPT_COMMAND"
    );
    assert!(
        t.contains(".bashrc"),
        "bash --rcfile replaces ~/.bashrc, so the script must source it"
    );
    let t = main_text(&fix(ShellKind::Zsh)).to_owned();
    assert!(
        has_any(&t, &["precmd_functions", "add-zsh-hook"]),
        "zsh appends hooks, never redefines precmd"
    );
    assert!(
        !t.lines().any(|l| l.trim_start().starts_with("precmd()")),
        "zsh must not redefine precmd()"
    );
    let t = main_text(&fix(ShellKind::Fish)).to_owned();
    assert!(
        has_any(&t, &["--on-event", "functions -c"]),
        "fish wraps/extends the user's prompt"
    );
}

#[test]
fn zsh_restores_zdotdir_and_chains_the_users_files() {
    // user has no ZDOTDIR
    let f = try_fix(ShellKind::Zsh, &[], None).expect("zsh");
    let names: Vec<&str> = f.texts.iter().map(|(n, _)| n.as_str()).collect();
    assert!(
        names.contains(&".zshenv") && names.contains(&".zshrc"),
        "{names:?}"
    );
    assert_eq!(
        f.inj.script_path.file_name().map(lossy).as_deref(),
        Some(".zshrc")
    );
    let env_text = &f.texts.iter().find(|(n, _)| n == ".zshenv").expect(".zshenv").1;
    let rc_text = &f.texts.iter().find(|(n, _)| n == ".zshrc").expect(".zshrc").1;
    assert!(
        env_text.contains(".zshenv"),
        "our .zshenv must source the user's .zshenv"
    );
    assert!(
        rc_text.contains(".zshrc"),
        "our .zshrc must source the user's .zshrc"
    );
    assert!(
        has_any(rc_text, &["ZDOTDIR=", "unset ZDOTDIR"]),
        "ZDOTDIR must be restored before user code runs"
    );
    // our .zshenv must NOT restore ZDOTDIR itself, or zsh would never read our .zshrc
    assert!(
        !env_text.contains("unset ZDOTDIR")
            && !env_text.lines().any(|l| l.trim_start().starts_with("ZDOTDIR=")),
        ".zshenv must leave ZDOTDIR pointing at the private dir"
    );

    // user has a custom ZDOTDIR: it travels in ONE extra env entry the script names
    let f = try_fix(ShellKind::Zsh, &[], Some("/home/u/zdot")).expect("zsh");
    let carrier = f
        .inj
        .env
        .iter()
        .find(|(k, v)| k != "ZDOTDIR" && v == "/home/u/zdot")
        .expect("original ZDOTDIR handed over");
    let key = lossy(&carrier.0);
    let rc_text = &f.texts.iter().find(|(n, _)| n == ".zshrc").expect(".zshrc").1;
    assert!(
        rc_text.contains(&key),
        "script must read `{key}` to restore the user's ZDOTDIR"
    );
    assert!(!key.eq_ignore_ascii_case("KUBECONFIG"));
}
