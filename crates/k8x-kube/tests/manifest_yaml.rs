//! CS-09b acceptance tests — manifest text on the wire is YAML, not JSON
//! (openspec/changes/cs-09b-yaml-text/design.md; DECISIONS #39). Planner-owned
//! — READ-ONLY for implementers. The merged `tests/manifest.rs` stays untouched
//! (it is format-neutral and must stay green).
//!
//! Red-state note: today `parse_manifest_text` is `serde_json`, so every YAML
//! input is rejected and `ManifestFormat::Json` is reported. Tests that
//! assert a rejection therefore also pin a NEW static phrase and a positive
//! control (the same shape without the hostile feature parses), so they cannot
//! pass vacuously. The one deliberate exception is
//! `size_cap_is_checked_before_parsing` (regression guard, green at red).
//! Allocation bounds live in `manifest_yaml_alloc.rs` (own binary).

mod support;

use std::sync::Arc;
use std::time::{Duration, Instant};

use k8x_core::K8xError;
use k8x_kube::manifest::{
    ApplyOutcome, DryRunOutcome, MAX_MANIFEST_DEPTH, MAX_MANIFEST_NODES, MAX_MANIFEST_TEXT_BYTES,
    ManifestApplyRequest, ManifestDryRunRequest, ManifestFormat, ManifestOwner, ManifestSession, ResourceRef,
    SECRET_MASK, parse_manifest_text, render_manifest, view_manifest,
};
use serde_json::{Value, json};
use support::{Reply, conn_for, e2e, fake_api, json_reply, raw_reply, status_reply};

const MARKER: &str = "SECRET-BODY-MARKER-CS09B";
const B64_MARKER: &str = "QjY0LU1BUktFUi1DUzA5Qg==";
const CM_PATH: &str = "/api/v1/namespaces/shop/configmaps/app-config";
const POD_PATH: &str = "/api/v1/namespaces/shop/pods/web";
const SECRET_PATH: &str = "/api/v1/namespaces/shop/secrets/db";
const DRY_RUN_QUERY: &str = "dryRun=All&fieldManager=k8x&fieldValidation=Strict";
const T: Duration = Duration::from_secs(5);

fn cm_ref() -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "configmaps".to_owned(),
        namespace: Some("shop".to_owned()),
        name: "app-config".to_owned(),
    }
}

fn live_cm(mode: &str) -> Value {
    json!({
        "apiVersion": "v1",
        "kind": "ConfigMap",
        "metadata": {
            "name": "app-config",
            "namespace": "shop",
            "uid": "6f1c2d3e-0000-4000-8000-000000000001",
            "resourceVersion": "4242",
            "creationTimestamp": "2026-11-01T10:00:00Z",
            "labels": { "app": "shop" },
            "managedFields": [
                { "manager": "kubectl", "operation": "Apply", "apiVersion": "v1", "fieldsType": "FieldsV1",
                  "fieldsV1": { "f:data": { "f:mode": {} } } }
            ]
        },
        "data": { "mode": mode }
    })
}

fn shown_cm(mode: &str) -> Value {
    let mut v = live_cm(mode);
    let meta = v["metadata"].as_object_mut().expect("metadata");
    meta.remove("managedFields");
    meta.remove("resourceVersion");
    v
}

/// Hand-written YAML the way a person edits it: comments, block style, server
/// fields and a `status` that must be stripped from the SSA body.
const EDITED_YAML: &str = "\
# edited in k8x
apiVersion: v1
kind: ConfigMap
metadata:
  name: app-config
  namespace: shop
  uid: 6f1c2d3e-0000-4000-8000-000000000001
  creationTimestamp: \"2026-11-01T10:00:00Z\"
  labels:
    app: shop
data:
  mode: green   # was blue
status:
  phase: ignored
";

fn apply_body_green() -> Value {
    json!({
        "apiVersion": "v1",
        "kind": "ConfigMap",
        "metadata": { "name": "app-config", "namespace": "shop", "labels": { "app": "shop" } },
        "data": { "mode": "green" }
    })
}

