# Design review — cs-09b-yaml-text (YAML manifest text via serde-saphyr)

Reviewer: Claude (spec owner, DECISIONS #28, #39). Inputs: planner `9beeeac`; designer (Sonnet) `d103abb`; qwen design
review round 0 PASS (7 MINOR).

VERDICT: APPROVED
Reviewed-Commit: d103abb

## Rulings
- **R1 (comment hint):** the hint "Comments are not kept when you review." is approved as a Zone C addition. Show it as
  static muted text next to Review, only when `format === "yaml"` and the view is editable.
  It is added to tasks.md's Zone C allowed line (ManifestEditor.tsx). An implementer test pins it.
- **R2:** comment dropping IS exercised by `yaml_dry_run_then_apply_happy_path` (its input contains `#` comments).
  Feature B18 should say so.
- **R3:** wireframes are illustrative. The real toolbar is `configmaps/app-config` followed by a separate `edited` span
  (ManifestEditor.tsx). The code wins.
- **R4:** control states follow CS-09 ui-ux.md §5 (no new controls besides the hint).
- **R5:** the depth message uses the em dash from the existing stub text. Only `64` is pinned.
- **R6:** the alias-bomb bound is the test's bound (peak allocation < 8 MiB, fast rejection), not "a few KiB".
- **R7:** the round-trip property also excludes keys containing CR/LF, besides `<<` and `=`. Document it as a known limit.
- Defaults from design.md §6 are accepted: `strict_booleans`, comments dropped, `max_nodes` 500 000, and `exceeds_depth`
  stays the depth authority.
- **Security:** a Zone B security-reviewer APPROVE is required (parser budget, error hygiene with `location()` only and no
  source echo, escaping round-trip, size check before parse).
