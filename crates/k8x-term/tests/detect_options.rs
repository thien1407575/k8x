//! CS-30 slice 30-2 acceptance (RED) — `DetectOptions` + nonce generation.
//! G1 rulings M2 (private nonce, manual Debug, no Serialize/specta,
//! `from_validated`) and M3 (>= 128 bits, unbiased, fresh, RNG failure fails
//! closed). Planner-owned — READ-ONLY for implementers.
//!
//! Not black-box testable (reviewed by `security-reviewer` at G2 instead):
//! `open_detected` re-validating a nonce — no public path builds an invalid
//! `DetectOptions` (that is the point of M2).

use std::collections::{BTreeMap, BTreeSet};

use k8x_term::integration::nonce::{
    NONCE_RANDOM_BYTES_MIN, OsRandom, RandomError, RandomSource, generate_nonce,
};
use k8x_term::osc::valid_nonce;
use k8x_term::session::DetectOptions;

/// Deterministic source: bytes 0,1,2,… wrapping from `start`; counts bytes handed out.
struct Counting {
    next: u8,
    taken: usize,
}
impl Counting {
    fn new(start: u8) -> Self {
        Self {
            next: start,
            taken: 0,
        }
    }
}
impl RandomSource for Counting {
    fn fill(&mut self, buf: &mut [u8]) -> Result<(), RandomError> {
        for b in buf.iter_mut() {
            *b = self.next;
            self.next = self.next.wrapping_add(1);
            self.taken += 1;
        }
        Ok(())
    }
}

struct Failing;
impl RandomSource for Failing {
    fn fill(&mut self, _buf: &mut [u8]) -> Result<(), RandomError> {
        Err(RandomError)
    }
}

/// Constant-byte source (all-0x00 / all-0xFF): still a syntactically valid nonce.
struct Constant(u8);
impl RandomSource for Constant {
    fn fill(&mut self, buf: &mut [u8]) -> Result<(), RandomError> {
        buf.fill(self.0);
        Ok(())
    }
}

#[test]
fn nonce_uses_at_least_128_bits_of_source_and_is_valid() {
    let mut src = Counting::new(0);
    let nonce = generate_nonce(&mut src).expect("generates");
    assert!(
        src.taken >= NONCE_RANDOM_BYTES_MIN,
        "consumed {} bytes",
        src.taken
    );
    assert_eq!(NONCE_RANDOM_BYTES_MIN, 16);
    assert!(
        valid_nonce(&nonce),
        "valid for the OSC scanner: {} chars",
        nonce.len()
    );
    // hex (32) or base32 (26) at 128 bits — never shorter.
    assert!(nonce.len() >= 26, "len {}", nonce.len());
}

#[test]
fn nonce_alphabet_is_a_power_of_two_and_uniform() {
    // 256 nonces from a source that emits every byte value equally often.
    let mut src = Counting::new(0);
    let mut seen: BTreeSet<char> = BTreeSet::new();
    let mut counts = BTreeMap::<char, usize>::new();
    for _ in 0..256 {
        let n = generate_nonce(&mut src).expect("generates");
        for c in n.chars() {
            assert!(c.is_ascii_alphanumeric(), "non-alnum {c:?}");
            seen.insert(c);
            *counts.entry(c).or_default() += 1;
        }
    }
    // Hex (16) or base32 (32): power-of-two alphabets ⇒ no modulo bias (M3).
    assert!(
        seen.len() == 16 || seen.len() == 32,
        "alphabet size {}",
        seen.len()
    );
    let (min, max) = counts
        .values()
        .fold((usize::MAX, 0usize), |(lo, hi), &c| (lo.min(c), hi.max(c)));
    assert!(
        max * 100 <= min * 125,
        "skewed distribution: min {min}, max {max} over {} symbols",
        seen.len()
    );
}

/// Source: all `0x55` except byte `.0` which is `0xAA`.
struct Flip(usize);
impl RandomSource for Flip {
    fn fill(&mut self, buf: &mut [u8]) -> Result<(), RandomError> {
        buf.fill(0x55);
        if let Some(b) = buf.get_mut(self.0) {
            *b = 0xAA;
        }
        Ok(())
    }
}

