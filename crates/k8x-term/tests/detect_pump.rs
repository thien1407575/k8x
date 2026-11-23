//! CS-30 slice 30-2 acceptance (RED) — `DetectionPump`: output split at the
//! `C` mark (D10), byte identity, credit sums, forged marks, M7 at the pump,
//! plus L3 regression pins on the 30-1 scanner. Planner-owned — READ-ONLY.
//!
//! The pure pump is where the Windows/ConPTY-independent behaviour is pinned;
//! the real-PTY wiring is in `detect_session.rs`.

use k8x_term::integration::pump::{DetectionPump, PumpItem};
use k8x_term::osc::{Mark, OscScanner};
use k8x_term::wire::{DetectedIntent, DetectedNs, DetectedVerb, TerminalEvent};

const NONCE: &str = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

fn osc(payload: &str) -> Vec<u8> {
    let mut v = vec![0x1b, b']'];
    v.extend_from_slice(payload.as_bytes());
    v.push(0x07);
    v
}
fn mark(kind: &str) -> Vec<u8> {
    osc(&format!("133;{kind};n={NONCE}"))
}
fn cmd_mark(line: &str) -> Vec<u8> {
    let esc = line.replace('\\', "\\\\").replace(';', "\\x3b");
    osc(&format!("633;E;{esc};n={NONCE}"))
}
fn cat(parts: &[&[u8]]) -> Vec<u8> {
    parts.concat()
}

/// Returns (A + E + B + typed echo, C mark).
fn prompt_and_command(line: &str) -> (Vec<u8>, Vec<u8>) {
    let head = cat(&[&mark("A"), &cmd_mark(line), &mark("B"), b"typed\r\n"]);
    let c = mark("C");
    (head, c)
}

