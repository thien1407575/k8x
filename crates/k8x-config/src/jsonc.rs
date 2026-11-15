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
        let mut out = String::with_capacity(raw.len());
        out.push_str(&raw[..range.start]);
        out.push_str(&encoded);
        out.push_str(&raw[range.end..]);
        Ok(out)
    } else {
        // Append a new key into the existing object, keeping comments intact.
        append_prop(raw, current, leaf, &encoded)
    }
}

/// CS-07: remove the ROOT-object property `key` from raw JSONC text,
/// preserving every other property and comment (the removed property's own
/// separating comma goes with it; the result is valid JSONC). A missing key
/// returns the text unchanged.
///
/// # Errors
/// [`ConfigError::Parse`] for invalid JSONC or an empty file;
/// [`ConfigError::NotAnObject`] when the root is not an object.
pub fn remove_key_preserve(raw: &str, key: &str) -> Result<String, ConfigError> {
    let _ = (raw, key);
    Err(ConfigError::Unsupported {
        message: "not implemented (CS-07-0 stub)".to_owned(),
    })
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
            let tail = &raw[last_end..obj_range.end];
            match tail.find(',') {
                // Trailing comma already present → insert after it.
                Some(comma) => (last_end + comma + 1, format!("\n  {entry}")),
                // No trailing comma → add one after the last property.
                None => (last_end, format!(",\n  {entry}")),
            }
        }
    };

    let mut out = String::with_capacity(raw.len() + text.len());
    out.push_str(&raw[..insert_at]);
    out.push_str(&text);
    out.push_str(&raw[insert_at..]);
    Ok(out)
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
