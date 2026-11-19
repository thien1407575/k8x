//! Command dispatch. Exit codes: 0 ok · 1 usage error · 2 not-implemented · 3 runtime error.

use k8x_kube::client::ClusterConnection;
use k8x_kube::kubeconfig::{self, ContextInfo};
use k8x_kube::logs::{LogRequest, stream_logs};
use k8x_kube::resources::{ListRequest, PodRow, list_pod_rows};
use k8x_kube::watch::{ResourceEvent, ResourceEventKind, watch_pods};
use std::io::Write as _;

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
        "logs" => run_logs(rest).await,
        cmd @ ("apply" | "doctor" | "mcp" | "acp") => {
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

/// `k8x get pods [...]` — CS-02.
async fn run_get(args: &[String]) -> i32 {
    let parsed = match parse_get_args(args) {
        Ok(p) => p,
        Err(msg) => {
            eprintln!("{msg}");
            return EXIT_USAGE;
        }
    };

    let conn = match ClusterConnection::connect(parsed.context.as_deref()).await {
        Ok(c) => c,
        Err(e) => {
            eprintln!("connect failed: {e}");
            return EXIT_RUNTIME;
        }
    };

    let req = ListRequest {
        namespace: parsed.namespace.clone(),
        all_namespaces: parsed.all_namespaces,
        label_selector: parsed.label_selector.clone(),
        field_selector: parsed.field_selector.clone(),
        limit: parsed.limit,
    };

    if parsed.watch {
        return run_get_watch(&conn, &req).await;
    }

    match list_pod_rows(&conn, &req).await {
        Ok(rows) => {
            if parsed.json {
                match serde_json::to_string_pretty(&rows) {
                    Ok(json) => println!("{json}"),
                    Err(err) => {
                        eprintln!("failed to serialize rows: {err}");
                        return EXIT_RUNTIME;
                    }
                }
            } else if rows.is_empty() {
                let scope = if parsed.all_namespaces {
                    "in any namespace".to_owned()
                } else {
                    format!(
                        "in namespace `{}`",
                        parsed.namespace.as_deref().unwrap_or(conn.default_namespace())
                    )
                };
                println!("No resources found {scope}.");
            } else {
                print_pod_table(&rows, parsed.all_namespaces);
            }
            EXIT_OK
        }
        Err(e) => {
            eprintln!("k8x get pods failed: {e}");
            EXIT_RUNTIME
        }
    }
}

/// `k8x get pods [...] --watch` — CS-03. Prints one line per event until
/// Ctrl+C: `<KIND> <ns>/<name> rv=<resourceVersion>` (design.md frozen format).
///
/// Concurrency without a spawned task: the pinned `watch_pods` future is
/// re-polled every loop iteration inside `select!`, so borrows of `conn`/`req`
/// stay valid and Ctrl+C simply drops the future (clean stop — the bounded
/// channel and `Sender::closed()` inside `watch_pods` prevent task leaks).
async fn run_get_watch(conn: &ClusterConnection, req: &ListRequest) -> i32 {
    // Bounded (capacity 256 per design.md): backpressure instead of heap flood.
    let (tx, mut rx) = tokio::sync::mpsc::channel::<ResourceEvent>(256);
    let watch = watch_pods(conn, req, tx);
    tokio::pin!(watch);
    // Create the Ctrl+C listener ONCE: re-creating `ctrl_c()` per iteration
    // re-subscribes and drops a signal that lands while we are printing.
    let ctrl_c = tokio::signal::ctrl_c();
    tokio::pin!(ctrl_c);

    loop {
        tokio::select! {
            result = &mut watch => return match result {
                Ok(()) => {
                    // Watcher ended cleanly (stream closed) — flush what is
                    // still buffered, then exit 0.
                    let _ = drain_watch_events(&mut rx);
                    EXIT_OK
                }
                Err(e) => {
                    eprintln!("k8x get pods --watch failed: {e}");
                    EXIT_RUNTIME
                }
            },
            maybe_ev = rx.recv() => match maybe_ev {
                Some(ev) => {
                    // Reader went away (`| head`, closed pipe) → clean stop.
                    if print_watch_event(&ev).is_err() {
                        return EXIT_OK;
                    }
                }
                None => return EXIT_OK, // sender dropped without the watch arm — defensive
            },
            signal = &mut ctrl_c => match signal {
                Ok(()) => {
                    let _ = drain_watch_events(&mut rx);
                    // Leading \n keeps the line clear of the shell's ^C echo.
                    let _ = writeln!(std::io::stdout().lock(), "\nwatch stopped");
                    return EXIT_OK;
                }
                Err(e) => {
                    eprintln!("cannot listen for Ctrl+C: {e}");
                    return EXIT_RUNTIME;
                }
            },
        }
    }
}

/// Never panics on a closed stdout (unlike `println!`): returns the I/O error
/// so the caller can stop cleanly (e.g. `k8x get pods --watch | head -5`).
fn print_watch_event(ev: &ResourceEvent) -> std::io::Result<()> {
    writeln!(
        std::io::stdout().lock(),
        "{} {}/{} rv={}",
        kind_label(ev.kind),
        ev.namespace,
        ev.name,
        ev.resource_version
    )
}

fn drain_watch_events(rx: &mut tokio::sync::mpsc::Receiver<ResourceEvent>) -> std::io::Result<()> {
    while let Ok(ev) = rx.try_recv() {
        print_watch_event(&ev)?;
    }
    Ok(())
}

fn kind_label(kind: ResourceEventKind) -> &'static str {
    match kind {
        ResourceEventKind::Applied => "APPLIED",
        ResourceEventKind::Modified => "MODIFIED",
        ResourceEventKind::Deleted => "DELETED",
    }
}

