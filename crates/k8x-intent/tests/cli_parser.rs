//! CS-30-1 acceptance tests — command line -> navigation intent
//! (openspec/changes/cs-30-terminal-ui/design.md §3.1, feature.md B1/B3–B7/B10).
//! Planner-owned — READ-ONLY for implementers. Pure functions, no I/O.

use k8x_intent::{MAX_LINE_BYTES, NavIntent, NsScope, ParseOutcome, Refusal, Verb, parse_command_line};

/// Parse and require a navigation intent (test helper).
fn nav(line: &str) -> NavIntent {
    match parse_command_line(line) {
        ParseOutcome::Navigate(intent) => intent,
        other => panic!("expected Navigate for {line:?}, got {other:?}"),
    }
}

fn refused(line: &str) -> Refusal {
    match parse_command_line(line) {
        ParseOutcome::Unsupported(reason) => reason,
        other => panic!("expected Unsupported for {line:?}, got {other:?}"),
    }
}

#[test]
fn get_pods_in_namespace() {
    let i = nav("kubectl get pods -n checkout");
    assert_eq!(i.verb, Verb::Get);
    assert_eq!(i.resource, "pods");
    assert_eq!(i.name, None);
    assert_eq!(i.namespace, NsScope::Named("checkout".to_owned()));
    assert_eq!(i.selector, None);
    assert_eq!(i.container, None);
    assert!(!i.follow && !i.watch && !i.touches_secrets);
}

#[test]
fn namespace_flag_forms_are_equivalent() {
    for line in [
        "kubectl -n checkout get pods",
        "kubectl get pods --namespace=checkout",
        "kubectl get pods --namespace checkout",
        "kubectl get pods -ncheckout",
        "kubectl get pods -n \"checkout\"",
        "kubectl get pods -n 'checkout'",
    ] {
        assert_eq!(
            nav(line).namespace,
            NsScope::Named("checkout".to_owned()),
            "{line}"
        );
    }
}

#[test]
fn all_namespaces_flag() {
    assert_eq!(nav("kubectl get pods -A").namespace, NsScope::All);
    assert_eq!(nav("kubectl get pods --all-namespaces").namespace, NsScope::All);
    assert_eq!(nav("kubectl get pods").namespace, NsScope::Unspecified);
}

#[test]
fn get_name_forms() {
    let a = nav("kubectl get pods web-1");
    assert_eq!((a.resource.as_str(), a.name.as_deref()), ("pods", Some("web-1")));
    let b = nav("kubectl get pods/web-1");
    assert_eq!((b.resource.as_str(), b.name.as_deref()), ("pods", Some("web-1")));
    let c = nav("kubectl get po web-1 -o wide");
    assert_eq!((c.resource.as_str(), c.name.as_deref()), ("po", Some("web-1")));
    let d = nav("kubectl get Deployment.Apps api");
    assert_eq!(
        (d.resource.as_str(), d.name.as_deref()),
        ("deployment.apps", Some("api"))
    );
    // value flags never become positionals, wherever they are
    let e = nav("kubectl get -o wide pods");
    assert_eq!((e.resource.as_str(), e.name.as_deref()), ("pods", None));
}

#[test]
fn selector_and_watch_flags() {
    assert_eq!(
        nav("kubectl get pods -l app=web").selector.as_deref(),
        Some("app=web")
    );
    assert_eq!(
        nav("kubectl get pods --selector=app=web,tier=fe")
            .selector
            .as_deref(),
        Some("app=web,tier=fe")
    );
    assert!(nav("kubectl get pods -w").watch);
    assert!(nav("kubectl get pods --watch").watch);
    assert!(nav("kubectl get pods --watch-only").watch);
    assert!(!nav("kubectl get pods").watch);
}

#[test]
fn describe_forms() {
    let a = nav("kubectl describe deploy/api -n x");
    assert_eq!(a.verb, Verb::Describe);
    assert_eq!((a.resource.as_str(), a.name.as_deref()), ("deploy", Some("api")));
    assert_eq!(a.namespace, NsScope::Named("x".to_owned()));
    let b = nav("kubectl describe node worker-1");
    assert_eq!(
        (b.resource.as_str(), b.name.as_deref()),
        ("node", Some("worker-1"))
    );
}

#[test]
fn secrets_are_flagged() {
    for line in [
        "kubectl get secret db",
        "kubectl get secrets",
        "kubectl get secrets/db -o yaml",
        "kubectl describe secret db",
    ] {
        assert!(nav(line).touches_secrets, "{line}");
    }
    assert!(!nav("kubectl get configmaps").touches_secrets);
}

