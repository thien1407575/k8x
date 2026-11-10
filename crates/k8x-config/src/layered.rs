//! Layered settings with precedence + provenance (PRINCIPLES C7, ADR-008).
//!
//! Precedence (lowest → highest):
//! `Default → User → Cluster → Workspace → Cli`.
//! The Settings UI shows *where* each value came from via [`LayeredConfig::source_of`].

use serde_json::Value;

use crate::error::ConfigError;
use crate::jsonc::load_jsonc;

/// Where an effective value came from. Ordered by precedence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Source {
    /// Compiled-in defaults.
    Default,
    /// User-level `settings.json`.
    User,
    /// Per-cluster profile (`profiles/<context>.json`).
    Cluster,
    /// Workspace `.k8x/settings.json` inside a manifest repo.
    Workspace,
    /// Transient CLI flag / env override.
    Cli,
}

/// Stack of config layers; later-precedence layers win.
#[derive(Debug, Default)]
pub struct LayeredConfig {
    layers: Vec<(Source, Value)>,
}

impl LayeredConfig {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Add a layer from raw JSONC text (comments allowed).
    ///
    /// # Errors
    /// Propagates [`ConfigError::Parse`] from invalid JSONC.
    pub fn push_jsonc(&mut self, source: Source, text: &str) -> Result<(), ConfigError> {
        self.layers.push((source, load_jsonc(text)?));
        Ok(())
    }

    /// Add an already-parsed layer.
    pub fn push(&mut self, source: Source, value: Value) {
        self.layers.push((source, value));
    }

    /// Effective (deep-merged) configuration.
    #[must_use]
    pub fn merged(&self) -> Value {
        let mut out = Value::Object(serde_json::Map::new());
        // Merge in precedence order regardless of insertion order.
        let mut ordered: Vec<&(Source, Value)> = self.layers.iter().collect();
        ordered.sort_by_key(|(source, _)| *source);
        for (_, layer) in ordered {
            deep_merge(&mut out, layer);
        }
        out
    }

    /// Look up a dotted path (`"table.density"`) in the merged config.
    #[must_use]
    pub fn get(&self, dotted: &str) -> Option<Value> {
        get_path(&self.merged(), dotted).cloned()
    }

    /// Highest-precedence layer that defines `dotted` — for the Settings UI
    /// "Modified in: …" tag (PRINCIPLES C7).
    #[must_use]
    pub fn source_of(&self, dotted: &str) -> Option<Source> {
        self.layers
            .iter()
            .filter(|(_, v)| get_path(v, dotted).is_some())
            .map(|(s, _)| *s)
            .max()
    }
}

fn deep_merge(base: &mut Value, overlay: &Value) {
    match (base, overlay) {
        (Value::Object(b), Value::Object(o)) => {
            for (k, v) in o {
                deep_merge(b.entry(k.clone()).or_insert(Value::Null), v);
            }
        }
        (b, o) => *b = o.clone(),
    }
}

fn get_path<'a>(value: &'a Value, dotted: &str) -> Option<&'a Value> {
    let mut cur = value;
    for seg in dotted.split('.') {
        cur = cur.get(seg)?;
    }
    Some(cur)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn higher_precedence_wins_regardless_of_push_order() {
        let mut cfg = LayeredConfig::new();
        cfg.push(Source::Workspace, json!({"table": {"density": "comfortable"}}));
        cfg.push(
            Source::User,
            json!({"table": {"density": "compact"}, "theme": "k8x-dark"}),
        );
        let merged = cfg.merged();
        assert_eq!(merged["table"]["density"], "comfortable");
        assert_eq!(merged["theme"], "k8x-dark");
    }

    #[test]
    fn deep_merge_keeps_sibling_keys() {
        let mut cfg = LayeredConfig::new();
        cfg.push(
            Source::Default,
            json!({"ai": {"capability": "readonly", "budget": 150000}}),
        );
        cfg.push(
            Source::Cluster,
            json!({"ai": {"capability": "readonly-approval"}}),
        );
        let merged = cfg.merged();
        assert_eq!(merged["ai"]["capability"], "readonly-approval");
        assert_eq!(merged["ai"]["budget"], 150000);
    }

    #[test]
    fn source_of_reports_winning_layer() {
        let mut cfg = LayeredConfig::new();
        cfg.push(Source::User, json!({"table": {"density": "compact"}}));
        cfg.push(Source::Cli, json!({"table": {"density": "comfortable"}}));
        assert_eq!(cfg.source_of("table.density"), Some(Source::Cli));
        assert_eq!(cfg.source_of("missing.key"), None);
    }

    #[test]
    fn loads_jsonc_layers_with_comments() {
        let mut cfg = LayeredConfig::new();
        cfg.push_jsonc(Source::User, "{ // my comment\n \"theme\": \"dark\", }")
            .expect("valid jsonc");
        assert_eq!(cfg.get("theme"), Some(json!("dark")));
    }

    #[test]
    fn invalid_layer_reports_parse_error_with_context() {
        let mut cfg = LayeredConfig::new();
        let err = cfg.push_jsonc(Source::User, "{oops}").expect_err("must fail");
        assert!(matches!(err, ConfigError::Parse { .. }));
    }
}
