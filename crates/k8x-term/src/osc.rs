//! OSC 133 / 633 mark scanner (CS-30 slice 30-1, Zone B, design §3.2).
//!
//! An OBSERVER of the PTY byte stream: it takes `&[u8]` and returns marks; it
//! never returns, changes or drops terminal bytes. Every k8x mark ends with a
//! field `n=<nonce>` — marks without the session nonce are untrusted data
//! (`cat`, `kubectl logs`, a hostile pod) and are dropped and counted.
//! Never logs; `Debug` never prints the nonce or buffered bytes.
//!
//! Fail-safe (D7): single pass over the bytes, one bounded buffer
//! (≤ [`MAX_OSC_PAYLOAD`], overlong sequences are discarded without growing
//! it), saturating counters, no panicking code path.

use std::fmt;

use k8x_intent::MAX_LINE_BYTES;

/// Bytes buffered for one OSC sequence; longer sequences are dropped.
pub const MAX_OSC_PAYLOAD: usize = 4096;
/// Nonce length bounds (`[A-Za-z0-9]` only).
pub const NONCE_MIN_LEN: usize = 16;
pub const NONCE_MAX_LEN: usize = 64;

/// The nonce is not `[A-Za-z0-9]{16,64}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NonceError;

/// Is `nonce` acceptable (`[A-Za-z0-9]{16,64}`)?
#[must_use]
pub fn valid_nonce(nonce: &str) -> bool {
    (NONCE_MIN_LEN..=NONCE_MAX_LEN).contains(&nonce.len()) && nonce.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// One trusted mark.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mark {
    /// `133;A`
    PromptStart,
    /// `133;B`
    InputStart,
    /// `133;C`
    OutputStart,
    /// `133;D[;<exit>]`
    CommandFinished { exit_code: Option<i32> },
    /// `633;E;<escaped command line>`
    CommandLine(String),
}

/// Byte-level state machine. `Skip` scans a non-k8x OSC to its terminator
/// without buffering anything; `Osc` buffers only 133/633 payloads.
#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Ground,
    Esc,
    Osc,
    OscEsc,
    Skip,
    SkipEsc,
}

/// Stateful, chunk-boundary-safe scanner.
pub struct OscScanner {
    nonce: String,
    state: State,
    buf: Vec<u8>,
    /// Payload grew past [`MAX_OSC_PAYLOAD`]; buffering stopped, the sequence
    /// is dropped at its terminator (or when the next ESC aborts it).
    overflow: bool,
    /// `ps` classified yet (first `;` seen, or 4 bytes without one).
    classified: bool,
    dropped: u32,
}

impl fmt::Debug for OscScanner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OscScanner").finish_non_exhaustive()
    }
}

impl OscScanner {
    /// # Errors
    /// [`NonceError`] when `nonce` is not `[A-Za-z0-9]{16,64}`.
    pub fn new(nonce: &str) -> Result<Self, NonceError> {
        if !valid_nonce(nonce) {
            return Err(NonceError);
        }
        Ok(Self {
            nonce: nonce.to_owned(),
            state: State::Ground,
            buf: Vec::new(),
            overflow: false,
            classified: false,
            dropped: 0,
        })
    }

    /// Feed one chunk; returns the trusted marks completed inside it.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<Mark> {
        let mut marks = Vec::new();
        for &b in bytes {
            // The inner loop re-processes a byte once when an ESC aborts an
            // unfinished OSC and starts a new escape sequence.
            loop {
                match self.state {
                    State::Ground => {
                        if b == 0x1b {
                            self.state = State::Esc;
                        }
                    }
                    State::Esc => {
                        if b == b']' {
                            self.buf.clear();
                            self.overflow = false;
                            self.classified = false;
                            self.state = State::Osc;
                        } else if b != 0x1b {
                            self.state = State::Ground;
                        }
                    }
                    State::Osc => {
                        if b == 0x07 {
                            self.complete(&mut marks);
                            self.state = State::Ground;
                        } else if b == 0x1b {
                            self.state = State::OscEsc;
                        } else if !self.overflow && self.buf.len() < MAX_OSC_PAYLOAD {
                            self.buf.push(b);
                            if !self.classified {
                                self.classify();
                            }
                        } else {
                            self.overflow = true;
                        }
                    }
                    State::OscEsc => {
                        if b == b'\\' {
                            self.complete(&mut marks);
                            self.state = State::Ground;
                        } else {
                            self.abort();
                            self.state = State::Esc;
                            continue;
                        }
                    }
                    State::Skip => {
                        if b == 0x07 {
                            self.state = State::Ground;
                        } else if b == 0x1b {
                            self.state = State::SkipEsc;
                        }
                    }
                    State::SkipEsc => {
                        if b == b'\\' {
                            self.state = State::Ground;
                        } else {
                            self.state = State::Esc;
                            continue;
                        }
                    }
                }
                break;
            }
        }
        marks
    }

    /// 133/633 payloads dropped for any reason (saturating).
    #[must_use]
    pub fn dropped_marks(&self) -> u32 {
        self.dropped
    }

    /// Bytes currently buffered for an unfinished sequence (≤ [`MAX_OSC_PAYLOAD`]).
    #[must_use]
    pub fn pending_bytes(&self) -> usize {
        self.buf.len()
    }

    /// Decide as soon as `ps` is known: only `133` / `633` are buffered; any
    /// other OSC is skipped silently (never counted, never buffered).
    fn classify(&mut self) {
        if let Some(pos) = self.buf.iter().position(|&b| b == b';') {
            self.classified = true;
            let ps = self.buf.get(..pos).unwrap_or(&[]);
            if ps != b"133" && ps != b"633" {
                self.buf.clear();
                self.state = State::Skip;
            }
        } else if self.buf.len() >= 4 {
            // `ps` longer than 3 digits can never be 133/633.
            self.classified = true;
            self.buf.clear();
            self.state = State::Skip;
        }
    }

    /// A sequence terminated (BEL or ST): parse it, or drop and count it.
    fn complete(&mut self, marks: &mut Vec<Mark>) {
        let payload = std::mem::take(&mut self.buf);
        let overflow = self.overflow;
        self.overflow = false;
        self.classified = false;
        if overflow {
            self.count_drop(&payload);
            return;
        }
        match parse_payload(&payload, &self.nonce) {
            Some(mark) => marks.push(mark),
            None => self.count_drop(&payload),
        }
    }

    /// An unfinished sequence is aborted by the next ESC (never trusted).
    fn abort(&mut self) {
        let payload = std::mem::take(&mut self.buf);
        self.overflow = false;
        self.classified = false;
        self.count_drop(&payload);
    }

    fn count_drop(&mut self, payload: &[u8]) {
        if payload.starts_with(b"133;")
            || payload.starts_with(b"633;")
            || payload == b"133"
            || payload == b"633"
        {
            self.dropped = self.dropped.saturating_add(1);
        }
    }
}

