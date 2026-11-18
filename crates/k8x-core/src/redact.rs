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

// ---------------------------------------------------------------------------
// CS-24-0: per-key Secret reveal — audit record, outcome, throttle (pure).
// The decoded value never enters this module: nothing here can hold it.
// ---------------------------------------------------------------------------

/// Largest decoded Secret value returned as text by `secret_reveal`
/// (OQ-24-7); larger ⇒ `tooLarge` with the length only.
pub const SECRET_REVEAL_MAX_BYTES: usize = 64 * 1024;

/// Reveals allowed per window within [`SECRET_REVEAL_THROTTLE_WINDOW`] (OQ-24-11).
pub const SECRET_REVEAL_THROTTLE_LIMIT: usize = 30;

/// Sliding window of the reveal throttle.
pub const SECRET_REVEAL_THROTTLE_WINDOW: std::time::Duration = std::time::Duration::from_secs(60);

/// Longest Secret/ConfigMap data key (Kubernetes `IsConfigMapKey`).
pub const MAX_SECRET_KEY_LEN: usize = 253;

/// Longest input kept per audit text field (before escaping).
const MAX_AUDIT_FIELD_CHARS: usize = 253;

/// Kubernetes data-key rule: 1..=253 chars of `[-._a-zA-Z0-9]`, not `.`,
/// `..` or starting with `..`.
#[must_use]
pub fn is_valid_secret_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= MAX_SECRET_KEY_LEN
        && key != "."
        && !key.starts_with("..")
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_'))
}

/// Result class of one reveal attempt, as written to the audit record.
/// `Failed` covers transport/auth/other API errors (additive to the design's
/// list so those attempts are not misreported as `Invalid`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RevealOutcome {
    Revealed,
    Binary,
    TooLarge,
    NotFound,
    Forbidden,
    Invalid,
    Throttled,
    Failed,
}

impl RevealOutcome {
    /// Stable lower-camel token for audit output.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Revealed => "revealed",
            Self::Binary => "binary",
            Self::TooLarge => "tooLarge",
            Self::NotFound => "notFound",
            Self::Forbidden => "forbidden",
            Self::Invalid => "invalid",
            Self::Throttled => "throttled",
            Self::Failed => "failed",
        }
    }

    /// Classify an API error by its HTTP status (403/404; everything else `Failed`).
    #[must_use]
    pub fn from_http_status(code: u16) -> Self {
        match code {
            403 => Self::Forbidden,
            404 => Self::NotFound,
            _ => Self::Failed,
        }
    }
}

/// One value-free audit record per reveal attempt. There is no field that
/// could carry the value or anything derived from it (no hash); `byte_len` is
/// the decoded length, known only once the key was read (`None` otherwise).
/// Text fields are escaped and bounded when rendered (they may be untrusted
/// IPC input on the `Invalid` path).
#[derive(Debug, Clone, Copy)]
pub struct SecretAuditRecord<'a> {
    pub window: &'a str,
    pub cluster: &'a str,
    pub namespace: &'a str,
    pub name: &'a str,
    pub key: &'a str,
    pub outcome: RevealOutcome,
    pub byte_len: Option<u32>,
}

impl SecretAuditRecord<'_> {
    /// `[window, cluster, namespace, name, key]`. `window` and `cluster`
    /// (app-assigned label; empty or the resolved binding id) are escaped to
    /// printable ASCII (`char::escape_default`) after keeping at most 253
    /// input chars. `namespace`, `name` and `key` are renderer-controlled
    /// (R-24-0-j): each is kept verbatim only if it has the shape a revealable
    /// Secret target can have (see [`audit_target_text`]); an empty field
    /// stays empty and anything else becomes [`AUDIT_INVALID_FIELD`]. A
    /// hostile caller therefore cannot inflate the audit line.
    #[must_use]
    pub fn fields(&self) -> [String; 5] {
        [
            audit_text(self.window),
            audit_text(self.cluster),
            audit_target_text(self.namespace, is_audit_namespace),
            audit_target_text(self.name, is_audit_object_name),
            audit_target_text(self.key, is_valid_secret_key),
        ]
    }
}

/// Placeholder written instead of a renderer-supplied target field that does
/// not have a valid shape (R-24-0-j).
pub const AUDIT_INVALID_FIELD: &str = "<invalid>";

