//! Command dispatch. Exit codes: 0 ok · 1 usage error · 2 not-implemented · 3 runtime error.

use k8x_kube::kubeconfig::{self, ContextInfo};

pub const EXIT_OK: i32 = 0;
pub const EXIT_USAGE: i32 = 1;
pub const EXIT_NOT_IMPLEMENTED: i32 = 2;
pub const EXIT_RUNTIME: i32 = 3;

pub async fn run(args: Vec<String>) -> i32 {
    let (cmd, rest) = args
        .split_first()
        .map(|(h, t)| (h.as_str(), t))
        .unwrap_or(("", &[]));
    match cmd {
        "version" | "--version" | "-V" => {
            println!("k8x {}", env!("CARGO_PKG_VERSION"));
            EXIT_OK
        }
        "help" | "--help" | "-h" | "" => {
            print_help();
            EXIT_OK
        }
        "contexts" => run_contexts(rest),
        "get" => run_get(rest).await,
        cmd @ ("logs" | "apply" | "doctor" | "mcp" | "acp") => {
            eprintln!(
                "`k8x {cmd}` is not implemented yet — scheduled by the P0/P1 plan (see docs/vi/PLAN.md §6)."
            );
            EXIT_NOT_IMPLEMENTED
        }
        unknown => {
            eprintln!("unknown command `{unknown}` — try `k8x help`");
            EXIT_USAGE
        }
    }
}

/// `k8x get pods [...]` — CS-02. Stub until implementation step lands.
async fn run_get(args: &[String]) -> i32 {
    let _ = args;
    eprintln!("`k8x get` is being implemented in CS-02 (openspec/changes/cs-02-connect-get-pods)");
    EXIT_NOT_IMPLEMENTED
}

fn run_contexts(args: &[String]) -> i32 {
    if let Some(bad) = args.iter().find(|a| *a != "--json") {
        eprintln!("unknown option `{bad}` for `k8x contexts` — supported: --json");
        return EXIT_USAGE;
    }
    let json_mode = args.iter().any(|a| a == "--json");

    match kubeconfig::list_contexts() {
        Ok(list) if list.is_empty() => {
            println!("No Kubernetes contexts found.");
            eprintln!(
                "hint: create ~/.kube/config or point KUBECONFIG at one (on Windows: %USERPROFILE%\\.kube\\config); verify with `k8x doctor` (P1)"
            );
            EXIT_OK
        }
        Ok(list) => {
            if json_mode {
                match serde_json::to_string_pretty(&list) {
                    Ok(json) => println!("{json}"),
                    Err(err) => {
                        eprintln!("failed to serialize contexts: {err}");
                        return EXIT_RUNTIME;
                    }
                }
            } else {
                print_context_table(&list);
            }
            EXIT_OK
        }
        Err(err) => {
            // K8xError messages are already actionable (D7): what + why + next step.
            eprintln!("k8x contexts failed: {err}");
            EXIT_RUNTIME
        }
    }
}

fn print_context_table(list: &[ContextInfo]) {
    const HEADERS: [&str; 5] = ["", "NAME", "CLUSTER", "NAMESPACE", "SERVER"];
    let rows: Vec<[String; 5]> = list
        .iter()
        .map(|c| {
            [
                if c.current { "*" } else { "" }.to_owned(),
                c.name.clone(),
                c.cluster.clone(),
                c.namespace.clone().unwrap_or_default(),
                c.server.clone().unwrap_or_else(|| "<unresolved>".to_owned()),
            ]
        })
        .collect();

    let widths: Vec<usize> = (0..5)
        .map(|col| {
            std::iter::once(HEADERS[col].len())
                .chain(rows.iter().map(|r| display_width(&r[col])))
                .max()
                .unwrap_or(0)
        })
        .collect();

    println!(
        "{}",
        pad_row(
            &HEADERS.iter().map(|h| (*h).to_owned()).collect::<Vec<_>>(),
            &widths
        )
    );
    for row in &rows {
        println!("{}", pad_row(row, &widths));
    }
}

/// Column width that tolerates wide (CJK) characters: counts chars,
/// double-width for East-Asian ranges.
fn display_width(s: &str) -> usize {
    s.chars().map(|c| if is_wide(c) { 2 } else { 1 }).sum()
}

fn is_wide(c: char) -> bool {
    matches!(c as u32,
        0x1100..=0x115F | 0x2E80..=0xA4CF | 0xAC00..=0xD7A3 |
        0xF900..=0xFAFF | 0xFE30..=0xFE6F | 0xFF00..=0xFF60 | 0xFFE0..=0xFFE6 |
        0x1F300..=0x1FAFF | 0x20000..=0x3FFFD)
}

fn pad_row(cells: &[String], widths: &[usize]) -> String {
    cells
        .iter()
        .zip(widths)
        .map(|(cell, w)| {
            let pad = w.saturating_sub(display_width(cell));
            format!("{cell}{} ", " ".repeat(pad))
        })
        .collect::<String>()
        .trim_end()
        .to_owned()
}

fn print_help() {
    println!(
        "k8x {} — Kubernetes IDE (CLI surface)\n\n\
         USAGE:\n    k8x <COMMAND> [OPTIONS]\n\n\
         COMMANDS:\n    version          Print version\n    contexts         List kubeconfig contexts [--json]  (CS-01)\n    get              List resources                     (CS-02)\n    logs             Stream pod logs                    (P1)\n    apply            Dry-run/apply manifests            (P1)\n    doctor           Diagnose local setup               (P1)\n    mcp              Run k8x as MCP server              (P3)\n    acp              Run k8x as ACP agent               (P3)\n    help             This message\n\n\
         CONTEXT:\n    Reads KUBECONFIG (multi-path merge, kubectl semantics) or ~/.kube/config.\n    Credentials never leave the machine; output contains names/URLs only.",
        env!("CARGO_PKG_VERSION")
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn version_prints_ok() {
        assert_eq!(run(vec!["version".into()]).await, EXIT_OK);
    }

    #[tokio::test]
    async fn planned_commands_report_not_implemented() {
        assert_eq!(run(vec!["logs".into()]).await, EXIT_NOT_IMPLEMENTED);
        assert_eq!(run(vec!["mcp".into()]).await, EXIT_NOT_IMPLEMENTED);
    }

    #[tokio::test]
    async fn unknown_command_is_usage_error() {
        assert_eq!(run(vec!["frobnicate".into()]).await, EXIT_USAGE);
    }

    #[tokio::test]
    async fn no_args_shows_help() {
        assert_eq!(run(vec![]).await, EXIT_OK);
    }

    #[tokio::test]
    async fn contexts_rejects_unknown_flag() {
        assert_eq!(run(vec!["contexts".into(), "--yaml".into()]).await, EXIT_USAGE);
    }

    #[test]
    fn table_padding_handles_wide_chars() {
        let row = vec!["*".to_owned(), "tên-集群".to_owned(), "c".to_owned()];
        let widths = vec![1, display_width("tên-集群"), 1];
        let out = pad_row(&row, &widths);
        assert!(out.contains("tên-集群"));
    }
}