#[test]
fn logs_flags() {
    let a = nav("kubectl logs -f web-1 -c app --tail=50");
    assert_eq!(a.verb, Verb::Logs);
    assert_eq!((a.resource.as_str(), a.name.as_deref()), ("pods", Some("web-1")));
    assert_eq!(a.container.as_deref(), Some("app"));
    assert!(a.follow);

    let b = nav("kubectl logs deploy/api --since=1h -p");
    assert_eq!((b.resource.as_str(), b.name.as_deref()), ("deploy", Some("api")));
    assert!(!b.follow);

    let c = nav("kubectl logs web-1 app");
    assert_eq!(c.container.as_deref(), Some("app"));

    let d = nav("kubectl logs -l app=web");
    assert_eq!((d.resource.as_str(), d.name.as_deref()), ("pods", None));
    assert_eq!(d.selector.as_deref(), Some("app=web"));

    assert_eq!(refused("kubectl logs"), Refusal::Arity);
    assert_eq!(refused("kubectl logs a b c"), Refusal::Arity);
}

#[test]
fn exec_stops_at_double_dash() {
    let a = nav("kubectl exec -it web-1 -- ls -la");
    assert_eq!(a.verb, Verb::Exec);
    assert_eq!((a.resource.as_str(), a.name.as_deref()), ("pods", Some("web-1")));
    // flags / identity flags after `--` belong to the container command
    let b = nav("kubectl exec web-1 -- kubectl --context x get pods");
    assert_eq!(b.name.as_deref(), Some("web-1"));
    // `$` is literal inside single quotes
    let c = nav("kubectl exec -it deploy/api -- sh -c 'echo $HOME'");
    assert_eq!((c.resource.as_str(), c.name.as_deref()), ("deploy", Some("api")));
    assert_eq!(refused("kubectl exec -it"), Refusal::Arity);
    assert_eq!(refused("kubectl exec a b -- sh"), Refusal::Arity);
    // but not inside double quotes
    assert_eq!(
        refused("kubectl exec -it web-1 -- sh -c \"echo $HOME\""),
        Refusal::ShellSyntax
    );
}

#[test]
fn program_names_are_recognised() {
    for line in [
        "k get pods",
        "oc get pods",
        "kubecolor get pods",
        "kubectl.exe get pods",
        "KUBECTL get pods",
        "/usr/local/bin/kubectl get pods",
        "\"C:\\Tools\\kubectl.exe\" get pods",
    ] {
        assert_eq!(nav(line).resource, "pods", "{line}");
    }
    for line in [
        "helm list",
        "kubectl-foo get pods",
        "sudo kubectl get pods",
        "ls -la",
        "",
        "   ",
    ] {
        assert_eq!(parse_command_line(line), ParseOutcome::NotKube, "{line:?}");
    }
    assert_eq!(refused("kubectl"), Refusal::Verb);
}

#[test]
fn env_prefix_is_refused() {
    assert_eq!(
        refused("KUBECONFIG=/tmp/other kubectl get pods"),
        Refusal::EnvPrefix
    );
    assert_eq!(refused("FOO=1 kubectl get pods"), Refusal::EnvPrefix);
}

#[test]
fn mutating_and_other_verbs_are_refused() {
    for verb in [
        "delete",
        "apply",
        "edit",
        "scale",
        "patch",
        "label",
        "annotate",
        "create",
        "replace",
        "rollout",
        "config",
        "port-forward",
        "cp",
        "run",
        "expose",
        "set",
        "top",
        "auth",
        "drain",
        "cordon",
        "help",
    ] {
        assert_eq!(refused(&format!("kubectl {verb} pods")), Refusal::Verb, "{verb}");
    }
}

#[test]
fn context_override_flags_are_refused() {
    for flag in [
        "--context prod",
        "--context=prod",
        "--kubeconfig=/x",
        "--kubeconfig /x",
        "-s https://x",
        "--server=https://x",
        "--token=abc",
        "--as=admin",
        "--as-group=g",
        "--cluster=c",
        "--user=u",
        "--certificate-authority=/ca",
        "--client-certificate=/c",
        "--client-key=/k",
        "--insecure-skip-tls-verify",
        "--tls-server-name=x",
        "--username=u",
        "--password=p",
        "--proxy-url=http://p",
    ] {
        assert_eq!(
            refused(&format!("kubectl get pods {flag}")),
            Refusal::ContextOverride,
            "{flag}"
        );
        assert_eq!(
            refused(&format!("kubectl {flag} get pods")),
            Refusal::ContextOverride,
            "{flag}"
        );
        assert_eq!(
            refused(&format!("kubectl logs web-1 {flag}")),
            Refusal::ContextOverride,
            "{flag}"
        );
    }
}

#[test]
fn unknown_flags_and_missing_values_are_refused() {
    for line in [
        "kubectl get pods --frobnicate",
        "kubectl get pods -z",
        "kubectl get pods --chunk-size=5",
        "kubectl get pods -h",
        "kubectl get pods --help",
    ] {
        assert_eq!(refused(line), Refusal::UnknownFlag, "{line}");
    }
    assert_eq!(refused("kubectl get pods -o"), Refusal::Malformed);
    assert_eq!(refused("kubectl get pods -n"), Refusal::Malformed);
}

