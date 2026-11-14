//! Streaming UTF-8 decoding of pty output (CS-10a, design.md §3.2).
//!
//! The pty delivers arbitrary byte chunks that may split a multi-byte UTF-8
//! sequence. [`Utf8Carry`] holds an incomplete trailing sequence (≤ 3 bytes)
//! between reads so a character is never emitted as two halves; invalid bytes
//! become U+FFFD. Nothing here logs the decoded text (MUST 9).

/// Holds an incomplete trailing UTF-8 sequence between pty reads; invalid
/// bytes become U+FFFD.
#[derive(Debug, Default)]
pub struct Utf8Carry {
    tail: Vec<u8>,
}

impl Utf8Carry {
    /// Empty decoder.
    pub fn new() -> Self {
        Self::default()
    }

    /// Decode `bytes` (prefixed by any held tail); keep a new incomplete tail.
    ///
    /// Valid prefixes are emitted immediately; a complete-but-invalid sequence
    /// becomes one U+FFFD; an incomplete trailing sequence is held for the next
    /// [`push`](Self::push) (or flushed by [`finish`](Self::finish)).
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.tail.extend_from_slice(bytes);
        let mut out = String::new();
        loop {
            match std::str::from_utf8(&self.tail) {
                Ok(s) => {
                    out.push_str(s);
                    self.tail.clear();
                    return out;
                }
                Err(e) => {
                    let valid = e.valid_up_to();
                    out.push_str(&String::from_utf8_lossy(&self.tail[..valid]));
                    match e.error_len() {
                        // A complete but invalid sequence: replace it with one
                        // U+FFFD and keep decoding the rest.
                        Some(n) => {
                            out.push('\u{FFFD}');
                            self.tail.drain(..valid + n);
                        }
                        // Incomplete trailing sequence: hold it for the next read.
                        None => {
                            self.tail.drain(..valid);
                            return out;
                        }
                    }
                }
            }
        }
    }

    /// Flush a dangling tail as U+FFFD (once); a second call returns `""`.
    pub fn finish(&mut self) -> String {
        if self.tail.is_empty() {
            return String::new();
        }
        self.tail.clear();
        "\u{FFFD}".to_owned()
    }
}
