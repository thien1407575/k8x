//! `k8x-store` — local persistence (PLAN §5.6, Zone A).
//!
//! P0 skeleton. Scope when populated:
//! - SQLite (WAL): settings cache, favorites, history, **append-only audit**;
//! - OS keychain via `keyring` (Windows Credential Manager / macOS Keychain / libsecret)
//!   for tokens — never plaintext on disk;
//! - audit record: `ts, actor, cluster, tool, input_hash, risk, decision, result, duration`
//!   (redacted **before** write — uses `k8x_core::redact`).
