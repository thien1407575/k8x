//! JSONC loading + comment-preserving edits (P0 spike, ARCHITECTURE §11).
//!
//! `settings.json` is JSONC (comments allowed, VS Code style). When the
//! Settings UI writes a value back we must **not** destroy the user's
//! comments — so edits are surgical text splices driven by the parser AST.

use jsonc_parser::ast::{Object, Value as AstValue};
use jsonc_parser::common::Ranged;
use jsonc_parser::{CollectOptions, ParseOptions, parse_to_ast, parse_to_serde_value};
use serde_json::Value;

use crate::error::ConfigError;

/// Parse JSONC text into a serde value. Empty/whitespace-only input yields `{}`.
///
/// # Errors
/// Returns [`ConfigError::Parse`] when the text is not valid JSONC.
pub fn load_jsonc(text: &str) -> Result<Value, ConfigError> {
    if text.trim().is_empty() {
        return Ok(Value::Object(serde_json::Map::new()));
    }
    parse_to_serde_value::<Value>(text, &ParseOptions::default()).map_err(|e| ConfigError::Parse {
        message: e.to_string(),
    })
}

/// Replace (or append at the last segment) a value at `path` inside raw JSONC
/// text, **preserving every comment and the surrounding formatting**.
///
/// Spike limitations (see crate docs): only rewrites existing leaf values and
/// appends brand-new keys into existing objects; inserted text uses a fixed
/// two-space indent.
///
/// # Errors
/// - [`ConfigError::Parse`] for invalid JSONC;
/// - [`ConfigError::NotAnObject`] when a path segment crosses a scalar/array;
/// - [`ConfigError::PathNotFound`] when an intermediate segment is missing;
/// - [`ConfigError::Unsupported`] when an intermediate object must be created.
pub fn set_path_preserve(raw: &str, path: &[&str], new_value: &Value) -> Result<String, ConfigError> {
    if path.is_empty() {
        return Err(ConfigError::Unsupported {
            message: "empty path".into(),
        });
    }
    let parsed = parse_to_ast(raw, &CollectOptions::default(), &ParseOptions::default()).map_err(|e| {
        ConfigError::Parse {
            message: e.to_string(),
        }
    })?;
    let root = parsed.value.ok_or_else(|| ConfigError::Parse {
        message: "file is empty — nothing to edit (create `{}` first)".into(),
    })?;
    let root_obj = match root {
        AstValue::Object(obj) => obj,
        _ => return Err(ConfigError::NotAnObject { path: path.join(".") }),
    };

    // Walk to the parent object of the leaf segment.
    let mut current: &Object<'_> = &root_obj;
    let mut walked: Vec<&str> = Vec::new();
    for seg in &path[..path.len() - 1] {
        walked.push(seg);
        let prop = find_prop(current, seg).ok_or_else(|| {
            if walked.len() == path.len() - 1 {
                ConfigError::Unsupported {
                    message: format!(
                        "cannot create intermediate object `{}` (spike scope)",
                        walked.join(".")
                    ),
                }
            } else {
                ConfigError::PathNotFound {
                    path: walked.join("."),
                }
            }
        })?;
        current = match &prop.value {
            AstValue::Object(obj) => obj,
            _ => {
                return Err(ConfigError::NotAnObject {
                    path: walked.join("."),
                });
            }
        };
    }

    let leaf = path[path.len() - 1];
    let encoded = serde_json::to_string(new_value).map_err(|e| ConfigError::Parse {
        message: format!("value is not serializable: {e}"),
    })?;

    if let Some(prop) = find_prop(current, leaf) {
        // Replace the existing value range in-place.
        let range = prop.value.range();
        let head = raw.get(..range.start).ok_or_else(splice_err)?;
        let tail = raw.get(range.end..).ok_or_else(splice_err)?;
        Ok([head, &encoded, tail].concat())
    } else {
        // Append a new key into the existing object, keeping comments intact.
        append_prop(raw, current, leaf, &encoded)
    }
}