fn invalid_msg(err: K8xError) -> String {
    match err {
        K8xError::IpcValidation(m) => m,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

fn rejected(text: &str) -> String {
    invalid_msg(parse_manifest_text(text).expect_err("must be rejected"))
}

fn parsed(text: &str) -> Value {
    parse_manifest_text(text).expect("YAML text parses")
}

/// YAML, not JSON: no leading `{`, no quoted `"apiVersion"` key, plain keys.
fn assert_yaml_shape(text: &str) {
    assert!(!text.trim_start().starts_with('{'), "must not be JSON: {text}");
    assert!(!text.contains("\"apiVersion\""), "must not be JSON: {text}");
    assert!(text.contains("apiVersion: v1"), "plain YAML key expected: {text}");
}

/// Deterministic billion-laughs: 9 levels x 9 aliases (~1 KiB of text, 9^9
/// expanded scalars if aliases were honored).
fn alias_bomb(leaf: &str) -> String {
    let mut s = format!("l0: &l0 [{leaf},{leaf},{leaf},{leaf},{leaf},{leaf},{leaf},{leaf},{leaf}]\n");
    for i in 1..9 {
        let prev = format!("*l{}", i - 1);
        s.push_str(&format!("l{i}: &l{i} [{}]\n", vec![prev; 9].join(",")));
    }
    s
}

fn arc_conn(port: u16) -> Arc<k8x_kube::client::ClusterConnection> {
    Arc::new(conn_for(port))
}

// ---------------------------------------------------------------------------
// view: YAML text
// ---------------------------------------------------------------------------

#[tokio::test]
async fn view_renders_a_configmap_as_yaml() {
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &live_cm("blue")))]);
    let view = view_manifest(&conn_for(fake.port), &cm_ref(), T)
        .await
        .expect("view");
    assert_eq!(view.format, ManifestFormat::Yaml);
    assert_yaml_shape(&view.text);
    assert!(view.text.contains("kind: ConfigMap"), "{}", view.text);
    assert!(view.text.contains("mode: blue"), "{}", view.text);
    assert!(
        !view.text.contains("managedFields") && !view.text.contains("resourceVersion"),
        "display normalization still applies"
    );
    assert_eq!(parsed(&view.text), shown_cm("blue"));
    assert!(view.editable && !view.masked);
}

#[tokio::test]
async fn view_renders_a_pod_as_yaml() {
    let pod = json!({
        "apiVersion": "v1", "kind": "Pod",
        "metadata": { "name": "web", "namespace": "shop", "labels": { "app": "web" } },
        "spec": { "restartPolicy": "Always",
                  "containers": [ { "name": "web", "image": "nginx", "ports": [ { "containerPort": 80 } ] } ] },
        "status": { "phase": "Running" }
    });
    let fake = fake_api(vec![(POD_PATH, json_reply("200 OK", &pod))]);
    let target = ResourceRef {
        resource: "pods".to_owned(),
        name: "web".to_owned(),
        ..cm_ref()
    };
    let view = view_manifest(&conn_for(fake.port), &target, T)
        .await
        .expect("view");
    assert_eq!(view.format, ManifestFormat::Yaml);
    assert_yaml_shape(&view.text);
    assert!(view.text.contains("restartPolicy: Always"), "{}", view.text);
    assert!(view.text.contains("containerPort: 80"), "{}", view.text);
    assert_eq!(parsed(&view.text), pod);
    assert_eq!((view.kind.as_str(), view.api_version.as_str()), ("Pod", "v1"));
}

