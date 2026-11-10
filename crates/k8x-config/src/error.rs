//! Config error type, mapped into the shared taxonomy (`k8x_core::K8xError`).

use thiserror::Error;

#[derive(Debug, Error)]
pub enum ConfigError {
    /// File is not valid JSONC. `message` comes from the parser and is safe to
    /// show (it contains positions, not values).
    #[error("invalid config file: {message}")]
    Parse { message: String },

    /// Dotted path does not exist in any layer.
    #[error("setting `{path}` not found — check the key name or run `k8x config schema`")]
    PathNotFound { path: String },

    /// A path segment addresses a non-object value.
    #[error("setting `{path}` is not an object — cannot descend into it")]
    NotAnObject { path: String },

    /// Operation outside current spike scope (see crate docs).
    #[error("unsupported config edit: {message}")]
    Unsupported { message: String },
}

impl From<ConfigError> for k8x_core::K8xError {
    fn from(e: ConfigError) -> Self {
        match &e {
            ConfigError::PathNotFound { path } | ConfigError::NotAnObject { path } => {
                k8x_core::K8xError::config(path.clone(), e.to_string())
            }
            _ => k8x_core::K8xError::config("<file>", e.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_into_shared_taxonomy() {
        let e = ConfigError::PathNotFound {
            path: "table.density".into(),
        };
        let mapped: k8x_core::K8xError = e.into();
        assert!(mapped.to_string().contains("table.density"));
    }
}
