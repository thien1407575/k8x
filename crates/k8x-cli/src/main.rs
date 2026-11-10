//! `k8x` — headless CLI (PLAN §5.7).
//!
//! P0 skeleton: no `clap` yet (added with approval in CS-01). Shares the
//! exact same crates as the GUI so behaviour never diverges (R7), and will
//! share the `k8x-intent` grammar with the in-app CLI bar (ADR-009).
//!
//! `anyhow` is allowed here: CLI is an application boundary.

mod commands;

fn main() {
    std::process::exit(commands::run(std::env::args().skip(1).collect()));
}