/// Split at the LAST `;n=` field (G1 ruling L3): the nonce candidate is
/// everything after it, the mark body everything before.
fn rsplit_nonce(payload: &[u8]) -> Option<(&[u8], &[u8])> {
    const NEEDLE: &[u8] = b";n=";
    let last = payload.len().checked_sub(NEEDLE.len())?;
    for i in (0..=last).rev() {
        if payload.get(i..i + NEEDLE.len()) == Some(NEEDLE) {
            let front = payload.get(..i)?;
            let candidate = payload.get(i + NEEDLE.len()..)?;
            return Some((front, candidate));
        }
    }
    None
}

/// Constant-time byte-slice equality (CS-H3 H3-1): length check, then an
/// OR-fold of the XOR of every byte pair. The accumulator goes through
/// `black_box` so the fold is not optimised into an early-exit compare.
/// The length itself is not secret (the nonce shape is public).
fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut acc = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        acc |= x ^ y;
    }
    std::hint::black_box(acc) == 0
}

/// `<ps>;<kind>[;<arg>];n=<nonce>` — trusted only with the exact session
/// nonce; every other shape is dropped. Total: no input can panic.
fn parse_payload(payload: &[u8], nonce: &str) -> Option<Mark> {
    let (front, candidate) = rsplit_nonce(payload)?;
    if !ct_eq(candidate, nonce.as_bytes()) {
        return None;
    }
    let mut fields = front.split(|&b| b == b';');
    let ps = fields.next()?;
    let kind = fields.next()?;
    match (ps, kind) {
        (b"133", b"A" | b"B" | b"C") => {
            if fields.next().is_some() {
                return None; // A/B/C take no argument
            }
            match kind {
                b"A" => Some(Mark::PromptStart),
                b"B" => Some(Mark::InputStart),
                _ => Some(Mark::OutputStart),
            }
        }
        (b"133", b"D") => {
            let exit_code = match fields.next() {
                None => None,
                Some(code) => {
                    if fields.next().is_some() {
                        return None; // at most one exit-code field
                    }
                    let text = std::str::from_utf8(code).ok()?;
                    Some(text.parse::<i32>().ok()?)
                }
            };
            Some(Mark::CommandFinished { exit_code })
        }
        (b"633", b"E") => {
            // Re-join the remaining fields with ';' (a literal ';' in the
            // command line travels escaped as \x3b), then unescape.
            let mut raw: Vec<u8> = Vec::new();
            let mut first = true;
            for field in fields {
                if !first {
                    raw.push(b';');
                }
                first = false;
                raw.extend_from_slice(field);
            }
            let decoded = unescape(&raw)?;
            if decoded.len() > MAX_LINE_BYTES {
                return None;
            }
            if decoded.iter().any(|&b| b < 0x20 && b != b'\t') {
                return None; // C0 controls other than TAB
            }
            let line = String::from_utf8(decoded).ok()?;
            Some(Mark::CommandLine(line))
        }
        _ => None,
    }
}

/// `\\` → `\`, `\xNN` → byte NN; anything else (broken/truncated escape)
/// drops the whole mark.
fn unescape(raw: &[u8]) -> Option<Vec<u8>> {
    let mut out: Vec<u8> = Vec::with_capacity(raw.len());
    let mut i = 0;
    while let Some(&b) = raw.get(i) {
        if b != b'\\' {
            out.push(b);
            i += 1;
            continue;
        }
        match raw.get(i + 1) {
            Some(b'\\') => {
                out.push(b'\\');
                i += 2;
            }
            Some(b'x') => {
                let hi = hex_digit(*raw.get(i + 2)?)?;
                let lo = hex_digit(*raw.get(i + 3)?)?;
                out.push((hi << 4) | lo);
                i += 4;
            }
            _ => return None,
        }
    }
    Some(out)
}

fn hex_digit(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}
