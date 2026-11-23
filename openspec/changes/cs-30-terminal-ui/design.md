# cs-30-terminal-ui — Terminal ⇄ UI (OSC 133 detector, "Open in UI" chip, linkify, CLI bar `:`, k9s aliases)

- Zone: **B** (`crates/k8x-intent` new, `crates/k8x-term`, `crates/k8x-app/src/terminal.rs`) + **C** (`ui/`). **No Zone A file.** (Zone A items found and deliberately avoided: Tauri capabilities, `k8x-config` settings schema, `crates/k8x-term/src/sensitive/*`, `*redact*`, `zones.toml`.)
- Implementer: 30-1 Sonnet (Zone B, frozen interfaces); 30-2 Sonnet, **blocking** G2 incl. `security-reviewer` (defines interfaces 30-3 depends on, touches PTY spawn); 30-3 cheap model via OpenCode (Zone C). `security-reviewer` also reviews this **design** at G1 (Zone B).
- New dependencies: **NONE external.** One new *workspace-internal* crate `k8x-intent` (std only; already in the ARCHITECTURE crate map and `zones.toml` Zone B; `members = ["crates/*"]` picks it up). `k8x-term` gains a path dependency on it. Whether an internal crate counts as a "dependency" is Q1.
- Wire changes: 30-2 adds two `TerminalEvent` variants → `bindings.ts` regenerated (Rust lane). **No new Tauri command, no capability change, no new setting.**

## 1. Context
ADR-009 (`docs/vi/PLAN.md`), `docs/vi/design/terminal-ui-mapping.md` (v0.2), foundation-review §3 (BLOCKERs: OSC is untrusted → nonce; navigate/inspect only; local shell only), DECISIONS #15 (decorations), #16 (mirror OFF — P3), #17 (kubectl / k / oc), #29/#34/#35 (context pin; agents never switch context), #46. Existing: `crates/k8x-term` (CS-10a/b: `SessionManager`, `PinStatus`, Channel `TerminalEvent`), `ui/src/components/terminal/TerminalView.tsx`, `ui/src/lib/commands/jump.ts` (the `:` grammar, CS-16a/b — the CLI bar must reuse it, no second grammar).