/// `k8x logs POD [...]` — CS-04. Prints raw log lines to stdout (like
/// kubectl; log content is untrusted data and never enters app logs).
/// `-f/--follow` runs until Ctrl+C: `stream_logs` is dropped by `select!`
/// (clean stop, exit 0).
async fn run_logs(args: &[String]) -> i32 {
    let parsed = match parse_logs_args(args) {
        Ok(p) => p,
        Err(msg) => {
            eprintln!("{msg}");
            return EXIT_USAGE;
        }
    };

    let conn = match ClusterConnection::connect(parsed.context.as_deref()).await {
        Ok(c) => c,
        Err(e) => {
            eprintln!("connect failed: {e}");
            return EXIT_RUNTIME;
        }
    };

    let req = LogRequest {
        namespace: parsed
            .namespace
            .unwrap_or_else(|| conn.default_namespace().to_owned()),
        pod: parsed.pod,
        container: parsed.container,
        tail: parsed.tail,
        follow: parsed.follow,
        previous: parsed.previous,
        since_secs: parsed.since_secs,
        timestamps: parsed.timestamps,
    };

    if req.follow {
        // No spawned task: the pinned future is polled inside select!, so
        // Ctrl+C simply drops it (same pattern as get --watch, CS-03).
        let stream = stream_logs(&conn, &req, emit_log_line);
        tokio::pin!(stream);
        tokio::select! {
            result = &mut stream => match result {
                Ok(()) => EXIT_OK,
                Err(e) => {
                    eprintln!("k8x logs failed: {e}");
                    logs_exit_code(&e)
                }
            },
            signal = tokio::signal::ctrl_c() => match signal {
                Ok(()) => {
                    // Leading \n keeps the line clear of the shell's ^C echo.
                    // stderr (L4): stdout must stay pure log data for pipes.
                    let _ = writeln!(std::io::stderr(), "\nlog stream stopped");
                    EXIT_OK
                }
                Err(e) => {
                    eprintln!("cannot listen for Ctrl+C: {e}");
                    EXIT_RUNTIME
                }
            },
        }
    } else {
        match stream_logs(&conn, &req, emit_log_line).await {
            Ok(()) => EXIT_OK,
            Err(e) => {
                // K8xError messages are already actionable (design.md table).
                eprintln!("k8x logs failed: {e}");
                logs_exit_code(&e)
            }
        }
    }
}

/// Exit code for a failed `k8x logs` run: name-validation failures
/// ([`k8x_core::K8xError::Config`] from `stream_logs`, security review M1)
/// are usage errors → exit 1; cluster/runtime failures → exit 3.
fn logs_exit_code(e: &k8x_core::K8xError) -> i32 {
    match e {
        k8x_core::K8xError::Config { .. } => EXIT_USAGE,
        _ => EXIT_RUNTIME,
    }
}

/// Print one log line. `println!` would panic when stdout is closed
/// (`k8x logs pod | head`); the frozen `on_line: FnMut(&str)` callback cannot
/// signal "stop", so an unwritable stdout ends the process: BrokenPipe
/// (closed reader) → exit 0, any other write error → stderr + exit 3 (L4).
fn emit_log_line(line: &str) {
    if let Err(e) = writeln!(std::io::stdout().lock(), "{line}") {
        let code = stdout_error_exit_code(e.kind());
        if code != EXIT_OK {
            eprintln!("failed to write log line to stdout: {e}");
        }
        std::process::exit(code);
    }
}