#[tokio::test]
async fn secret_masking_still_applies_in_yaml() {
    let secret = json!({
        "apiVersion": "v1", "kind": "Secret", "type": "Opaque",
        "metadata": { "name": "db", "namespace": "shop",
                      "annotations": { "kubectl.kubernetes.io/last-applied-configuration":
                                       format!("{{\"data\":{{\"password\":\"{B64_MARKER}\"}},\"x\":\"{MARKER}\"}}") } },
        "data": { "password": B64_MARKER, "user": B64_MARKER },
        "stringData": { "token": MARKER }
    });
    let fake = fake_api(vec![(SECRET_PATH, json_reply("200 OK", &secret))]);
    let target = ResourceRef {
        resource: "secrets".to_owned(),
        name: "db".to_owned(),
        ..cm_ref()
    };
    let view = view_manifest(&conn_for(fake.port), &target, T)
        .await
        .expect("view");
    assert_eq!(view.format, ManifestFormat::Yaml);
    assert_yaml_shape(&view.text);
    assert!(view.masked && !view.editable);
    assert!(!view.text.contains(MARKER) && !view.text.contains(B64_MARKER));
    let v = parsed(&view.text);
    assert_eq!(v["data"], json!({ "password": SECRET_MASK, "user": SECRET_MASK }));
    assert_eq!(v["stringData"], json!({ "token": SECRET_MASK }));
}

// ---------------------------------------------------------------------------
// render: lossless, visible escaping
// ---------------------------------------------------------------------------

#[test]
fn render_escapes_bidi_and_invisible_chars_in_every_position() {
    // A bidi/invisible char must be visible as an escape in EVERY position:
    // plain-looking value, key that is only an invisible char, multi-line
    // value (the block-scalar trap), above-BMP tag char, odd key.
    let v = json!({
        "apiVersion": "v1", "kind": "ConfigMap",
        "metadata": { "name": "x", "labels": { "l": "a\u{202E}b" } },
        "data": {
            "\u{200B}": "key is only a zero width space",
            "plain": "x\u{2066}y",
            "multi": "line1\u{202E}\nline2\n",
            "tag": "t\u{E0041}g",
            "mixed\u{202D}key": "v"
        }
    });
    let text = render_manifest(&v).expect("render");
    assert_yaml_shape(&text);
    for c in ['\u{202E}', '\u{200B}', '\u{2066}', '\u{E0041}', '\u{202D}'] {
        assert!(!text.contains(c), "{c:?} must never appear raw:\n{text}");
    }
    let lower = text.to_ascii_lowercase();
    for esc in ["\\u202e", "\\u200b", "\\u2066", "\\u202d", "\\u000e0041"] {
        assert!(lower.contains(esc), "escape {esc} must be visible:\n{text}");
    }
    assert_eq!(parsed(&text), v, "escaping is lossless");
}

#[test]
fn render_then_parse_is_the_identity_for_tricky_scalars() {
    // The real data risk: an UNEDITED field silently changing type on apply.
    let strings = [
        "on",
        "y",
        "Y",
        "n",
        "yes",
        "no",
        "true",
        "False",
        "null",
        "Null",
        "~",
        "0644",
        "0o17",
        "1_000",
        "0x1F",
        "1e3",
        ".inf",
        "-.inf",
        ".nan",
        "2001-01-01",
        "12:30:45",
        "",
        "- x",
        "#x",
        "a #b",
        "a: b",
        "[x]",
        "{x}",
        "&a",
        "*a",
        "!t",
        "|",
        "> ",
        "%x",
        "@x",
        "`x",
        " lead",
        "trail ",
        "tab\there",
        "a\nb",
        "a\nb\n",
        "\n",
        "--- x",
        "...",
        "?",
        "? x",
        "-",
        "<<",
        "=",
        "\u{e9}",
        "\u{1F600}",
        "line1\r\nline2",
    ];
    let mut data = serde_json::Map::new();
    for (i, s) in strings.iter().enumerate() {
        data.insert(format!("v{i}"), json!(s));
        if *s != "<<" && *s != "=" && !s.chars().any(|c| c == char::from(10) || c == char::from(13)) {
            data.insert((*s).to_owned(), json!("as-key"));
        }
    }
    let v = json!({
        "apiVersion": "v1", "kind": "ConfigMap", "metadata": { "name": "x" },
        "data": data,
        "n": { "i": 3, "neg": -5, "zero": 0, "f": 2.5, "big": 18446744073709551615u64, "e": 1e15,
               "list": [1, "1", true, "true", null, "null", [], {}], "empty": {}, "none": null }
    });
    let text = render_manifest(&v).expect("render");
    assert_yaml_shape(&text);
    assert_eq!(parsed(&text), v, "round trip must not change any value:\n{text}");
    assert_eq!(text, render_manifest(&v).expect("render"), "deterministic");
}

