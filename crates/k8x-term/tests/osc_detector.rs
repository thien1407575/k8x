//! CS-30-1 acceptance tests — OSC 133/633 scanner + command detector
//! (openspec/changes/cs-30-terminal-ui/design.md §3.2, feature.md B1/B2/B8–B10).
//! Planner-owned — READ-ONLY for implementers. Pure byte-in / event-out; no PTY.

use k8x_intent::{NsScope, Verb};
use k8x_term::detector::{CommandDetector, DetectorEvent};
use k8x_term::osc::{
    MAX_OSC_PAYLOAD, Mark, NONCE_MAX_LEN, NONCE_MIN_LEN, NonceError, OscScanner, valid_nonce,
};

const NONCE: &str = "k8xTestNonce0123456789abcdef";

/// `ESC ] <ps> ; <body> ; n=<nonce> BEL`
fn mark(ps: &str, body: &str) -> Vec<u8> {
    format!("\x1b]{ps};{body};n={NONCE}\x07").into_bytes()
}

/// A shell prompt cycle up to the start of the command's output:
/// A, B, E(escaped command line), C.
fn command(line: &str) -> Vec<u8> {
    let escaped = line.replace('\\', "\\\\").replace(';', "\\x3b");
    let mut bytes = mark("133", "A");
    bytes.extend(mark("133", "B"));
    bytes.extend(mark("633", &format!("E;{escaped}")));
    bytes.extend(mark("133", "C"));
    bytes
}

fn finish(code: i32) -> Vec<u8> {
    mark("133", &format!("D;{code}"))
}

fn scanner() -> OscScanner {
    OscScanner::new(NONCE).expect("valid nonce")
}

fn detector() -> CommandDetector {
    CommandDetector::new(NONCE).expect("valid nonce")
}

// ---------------------------------------------------------------------------
// Nonce
// ---------------------------------------------------------------------------

#[test]
fn nonce_validation() {
    assert!(valid_nonce(&"a".repeat(NONCE_MIN_LEN)));
    assert!(valid_nonce(&"Z9".repeat(NONCE_MAX_LEN / 2)));
    assert!(!valid_nonce(&"a".repeat(NONCE_MIN_LEN - 1)));
    assert!(!valid_nonce(&"a".repeat(NONCE_MAX_LEN + 1)));
    assert!(!valid_nonce(""));
    assert!(!valid_nonce("abcdefghijklmno-"));
    assert!(!valid_nonce("abcdefghijklmno;"));
    assert!(!valid_nonce("abcdefghijklmn\u{e9}o"));
    assert_eq!(OscScanner::new("short").err(), Some(NonceError));
    assert_eq!(CommandDetector::new("short").err(), Some(NonceError));
    assert!(OscScanner::new(NONCE).is_ok());
}

#[test]
fn debug_never_prints_nonce() {
    let mut s = scanner();
    let _ = s.feed(b"\x1b]133;A;n=partial");
    assert!(!format!("{s:?}").contains(NONCE));
    assert!(!format!("{s:?}").contains("partial"));
    let d = detector();
    assert!(!format!("{d:?}").contains(NONCE));
}

// ---------------------------------------------------------------------------
// Scanner
// ---------------------------------------------------------------------------

#[test]
fn scanner_parses_every_mark_kind() {
    let mut s = scanner();
    let mut bytes = Vec::new();
    bytes.extend(mark("133", "A"));
    bytes.extend(mark("133", "B"));
    bytes.extend(mark("633", "E;kubectl get pods -n checkout"));
    bytes.extend(mark("133", "C"));
    bytes.extend(mark("133", "D;0"));
    bytes.extend(mark("133", "D;130"));
    bytes.extend(mark("133", "D;-1"));
    bytes.extend(mark("133", "D"));
    assert_eq!(
        s.feed(&bytes),
        vec![
            Mark::PromptStart,
            Mark::InputStart,
            Mark::CommandLine("kubectl get pods -n checkout".to_owned()),
            Mark::OutputStart,
            Mark::CommandFinished { exit_code: Some(0) },
            Mark::CommandFinished { exit_code: Some(130) },
            Mark::CommandFinished { exit_code: Some(-1) },
            Mark::CommandFinished { exit_code: None },
        ]
    );
    assert_eq!(s.dropped_marks(), 0);
}

