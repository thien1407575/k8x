//! `k8x-intent` — turns one `kubectl` / `k` / `oc` / `kubecolor` command line
//! into a navigation intent (CS-30, ADR-009, Zone B). Pure, std only, total
//! (never panics), fail closed: anything that is not a plain get / describe /
//! logs / exec read is refused with a typed reason.
//!
//! Frozen interface: `openspec/changes/cs-30-terminal-ui/design.md` §3.1.
//! The input is untrusted terminal text; it is parsed, never executed, and the
//! result never carries the raw command line.

/// Longer command lines are refused (`Refusal::TooLong`).
pub const MAX_LINE_BYTES: usize = 2048;
/// More tokens than this are refused (`Refusal::TooLong`).
pub const MAX_TOKENS: usize = 64;

/// The read verbs that produce an intent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verb {
    Get,
    Describe,
    Logs,
    Exec,
}

/// Namespace scope of the command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NsScope {
    /// No `-n` / `-A`: the terminal's pinned namespace applies.
    Unspecified,
    Named(String),
    /// `-A` / `--all-namespaces`.
    All,
}

/// A navigation intent (design §3.1).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NavIntent {
    pub verb: Verb,
    /// Lowercase kind token as typed (`po`, `deploy`, `deployment.apps`);
    /// `"pods"` when `logs` / `exec` name a bare pod.
    pub resource: String,
    pub name: Option<String>,
    pub namespace: NsScope,
    pub selector: Option<String>,
    pub container: Option<String>,
    pub follow: bool,
    pub watch: bool,
    /// The resource token is `secret` / `secrets` (group suffix ignored).
    pub touches_secrets: bool,
}

/// Why a kube command line produced no intent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    TooLong,
    Malformed,
    ShellSyntax,
    EnvPrefix,
    Verb,
    UnknownFlag,
    ContextOverride,
    File,
    Arity,
    InvalidName,
}

/// Result of [`parse_command_line`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseOutcome {
    Navigate(NavIntent),
    Unsupported(Refusal),
    /// Not a kubectl-family program (or an empty line): silently ignored.
    NotKube,
}

/// Parse one command line (design §3.1 rules).
#[must_use]
pub fn parse_command_line(_line: &str) -> ParseOutcome {
    // CS-30 [red] stub — implemented in slice 30-1.
    ParseOutcome::NotKube
}