#[test]
fn file_arguments_are_refused() {
    assert_eq!(refused("kubectl get -f pod.yaml"), Refusal::File);
    assert_eq!(refused("kubectl describe --filename=x.yaml"), Refusal::File);
    // `-f` on logs means follow
    assert!(nav("kubectl logs -f web-1").follow);
}

#[test]
fn shell_syntax_is_refused() {
    for line in [
        "kubectl get pods; ls",
        "kubectl get pods && ls",
        "kubectl get pods || ls",
        "kubectl get pods > out.txt",
        "kubectl get pods 2>&1",
        "kubectl get pods < in.txt",
        "kubectl get $(echo pods)",
        "kubectl get \"$X\"",
        "kubectl get `echo pods`",
        "(kubectl get pods)",
        "kubectl get pods &",
        "kubectl get pods\nls",
    ] {
        assert_eq!(refused(line), Refusal::ShellSyntax, "{line:?}");
    }
}

#[test]
fn a_single_pipe_is_allowed() {
    assert_eq!(nav("kubectl get pods | grep web").resource, "pods");
    assert_eq!(
        nav("kubectl get pods -n x | head -5 | wc -l").namespace,
        NsScope::Named("x".to_owned())
    );
    // everything after the first pipe is ignored, not scanned
    assert_eq!(nav("kubectl get pods | grep x; rm y").resource, "pods");
}

#[test]
fn quotes_are_handled() {
    assert_eq!(refused("kubectl get pods -n \"checkout"), Refusal::Malformed);
    assert_eq!(
        nav("kubectl get pods -l 'app=web'").selector.as_deref(),
        Some("app=web")
    );
}

#[test]
fn invalid_names_are_refused() {
    for line in [
        "kubectl get pods ../x",
        "kubectl get pods a*b",
        "kubectl get pods pods/web/1",
        "kubectl get pods -n Bad_NS",
        "kubectl get Po\u{e9}ds",
        "kubectl logs web-1 -c Bad_Container",
    ] {
        assert_eq!(refused(line), Refusal::InvalidName, "{line}");
    }
    let long_ns = "a".repeat(64);
    assert_eq!(
        refused(&format!("kubectl get pods -n {long_ns}")),
        Refusal::InvalidName
    );
    let long_name = "a".repeat(254);
    assert_eq!(
        refused(&format!("kubectl get pods {long_name}")),
        Refusal::InvalidName
    );
    assert_eq!(
        nav("kubectl get pods system:node:x").name.as_deref(),
        Some("system:node:x")
    );
}

#[test]
fn arity_is_refused() {
    for line in [
        "kubectl get",
        "kubectl get pods a b",
        "kubectl get po,svc",
        "kubectl get all",
        "kubectl describe",
    ] {
        assert_eq!(refused(line), Refusal::Arity, "{line}");
    }
}

#[test]
fn parser_caps() {
    let long = format!("kubectl get pods {}", "a".repeat(MAX_LINE_BYTES));
    assert_eq!(refused(&long), Refusal::TooLong);
    let many = format!("kubectl get pods{}", " -A".repeat(70));
    assert!(many.len() < MAX_LINE_BYTES);
    assert_eq!(refused(&many), Refusal::TooLong);
}

#[test]
fn parse_command_line_never_panics_on_arbitrary_input() {
    // Deterministic xorshift; mixes raw bytes with kubectl-ish fragments.
    let fragments = [
        "kubectl",
        "k",
        "get",
        "logs",
        "exec",
        "pods",
        "-n",
        "-A",
        "--",
        "|",
        ";",
        "'",
        "\"",
        "$",
        "`",
        "=",
        "-it",
        "--context",
        "a/b",
        "\\",
        "\n",
        "\t",
        "\u{0}",
        "\u{1b}",
        "\u{e9}",
        "-o",
        "wide",
    ];
    let mut state = 0x2545_F491_4F6C_DD1D_u64;
    let mut next = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    for _ in 0..4000 {
        let mut line = String::new();
        for _ in 0..(next() % 12) {
            if next().is_multiple_of(3) {
                let bytes: Vec<u8> = (0..(next() % 6)).map(|_| (next() & 0xff) as u8).collect();
                line.push_str(&String::from_utf8_lossy(&bytes));
            } else {
                line.push_str(fragments[(next() as usize) % fragments.len()]);
            }
            line.push(' ');
        }
        // Whatever comes back, a Navigate result must satisfy the invariants.
        if let ParseOutcome::Navigate(i) = parse_command_line(&line) {
            assert!(!i.resource.is_empty() && i.resource.len() <= 253);
            assert!(
                i.resource
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.')
            );
            if let Some(n) = &i.name {
                assert!(!n.is_empty() && n.len() <= 253 && n != "." && n != "..");
            }
        }
    }
}
