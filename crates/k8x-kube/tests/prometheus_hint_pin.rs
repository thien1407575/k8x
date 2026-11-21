//! CS-H4 finding H4-12 (G2-32-3 LOW-1): the history banner renders `state.hint`
//! from Rust verbatim, which is safe only while every Rust hint is static.
//! This pins the invariant at the source: every NON-declaration `hint:` field
//! in `prometheus.rs` is built from `prom_hint(..)` (a `&'static str` table),
//! never from a request, a response body or a format string. Planner-written
//! GREEN guard (passes today); a future `hint: format!(..)` turns it red.

const SRC: &str = include_str!("../src/prometheus.rs");

#[test]
fn every_prometheus_hint_value_comes_from_the_static_table() {
    let mut constructions = 0usize;
    for (n, line) in SRC.lines().enumerate() {
        let t = line.trim_start();
        if t.starts_with("//") {
            continue;
        }
        let Some(rest) = t.strip_prefix("hint:") else {
            continue;
        };
        let value = rest.trim();
        if value == "String," {
            continue; // a type declaration, not a construction
        }
        constructions += 1;
        assert!(
            value.starts_with("prom_hint(") && value.ends_with(".to_owned(),"),
            "prometheus.rs:{}: `hint:` must be `prom_hint(<reason>).to_owned()`, got `{value}`",
            n + 1
        );
    }
    assert!(
        constructions >= 2,
        "expected the history and discovery hint constructions, found {constructions}"
    );
}

#[test]
fn prom_hint_returns_only_static_string_literals() {
    let start = SRC
        .find("pub fn prom_hint(")
        .expect("prom_hint must exist");
    let rest = &SRC[start..];
    let end = rest.find("\n}\n").unwrap_or(rest.len());
    let body = &rest[..end];
    assert!(
        !body.contains("format!") && !body.contains(".to_string()") && !body.contains("String::from"),
        "prom_hint must stay a table of string literals"
    );
}
