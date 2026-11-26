# CS-50 — UI/UX

Visual reference: `docs/vi/design/mockups/phase4-v1.html`, "Mockup controls" → **Logs dock** (open it from the controls bar or a Deployments row's Logs icon), with **Previous container** on and off. The controls bar and Notes drawer are mockup chrome — do not build them. Fixture lines and pod name are illustrative.

## 1. Rows — mockup: Logs dock, any state
`[time?] [LEVEL] message`, mono `text-xs`, row height 20 px (unchanged). Level column is a fixed 4-character slot: `ERR` / `WARN` / `INFO` / `DBG`, semibold, in `text-err` / `text-warn` / `text-info` / `text-faint`. Error lines also render the message in `text-err` (mockup `.ll.e .m`). Warn/info/debug messages stay `fg`. Lines without a level keep the slot empty so messages align. Hover/selection unchanged.

## 2. Timestamps — mockup: `.ts` column
`09:55:58.104`-style, `text-faint` (already AA on all surfaces), UTC; native `title` shows the original RFC 3339 value. Shown only when the Timestamps toggle is on.

## 3. Header — mockup: dock header, "Logs `payments-gateway-…`"
One row above the toolbar: `pod/<name> · <namespace>`, mono `text-xs`, `text-muted`; truncates with ellipsis, full text in `title`. No text below `text-xs` in the whole view.

## 4. Toolbar — mockup: dock header buttons
- Container select, Previous container (icon toggle), tail / since selects: unchanged.
- **Load older**: icon button, glyph `load-older` (up-arrow onto a top bar), tooltip + aria-label "Load older lines", 24 px target, focus ring. **Deviation from the mockup**: the mockup shows a text link row at the top of the log region; #57 requires an icon, and a row inside the virtualized region would offset `scrollToIndex`, so it stays in the toolbar.
- **Follow**: icon toggle, glyph "play + end bar", tooltip + aria-label "Follow", `aria-pressed`; no pressed tint in this CS (shared IconButton has no pressed style, Q6). **Deviation**: the mockup shows `Following`/`Paused` text with pause/play; text is dropped (#57). `N new lines` (status row) still appears while paused.
- Level filter chips from the mockup are **not built** (Q1).

## 5. Previous banner — mockup: Previous container = on
`role="status"` strip under the toolbar: `Previous instance of <container> · restarted <N>×`, `bg-panel`, `border-b border-border`, `text-xs text-muted`. Not shown when off. The mockup's exit code/time is not available (Q2).

## 6. States
Loading skeleton, error banner, ended banner, empty buffer: unchanged. Keyboard: `/` search, `End` resume follow, unchanged. Reduced motion: no new animation.

## 7. Light / dark
Tokens only; contrast of `err/warn/info/faint` on `bg`/`bg2`/`panel`/`panel2` is already pinned in both themes by `index.css.test.ts`.