#[test]
fn st_terminator_is_accepted() {
    let mut s = scanner();
    let bytes = format!("\x1b]133;A;n={NONCE}\x1b\\").into_bytes();
    assert_eq!(s.feed(&bytes), vec![Mark::PromptStart]);
}

#[test]
fn marks_inside_normal_output_are_found() {
    let mut s = scanner();
    let mut bytes = b"hello\r\n\x1b[31mred\x1b[0m".to_vec();
    bytes.extend(mark("133", "A"));
    bytes.extend(b"world\r\n");
    assert_eq!(s.feed(&bytes), vec![Mark::PromptStart]);
}

#[test]
fn forged_marks_without_the_nonce_are_dropped() {
    let mut s = scanner();
    let forged: [&[u8]; 4] = [
        b"\x1b]133;A\x07",
        b"\x1b]133;D;0\x07",
        b"\x1b]633;E;kubectl get pods\x07",
        b"\x1b]133;C;n=\x07",
    ];
    for f in forged {
        assert!(s.feed(f).is_empty(), "{f:?}");
    }
    assert_eq!(s.dropped_marks(), 4);
    // the scanner still works afterwards
    assert_eq!(s.feed(&mark("133", "A")), vec![Mark::PromptStart]);
}

#[test]
fn wrong_nonce_is_dropped() {
    let mut s = scanner();
    let off_by_one = NONCE.replace("Nonce", "Nonse");
    let longer = format!("{NONCE}x");
    let shorter = &NONCE[..NONCE.len() - 1];
    for n in [off_by_one.as_str(), longer.as_str(), shorter] {
        let bytes = format!("\x1b]133;A;n={n}\x07").into_bytes();
        assert!(s.feed(&bytes).is_empty(), "{n}");
    }
    assert_eq!(s.dropped_marks(), 3);
}

#[test]
fn command_line_unescaping_and_validation() {
    let mut s = scanner();
    // `;` as \x3b and a literal backslash as \\
    assert_eq!(
        s.feed(&mark("633", "E;kubectl get pods -n x\\x3b y\\\\z")),
        vec![Mark::CommandLine("kubectl get pods -n x; y\\z".to_owned())]
    );
    // TAB is allowed
    assert_eq!(
        s.feed(&mark("633", "E;kubectl\\x09get pods")),
        vec![Mark::CommandLine("kubectl\tget pods".to_owned())]
    );
    // other C0 controls, invalid UTF-8 and broken escapes are dropped
    for body in ["E;a\\x01b", "E;a\\xffb", "E;a\\xZZb", "E;a\\x4"] {
        assert!(s.feed(&mark("633", body)).is_empty(), "{body}");
    }
    assert_eq!(s.dropped_marks(), 4);
    // length cap: 2048 bytes ok, 2049 dropped
    let ok = "a".repeat(2048);
    let too_long = "a".repeat(2049);
    assert_eq!(
        s.feed(&mark("633", &format!("E;{ok}"))),
        vec![Mark::CommandLine(ok)]
    );
    assert!(s.feed(&mark("633", &format!("E;{too_long}"))).is_empty());
}

#[test]
fn exit_codes_are_parsed_strictly() {
    let mut s = scanner();
    assert!(s.feed(&mark("133", "D;abc")).is_empty());
    assert!(s.feed(&mark("133", "D;99999999999")).is_empty());
    assert!(s.feed(&mark("133", "D;1;2")).is_empty());
    assert_eq!(s.dropped_marks(), 3);
}