/// Max bracket nesting accepted before the JSONC parser is invoked.
pub(crate) const MAX_NESTING_DEPTH: usize = 64;
/// Max duplicate root entries of one key removed by [`remove_key_preserve`].
const MAX_DUPLICATE_REMOVALS: usize = 64;

/// True when `{`/`[` nesting (outside strings and comments) exceeds `max`.
///
/// Runs BEFORE the parser so hostile input (10 000 `[`) never reaches
/// recursive code. It must never under-count relative to jsonc-parser: a
/// string ends ONLY at its matching quote (raw LF and backslash+CRLF are legal
/// inside strings; a backslash skips one byte), single-quoted strings are
/// honoured, a line comment ends at LF or CR, a block comment at `*/`. An
/// unterminated string or comment makes the parser fail anyway.
pub(crate) fn nesting_exceeds(text: &str, max: usize) -> bool {
    #[derive(Clone, Copy)]
    enum St {
        Code,
        Str(u8),
        Line,
        Block,
    }
    let b = text.as_bytes();
    let mut st = St::Code;
    let mut depth = 0usize;
    let mut i = 0usize;
    while i < b.len() {
        let c = b[i];
        match st {
            St::Code => match c {
                b'{' | b'[' => {
                    depth += 1;
                    if depth > max {
                        return true;
                    }
                }
                b'}' | b']' => depth = depth.saturating_sub(1),
                b'"' | b'\'' => st = St::Str(c),
                b'/' => match b.get(i + 1) {
                    Some(b'/') => {
                        st = St::Line;
                        i += 1;
                    }
                    Some(b'*') => {
                        st = St::Block;
                        i += 1;
                    }
                    _ => {}
                },
                _ => {}
            },
            St::Str(q) => {
                if c == b'\\' {
                    i += 1; // skip the escaped byte
                } else if c == q {
                    st = St::Code;
                }
            }
            St::Line => {
                if c == b'\n' || c == b'\r' {
                    st = St::Code;
                }
            }
            St::Block => {
                if c == b'*' && b.get(i + 1) == Some(&b'/') {
                    st = St::Code;
                    i += 1;
                }
            }
        }
        i += 1;
    }
    false
}

/// True when the ROOT object of `text` names any of `names` more than once,
/// comparing DECODED property names (`"ab"` equals `"ab"`), as serde's
/// last-wins map would merge them. Text that does not parse to an AST counts
/// as a duplicate (fail closed). Never echoes names or values.
///
/// Callers must run [`nesting_exceeds`] first (the parser is recursive).
pub(crate) fn has_duplicate_root_name(text: &str, names: &[&str]) -> bool {
    let Ok(parsed) = parse_to_ast(text, &CollectOptions::default(), &ParseOptions::default()) else {
        return true;
    };
    let Some(AstValue::Object(obj)) = parsed.value else {
        return false;
    };
    let mut seen = vec![false; names.len()];
    for prop in &obj.properties {
        let name = prop.name.clone().into_string();
        if let Some(i) = names.iter().position(|n| *n == name) {
            if seen.get(i).copied().unwrap_or(true) {
                return true;
            }
            if let Some(s) = seen.get_mut(i) {
                *s = true;
            }
        }
    }
    false
}

