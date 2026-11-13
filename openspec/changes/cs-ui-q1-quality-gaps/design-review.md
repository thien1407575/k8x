# cs-ui-q1-quality-gaps — Design review (Claude, 2026-11-14)

Reviewed: `feature.md` + `ui-ux.md` (commit `13f3a52`), against `proposal.md`/`design.md`/`tasks.md`/`specs/ui-quality/spec.md`, the 67 committed tests (`32ea230` `[red]`), ruling `4d619a2` (warn/15 tint) and supersedes S1–S3.

## Process

- The qwen spec review returned PASS with 3 MINOR (all ruled).
- The qwen designer was blocked by the provider content filter; the docs were written by a Claude Sonnet subagent.
- The qwen design review returned PASS with 6 MINOR.
- Final approval is Claude's per DECISIONS #28.

Zone C only. No security-reviewer is needed unless the diff leaves Zone C. Claude handles the Zone A `tauri.conf.json` follow-up separately.

## Assessment

- B1–B56 cover all tests, and B57–B64 are review/EVD items.
- DECISIONS #36 is implemented as follows:
  - Content text is copyable; `user-select: none` stays on chrome only.
  - Reduced motion keeps non-motion state feedback.
  - Full `k8x-light` token set through `data-theme`, with `auto` as the default.
  - Scrollbar, selection, caret and focus ring are themed.
  - Glyph icons become one `Icon` SVG component with 13 names, JSX in-repo, `aria-hidden`, `currentColor`.
- Contrast is AA in both themes, enforced by tests, including the brighter dark `faint`.
- Defaults 1–5 are accepted. Type scale and right-aligned numbers move to `cs-ui-q2`, which Claude files at merge.

## Rulings (binding)

1. Test `TINTS` (incl. warn 0.15) is authoritative over the design.md R4 table.
2. The supersede line numbers in the docs are approximate; the test files are authoritative.
3. ui-ux.md implicitly complies with ui-shell §3, §5.3, §6.3 and §7; nothing is redefined.
4. Keep every existing UI string verbatim, e.g. `Refreshing…` with U+2026. Do not "normalise" ellipses or other characters.
5. The cs-16b `▸` separator wording is superseded by DECISIONS #36 + S3. Claude adds a note to the cs-16b docs at merge.

## Notes the implementer MUST follow

1. Implement against the frozen stubs (`Icon.tsx`, `theme.ts`, `contrast.ts`). Do not edit tests or the planner-owned test infra (`ui/src/testing/*`, `vite.config.ts` test block).
2. Colour values live only in the `index.css` token blocks. Components use tokens or `currentColor`; no hex.
3. Call `matchMedia` as a method (`window.matchMedia(q)`), never detached (see design.md).
4. Replace every glyph-as-icon in the inventory. Keep `· — … →`, `⇄` and key names as text.
5. No `dangerouslySetInnerHTML`/`innerHTML`, no new dependency, no Zone A/B file.

VERDICT: APPROVED
Reviewed-Commit: 13f3a52dca436ca0a4b07efa39f0477b11c02642
