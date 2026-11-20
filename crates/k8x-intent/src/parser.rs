//! Private implementation of [`crate::parse_command_line`] (CS-30 slice 30-1,
//! design §3.1). Pure and total: every input returns a typed outcome, nothing
//! panics, nothing is executed. Fail closed — anything outside the closed flag
//! table / read-verb grammar is refused with a reason, never guessed.

use crate::{MAX_LINE_BYTES, MAX_TOKENS, NavIntent, NsScope, ParseOutcome, Refusal, Verb};

/// Parse one command line per the frozen rules (design §3.1).
pub(crate) fn parse(line: &str) -> ParseOutcome {
    if line.len() > MAX_LINE_BYTES {
        return ParseOutcome::Unsupported(Refusal::TooLong);
    }
    let tokens = match tokenize(line) {
        Ok(tokens) => tokens,
        Err(reason) => return ParseOutcome::Unsupported(reason),
    };
    if tokens.len() > MAX_TOKENS {
        return ParseOutcome::Unsupported(Refusal::TooLong);
    }
    let Some((first, rest)) = tokens.split_first() else {
        return ParseOutcome::NotKube;
    };
    if is_env_prefix(first) {
        return ParseOutcome::Unsupported(Refusal::EnvPrefix);
    }
    if !is_kube_program(first) {
        return ParseOutcome::NotKube;
    }
    parse_args(rest)
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum Quote {
    None,
    Single,
    Double,
}

/// Whitespace split with `'…'` / `"…"` quoting; backslash is literal.
/// Unquoted shell metacharacters refuse; ONE unquoted `|` truncates the line
/// (everything after it is ignored and never scanned). `$` / backtick are
/// literal only inside single quotes.
fn tokenize(line: &str) -> Result<Vec<String>, Refusal> {
    let mut tokens: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut open = false; // a token is started (even an empty quoted one)
    let mut quote = Quote::None;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match quote {
            Quote::Single => {
                if c == '\'' {
                    quote = Quote::None;
                } else {
                    cur.push(c);
                }
            }
            Quote::Double => {
                if c == '"' {
                    quote = Quote::None;
                } else if c == '$' || c == '`' {
                    return Err(Refusal::ShellSyntax);
                } else {
                    cur.push(c);
                }
            }
            Quote::None => match c {
                '\'' => {
                    quote = Quote::Single;
                    open = true;
                }
                '"' => {
                    quote = Quote::Double;
                    open = true;
                }
                '|' => {
                    if chars.peek() == Some(&'|') {
                        return Err(Refusal::ShellSyntax);
                    }
                    if open {
                        tokens.push(std::mem::take(&mut cur));
                        open = false;
                    }
                    break; // first pipe wins; the rest is not scanned
                }
                ';' | '&' | '<' | '>' | '(' | ')' | '\n' | '\r' => {
                    return Err(Refusal::ShellSyntax);
                }
                '$' | '`' => return Err(Refusal::ShellSyntax),
                c if c.is_whitespace() => {
                    if open {
                        tokens.push(std::mem::take(&mut cur));
                        open = false;
                    }
                }
                c => {
                    cur.push(c);
                    open = true;
                }
            },
        }
    }
    if quote != Quote::None {
        return Err(Refusal::Malformed);
    }
    if open {
        tokens.push(cur);
    }
    Ok(tokens)
}

/// A leading `VAR=value` assignment token (D5: env prefix overrides the pin).
fn is_env_prefix(token: &str) -> bool {
    match token.split_once('=') {
        Some((name, _)) => !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'),
        None => false,
    }
}

/// Program = basename of the first token, lowercased, `.exe` stripped.
fn is_kube_program(token: &str) -> bool {
    let base = token.rsplit(['/', '\\']).next().unwrap_or(token);
    let base = base.to_ascii_lowercase();
    let name = base.strip_suffix(".exe").unwrap_or(base.as_str());
    matches!(name, "kubectl" | "k" | "oc" | "kubecolor")
}

// ---------------------------------------------------------------------------
// Flags
// ---------------------------------------------------------------------------