/// BrokenPipe = reader went away (`| head`) — the conventional clean stop.
/// Every other stdout failure is a runtime error (security review L4).
fn stdout_error_exit_code(kind: std::io::ErrorKind) -> i32 {
    if kind == std::io::ErrorKind::BrokenPipe {
        EXIT_OK
    } else {
        EXIT_RUNTIME
    }
}

struct LogsArgs {
    pod: String,
    namespace: Option<String>,
    container: Option<String>,
    tail: Option<u32>,
    follow: bool,
    previous: bool,
    timestamps: bool,
    since_secs: Option<i64>,
    context: Option<String>,
}

/// Pure flag parser — unit-testable, no I/O. `Err` = usage message.
fn parse_logs_args(args: &[String]) -> Result<LogsArgs, String> {
    let mut out = LogsArgs {
        pod: String::new(),
        namespace: None,
        container: None,
        tail: None,
        follow: false,
        previous: false,
        timestamps: false,
        since_secs: None,
        context: None,
    };
    let mut pod: Option<String> = None;
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        let mut need = |flag: &str| -> Result<String, String> {
            it.next()
                .cloned()
                .ok_or_else(|| format!("flag `{flag}` requires a value"))
        };
        match arg.as_str() {
            "-n" | "--namespace" => out.namespace = Some(need(arg)?),
            "-c" | "--container" => out.container = Some(need(arg)?),
            "--context" => out.context = Some(need(arg)?),
            "--tail" => {
                let v = need(arg)?;
                out.tail = Some(
                    v.parse::<u32>()
                        .map_err(|_| format!("`--tail` needs a number, got `{v}`"))?,
                );
            }
            "--since" => {
                let v = need(arg)?;
                let n = v
                    .parse::<i64>()
                    .map_err(|_| format!("`--since` needs a number of seconds, got `{v}`"))?;
                // Security review L3: <= 0 is meaningless to the apiserver —
                // reject as a usage error instead of forwarding it.
                if n <= 0 {
                    return Err(format!("`--since` needs a positive number of seconds, got `{v}`"));
                }
                out.since_secs = Some(n);
            }
            "-f" | "--follow" => out.follow = true,
            "--previous" => out.previous = true,
            "--timestamps" => out.timestamps = true,
            other if other.starts_with('-') => {
                return Err(format!(
                    "unknown option `{other}` for `k8x logs` — supported: -n/--namespace, -c/--container, --tail N, -f/--follow, --previous, --timestamps, --since SECS, --context"
                ));
            }
            _ => {
                if pod.is_some() {
                    return Err(format!(
                        "unexpected extra argument `{arg}` — usage: k8x logs POD [OPTIONS]"
                    ));
                }
                pod = Some(arg.clone());
            }
        }
    }
    out.pod = match pod {
        Some(p) => p,
        None => {
            return Err(
                "missing pod name — usage: k8x logs POD [-n NS] [-c C] [--tail N] [-f/--follow] [--previous] [--timestamps] [--since SECS] [--context CTX]"
                    .to_owned(),
            )
        }
    };
    Ok(out)
}

struct GetArgs {
    namespace: Option<String>,
    all_namespaces: bool,
    label_selector: Option<String>,
    field_selector: Option<String>,
    context: Option<String>,
    limit: Option<u32>,
    json: bool,
    watch: bool,
}