// ---------------------------------------------------------------------------
// dry-run + apply over YAML text
// ---------------------------------------------------------------------------

#[tokio::test]
async fn yaml_dry_run_then_apply_happy_path() {
    let mut result = live_cm("green");
    result["metadata"]["resourceVersion"] = json!("4243");
    let fake = fake_api(vec![
        (
            "GET /api/v1/namespaces/shop/configmaps/app-config",
            json_reply("200 OK", &live_cm("blue")),
        ),
        (
            "PATCH /api/v1/namespaces/shop/configmaps/app-config",
            json_reply("200 OK", &result),
        ),
    ]);
    let conn = arc_conn(fake.port);
    let session = ManifestSession::new();
    let owner = ManifestOwner {
        window_label: "w1".to_owned(),
        cluster_id: "kind".to_owned(),
    };
    let request = ManifestDryRunRequest {
        cluster_id: "kind".to_owned(),
        target: cm_ref(),
        text: EDITED_YAML.to_owned(),
        force: false,
    };
    let outcome = session
        .dry_run(&conn, owner, &request, T)
        .await
        .expect("YAML text is accepted");
    let DryRunOutcome::Ready {
        ticket_id,
        live,
        result,
        format,
        changed,
        ..
    } = &outcome
    else {
        panic!("expected Ready, got {outcome:?}");
    };
    assert_eq!(*format, ManifestFormat::Yaml);
    assert!(*changed);
    assert_yaml_shape(live);
    assert_yaml_shape(result);
    assert_eq!(parsed(live), shown_cm("blue"));
    assert_eq!(parsed(result), shown_cm("green"));

    // The API body stays JSON, re-serialized from the parsed value.
    let seen = fake.seen();
    assert_eq!(seen.len(), 2, "one live GET + one dry-run PATCH");
    assert_eq!(seen[1].path(), CM_PATH);
    assert_eq!(seen[1].query(), DRY_RUN_QUERY);
    assert_eq!(seen[1].content_type, "application/apply-patch+yaml");
    let body: Value = serde_json::from_str(&seen[1].body).expect("body is JSON");
    assert_eq!(body, apply_body_green());

    let applied = session
        .apply(
            &conn,
            "w1",
            &ManifestApplyRequest {
                cluster_id: "kind".to_owned(),
                ticket_id: ticket_id.clone(),
            },
            T,
        )
        .await
        .expect("apply");
    let ApplyOutcome::Applied { text, format } = applied else {
        panic!("expected Applied");
    };
    assert_eq!(format, ManifestFormat::Yaml);
    assert_yaml_shape(&text);
    assert_eq!(parsed(&text), shown_cm("green"));
    let seen = fake.seen();
    assert_eq!(seen.len(), 3, "apply = one more PATCH, same JSON body");
    let body: Value = serde_json::from_str(&seen[2].body).expect("body is JSON");
    assert_eq!(body, apply_body_green());
}

// ---------------------------------------------------------------------------
// parse: hostile / meaning-changing YAML
// ---------------------------------------------------------------------------

