//! IPC DTOs of the terminal commands (CS-10a, design.md §3.2/§3.3).
//! Shapes pinned by `tests/wire_terminal.rs`; exported to TS via tauri-specta
//! from `k8x-app`.

use serde::{Deserialize, Serialize};

use crate::pin::PinStatus;
use crate::session::SessionEvent;

/// Argument of `terminal_open`. Untrusted — context name + namespace + size
/// ONLY (MUST 2): no program, argv, env, cluster or kubeconfig path.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalOpenRequest {
    pub context_name: String,
    pub namespace: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

/// Result of `terminal_open`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TerminalHandle {
    pub session_id: String,
    pub pin: PinStatus,
}

/// One event on the session Channel. `seq` starts at 1, +1 per event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum TerminalEvent {
    /// `bytes` = UTF-8 length of `data` (credit unit for `terminal_ack`).
    Output {
        seq: u32,
        data: String,
        bytes: u32,
    },
    Pin {
        seq: u32,
        status: PinStatus,
    },
    Exit {
        seq: u32,
        code: Option<u32>,
    },
    /// CS-30: a navigation command's output starts (trusted mark only).
    Detected {
        seq: u32,
        id: u32,
        intent: DetectedIntent,
    },
    /// CS-30: the detected command `id` finished.
    CommandFinished {
        seq: u32,
        id: u32,
        #[serde(rename = "exitCode")]
        exit_code: Option<i32>,
    },
}

/// Detected verb (navigation verbs only).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DetectedVerb {
    Get,
    Describe,
    Logs,
    Exec,
}

/// Detected namespace scope: `{kind:"unspecified"}` | `{kind:"named",name}` | `{kind:"all"}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum DetectedNs {
    Unspecified,
    Named { name: String },
    All,
}

/// Intent fields + display label — NEVER the raw command line (D9). Every
/// string is charset-validated and bounded (G1 M7); `label` ≤ 128 chars.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DetectedIntent {
    pub verb: DetectedVerb,
    pub resource: String,
    pub name: Option<String>,
    pub namespace: DetectedNs,
    pub selector: Option<String>,
    pub container: Option<String>,
    pub follow: bool,
    pub watch: bool,
    pub touches_secrets: bool,
    pub label: String,
}

impl DetectedIntent {
    /// Validate `intent` for the wire and build the label. `None` when any
    /// string leaves its charset/length (non-ASCII, bidi, homoglyph, control)
    /// — the pump then emits no `Detected` (G1 M7). Defence in depth over the
    /// 30-1 parser: every field is revalidated here (Q16 charsets).
    #[must_use]
    pub fn try_from_intent(intent: &k8x_intent::NavIntent) -> Option<DetectedIntent> {
        use k8x_intent::{NsScope, Verb};
        if !valid_resource(&intent.resource) {
            return None;
        }
        if let Some(name) = &intent.name
            && !valid_name(name)
        {
            return None;
        }
        let namespace = match &intent.namespace {
            NsScope::Unspecified => DetectedNs::Unspecified,
            NsScope::All => DetectedNs::All,
            NsScope::Named(name) => {
                if !valid_namespace(name) {
                    return None;
                }
                DetectedNs::Named { name: name.clone() }
            }
        };
        if let Some(selector) = &intent.selector
            && !valid_selector(selector)
        {
            return None;
        }
        if let Some(container) = &intent.container
            && !valid_container(container)
        {
            return None;
        }
        let verb = match intent.verb {
            Verb::Get => DetectedVerb::Get,
            Verb::Describe => DetectedVerb::Describe,
            Verb::Logs => DetectedVerb::Logs,
            Verb::Exec => DetectedVerb::Exec,
        };
        // Label grammar (Q16): `<verb> <resource>[ <name>][ -n <ns> | -A]
        // [ -l <selector>][ -c <container>][ -f][ -w]`, ≤ 128 chars.
        let mut label = format!("{} {}", verb_word(verb), intent.resource);
        if let Some(name) = &intent.name {
            label.push(' ');
            label.push_str(name);
        }
        match &namespace {
            DetectedNs::Named { name } => {
                label.push_str(" -n ");
                label.push_str(name);
            }
            DetectedNs::All => label.push_str(" -A"),
            DetectedNs::Unspecified => {}
        }
        if let Some(selector) = &intent.selector {
            label.push_str(" -l ");
            label.push_str(selector);
        }
        if let Some(container) = &intent.container {
            label.push_str(" -c ");
            label.push_str(container);
        }
        if intent.follow {
            label.push_str(" -f");
        }
        if intent.watch {
            label.push_str(" -w");
        }
        let label: String = label.chars().take(128).collect();
        Some(DetectedIntent {
            verb,
            resource: intent.resource.clone(),
            name: intent.name.clone(),
            namespace,
            selector: intent.selector.clone(),
            container: intent.container.clone(),
            follow: intent.follow,
            watch: intent.watch,
            touches_secrets: intent.touches_secrets,
            label,
        })
    }
}

fn verb_word(verb: DetectedVerb) -> &'static str {
    match verb {
        DetectedVerb::Get => "get",
        DetectedVerb::Describe => "describe",
        DetectedVerb::Logs => "logs",
        DetectedVerb::Exec => "exec",
    }
}

/// Resource token: `[a-z0-9.]+`, ≤ 253 bytes.
fn valid_resource(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 253
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.')
}

/// Object name: `[A-Za-z0-9._:-]`, ≤ 253 bytes, never `.` or `..`.
fn valid_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 253
        && s != "."
        && s != ".."
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// Namespace: DNS-1123 label, ≤ 63 bytes.
fn valid_namespace(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 63
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && s.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && s.as_bytes().last().is_some_and(u8::is_ascii_alphanumeric)
}

/// Container: `[a-z0-9-]`, 1–63 bytes.
fn valid_container(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 63
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Selector: `[A-Za-z0-9._/=!,() -]`, non-empty, ≤ 256 bytes (Q16) — no shell
/// metachar, quote, control, bidi or homoglyph can ride along.
fn valid_selector(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 256
        && s.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(
                    b,
                    b'.' | b'_' | b'/' | b'=' | b'!' | b',' | b'(' | b')' | b' ' | b'-'
                )
        })
}

/// Map a session event to its wire form with `seq`.
///
/// `bytes` is the UTF-8 length of the output text (the credit unit for
/// `terminal_ack`).
pub fn to_wire(seq: u32, event: SessionEvent) -> TerminalEvent {
    match event {
        SessionEvent::Output(data) => {
            let bytes = u32::try_from(data.len()).unwrap_or(u32::MAX);
            TerminalEvent::Output { seq, data, bytes }
        }
        SessionEvent::Pin(status) => TerminalEvent::Pin { seq, status },
        SessionEvent::Exit { code } => TerminalEvent::Exit { seq, code },
        SessionEvent::Detected { id, intent } => TerminalEvent::Detected { seq, id, intent },
        SessionEvent::CommandFinished { id, exit_code } => {
            TerminalEvent::CommandFinished { seq, id, exit_code }
        }
    }
}
