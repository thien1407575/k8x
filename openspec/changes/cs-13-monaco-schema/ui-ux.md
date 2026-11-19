# UI/UX — cs-13-monaco-schema

Maintainer approval needed: **yes, a mockup** (squiggles, hover, completion list, chip states) before 13-5/13-6 are armed. Reuses the CS-09 editor layout (header, note, editor, Review/Apply bar); only the editor surface and one chip are new.

## 1. Editor surface

- Monaco YAML, theme from k8x tokens (light/dark via existing token variables), font = mono token, no minimap, no line-number gutter jumps; word wrap off, bracket matching on, folding on.
- Same box as the textarea (fills the tab, min-height as before). Loading: the existing content-shaped skeleton (CS-09 4.1) until Monaco and the manifest are both ready (no textarea flash).
- Read-only (Secrets, `locked`): Monaco `readOnly`, same stale/disconnected note as CS-09 4.15; no cursor blink.

## 2. Validation

- Markers: error squiggle red (token), warning amber; hover shows the message and field doc. A problems count appears in the note line: "2 schema problems" (plain text, polite live region). Not blocking: Review stays enabled.
- Markers come only from the schema; YAML syntax errors from the language service also show. The server verdict is still shown by CS-09's invalid/conflict panels.

## 3. Completion and hover

- Ctrl+Space or typing opens the list: field names with type, enum values. Hover shows plain-text description (max 600 chars) and type; no links, no markdown rendering.
- `Tab`/`Enter` accept; `Esc` closes the list. Because Monaco captures `Tab` for indentation, Esc then Tab moves focus out (documented in the editor note: "Esc, then Tab to leave the editor"); this resolves CS-09 Q-D.

## 4. Schema chip (right of the note line, text + color + icon, never color alone)

| State | Label | Style |
|---|---|---|
| loading | `Schema: loading` | muted, spinner icon |
| loaded | `Schema: Deployment (apps/v1)` | neutral, check icon |
| crd | `Schema: Widget (CRD example.io/v1)` | neutral, puzzle icon |
| unavailable | `Schema unavailable` | muted, info icon; title: "No schema for this kind on this cluster; validate with Review" |
| tooLarge | `Schema too large - validation off` | amber, warning icon |

Chip text built from sanitized group/version/kind only; `title`/aria-label identical to the label (reason tokens are static strings, never server text).

## 5. Accessibility

Monaco accessibility support on; editor has `aria-label` "YAML of <kind> <name>" (same as the textarea); chip is a `role="status"` text; problem count in a polite live region; all actions keyboard reachable; contrast per token palette.

## 6. States

loading, loaded, crd, unavailable, tooLarge, read-only/locked (CS-09 4.15), Monaco-failed-to-load (textarea fallback with note "Basic editor"), dirty (unchanged).

## 7. Open UI questions

- U1: show the problem count in the note line (recommended) or only squiggles.
- U2: minimap off (recommended for a narrow inspector-sized tab).
- U3: "Basic editor" fallback note wording.