#[test]
fn nonce_depends_on_every_source_byte_and_is_fresh_per_draw() {
    let a = generate_nonce(&mut Counting::new(0)).expect("a");
    let b = generate_nonce(&mut Counting::new(1)).expect("b");
    assert_ne!(a, b, "different source bytes must give different nonces");
    let again = generate_nonce(&mut Counting::new(0)).expect("again");
    assert_eq!(
        a, again,
        "same bytes ⇒ same encoding (pure function of the source)"
    );
    // consecutive draws from ONE stream differ (fresh per session)
    let mut src = Counting::new(7);
    let first = generate_nonce(&mut src).expect("1");
    let second = generate_nonce(&mut src).expect("2");
    assert_ne!(first, second);
    // flipping any one of the first 16 input bytes changes the output
    let base = generate_nonce(&mut Constant(0x55)).expect("base");
    for i in 0..NONCE_RANDOM_BYTES_MIN {
        let flipped = generate_nonce(&mut Flip(i)).expect("flip");
        assert_ne!(flipped, base, "byte {i} is ignored");
    }
}

#[test]
fn constant_sources_still_produce_valid_nonces() {
    for byte in [0x00u8, 0xFF] {
        let n = generate_nonce(&mut Constant(byte)).expect("generates");
        assert!(valid_nonce(&n));
    }
}

#[test]
fn rng_failure_fails_closed() {
    assert!(generate_nonce(&mut Failing).is_err());
    assert!(DetectOptions::from_source(&mut Failing).is_err());
    // static, content-free error text
    let text = RandomError.to_string();
    assert!(!text.is_empty());
    assert!(!text.contains('/') && !text.contains('\\'), "{text}");
}

#[test]
fn from_source_builds_options_from_a_good_source() {
    assert!(DetectOptions::from_source(&mut Counting::new(3)).is_ok());
}

#[test]
fn os_random_yields_valid_distinct_nonces() {
    // Needs the real OS CSPRNG (Q2: `getrandom`, or a maintainer-approved
    // alternative). Planner note: with no dependency this cannot be satisfied
    // without platform FFI — escalate (tasks.md Open questions Q11) if Q2 is refused.
    let a = generate_nonce(&mut OsRandom).expect("OS random available");
    let b = generate_nonce(&mut OsRandom).expect("OS random available");
    assert!(valid_nonce(&a) && valid_nonce(&b));
    assert_ne!(a, b, "128-bit nonces must not repeat");
    assert!(DetectOptions::random().is_ok());
}

#[test]
fn from_validated_accepts_only_the_nonce_charset_and_length() {
    let ok = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
    assert!(DetectOptions::from_validated(ok).is_ok());
    assert!(DetectOptions::from_validated(&"A".repeat(16)).is_ok());
    assert!(DetectOptions::from_validated(&"Z9".repeat(32)).is_ok());
    for bad in [
        "",
        "short",
        &"a".repeat(15),
        &"a".repeat(65),
        "abcdefabcdefabc;",
        "abcdefabcdefabc ",
        "abcdefabcdefabc\n",
        "abcdefabcdefabc-",
        "abcdefabcdefabcé",
        "abcdefabcdefabc\u{202e}",
        "abcdefabcdefabc\u{ff11}", // fullwidth digit
    ] {
        assert!(DetectOptions::from_validated(bad).is_err(), "accepted {bad:?}");
    }
}

#[test]
fn debug_never_prints_the_nonce() {
    let nonce = "q7Zk2mXw9LpT4vNb8RcY1sHd";
    let opts = DetectOptions::from_validated(nonce).expect("valid");
    for text in [format!("{opts:?}"), format!("{opts:#?}")] {
        assert!(!text.contains(nonce), "{text}");
        assert!(!text.contains(&nonce[..8]), "prefix leaked: {text}");
        assert!(!text.contains(&nonce[nonce.len() - 8..]), "suffix leaked: {text}");
    }
}

// Compile-time guards (M2): `DetectOptions` must implement neither
// `serde::Serialize` nor `specta::Type`. If one is ever implemented the
// ambiguous-impl trick below stops compiling (E0283).
trait AmbiguousIfSerialize<A> {
    fn check() {}
}
impl<T: ?Sized> AmbiguousIfSerialize<()> for T {}
impl<T: ?Sized + serde::Serialize> AmbiguousIfSerialize<u8> for T {}

trait AmbiguousIfSpecta<A> {
    fn check() {}
}
impl<T: ?Sized> AmbiguousIfSpecta<()> for T {}
impl<T: ?Sized + specta::Type> AmbiguousIfSpecta<u8> for T {}

#[test]
fn detect_options_is_not_serialize_nor_specta() {
    <DetectOptions as AmbiguousIfSerialize<_>>::check();
    <DetectOptions as AmbiguousIfSpecta<_>>::check();
}
