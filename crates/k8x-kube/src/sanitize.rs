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
//!
//! [`sanitize_capped`] is the bounded path for untrusted text of unknown
//! length: it sanitizes AND caps in one pass, reading at most `max_chars + 1`
//! chars and allocating `O(max_chars)` (CS-H1c L5).

/// The visible, inert stand-in for a neutralized character.
pub const REPLACEMENT_CHAR: char = '\u{FFFD}';

/// Map one character (module contract).
#[must_use]
pub fn neutralize_char(c: char) -> char {
    match c {
        // Line breaks / tab → space. U+2028/U+2029 are line separators, so they
        // are treated like `\n` (design.md §3 — not U+FFFD).
        '\t' | '\n' | '\r' | '\u{2028}' | '\u{2029}' => ' ',
        // Every other control, bidi, invisible/format, variation-selector or tag
        // character → the visible, inert replacement char.
        c if c.is_control()
            || matches!(
                c,
                // bidi controls
                '\u{061C}'
                    | '\u{200E}'
                    | '\u{200F}'
                    | '\u{202A}'..='\u{202E}'
                    | '\u{2066}'..='\u{2069}'
                    // zero-width / invisible format chars
                    | '\u{00AD}'
                    | '\u{034F}'
                    | '\u{115F}'
                    | '\u{1160}'
                    | '\u{180E}'
                    | '\u{200B}'..='\u{200D}'
                    | '\u{2060}'..='\u{2064}'
                    | '\u{206A}'..='\u{206F}'
                    | '\u{3164}'
                    | '\u{FEFF}'
                    | '\u{FFA0}'
                    // variation selectors
                    | '\u{FE00}'..='\u{FE0F}'
                    | '\u{E0100}'..='\u{E01EF}'
                    // tag characters (ASCII smuggling)
                    | '\u{E0000}'..='\u{E007F}'
            ) =>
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

/// Marker appended by [`sanitize_capped`] when it cuts the text.
pub const CAP_MARKER: char = '…';

/// Sanitize AND cap in one bounded pass (CS-H1c L5 —
/// openspec/changes/cs-h1c-error-body-cap/design.md §4, frozen).
///
/// Result: exactly `cap(sanitize_display(s), max_chars)` where `cap` keeps a
/// text of at most `max_chars` chars unchanged and otherwise returns its
/// first `max_chars - 1` chars + [`CAP_MARKER`]; `max_chars == 0` ⇒ `""`.
/// Same rule as `table::cap_chars` / `table::cell_text`.
///
/// Cost contract: reads at most `max_chars + 1` chars of `s` (never the
/// rest), allocates `O(max_chars)` bytes regardless of `s.len()`, no
/// quadratic re-counting.
#[must_use]
pub fn sanitize_capped(s: &str, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }
    let mut out = String::new();
    // Byte length of the first `max_chars - 1` chars (the kept prefix when
    // the text is cut); set from the running counter, never by re-counting.
    let mut keep_len = 0usize;
    let mut count = 0usize;
    let mut chars = s.chars();
    for c in chars.by_ref() {
        out.push(neutralize_char(c));
        count += 1;
        if count == max_chars - 1 {
            keep_len = out.len();
        }
        if count == max_chars {
            break;
        }
    }
    // One more char beyond `max_chars` ⇒ the text is cut.
    if count == max_chars && chars.next().is_some() {
        out.truncate(keep_len);
        out.push(CAP_MARKER);
    }
    out
}
