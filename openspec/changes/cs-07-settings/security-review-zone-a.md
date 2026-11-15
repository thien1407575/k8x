# CS-07-0 settings store — Zone A security review

Scope: `crates/k8x-config/src/{settings,jsonc}.rs` at 2440e64.

## Round 1 — CHANGES REQUIRED

### MEDIUM-1 — depth pre-scan under-counts vs jsonc-parser 0.34
`jsonc::nesting_exceeds` ended a string at `\n` and a line comment only at
`\n`. The parser accepts raw LF and `\`+CRLF inside strings and ends a line
comment at `\n` OR `\r`. Payloads, each followed by many `[`:

- `["a<LF>b"[[[[…`
- `[ //x<CR>[[[[…`
- `["a\<CR><LF>b"[[[[…`

The pre-scan saw no depth, the parser recursed 501 levels (debug stack abort
at 512 KiB). Fix: a string ends only at its matching quote (a backslash skips
one byte), a line comment ends at `\n` or `\r`; block comments and
single-quoted strings keep parity. The pre-scan must never under-count.

### MEDIUM-2 — `append_prop` matches a comma inside a comment
`tail.find(',')` found a comma in a comment. With
`"confirm.typedDelete": true\n  // ,"confirm.typedDelete": false\n}` and a
`workbench.theme` patch the new entry landed inside the comment's
neighbourhood so the parser read `confirm.typedDelete = false`; verification
only checked patched keys, so a safety setting was silently weakened. A
`"table.density": "compact" // compact, comfortable` file became uneditable.
Fix: find the comma via `skip_trivia` (like `remove_first`); apply AND reset
compare the parsed root before/after — every key outside the patch/reset must
keep its value, and effective values / modified flags of untouched keys must
not change.

### Low
- L1: the post-open handle re-check does not detect a link/reparse swap.
  Fix: Unix compare dev/ino of `symlink_metadata(path)` with the handle's
  metadata; Windows open with `FILE_FLAG_OPEN_REPARSE_POINT` and reject a
  handle with `FILE_ATTRIBUTE_REPARSE_POINT`. FIFO / `O_NONBLOCK` is not
  handled (needs libc constants; documented residual).
- L2: credential-dir refusal is lexical. Fix: strip trailing dots/spaces per
  component (Windows) and re-check the components of the canonicalized
  deepest existing ancestor.
- L3: owner uid / ancestor directories are not verified — accepted residual.
- L4: no cross-process lock; `.bak` overwrite race; lost update — accepted
  residual (documented in design.md §6).
- L5: `&raw[..]` slicing in `set_path_preserve` / `append_prop`. Fix:
  `raw.get(..).ok_or_else(splice_err)`.

### Checked OK
Temp file `create_new` + 0600 + `sync_all` + rename; rename replaces links,
not their targets; temp file cleaned on error; `.bak` only for corrupt /
oversized / non-UTF-8; `load` never writes or creates; 256 KiB cap; BOM and
UTF-8 handling; capped, sanitized warnings; relative env paths ignored; typed
patch with `deny_unknown_fields`; static error messages; no logging, no new
deps, no `unsafe`; duplicate-key handling safe; `cfg(unix)` read path OK.

## Round 2

TBD.