#[test]
fn other_escape_sequences_are_ignored_silently() {
    let mut s = scanner();
    let mut bytes = Vec::new();
    bytes.extend(b"\x1b]0;my title\x07");
    bytes.extend(b"\x1b]7;file:///home/x\x1b\\");
    bytes.extend(b"\x1b]8;;http://example.test\x1b\\link\x1b]8;;\x1b\\");
    bytes.extend(b"\x1b]1337;SetUserVar=a=b\x07");
    bytes.extend(b"\x1b[31mred\x1b[0m \x1b[?1049h \x1bc \x1b");
    assert!(s.feed(&bytes).is_empty());
    assert_eq!(s.dropped_marks(), 0);
}

#[test]
fn overlong_osc_is_dropped_and_scanner_recovers() {
    let mut s = scanner();
    assert!(s.feed(b"\x1b]133;A;").is_empty());
    for _ in 0..40 {
        assert!(s.feed(&[b'a'; 1000]).is_empty());
        assert!(
            s.pending_bytes() <= MAX_OSC_PAYLOAD,
            "pending {}",
            s.pending_bytes()
        );
    }
    // a new sequence (ESC) ends the discarded one and is parsed normally
    assert_eq!(s.feed(&mark("133", "A")), vec![Mark::PromptStart]);
    assert!(s.pending_bytes() <= MAX_OSC_PAYLOAD);
}

#[test]
fn unterminated_osc_is_aborted_by_the_next_escape() {
    let mut s = scanner();
    let mut bytes = b"\x1b]133;D;0".to_vec(); // never terminated
    bytes.extend(mark("133", "A"));
    assert_eq!(s.feed(&bytes), vec![Mark::PromptStart]);
}

fn stream() -> Vec<u8> {
    let mut bytes = b"prompt> ".to_vec();
    bytes.extend(command("kubectl get pods -n checkout"));
    bytes.extend(b"NAME  READY\r\nweb-1 1/1\r\n\x1b[32mok\x1b[0m\r\n");
    bytes.extend(finish(0));
    bytes
}

#[test]
fn marks_are_identical_for_every_split_point() {
    let bytes = stream();
    let expected = scanner().feed(&bytes);
    assert_eq!(expected.len(), 5, "A B E C D: {expected:?}");
    for split in 0..=bytes.len() {
        let mut s = scanner();
        let mut got = s.feed(&bytes[..split]);
        got.extend(s.feed(&bytes[split..]));
        assert_eq!(got, expected, "split at {split}");
    }
    // one byte at a time
    let mut s = scanner();
    let mut got = Vec::new();
    for b in &bytes {
        got.extend(s.feed(std::slice::from_ref(b)));
    }
    assert_eq!(got, expected);
}

/// Deterministic xorshift byte generator biased towards escape syntax.
fn arbitrary_bytes(seed: u64, len: usize) -> Vec<u8> {
    let alphabet: &[u8] = b"\x1b\x1b]]\\;;=0123456789ABCDEnx\x07\r\n abc\xff\xc3";
    let mut state = seed;
    (0..len)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            if state.is_multiple_of(4) {
                (state >> 8) as u8
            } else {
                alphabet[(state >> 16) as usize % alphabet.len()]
            }
        })
        .collect()
}

#[test]
fn scanner_never_panics_on_arbitrary_bytes() {
    let mut s = scanner();
    let bytes = arbitrary_bytes(0x9E37_79B9_7F4A_7C15, 300_000);
    let mut i = 0;
    let mut step = 1;
    while i < bytes.len() {
        let end = (i + step).min(bytes.len());
        let _ = s.feed(&bytes[i..end]);
        assert!(s.pending_bytes() <= MAX_OSC_PAYLOAD);
        i = end;
        step = step % 37 + 1;
    }
}

// ---------------------------------------------------------------------------
// Detector
// ---------------------------------------------------------------------------

#[test]
fn detector_emits_started_for_a_trusted_navigation_command() {
    let mut d = detector();
    let events = d.feed(&command("kubectl get pods -n checkout"));
    assert_eq!(events.len(), 1, "{events:?}");
    let DetectorEvent::Started { id, intent } = &events[0] else {
        panic!("expected Started, got {:?}", events[0]);
    };
    assert_eq!(*id, 1);
    assert_eq!(intent.verb, Verb::Get);
    assert_eq!(intent.resource, "pods");
    assert_eq!(intent.namespace, NsScope::Named("checkout".to_owned()));

    assert_eq!(
        d.feed(&finish(0)),
        vec![DetectorEvent::Finished {
            id: 1,
            exit_code: Some(0)
        }]
    );
}

