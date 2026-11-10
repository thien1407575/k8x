//! Shared error taxonomy (ARCHITECTURE §9).
//!
//! Every user-facing message must follow PRINCIPLES D7: *what broke + why +
//! next step*. Crates use `thiserror`; `anyhow` is only allowed at the
//! `k8x-cli` / `k8x-app` boundaries.

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum K8xError {
    /// Kubernetes API returned an error status.
    #[error("kubernetes api error {code}: {reason} — {hint}")]
    K8s {
        code: K8sErrorCode,
        reason: String,
        hint: String,
    },

    /// Authentication problem (expired token, exec plugin failure, bad cert).
    #[error("authentication failed: {0}")]
    Auth(String),

    /// Config file problem — invalid JSONC, schema violation, precedence conflict.
    #[error("config error at `{path}`: {message}")]
    Config { path: String, message: String },

    /// Policy engine refused the action (capability/RBAC/approval denied).
    #[error("denied by policy: {0}")]
    PolicyDenied(String),

    /// IPC payload failed validation at the Rust boundary.
    #[error("invalid ipc payload: {0}")]
    IpcValidation(String),
}

impl K8xError {
    /// Config helper: keeps call sites short and messages consistent.
    #[must_use]
    pub fn config(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self::Config {
            path: path.into(),
            message: message.into(),
        }
    }
}

/// Subset of HTTP status codes the app maps to distinct behaviour
/// (retry, relist, re-auth, actionable RBAC message...).
/// Serialized as the numeric status code (0 = unmapped).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum K8sErrorCode {
    Unauthorized,
    Forbidden,
    NotFound,
    Conflict,
    Gone,
    TooManyRequests,
    ServerError,
    Unknown,
}

impl K8sErrorCode {
    #[must_use]
    pub fn as_u16(self) -> u16 {
        match self {
            K8sErrorCode::Unauthorized => 401,
            K8sErrorCode::Forbidden => 403,
            K8sErrorCode::NotFound => 404,
            K8sErrorCode::Conflict => 409,
            K8sErrorCode::Gone => 410,
            K8sErrorCode::TooManyRequests => 429,
            K8sErrorCode::ServerError => 500,
            K8sErrorCode::Unknown => 0,
        }
    }

    #[must_use]
    pub fn from_u16(v: u16) -> Self {
        match v {
            401 => K8sErrorCode::Unauthorized,
            403 => K8sErrorCode::Forbidden,
            404 => K8sErrorCode::NotFound,
            409 => K8sErrorCode::Conflict,
            410 => K8sErrorCode::Gone,
            429 => K8sErrorCode::TooManyRequests,
            500 => K8sErrorCode::ServerError,
            _ => K8sErrorCode::Unknown,
        }
    }

    /// True when the caller lacks RBAC permission — UI must render the
    /// actionable "403: missing <verb> on <resource>" message (PRINCIPLES D6/D7).
    #[must_use]
    pub fn is_permission(self) -> bool {
        matches!(self, K8sErrorCode::Forbidden | K8sErrorCode::Unauthorized)
    }
}

impl Serialize for K8sErrorCode {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_u16(self.as_u16())
    }
}

impl<'de> Deserialize<'de> for K8sErrorCode {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        u16::deserialize(d).map(Self::from_u16)
    }
}

impl std::fmt::Display for K8sErrorCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.as_u16() == 0 {
            write!(f, "unknown status")
        } else {
            write!(f, "http {}", self.as_u16())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_codes_roundtrip() {
        for code in [401u16, 403, 404, 409, 410, 429, 500] {
            assert_eq!(K8sErrorCode::from_u16(code).as_u16(), code);
        }
        assert_eq!(K8sErrorCode::from_u16(599), K8sErrorCode::Unknown);
    }

    #[test]
    fn forbidden_is_permission_error() {
        assert!(K8sErrorCode::Forbidden.is_permission());
        assert!(!K8sErrorCode::Gone.is_permission());
    }

    #[test]
    fn serde_uses_numeric_code() {
        let json = serde_json::to_string(&K8sErrorCode::Gone).expect("test-only");
        assert_eq!(json, "410");
        let back: K8sErrorCode = serde_json::from_str("403").expect("test-only");
        assert_eq!(back, K8sErrorCode::Forbidden);
    }

    #[test]
    fn config_error_is_actionable() {
        let e = K8xError::config("table.density", "expected one of: compact, comfortable");
        let msg = e.to_string();
        assert!(msg.contains("table.density"));
        assert!(msg.contains("compact"));
    }
}
