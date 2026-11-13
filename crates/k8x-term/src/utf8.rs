//! Streaming UTF-8 decoding of pty output (CS-10a, design.md §3.2).
//!
//! STUB (`[red]` commit): placeholder bodies; signatures frozen.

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
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.tail.extend_from_slice(bytes);
        String::new()
    }

    /// Flush a dangling tail as U+FFFD.
    pub fn finish(&mut self) -> String {
        self.tail.clear();
        String::new()
    }
}