/// Index of the next byte that is neither whitespace nor inside a comment.
///
/// Whitespace is exactly what jsonc-parser 0.34.0 skips (`scanner.rs`
/// `skip_whitespace`): ASCII space, TAB, LF, CR, VT (0x0B), FF (0x0C), and any
/// non-ASCII `char` with `char::is_whitespace()`. Re-check parity on every
/// jsonc-parser bump. `pos` only ever advances by whole chars (comment bodies
/// end on an ASCII byte), so it stays on a UTF-8 boundary; a non-boundary
/// index reads as "not whitespace".
fn skip_trivia(raw: &str, mut pos: usize) -> usize {
    let b = raw.as_bytes();
    loop {
        match b.get(pos) {
            Some(b' ' | b'\t' | b'\n' | b'\r' | 0x0B | 0x0C) => pos += 1,
            Some(&c) if c >= 0x80 => match raw.get(pos..).and_then(|s| s.chars().next()) {
                Some(ch) if ch.is_whitespace() => pos += ch.len_utf8(),
                _ => return pos,
            },
            Some(b'/') if b.get(pos + 1) == Some(&b'/') => {
                pos += 2;
                while b.get(pos).is_some_and(|&c| c != b'\n' && c != b'\r') {
                    pos += 1;
                }
            }
            Some(b'/') if b.get(pos + 1) == Some(&b'*') => {
                pos += 2;
                while pos < b.len() && !(b[pos] == b'*' && b.get(pos + 1) == Some(&b'/')) {
                    pos += 1;
                }
                pos = (pos + 2).min(b.len());
            }
            _ => return pos,
        }
    }
}

fn splice_err() -> ConfigError {
    ConfigError::Parse {
        message: "internal splice out of range".into(),
    }
}

/// CS-07: remove the ROOT-object property `key` from raw JSONC text,
/// preserving every other property and comment (the removed property's own
/// separating comma goes with it; the result is valid JSONC). A missing key
/// returns the text unchanged.
///
/// # Errors
/// [`ConfigError::Parse`] for invalid JSONC, an empty file or nesting deeper
/// than 64; [`ConfigError::NotAnObject`] when the root is not an object.
pub fn remove_key_preserve(raw: &str, key: &str) -> Result<String, ConfigError> {
    if nesting_exceeds(raw, MAX_NESTING_DEPTH) {
        return Err(ConfigError::Parse {
            message: "nesting is too deep".into(),
        });
    }
    let mut text = raw.to_owned();
    for _ in 0..MAX_DUPLICATE_REMOVALS {
        match remove_first(&text, key)? {
            Some(next) => text = next,
            None => return Ok(text),
        }
    }
    Err(ConfigError::Unsupported {
        message: format!("too many duplicate entries of `{key}`"),
    })
}

/// Remove the first root property named `key`; `None` when absent.
fn remove_first(raw: &str, key: &str) -> Result<Option<String>, ConfigError> {
    let parsed = parse_to_ast(raw, &CollectOptions::default(), &ParseOptions::default()).map_err(|e| {
        ConfigError::Parse {
            message: e.to_string(),
        }
    })?;
    let root = parsed.value.ok_or_else(|| ConfigError::Parse {
        message: "file is empty — nothing to edit".into(),
    })?;
    let obj = match root {
        AstValue::Object(obj) => obj,
        _ => return Err(ConfigError::NotAnObject { path: key.to_owned() }),
    };
    let Some(idx) = obj
        .properties
        .iter()
        .position(|p| p.name.clone().into_string() == key)
    else {
        return Ok(None);
    };
    let (start, end) = (obj.properties[idx].range.start, obj.properties[idx].range.end);
    let get = |a: usize, b: usize| raw.get(a..b).ok_or_else(splice_err);

    let after = skip_trivia(raw, end);
    let out = if raw.as_bytes().get(after) == Some(&b',') {
        // Own separating (or trailing) comma goes with the property.
        [get(0, start)?, get(after + 1, raw.len())?].concat()
    } else if idx > 0 {
        // Last property without a trailing comma: drop the comma before it.
        let comma = skip_trivia(raw, obj.properties[idx - 1].range.end);
        if raw.as_bytes().get(comma) == Some(&b',') {
            [get(0, comma)?, get(comma + 1, start)?, get(end, raw.len())?].concat()
        } else {
            [get(0, start)?, get(end, raw.len())?].concat()
        }
    } else {
        [get(0, start)?, get(end, raw.len())?].concat()
    };
    Ok(Some(out))
}

fn find_prop<'a, 'b>(obj: &'a Object<'b>, name: &str) -> Option<&'a jsonc_parser::ast::ObjectProp<'b>> {
    obj.properties
        .iter()
        .find(|p| p.name.clone().into_string() == name)
}