/// Pure flag parser — unit-testable, no I/O. `Err` = usage message.
fn parse_get_args(args: &[String]) -> Result<GetArgs, String> {
    let mut out = GetArgs {
        namespace: None,
        all_namespaces: false,
        label_selector: None,
        field_selector: None,
        context: None,
        limit: None,
        json: false,
        watch: false,
    };
    let mut resource: Option<String> = None;
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        let mut need = |flag: &str| -> Result<String, String> {
            it.next()
                .cloned()
                .ok_or_else(|| format!("flag `{flag}` requires a value"))
        };
        match arg.as_str() {
            "-n" | "--namespace" => out.namespace = Some(need(arg)?),
            "-A" | "--all-namespaces" => out.all_namespaces = true,
            "-l" | "--selector" | "--label-selector" => out.label_selector = Some(need(arg)?),
            "--field-selector" => out.field_selector = Some(need(arg)?),
            "--context" => out.context = Some(need(arg)?),
            "--limit" => {
                let v = need(arg)?;
                out.limit = Some(
                    v.parse::<u32>()
                        .map_err(|_| format!("`--limit` needs a number, got `{v}`"))?,
                );
            }
            "--json" => out.json = true,
            "-w" | "--watch" => out.watch = true,
            other if other.starts_with('-') => {
                return Err(format!(
                    "unknown option `{other}` for `k8x get` — supported: -n/--namespace, -A, -l/--selector, --field-selector, --context, --limit, --json, -w/--watch"
                ));
            }
            _ => {
                if resource.is_some() {
                    return Err(format!(
                        "unexpected extra argument `{arg}` — usage: k8x get pods [OPTIONS]"
                    ));
                }
                resource = Some(match arg.as_str() {
                    "pods" | "pod" | "po" => "pods".to_owned(),
                    other => {
                        return Err(format!(
                            "resource `{other}` is not supported yet — CS-02 supports: pods (po/pod); discovery-backed resources land in CS-13"
                        ));
                    }
                });
            }
        }
    }
    if resource.is_none() {
        return Err(
            "missing resource — usage: k8x get pods [-n NS | -A] [-l SEL] [--context CTX] [--json] [--watch]"
                .to_owned(),
        );
    }
    if out.all_namespaces && out.namespace.is_some() {
        return Err("cannot combine -A/--all-namespaces with -n/--namespace".to_owned());
    }
    if out.watch && out.json {
        return Err("cannot combine --watch with --json — watch prints event lines (CS-03)".to_owned());
    }
    if out.watch && out.limit.is_some() {
        // The watcher pages its own (re)lists; --limit would be silently
        // ignored — reject instead (k8x error style: say what to do).
        return Err(
            "cannot combine --watch with --limit — the watcher streams every matching pod; narrow with -n/-l instead"
                .to_owned(),
        );
    }
    Ok(out)
}

fn print_pod_table(rows: &[PodRow], with_namespace: bool) {
    let mut headers: Vec<String> = Vec::new();
    let mut matrix: Vec<Vec<String>> = Vec::new();
    if with_namespace {
        headers.push("NAMESPACE".to_owned());
    }
    headers.extend(["NAME", "READY", "STATUS", "RESTARTS", "AGE", "IP", "NODE"].map(str::to_owned));

    for r in rows {
        let mut row: Vec<String> = Vec::new();
        if with_namespace {
            row.push(r.namespace.clone());
        }
        row.extend([
            r.name.clone(),
            r.ready.clone(),
            r.status.clone(),
            r.restarts.to_string(),
            format_age(r.age_secs),
            r.ip.clone().unwrap_or_else(|| "<none>".to_owned()),
            r.node.clone().unwrap_or_else(|| "<none>".to_owned()),
        ]);
        matrix.push(row);
    }

    let widths: Vec<usize> = (0..headers.len())
        .map(|col| {
            std::iter::once(display_width(&headers[col]))
                .chain(matrix.iter().map(|r| display_width(&r[col])))
                .max()
                .unwrap_or(0)
        })
        .collect();
    println!("{}", pad_row(&headers, &widths));
    for row in &matrix {
        println!("{}", pad_row(row, &widths));
    }
}

