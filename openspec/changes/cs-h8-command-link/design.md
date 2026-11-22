# cs-h8-command-link — Design

## D1 Command span
The `detected` payload carries no raw command line and no columns, and an alias (`k get po`) cannot be matched
against the intent label. The shell integration already emits OSC 133;B at the end of every prompt (all shells,
`crates/k8x-term/src/integration/mod.rs`), and the backend forwards those bytes to xterm unchanged.

- `term.parser.registerOscHandler(133, …)` (stable API): on a payload starting with `B`, record
  `{ marker: registerMarker(0), x: buffer.active.cursorX }` as the pending command start (replacing and disposing
  any older one). The handler returns `false`, so it never consumes the sequence.
- On `detected` (in the prefix write's callback, as before — CS-30 D10), the end anchor is `registerMarker(-1)`
  (the command's last row). The span is `(startRow, startX) → (endRow, trimmed length of endRow)`.
- **Fail closed:** no pending B, a disposed B marker, `startRow > endRow`, a span of more than 8 rows, or an empty
  span ⇒ no link. The pending B is consumed by one detection.
- The UI cannot check the B nonce. A forged B only moves where the link starts; a link still exists only after a
  backend-verified `detected` event, and its target comes from that event. Cosmetic only.
- Ranges are computed from `marker.line` at `provideLinks` time, so they follow scrollback trimming; a disposed
  marker removes the link.

## D2 Link provider
One provider serves both name links (D6, unchanged) and command links. Command link:
`decorations: { pointerCursor: true, underline: true }`; `activate` (any click) → hide tooltip + `onNavigate(target)`;
`hover(event)` → tooltip at the pointer (`position: fixed`); `leave()` → hide. Links only on the normal buffer.
`provideLinks`, `activate`, `hover` are wrapped so a throw never escapes into xterm.

## D3 Tooltip text
`commandTooltip(chip)` in `lib/terminal/detect.ts` (pure): a description from the target plus
`— click to open in <view>`. Untrusted fields (resource, name, namespace, selector, container) have control
characters stripped and the whole text is capped at 200 characters; rendered as React text only.

## D4 Keyboard
`terminal.focusLastChip` / `mod+shift+h` keep id, key and wiring (`focusChipToken` bump from App.tsx). TerminalView
now calls `onNavigate` with the newest live command link's target; no link ⇒ no-op. Title becomes
"Open Last Terminal Command in UI".

## D5 Kept guarantees
Pin-applied gate (D5), normal buffer only (S3), at most 200 live links, oldest disposed first (S2), never write to
the PTY or xterm, CS-H7 best-effort hooks with the ack in `finally`. `allowProposedApi: true` stays (harmless; keeps
the CS-H7 guard green).
