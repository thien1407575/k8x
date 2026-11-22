# cs-h7-chip-proposed-api — a detected kubectl command freezes the terminal

## Why

Maintainer report on the bbba46c installer (after CS-H6): in the app terminal, `echo` works but any
`kubectl ...` command shows nothing and the terminal stays stuck; the rest of the app stays usable; the same
kubectl works outside the app. The backend was ruled out (Kiri repro: output + 1 `Detected` + 1
`CommandFinished`; no stuck `kubectl` child under the shell).

Root cause (UI, `TerminalView.tsx`): only kubectl commands produce a `Detected` event, which registers a CS-30
chip with `term.registerDecoration`. In `@xterm/xterm` 6.0.0 that is a **proposed API**: it throws unless the
terminal is built with `allowProposedApi: true`, which we never set. The chip hook runs inside the
`term.write` callback; xterm's `_innerWrite` calls the callback **before** advancing its buffer offset and
does not reschedule after a throw, and `write()` only schedules a run when the buffer is empty — so every later
write stays queued forever (no output, no echo) and that chunk's credit ack is never sent. The CS-30 vitest fake
did not enforce the proposed-API gate, so the tests stayed green; EVD was deferred (DECISIONS #32), so no real
GUI run hit the chip path.

## What changes

| Id | Fix | Behaviour change |
|---|---|---|
| H7-1 | `new Terminal({ allowProposedApi: true, ... })` | chips render on real xterm 6 |
| H7-2 | write hooks run one by one in try/catch; the ack is sent in `finally`; the synchronous hook path is guarded too | a failing chip/link hook can never stall output, echo, or credit |

One slice, Zone C (`ui/`). No wire/specta change, no Rust change, no new dependency.

`allowProposedApi` only unlocks extra xterm APIs for our own code (gated calls in 6.0.0: `registerDecoration`,
`registerCharacterJoiner`, `markers`, `unicode`); terminal output cannot reach them. TerminalView uses only
`registerDecoration` among them.

## Out of scope

- Re-checking the other CS-30 fakes against real xterm (follow-up: a real-xterm smoke test).