#[test]
fn anchors_and_aliases_are_rejected_without_expansion() {
    let started = Instant::now();
    let msg = rejected(&alias_bomb(MARKER));
    assert!(started.elapsed() < Duration::from_secs(10), "bomb must fail fast");
    assert!(msg.contains("anchor"), "{msg}");
    assert!(!msg.contains(MARKER), "{msg}");
    // A single harmless anchor/alias is rejected too (feature off, not a size check).
    assert!(rejected("a: &x 1\nb: *x\n").contains("anchor"));
    // Positive control: the same shape without anchors/aliases parses.
    assert_eq!(
        parsed("a: [x, x]\nb: [x, x]\n"),
        json!({ "a": ["x", "x"], "b": ["x", "x"] })
    );
}

#[test]
fn exactly_one_mapping_document() {
    for multi in ["a: 1\n---\nb: 2\n", "a: 1\n---\n", "---\na: 1\n...\n---\nb: 2\n"] {
        let msg = rejected(multi);
        assert!(msg.contains("one YAML document"), "{multi:?}: {msg}");
    }
    // Controls: one document, with or without markers.
    for one in ["---\na: 1\n", "a: 1\n...\n", "a: 1\n"] {
        assert_eq!(parsed(one), json!({ "a": 1 }), "{one:?}");
    }
    for not_mapping in [
        "- 1\n- 2\n",
        "just a string",
        "42",
        "",
        "# only a comment\n",
        "null",
    ] {
        let msg = rejected(not_mapping);
        assert!(msg.contains("mapping"), "{not_mapping:?}: {msg}");
    }
}

#[test]
fn constructs_that_change_meaning_are_rejected() {
    assert!(rejected("<<: {y: 2}\nx: 1\n").contains("merge"));
    assert!(rejected("a: !foo 1\n").contains("tag"));
    assert!(rejected("a: 1\na: 2\n").contains("duplicate"));
    // `!!binary` must never silently decode (the text would change under the user).
    match parse_manifest_text("a: !!binary aGk=\n") {
        Err(_) => {}
        Ok(v) => assert_eq!(v, json!({ "a": "aGk=" }), "binary tag must not decode"),
    }
    // Controls: core string tag and quoted look-alikes are plain data.
    assert_eq!(parsed("a: !!str 1\n"), json!({ "a": "1" }));
    assert_eq!(
        parsed("a: \"<<\"\nb: '!foo'\n"),
        json!({ "a": "<<", "b": "!foo" })
    );
}

#[test]
fn scalar_resolution_follows_the_pinned_rules() {
    // YAML 1.2 core booleans only (`on`/`yes` stay strings: a typed field then
    // fails server validation instead of silently flipping); octal like kubectl
    // (`defaultMode: 0644` is 420, never decimal 644 / float 644.0); hex ints.
    assert_eq!(
        parsed("defaultMode: 0644\nmode: on\nflag: yes\nempty: ~\nquoted: \"007\"\nhex: 0x1F\nreal: true\n"),
        json!({ "defaultMode": 420, "mode": "on", "flag": "yes", "empty": null, "quoted": "007",
                "hex": 31, "real": true })
    );
    // CRLF input (Windows webview) is plain line ending.
    assert_eq!(parsed("a:\r\n  b: 1\r\n"), json!({ "a": { "b": 1 } }));
}

#[test]
fn depth_limit_applies_to_block_yaml() {
    let nested = |n: usize| -> String {
        let mut s: String = (0..n).map(|i| format!("{}a:\n", " ".repeat(i))).collect();
        s.push_str(&format!("{}1\n", " ".repeat(n)));
        s
    };
    parsed(&nested(MAX_MANIFEST_DEPTH)); // exactly the limit: accepted
    let msg = rejected(&nested(MAX_MANIFEST_DEPTH + 1));
    assert!(msg.contains(&MAX_MANIFEST_DEPTH.to_string()), "{msg}");
    assert!(!msg.contains(MARKER));
}