fn output_bytes(items: &[PumpItem]) -> Vec<u8> {
    items
        .iter()
        .filter_map(|i| match i {
            PumpItem::Output(b) => Some(b.as_slice()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .concat()
}

/// Output bytes emitted before the first `Detected`.
fn offset_of_detected(items: &[PumpItem]) -> Option<usize> {
    let mut off = 0;
    for i in items {
        match i {
            PumpItem::Output(b) => off += b.len(),
            PumpItem::Detected { .. } => return Some(off),
            PumpItem::Finished { .. } => {}
        }
    }
    None
}

fn feed_all(chunks: &[&[u8]]) -> (DetectionPump, Vec<PumpItem>) {
    let mut p = DetectionPump::new(NONCE).expect("valid nonce");
    let mut items = Vec::new();
    for c in chunks {
        items.extend(p.feed(c));
    }
    (p, items)
}

fn detected(items: &[PumpItem]) -> Vec<(u32, DetectedIntent)> {
    items
        .iter()
        .filter_map(|i| match i {
            PumpItem::Detected { id, intent } => Some((*id, intent.clone())),
            _ => None,
        })
        .collect()
}
fn finished(items: &[PumpItem]) -> Vec<(u32, Option<i32>)> {
    items
        .iter()
        .filter_map(|i| match i {
            PumpItem::Finished { id, exit_code } => Some((*id, *exit_code)),
            _ => None,
        })
        .collect()
}

#[test]
fn rejects_an_invalid_nonce() {
    assert!(DetectionPump::new("short").is_err());
    assert!(DetectionPump::new("bad nonce bad nonce bad nonce").is_err());
}

#[test]
fn plain_output_passes_through_byte_identical() {
    let data = "héllo wörld \u{1F600}\r\n\x1b[31mred\x1b[0m".as_bytes();
    let (_, items) = feed_all(&[data]);
    assert_eq!(output_bytes(&items), data);
    assert!(detected(&items).is_empty() && finished(&items).is_empty());
}

#[test]
fn detected_command_splits_output_exactly_at_the_c_mark() {
    let (head, c) = prompt_and_command("kubectl get pods -n checkout");
    let rest = b"NAME READY\r\nweb-1 1/1\r\n";
    let d = mark("D");
    let stream = cat(&[b"pre ", &head, &c, rest, &d]);
    let c_end = 4 + head.len() + c.len();

    let (_, items) = feed_all(&[&stream]);
    assert_eq!(output_bytes(&items), stream, "bytes to the UI unchanged");
    assert_eq!(
        offset_of_detected(&items),
        Some(c_end),
        "Detected sits right after the C mark"
    );
    // the split yields real separate Output items around Detected
    let pos = items
        .iter()
        .position(|i| matches!(i, PumpItem::Detected { .. }))
        .expect("detected");
    assert!(pos >= 1, "an Output item precedes Detected");
    assert!(matches!(items.get(pos - 1), Some(PumpItem::Output(b)) if b.ends_with(&c)));
    assert!(matches!(items.get(pos + 1), Some(PumpItem::Output(_))));

    let det = detected(&items);
    assert_eq!(det.len(), 1);
    let (id, intent) = &det[0];
    assert_eq!(*id, 1);
    assert_eq!(intent.verb, DetectedVerb::Get);
    assert_eq!(intent.resource, "pods");
    assert_eq!(
        intent.namespace,
        DetectedNs::Named {
            name: "checkout".into()
        }
    );
    assert_eq!(intent.label, "get pods -n checkout");
}

#[test]
fn chunk_boundaries_do_not_change_events_or_bytes() {
    let (h1, c1) = prompt_and_command("kubectl get pods -n x");
    let (h2, c2) = prompt_and_command("kubectl logs web-1 -f");
    let stream = cat(&[
        &h1,
        &c1,
        b"out1\r\n",
        &osc(&format!("133;D;0;n={NONCE}")),
        &h2,
        &c2,
        b"out2\r\n",
        &osc(&format!("133;D;130;n={NONCE}")),
    ]);
    let (_, whole) = feed_all(&[&stream]);
    let det_whole = detected(&whole);
    assert_eq!(det_whole.len(), 2);

    for size in [1usize, 2, 3, 7, 64] {
        let chunks: Vec<&[u8]> = stream.chunks(size).collect();
        let (_, items) = feed_all(&chunks);
        assert_eq!(output_bytes(&items), stream, "chunk {size}");
        assert_eq!(detected(&items), det_whole, "chunk {size}");
        assert_eq!(finished(&items), finished(&whole), "chunk {size}");
        // Detected is emitted only after every byte of the C mark and before
        // any byte that follows it.
        let first_c_end = h1.len() + c1.len();
        assert_eq!(offset_of_detected(&items), Some(first_c_end), "chunk {size}");
    }
}

#[test]
fn credit_sums_are_unchanged_by_the_split() {
    let (head, c) = prompt_and_command("kubectl describe pod web-1");
    let stream = cat(&[&head, &c, "ü".repeat(500).as_bytes()]);
    for size in [stream.len(), 5, 1] {
        let chunks: Vec<&[u8]> = stream.chunks(size).collect();
        let (_, items) = feed_all(&chunks);
        let sum: usize = items
            .iter()
            .map(|i| if let PumpItem::Output(b) = i { b.len() } else { 0 })
            .sum();
        assert_eq!(sum, stream.len(), "chunk {size}");
        assert_eq!(detected(&items).len(), 1, "chunk {size}");
    }
}

#[test]
fn ids_count_up_and_finished_carries_the_exit_code() {
    let mut stream = Vec::new();
    for (i, (line, code)) in [
        ("kubectl get pods", Some("0")),
        ("kubectl describe node n1", Some("130")),
        ("kubectl logs web-1", None),
    ]
    .iter()
    .enumerate()
    {
        let (h, c) = prompt_and_command(line);
        stream.extend(h);
        stream.extend(c);
        stream.extend(format!("out{i}\r\n").bytes());
        let d = match code {
            Some(code) => osc(&format!("133;D;{code};n={NONCE}")),
            None => mark("D"),
        };
        stream.extend(d);
    }
    let (_, items) = feed_all(&[&stream]);
    let ids: Vec<u32> = detected(&items).iter().map(|(i, _)| *i).collect();
    assert_eq!(ids, [1, 2, 3]);
    assert_eq!(finished(&items), [(1, Some(0)), (2, Some(130)), (3, None)]);
    // Finished comes after its Detected
    let pos_d = items
        .iter()
        .position(|i| matches!(i, PumpItem::Detected { id: 1, .. }))
        .expect("d1");
    let pos_f = items
        .iter()
        .position(|i| matches!(i, PumpItem::Finished { id: 1, .. }))
        .expect("f1");
    assert!(pos_d < pos_f);
}

#[test]
fn forged_marks_pass_through_untouched_and_produce_no_event() {
    let forged_no_nonce = osc("633;E;kubectl get pods");
    let forged_c = osc("133;C");
    let wrong = osc(&format!("133;C;n={}", "0".repeat(32)));
    let wrong_len = osc("133;C;n=short");
    let line_wrong = osc(&format!("633;E;kubectl get pods;n={}", "f".repeat(32)));
    let stream = cat(&[
        &forged_no_nonce,
        &line_wrong,
        &forged_c,
        &wrong,
        &wrong_len,
        b"text",
        &osc("133;D;0"),
    ]);
    let (p, items) = feed_all(&[&stream]);
    assert_eq!(output_bytes(&items), stream);
    assert!(detected(&items).is_empty(), "forged marks must not detect");
    assert!(finished(&items).is_empty());
    assert!(p.dropped_marks() >= 6, "dropped {}", p.dropped_marks());
}

#[test]
fn only_navigation_commands_are_detected() {
    for line in [
        "kubectl delete pod web-1",
        "kubectl apply -f x.yaml",
        "ls -la",
        "kubectl get pods --token=SECRET",
        "KUBECONFIG=/x kubectl get pods",
        "kubectl get pods; rm -rf x",
        "kubectl get pods --context other",
    ] {
        let (h, c) = prompt_and_command(line);
        let stream = cat(&[&h, &c, b"out", &mark("D")]);
        let (_, items) = feed_all(&[&stream]);
        assert_eq!(output_bytes(&items), stream, "{line}");
        assert!(detected(&items).is_empty(), "detected {line:?}");
        assert!(finished(&items).is_empty(), "finished {line:?}");
    }
}

#[test]
fn m7_homoglyph_selector_yields_no_detected_event_but_bytes_flow() {
    for line in [
        "kubectl get pods -l app=w\u{435}b",   // Cyrillic е
        "kubectl get pods -l app=web\u{202e}", // bidi override
        "kubectl logs web-1 -c app\u{200b}",   // zero-width space
        "kubectl get pods \u{43e}ne",          // homoglyph name
    ] {
        let (h, c) = prompt_and_command(line);
        let stream = cat(&[&h, &c, b"out"]);
        let (_, items) = feed_all(&[&stream]);
        assert_eq!(output_bytes(&items), stream, "{line:?}");
        assert!(detected(&items).is_empty(), "detected {line:?}");
    }
}

#[test]
fn secret_commands_are_detected_but_flagged() {
    let (h, c) = prompt_and_command("kubectl get secret -n prod");
    let (_, items) = feed_all(&[&cat(&[&h, &c, b"NAME TYPE\r\n"])]);
    let det = detected(&items);
    assert_eq!(det.len(), 1);
    assert!(det[0].1.touches_secrets);
}

#[test]
fn event_json_never_contains_raw_argv() {
    let (h, c) = prompt_and_command("kubectl get pods -n x --sort-by=.metadata.name -o wide");
    let (_, items) = feed_all(&[&cat(&[&h, &c])]);
    let det = detected(&items);
    assert_eq!(det.len(), 1, "command must be detected");
    let ev = TerminalEvent::Detected {
        seq: 1,
        id: det[0].0,
        intent: det[0].1.clone(),
    };
    let text = serde_json::to_string(&ev).expect("json");
    for needle in ["kubectl", "sort-by", "wide", "metadata", NONCE, "633", "133"] {
        assert!(!text.contains(needle), "{needle:?} leaked into {text}");
    }
}

// ---- L3 regression pins on the 30-1 scanner (already satisfied; keep them) ----

#[test]
fn l3_nonce_is_the_last_n_field() {
    let mut s = OscScanner::new(NONCE).expect("nonce");
    // earlier `;n=` text belongs to the body; the LAST field is the nonce
    let marks = s.feed(&osc(&format!("633;E;kubectl get po;n=WRONG;n={NONCE}")));
    assert_eq!(marks, [Mark::CommandLine("kubectl get po;n=WRONG".to_owned())]);
    // a trailing foreign `;n=` makes the candidate wrong ⇒ dropped + counted
    let before = s.dropped_marks();
    let marks = s.feed(&osc(&format!("133;A;n={NONCE};n=WRONG")));
    assert!(marks.is_empty());
    assert_eq!(s.dropped_marks(), before + 1);
    let marks = s.feed(&osc(&format!("133;A;n=WRONG;n={NONCE}")));
    assert!(marks.is_empty(), "A takes no argument");
}

#[test]
fn l3_skipped_osc_never_buffers_and_marks_stay_bounded() {
    let mut s = OscScanner::new(NONCE).expect("nonce");
    // OSC 8 hyperlink, never terminated, fed in 4 KiB chunks up to 1 MiB
    s.feed(b"\x1b]8;;http://example.invalid/");
    for _ in 0..256 {
        s.feed(&[b'x'; 4096]);
        assert_eq!(s.pending_bytes(), 0, "skipped OSC must not buffer");
    }
    s.feed(b"\x07");
    // title OSC likewise
    s.feed(b"\x1b]0;");
    for _ in 0..64 {
        s.feed(&[b'y'; 4096]);
        assert_eq!(s.pending_bytes(), 0);
    }
    s.feed(b"\x07");
    // a 133/633 payload is buffered at most MAX_OSC_PAYLOAD
    s.feed(b"\x1b]633;E;");
    for _ in 0..64 {
        s.feed(&[b'z'; 4096]);
        assert!(s.pending_bytes() <= 4096, "pending {}", s.pending_bytes());
    }
    let before = s.dropped_marks();
    s.feed(b"\x07");
    assert_eq!(s.dropped_marks(), before + 1);
    assert_eq!(s.pending_bytes(), 0);
}