fn append_prop(raw: &str, obj: &Object<'_>, key: &str, encoded: &str) -> Result<String, ConfigError> {
    let obj_range = obj.range;
    let entry = format!("\"{key}\": {encoded}");

    let (insert_at, text) = match obj.properties.last() {
        None => {
            // `{}` or `{ }` → put the entry between the braces.
            let open = obj_range.start + 1;
            (open, format!("\n  {entry}\n"))
        }
        Some(last) => {
            let last_end = last.range.end;
            // The separating comma is the next token after the last property
            // (comments skipped) - never a comma inside a comment.
            let after = skip_trivia(raw, last_end);
            if after < obj_range.end && raw.as_bytes().get(after) == Some(&b',') {
                // Trailing comma already present: insert after it.
                (after + 1, format!("\n  {entry}"))
            } else {
                // No trailing comma: add one right after the last property.
                (last_end, format!(",\n  {entry}"))
            }
        }
    };

    let head = raw.get(..insert_at).ok_or_else(splice_err)?;
    let tail = raw.get(insert_at..).ok_or_else(splice_err)?;
    Ok([head, &text, tail].concat())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SAMPLE: &str = r#"{
  // table look & feel
  "table": {
    "density": "compact", // keep me
  },
  /* ai block */
  "ai": { "capability": "readonly" },
}"#;

    #[test]
    fn parses_comments_and_trailing_commas() {
        let v = load_jsonc(SAMPLE).expect("valid jsonc");
        assert_eq!(v["table"]["density"], "compact");
        assert_eq!(v["ai"]["capability"], "readonly");
    }

    #[test]
    fn empty_file_is_empty_object() {
        assert_eq!(load_jsonc("  \n ").expect("empty ok"), json!({}));
    }

    #[test]
    fn invalid_jsonc_reports_parse_error() {
        let err = load_jsonc("{ \"a\": }").expect_err("must fail");
        assert!(matches!(err, ConfigError::Parse { .. }));
    }

    #[test]
    fn replacing_leaf_preserves_comments() {
        let out =
            set_path_preserve(SAMPLE, &["table", "density"], &json!("comfortable")).expect("leaf exists");
        assert!(out.contains("// keep me"), "inline comment lost");
        assert!(out.contains("// table look & feel"), "leading comment lost");
        assert!(out.contains("/* ai block */"), "block comment lost");
        let reparsed = load_jsonc(&out).expect("still valid jsonc");
        assert_eq!(reparsed["table"]["density"], "comfortable");
    }

    #[test]
    fn appending_new_key_preserves_comments() {
        let out = set_path_preserve(SAMPLE, &["ai", "budgetTokens"], &json!(150_000)).expect("append ok");
        assert!(out.contains("/* ai block */"));
        let reparsed = load_jsonc(&out).expect("still valid jsonc");
        assert_eq!(reparsed["ai"]["budgetTokens"], 150_000);
        assert_eq!(reparsed["table"]["density"], "compact");
    }

    #[test]
    fn appending_to_root_object() {
        let out = set_path_preserve(SAMPLE, &["theme"], &json!("k8x-dark")).expect("root append");
        let reparsed = load_jsonc(&out).expect("still valid");
        assert_eq!(reparsed["theme"], "k8x-dark");
    }

    #[test]
    fn missing_intermediate_is_reported() {
        let err = set_path_preserve(SAMPLE, &["nope", "deep"], &json!(1)).expect_err("must fail");
        assert!(matches!(
            err,
            ConfigError::Unsupported { .. } | ConfigError::PathNotFound { .. }
        ));
    }

    #[test]
    fn scalar_on_path_is_not_an_object() {
        let err = set_path_preserve(SAMPLE, &["table", "density", "x"], &json!(1)).expect_err("must fail");
        assert!(matches!(err, ConfigError::NotAnObject { .. }));
    }
}