#[test]
fn node_budget_rejects_huge_flat_documents() {
    let zeros = |n: usize| format!("a: [{}0]\n", "0,".repeat(n));
    let over = zeros(MAX_MANIFEST_NODES);
    assert!(
        over.len() < MAX_MANIFEST_TEXT_BYTES,
        "the document must fit the size cap"
    );
    let started = Instant::now();
    assert!(rejected(&over).contains("too many"));
    assert!(started.elapsed() < Duration::from_secs(30), "bounded work");
    // Positive control: a large but sane document parses.
    assert_eq!(parsed(&zeros(1000))["a"].as_array().map(Vec::len), Some(1001));
}

#[test]
fn size_cap_is_checked_before_parsing() {
    // Regression guard (green at red): over the cap the parser must never run,
    // so even syntactically broken text yields the size error, with no position.
    let big = format!("a: [{}", "x".repeat(MAX_MANIFEST_TEXT_BYTES));
    let msg = rejected(&big);
    assert!(msg.contains("MiB"), "{msg}");
    assert!(!msg.contains("line"), "no parse happened: {msg}");
}

#[test]
fn parse_errors_are_static_with_line_and_column_only() {
    let broken = format!("apiVersion: v1\nkind: ConfigMap\nmetadata: [\n  {MARKER}: 1\n");
    let err = parse_manifest_text(&broken).expect_err("unclosed flow sequence");
    assert!(!format!("{err:?}").contains(MARKER));
    let msg = invalid_msg(err);
    assert!(msg.contains("line 3"), "location of the problem: {msg}");
    assert!(msg.contains("column"), "{msg}");
    assert!(!msg.contains("JSON"), "the editor edits YAML: {msg}");
    // Parser Display echoes a source snippet; none of its decoration may leak.
    for text in [
        broken,
        format!("a:\n\tb: {MARKER}\n"),
        format!("{MARKER}: 1\n{MARKER}: 2\n"),
        format!("a: !{MARKER} 1\n"),
        format!("x: &{MARKER} 1\n"),
    ] {
        let msg = rejected(&text);
        assert!(!msg.contains(MARKER), "input echoed: {msg}");
        assert!(
            !msg.contains('|') && !msg.contains('^') && !msg.contains('\n'),
            "snippet leaked: {msg}"
        );
    }
}

// ---------------------------------------------------------------------------
// transport errors are unchanged by the format switch
// ---------------------------------------------------------------------------

#[tokio::test]
async fn view_failures_stay_static_in_yaml_mode() {
    let fake = fake_api(vec![(
        CM_PATH,
        status_reply("403 Forbidden", 403, "Forbidden", MARKER),
    )]);
    let err = view_manifest(&conn_for(fake.port), &cm_ref(), T)
        .await
        .expect_err("403");
    assert!(!format!("{err:?}").contains(MARKER));

    // A hostile 200 body is still decoded as JSON (it is the API's wire, not the editor's).
    let fake = fake_api(vec![(
        CM_PATH,
        raw_reply("200 OK", format!("kind: {MARKER}\n").into_bytes()),
    )]);
    let err = view_manifest(&conn_for(fake.port), &cm_ref(), T)
        .await
        .expect_err("not a JSON object");
    assert!(!format!("{err:?}").contains(MARKER));

    let fake = fake_api(vec![(CM_PATH, Reply::Hang)]);
    view_manifest(&conn_for(fake.port), &cm_ref(), Duration::from_millis(300))
        .await
        .expect_err("hang");
}

// ---------------------------------------------------------------------------
// `just it "-E 'test(e2e_kind_manifest_yaml)'"` (K8X_E2E=1; kind + kubectl).
// NOT smoke-checked by the planner (no cluster in the planning environment).
// ---------------------------------------------------------------------------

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

