//! CS-24 slice 24-0 — `secret_reveal` leak / audit / throttle acceptance
//! (Zone A; openspec/changes/cs-24-config-secret-data/{design.md,tasks.md}).
//!
//! `k8x-app` has no test targets (tauri#14580): the pure parts live in
//! `k8x_core::redact` (audit record, outcome, throttle, key rule) and in
//! `k8x_app_lib::secret_reveal` (wire DTO, target validation, classification),
//! and the command glue is pinned by a source-lint guard (same technique as
//! `window_f1_guard.rs`).
//!
//! Marker: `K8X-LEAK-MARKER-xyz` stands in for a Secret value; it must never
//! appear in `Debug`, audit text, `IpcError` or tracing fields.

use std::time::{Duration, Instant};

use k8x_app_lib::ipc_error::IpcError;
use k8x_app_lib::secret_reveal::outcome_of_error;
use k8x_app_lib::secret_reveal::{SecretReveal, SecretValue, classify_secret_bytes, validate_reveal_target};
use k8x_core::redact::AUDIT_INVALID_FIELD;
use k8x_core::redact::{RevealLimiter, SlotDecision};
use k8x_core::redact::{
    RevealOutcome, RevealThrottle, SECRET_REVEAL_MAX_BYTES, SECRET_REVEAL_THROTTLE_LIMIT,
    SECRET_REVEAL_THROTTLE_WINDOW, SecretAuditRecord, is_valid_secret_key,
};
use k8x_kube::manifest::ResourceRef;

const MARKER: &str = "K8X-LEAK-MARKER-xyz";

fn secret_ref(ns: &str, name: &str) -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "secrets".to_owned(),
        namespace: Some(ns.to_owned()),
        name: name.to_owned(),
    }
}

fn ipc_text(err: &IpcError) -> String {
    format!("{err:?} {}", serde_json::to_string(err).unwrap_or_default())
}

// ---- wire DTO ------------------------------------------------------------------

#[test]
fn text_reveal_debug_never_prints_the_value() {
    let reveal = classify_secret_bytes(MARKER.as_bytes().to_vec());
    let dbg = format!("{reveal:?} {reveal:#?}");
    assert!(!dbg.contains(MARKER), "Debug leaked the value: {dbg}");
    assert!(
        dbg.contains("redacted"),
        "Debug should say the value is redacted: {dbg}"
    );
    let value = SecretValue::from(MARKER.to_owned());
    assert!(!format!("{value:?}").contains(MARKER));
}

#[test]
fn text_reveal_wire_shape_is_camel_case_tagged() {
    let reveal = classify_secret_bytes(MARKER.as_bytes().to_vec());
    let json = serde_json::to_value(&reveal).unwrap();
    assert_eq!(
        json,
        serde_json::json!({ "type": "text", "value": MARKER, "byteLen": MARKER.len() })
    );
}