/// Renderer-controlled audit field: empty ⇒ empty, valid shape ⇒ verbatim
/// (plain ASCII, nothing to escape), else [`AUDIT_INVALID_FIELD`].
fn audit_target_text(s: &str, valid: fn(&str) -> bool) -> String {
    if s.is_empty() || valid(s) {
        s.to_owned()
    } else {
        AUDIT_INVALID_FIELD.to_owned()
    }
}

/// DNS-1123 label charset and length (a Secret's namespace): 1..=63 of
/// `[a-z0-9-]`.
fn is_audit_namespace(s: &str) -> bool {
    (1..=63).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// DNS-1123 subdomain charset and length (a Secret's name): 1..=253 of
/// `[a-z0-9.-]`. A name the API server could never store as a Secret is
/// recorded as [`AUDIT_INVALID_FIELD`] even if the IPC validator let it pass.
fn is_audit_object_name(s: &str) -> bool {
    (1..=253).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'.'))
}

impl SecretAuditRecord<'_> {
    /// One value-free JSON line (no trailing newline) for the durable audit
    /// file (R-24-0-f). `unix_ms` is injected by the caller; `suppressed`
    /// counts throttled refusals not written one by one. Text fields are the
    /// escaped, bounded [`Self::fields`].
    #[must_use]
    pub fn json_line(&self, unix_ms: u64, suppressed: Option<u64>) -> String {
        let [window, cluster, namespace, name, key] = self.fields();
        serde_json::json!({
            "ts": unix_ms,
            "event": "secret_reveal",
            "window": window,
            "cluster": cluster,
            "namespace": namespace,
            "name": name,
            "key": key,
            "outcome": self.outcome.as_str(),
            "byteLen": self.byte_len,
            "suppressed": suppressed,
        })
        .to_string()
    }
}

/// Size cap of the durable reveal audit file; on overflow it is rotated to
/// one `.1` file (R-24-0-f; rotation in
/// `k8x_config::settings::append_line_rotating`).
pub const SECRET_AUDIT_MAX_BYTES: u64 = 4 * 1024 * 1024;

/// File name of the durable reveal audit (in the per-user audit directory,
/// `k8x_config::settings::audit_dir`; R-24-0-f/i).
pub const SECRET_AUDIT_FILE_NAME: &str = "secret-reveal.jsonl";

impl std::fmt::Display for SecretAuditRecord<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let [window, cluster, namespace, name, key] = self.fields();
        write!(
            f,
            "secret_reveal window=\"{window}\" cluster=\"{cluster}\" namespace=\"{namespace}\" \
             name=\"{name}\" key=\"{key}\" outcome={}",
            self.outcome.as_str()
        )?;
        match self.byte_len {
            Some(n) => write!(f, " bytes={n}"),
            None => f.write_str(" bytes=-"),
        }
    }
}

/// Escaped, bounded rendering of one audit text field.
fn audit_text(s: &str) -> String {
    s.chars()
        .take(MAX_AUDIT_FIELD_CHARS)
        .flat_map(char::escape_default)
        .collect()
}

/// Sliding-window reveal throttle keyed by window label (pure; the caller
/// injects `now`). Throttled attempts are not recorded, so a refused caller
/// is free again exactly one window after its oldest accepted reveal. Every
/// call prunes all expired buckets, so labels of closed windows do not
/// accumulate.
#[derive(Debug)]
pub struct RevealThrottle {
    limit: usize,
    window: std::time::Duration,
    buckets: std::collections::HashMap<String, std::collections::VecDeque<std::time::Instant>>,
}

impl RevealThrottle {
    #[must_use]
    pub fn new(limit: usize, window: std::time::Duration) -> Self {
        Self {
            limit,
            window,
            buckets: std::collections::HashMap::new(),
        }
    }

    /// Record one reveal for `label` at `now` if under the limit; `false` = throttled.
    pub fn try_acquire(&mut self, label: &str, now: std::time::Instant) -> bool {
        let window = self.window;
        let live = |t: &std::time::Instant| now.saturating_duration_since(*t) < window;
        self.buckets.retain(|_, hits| {
            while hits.front().is_some_and(|t| !live(t)) {
                hits.pop_front();
            }
            !hits.is_empty()
        });
        if self.limit == 0 {
            return false;
        }
        let hits = self.buckets.entry(label.to_owned()).or_default();
        if hits.len() >= self.limit {
            return false;
        }
        hits.push_back(now);
        true
    }

    /// Drop the bucket of a closed window.
    pub fn forget(&mut self, label: &str) {
        self.buckets.remove(label);
    }

    /// Number of labels with live hits.
    #[must_use]
    pub fn len(&self) -> usize {
        self.buckets.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.buckets.is_empty()
    }
}