/// Where a value flag's value goes (only the intent-relevant ones are kept).
#[derive(Clone, Copy, PartialEq, Eq)]
enum ValueSlot {
    Namespace,
    Selector,
    Container,
    /// `-o` and the consumed-but-not-modelled flags (`--tail`, `--since`, …).
    Discard,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum BoolSlot {
    AllNamespaces,
    Watch,
    Follow,
    /// Accepted, no intent field (`-p`, `-i`, `-t`, `--show-labels`, …).
    Ignored,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum FlagKind {
    Identity,
    Value(ValueSlot),
    Bool(BoolSlot),
    File,
    Unknown,
}

/// D5 identity / cluster override flags — checked before anything else on a
/// flag, in every position (except after `--`, which ends parsing).
fn is_identity_long(name: &str) -> bool {
    matches!(
        name,
        "context"
            | "cluster"
            | "user"
            | "kubeconfig"
            | "server"
            | "token"
            | "certificate-authority"
            | "insecure-skip-tls-verify"
            | "tls-server-name"
            | "username"
            | "password"
            | "proxy-url"
    ) || name.starts_with("as")
        || name.starts_with("client-")
}

fn long_flag_kind(name: &str, verb: Option<Verb>) -> FlagKind {
    if is_identity_long(name) {
        return FlagKind::Identity;
    }
    match name {
        "namespace" => FlagKind::Value(ValueSlot::Namespace),
        "selector" => FlagKind::Value(ValueSlot::Selector),
        "container" => FlagKind::Value(ValueSlot::Container),
        "output" => FlagKind::Value(ValueSlot::Discard),
        "tail" | "since" | "since-time" | "field-selector" | "sort-by" => FlagKind::Value(ValueSlot::Discard),
        "all-namespaces" => FlagKind::Bool(BoolSlot::AllNamespaces),
        "watch" | "watch-only" => FlagKind::Bool(BoolSlot::Watch),
        "follow" if verb == Some(Verb::Logs) => FlagKind::Bool(BoolSlot::Follow),
        "previous" | "quiet" | "show-labels" | "no-headers" | "timestamps" | "all-containers"
        | "ignore-not-found" | "prefix" | "show-kind" => FlagKind::Bool(BoolSlot::Ignored),
        "filename" if matches!(verb, None | Some(Verb::Get | Verb::Describe)) => FlagKind::File,
        _ => FlagKind::Unknown,
    }
}

/// Short flags: value shorts may carry an attached value (`-nfoo`, `-n=foo`);
/// the only accepted combinations are the closed table (`-it`, `-ti`, …).
fn short_flag_kind(short: &str, verb: Option<Verb>) -> (FlagKind, &str) {
    let Some(first) = short.as_bytes().first() else {
        return (FlagKind::Unknown, "");
    };
    let attached = short.get(1..).unwrap_or("");
    match first {
        b's' => (FlagKind::Identity, ""),
        b'n' => (FlagKind::Value(ValueSlot::Namespace), attached),
        b'l' => (FlagKind::Value(ValueSlot::Selector), attached),
        b'c' => (FlagKind::Value(ValueSlot::Container), attached),
        b'o' => (FlagKind::Value(ValueSlot::Discard), attached),
        b'f' => match verb {
            Some(Verb::Logs) => (FlagKind::Bool(BoolSlot::Follow), ""),
            None | Some(Verb::Get | Verb::Describe) => (FlagKind::File, ""),
            Some(Verb::Exec) => (FlagKind::Unknown, ""),
        },
        _ => match short {
            "A" => (FlagKind::Bool(BoolSlot::AllNamespaces), ""),
            "w" => (FlagKind::Bool(BoolSlot::Watch), ""),
            "p" | "i" | "t" | "it" | "ti" | "q" => (FlagKind::Bool(BoolSlot::Ignored), ""),
            _ => (FlagKind::Unknown, ""),
        },
    }
}

#[derive(Clone, PartialEq, Eq)]
struct FlagState {
    namespace: NsScope,
    selector: Option<String>,
    container: Option<String>,
    follow: bool,
    watch: bool,
}

impl FlagState {
    fn new() -> Self {
        Self {
            namespace: NsScope::Unspecified,
            selector: None,
            container: None,
            follow: false,
            watch: false,
        }
    }

    fn set_value(&mut self, slot: ValueSlot, value: &str) -> Result<(), Refusal> {
        match slot {
            ValueSlot::Namespace => {
                if !valid_namespace(value) {
                    return Err(Refusal::InvalidName);
                }
                self.namespace = NsScope::Named(value.to_owned());
            }
            ValueSlot::Selector => {
                if !valid_selector(value) {
                    return Err(Refusal::InvalidName);
                }
                self.selector = Some(value.to_owned());
            }
            ValueSlot::Container => {
                if !valid_container(value) {
                    return Err(Refusal::InvalidName);
                }
                self.container = Some(value.to_owned());
            }
            ValueSlot::Discard => {}
        }
        Ok(())
    }

    fn set_bool(&mut self, slot: BoolSlot) {
        match slot {
            BoolSlot::AllNamespaces => self.namespace = NsScope::All,
            BoolSlot::Watch => self.watch = true,
            BoolSlot::Follow => self.follow = true,
            BoolSlot::Ignored => {}
        }
    }
}

// ---------------------------------------------------------------------------
// Argument walk
// ---------------------------------------------------------------------------

fn parse_args(rest: &[String]) -> ParseOutcome {
    let mut verb: Option<Verb> = None;
    let mut positionals: Vec<&str> = Vec::new();
    let mut flags = FlagState::new();
    let mut i = 0;
    while let Some(token) = rest.get(i) {
        let token = token.as_str();
        if token == "--" {
            break; // exec: everything after belongs to the container command
        }
        if token.starts_with('-') && token.len() > 1 {
            let consumed = match apply_flag(token, rest.get(i + 1), verb, &mut flags) {
                Ok(consumed) => consumed,
                Err(reason) => return ParseOutcome::Unsupported(reason),
            };
            i += consumed;
            continue;
        }
        match verb {
            None => {
                verb = Some(match token {
                    "get" => Verb::Get,
                    "describe" => Verb::Describe,
                    "logs" => Verb::Logs,
                    "exec" => Verb::Exec,
                    _ => return ParseOutcome::Unsupported(Refusal::Verb),
                });
            }
            Some(_) => positionals.push(token),
        }
        i += 1;
    }
    let Some(verb) = verb else {
        return ParseOutcome::Unsupported(Refusal::Verb);
    };
    match build_intent(verb, &positionals, flags) {
        Ok(intent) => ParseOutcome::Navigate(intent),
        Err(reason) => ParseOutcome::Unsupported(reason),
    }
}

/// Classify one flag token and apply it. Returns the number of tokens consumed
/// (1, or 2 when a value flag takes the following token). Identity flags are
/// refused before any other classification; missing values are `Malformed`.
fn apply_flag(
    token: &str,
    next: Option<&String>,
    verb: Option<Verb>,
    flags: &mut FlagState,
) -> Result<usize, Refusal> {
    if let Some(long) = token.strip_prefix("--") {
        let (name, inline) = match long.split_once('=') {
            Some((name, value)) => (name, Some(value)),
            None => (long, None),
        };
        return match long_flag_kind(name, verb) {
            FlagKind::Identity => Err(Refusal::ContextOverride),
            FlagKind::File => Err(Refusal::File),
            FlagKind::Unknown => Err(Refusal::UnknownFlag),
            FlagKind::Bool(slot) => {
                if inline.is_some() {
                    // `--watch=…` forms are outside the frozen table.
                    return Err(Refusal::UnknownFlag);
                }
                flags.set_bool(slot);
                Ok(1)
            }
            FlagKind::Value(slot) => {
                let value = match inline {
                    Some(value) => value,
                    None => match next {
                        Some(value) => value.as_str(),
                        None => return Err(Refusal::Malformed),
                    },
                };
                flags.set_value(slot, value)?;
                Ok(if inline.is_some() { 1 } else { 2 })
            }
        };
    }
    // short flag (token starts with '-' and is longer than 1)
    let short = token.get(1..).unwrap_or("");
    let (kind, attached) = short_flag_kind(short, verb);
    match kind {
        FlagKind::Identity => Err(Refusal::ContextOverride),
        FlagKind::File => Err(Refusal::File),
        FlagKind::Unknown => Err(Refusal::UnknownFlag),
        FlagKind::Bool(slot) => {
            flags.set_bool(slot);
            Ok(1)
        }
        FlagKind::Value(slot) => {
            let attached = attached.strip_prefix('=').unwrap_or(attached);
            if attached.is_empty() {
                let Some(value) = next else {
                    return Err(Refusal::Malformed);
                };
                flags.set_value(slot, value.as_str())?;
                Ok(2)
            } else {
                flags.set_value(slot, attached)?;
                Ok(1)
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Positionals -> intent
// ---------------------------------------------------------------------------

fn build_intent(verb: Verb, positionals: &[&str], mut flags: FlagState) -> Result<NavIntent, Refusal> {
    if positionals.iter().any(|p| p.contains(',')) {
        return Err(Refusal::Arity); // comma lists are never one navigable object
    }
    let (resource, name) = match verb {
        Verb::Get | Verb::Describe => get_positionals(positionals)?,
        Verb::Logs => {
            let (resource, name, container) = logs_positionals(positionals, flags.selector.is_some())?;
            if let Some(container) = container {
                flags.container = Some(container); // 2nd positional of `logs`
            }
            (resource, name)
        }
        Verb::Exec => match positionals {
            [single] => pod_positional(single)?,
            _ => return Err(Refusal::Arity),
        },
    };
    let touches_secrets = matches!(resource.split('.').next(), Some("secret" | "secrets"));
    Ok(NavIntent {
        verb,
        resource,
        name,
        namespace: flags.namespace,
        selector: flags.selector,
        container: flags.container,
        follow: flags.follow,
        watch: flags.watch,
        touches_secrets,
    })
}

/// `get|describe <kind>[ <name>]` or `<kind>/<name>`; nothing else.
fn get_positionals(positionals: &[&str]) -> Result<(String, Option<String>), Refusal> {
    let (kind, name) = match positionals {
        [] => return Err(Refusal::Arity),
        [single] => match split_kind_name(single) {
            Some((kind, name)) => (kind, Some(name)),
            None if single.contains('/') => return Err(Refusal::InvalidName),
            None => (*single, None),
        },
        [first, second] => {
            if first.contains('/') {
                return Err(Refusal::Arity); // <kind>/<name> plus another name
            }
            (*first, Some(*second))
        }
        _ => return Err(Refusal::Arity),
    };
    let resource = validated_kind(kind)?;
    if let Some(name) = name
        && !valid_name(name)
    {
        return Err(Refusal::InvalidName);
    }
    Ok((resource, name.map(str::to_owned)))
}

/// `logs <pod>` / `<kind>/<name>` / `<pod> <container>`; `-l` with no pod.
/// The third return slot is the container named by a second positional.
fn logs_positionals(
    positionals: &[&str],
    has_selector: bool,
) -> Result<(String, Option<String>, Option<String>), Refusal> {
    match positionals {
        [] if has_selector => Ok(("pods".to_owned(), None, None)),
        [] => Err(Refusal::Arity),
        [single] => {
            let (resource, name) = pod_positional(single)?;
            Ok((resource, name, None))
        }
        [first, second] => {
            if first.contains('/') {
                return Err(Refusal::Arity);
            }
            if !valid_name(first) || !valid_container(second) {
                return Err(Refusal::InvalidName);
            }
            Ok((
                "pods".to_owned(),
                Some((*first).to_owned()),
                Some((*second).to_owned()),
            ))
        }
        _ => Err(Refusal::Arity),
    }
}

/// One bare pod name (resource `pods`) or `<kind>/<name>`.
fn pod_positional(single: &str) -> Result<(String, Option<String>), Refusal> {
    match split_kind_name(single) {
        Some((kind, name)) => {
            let resource = validated_kind(kind)?;
            if !valid_name(name) {
                return Err(Refusal::InvalidName);
            }
            Ok((resource, Some(name.to_owned())))
        }
        None if single.contains('/') => Err(Refusal::InvalidName),
        None => {
            if !valid_name(single) {
                return Err(Refusal::InvalidName);
            }
            Ok(("pods".to_owned(), Some(single.to_owned())))
        }
    }
}

/// Lowercase the kind token as typed, then validate; `all` is never navigable.
fn validated_kind(kind: &str) -> Result<String, Refusal> {
    let resource = kind.to_ascii_lowercase();
    if resource == "all" {
        return Err(Refusal::Arity);
    }
    if !valid_resource(&resource) {
        return Err(Refusal::InvalidName);
    }
    Ok(resource)
}

/// Exactly one `/`, both sides non-empty.
fn split_kind_name(token: &str) -> Option<(&str, &str)> {
    let (kind, name) = token.split_once('/')?;
    if kind.is_empty() || name.is_empty() || name.contains('/') {
        return None;
    }
    Some((kind, name))
}

// ---------------------------------------------------------------------------
// Charset / length validation (all bounds are byte bounds)
// ---------------------------------------------------------------------------

/// Resource token: `[a-z0-9.]+`, ≤ 253 bytes (already lowercased).
fn valid_resource(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 253
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.')
}

/// Object name: `[A-Za-z0-9._:-]`, ≤ 253 bytes, never `.` or `..`.
fn valid_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 253
        && s != "."
        && s != ".."
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// Namespace: DNS-1123 label, ≤ 63 bytes.
fn valid_namespace(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 63
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && s.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && s.as_bytes().last().is_some_and(u8::is_ascii_alphanumeric)
}

/// Container: `[a-z0-9-]`, ≤ 63 bytes.
fn valid_container(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 63
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Selector: ≤ 256 bytes, ASCII printable only — no control characters, no
/// non-ASCII (bidi / homoglyph hardening, G1 security review M7).
fn valid_selector(s: &str) -> bool {
    s.len() <= 256 && s.bytes().all(|b| (0x20..0x7f).contains(&b))
}
