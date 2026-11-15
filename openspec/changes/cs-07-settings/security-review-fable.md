# CS-07-0 — Independent Zone A re-review (Claude Fable 5.2)

Reviewer: security-reviewer (Claude Fable 5.2, DECISIONS #41) — independent re-review of the CS-07-0 settings
store (`crates/k8x-config`) after the Opus review (`security-review-zone-a.md`). Recorded verbatim (summary as
delivered). Follow-ups are specified in `openspec/changes/cs-za-hardening/` (slice `za-07`).

**Verdict: APPROVE** (no Critical/High/Medium).

## Findings

- **L1** duplicate `confirm.typedDelete`: serde takes last, `find_prop` edits first; 2 dups (true,false) ⇒
  typed=false, no warning, apply fails "layout cannot be edited safely"; 65 dups ⇒ reset also fails "too many
  duplicate entries" — safety stays off until hand edit (jsonc.rs:107,223-231,276-280; settings.rs:600).
- **L2** `skip_trivia` uses `is_ascii_whitespace`; parser also skips VT and Unicode whitespace; NBSP/VT before a
  comma ⇒ reset fails closed (jsonc.rs:179-200).
- **L3** settingsVersion 99 + typedDelete false ⇒ typed=false read-only (design D5; UI mitigates via
  `confirmTypedDelete || !writable`).
- **L4** `settings_dir` accepts UNC (`\host\share` — SMB/NTLM touch) and `\.\pipe`, `\?\` prefixes
  (settings.rs:400-404,419-422).
- **L5** no Windows trust-path tests (junction, reparse flag, hardlink, .bak dir).
- **L6** persistent write failures (.bak dir, read-only attr) and orphaned tmp files never swept.

## Info
- **I1** error.rs "positions not values" holds only because target is `serde_json::Value`.
- **I2** `set_path_preserve`/layered.rs `load_jsonc` lack their own depth guard (not reachable now).
- **I3** `write_atomic` does not re-validate dir appearing between read and write (accepted residual).

## Confirmed safe
- depth pre-scan parity; splice integrity (untouched_preserved + states_preserved); parse cost bounded; all failure
  modes ⇒ defaults (typedDelete true); hardlink never written through; junction store dir ⇒ Untrusted; atomic
  write; credential-dir refusal incl. `.kube::$INDEX_ALLOCATION`; no panics; no leakage; cfg(unix) by reading.

## Disagreements
- "duplicate-key handling safe" only partly true (L1); M2 fix left whitespace mismatch (L2); N2 should refuse UNC
  outright (L4); L3/L5/I1/I2 not raised before.
