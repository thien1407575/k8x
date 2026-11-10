//! Redaction helpers — **Zone A** (`**/redact*` in `zones.toml`).
//!
//! Nothing that may be a secret may reach logs, audit records, MCP output or
//! LLM context (PRINCIPLES, DEV-WORKFLOW §4.2). These helpers are the single
//! place implementing that rule; changes require security review.

/// Key fragments that mark a value as sensitive (case-insensitive substring match).
const SENSITIVE_KEY_FRAGMENTS: &[&str] = &[
    "token",
    "password",
    "passwd",
    "secret",
    "authorization",
    "apikey",
    "api_key",
    "api-key",
    "client-key",
    "clientkey",
    "client_key",
    "privatekey",
    "private_key",
    "private-key",
    "accesskey",
    "access_key",
    "credential",
    "cookie",
    "session",
];

/// Replacement shown in place of a redacted value.
pub const REDACTED: &str = "***REDACTED***";

/// True when a config/metadata key looks like it carries a secret.
///
/// Used to mask Secret `data`, kubeconfig credentials, exec-plugin output and
/// anything rendered from cluster objects.
#[must_use]
pub fn is_sensitive_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    SENSITIVE_KEY_FRAGMENTS.iter().any(|frag| lower.contains(frag))
}

/// Mask a value when its key is sensitive; otherwise pass it through.
#[must_use]
pub fn redact_if_sensitive<'a>(key: &str, value: &'a str) -> std::borrow::Cow<'a, str> {
    if is_sensitive_key(key) {
        std::borrow::Cow::Borrowed(REDACTED)
    } else {
        std::borrow::Cow::Borrowed(value)
    }
}

/// Kubernetes Secret payloads: mask every value under `data`/`stringData`.
///
/// Returns a copy of the object with values replaced by `***REDACTED***`
/// (keys preserved so the UI can still list which keys exist).
#[must_use]
pub fn redact_secret_object(value: &serde_json::Value) -> serde_json::Value {
    let mut out = value.clone();
    if let Some(obj) = out.as_object_mut() {
        for field in ["data", "stringData"] {
            if let Some(map) = obj.get_mut(field).and_then(serde_json::Value::as_object_mut) {
                for v in map.values_mut() {
                    *v = serde_json::Value::String(REDACTED.to_owned());
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn detects_sensitive_keys_case_insensitively() {
        assert!(is_sensitive_key("client-key-data"));
        assert!(is_sensitive_key("Authorization"));
        assert!(is_sensitive_key("MY_API_KEY"));
        assert!(!is_sensitive_key("name"));
        assert!(!is_sensitive_key("image"));
    }

    #[test]
    fn redacts_only_sensitive_values() {
        assert_eq!(redact_if_sensitive("token", "abc123"), REDACTED);
        assert_eq!(redact_if_sensitive("name", "checkout-api"), "checkout-api");
    }

    #[test]
    fn secret_object_values_are_masked_but_keys_kept() {
        let secret = json!({
            "kind": "Secret",
            "data": { "CATALOG_PASSWORD": "czVwZXJzZWNyZXQ=", "USER": "YWxpY2U=" },
            "stringData": { "plain": "hunter2" }
        });
        let redacted = redact_secret_object(&secret);
        assert_eq!(redacted["data"]["CATALOG_PASSWORD"], REDACTED);
        assert_eq!(redacted["data"]["USER"], REDACTED);
        assert_eq!(redacted["stringData"]["plain"], REDACTED);
        assert_eq!(redacted["kind"], "Secret");
        // original untouched
        assert_eq!(secret["data"]["USER"], "YWxpY2U=");
    }

    #[test]
    fn redacted_marker_never_contains_original() {
        let s = format!("{}", redact_if_sensitive("password", "s3cr3t-value"));
        assert!(!s.contains("s3cr3t"));
    }
}
