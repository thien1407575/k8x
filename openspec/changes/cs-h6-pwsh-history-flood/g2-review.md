# cs-h6 — G2 review (security-reviewer, Fable 5.2)

Verdict: **APPROVE-WITH-NITS** (no Critical/High/Medium).

Checked, no finding: nonce still file-only (argv/env untouched, guards in `integration_scripts.rs`); `__k8x_escape` unchanged so a typed
line cannot forge `;n=` or end the OSC; wrapper emits only accepted lines (`Read-Host`/secure prompts bypass `PSConsoleHostReadLine`);
the old handler's `return $true` had overridden PSReadLine's sensitive-line history filter — now restored; `Import-Module PSReadLine`
resolves via `$env:PSModulePath`, same trust boundary as the previous `Set-PSReadLineOption` autoload; without PSReadLine no wrapper, prompt marks only.

NITs:
1. Hook block lost its `try/catch`; a throw under `$ErrorActionPreference='Stop'` would skip the self-delete. **Fixed** (block wrapped in `try { } catch { }`).
2. Wrapper returns `$null` when the original yields nothing. Benign, accepted.
3. Text pins only; real-shell behaviour verified by hand (tasks.md). Accepted.
4. Pre-existing: `$__k8x_nonce` is a shell global readable by code in the session. Out of scope (same as CS-30).

`just check`: 1858/1858 tests green; fmt/clippy green; cargo-deny `advisories` FAILED on RUSTSEC-2026-0592 (`url` 2.5.8 via tauri→reqwest),
a new upstream advisory unrelated to this diff (no dependency change) — reported to the maintainer separately.