## 2. Decisions
- **D1 Observer, not owner.** Rust scans the PTY byte stream with a small, std-only, stateful **OSC scanner** (no VTE/grid crate). `alacritty_terminal` (ADR-009's grid owner) would be a new dependency → deferred (Q1). Consequences: Rust does **not** know grid coordinates; linkify (which needs the grid) is done **UI-side** from the xterm.js buffer (D6). Bytes are passed to the existing output path **unchanged** (the scanner takes `&[u8]`, never returns bytes).
- **D2 argv is the intent source; output is never scraped for navigation.** The command line comes from the shell-integration mark (`633;E`) and is parsed by `k8x_intent::parse_command_line`. Output text is only used for linkify names (D6), never to decide where a chip navigates.
- **D3 Marks are untrusted unless they carry the session nonce.** Every k8x mark ends with a field `n=<nonce>`; `kubectl logs`, `cat`, a hostile `kubectl exec` session can print any OSC but not the nonce. Marks without / with a wrong nonce are dropped and counted (`dropped_marks`, saturating `u32`, no content kept). The nonce is generated per session by `k8x-term` (`DetectOptions::random()`; source: Q2 — `crates/k8x-app/Cargo.toml` is Zone A), validated `[A-Za-z0-9]{16,64}`, never logged, never put in an IPC payload, error, or `Debug` output. *Residual (accepted by design):* a process that runs *inside* the user's shell as the user can read its env/args and forge marks — the same trust level as the shell itself; the threat addressed is forged marks in **output data**.
- **D4 Chips navigate; they never execute.** Allowed intents: `get` / `describe` / `logs` / `exec` (→ the *inspector* of the target, **not** an exec session). Every other verb (`delete`, `apply`, `edit`, `scale`, `config`, `port-forward`, …) yields **no actionable chip** (`Unsupported(Verb)`). Nothing is ever written to the PTY by a chip, link or CLI-bar action (tested in 30-3). Intents never prefill the CLI bar or the terminal.
- **D5 Cluster identity is the pin, not the argv.** A chip is offered only when (a) the session's last `PinStatus` is `applied` and (b) the command line carries none of the identity/cluster override flags (`--context`, `--cluster`, `--user`, `--kubeconfig`, `-s/--server`, `--token`, `--as*`, `--certificate-authority`, `--client-*`, `--insecure-skip-tls-verify`, `--tls-server-name`, `--username`, `--password`, `--proxy-url`) and no leading `VAR=value` env prefix (`KUBECONFIG=…`). Violations → `Unsupported(ContextOverride | EnvPrefix)` (silent). `lost` / `notApplied` pin → chips hidden, the terminal shows its existing pin notice. The chip's target is always **this window's bound cluster** (CS-23); `kubectl config use-context` is never parsed or adopted (#29, #34).
- **D6 Linkify is UI-side and cache-bound.** After a detected `get` finishes, the UI scans only the rows of that command's output in the xterm buffer, finds the header row (`NAME` or `NAMESPACE`+`NAME`), takes the NAME cell of each row and links it **only if the name exists in a k8x live cache** (pods watch cache, the active resource table) for the intent's namespace. No watcher/cache → no link; k8x never opens a watcher just to linkify (foundation-review MAJOR). Ctrl/Cmd+click opens the Inspector; plain click selects text as usual. Commands with `touches_secrets` are **never** linkified. Links are dropped on terminal resize/reflow (spike criterion S1). OSC 8 hyperlinks stay never-opened (CS-10a).
- **D7 Fail-safe detector.** Release profile is `panic = "abort"`, so "detector dies, terminal lives" cannot rely on unwinding. The scanner/detector run **inline on the reader thread**, are single-pass O(n), allocate only bounded buffers, contain no `unwrap/expect/panic!`/panicking indexing and use saturating arithmetic; a deterministic arbitrary-byte loop test pins "never panics". There is no channel to block: detection can never back-pressure the PTY credit window (CS-10a).
- **D8 Integration only for local shells.** Spawn-time injection (slice 30-2): PowerShell via `-NoExit -Command <inline script>`; bash/zsh/fish via a script in a **private per-instance directory** (owner-only, `create_new`, removed on session end, swept for dead instances — the #29 overlay rules; this is not a credential file) referenced by `--rcfile` / `ZDOTDIR` / `--init-command`. Never into pod exec (`PodExecManager`), never edits the user's rc files, never types into the PTY, never touches `KUBECONFIG` (the pin overlay stays the only thing that sets it), skipped for WSL (pin `notApplied`). Script text is a compiled-in constant; the only substituted value is the validated nonce. First task of 30-2: probe that ConPTY passes OSC 133/633 through unchanged on Windows 11; if not, integration reports "unavailable" and no chips appear (graceful) and the maintainer is told (Q5).
- **D9 No output retention.** Terminal output is never logged, persisted, sent over IPC beyond the existing `Output` events, or sent to an AI path in P2. The wire carries **intent fields** (validated charset, bounded) and a display `label` built from them — never the raw command line (argv may hold secrets).
- **D10 Output events split at the `C` mark.** So the UI can register an xterm marker exactly where the command's output starts, 30-2 splits the `Output` chunk containing a valid `C` mark into `Output(prefix incl. mark)`, `Detected`, `Output(rest)`; concatenated `data` is byte-identical and `bytes` credit sums are unchanged (`seq` increments per event as today).

## 3. Frozen interfaces — Rust (stubs committed with the red tests)

### 3.1 `k8x_intent` (new crate, std only) — slice 30-1
```rust
pub const MAX_LINE_BYTES: usize = 2048;   // longer lines → Unsupported(TooLong)
pub const MAX_TOKENS: usize = 64;         // more tokens → Unsupported(TooLong)

#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub enum Verb { Get, Describe, Logs, Exec }
#[derive(Debug, Clone, PartialEq, Eq)]       pub enum NsScope { Unspecified, Named(String), All }
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NavIntent {
    pub verb: Verb,
    pub resource: String,          // lowercase kind token as typed ("po", "deploy", "deployment.apps"); "pods" when logs/exec name a bare pod
    pub name: Option<String>,
    pub namespace: NsScope,
    pub selector: Option<String>,  // -l/--selector, ≤ 256 bytes, no control chars
    pub container: Option<String>, // -c/--container or 2nd positional of `logs`
    pub follow: bool,              // logs -f/--follow
    pub watch: bool,               // get -w/--watch/--watch-only
    pub touches_secrets: bool,     // resource token is secret|secrets (group suffix ignored)
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal { TooLong, Malformed, ShellSyntax, EnvPrefix, Verb, UnknownFlag, ContextOverride, File, Arity, InvalidName }
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseOutcome { Navigate(NavIntent), Unsupported(Refusal), NotKube }
pub fn parse_command_line(line: &str) -> ParseOutcome;
```
Rules (the acceptance tests pin each): program = basename of the first token, lowercased, `.exe` stripped, in `{kubectl, k, oc, kubecolor}` else `NotKube` (a leading `VAR=value` token → `EnvPrefix`). Tokenizer: whitespace split, `'…'` and `"…"` quoting, backslash is literal, unterminated quote → `Malformed`. Unquoted `; & < > ( )` or newline, `||`/`&&`, or any `$` / backtick outside single quotes (so also inside double quotes; inside single quotes they are literal, e.g. `exec … -- sh -c 'echo $HOME'`) → `ShellSyntax`; **one** unquoted `|` is allowed and everything after it is ignored and not scanned (the first command is parsed). Global flags may precede the verb. Verb ∈ get/describe/logs/exec else `Verb`. Flag table is closed: value flags `-n/--namespace -l/--selector -c/--container -o/--output --tail --since --since-time --field-selector --sort-by`; bool flags `-A/--all-namespaces -w/--watch --watch-only -f/--follow(logs) -p/--previous -i -t -it -ti -q/--quiet --show-labels --no-headers --timestamps --all-containers --ignore-not-found --prefix --show-kind`; `-f/--filename` on get/describe → `File`; `-nfoo` and `--flag=value` forms accepted; any other `-…` → `UnknownFlag`; identity flags (D5) → `ContextOverride` (checked before anything else on a flag). `--` ends parsing (exec). Names: ≤ 253 bytes `[A-Za-z0-9._:-]`, not `.`/`..`; namespace: DNS-1123 label ≤ 63; resource token `[a-z0-9.]+` ≤ 253; container `[a-z0-9-]` ≤ 63 — else `InvalidName`. Positionals: `get|describe <kind>[ <name>]` or `<kind>/<name>`; ≥ 2 names, a comma list (`po,svc`), `all`, or none → `Arity`. `logs|exec <pod>` / `<kind>/<name>`; `logs` may also have `-l` with no pod; `exec` needs a name and ≤ 1 positional before `--`. The function is total: never panics on any input (pinned).

### 3.2 `k8x_term::osc` and `k8x_term::detector` — slice 30-1
```rust
// osc.rs
pub const MAX_OSC_PAYLOAD: usize = 4096;       // bytes buffered per sequence; longer → dropped
pub const NONCE_MIN_LEN: usize = 16; pub const NONCE_MAX_LEN: usize = 64;
#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub struct NonceError;
pub fn valid_nonce(nonce: &str) -> bool;
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mark { PromptStart, InputStart, OutputStart, CommandFinished { exit_code: Option<i32> }, CommandLine(String) }
pub struct OscScanner { /* private; manual Debug that never prints the nonce or buffer */ }
impl OscScanner {
    pub fn new(nonce: &str) -> Result<Self, NonceError>;
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<Mark>;   // chunk-boundary safe; never panics
    pub fn dropped_marks(&self) -> u32;                  // 133/633 payloads dropped (any reason); saturating
    pub fn pending_bytes(&self) -> usize;                // ≤ MAX_OSC_PAYLOAD at all times
}
// detector.rs
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DetectorEvent { Started { id: u32, intent: k8x_intent::NavIntent }, Finished { id: u32, exit_code: Option<i32> } }
pub struct CommandDetector { /* private */ }
impl CommandDetector {
    pub fn new(nonce: &str) -> Result<Self, NonceError>;
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<DetectorEvent>;
    pub fn dropped_marks(&self) -> u32;
}
```
Mark grammar (payload between `ESC ]` and `BEL` | `ESC \`; 8-bit OSC is not recognised): `<ps>;<kind>[;<arg>];n=<nonce>` — `133;A` PromptStart, `133;B` InputStart, `133;C` OutputStart, `133;D[;<exit>]` CommandFinished (`exit` = decimal `i32`; absent ⇒ `None`; unparsable ⇒ dropped), `633;E;<cmd>` CommandLine. `<cmd>` escaping: `\\` → `\`, `\xNN` → byte `NN` (so `;` is `\x3b`); the result must be UTF-8, contain no C0 control character other than TAB and be ≤ `MAX_LINE_BYTES`, else dropped. Any other `ps` (0, 2, 7, 8, 1337, …) is ignored silently (not counted). Detector: `PromptStart` clears any pending line; `CommandLine` stores it (latest wins); `OutputStart` takes the pending line, `parse_command_line`s it and — **only for `Navigate`** — assigns `id` (1, 2, … per detector, saturating) and emits `Started`; `CommandFinished` emits `Finished{id}` only for a `Started` id still running; `Unsupported` / `NotKube` produce **no event**. A forged/unknown mark never produces an event.

### 3.3 Wire + spawn — slice 30-2 (shapes frozen now; stubs/tests are written with 30-2)
```rust
// k8x_term::wire — additive; existing variants and tests untouched
TerminalEvent::Detected        { seq: u32, id: u32, intent: DetectedIntent }
TerminalEvent::CommandFinished { seq: u32, id: u32, exit_code: Option<i32> }
#[serde(rename_all = "camelCase")]
pub struct DetectedIntent { verb: DetectedVerb /*get|describe|logs|exec*/, resource: String, name: Option<String>,
    namespace: DetectedNs /*{kind:"unspecified"}|{kind:"named",name}|{kind:"all"}*/, selector: Option<String>,
    container: Option<String>, follow: bool, watch: bool, touches_secrets: bool, label: String /* "get pods -n checkout" built from fields, ≤ 128 chars */ }
// k8x_term::session — existing OpenSpec / open() untouched (struct literals in existing tests keep compiling)
pub struct DetectOptions { pub nonce: String }
impl SessionManager { pub fn open_detected(&self, kc: &Kubeconfig, spec: OpenSpec, detect: DetectOptions, sink: EventSink) -> Result<OpenedSession, K8xError>; }
```
`open_detected` = `open` + integration injection for local shells (D8) + detector on the reader thread (D7) + output split (D10). `terminal_open` in `k8x-app` calls it; `PodExecManager` is not touched. `ui/src/lib/terminal/ipc.ts` maps the new variants (the adapter converts explicitly); `session.ts` ignores them (state unchanged) until 30-3.

## 4. Frozen interfaces — UI (draft; 30-3 tests are written after the maintainer's mockup/ui-ux approval, as in CS-28)
```ts
// ui/src/lib/terminal/detect.ts (pure)
export type ChipTarget =
  | { kind: "list"; resource: string; namespace: string | null /*null = all*/; selector: string | null }
  | { kind: "object"; resource: string; namespace: string | null; name: string }
  | { kind: "logs"; resource: string; namespace: string | null; name: string | null; selector: string | null; container: string | null };
export type TerminalChip = { id: number; label: string; target: ChipTarget };
export function chipFor(intent: DetectedIntent, pin: TerminalPin | null, pinnedNamespace: string | null): TerminalChip | null; // null unless pin.state === "applied"
// ui/src/lib/terminal/linkify.ts (pure)
export const LINKIFY_MAX_ROWS = 2000; export const LINKIFY_MAX_LINKS = 500;
export type LinkRange = { row: number; startCol: number; endCol: number; name: string; namespace: string | null };
export function findLinks(rows: readonly string[], intent: DetectedIntent, known: ReadonlySet<string> /* "ns/name" */, pinnedNamespace: string | null): LinkRange[];
// ui/src/lib/commands/aliases.ts (pure)
export const K9S_ALIASES: Readonly<Record<string, string>>;   // dp→deployments, sec→secrets, ro→roles, rb→rolebindings, cr→clusterroles, crb→clusterrolebindings, …
export function expandAlias(token: string): string;            // lowercased token → canonical plural, else unchanged
```
CLI bar (`CliBar.tsx`): opened by `workbench.openCliBar` (`:`; when `!inputFocus && !terminalFocus && !editorFocus`; `agentAllowed:false`, `mutating:false`); input → `parseJump` (CS-16) → the same resolution path the palette's `:` mode uses (token → `expandAlias` → `resolveResource`). No new grammar and no `ai "…"` / `open` verbs in P2.

## 5. Threat model (Zone B)
| Threat | Mitigation | Test |
|---|---|---|
| Forged OSC (`cat`, `kubectl logs`, hostile pod exec) fakes a command boundary / argv / exit | per-session nonce on every mark (D3); no nonce / wrong nonce ⇒ dropped + counted; events only from nonce-bearing marks | `forged_*`, `detector_ignores_forged_command_line` |
| Nonce leaks (logs, IPC, Debug, errors) | validated charset, manual `Debug`, never in wire types; static error text | `debug_never_prints_nonce` |
| argv secrets reach logs/IPC/persistence | wire = intent fields + built `label`, never raw argv (D9); identity flags refused; `--from-literal` etc. are `Verb`-refused | parser tests; 30-2 wire test |
| Chip targets the wrong cluster | pin must be `applied`; override flags / env prefix refused; target = window binding; `use-context` never adopted (D5) | `context_override_flags_are_refused`, `env_prefix_is_refused`, UI `chipFor` pin tests |
| Chip/link runs or types a command | navigate-only (D4); no PTY write path from chip / link / CLI bar | UI no-write test (30-3) |
| Mutating command gets an actionable chip | only get/describe/logs/exec; all else `Verb` | `mutating_and_other_verbs_are_refused` |
| Shell metacharacters smuggle a second command into the parsed line | `; & < > ( ) $` backtick ⇒ `ShellSyntax`; only the first piped command is parsed; the result is navigation-only anyway | `shell_syntax_is_refused` |
| Memory / CPU DoS via giant or never-terminated OSC, huge lines, token floods | `MAX_OSC_PAYLOAD`, `MAX_LINE_BYTES`, `MAX_TOKENS`, ≤ 1 pending line, saturating counters, linkify caps | `overlong_*`, `parser_caps`, fuzz loops |
| Detector panic aborts the app (`panic = "abort"`) | no-panic style, total functions, deterministic fuzz loops (D7) | `*_never_panics_on_arbitrary_bytes` |
| Injection script runs in a pod / edits user rc / overrides the pin | local shell only, args/env only, private dir, `KUBECONFIG` untouched, WSL skipped (D8) | 30-2 tests + blocking security review |
| Output retained/forwarded (secrets on screen) | none in P2 (D9); linkify reads the xterm buffer in the webview only; secrets-resource commands never linkified | UI linkify tests (30-3) |
| DOM/escape injection through chip label, link tooltip, cache names | text-only React text nodes; label charset-validated | UI tests (30-3) |
Input trust: PTY bytes = untrusted DATA; the command line from `633;E` = untrusted text (parsed, bounded, never executed); cache names = cluster DATA (text only).

## 6. Open questions → `tasks.md` "Open questions (planner)" (Q1–Q10).

## 7. Evidence plan (deferred to first demo — DECISIONS #32; list kept for the PR)
- EVD-cs-30-1: decoration spike result table (S1–S5, §8) + screenshot of a chip on a real WebView2 run.
- EVD-cs-30-2: video ≤ 60 s: `kubectl get pods -n x` → chip → Workloads filtered; Ctrl+click a pod name → Inspector; `:dp` in the CLI bar.
- EVD-cs-30-3: screenshots light + dark: chip states (default; pin lost = hidden; unsupported = none), link hover, CLI bar (empty / suggestions / error).
- EVD-cs-30-4: forged-mark demonstration (`printf` of a fake mark without the nonce → no chip) as a test-log excerpt.

## 8. Decoration spike — pass/fail criteria (DECISIONS #15; `terminal-ui-mapping.md` §10)
Run first in 30-3 against real xterm.js 6 in WebView2 (and jsdom for the pure parts). **PASS** = all of S1–S4 hold; any failure ⇒ fall back to a DOM overlay positioned from `marker.line` and cell size (the maintainer is told which criterion failed; never silent).
- **S1 Anchoring:** a chip registered with `registerMarker(-1)` at the `OutputStart` stays on its command row after (a) 5 000 further output lines, (b) resize 120→60→120 cols (reflow), (c) clear-screen (`Ctrl+L`); a chip whose marker is disposed (scrolled out of the 10 000-line scrollback) leaves no DOM node. Check: `buffer.getLine(marker.line)` text contains the typed command at every step.
- **S2 Cost:** ≤ 200 live chip decorations per terminal (oldest disposed); 500 detected commands in one session keep DOM nodes ≤ 200 and add no per-byte JS work to the `write` path.
- **S3 Alt screen:** `Detected` events received while `buffer.active.type === "alternate"` (vim, k9s, less) produce no chip.
- **S4 Visual:** legible in light + dark themes; right-anchored so it never covers the command text when the row is shorter than the terminal; keyboard reachable (`ui-ux.md` §5).
- **S5 Link provider:** ranges for 2 000 synthetic rows build in < 50 ms in jsdom; links vanish on resize (accepted).

## 9. Slice plan
30-1 pure core (Rust) → 30-2 integration + wire (Rust, blocking G2) → 30-3 UI (spike, chip, linkify, CLI bar, aliases). See `tasks.md`.