/// Bounds the audit volume of a throttled window (R-24-0-c): at most one
/// `throttled` audit line per label per `period`; the refusals in between
/// are counted and never lost: the count is reported on the next throttled
/// line, or on the label's next allowed attempt ([`Self::on_allowed`]), or
/// by [`Self::prune`] when the label has been idle for two periods.
#[derive(Debug)]
pub struct ThrottleAuditGate {
    period: std::time::Duration,
    /// label ⇒ (last emitted line, refusals suppressed since then)
    entries: std::collections::HashMap<String, (std::time::Instant, u64)>,
}

impl ThrottleAuditGate {
    #[must_use]
    pub fn new(period: std::time::Duration) -> Self {
        Self {
            period,
            entries: std::collections::HashMap::new(),
        }
    }

    /// One throttled refusal for `label` at `now`. `Some(suppressed)` ⇒ emit
    /// one audit line now, reporting `suppressed` earlier silent refusals;
    /// `None` ⇒ stay silent (counted).
    pub fn on_throttled(&mut self, label: &str, now: std::time::Instant) -> Option<u64> {
        let period = self.period;
        match self.entries.get_mut(label) {
            Some((last, suppressed)) if now.saturating_duration_since(*last) < period => {
                *suppressed = suppressed.saturating_add(1);
                None
            }
            Some((last, suppressed)) => {
                let reported = *suppressed;
                *last = now;
                *suppressed = 0;
                Some(reported)
            }
            None => {
                self.entries.insert(label.to_owned(), (now, 0));
                Some(0)
            }
        }
    }

    /// `label` was allowed again: its throttling episode ends. Returns the
    /// refusals not yet reported (`Some(n)`, `n > 0`) so the caller puts
    /// them on this attempt's audit record.
    pub fn on_allowed(&mut self, label: &str) -> Option<u64> {
        self.entries
            .remove(label)
            .and_then(|(_, suppressed)| (suppressed > 0).then_some(suppressed))
    }

    /// Drop labels whose last throttled line is two periods old. Returns
    /// `(label, n)` for each dropped label with `n > 0` unreported refusals;
    /// the caller writes one summary line per entry.
    pub fn prune(&mut self, now: std::time::Instant) -> Vec<(String, u64)> {
        let keep = self.period.saturating_mul(2);
        let mut flushed = Vec::new();
        self.entries.retain(|label, (last, suppressed)| {
            let live = now.saturating_duration_since(*last) < keep;
            if !live && *suppressed > 0 {
                flushed.push((label.clone(), *suppressed));
            }
            live
        });
        flushed
    }

    /// Number of tracked labels.
    #[must_use]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

/// Outcome of the throttle step of one reveal attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SlotDecision {
    /// `pending`: refusals of the window's last throttling episode not yet
    /// reported; written on this attempt's audit record.
    Allowed { pending: Option<u64> },
    /// `audit`: `Some(suppressed)` ⇒ write one `throttled` line now;
    /// `None` ⇒ silent (counted).
    Throttled { audit: Option<u64> },
}

/// Per-window reveal throttle + audit gate (R-24-0-c), pure: the caller
/// owns the lock and injects `now`.
#[derive(Debug)]
pub struct RevealLimiter {
    throttle: RevealThrottle,
    gate: ThrottleAuditGate,
}

impl RevealLimiter {
    /// `limit` reveals per label per `window`; the gate period is `window`.
    #[must_use]
    pub fn new(limit: usize, window: std::time::Duration) -> Self {
        Self {
            throttle: RevealThrottle::new(limit, window),
            gate: ThrottleAuditGate::new(window),
        }
    }

