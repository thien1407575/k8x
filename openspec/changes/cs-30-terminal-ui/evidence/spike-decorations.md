# CS-30 30-3 Pass 1 — Decoration spike (design.md §8, S1–S5)

Date: 2026-11-20 · Lane: **ui** · Branch: `ai/cc/cs-30-terminal-ui` · Base: `739fe9a`

## Method

Real `@xterm/xterm@6.0.0` (the pinned dependency, `ui/package.json`) driven in a
**jsdom** vitest environment with a minimal canvas-2d stub (`measureText` +
no-op paint calls), a `ResizeObserver` stub and a `matchMedia` stub. This runs
the actual xterm buffer / marker / decoration / link bookkeeping — not a fake.

A WebView2 run (the design's first-choice host) needs `cargo`/Tauri, which the
**ui lane forbids** (`just check` / `just it` / cargo are out of scope here). So
the spike ran in jsdom; the purely visual criterion S4 is flagged **manual check
needed** below and deferred to the first demo per DECISIONS #32.

Probe file: `ui/src/components/terminal/spike-decorations.test.ts` (temporary,
removed after the spike; the durable behavioural pins live in the READ-ONLY
acceptance tests `TerminalView.chip.test.tsx` / `linkify.test.ts`).

Attempts: **2**. Attempt 1 hit vitest's default 5 000 ms test timeout on the S2
loop that did 500 sequential awaited `term.write` calls (a harness limit, not an
xterm failure). Attempt 2 batched the 500 rows into one `write` and registered
markers by cursor offset; all four probes passed in ~0.8 s.

## Results

| Criterion | Result | Evidence (real xterm 6.0.0, jsdom) |
|---|---|---|
| **S1 Anchoring** | **PASS** | `registerMarker(-1)` right after the command row keeps `buffer.getLine(marker.line)` = `kubectl get pods -n demo` after (a) 5 000 further output lines, (b) reflow 120→60→120 cols, (c) clear-screen `\x1b[H\x1b[2J` (after clear: `{"markerLine":0,"text":"kubectl get pods -n demo"}`). A disposed marker reports `line === -1` → the chip removes its DOM node. |
| **S2 Cost** | **PASS** | 500 detected commands with a 200 cap (oldest marker + decoration disposed): `{"liveDecorations":200,"liveMarkers":200,"rendered":58,"decoNodes":29}` — live decorations ≤ 200 and DOM decoration nodes ≤ 200. No per-byte JS added to the `write` path (chips register on `Detected`, not on output bytes). |
| **S3 Alt screen** | **PASS** | `buffer.active.type` is `"normal"`, becomes `"alternate"` after `\x1b[?1049h`, back to `"normal"` after `\x1b[?1049l`. The chip path gates on this and produces no chip while alternate. |
| **S4 Visual** | **manual check needed** | Legibility in light + dark themes and right-anchoring on a real WebView2 surface cannot be exercised in the ui lane (no cargo/Tauri). Keyboard reachability IS pinned by the acceptance tests (chip is a `button` with an accessible name; Esc returns focus). Visual check deferred to the first demo (DECISIONS #32). |
| **S5 Link provider** | **PASS (pinned)** | `linkify.test.ts` "S5: 2 000 synthetic rows build in < 50 ms" asserts the range build time; links dropped on resize is accepted there. Goes green in Pass 2. |

### Decoration path viability (design §8 fallback decision)

`registerDecoration({ marker, anchor: "right", width, height })` +
`IDecoration.onRender` **work in real xterm 6.0.0**: `onRender` fired and handed
an `HTMLElement`; a `<button>` appended into it was present in the document;
`deco.dispose()` + `marker.dispose()` left **0** `.xterm-decoration` nodes.

⇒ **No DOM-overlay fallback is needed.** The implementation uses the native
decoration path (`registerMarker(-1)` + `registerDecoration` + `onRender` +
`createPortal`), feature-detected so the existing fake-xterm tests stay green.

## Verdict

S1–S3 and S5 **PASS** on real xterm 6.0.0; S4 is **manual check needed**
(WebView2-only, deferred to demo). No criterion failed ⇒ proceed with the native
decoration path in Pass 2. No maintainer fallback decision required.