#[tokio::test]
async fn e2e_kind_manifest_yaml_text_edit_apply() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it \"-E 'test(e2e_kind_manifest_yaml)'\"`)");
        return;
    }
    let ns = "k8x-e2e-yaml-text";
    let _ = std::process::Command::new("kubectl")
        .args(["delete", "namespace", ns, "--wait=true", "--ignore-not-found"])
        .output();
    kubectl(&["create", "namespace", ns]);
    kubectl(&[
        "-n",
        ns,
        "create",
        "configmap",
        "app-config",
        "--from-literal=mode=blue",
    ]);
    let conn = Arc::new(
        k8x_kube::client::ClusterConnection::connect(None)
            .await
            .expect("kind cluster reachable via KUBECONFIG set by `just it`"),
    );
    let target = ResourceRef {
        namespace: Some(ns.to_owned()),
        ..cm_ref()
    };
    let view = view_manifest(&conn, &target, Duration::from_secs(15))
        .await
        .expect("view");
    assert_eq!(view.format, ManifestFormat::Yaml);
    assert_yaml_shape(&view.text);
    // Edit the YAML TEXT the way a person does: insert a line under `data:`.
    assert!(view.text.contains("data:\n"), "{}", view.text);
    let edited = view
        .text
        .replacen("data:\n", "data:\n  extra: from-yaml-text\n", 1);
    let session = ManifestSession::new();
    let owner = ManifestOwner {
        window_label: "main".to_owned(),
        cluster_id: "kind".to_owned(),
    };
    let request = ManifestDryRunRequest {
        cluster_id: "kind".to_owned(),
        target: target.clone(),
        text: edited,
        force: false,
    };
    let outcome = session
        .dry_run(&conn, owner, &request, Duration::from_secs(15))
        .await
        .expect("dry-run");
    let DryRunOutcome::Ready {
        ticket_id,
        result,
        format,
        changed: true,
        ..
    } = &outcome
    else {
        panic!("expected a changed Ready, got {outcome:?}");
    };
    assert_eq!(*format, ManifestFormat::Yaml);
    assert_eq!(parsed(result)["data"]["extra"], json!("from-yaml-text"));
    let applied = session
        .apply(
            &conn,
            "main",
            &ManifestApplyRequest {
                cluster_id: "kind".to_owned(),
                ticket_id: ticket_id.clone(),
            },
            Duration::from_secs(15),
        )
        .await
        .expect("apply");
    assert!(
        matches!(
            applied,
            ApplyOutcome::Applied {
                format: ManifestFormat::Yaml,
                ..
            }
        ),
        "{applied:?}"
    );
    assert_eq!(
        kubectl(&[
            "-n",
            ns,
            "get",
            "configmap",
            "app-config",
            "-o",
            "jsonpath={.data.extra}"
        ]),
        "from-yaml-text"
    );
    let _ = std::process::Command::new("kubectl")
        .args(["delete", "namespace", ns, "--wait=false", "--ignore-not-found"])
        .output();
}

// ---------------------------------------------------------------------------
// Spec-owner ruling (Zone B security review round 1): linear sentinel prefix
// (H1) and non-finite numbers (L1). Additions only.
// ---------------------------------------------------------------------------

/// Run `work` on its own thread and fail (instead of hanging) when it does not
/// finish within `limit`. Returns the result and the elapsed wall time.
fn finishes_within<T: Send + 'static>(
    limit: Duration,
    work: impl FnOnce() -> T + Send + 'static,
) -> (T, Duration) {
    let (tx, rx) = std::sync::mpsc::channel();
    let started = Instant::now();
    std::thread::spawn(move || {
        let _ = tx.send(work());
    });
    let out = rx
        .recv_timeout(limit)
        .unwrap_or_else(|_| panic!("render did not finish within {limit:?} (quadratic sentinel scan?)"));
    (out, started.elapsed())
}

fn sentinel_lookalike() -> String {
    format!("k8x-esc-{}", "x".repeat(1_000_000))
}