    /// Take one slot for `label`. Also returns the idle gate entries whose
    /// unreported count must be written now as summary lines.
    pub fn take(&mut self, label: &str, now: std::time::Instant) -> (SlotDecision, Vec<(String, u64)>) {
        let flushed = self.gate.prune(now);
        let decision = if self.throttle.try_acquire(label, now) {
            SlotDecision::Allowed {
                pending: self.gate.on_allowed(label),
            }
        } else {
            SlotDecision::Throttled {
                audit: self.gate.on_throttled(label, now),
            }
        };
        (decision, flushed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::{Duration, Instant};

    #[test]
    fn audit_json_line_is_one_value_free_line() {
        let rec = SecretAuditRecord {
            window: "main",
            cluster: "kind-a",
            namespace: "ns",
            name: "db\n{\"x\":1}",
            key: "password",
            outcome: RevealOutcome::Revealed,
            byte_len: Some(12),
        };
        let line = rec.json_line(1_700_000_000_000, Some(3));
        assert!(!line.contains('\n'), "{line}");
        let v: serde_json::Value = serde_json::from_str(&line).unwrap_or_default();
        assert_eq!(v["event"], "secret_reveal");
        assert_eq!(v["ts"], 1_700_000_000_000_u64);
        assert_eq!(v["window"], "main");
        assert_eq!(v["cluster"], "kind-a");
        assert_eq!(v["key"], "password");
        assert_eq!(v["outcome"], "revealed");
        assert_eq!(v["byteLen"], 12);
        assert_eq!(v["suppressed"], 3);
        let keys: Vec<&String> = v.as_object().map(|o| o.keys().collect()).unwrap_or_default();
        assert_eq!(keys.len(), 10, "{keys:?}");
        assert!(v.get("value").is_none() && v.get("data").is_none());
    }

    #[test]
    fn audit_json_line_nulls_absent_numbers() {
        let rec = SecretAuditRecord {
            window: "w",
            cluster: "",
            namespace: "",
            name: "",
            key: "",
            outcome: RevealOutcome::Throttled,
            byte_len: None,
        };
        let v: serde_json::Value = serde_json::from_str(&rec.json_line(0, None)).unwrap_or_default();
        assert!(v["byteLen"].is_null() && v["suppressed"].is_null());
        assert_eq!(v["cluster"], "");
    }

    #[test]
    fn throttle_audit_gate_emits_once_per_period_and_counts_the_rest() {
        let mut gate = ThrottleAuditGate::new(Duration::from_secs(60));
        let t0 = Instant::now();
        assert_eq!(gate.on_throttled("main", t0), Some(0));
        for i in 1..=5 {
            assert_eq!(gate.on_throttled("main", t0 + Duration::from_secs(i)), None);
        }
        // another window is independent
        assert_eq!(gate.on_throttled("w2", t0 + Duration::from_secs(1)), Some(0));
        // next period: one line reporting the 5 silent refusals
        assert_eq!(gate.on_throttled("main", t0 + Duration::from_secs(60)), Some(5));
        assert_eq!(gate.on_throttled("main", t0 + Duration::from_secs(61)), None);
        assert_eq!(gate.len(), 2);
    }

    #[test]
    fn throttle_audit_gate_prunes_idle_labels() {
        let mut gate = ThrottleAuditGate::new(Duration::from_secs(60));
        let t0 = Instant::now();
        for label in ["a", "b", "c"] {
            assert_eq!(gate.on_throttled(label, t0), Some(0));
        }
        assert!(gate.prune(t0 + Duration::from_secs(119)).is_empty());
        assert_eq!(gate.len(), 3);
        assert_eq!(gate.on_throttled("d", t0 + Duration::from_secs(120)), Some(0));
        // a/b/c had nothing unreported: dropped silently
        assert!(gate.prune(t0 + Duration::from_secs(120)).is_empty());
        assert_eq!(gate.len(), 1);
        assert!(!gate.is_empty());
    }

    #[test]
    fn throttle_audit_gate_never_loses_a_suppressed_count() {
        let t0 = Instant::now();
        // burst, then the window is allowed again: the count rides on the
        // allowed attempt's record
        let mut gate = ThrottleAuditGate::new(Duration::from_secs(60));
        assert_eq!(gate.on_throttled("main", t0), Some(0));
        for i in 1..=969 {
            assert_eq!(gate.on_throttled("main", t0 + Duration::from_millis(i)), None);
        }
        assert_eq!(gate.on_allowed("main"), Some(969));
        assert_eq!(gate.on_allowed("main"), None, "reported once");
        assert!(gate.is_empty());
        // allowed with nothing pending reports nothing
        assert_eq!(gate.on_allowed("other"), None);

        // burst, then the window goes silent (closed): prune flushes it
        let mut gate = ThrottleAuditGate::new(Duration::from_secs(60));
        assert_eq!(gate.on_throttled("gone", t0), Some(0));
        for i in 1..=7 {
            assert_eq!(gate.on_throttled("gone", t0 + Duration::from_secs(i)), None);
        }
        assert!(gate.prune(t0 + Duration::from_secs(60)).is_empty());
        assert_eq!(
            gate.prune(t0 + Duration::from_secs(120)),
            vec![("gone".to_owned(), 7)]
        );
        assert!(gate.is_empty());
    }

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