#[test]
fn binary_value_carries_length_only() {
    let mut bytes = MARKER.as_bytes().to_vec();
    bytes.push(0xFF); // invalid UTF-8
    let len = bytes.len();
    let reveal = classify_secret_bytes(bytes);
    assert!(matches!(reveal, SecretReveal::Binary { byte_len } if byte_len as usize == len));
    let json = serde_json::to_string(&reveal).unwrap();
    assert_eq!(json, format!(r#"{{"type":"binary","byteLen":{len}}}"#));
    assert!(!json.contains(MARKER) && !format!("{reveal:?}").contains(MARKER));
}

#[test]
fn value_over_cap_is_too_large_without_value() {
    let mut big = MARKER
        .repeat(SECRET_REVEAL_MAX_BYTES / MARKER.len() + 1)
        .into_bytes();
    big.truncate(SECRET_REVEAL_MAX_BYTES + 1);
    let reveal = classify_secret_bytes(big);
    assert!(matches!(
        reveal,
        SecretReveal::TooLarge { byte_len } if byte_len as usize == SECRET_REVEAL_MAX_BYTES + 1
    ));
    let json = serde_json::to_string(&reveal).unwrap();
    assert!(!json.contains(MARKER), "tooLarge must not carry the value");
    assert_eq!(SECRET_REVEAL_MAX_BYTES, 64 * 1024);
}

#[test]
fn value_exactly_at_cap_is_revealed() {
    let at_cap = vec![b'a'; SECRET_REVEAL_MAX_BYTES];
    assert!(matches!(
        classify_secret_bytes(at_cap),
        SecretReveal::Text { byte_len, .. } if byte_len as usize == SECRET_REVEAL_MAX_BYTES
    ));
}

#[test]
fn outcome_of_a_reveal_matches_its_variant() {
    assert_eq!(
        classify_secret_bytes(b"x".to_vec()).outcome(),
        RevealOutcome::Revealed
    );
    assert_eq!(classify_secret_bytes(vec![0xFF]).outcome(), RevealOutcome::Binary);
    assert_eq!(
        classify_secret_bytes(vec![b'a'; SECRET_REVEAL_MAX_BYTES + 1]).outcome(),
        RevealOutcome::TooLarge
    );
    assert_eq!(classify_secret_bytes(b"abc".to_vec()).byte_len(), 3);
}

// ---- target / key validation (0 requests: pure, before any lookup) ----------------

#[test]
fn only_namespaced_core_v1_secrets_are_accepted() {
    assert!(validate_reveal_target(&secret_ref("default", "db"), "password").is_ok());
    let mut cm = secret_ref("default", "db");
    cm.resource = "configmaps".to_owned();
    let mut grouped = secret_ref("default", "db");
    grouped.group = "apps".to_owned();
    let mut v2 = secret_ref("default", "db");
    v2.version = "v2".to_owned();
    let mut cluster_scoped = secret_ref("default", "db");
    cluster_scoped.namespace = None;
    let mut bad_ns = secret_ref("default", "db");
    bad_ns.namespace = Some("Default/../x".to_owned());
    let mut bad_name = secret_ref("default", "db");
    bad_name.name = "a/b".to_owned();
    for target in [cm, grouped, v2, cluster_scoped, bad_ns, bad_name] {
        let err = validate_reveal_target(&target, "password").expect_err("must be rejected");
        assert!(matches!(err, IpcError::Invalid { .. }), "{target:?} -> {err:?}");
    }
}

#[test]
fn invalid_keys_are_rejected_without_echo() {
    for key in [
        "",
        ".",
        "..",
        "..hidden",
        "a/b",
        "a b",
        "k\u{202e}ey",
        "k\nk",
        "%2e",
        &"k".repeat(254),
        &format!("{MARKER}\u{0}"),
    ] {
        assert!(!is_valid_secret_key(key), "{key:?} must be invalid");
        let err = validate_reveal_target(&secret_ref("default", "db"), key).expect_err("rejected");
        assert!(matches!(err, IpcError::Invalid { .. }));
        let text = ipc_text(&err);
        assert!(!text.contains(MARKER), "key echoed in error: {text}");
    }
    for key in [
        "password",
        "tls.crt",
        ".dockerconfigjson",
        "A-b_c.9",
        &"k".repeat(253),
    ] {
        assert!(is_valid_secret_key(key), "{key:?} must be valid");
    }
}

// ---- outcome mapping -------------------------------------------------------------

#[test]
fn outcome_tokens_and_http_mapping() {
    assert_eq!(RevealOutcome::from_http_status(403), RevealOutcome::Forbidden);
    assert_eq!(RevealOutcome::from_http_status(404), RevealOutcome::NotFound);
    assert_eq!(RevealOutcome::from_http_status(500), RevealOutcome::Failed);
    assert_eq!(RevealOutcome::from_http_status(401), RevealOutcome::Failed);
    let all = [
        (RevealOutcome::Revealed, "revealed"),
        (RevealOutcome::Binary, "binary"),
        (RevealOutcome::TooLarge, "tooLarge"),
        (RevealOutcome::NotFound, "notFound"),
        (RevealOutcome::Forbidden, "forbidden"),
        (RevealOutcome::Invalid, "invalid"),
        (RevealOutcome::Throttled, "throttled"),
        (RevealOutcome::Failed, "failed"),
    ];
    for (outcome, token) in all {
        assert_eq!(outcome.as_str(), token);
    }
}

// ---- audit record ----------------------------------------------------------------

#[test]
fn audit_record_names_the_key_but_has_no_value_field() {
    let rec = SecretAuditRecord {
        window: "main",
        cluster: "kind-k8x",
        namespace: "default",
        name: "db",
        key: "password",
        outcome: RevealOutcome::Revealed,
        byte_len: Some(19),
    };
    let line = rec.to_string();
    assert_eq!(
        line,
        r#"secret_reveal window="main" cluster="kind-k8x" namespace="default" name="db" key="password" outcome=revealed bytes=19"#
    );
    assert!(!line.contains(MARKER));
    assert!(!format!("{rec:?}").contains(MARKER));
}

#[test]
fn audit_record_without_length_and_hostile_fields_is_escaped_and_bounded() {
    let hostile = format!("x\"\n\u{1b}[31m\u{202e}{}", "y".repeat(600));
    let rec = SecretAuditRecord {
        window: "main",
        cluster: &hostile,
        namespace: &hostile,
        name: &hostile,
        key: &hostile,
        outcome: RevealOutcome::Invalid,
        byte_len: None,
    };
    let line = rec.to_string();
    assert!(line.ends_with("outcome=invalid bytes=-"), "{line}");
    assert!(!line.contains('\n') && !line.contains('\u{1b}') && !line.contains('\u{202e}'));
    // each field: escaped (quote, newline, ESC, bidi), at most 253 input chars kept
    assert!(line.contains(r#"cluster="x\"\n\u{1b}[31m\u{202e}yyy"#), "{line}");
    assert!(
        line.len() < 4 * (253 * 10 + 16) + 128,
        "audit line unbounded: {}",
        line.len()
    );
    for field in rec.fields() {
        assert!(field.chars().count() <= 253 * 10, "field unbounded");
        assert!(
            field.chars().all(|c| (' '..='~').contains(&c)),
            "non-printable: {field:?}"
        );
    }
}

/// M-3 / R-24-0-j: renderer-controlled target fields (namespace, name, key)
/// cannot inflate a durable audit line — an invalid or throttled attempt with
/// maximal hostile fields (non-ASCII, control, bidi, quotes) stays small, so a
/// hostile renderer cannot rotate earlier `revealed` records out cheaply.
#[test]
fn hostile_target_fields_cannot_inflate_the_audit_json_line() {
    let worst_char = "\u{10ffff}\u{1b}\u{202e}\"\\\n";
    let hostile = worst_char.repeat(2_000);
    let long = "a".repeat(254);
    for outcome in [RevealOutcome::Invalid, RevealOutcome::Throttled] {
        let rec = SecretAuditRecord {
            window: "cw-999999999",
            cluster: "",
            namespace: &hostile,
            name: &hostile,
            key: &hostile,
            outcome,
            byte_len: None,
        };
        let line = rec.json_line(u64::MAX, Some(u64::MAX));
        // measured: 218 bytes with the widest numbers
        assert!(line.len() <= 256, "{} bytes: {line}", line.len());
        let [_, _, namespace, name, key] = rec.fields();
        for field in [namespace, name, key] {
            assert_eq!(field, AUDIT_INVALID_FIELD);
        }
        // value-shaped but over-long fields are refused as well
        let rec = SecretAuditRecord {
            namespace: &long[..64],
            name: &long,
            key: &long,
            ..rec
        };
        assert!(rec.json_line(u64::MAX, Some(u64::MAX)).len() <= 256);
        assert!(rec.fields()[2..].iter().all(|f| f == AUDIT_INVALID_FIELD));
    }
}

/// M-3 / R-24-0-j: the largest line a renderer can force with VALID shapes
/// (namespace 63, name 253, key 253; cluster = the user's own 253-char ASCII
/// context name; widest numbers). This number feeds the retention bound in
/// 03-security.md / ipc-contract.md §6.3 / tasks.md (R-24-0-j).
#[test]
fn largest_valid_audit_json_line_is_bounded() {
    let ns = "n".repeat(63);
    let name = "a".repeat(253);
    let key = "k".repeat(253);
    let cluster = "c".repeat(253);
    let rec = SecretAuditRecord {
        window: "cw-999999999",
        cluster: &cluster,
        namespace: &ns,
        name: &name,
        key: &key,
        outcome: RevealOutcome::TooLarge,
        byte_len: Some(u32::MAX),
    };
    let line = rec.json_line(u64::MAX, Some(u64::MAX));
    let [_, _, f_ns, f_name, f_key] = rec.fields();
    assert_eq!(
        [f_ns, f_name, f_key],
        [ns.clone(), name.clone(), key.clone()],
        "valid shapes are kept verbatim"
    );
    // measured: exactly 1_020 bytes (+1 newline in the file)
    assert!(line.len() <= 1_020, "{} bytes", line.len());

    // Worst case: the user's own context name is 253 supplementary-plane
    // chars (escaped `\u{10ffff}`, JSON-escaped backslash = 11 bytes each).
    // Not renderer-chosen, but it bounds the documented retention.
    let cluster = "\u{10ffff}".repeat(253);
    let rec = SecretAuditRecord {
        cluster: &cluster,
        ..rec
    };
    let line = rec.json_line(u64::MAX, Some(u64::MAX));
    // measured: exactly 3_550 bytes (+1 newline in the file)
    assert!(line.len() <= 3_550, "{} bytes", line.len());
}

// ---- throttle (OQ-24-11: 30 per window per minute) --------------------------------

#[test]
fn thirty_first_reveal_in_a_minute_is_throttled() {
    assert_eq!(SECRET_REVEAL_THROTTLE_LIMIT, 30);
    assert_eq!(SECRET_REVEAL_THROTTLE_WINDOW, Duration::from_secs(60));
    let mut t = RevealThrottle::new(SECRET_REVEAL_THROTTLE_LIMIT, SECRET_REVEAL_THROTTLE_WINDOW);
    let t0 = Instant::now();
    for i in 0..30 {
        assert!(
            t.try_acquire("main", t0 + Duration::from_millis(i)),
            "call {i} allowed"
        );
    }
    assert!(
        !t.try_acquire("main", t0 + Duration::from_secs(1)),
        "31st throttled"
    );
    assert!(
        !t.try_acquire("main", t0 + Duration::from_secs(59)),
        "still throttled"
    );
    // other windows are independent
    assert!(t.try_acquire("w-2", t0 + Duration::from_secs(1)));
    // the oldest hit leaves the window after 60 s
    assert!(t.try_acquire("main", t0 + Duration::from_secs(60)));
}

#[test]
fn throttled_attempts_do_not_extend_the_window() {
    let mut t = RevealThrottle::new(2, Duration::from_secs(60));
    let t0 = Instant::now();
    assert!(t.try_acquire("main", t0));
    assert!(t.try_acquire("main", t0));
    for s in 1..60 {
        assert!(!t.try_acquire("main", t0 + Duration::from_secs(s)));
    }
    assert!(t.try_acquire("main", t0 + Duration::from_secs(60)));
}

#[test]
fn forget_and_prune_bound_the_buckets() {
    let mut t = RevealThrottle::new(1, Duration::from_secs(60));
    let t0 = Instant::now();
    assert!(t.try_acquire("main", t0));
    assert!(!t.try_acquire("main", t0));
    t.forget("main");
    assert!(t.try_acquire("main", t0), "forget resets the window's bucket");
    for i in 0..100 {
        assert!(t.try_acquire(&format!("w-{i}"), t0));
    }
    assert_eq!(t.len(), 101);
    // any later call prunes every expired bucket (dead labels stay bounded)
    assert!(t.try_acquire("main", t0 + Duration::from_secs(61)));
    assert_eq!(t.len(), 1);
}

#[test]
fn zero_limit_throttles_everything() {
    let mut t = RevealThrottle::new(0, Duration::from_secs(60));
    assert!(!t.try_acquire("main", Instant::now()));
    assert!(t.is_empty());
}

// ---- source guard: tracing in secret_reveal.rs is value-free -----------------------

fn secret_reveal_src() -> String {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("k8x-app")
        .join("src")
        .join("secret_reveal.rs");
    std::fs::read_to_string(path)
        .expect("crates/k8x-app/src/secret_reveal.rs must exist")
        .replace("\r\n", "\n")
}

/// Every `tracing::` macro invocation (text up to the closing `);`).
fn tracing_calls(src: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = src;
    while let Some(at) = rest.find("tracing::") {
        let tail = &rest[at..];
        let end = tail.find(");").map_or(tail.len(), |i| i + 2);
        out.push(tail[..end].to_owned());
        rest = &tail[end..];
    }
    out
}

#[test]
fn tracing_in_secret_reveal_uses_only_value_free_fields() {
    let src = secret_reveal_src();
    let calls = tracing_calls(&src);
    assert!(
        calls.iter().any(|c| c.contains("target: \"k8x::audit\"")),
        "secret_reveal.rs must emit the audit record on target k8x::audit"
    );
    for call in &calls {
        if call.starts_with("tracing::Level") || call.starts_with("tracing::field") {
            continue;
        }
        for banned in [
            "value", "bytes =", "body", "data", "secret =", "decoded", "{:?}", "?err", "%err", "message",
        ] {
            assert!(!call.contains(banned), "tracing call names `{banned}`: {call}");
        }
        for (i, _) in call.match_indices(" = ") {
            let field: String = call[..i]
                .chars()
                .rev()
                .take_while(|c| c.is_alphanumeric() || *c == '_')
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            assert!(
                [
                    "window",
                    "cluster",
                    "namespace",
                    "name",
                    "key",
                    "outcome",
                    "byte_len",
                    // R-24-0-c: count of throttled refusals not audited one by one
                    "suppressed",
                    "target"
                ]
                .contains(&field.as_str()),
                "tracing field `{field}` is not on the value-free allowlist: {call}"
            );
        }
    }
    assert!(!src.contains("println!") && !src.contains("eprintln!") && !src.contains("dbg!"));
}

#[test]
fn secret_reveal_never_derives_debug_on_a_value_holder_or_display() {
    let src = secret_reveal_src();
    assert!(
        !src.contains("impl std::fmt::Display") && !src.contains("impl fmt::Display"),
        "no Display for reveal DTOs"
    );
    assert!(
        !src.contains("Api<Secret>") && !src.contains("k8s_openapi::api::core::v1::Secret"),
        "never hold a typed Secret (its derived Debug prints data)"
    );
}

/// Body of `pub async fn secret_reveal(` up to its closing `\n}\n`.
fn command_body(src: &str) -> String {
    let start = src
        .find("pub async fn secret_reveal(")
        .expect("secret_reveal.rs must define the command");
    let tail = &src[start..];
    let end = tail.find("\n}\n").map_or(tail.len(), |i| i + 3);
    tail[..end].to_owned()
}

/// R-24-0-c: one audit record per attempt. The command has exactly two
/// exits — the throttled refusal (audited by the gate just before it) and
/// the final `result` after the audit call — and every fallible step (`?`)
/// lives inside the one `async { .. }` block whose result is audited.
#[test]
fn command_audits_every_attempt_through_a_single_exit() {
    let body = command_body(&secret_reveal_src());
    assert_eq!(
        body.matches("return ").count(),
        1,
        "only the throttled refusal may return early:\n{body}"
    );
    let throttled = body
        .find("return Err(throttled_error());")
        .expect("throttled refusal returns throttled_error()");
    let first_audit = body.find("audit_secret_reveal(").expect("command audits");
    assert!(
        first_audit < throttled,
        "throttled line is audited before the refusal"
    );
    let block = body
        .find("async {")
        .expect("fallible steps run in one async block");
    let block_end = body[block..]
        .find("\n    .await;")
        .map(|i| block + i)
        .expect("the async block is awaited once");
    let outside = format!("{}{}", &body[..block], &body[block_end..]);
    assert!(
        !outside.contains(")?") && !outside.contains("?;"),
        "no `?` outside the audited block:\n{outside}"
    );
    let last_audit = body.rfind("audit_secret_reveal(").expect("final audit");
    assert!(last_audit > block_end, "final audit follows the reveal block");
    assert!(
        body.trim_end().ends_with("result\n}"),
        "the command returns the audited result last:\n{body}"
    );
    assert!(
        body.find("take_reveal_slot(").expect("throttle") < block,
        "throttle runs before validation"
    );
}

// ---- M-2 (Fable review): pure limiter + error classification ---------------

#[test]
fn limiter_throttles_audits_once_then_reports_pending_on_next_allow() {
    let mut lim = RevealLimiter::new(SECRET_REVEAL_THROTTLE_LIMIT, SECRET_REVEAL_THROTTLE_WINDOW);
    let t0 = Instant::now();
    for _ in 0..SECRET_REVEAL_THROTTLE_LIMIT {
        let (d, flushed) = lim.take("w1", t0);
        assert_eq!(d, SlotDecision::Allowed { pending: None });
        assert!(flushed.is_empty());
    }
    // Call 31: throttled, audited now with nothing suppressed yet.
    assert_eq!(lim.take("w1", t0).0, SlotDecision::Throttled { audit: Some(0) });
    // Call 32 (same period): throttled, not audited (counted).
    assert_eq!(lim.take("w1", t0).0, SlotDecision::Throttled { audit: None });
    assert_eq!(lim.take("w1", t0).0, SlotDecision::Throttled { audit: None });
    // First allowed call after the window carries the unreported count.
    let later = t0 + SECRET_REVEAL_THROTTLE_WINDOW + Duration::from_secs(1);
    let (d, _) = lim.take("w1", later);
    assert_eq!(d, SlotDecision::Allowed { pending: Some(2) });
    let (d, _) = lim.take("w1", later);
    assert_eq!(d, SlotDecision::Allowed { pending: None });
}

#[test]
fn limiter_flushes_an_idle_labels_count_exactly_once() {
    let mut lim = RevealLimiter::new(1, SECRET_REVEAL_THROTTLE_WINDOW);
    let t0 = Instant::now();
    assert_eq!(lim.take("idle", t0).0, SlotDecision::Allowed { pending: None });
    assert_eq!(lim.take("idle", t0).0, SlotDecision::Throttled { audit: Some(0) });
    assert_eq!(lim.take("idle", t0).0, SlotDecision::Throttled { audit: None });
    // "idle" never calls again; another window's call prunes and flushes it.
    let later = t0 + SECRET_REVEAL_THROTTLE_WINDOW * 3;
    let (_, flushed) = lim.take("other", later);
    assert_eq!(flushed, vec![("idle".to_owned(), 1)]);
    let (_, flushed) = lim.take("other", later + SECRET_REVEAL_THROTTLE_WINDOW * 3);
    assert!(flushed.is_empty(), "flushed twice: {flushed:?}");
}

#[test]
fn outcome_of_error_maps_the_taxonomy() {
    let s = |m: &str| m.to_owned();
    assert_eq!(
        outcome_of_error(&IpcError::Invalid { message: s("x") }),
        RevealOutcome::Invalid
    );
    let k8s = |code| IpcError::K8s {
        code,
        reason: s("r"),
        hint: s("h"),
    };
    assert_eq!(outcome_of_error(&k8s(403)), RevealOutcome::Forbidden);
    assert_eq!(outcome_of_error(&k8s(404)), RevealOutcome::NotFound);
    assert_eq!(outcome_of_error(&k8s(500)), RevealOutcome::Failed);
    assert_eq!(outcome_of_error(&k8s(401)), RevealOutcome::Failed);
    assert_eq!(
        outcome_of_error(&IpcError::NotFound { message: s("x") }),
        RevealOutcome::Failed
    );
    assert_eq!(
        outcome_of_error(&IpcError::Auth { message: s("x") }),
        RevealOutcome::Failed
    );
    assert_eq!(
        outcome_of_error(&IpcError::Cancelled { message: s("x") }),
        RevealOutcome::Failed
    );
    assert_eq!(
        outcome_of_error(&IpcError::Config {
            path: s("p"),
            message: s("x")
        }),
        RevealOutcome::Failed
    );
}

// ---- R-24-0-f/i: durable sink, fail closed ----------------------------------

#[test]
fn command_fails_closed_when_the_durable_audit_is_not_written() {
    let src = secret_reveal_src();
    let body = command_body(&src);
    let last_audit = body.rfind("audit_secret_reveal(").expect("final audit");
    let gate = body
        .find("if !durable {")
        .expect("the final audit result gates the value");
    let withheld = body
        .find("result = result.and(Err(audit_unavailable_error()));")
        .expect("a failed durable write drops the value");
    assert!(
        last_audit < gate && gate < withheld,
        "fail-closed gate follows the final audit:\n{body}"
    );
    assert!(
        body[..last_audit].trim_end().ends_with("let durable ="),
        "the final audit's result is captured:\n{body}"
    );
    // The audit fn reports the durable sink, not the tracing signal.
    assert!(src.contains("let durable = crate::audit_sink::append_secret_audit(rec, suppressed);"));
}
