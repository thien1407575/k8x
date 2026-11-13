# UI quality checklist

Rationale and principles: [`docs/vi/design/ui-quality.md`](../vi/design/ui-quality.md). `[doc]` = checkable from `ui-ux.md`; `[code/EVD]` = Claude checks in code review or screenshots. Deltas only over existing rules (C1, D3, D6, D7).

1. **[doc]** Long/unbroken strings (100+ char names, UIDs, image digests, labels, annotations): truncation + full value in tooltip/Inspector + copy. No unbounded column. Applies only to values already delivered over IPC — masked/redacted values (Secret data, `ui-shell.md` §9.4) stay masked in tooltip, Inspector and copy; a Secret value is copied only via the audited `reveal`.
2. **[doc]** Accent color only for primary action, selection, focus, state. Inactive items use neutral tokens.
3. **[doc]** Reuses existing shell affordances and component patterns; any new button/chip/badge style is justified.
4. **[doc]** Modal is last resort (prefer inline/Inspector/palette). Dialogs/popovers name focus target and render via portal.
5. **[doc]** Every interactive component lists default/hover/focus-visible/active/disabled; disabled gives a reason (D6).
6. **[doc]** Loading skeleton matches content shape, no centered spinner. Empty states name the next action (D7).
7. **[doc]** Motion only for state change, 150-250 ms; reduced-motion keeps state change visible (no blanket zero-duration).
8. **[doc]** Token type scale only; mono only for names/IDs/YAML/logs/numbers; numeric columns tabular and right-aligned.
9. **[doc]** Cluster text is selectable/copyable; `user-select: none` only on chrome. Masked/redacted values stay masked when copied (Secret data only via audited `reveal`).
10. **[doc]** Buttons name the action; errors say what broke + why + next step, mapped to an `IpcError.kind`. No login/redirect.
11. **[doc]** No emoji/unicode glyph as icon; icons are inline SVG components, `aria-hidden`, with a text label; authored as JSX in-repo — no SVG from strings / `dangerouslySetInnerHTML`, no remote `src`, no icon dependency.
12. **[code/EVD]** Contrast >= 4.5:1 text, >= 3:1 UI parts/focus ring in both k8x-dark and k8x-light; screenshots for both.
13. **[code/EVD]** Holds at 200% zoom and minimum window size; text flex/grid children set `min-width: 0`.
14. **[code/EVD]** Scrollbar, `::selection`, caret, focus ring themed from tokens; nothing in default WebView style.
15. **[code/EVD]** Keyboard-only pass covers every action; key status changes use a live region; high-contrast keeps status readable (color + icon + text). Findings reported P0-P3, deterministic separate from visual judgment.
