//! Session nonce generation (CS-30 30-2a/30-2b, G1 M3).
//!
//! At least 128 bits from an injectable [`RandomSource`], unbiased encoding
//! (hex or base32: power-of-two alphabets, no modulo bias), fresh per session.
//! Any source failure fails closed: no nonce, so no integration and no chips.
//! [`OsRandom`] draws from the OS CSPRNG via `getrandom` (Q2 approved by the
//! maintainer 2026-11-20, tasks.md); the dependency adds no new lockfile crate.

use std::fmt;

/// Minimum random input per nonce (128 bits).
pub const NONCE_RANDOM_BYTES_MIN: usize = 16;

/// The random source failed. Static text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RandomError;

impl fmt::Display for RandomError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("secure random source unavailable")
    }
}

impl std::error::Error for RandomError {}

/// Source of cryptographically secure random bytes (tests inject their own).
pub trait RandomSource {
    /// Fill `buf` completely, or fail without a partial result being used.
    ///
    /// # Errors
    /// [`RandomError`] when the OS source fails.
    fn fill(&mut self, buf: &mut [u8]) -> Result<(), RandomError>;
}

/// The OS CSPRNG (`getrandom`, Q2 approved 2026-11-20). Any failure fails
/// closed: no nonce, so no integration and no chips.
#[derive(Debug, Clone, Copy, Default)]
pub struct OsRandom;

impl RandomSource for OsRandom {
    fn fill(&mut self, buf: &mut [u8]) -> Result<(), RandomError> {
        // All-or-nothing OS draw (BCryptGenRandom on Windows, getrandom(2)/
        // arc4random on Unix). On error the buffer contents are unspecified
        // and never used; the static RandomError carries no OS error content
        // (D3/M3: no nonce, path or system detail in errors).
        getrandom::fill(buf).map_err(|_| RandomError)
    }
}

/// One fresh nonce: `[A-Za-z0-9]`, valid for `osc::valid_nonce`, >= 128 bits.
///
/// Encoding: lowercase hex — a power-of-two alphabet (16), so every nibble of
/// every source byte maps to exactly one symbol with no modulo bias (G1 M3).
/// 16 source bytes → 32 chars; every byte matters, and the result is a pure
/// function of the drawn bytes (fresh per draw from a live source).
///
/// # Errors
/// [`RandomError`] when `source` fails (fail closed).
pub fn generate_nonce(source: &mut dyn RandomSource) -> Result<String, RandomError> {
    let mut bytes = [0u8; NONCE_RANDOM_BYTES_MIN];
    source.fill(&mut bytes)?;
    let mut nonce = String::with_capacity(NONCE_RANDOM_BYTES_MIN * 2);
    for byte in bytes {
        for nibble in [byte >> 4, byte & 0x0f] {
            // Radix 16 over 0..=15 always yields a digit; the fallback keeps
            // the path total without `unwrap` (production gate).
            nonce.push(char::from_digit(u32::from(nibble), 16).unwrap_or('0'));
        }
    }
    Ok(nonce)
}
