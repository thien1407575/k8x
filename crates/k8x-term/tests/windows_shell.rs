//! CS-H10 acceptance — Windows shell resolver (openspec/changes/
//! cs-h10-windows-shell design D2). Pure: env, cwd and the file probe are
//! injected, so no real process env, PATH or filesystem is consulted.
//! Windows-path cases are `#[cfg(windows)]` (`Path` parsing of `C:\` is
//! platform-specific).

use std::ffi::OsString;

use k8x_term::shell::{WindowsShellEnv, WindowsShellKind, windows_shell};

fn env(sys: Option<&str>, pf: Option<&str>, pf86: Option<&str>, lad: Option<&str>) -> WindowsShellEnv {
    WindowsShellEnv {
        system_root: sys.map(OsString::from),
        program_files: pf.map(OsString::from),
        program_files_x86: pf86.map(OsString::from),
        local_app_data: lad.map(OsString::from),
    }
}

#[test]
fn missing_system_root_fails_closed_for_powershell_and_cmd() {
    for kind in [WindowsShellKind::PowerShell, WindowsShellKind::Cmd] {
        for e in [
            env(None, None, None, None),
            env(Some(""), None, None, None),
            env(Some("Windows"), None, None, None),
        ] {
            assert!(windows_shell(kind, &e, None, |_| true).is_err(), "{kind:?} {e:?}");
        }
    }
}

#[test]
fn git_bash_missing_is_a_static_error_without_paths() {
    let e = env(None, Some("ZZMARK-pf"), Some("ZZMARK-x86"), Some("ZZMARK-lad"));
    let err =
        windows_shell(WindowsShellKind::GitBash, &e, None, |_| true).expect_err("relative roots skipped");
    let text = format!("{err} {err:?}");
    assert!(text.contains("Git Bash"), "{text}");
    assert!(!text.contains("ZZMARK"), "error must not echo env values: {text}");

    let none = windows_shell(
        WindowsShellKind::GitBash,
        &WindowsShellEnv::default(),
        None,
        |_| true,
    )
    .expect_err("no roots at all");
    assert!(none.to_string().contains("Git Bash"));
}

#[cfg(windows)]
mod windows_paths {
    use super::*;
    use std::cell::RefCell;
    use std::path::{Path, PathBuf};

    use k8x_term::integration::{ShellKind, shell_kind};
    use k8x_term::shell::{default_shell, is_wsl_program};

    const SYS: &str = r"C:\Windows";
    const PF: &str = r"C:\Program Files";
    const PF86: &str = r"C:\Program Files (x86)";
    const LAD: &str = r"C:\Users\someone\AppData\Local";

    fn pf_bash() -> PathBuf {
        PathBuf::from(r"C:\Program Files\Git\bin\bash.exe")
    }
    fn pf86_bash() -> PathBuf {
        PathBuf::from(r"C:\Program Files (x86)\Git\bin\bash.exe")
    }
    fn user_bash() -> PathBuf {
        PathBuf::from(r"C:\Users\someone\AppData\Local\Programs\Git\bin\bash.exe")
    }

    #[test]
    fn powershell_matches_default_shell_byte_for_byte() {
        let from_process = windows_shell(
            WindowsShellKind::PowerShell,
            &WindowsShellEnv::from_process(),
            std::env::home_dir(),
            |_| false,
        )
        .expect("SystemRoot is set on Windows");
        assert_eq!(from_process, default_shell().expect("default shell"));
        let fixed = windows_shell(
            WindowsShellKind::PowerShell,
            &env(Some(SYS), None, None, None),
            None,
            |_| false,
        )
        .expect("powershell");
        assert_eq!(
            fixed.program,
            PathBuf::from(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe")
        );
        assert_eq!(fixed.args, [OsString::from("-NoLogo")]);
        assert_eq!(shell_kind(&fixed.program), Some(ShellKind::PowerShell));
    }

    #[test]
    fn cmd_is_absolute_under_system32_with_no_args_and_no_integration() {
        let cwd = Some(PathBuf::from(r"C:\Users\someone"));
        let c = windows_shell(
            WindowsShellKind::Cmd,
            &env(Some(SYS), None, None, None),
            cwd.clone(),
            |_| false,
        )
        .expect("cmd");
        assert_eq!(c.program, PathBuf::from(r"C:\Windows\System32\cmd.exe"));
        assert!(c.args.is_empty());
        assert_eq!(c.cwd, cwd);
        assert_eq!(shell_kind(&c.program), None, "cmd gets no shell integration");
    }

    #[test]
    fn git_bash_takes_the_first_existing_candidate_in_priority_order() {
        let e = env(Some(SYS), Some(PF), Some(PF86), Some(LAD));
        let pick = |present: Vec<PathBuf>| {
            windows_shell(WindowsShellKind::GitBash, &e, None, |p: &Path| {
                present.iter().any(|q| q == p)
            })
            .map(|c| c.program)
        };
        assert_eq!(
            pick(vec![pf_bash(), pf86_bash(), user_bash()]).ok(),
            Some(pf_bash())
        );
        assert_eq!(pick(vec![pf86_bash(), user_bash()]).ok(), Some(pf86_bash()));
        assert_eq!(pick(vec![user_bash()]).ok(), Some(user_bash()));
        assert!(pick(Vec::new()).is_err());
    }

    #[test]
    fn git_bash_runs_interactive_bash_with_integration_and_is_not_wsl() {
        let e = env(Some(SYS), Some(PF), None, None);
        let c =
            windows_shell(WindowsShellKind::GitBash, &e, None, |p: &Path| p == pf_bash()).expect("git bash");
        assert_eq!(c.args, [OsString::from("-i")]);
        assert_eq!(shell_kind(&c.program), Some(ShellKind::Bash));
        assert!(!is_wsl_program(&c.program), "Git\\bin\\bash.exe is not WSL");
    }

    #[test]
    fn unsafe_roots_are_skipped_before_the_file_probe() {
        for root in [
            r"\\server\share\Program Files",
            r"\\?\UNC\server\share",
            r"\\.\C:\x",
            r"C:\Program Files\..\Temp",
            "C:relative",
            r"\rooted-no-drive",
            r"Users\relative",
            "",
        ] {
            let probed = RefCell::new(0usize);
            let e = env(Some(SYS), Some(root), Some(root), Some(root));
            let r = windows_shell(WindowsShellKind::GitBash, &e, None, |_| {
                *probed.borrow_mut() += 1;
                true
            });
            assert!(r.is_err(), "{root}");
            assert_eq!(*probed.borrow(), 0, "{root} must not reach the file probe");
        }
    }

    #[test]
    fn a_verbatim_local_drive_root_is_accepted() {
        let e = env(Some(SYS), Some(r"\\?\C:\Program Files"), None, None);
        let c = windows_shell(WindowsShellKind::GitBash, &e, None, |_| true).expect("verbatim disk ok");
        assert_eq!(c.program, PathBuf::from(r"\\?\C:\Program Files\Git\bin\bash.exe"));
    }
}
