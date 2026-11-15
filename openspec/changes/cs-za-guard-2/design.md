# cs-za-guard-2 — Zone A guard round 2 (Fable 5.2 review of cs-za-guard)

> Planner + Zone A implementer: Claude Opus (DECISIONS #41). Security review: Claude Fable 5.2.
> Source: `openspec/changes/cs-za-guard/security-review-fable.md` (M1–M3, L1–L3, Info).
> Branch `ai/cc/cs-za-guard-2` from `ai/cc/p1-integration` @7d26218.

## 1. Context

cs-za-guard closed the rename and case-variant bypasses. Fable found that the guards still read git's human-oriented
output, which is C-quoted, prefixed and attribute-driven. Paths with special characters, symlinks/gitlinks, binary-ish
files and local diff config could therefore slip past zone classification or the added-line checks. Several text pins
were also token- or substring-based where an exact allowlist is possible.

## 2. Target state (frozen)

### 2.1 zone-guard.sh (M1, M2, fail closed)

- Changes come from `git diff --no-renames --raw -z --no-abbrev "$BASE_REF"...HEAD`, written to a temp file, so a git
  error stops the script under `set -e`. Records are parsed as `:<old> <new> <sha> <sha> <status>\0<path>\0`. Any
  other shape exits 2.
- Paths are raw (no C-quoting), so `"`, `\`, TAB and control characters classify like any other character.
- A path is Zone A when any of these hold:
  - either mode is `120000` (symlink) or `160000` (gitlink);
  - `match_any "$f"` matches a Zone A glob;
  - `match_any "$f/"` matches a Zone A glob. A symlink or file named like a Zone A directory, e.g. `.cargo` against
    `.cargo/*`, is Zone A.

  Matching stays case-insensitive.

### 2.2 test-integrity.sh (M1, M3, fail closed)

- Sections 1 (deleted tests) and 3 (manifests) use `--name-only -z` read with `read -d ''`. Each git diff writes to a
  temp file first, so a git error fails the script.
- Section 2 runs:

  ```
  git -c core.quotePath=false diff --no-renames --text --no-ext-diff --no-textconv
      --src-prefix=a/ --dst-prefix=b/ -U0
  ```

  This removes:
  - `.gitattributes` `-diff`/`binary`, NUL bytes (`--text`);
  - textconv drivers and `GIT_EXTERNAL_DIFF`;
  - `diff.noprefix`/`mnemonicPrefix`.
- A `+++ ` line counts as a header only inside a file header, i.e. after `diff --git` and before the first `@@`. An
  added line whose content begins with `++ ` is never taken for a header.
- One trailing TAB is stripped from the header. git appends it when the name contains a space.
- `b/<path>` sets the current file, and `/dev/null` clears it. Anything else, such as a C-quoted `"b/…"`, adds the
  finding `diff header không parse được (fail closed): <raw>`.

### 2.3 Zone A + CODEOWNERS (Info, M3)

| zones.toml | CODEOWNERS |
|---|---|
| `.justfile`, `*/justfile`, `*/.justfile` | `justfile`, `.justfile` (unanchored = any depth) |
| `.gitattributes`, `*/.gitattributes` | `.gitattributes` |
| `.gitmodules` | `/.gitmodules` |

### 2.4 Pins (packaging.rs; L1–L3, M2)

- **L1:** in the justfile, every workflow, `build.rs` and the root `.cargo/config[.toml]`, every non-comment line whose
  lower-case form contains `tauri`, `binstall`, or both `cargo` and `install` must equal, trimmed, one entry of a
  per-file allowlist. Every allowlist entry must still be present. The allowlist is the current set: 6 justfile
  lines, 4 in `build-check.yml`, 1 in `ci.yml`, and `tauri_build::build()`.
- **L2:** every header and key in `crates/k8x-app/Cargo.toml` is bare (`[A-Za-z0-9._-]+`, so no quotes or escapes),
  and no key appears before the first header.
- **L3:** in `crates/k8x-app/src`:
  - the substring `generate_context` occurs exactly once, as `tauri::generate_context!()`;
  - `config_mut`, `tauri_build_context` and `set_config` do not occur.
- **M2 pin:** a repo-root `.cargo`, if present, is a real directory (not a symlink, junction or file).

### 2.5 Harness (Info)

`guard_scripts.rs` removes every inherited `GIT_*` variable, as well as `INTEGRITY_ACK`, `GITHUB_OUTPUT` and
`ZONES_FILE`. Paths the Windows file system cannot hold are staged with `git update-index --cacheinfo` under
`-c core.protectNTFS=false`.

### 2.6 Docs

`docs/agent/03-security.md` gains:
- the new Zone A entries;
- one sentence on how the guards read git: raw `-z`, symlinks/gitlinks are Zone A, `--text --no-textconv
  --no-ext-diff`, fail closed on unparsed headers and git errors;
- the L1 to L3 pins in the Packaging line.

## 3. Tests

`crates/k8x-core/tests/guard_scripts.rs`, section `zag2_`:

| Test | Kind |
|---|---|
| `zag2_control_plain_unwrap_is_flagged` | PIN (harness control) |
| `zag2_m1_c_quoted_paths_are_classified_zone_a` (`"`, TAB, `\`, `\x01`) | RED |
| `zag2_m1_c_quoted_diff_header_fails_closed` | RED |
| `zag2_m2_symlink_named_like_a_zone_a_dir_is_zone_a` (`.cargo` → `docs`) | RED |
| `zag2_m2_any_symlink_or_gitlink_is_zone_a` | RED |
| `zag2_info_justfiles_gitattributes_gitmodules_are_zone_a` | RED |
| `zag2_m3_space_in_file_name_does_not_hide_added_lines` | RED |
| `zag2_m3_gitattributes_minus_diff_does_not_hide_added_lines` | RED |
| `zag2_m3_nul_byte_does_not_hide_added_lines` | RED |
| `zag2_m3_diff_noprefix_config_does_not_hide_added_lines` | RED |
| `zag2_m3_textconv_driver_does_not_hide_added_lines` | RED |
| `zag2_unknown_base_ref_fails_closed` | RED |

`crates/k8x-core/tests/packaging.rs`, section `cs-za-guard-2`:

| Test | Kind |
|---|---|
| `zag2_zone_a_and_codeowners_cover_justfiles_gitattributes_gitmodules` | RED |
| `zag2_root_cargo_dir_is_a_real_directory_if_present` | PIN |
| `zag2_tauri_and_cargo_install_lines_are_allowlisted_exactly` | PIN |
| `zag2_app_manifest_keys_and_headers_are_bare` | PIN |
| `zag2_generate_context_cannot_be_aliased_or_rewritten` | PIN |

## 4. Follow-ups (not in this change)

- `guard.yml` runs the scripts and `zones.toml` from the PR head. Running the base-ref copies is an option;
  CODEOWNERS on `scripts/ci/` and `zones.toml` is the real control.
- Unicode / 8.3 short-name case folding. This is theoretical, since zone matching is ASCII lower-case.
- A Zone B crate's `build.rs` could rewrite Tauri inputs at build time.
- Shell-level obfuscation (`ta''uri`, variables) is out of reach of text pins. The justfile and workflows are Zone A.

## 5. Threat model (mini)

| Threat | Mitigation |
|---|---|
| Zone A path with `"`/TAB/`\` escapes classification | raw `-z` paths |
| `.cargo` symlink → Zone C dir edited freely | symlink/gitlink ⇒ Zone A; `$f/` match; root `.cargo` real-dir pin |
| Added `unwrap`/`#[allow(`/`#[ignore` hidden as "binary", by attributes, textconv, ext-diff, noprefix or a space in the name | `--text --no-textconv --no-ext-diff` + explicit prefixes + TAB strip + header state machine |
| Unparseable header skipped silently | finding (fail closed) |
| Wrong/missing base ref ⇒ "nothing changed" | git errors fail both scripts |
| `cargo tauri -v build`, `cargo +stable install`, `tauri-cli@x` | exact per-file line allowlist |
| Escaped TOML key `"bui\u006cd"` | bare keys/headers only |
| `generate_context` alias / `config_mut` | single-occurrence + banned identifiers |

## 6. Post-review hardening (implementer, in `[green]` follow-up commit)

- Raw names reach CI logs since M1, and a newline in a file name could start a GitHub Actions workflow command
  (`::error::…`). Both scripts therefore print names and findings through `show()`, which escapes `\n` and `\r`.
  Classification still uses the raw value. TAB and other control characters are printed unchanged.
- `--ignore-submodules=none` is added to the zone-guard `--raw` call and the test-integrity name lists, so
  `diff.ignoreSubmodules` / `submodule.*.ignore` cannot hide a gitlink.
- A `zones.toml` comment records the symlink/gitlink and `P/` rules, which live in `zone-guard.sh`.
- `justfile` `import` / `mod` of non-Zone-A `.just` files remains a follow-up.