#[test]
fn view_render_of_a_sentinel_lookalike_value_is_linear() {
    let payload = sentinel_lookalike();
    let mut live = live_cm("blue");
    live["data"]["payload"] = json!(payload);
    let mut shown = shown_cm("blue");
    shown["data"]["payload"] = json!(payload);
    let fake = fake_api(vec![(CM_PATH, json_reply("200 OK", &live))]);
    let port = fake.port;
    let (view, elapsed) = finishes_within(Duration::from_secs(20), move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");
        let started = Instant::now();
        let view = rt
            .block_on(async { view_manifest(&conn_for(port), &cm_ref(), T).await })
            .expect("view");
        (view, started.elapsed())
    })
    .0;
    assert!(elapsed < Duration::from_secs(1), "view render took {elapsed:?}");
    assert_eq!(view.format, ManifestFormat::Yaml);
    assert_eq!(parsed(&view.text), shown, "lookalike value round-trips");
}

#[test]
fn flagged_key_plus_sentinel_lookalike_still_round_trips() {
    let payload = sentinel_lookalike();
    let v = json!({
        "apiVersion": "v1", "kind": "ConfigMap",
        "metadata": { "name": "x" },
        "data": { "evil\u{202E}key": "v", "payload": payload, "k8x-esc-0": "looks like a sentinel" }
    });
    let expected = v.clone();
    let (text, elapsed) = finishes_within(Duration::from_secs(20), move || {
        render_manifest(&v).expect("render")
    });
    assert!(elapsed < Duration::from_secs(1), "render took {elapsed:?}");
    assert!(!text.contains('\u{202E}'), "flagged char must not appear raw");
    let esc = format!("{}u202e", '\\');
    assert!(text.to_ascii_lowercase().contains(&esc), "escape must be visible");
    assert_eq!(parsed(&text), expected, "sentinel replacement is lossless");
}

#[test]
fn flagged_string_inside_a_sequence_is_double_quoted_and_escaped() {
    let v = json!({
        "apiVersion": "v1", "kind": "ConfigMap",
        "metadata": { "name": "x" },
        "data": { "list": ["plain", "a\u{202E}b", ["nested\u{2066}x"]] }
    });
    let text = render_manifest(&v).expect("render");
    for c in ['\u{202E}', '\u{2066}'] {
        assert!(!text.contains(c), "{c:?} must never appear raw:\n{text}");
    }
    let lower = text.to_ascii_lowercase();
    let (first, second) = (
        format!("\"a{}u202eb\"", '\\'),
        format!("\"nested{}u2066x\"", '\\'),
    );
    assert!(lower.contains(&first), "double-quoted escape expected:\n{text}");
    assert!(lower.contains(&second), "double-quoted escape expected:\n{text}");
    assert_eq!(parsed(&text), v);
}

#[tokio::test]
async fn non_finite_yaml_numbers_are_rejected_with_a_static_message() {
    for bad in [".nan", ".inf", "-.inf", "1e400"] {
        let text = format!(
            "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: app-config\ndata: {{}}\nspec:\n  ratio: {bad}\n"
        );
        // Positive control: the same shape with a finite number parses.
        let ok = text.replace(bad, "1.5");
        assert!(parse_manifest_text(&ok).is_ok(), "control must parse: {ok}");

        let msg = rejected(&text);
        assert!(
            msg.contains("number out of range"),
            "static message for {bad}: {msg}"
        );
        assert!(!msg.contains(bad), "input must not be echoed for {bad}: {msg}");
        assert!(!msg.contains("null"), "{msg}");

        let fake = fake_api(vec![]);
        let conn = arc_conn(fake.port);
        let session = ManifestSession::new();
        let owner = ManifestOwner {
            window_label: "w1".to_owned(),
            cluster_id: "kind".to_owned(),
        };
        let request = ManifestDryRunRequest {
            cluster_id: "kind".to_owned(),
            target: cm_ref(),
            text,
            force: false,
        };
        let err = session
            .dry_run(&conn, owner, &request, T)
            .await
            .expect_err("non-finite number must be rejected");
        let msg = invalid_msg(err);
        assert!(msg.contains("number out of range"), "{bad}: {msg}");
        assert!(!msg.contains(bad), "{bad}: {msg}");
        assert!(fake.seen().is_empty(), "{bad}: no request may reach the API");
    }
}
