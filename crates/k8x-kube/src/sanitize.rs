//! Shared display sanitizer for untrusted cluster text (CS-H1 item 3, Zone B).
//!
//! One character policy used by every module that turns cluster data into
//! display strings: `describe` (`sanitize_text`), `table` (`sanitize_text`,
//! `cell_text`, `TableCell`), `events` (`sanitize_event_text`). `metrics`
//! emits no free text (names are DNS-1123 validated, the sample timestamp is
//! re-formatted), so it has nothing to sanitize.
//!
//! Contract (openspec/changes/cs-h1-response-hardening/design.md §3 — frozen;
//! tests `crates/k8x-kube/tests/response_hardening.rs` §sanitize):
//!
//! [`neutralize_char`] maps ONE char:
//! - line breaks / tab → `' '`: `\t` `\n` `\r`, U+2028 LINE SEPARATOR,
//!   U+2029 PARAGRAPH SEPARATOR (same as `\n` — they are line breaks);
//! - → [`REPLACEMENT_CHAR`] (U+FFFD, visible and inert):
//!   - every other C0 control, DEL, C1 (`char::is_control`);
//!   - bidi controls: U+061C, U+200E, U+200F, U+202A–U+202E, U+2066–U+2069;
//!   - zero-width / invisible format chars: U+00AD, U+034F, U+115F, U+1160,
//!     U+180E, U+200B–U+200D, U+2060–U+2064, U+206A–U+206F, U+3164, U+FEFF,
//!     U+FFA0;
//!   - variation selectors U+FE00–U+FE0F and U+E0100–U+E01EF;
//!   - tag characters U+E0000–U+E007F;
//! - every other char is returned unchanged (letters, CJK, emoji, …).
//!
//! [`sanitize_display`] = `neutralize_char` over every char (no cap; callers
//! cap). Never panics, linear, allocates one `String`.

/// The visible, inert stand-in for a neutralized character.
pub const REPLACEMENT_CHAR: char = '\u{FFFD}';

/// Map one character (module contract).
#[must_use]
pub fn neutralize_char(c: char) -> char {
    // STUB (cs-h1 [red]) — today's `table::sanitize_text` set only (C0/DEL/C1,
    // U+202A–U+202E, U+2066–U+2069). The implementer adds the full set above.
    match c {
        '\t' | '\n' | '\r' => ' ',
        c if c.is_control()
            || ('\u{202A}'..='\u{202E}').contains(&c)
            || ('\u{2066}'..='\u{2069}').contains(&c) =>
        {
            REPLACEMENT_CHAR
        }
        c => c,
    }
}

/// [`neutralize_char`] over every character of `s` (module contract).
#[must_use]
pub fn sanitize_display(s: &str) -> String {
    s.chars().map(neutralize_char).collect()
}