#[test]
fn ids_increase_per_navigation_command() {
    let mut d = detector();
    let mut ids = Vec::new();
    for line in [
        "kubectl get pods",
        "kubectl describe deploy/api",
        "kubectl logs -f web-1",
    ] {
        for e in d.feed(&command(line)) {
            if let DetectorEvent::Started { id, .. } = e {
                ids.push(id);
            }
        }
        let fin = d.feed(&finish(0));
        assert_eq!(fin.len(), 1);
    }
    assert_eq!(ids, vec![1, 2, 3]);
}

#[test]
fn unsupported_and_other_programs_emit_nothing() {
    let mut d = detector();
    for line in [
        "kubectl delete pod web-1",
        "kubectl --context prod get pods",
        "KUBECONFIG=/x kubectl get pods",
        "helm list",
        "ls -la",
        "kubectl get pods; ls",
    ] {
        assert!(d.feed(&command(line)).is_empty(), "{line}");
        assert!(d.feed(&finish(0)).is_empty(), "finish of {line}");
    }
}

#[test]
fn detector_ignores_forged_command_line() {
    let mut d = detector();
    // A forged E (no nonce) cannot become the command that the real C starts.
    let mut bytes = mark("133", "A");
    bytes.extend(b"\x1b]633;E;kubectl get pods\x07");
    bytes.extend(mark("133", "C"));
    assert!(d.feed(&bytes).is_empty());
    assert!(d.dropped_marks() >= 1);

    // A fully forged cycle produces nothing at all.
    let forged = b"\x1b]133;A\x07\x1b]633;E;kubectl get pods\x07\x1b]133;C\x07\x1b]133;D;0\x07";
    assert!(d.feed(forged).is_empty());
}

#[test]
fn finished_and_output_start_without_a_command_are_ignored() {
    let mut d = detector();
    assert!(d.feed(&finish(0)).is_empty());
    assert!(d.feed(&mark("133", "C")).is_empty());
    assert!(d.feed(&finish(1)).is_empty());
}

#[test]
fn latest_command_line_wins_and_prompt_start_clears_it() {
    let mut d = detector();
    let mut bytes = mark("633", "E;kubectl get pods");
    bytes.extend(mark("633", "E;kubectl get services"));
    bytes.extend(mark("133", "C"));
    let events = d.feed(&bytes);
    let [DetectorEvent::Started { intent, .. }] = events.as_slice() else {
        panic!("expected one Started, got {events:?}");
    };
    assert_eq!(intent.resource, "services");
    let _ = d.feed(&finish(0));

    let mut cleared = mark("633", "E;kubectl get pods");
    cleared.extend(mark("133", "A"));
    cleared.extend(mark("133", "C"));
    assert!(d.feed(&cleared).is_empty());
}

#[test]
fn detector_events_are_identical_for_every_split_point() {
    let bytes = stream();
    let expected = detector().feed(&bytes);
    assert_eq!(expected.len(), 2, "{expected:?}");
    for split in 0..=bytes.len() {
        let mut d = detector();
        let mut got = d.feed(&bytes[..split]);
        got.extend(d.feed(&bytes[split..]));
        assert_eq!(got, expected, "split at {split}");
    }
}

#[test]
fn detector_never_panics_on_arbitrary_bytes() {
    let mut d = detector();
    let bytes = arbitrary_bytes(0xD1B5_4A32_D192_ED03, 300_000);
    for chunk in bytes.chunks(97) {
        let _ = d.feed(chunk);
    }
    // still functional after the noise
    let events = d.feed(&command("kubectl get pods"));
    assert_eq!(events.len(), 1, "{events:?}");
}