/// kubectl-style compact age: 45s · 12m · 3h · 5d.
fn format_age(secs: Option<i64>) -> String {
    match secs {
        None => "<unknown>".to_owned(),
        Some(s) if s < 60 => format!("{s}s"),
        Some(s) if s < 3_600 => format!("{}m", s / 60),
        Some(s) if s < 172_800 => format!("{}h", s / 3_600),
        Some(s) => format!("{}d", s / 86_400),
    }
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

// --- CS-13 (slice 13-2c): `k8x schema` — frozen stubs, bodies land in 13-2c ---

/// Parsed `k8x schema <resource> [--context CTX] [-n/--namespace NS]`.
#[allow(dead_code)] // cs-13 stub: wired into `run` by slice 13-2c
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SchemaArgs {
    /// Plural/short name or kind as typed (resolved through discovery later).
    pub resource: String,
    pub context: Option<String>,
    pub namespace: Option<String>,
}

/// What `k8x schema` prints: stdout is only the schema JSON, stderr only a
/// one-line static reason token (never server text).
#[allow(dead_code)] // cs-13 stub: wired into `run` by slice 13-2c
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SchemaOutput {
    pub exit: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Pure flag parser for `k8x schema` — `Err` = usage message.
#[allow(dead_code)] // cs-13 stub: wired into `run` by slice 13-2c
pub fn parse_schema_args(_args: &[String]) -> Result<SchemaArgs, String> {
    Err("cs-13 stub: parse_schema_args".to_owned())
}

/// Pure renderer of one fetched schema (no I/O): `Available` → exit 0 and the
/// `schema_json` on stdout; `Unavailable`/`TooLarge` → exit 1, empty stdout,
/// one-line static reason token on stderr.
#[allow(dead_code)] // cs-13 stub: wired into `run` by slice 13-2c
pub fn render_schema(_schema: &k8x_kube::openapi::KindSchema) -> SchemaOutput {
    SchemaOutput {
        exit: EXIT_RUNTIME,
        stdout: String::new(),
        stderr: "cs-13 stub: render_schema".to_owned(),
    }
}

fn print_help() {
    println!(
        "k8x {} — Kubernetes IDE (CLI surface)\n\n\
         USAGE:\n    k8x <COMMAND> [OPTIONS]\n\n\
         COMMANDS:\n    version          Print version\n    contexts         List kubeconfig contexts [--json]  (CS-01)\n    get pods         List pods [-n NS|-A] [-l SEL] [--limit N] [--context CTX] [--json]\n                     ... or watch them live: [-n NS|-A] [-l SEL] --watch  (CS-03)\n    logs             Stream pod logs POD [-n NS] [-c C] [--tail N] [-f/--follow]\n                     [--previous] [--timestamps] [--since SECS] [--context CTX]  (CS-04)\n    apply            Dry-run/apply manifests            (P1)\n    doctor           Diagnose local setup               (P1)\n    mcp              Run k8x as MCP server              (P3)\n    acp              Run k8x as ACP agent               (P3)\n    help             This message\n\n\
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
        // `logs` left this list in CS-04 (now implemented).
        assert_eq!(run(vec!["apply".into()]).await, EXIT_NOT_IMPLEMENTED);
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

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| (*x).to_owned()).collect()
    }

    #[test]
    fn get_args_aliases_and_flags() {
        let a = parse_get_args(&s(&[
            "po", "-n", "checkout", "-l", "app=x", "--limit", "50", "--json",
        ]))
        .expect("valid");
        assert_eq!(a.namespace.as_deref(), Some("checkout"));
        assert_eq!(a.label_selector.as_deref(), Some("app=x"));
        assert_eq!(a.limit, Some(50));
        assert!(a.json);
        assert!(!a.all_namespaces);

        let b = parse_get_args(&s(&["pods", "-A", "--context", "staging"])).expect("valid");
        assert!(b.all_namespaces);
        assert_eq!(b.context.as_deref(), Some("staging"));
    }

    #[test]
    fn get_args_rejects_bad_input() {
        assert!(parse_get_args(&s(&[])).is_err()); // missing resource
        assert!(parse_get_args(&s(&["deployments"])).is_err()); // not yet supported
        assert!(parse_get_args(&s(&["pods", "-A", "-n", "x"])).is_err()); // conflicting
        assert!(parse_get_args(&s(&["pods", "--limit", "abc"])).is_err()); // bad number
        assert!(parse_get_args(&s(&["pods", "-n"])).is_err()); // missing value
        assert!(parse_get_args(&s(&["pods", "--bogus"])).is_err()); // unknown flag
    }

    #[test]
    fn age_formatting_matches_kubectl_style() {
        assert_eq!(format_age(None), "<unknown>");
        assert_eq!(format_age(Some(45)), "45s");
        assert_eq!(format_age(Some(750)), "12m");
        assert_eq!(format_age(Some(10_800)), "3h");
        assert_eq!(format_age(Some(432_000)), "5d");
    }

    #[test]
    fn table_padding_handles_wide_chars() {
        let row = vec!["*".to_owned(), "tên-集群".to_owned(), "c".to_owned()];
        let widths = vec![1, display_width("tên-集群"), 1];
        let out = pad_row(&row, &widths);
        assert!(out.contains("tên-集群"));
    }

    // --- CS-03: --watch ---

    #[test]
    fn get_args_watch_flag_combines_with_selectors() {
        let a = parse_get_args(&s(&["pods", "-A", "-w"])).expect("valid");
        assert!(a.watch && a.all_namespaces);
        let b = parse_get_args(&s(&["pods", "--watch", "-l", "app=x", "-n", "checkout"])).expect("valid");
        assert!(b.watch && b.label_selector.as_deref() == Some("app=x"));
    }

    #[test]
    fn get_args_watch_rejects_json_and_limit() {
        // Frozen CLI contract (CS-03 design): watch prints event lines only.
        assert!(parse_get_args(&s(&["pods", "--watch", "--json"])).is_err());
        assert!(parse_get_args(&s(&["pods", "--watch", "--limit", "10"])).is_err());
    }

    #[test]
    fn watch_line_kind_labels_are_uppercase() {
        assert_eq!(kind_label(ResourceEventKind::Applied), "APPLIED");
        assert_eq!(kind_label(ResourceEventKind::Modified), "MODIFIED");
        assert_eq!(kind_label(ResourceEventKind::Deleted), "DELETED");
    }

    // --- CS-04: logs ---

    #[test]
    fn logs_args_parses_pod_and_all_flags() {
        let a = parse_logs_args(&s(&[
            "api-123",
            "-n",
            "checkout",
            "-c",
            "api",
            "--tail",
            "50",
            "-f",
            "--previous",
            "--timestamps",
            "--since",
            "600",
            "--context",
            "staging",
        ]))
        .expect("valid");
        assert_eq!(a.pod, "api-123");
        assert_eq!(a.namespace.as_deref(), Some("checkout"));
        assert_eq!(a.container.as_deref(), Some("api"));
        assert_eq!(a.tail, Some(50));
        assert!(a.follow && a.previous && a.timestamps);
        assert_eq!(a.since_secs, Some(600));
        assert_eq!(a.context.as_deref(), Some("staging"));
    }

    #[test]
    fn logs_args_defaults_to_plain_tail() {
        let a = parse_logs_args(&s(&["solo"])).expect("valid");
        assert_eq!(a.pod, "solo");
        assert!(a.namespace.is_none() && a.container.is_none());
        assert_eq!(a.tail, None, "no --tail = all lines (kubectl parity)");
        assert!(!a.follow && !a.previous && !a.timestamps);
        assert_eq!(a.since_secs, None);
    }

    #[test]
    fn logs_args_rejects_bad_input() {
        assert!(parse_logs_args(&s(&[])).is_err()); // missing pod
        assert!(parse_logs_args(&s(&["a", "b"])).is_err()); // extra positional
        assert!(parse_logs_args(&s(&["p", "--tail", "abc"])).is_err()); // bad number
        assert!(parse_logs_args(&s(&["p", "--since", "xyz"])).is_err()); // bad number
        assert!(parse_logs_args(&s(&["p", "-n"])).is_err()); // missing value
        assert!(parse_logs_args(&s(&["p", "--bogus"])).is_err()); // unknown flag
    }

    // --- CS-04 security review ---

    #[test]
    fn logs_args_rejects_non_positive_since() {
        // Security review L3: --since <= 0 is a usage error (exit 1).
        assert!(parse_logs_args(&s(&["p", "--since", "0"])).is_err());
        assert!(parse_logs_args(&s(&["p", "--since", "-5"])).is_err());
        assert!(parse_logs_args(&s(&["p", "--since", "1"])).is_ok());
    }

    #[test]
    fn logs_exit_code_maps_validation_to_usage() {
        // Security review M1: invalid pod/namespace/container name (Config
        // class from stream_logs) → exit 1; cluster errors → exit 3.
        assert_eq!(
            logs_exit_code(&k8x_core::K8xError::config("pod", "invalid pod name")),
            EXIT_USAGE
        );
        assert_eq!(
            logs_exit_code(&k8x_core::K8xError::K8s {
                code: k8x_core::K8sErrorCode::NotFound,
                reason: "NotFound".to_owned(),
                hint: "check the name".to_owned(),
            }),
            EXIT_RUNTIME
        );
    }

    #[test]
    fn stdout_error_exit_codes() {
        // Security review L4: only BrokenPipe exits 0; other write errors are
        // runtime failures (exit 3).
        assert_eq!(stdout_error_exit_code(std::io::ErrorKind::BrokenPipe), EXIT_OK);
        assert_eq!(
            stdout_error_exit_code(std::io::ErrorKind::PermissionDenied),
            EXIT_RUNTIME
        );
        assert_eq!(stdout_error_exit_code(std::io::ErrorKind::Other), EXIT_RUNTIME);
    }
}
